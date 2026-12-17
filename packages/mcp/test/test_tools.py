"""
The tools as an agent calls them: what they send to the plan builder's routes, what they
answer, and that nothing reaches the real robot.
"""

from __future__ import annotations

import asyncio

from mcp import Client
from mcp.server.mcpserver import MCPServer

from cramera_protocol.grounding import DiagnosticCode
from cramera_protocol.plan_builder import (
    PlanBuilderRoute,
    RunEvent,
    RunEventKind,
    RunMode,
    RunState,
    RunStatus,
    StepState,
)
from cramera_protocol.validation import (
    StepFailureReason,
    StepValidation,
    StepVerdict,
    ValidationReport,
)
from cramera_mcp.exceptions import (
    AttachedToRealRobot,
    NoWorkingPlan,
    RealRunNotStoppable,
    ViewerUnreachable,
)
from cramera_mcp.simulation import SimulationMode
from cramera_mcp.tools import ToolName
from cramera_mcp.viewer import ViewerClient

from .conftest import ToolFailure, call_tools
from .dataset.plan_builder_stand_in import PlanBuilderStandIn

# %% the offered tools


def listed_tools(server: MCPServer) -> list:
    async def listing() -> list:
        async with Client(server) as client:
            return (await client.list_tools()).tools

    return asyncio.run(listing())


def test_the_server_offers_exactly_the_plan_builder_tools(server: MCPServer):
    assert {tool.name for tool in listed_tools(server)} == {
        name.value for name in ToolName
    }


def test_no_tool_names_the_real_robot_its_connection_or_its_preflight(
    server: MCPServer,
):
    for tool in listed_tools(server):
        for word in ("robot", "real", "preflight", "connection"):
            assert word not in tool.name


def test_every_tool_is_described(server: MCPServer):
    for tool in listed_tools(server):
        assert len(tool.description) > 80, tool.name


def test_set_plan_describes_the_plan_format_and_the_placements(server: MCPServer):
    description = next(
        t.description for t in listed_tools(server) if t.name == ToolName.SET_PLAN
    )
    for placement in ('"into"', '"on_top_of"', '"zone"', '"marker"', '"pose"'):
        assert placement in description


def test_simulation_modes_are_the_two_simulated_run_modes_only():
    assert {mode.run_mode for mode in SimulationMode} == {
        RunMode.PERFORM,
        RunMode.SIMULATE,
    }


# %% the working plan


def test_a_tool_needing_the_working_plan_says_how_to_start_one(server: MCPServer):
    (answer,) = call_tools(server, (ToolName.GET_PLAN, {}))
    assert isinstance(answer, ToolFailure) and NoWorkingPlan().message() in answer


def test_a_new_plan_is_a_copy_of_the_site_s_scene(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    (answer,) = call_tools(
        server, (ToolName.NEW_PLAN, {"name": "kitting", "task": "Fill the tote."})
    )
    assert answer["plan"]["name"] == "kitting"
    assert answer["plan"]["task"] == "Fill the tote."
    assert answer["plan"]["objects"] == stand_in.catalog["twin"]["objects"]
    assert answer["plan"]["robots"][0]["steps"] == []


def test_a_template_loads_as_the_working_plan(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    template = stand_in.catalog["templates"][0]
    loaded, current = call_tools(
        server,
        (ToolName.LOAD_TEMPLATE, {"template": template["id"]}),
        (ToolName.GET_PLAN, {}),
    )
    assert current["plan"]["name"] == template["plan"]["name"]
    assert len(current["steps"]) == len(template["plan"]["robots"][0]["steps"])


def test_set_plan_answers_the_plan_builder_s_refusal_and_keeps_the_plan(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    stand_in.demo_refusal = "Step 2 (pick) has no grasp."
    plan = stand_in.catalog["templates"][0]["plan"]
    answer, current = call_tools(
        server, (ToolName.SET_PLAN, {"plan": plan}), (ToolName.GET_PLAN, {})
    )
    assert answer["accepted"] is False and answer["reason"] == stand_in.demo_refusal
    assert stand_in.posted(PlanBuilderRoute.DEMO)[0]["name"] == plan["name"]
    assert current["plan"]["name"] == plan["name"]


def test_set_plan_refuses_a_document_that_is_no_plan_with_the_reason(server: MCPServer):
    (answer,) = call_tools(server, (ToolName.SET_PLAN, {"plan": {"robots": []}}))
    assert (
        isinstance(answer, ToolFailure)
        and "The plan cannot be read" in answer
        and "name" in answer
    )


def test_saving_twice_overwrites_the_saved_plan(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    first, second = call_tools(
        server,
        (ToolName.LOAD_TEMPLATE, {"template": stand_in.catalog["templates"][0]["id"]}),
        (ToolName.SAVE_PLAN, {}),
        (ToolName.SAVE_PLAN, {}),
    )[1:]
    assert first["savedAs"] == second["savedAs"]
    assert stand_in.posted(PlanBuilderRoute.PLANS)[1]["id"] == first["savedAs"]
    assert first["pageAddress"].endswith(f"builder.html?plan={first['savedAs']}")


# %% validation


def test_validation_posts_the_working_plan_and_answers_the_failing_step(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    template = stand_in.catalog["templates"][0]
    steps = template["plan"]["robots"][0]["steps"]
    stand_in.validation = ValidationReport(
        steps=[
            StepValidation(step=steps[0]["id"], verdict=StepVerdict.VALID),
            StepValidation(
                step=steps[1]["id"],
                verdict=StepVerdict.FAILED,
                reason=StepFailureReason.UNREACHABLE,
                detail="The screwdriver lies 0.2 m beyond the left arm's reach.",
            ),
        ],
        seconds=3.0,
    ).to_json()
    answer = call_tools(
        server,
        (ToolName.LOAD_TEMPLATE, {"template": template["id"]}),
        (ToolName.VALIDATE_PLAN, {}),
    )[1]
    assert (
        stand_in.posted(PlanBuilderRoute.VALIDATE)[0]["plan"]["name"]
        == template["plan"]["name"]
    )
    assert answer["passed"] is False
    assert answer["diagnostics"][0]["code"] == DiagnosticCode.STEP_UNREACHABLE.value
    assert answer["diagnostics"][0]["stepIndex"] == 1
    assert "beyond the left arm's reach" in answer["summary"]


# %% simulation


def test_simulating_posts_the_run_mode_of_the_simulation_asked_for(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    stand_in.run_statuses = [
        RunStatus(state=RunState.FINISHED, mode=RunMode.PERFORM).to_json()
    ]
    template = {"template": stand_in.catalog["templates"][0]["id"]}
    call_tools(
        server,
        (ToolName.LOAD_TEMPLATE, template),
        (ToolName.SIMULATE_PLAN, {"physics": False, "wait_seconds": 5}),
        (ToolName.SIMULATE_PLAN, {"physics": True, "wait_seconds": 5}),
    )
    assert [run["mode"] for run in stand_in.posted(PlanBuilderRoute.RUN)] == [
        SimulationMode.NO_PHYSICS.run_mode.value,
        SimulationMode.PHYSICS.run_mode.value,
    ]


def test_a_simulation_answers_its_failing_step_and_why(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    template = stand_in.catalog["templates"][0]
    steps = template["plan"]["robots"][0]["steps"]
    stand_in.run_statuses = [
        RunStatus(
            state=RunState.FAILED,
            mode=RunMode.PERFORM,
            return_code=1,
            log="planning...\nthe bolt slipped",
            events=[
                RunEvent(
                    kind=RunEventKind.STEP, step=steps[0]["id"], state=StepState.DONE
                ),
                RunEvent(
                    kind=RunEventKind.STEP,
                    step=steps[1]["id"],
                    state=StepState.FAILED,
                    reason="no grasp found",
                ),
            ],
        ).to_json()
    ]
    answer = call_tools(
        server,
        (ToolName.LOAD_TEMPLATE, {"template": template["id"]}),
        (ToolName.SIMULATE_PLAN, {"wait_seconds": 5}),
    )[1]
    assert answer["state"] == RunState.FAILED.value and answer["ended"] is True
    assert answer["stepsDone"] == 1 and answer["stepsTotal"] == len(steps)
    assert (
        answer["failure"]
        == f"Failed at step 2 ({steps[1]['skill']}, {steps[1]['id']}): no grasp found"
    )
    assert answer["logTail"] == ["planning...", "the bolt slipped"]


# %% simulation only


def test_attached_to_the_real_robot_nothing_is_validated_simulated_or_stopped(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    stand_in.attach_to_real_robot()
    answers = call_tools(
        server,
        (ToolName.LOAD_TEMPLATE, {"template": stand_in.catalog["templates"][0]["id"]}),
        (ToolName.VALIDATE_PLAN, {}),
        (ToolName.SIMULATE_PLAN, {"wait_seconds": 0}),
        (ToolName.STOP_SIMULATION, {}),
    )[1:]
    for answer in answers:
        assert (
            isinstance(answer, ToolFailure)
            and AttachedToRealRobot().message() in answer
        )
    assert stand_in.posted(PlanBuilderRoute.VALIDATE) == []
    assert stand_in.posted(PlanBuilderRoute.RUN) == []
    assert stand_in.posted(PlanBuilderRoute.RUN_STOP) == []


def test_a_run_on_the_real_robot_is_never_stopped_by_an_agent(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    stand_in.run_statuses = [
        RunStatus(state=RunState.RUNNING, mode=RunMode.ROBOT).to_json()
    ]
    (answer,) = call_tools(server, (ToolName.STOP_SIMULATION, {}))
    assert isinstance(answer, ToolFailure) and RealRunNotStoppable().message() in answer
    assert stand_in.posted(PlanBuilderRoute.RUN_STOP) == []


def test_a_simulation_is_stopped_as_the_page_stops_it(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    stand_in.run_statuses = [
        RunStatus(state=RunState.RUNNING, mode=RunMode.PERFORM).to_json()
    ]
    (answer,) = call_tools(server, (ToolName.STOP_SIMULATION, {}))
    assert answer["state"] == RunState.STOPPED.value
    assert stand_in.posted(PlanBuilderRoute.RUN_STOP) == [{}]


# %% the platform not answering


def test_a_platform_that_does_not_answer_is_named(
    application, stand_in: PlanBuilderStandIn
):
    application.viewer = ViewerClient(url="http://127.0.0.1:9", timeout=2)
    (answer,) = call_tools(application.server(), (ToolName.GET_SITE, {}))
    assert isinstance(answer, ToolFailure)
    assert (
        ViewerUnreachable(url="http://127.0.0.1:9", reason="x").message().split(" (")[0]
        in answer
    )


# %% reading the site


def test_the_site_names_its_robot_skills_with_their_fields_zones_and_scene(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    (site,) = call_tools(server, (ToolName.GET_SITE, {}))
    profile = stand_in.catalog["profile"]
    assert site["environment"] == profile["environment"]
    assert site["robot"]["model"] == profile["robot"]
    assert [skill["id"] for skill in site["skills"]] == [
        s["id"] for s in profile["skills"]
    ]
    place = next(skill for skill in site["skills"] if skill["action"] == "place")
    assert {f["name"] for f in place["fields"]} == {
        "object_designator",
        "target_location",
    }
    assert next(f for f in place["fields"] if f["name"] == "target_location")[
        "acceptsDestination"
    ]
    assert [zone["id"] for zone in site["zones"]] == [z["id"] for z in profile["zones"]]
    assert [o["id"] for o in site["sceneObjects"]] == [
        o["id"] for o in stand_in.catalog["twin"]["objects"]
    ]
    assert site["simulationModes"] == [mode.value for mode in SimulationMode]


def test_object_models_are_found_by_all_words_and_containers_are_marked(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    totes, nothing, every = call_tools(
        server,
        (ToolName.LIST_OBJECTS, {"search": "TOTE handle"}),
        (ToolName.LIST_OBJECTS, {"search": "tote", "group": "no such group"}),
        (ToolName.LIST_OBJECTS, {}),
    )
    assert [o["id"] for o in totes["objects"]] == [
        "aicor/objects/containers/rail_tote/model.urdf"
    ]
    assert totes["objects"][0]["container"] is True
    assert nothing["count"] == 0
    assert every["count"] == len(stand_in.catalog["objects"])


def test_saved_plans_are_listed_and_opened_as_the_working_plan(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    answers = call_tools(
        server,
        (ToolName.LOAD_TEMPLATE, {"template": stand_in.catalog["templates"][0]["id"]}),
        (ToolName.SAVE_PLAN, {}),
        (ToolName.NEW_PLAN, {"name": "other", "task": "Another."}),
        (ToolName.LIST_SAVED_PLANS, {}),
        (ToolName.OPEN_SAVED_PLAN, {"plan_id": "plan-1"}),
        (ToolName.GET_PLAN, {}),
    )
    assert [p["id"] for p in answers[3]["plans"]] == ["plan-1"]
    assert answers[5]["savedAs"] == "plan-1"
    assert (
        answers[5]["plan"]["name"] == stand_in.catalog["templates"][0]["plan"]["name"]
    )
