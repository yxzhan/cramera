"""
The working plan as the open plan builder pages see it: each change an agent makes is
shared with them, and the person's edits shared back become the working plan, which the
agent is told.
"""

from __future__ import annotations

from mcp.server.mcpserver import MCPServer

from cramera_protocol.plan_builder import PlanBuilderRoute
from cramera_mcp.tools import PAGE_CHANGE_NOTE, ToolName

from .conftest import call_tools
from .dataset.plan_builder_stand_in import PlanBuilderStandIn


def shared_plans(stand_in: PlanBuilderStandIn) -> list:
    """
    :return: The plans the MCP server shared, in order.
    """
    return stand_in.posted(PlanBuilderRoute.SHARED_PLAN)


def test_every_change_of_the_working_plan_is_shared_with_the_pages(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    template = stand_in.catalog["templates"][0]
    loaded, started, _ = call_tools(
        server,
        (ToolName.LOAD_TEMPLATE, {"template": template["id"]}),
        (ToolName.NEW_PLAN, {"name": "kitting", "task": "Fill the tote."}),
        (ToolName.SET_PLAN, {"plan": template["plan"]}),
    )

    shared = shared_plans(stand_in)
    assert [plan["author"] for plan in shared] == ["agent"] * 3
    assert [plan["plan"] for plan in shared] == [
        loaded["plan"],
        started["plan"],
        loaded["plan"],
    ]
    assert stand_in.shared["version"] == 3


def test_a_saved_plan_is_shared_under_its_identity(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    template = stand_in.catalog["templates"][0]
    loaded, saved = call_tools(
        server,
        (ToolName.LOAD_TEMPLATE, {"template": template["id"]}),
        (ToolName.SAVE_PLAN, {}),
    )

    assert stand_in.shared["id"] == saved["savedAs"]
    assert stand_in.shared["plan"] == loaded["plan"]


def test_a_reading_tool_changes_nothing_in_the_pages(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    template = stand_in.catalog["templates"][0]
    call_tools(
        server,
        (ToolName.LOAD_TEMPLATE, {"template": template["id"]}),
        (ToolName.GET_PLAN, {}),
        (ToolName.GET_SITE, {}),
    )

    assert len(shared_plans(stand_in)) == 1


def test_the_person_s_edits_in_the_page_become_the_working_plan_and_the_agent_is_told(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    template = stand_in.catalog["templates"][0]
    call_tools(server, (ToolName.LOAD_TEMPLATE, {"template": template["id"]}))
    edited = {**template["plan"], "task": "Fill the tote twice."}
    stand_in.person_edits(edited)

    told, again = call_tools(server, (ToolName.GET_PLAN, {}), (ToolName.GET_PLAN, {}))

    assert told["plan"]["task"] == "Fill the tote twice."
    assert told["changedInPage"] == PAGE_CHANGE_NOTE
    assert again["plan"]["task"] == "Fill the tote twice."
    assert "changedInPage" not in again


def test_the_person_s_edits_are_validated_when_the_agent_validates_next(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    template = stand_in.catalog["templates"][0]
    call_tools(server, (ToolName.LOAD_TEMPLATE, {"template": template["id"]}))
    edited = {**template["plan"], "task": "Fill the tote twice."}
    stand_in.person_edits(edited)

    (validated,) = call_tools(server, (ToolName.VALIDATE_PLAN, {}))

    assert validated["changedInPage"] == PAGE_CHANGE_NOTE
    [request] = stand_in.posted(PlanBuilderRoute.VALIDATE)
    assert request["plan"]["task"] == "Fill the tote twice."
    assert request["shared"] is True


def test_a_plan_the_agent_shared_itself_is_not_taken_as_the_person_s(
    server: MCPServer, stand_in: PlanBuilderStandIn
):
    template = stand_in.catalog["templates"][0]
    (loaded,) = call_tools(
        server, (ToolName.LOAD_TEMPLATE, {"template": template["id"]})
    )

    (current,) = call_tools(server, (ToolName.GET_PLAN, {}))

    assert "changedInPage" not in current
    assert current["plan"] == loaded["plan"]
