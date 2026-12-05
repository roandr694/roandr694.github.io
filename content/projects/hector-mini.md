<figure class="project-figure">
  <video controls playsinline preload="none" poster="/images/hector-mini/walking-poster.webp" aria-label="HECTOR Mini walking and turning in MuJoCo"><source src="/files/hector-mini/walking-simulation.mp4" type="video/mp4"><a href="/files/hector-mini/walking-simulation.mp4">Watch the walking simulation</a></video>
  <figcaption>One continuous 39-second MuJoCo run. The robot walks and turns on simulated level ground. The quarry and tracking camera were added for the render.</figcaption>
</figure>

## The robot

Junheng Li developed HECTOR Mini at USC's Dynamic Robotics and Control Laboratory (DRCL) during his PhD. The project explored a more affordable, 3D-printed biped for locomotion research. Junheng mentored my work on mechanical design and control co-optimization for the platform at DRCL. His project write-up explains why he chose a geared knee after working with belt and linkage transmissions on the earlier HECTOR robots. [Junheng Li’s HECTOR Mini write-up](https://junhengl.github.io/posts/2025/08/blog-post-1/)

The MuJoCo model has six motor commands per leg. Three axes orient the hip, two coupled pitch joints model the geared knee, and a pitch joint moves the ankle. The repository pairs this model with a C++ simulator built on MuJoCo and the Unitree SDK. It also contains model predictive control (MPC), whole-body control (WBC), and a learned locomotion policy.

## The walking demo

The demo uses a standalone C++ controller that alternates the legs through a timed stepping cycle. Feedback from the simulated torso orientation and velocity adjusts the joint targets. A proportional–derivative controller converts joint position error and velocity into torque, and MuJoCo computes the resulting motion and ground contact. The run used motor torques and ground contact without a virtual support force. It shows a level-ground simulation using this gait controller, with hardware performance still to be tested.
