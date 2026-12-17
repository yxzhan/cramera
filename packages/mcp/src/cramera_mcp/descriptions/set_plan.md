Replace the working plan with the given plan, then ask the plan builder whether it
accepts it as it would accept a run: every required field given, only robots, objects,
skills and zones the site offers, and within the limits. Nothing is tried in the twin
yet; validate_plan does that.

Returns "accepted" and, when not, the plan builder's reason, plus the steps in short. A
plan that is not accepted is still kept, so it can be fixed with another set_plan.
