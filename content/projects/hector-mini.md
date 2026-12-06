<figure class="project-figure">
  <video controls playsinline preload="none" poster="/images/hector-mini/walking-poster.webp" aria-label="HECTOR Mini walking and turning in MuJoCo"><source src="/files/hector-mini/walking-simulation.mp4" type="video/mp4"><a href="/files/hector-mini/walking-simulation.mp4">Watch the walking simulation</a></video>
  <figcaption>One continuous 39-second MuJoCo run on level ground. Joint torques drive the robot, and MuJoCo computes the foot contacts and body motion. The quarry and camera were added for the render.</figcaption>
</figure>

Junheng Li developed HECTOR Mini at USC's Dynamic Robotics and Control Laboratory (DRCL) during his PhD. He mentored my work on design and control co-optimization for the platform. I like starting with his geared knee because it's a place where a mechanical choice changes the equations the controller has to solve. [Junheng Li’s original HECTOR Mini write-up](https://junhengl.github.io/posts/2025/08/blog-post-1/)

[Jump to my reinforcement learning experiment](#reinforcement-learning). It includes a separate walk–run–walk video and a comparison of foot loads.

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

<h2 id="reinforcement-learning">A reinforcement learning experiment in MuJoCo</h2>

I did this as a side project to understand locomotion better. Junheng's HECTOR Mini gave me a concrete problem to play with. Could I teach the same robot to walk, speed up into a run, then settle back into a walk? Once I had both gaits, I noticed that the run looked like a series of quick hops. I wanted to see whether I could get longer steps and softer landings, especially given the robot's printed feet.

<figure class="project-figure">
  <video controls playsinline preload="none" poster="/images/hector-mini/reinforcement-learning-poster.webp" aria-label="HECTOR Mini walking, running with a learned policy, and returning to a walk"><source src="/files/hector-mini/reinforcement-learning.mp4" type="video/mp4"><a href="/files/hector-mini/reinforcement-learning.mp4">Watch the reinforcement learning rollout</a></video>
  <figcaption>A continuous 33-second MuJoCo rollout at real speed. The speed command ramps up and down over 5.5 seconds. Blender renders the recorded robot poses on a level lane, and the footstep sound is synthesized from the recorded contact timing.</figcaption>
</figure>

### What the policy controls

In reinforcement learning, a **policy** is a rule that maps what the robot observes to an action. Every 10 ms, I gave the policy the commanded speed, the point in the gait cycle, the torso's orientation and velocity, the joint angles and velocities, contact flags, and its previous action. It outputs five corrections per leg for hip yaw, hip roll, hip pitch, the coupled knee, and ankle pitch. I started from a periodic gait so the network could learn how to adjust a step while the robot was already trying to take it.

Write $q^{\mathrm{ref}}(\phi_t,v_t^*)$ for the joint targets of the reference gait at phase $\phi_t$ and commanded speed $v_t^*$. If $a_t$ is the policy action, a compact way to write the controller is

$$
q_t^* = q^{\mathrm{ref}}(\phi_t,v_t^*) + D a_t,
\qquad
\tau_t = \operatorname{clip}\left(K_p(q_t^*-q_t)-K_d\dot q_t,\,-\tau_{\max},\,\tau_{\max}\right).
$$

The scales in $D$ convert the normalized actions to joint-angle corrections. For example, $a=0.2$ on a hip-pitch channel with a scale of $0.26$ rad adds about $0.052$ rad, or $3^\circ$, to that joint's target at full running blend. PD control turns the target into torque at 1 kHz, the same rate at which MuJoCo integrates the motion. The two knee torque contributions go through one driven channel per leg, with the modeled $17$ N·m cap applied to their sum. I also used human walk and run clips as references for the shape of the ankle path and the foot's pitch, scaled to HECTOR Mini. [DeepMimic motion examples](https://github.com/xbpeng/DeepMimic/tree/master/data/motions)

### What the policy learns from a landing

A **reward** is a number the controller gets after each action. I rewarded forward speed tracking, balance, and appropriate foot contacts for the gait phase. I penalized sideways drift, slip at loaded contacts, abrupt corrections, and large ground forces. One part of the running reward measures the largest normal force $F_{z,t}$ across both feet during a 10 ms policy interval, then scales it by body weight:

$$
b_t = \frac{F_{z,t}}{mg},
\qquad
p_t = 0.34\left[\min(3.4,\max(0,b_t-2.2))\right]^2.
$$

At full running blend, the reward subtracts $p_t$. At twice body weight this term is zero. At four times body weight it subtracts about $1.10$ from the reward for that interval. The reward also penalizes spending too long in the air. In the reference gait I increased the time available for each step and reduced the ankle push-off. I briefly softened the knee and ankle position gains around touchdown and increased their damping so the leg could yield as the foot took load.

I trained with **proximal policy optimization** (PPO). During training, the policy samples actions around the output of its neural network. I let several copies of the robot try those actions in MuJoCo and recorded the resulting rewards. A second network, the *critic*, predicts the discounted sum of future rewards from the current observation. If its prediction is $V(o_t)$ and the latest reward is $r_t$, then $r_t+0.995V(o_{t+1})-V(o_t)$ measures how much that step surprised it. I used a weighted sum of these errors to estimate $\hat A_t$, the *advantage* of the sampled action. PPO uses the ratio $\rho_t$ between the new and old policies' probability densities for that action:

$$
\rho_t(\theta)=\frac{\pi_\theta(a_t\mid o_t)}{\pi_{\mathrm{old}}(a_t\mid o_t)},
\qquad
L(\theta)=\mathbb E_t\left[
\min\left(\rho_t\hat A_t,
\operatorname{clip}(\rho_t,0.8,1.2)\hat A_t\right)
\right].
$$

Here $o_t$ is the observation, $\theta$ contains the new policy's weights, and the expectation averages over the sampled steps. For a helpful action, the clipped term stops offering extra credit once the new policy makes that action more than 20% likelier in the sampled data. That lets me reuse a batch of simulated steps for several updates without rewarding large changes to the policy on every batch. Once I liked the walk, I froze its controller and blended toward the learned running controller as the gait command increased. [Schulman et al., Proximal Policy Optimization Algorithms](https://arxiv.org/abs/1707.06347)

### Longer steps and lower typical impact

I compared the earlier and final running policies over 45 seconds at the same speed command, $0.63$ m/s, from the same three perturbed starts. The earlier policy averaged $0.632$ m/s and took 3.68 steps/s. The final policy averaged $0.607$ m/s and took 3.09 steps/s. Dividing forward speed by cadence gives the mean forward distance per step. For the final gait, that's $0.607/3.09\approx0.196$ m.

| Running measurement | Earlier policy | Final policy |
| --- | ---: | ---: |
| Forward distance per step | 17.2 cm | 19.6 cm |
| Steps per second | 3.68 | 3.09 |
| Time with both feet off the floor | 21% | 14% |
| Median landing-force peak | 4.28× body weight | 3.19× body weight |
| 95th percentile of landing-force peaks | 4.63× body weight | 4.29× body weight |

I measured each landing peak as the highest total normal force in the first 120 ms after an alternating footfall. The typical landing load went down about 25%, and the upper tail improved more modestly. The final policy completed nine 45-second running trials at nominal settings and three 30-second trials with lower modeled grip and torque. Four 33-second walk–run–walk trials completed with a 5.5-second ramp. A faster ramp at a higher speed command produced one fall in three trials.

<figure class="project-figure">
  <img src="/images/hector-mini/running-loads.webp" width="1485" height="775" loading="lazy" alt="Ground reaction force over the same duration before and after the running update. The final gait has fewer peaks and many landings are softer, though large peaks remain.">
  <figcaption>Equal-duration excerpts at the same commanded speed. The plot shows the peak total normal force in each 10 ms interval, normalized by the robot's weight.</figcaption>
</figure>

The experiment stayed in simulation. I used the repository's model with a simplified sole contact model and treated friction, compliance, and motor limits as modeling assumptions. Real-to-sim calibration using hardware measurements and on-robot tests would be separate experiments. The force traces helped me understand why the first run looked so abrupt. The stress and fatigue life of an actual printed foot remain open questions.
