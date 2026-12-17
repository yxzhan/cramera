#!/usr/bin/env python3
"""
Stands in for the interpreter running cramera-bridge's validator: called as
``<interpreter> -m <module> <order file> <report file> [<expected order file>]``, once
its input closes, it writes a report in which every step of the plan's selected robot
holds, unless the plan's task names the step that fails as unreachable; a passed report
passes a grounding on.

When the order names a motion file, it appends each step's motion to it first, as one
line of JSON each.
"""

import json
import sys

_, _, order_file, report_file, *_ = sys.argv[1:]
sys.stdin.read()
with open(order_file, encoding="utf-8") as order:
    written_order = json.load(order)
plan = written_order["demo"]["plan"]
[robot] = [robot for robot in plan["robots"] if robot["id"] == plan["selectedRobot"]]
if written_order.get("motionFile"):
    with open(written_order["motionFile"], "a", encoding="utf-8") as motions:
        for number, step in enumerate(robot["steps"], start=1):
            motion = {
                "step": step["id"],
                "number": number,
                "robot": robot["id"],
                "frames": [{"pose": [0, 0, 0, 0, 0, 0, 1]}],
            }
            motions.write(json.dumps(motion) + "\n")
steps = []
for step in robot["steps"]:
    if step["id"] == plan.get("task"):
        steps.append({"step": step["id"], "verdict": "failed", "reason": "unreachable"})
    else:
        steps.append({"step": step["id"], "verdict": "valid"})
written = {"steps": steps}
if all(step["verdict"] == "valid" for step in steps):
    written["grounding"] = {"demo": "stand-in", "steps": []}
with open(report_file, "w", encoding="utf-8") as report:
    json.dump(written, report)
