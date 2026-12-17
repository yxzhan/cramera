List the object models a plan can add as objects: each model's id (a plan object's
"model"), name, description, group and whether it is a container ("container": true:
a place step can put things "into" it). The description says how big it is, how it
lies and how the robot grasps it.

Filter with search (words matched against id, name, description and group, all must
match, case-insensitive) and group; without filters every model is listed, which is
long. An object of a plan is added in set_plan: {"id": "<your id>", "model": "<model
id>", "pose": [x, y, z, qx, qy, qz, qw]}.
