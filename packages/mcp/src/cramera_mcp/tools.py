"""
The MCP tools over the plan builder: what an agent may read, edit, validate, simulate
and save.

No tool starts, stops or configures a run on the real robot.
"""

from __future__ import annotations

import functools
import json
import time
import urllib.error
from dataclasses import dataclass
from enum import StrEnum
from importlib.resources import files

from pydantic import Field
from typing_extensions import Annotated, Any, Callable, Dict, List

from cramera_protocol.exceptions import ProtocolError
from cramera_protocol.plan_builder import (
    ActionSchema,
    PlanBuilderCatalog,
    PlanDocument,
)
from cramera_mcp.exceptions import MalformedDocument, ViewerUnreachable
from cramera_mcp.reports import RunProgress
from cramera_mcp.session import PlanBuilderSession
from cramera_mcp.simulation import SimulationMode

from mcp.server.mcpserver import MCPServer
from mcp.types import ToolAnnotations

# %% names


class ToolName(StrEnum):
    """
    The tools' names, each described by the file of its name in ``descriptions``.
    """

    GET_SITE = "get_site"
    LIST_TEMPLATES = "list_templates"
    LOAD_TEMPLATE = "load_template"
    LIST_OBJECTS = "list_objects"
    NEW_PLAN = "new_plan"
    GET_PLAN = "get_plan"
    SET_PLAN = "set_plan"
    VALIDATE_PLAN = "validate_plan"
    SIMULATE_PLAN = "simulate_plan"
    GET_SIMULATION = "get_simulation"
    STOP_SIMULATION = "stop_simulation"
    SAVE_PLAN = "save_plan"
    LIST_SAVED_PLANS = "list_saved_plans"
    OPEN_SAVED_PLAN = "open_saved_plan"


class Guide(StrEnum):
    """
    The texts beside the tools' own: the server's instructions and the plan format.
    """

    INSTRUCTIONS = "instructions"
    PLAN_FORMAT = "plan_format"


def description_text(name: str) -> str:
    """
    :param name: A tool's or a guide's name.
    :return: Its text, shipped in ``descriptions/<name>.md``.
    """
    return (files("cramera_mcp") / "descriptions" / f"{name}.md").read_text()


def server_instructions() -> str:
    """
    :return: What the server tells an agent before it calls a tool: the workflow and
        the plan format.
    """
    return (
        f"{description_text(Guide.INSTRUCTIONS)}\n{description_text(Guide.PLAN_FORMAT)}"
    )


# %% errors the agent reads


def answered_to_agent(
    method: Callable[..., Any], viewer_url: str
) -> Callable[..., Any]:
    """
    :param method: A tool's method.
    :param viewer_url: The viewer's address, named when it does not answer.
    :return: The method, raising a document the plan builder cannot read and a viewer
        that does not answer as errors whose message the agent reads, where the MCP
        server would only say that the tool failed.
    """

    @functools.wraps(method)
    def tool(**arguments: Any) -> Any:
        # User-facing (approved exception): the agent reads why its plan cannot be
        # read or why the platform does not answer, and can act on it.
        try:
            return method(**arguments)
        except ProtocolError as error:
            raise MalformedDocument(reason=error.message()) from error
        except urllib.error.URLError as error:
            raise ViewerUnreachable(url=viewer_url, reason=str(error.reason)) from error

    return tool


# %% the person's edits

PAGE_CHANGE_NOTE = (
    "The person changed the plan in the plan builder page since your last change. "
    "The working plan is now their version: tools that read it use it, and a plan "
    "you set, start, load or open replaces it only once the person agrees in the "
    "page. Read it with get_plan before you change it."
)
"""
What an answer adds once the working plan became the person's edits in the page.
"""


# %% plan summaries


def step_lines(plan: PlanDocument) -> List[str]:
    """
    :param plan: A plan.
    :return: The performing robot's steps, one line each, numbered as the page numbers
        them, with their values.
    """
    robot = plan.performing_robot()
    if robot is None:
        return ["The plan has no robot."]
    return [
        f"{index + 1}. {step.identifier} {step.skill or step.action} {json.dumps(step.values)}"
        for index, step in enumerate(robot.steps)
    ] or ["No steps yet."]


def plan_answer(plan: PlanDocument) -> Dict[str, Any]:
    """
    :param plan: The working plan.
    :return: The plan as JSON and its steps in short.
    """
    return {"steps": step_lines(plan), "plan": plan.to_json()}


# %% the site


@dataclass(kw_only=True)
class SiteDescription:
    """
    What get_site says about the site, read from the plan builder's catalog.
    """

    catalog: PlanBuilderCatalog
    """
    The catalog the plan builder serves now.
    """

    page_address: str
    """
    The plan builder page's address.
    """

    def action_schema(self, action: str) -> ActionSchema | None:
        """
        :param action: An action's identifier.
        :return: Its schema in the catalog, or None.
        """
        return next(
            (schema for schema in self.catalog.actions if schema.name == action), None
        )

    def skills(self) -> List[Dict[str, Any]]:
        """
        :return: The profile's skills with the fields a step fills in.
        """
        profile = self.catalog.profile
        if profile is None:
            return []
        described = []
        for skill in profile.skills:
            schema = self.action_schema(skill.action)
            fields = (
                []
                if schema is None
                else [f for f in schema.fields if f.name in skill.fields]
            )
            described.append(
                {
                    "id": skill.identifier,
                    "label": skill.label,
                    "action": skill.action,
                    "documentation": skill.documentation,
                    "fixedValues": skill.values,
                    "fields": [
                        {
                            "name": f.name,
                            "kind": f.kind.value,
                            "required": f.required,
                            **({"members": f.members} if f.members else {}),
                            **(
                                {"acceptsDestination": True}
                                if f.accepts_surface
                                else {}
                            ),
                            "meaning": f.documentation.split("\n\n")[0].replace(
                                "\n", " "
                            ),
                        }
                        for f in fields
                    ],
                }
            )
        return described

    def to_json(self) -> Dict[str, Any]:
        """
        :return: The site as get_site answers it.
        """
        profile = self.catalog.profile
        twin = self.catalog.twin
        robot = None if twin is None else twin.performing_robot()
        environments = {e.name: e for e in self.catalog.environments}
        environment = None if profile is None else profile.environment
        return {
            "environment": environment,
            "environmentDescription": (
                environments[environment].task if environment in environments else None
            ),
            "robot": (
                None
                if profile is None
                else {
                    "model": profile.robot,
                    "label": profile.label,
                    "pose": None if robot is None else robot.pose.to_json(),
                    "robotId": None if robot is None else robot.identifier,
                }
            ),
            "simulationModes": [mode.value for mode in SimulationMode],
            "skills": self.skills(),
            "zones": (
                []
                if profile is None
                else [
                    {
                        "id": zone.identifier,
                        "label": zone.label,
                        "area": zone.area.to_json(),
                    }
                    for zone in profile.zones
                ]
            ),
            "sceneObjects": (
                []
                if twin is None
                else [
                    {"id": o.identifier, "model": o.model, "pose": o.pose.to_json()}
                    for o in twin.objects
                ]
            ),
            "templates": [
                {"id": t.identifier, "task": t.plan.task}
                for t in self.catalog.templates
            ],
            "planBuilderPage": self.page_address,
        }


# %% tools


@dataclass(kw_only=True)
class PlanBuilderTools:
    """
    The tools, each a method of this class over one working plan.
    """

    session: PlanBuilderSession
    """
    The working plan and the plan builder it is checked by.
    """

    poll_interval: float = 1.0
    """
    Seconds between two reads of a run's state while a tool waits for its end.
    """

    def get_site(self) -> Dict[str, Any]:
        return SiteDescription(
            catalog=self.session.catalog(),
            page_address=self.session.builder_page_address(),
        ).to_json()

    def list_templates(self) -> Dict[str, Any]:
        return {
            "templates": [
                {"id": t.identifier, "task": t.plan.task, "steps": step_lines(t.plan)}
                for t in self.session.catalog().templates
            ]
        }

    def load_template(
        self,
        template: Annotated[
            str, Field(description="The template's id, from list_templates.")
        ],
    ) -> Dict[str, Any]:
        return plan_answer(self.session.load_template(template))

    def list_objects(
        self,
        search: Annotated[
            str, Field(description="Words that must all appear; empty for all.")
        ] = "",
        group: Annotated[
            str, Field(description="Only this group; empty for all.")
        ] = "",
    ) -> Dict[str, Any]:
        words = search.lower().split()
        listed = []
        for model in self.session.catalog().objects:
            text = " ".join(
                [
                    model.identifier,
                    model.name,
                    model.description or "",
                    model.group or "",
                ]
            ).lower()
            if not all(word in text for word in words):
                continue
            if group and (model.group or "").lower() != group.lower():
                continue
            listed.append(
                {
                    "id": model.identifier,
                    "name": model.name,
                    **({"description": model.description} if model.description else {}),
                    **({"group": model.group} if model.group else {}),
                    **({"container": True} if model.container else {}),
                }
            )
        return {"count": len(listed), "objects": listed}

    def new_plan(
        self,
        name: Annotated[
            str,
            Field(description="Letters, digits, _ or -, words separated by spaces."),
        ],
        task: Annotated[str, Field(description="What the plan does, in one sentence.")],
    ) -> Dict[str, Any]:
        return plan_answer(self.session.new_plan(name, task))

    def get_plan(self) -> Dict[str, Any]:
        return {
            **plan_answer(self.session.plan()),
            "savedAs": self.session.saved_identifier,
            "pageAddress": self.session.page_address(),
        }

    def set_plan(
        self,
        plan: Annotated[
            Dict[str, Any], Field(description="The whole plan, in the plan format.")
        ],
    ) -> Dict[str, Any]:
        document = self.session.set_plan(plan)
        refusal = self.session.check()
        return {
            "accepted": refusal is None,
            **({"reason": refusal} if refusal is not None else {}),
            "steps": step_lines(document),
        }

    def validate_plan(self) -> Dict[str, Any]:
        return self.session.validate().to_json()

    def wait_for_end(self, progress: RunProgress, wait_seconds: float) -> RunProgress:
        """
        :param progress: A run's state.
        :param wait_seconds: How long to wait for its end at most.
        :return: Its state once it ended, or when the time is up.
        """
        deadline = time.monotonic() + wait_seconds
        while not progress.ended and time.monotonic() < deadline:
            time.sleep(self.poll_interval)
            progress = self.session.run_progress()
        return progress

    def simulate_plan(
        self,
        physics: Annotated[
            bool,
            Field(description="True for the physics simulation, false for kinematic."),
        ] = False,
        wait_seconds: Annotated[
            int,
            Field(description="How long to wait for the end, at most.", ge=0, le=3600),
        ] = 240,
    ) -> Dict[str, Any]:
        mode = SimulationMode.PHYSICS if physics else SimulationMode.NO_PHYSICS
        return self.wait_for_end(self.session.simulate(mode), wait_seconds).to_json()

    def get_simulation(
        self,
        wait_seconds: Annotated[
            int,
            Field(description="How long to wait for the end, at most.", ge=0, le=3600),
        ] = 0,
    ) -> Dict[str, Any]:
        return self.wait_for_end(self.session.run_progress(), wait_seconds).to_json()

    def stop_simulation(self) -> Dict[str, Any]:
        return self.session.stop().to_json()

    def save_plan(self) -> Dict[str, Any]:
        saved = self.session.save()
        return {
            "savedAs": saved.identifier,
            "name": saved.document.name,
            "pageAddress": self.session.page_address(),
        }

    def list_saved_plans(self) -> Dict[str, Any]:
        return {
            "plans": [summary.to_json() for summary in self.session.saved_plans().plans]
        }

    def open_saved_plan(
        self,
        plan_id: Annotated[
            str, Field(description="The saved plan's identity, from list_saved_plans.")
        ],
    ) -> Dict[str, Any]:
        return plan_answer(self.session.open_saved(plan_id))

    def noting_page_changes(self, method: Callable[..., Any]) -> Callable[..., Any]:
        """
        :param method: A tool's method.
        :return: The method working on the person's edits in a plan builder page, when
            they came after the agent's last change, and saying so in its answer.
        """

        @functools.wraps(method)
        def tool(**arguments: Any) -> Any:
            self.session.take_page_changes()
            answer = method(**arguments)
            if self.session.changed_in_page:
                self.session.changed_in_page = False
                answer = {**answer, "changedInPage": PAGE_CHANGE_NOTE}
            return answer

        return tool

    def tool_methods(self) -> Dict[ToolName, Callable[..., Any]]:
        """
        :return: The tool each method serves, by name.
        """
        return {
            ToolName.GET_SITE: self.get_site,
            ToolName.LIST_TEMPLATES: self.list_templates,
            ToolName.LOAD_TEMPLATE: self.load_template,
            ToolName.LIST_OBJECTS: self.list_objects,
            ToolName.NEW_PLAN: self.new_plan,
            ToolName.GET_PLAN: self.get_plan,
            ToolName.SET_PLAN: self.set_plan,
            ToolName.VALIDATE_PLAN: self.validate_plan,
            ToolName.SIMULATE_PLAN: self.simulate_plan,
            ToolName.GET_SIMULATION: self.get_simulation,
            ToolName.STOP_SIMULATION: self.stop_simulation,
            ToolName.SAVE_PLAN: self.save_plan,
            ToolName.LIST_SAVED_PLANS: self.list_saved_plans,
            ToolName.OPEN_SAVED_PLAN: self.open_saved_plan,
        }

    def register(self, server: MCPServer) -> None:
        """
        :param server: The server that offers the tools; read-only ones are marked so.
        """
        changing = {
            ToolName.LOAD_TEMPLATE,
            ToolName.NEW_PLAN,
            ToolName.SET_PLAN,
            ToolName.VALIDATE_PLAN,
            ToolName.SIMULATE_PLAN,
            ToolName.STOP_SIMULATION,
            ToolName.SAVE_PLAN,
            ToolName.OPEN_SAVED_PLAN,
        }
        for name, method in self.tool_methods().items():
            description = description_text(name)
            if name is ToolName.SET_PLAN:
                description = f"{description}\n{description_text(Guide.PLAN_FORMAT)}"
            server.add_tool(
                answered_to_agent(
                    self.noting_page_changes(method), self.session.viewer.url
                ),
                name=name.value,
                description=description,
                annotations=ToolAnnotations(
                    readOnlyHint=name not in changing, destructiveHint=False
                ),
                structured_output=False,
            )
