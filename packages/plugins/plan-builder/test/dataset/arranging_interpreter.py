#!/usr/bin/env python3
"""
Stands in for the interpreter running cramera-bridge's arrangement check: called as
``<interpreter> -m <module> <order file> <answer file>``, once its input closes, it
writes that each moved body stood at the origin of x = 1 under a top covering 1 m by
2 m around it at 0.8 m, and that a body moved to a negative x runs into the plan's
first robot.
"""

import json
import sys

_, _, order_file, answer_file, *_ = sys.argv[1:]
sys.stdin.read()
with open(order_file, encoding="utf-8") as order:
    written = json.load(order)
robots = written["demo"]["plan"]["robots"]
with open(answer_file, "w", encoding="utf-8") as answer:
    json.dump(
        {
            "bodies": [
                {
                    "body": moved["body"],
                    "original": [1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0],
                    "support": {
                        "area": {"minX": 0.5, "maxX": 1.5, "minY": -1.0, "maxY": 1.0},
                        "top": 0.8,
                    },
                    "obstacles": [robots[0]["id"]] if moved["pose"][0] < 0 else [],
                }
                for moved in written["bodies"]
            ]
        },
        answer,
    )
