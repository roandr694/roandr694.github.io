<figure class="project-figure">
  <video controls playsinline preload="none" poster="/images/hector-mini/walking-poster.webp" aria-label="HECTOR Mini walking and turning in MuJoCo"><source src="/files/hector-mini/walking-simulation.mp4" type="video/mp4"><a href="/files/hector-mini/walking-simulation.mp4">Watch the walking simulation</a></video>
  <figcaption>One continuous 39-second MuJoCo run. The robot walks and turns on simulated level ground. The quarry and tracking camera were added for the render.</figcaption>
</figure>

## How the legs work

Junheng Li developed HECTOR Mini at USC's Dynamic Robotics and Control Laboratory (DRCL) during his PhD. He mentored my work on design and control co-optimization for the platform. One design choice I find especially interesting is the geared knee. Junheng wanted to explore a geared transmission after working with belts and linkages on the earlier HECTOR robots. He explains that decision in his [original project write-up](https://junhengl.github.io/posts/2025/08/blog-post-1/).

The hip can swing the leg forward and back, move it sideways, and rotate it about the vertical axis. The ankle pitches the foot relative to the shin. In the MuJoCo model, the geared knee is represented by two serial hinges with an equality constraint that makes their angles track each other. Bending one changes the configuration of the whole knee, so the controller has to account for that coupling when it works out where the foot is and what torque to apply.

The model has 12 motor command channels, six per leg. The two hinge coordinates at each knee are linked, so the twelve command channels describe ten independent joint motions. The simulation also has a free-floating torso. The motors act at the joints, and the robot can change its overall motion by exchanging forces with the ground through its feet.

## Planning the next few contacts with MPC

I think about walking in terms of two jobs. The stance foot supports and redirects the body. The swing foot has to clear the floor and reach a spot where it can take over. In the repository's model predictive control (MPC) walking mode, a gait schedule tells the planner which foot will be available to push on the ground during each part of the next few steps.

The planner treats the robot as a single rigid body for this calculation. It predicts how candidate ground forces will change the body's motion, chooses forces that track the desired motion, and replans as it gets new state estimates. There is also a swing-foot trajectory for moving the unloaded foot toward its next landing point. To make the scale concrete, the modeled robot has a mass of about 5.7 kg, so holding it still takes about 56 N of total upward force. With the weight evenly shared, that's about 28 N per foot. During single support, one foot has to carry nearly all of that load and also generate the forces needed to redirect the body.

## Working out the joint torques with WBC

The repository also has a whole-body control (WBC) mode. It uses the articulated model, including the individual links, their inertias, and how each joint affects the feet. Starting from a desired body motion, it solves an optimization problem for accelerations, contact forces, and joint torques together. The calculation accounts for limits such as foot friction and motor torque. A swing-foot controller adds torques to guide the unloaded leg. If the torso starts tipping, for example, the controller has to find a correction the stance foot can transmit through the floor.

In this checkout, MPC walking, whole-body control, and a learned policy are separate controller modes. They share the C++ simulation interface built around MuJoCo and the Unitree SDK.

## What drives the video

The video uses a standalone C++ gait controller. It gives each leg a timed stance and swing cycle and offsets the two legs by half a cycle. During swing, the hip brings the foot forward and the knee bends for clearance. Feedback from torso orientation and velocity adjusts the joint targets. At each joint, proportional control adds torque in response to position error, and derivative control damps the motion.

MuJoCo computes the motion from those motor torques, gravity, and foot contact. The 39-second run uses level ground and no virtual support force. It shows what the simpler controller does in this simulation. The MPC, WBC, and learned-policy modes described above are separate from this run.
