Plan format (JSON), as set_plan takes it:
{
  "name": "kitting",                       // letters, digits, _ or -, words by spaces
  "task": "what the plan does, one sentence",
  "environment": "<environment from get_site>",
  "robots": [{
    "id": "robot_1", "model": "<robot model from get_site>", "label": "<robot label>",
    "pose": [x, y, z, qx, qy, qz, qw],     // where the base starts (world, metres)
    "steps": [ {"id": "step_1", "skill": "<skill id>", "action": "<the skill's action>",
                "values": {<field>: <value>, ...}}, ... ]
  }],
  "selectedRobot": "robot_1",
  "objects": [ {"id": "screwdriver", "model": "<object id from list_objects>",
                "pose": [x, y, z, qx, qy, qz, qw]}, ... ]
}
- Every pose is [x, y, z, qx, qy, qz, qw] in world coordinates: metres, and a unit
  quaternion; [0, 0, 0.8, 0, 0, 0, 1] is upright, 0.8 m up. +x is ahead of a robot at
  the identity pose, +y to its left, +z up. A heading of yaw a about z is
  [0, 0, sin(a/2), cos(a/2)] as the last four numbers.
- An object's pose is its model's origin. Where that origin lies differs by model (a
  tool's or a tote's at its base, a cube's at its centre); the objects of get_site and
  of the templates rest on real surfaces of this environment, so copy their z for the
  same surface and the same kind of model.
- Step ids are unique ("step_1", "step_2", ...). Use the skills get_site lists: "skill"
  is the skill's id, "action" its action, and "values" holds the skill's fixed values
  plus the fields it lists.
- Field values by kind: an object (kind "body"): the object's id in the plan, such as
  "screwdriver", or "detected:<detect step id>" for what a detect step found; an
  enumeration: one of its members, such as "automatic" for an arm; a pose: the pose
  list; a number, a boolean or a text as JSON.
- A place step's "target_location" is a destination object with a "placement":
  - {"placement": "into", "object": "<container id>"}: into a container object (one
    list_objects marks "container": true, such as a tote); a free spot of its floor is
    found when the plan is grounded, and the object travels with the container.
  - {"placement": "on_top_of", "object": "<object id>"}: on top of another object.
  - {"placement": "zone", "zone": "<zone id>"}: into a zone of get_site, at the free
    spot within reach nearest its centre.
  - {"placement": "marker", "pose": [x, y, z, qx, qy, qz, qw]}: at that position and
    heading, resting on the surface below it (z is the surface height).
  - {"placement": "pose", "pose": [...]}: at exactly that pose.
- A pick step names the object to take in "grasp"; the robot takes it as its library
  model describes (list_objects: a tote by its handle, a tool from above). An arm of
  "automatic" lets the planner choose the arm that reaches.
- A robot drives with a navigate step ("target_location": the base pose to end at;
  the robot faces along the pose's x-axis). The templates (list_templates) show step
  orders that work for this robot, such as parking the arms before driving.
- Keep the robot clear of furniture: a base pose inside a table fails validation with
  a collision.
