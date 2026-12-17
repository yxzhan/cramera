Describe the site the platform works at now; read it before composing a plan.

Returns: the environment (the plan's "environment"); the robot (model, label, the pose
it stands at); the simulation modes it offers; its skills, each with the action a step
names, the fixed values a step carries and the fields a step fills in (name, kind,
whether required, enumeration members, meaning; "acceptsDestination": the field takes
a destination object as set_plan describes, such as {"placement": "into", ...}); the zones (rectangles on the floor
plan, x and y in metres, that a place step can name); the objects of the site's scene
with their models and poses (a pose's z is the height it rests at); the templates; and
the address of the plan builder page a person watches.

Not listed: the environment's built-in furniture (its tables, chairs, workbenches); a
collision message of validate_plan names the body hit.
