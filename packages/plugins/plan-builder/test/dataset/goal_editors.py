"""
Stand-in goal editors for the plan builder's tests: one for Tracy's picking skills, one
for every robot, one that fails to load.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from http import HTTPStatus
from pathlib import Path

from typing_extensions import Dict

from cramera.http.messages import Request, Response
from cramera_plan_builder.exceptions import PlanBuilderError
from cramera_plan_builder.goal_editors import GoalEditor, GoalEditorFit, RouteHandler
from cramera_plan_builder.services import PlanBuilderServices
from cramera_protocol.goal_editors import GeneratedPlan, GoalGeneration
from cramera_protocol.plan_builder import PlanStep

# %% editors


@dataclass
class UnreachableGoal(PlanBuilderError):
    """
    A goal the stand-in generator refuses.
    """

    goal: str
    """
    The refused goal.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return f"The goal {self.goal!r} cannot be reached."


@dataclass
class PickingGoalEditor(GoalEditor):
    """
    Generates one pick step per object the goal names, for a robot with Tracy's picking
    skill.
    """

    def title(self) -> str:
        return "Picking"

    def description(self) -> str:
        return "Click the objects to pick."

    def fit(self) -> GoalEditorFit:
        return GoalEditorFit(robots=["cram.tracy"], skills=["pick"])

    def web_directory(self) -> Path:
        return Path(__file__).parent / "goal_editor_web"

    def module(self) -> str:
        return "editor.js"

    def generate(
        self, *, generation: GoalGeneration, services: PlanBuilderServices
    ) -> GeneratedPlan:
        if generation.goal == "unreachable":
            raise UnreachableGoal(generation.goal)
        steps = [
            PlanStep(identifier=f"pick_{name}", action="PickUpAction", skill="pick")
            for name in generation.goal
        ]
        start = generation.plan
        robot = replace(start.robots[0], steps=steps)
        return GeneratedPlan(
            plan=replace(start, robots=[robot]),
            summary=[f"Pick the {name}" for name in generation.goal],
        )

    def routes(self, *, services: PlanBuilderServices) -> Dict[str, RouteHandler]:
        return {
            "zones": lambda request: Response.of_json(
                {
                    "zones": [
                        zone.to_json()
                        for zone in (
                            []
                            if services.profile.profile is None
                            else services.profile.profile.zones
                        )
                    ]
                }
            ),
            "objects": lambda request: Response.of_json(
                {
                    "objects": [
                        o.identifier
                        for o in request.document(GoalGeneration).plan.objects
                    ]
                }
            ),
        }


@dataclass
class SentenceGoalEditor(PickingGoalEditor):
    """
    Suits every robot.
    """

    def title(self) -> str:
        return "A sentence"

    def description(self) -> str:
        return "Type what the robot should do."

    def fit(self) -> GoalEditorFit:
        return GoalEditorFit()


@dataclass
class BrokenGoalEditor(PickingGoalEditor):
    """
    Fails while it is created.
    """

    def __post_init__(self) -> None:
        raise RuntimeError("the editor's model is missing")
