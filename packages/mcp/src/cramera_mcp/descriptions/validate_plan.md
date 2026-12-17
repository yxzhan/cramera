Validate the working plan as the page's Validate button does: every step of the robot
is tried in a copy of the digital twin, in order (kinematics, reach, collisions, grasps,
placements). Takes from a few seconds to a few minutes.

Returns "passed", a summary sentence and a finding for every step that did not simply
hold: a stable code (step.unreachable, step.collision, step.unsuccessful, ...), the
step's number, a message and the planner's own detail, which usually says what to
change. Steps after the first failing one are reported as unchecked. A plan the plan
builder refuses before trying a step comes back as one plan.refused finding.
