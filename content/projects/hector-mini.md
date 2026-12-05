<figure class="project-figure">
  <video controls playsinline preload="none" poster="/images/hector-mini/walking-poster.webp" aria-label="HECTOR Mini walking and turning in MuJoCo"><source src="/files/hector-mini/walking-simulation.mp4" type="video/mp4"><a href="/files/hector-mini/walking-simulation.mp4">Watch the walking simulation</a></video>
  <figcaption>One continuous 39-second MuJoCo run on level ground. Joint torques drive the robot, and MuJoCo computes the foot contacts and body motion. The quarry and camera were added for the render.</figcaption>
</figure>

Junheng Li developed HECTOR Mini at USC's Dynamic Robotics and Control Laboratory (DRCL) during his PhD. He mentored my work on design and control co-optimization for the platform. I like starting with his geared knee because it's a place where a mechanical choice changes the equations the controller has to solve. [Junheng Li’s original HECTOR Mini write-up](https://junhengl.github.io/posts/2025/08/blog-post-1/)

## From a motor command to a moving leg

A motor applies **torque**, which is a twisting effort measured in newton-metres (N·m). The hip rotates the leg forward and back, sideways, and around its yaw axis. The ankle pitches the foot. Between them is the geared knee. MuJoCo represents it as two hinges in series and couples their angles with an equality constraint. If $q_k$ is the first hinge angle and $q_c$ is the second, the model imposes

$$
phi(q) = q_c-q_k=0.
$$

Here $q$ is the vector of joint and body positions. The model has 12 motor command channels, six per leg. The two knee constraints mean that only ten leg joint coordinates can move independently. In a side view with the hip yaw and roll held fixed, the foot pitch relative to the torso is approximately the sum of the hip pitch $q_h$, both knee angles, and the ankle pitch $q_a$. So if I flex both knee hinges by $0.1$ rad while holding the hip still, the ankle needs to rotate by $-0.2$ rad to bring the foot back to its previous angle.

### How a joint follows a target

Let $q^*$ be the angle I want, $q$ the measured angle, and $\dot q$ the measured angular velocity. A proportional–derivative (PD) controller for a stationary target gives

$$
\tau=K_p(q^*-q)-K_d\dot q.
$$

The first term pulls the joint toward the target. The second acts like a damper. It reduces the torque when the joint is already moving toward that target. For example, I can use the gains from the video controller's hip pitch loop, $K_p=130$ N·m/rad and $K_d=5$ N·m·s/rad. If the hip is $0.10$ rad short of its target and moving toward it at $0.50$ rad/s, the command is

$$
\tau=130(0.10)-5(0.50)=10.5\ \mathrm{N\cdot m}.
$$

The simulator limits the motor command to $\pm17$ N·m. That limit matters when a target changes quickly or a foot lands and the joint suddenly slows down.

## How the controller in the video makes a step

The video uses a standalone C++ controller. It updates the joint targets every 5 ms, and the motors track those targets as MuJoCo advances in 1 ms steps. The gait repeats about every $0.72$ s, with one leg half a cycle ahead of the other. Roughly the first 73% of each leg's cycle is scheduled for stance, when that foot supports the body. The remainder is swing, when it moves toward its next landing point. The actual contacts come from MuJoCo.

During swing, I can describe how far the leg has progressed by $u$, from 0 at lift-off to 1 at the end of the swing. The knee target is

$$
q_k^* = q_c^* = q_{k,0} + A_k\sin^2(\pi u).
$$

The added bend is zero at both ends and peaks halfway through. That shortens the leg for clearance. A smooth hip-pitch trajectory brings the foot forward, and the ankle target compensates for the combined hip and knee rotation. The controller also reads the simulated torso orientation and velocities. Roll and sideways velocity adjust the hip-roll target, and pitch and pitch rate adjust the ankle. Those corrections change motor torques through the same PD rule.

This is the controller behind the video. The sections below explain the repository's other two model-based modes and the math behind their different approach to balance.

## From foot forces to body motion

A biped can change its motion through gravity and the forces it exchanges with the ground. During stance, the ground pushes back on the foot. Those **ground reaction forces** can support the robot, accelerate it, and rotate it. During swing, the lifted foot contributes zero ground reaction force.

Let $\mathbf c$ be the center of mass, $m$ the robot mass, and $\mathbf f_L$ and $\mathbf f_R$ the forces from the ground on the left and right feet. With $\mathbf g$ pointing down, Newton's law gives

$$
m\ddot{\mathbf c}=\mathbf f_L+\mathbf f_R+m\mathbf g.
$$

The MuJoCo model has a mass of about 5.70 kg. Standing still requires $mg\approx56$ N of total upward force. With an even load that's about 28 N per foot. On one foot the whole load moves to that contact. If the stance foot also produces 5 N of forward force, the forward acceleration is $5/5.70\approx0.88$ m/s². That's a worked example, using the simulation model's mass.

The direction of the force matters just as much as its size. Write $\mathbf r_i$ for the vector from the center of mass to foot $i$. Then $\mathbf r_i\times \mathbf f_i$ is the moment created by that force. A 56 N vertical force whose line of action passes 4 cm ahead of the center of mass creates a pitch moment of magnitude $56\times0.04\approx2.2$ N·m. This is why the location of the stance foot can change whether a step helps the body recover or makes it tip further.

The foot also needs grip. In a forward-only example, $|f_x|\leq \mu f_z$, where $f_z$ is the upward force and $\mu$ is the friction coefficient. With $\mu=0.5$ and $f_z=28$ N, the foot can transmit about 14 N horizontally in that direction before reaching the modeled friction limit.

## MPC plans forces across the next few steps

Model predictive control (MPC) asks what forces the feet should apply now, given where I want the body to be over the next few time steps. The repository's walking mode uses a single-rigid-body approximation. It tracks the body position, orientation, linear velocity, and angular velocity. The leg geometry enters through the vectors $\mathbf r_i$. With a foot moment $\mathbf m_i$ and body inertia $I$ in world coordinates, the rotational part of the simplified prediction is

$$
I\dot{\boldsymbol\omega}\approx
\sum_{i\in\{L,R\}}
\left(\mathbf r_i\times\mathbf f_i+\mathbf m_i\right).
$$

Here $\boldsymbol\omega$ is angular velocity. The approximation uses the inertia and foot moment arms at the operating pose and omits the gyroscopic term from the full rotation dynamics. Together with Newton's law, it gives a discrete prediction $x_{k+1}=A_d x_k+B_d u_k$. The state $x_k$ describes the body at step $k$, and the input $u_k$ contains the contact forces and moments. In the forward direction alone, the update reads $v_{k+1}=v_k+\Delta t(f_{L,x}+f_{R,x})/m$. The same 5 N applied for 0.1 s changes the predicted speed by about 0.088 m/s.

The controller looks ahead over ten prediction steps. It chooses a force sequence by minimizing an error term and an effort term

$$
\min_{u_0,\ldots,u_{N-1}}
\sum_{k=0}^{N-1}
\left(\|x_{k+1}-x_{k+1}^{\mathrm{ref}}\|_Q^2
+\|u_k\|_R^2\right).
$$

The notation $\|z\|_Q^2=z^\top Qz$ means that $Q$ weights different errors, such as forward speed and body pitch. The matrix $R$ penalizes large forces and moments. The gait schedule supplies the stance and swing intervals, so the optimizer can use the stance foot, respect friction limits, and budget zero contact force for a swing foot. The controller uses the first action and solves again with the new state. That repeated replanning is what makes the horizon *recede*.

The numerical examples above use the 5.70 kg MuJoCo model. The MPC solver in this checkout passes 19 kg into its prediction equations, so those examples are an explanation of the model rather than a reproduction of its current MPC tuning.

## WBC works out the torques for the articulated robot

Whole-body control (WBC) starts from the full robot, including the torso and each moving link. In the repository's WBC mode, the dynamics constraint in the optimizer has the form

$$
M(q)\ddot q+h(q,\dot q)
=S^\top\tau + J_L^\top\lambda_L+J_R^\top\lambda_R.
$$

$M$ is the mass matrix. It tells you how hard it is to accelerate each coordinate, and why torquing one joint can accelerate another. The term $h$ includes gravity and forces due to the current motion. The selector $S$ places the motor torques in the joint coordinates. The torso is a floating base, so there is no motor torque on its six base coordinates.

Each $\lambda_i$ collects the contact force and moment at a foot. The foot Jacobian $J_i$ maps body and joint velocities to foot velocity. Its transpose maps a wrench at the foot back to forces and torques on the body and joints. For instance, a 20 N force acting with a 0.1 m perpendicular moment arm contributes 2 N·m about that joint. $J_i^\top\lambda_i$ is the same calculation across all coordinates at once.

The WBC optimizer chooses accelerations $\ddot q$, contact wrenches $\lambda_i$, and motor torques $\tau$ together. It trades off tracking the desired body acceleration against using large joint accelerations, forces, and torques. The solution also has to satisfy the dynamics above and respect contact and motor bounds. A separate swing-foot controller contributes torque to move the unloaded foot. The knee coupling gives another constraint to account for: differentiating $\phi=q_c-q_k=0$ twice yields $\ddot q_c-\ddot q_k=0$ for ideal motion. If numerical drift makes the angles or velocities disagree, a constraint controller can command $\ddot\phi=-2\beta\dot\phi-\alpha^2\phi$ to bring them back together.

In this checkout, MPC walking and WBC are separate controller modes. Both use the C++ simulation interface built on MuJoCo and the Unitree SDK. The 39-second video demonstrates the timed joint-space gait and PD control from the first sections, under the conditions shown.
