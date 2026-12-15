- **The Binder image builds `pr2_controllers_msgs` into its ROS overlay.** CRAM's
  coraplex imports giskardpy's PR2 gripper action server when its plan executors load,
  which needs the PR2's gripper action; the image's overlay now builds it from
  `pr2-config-iai/pr2_controllers`, as CRAM's own workspace does.
