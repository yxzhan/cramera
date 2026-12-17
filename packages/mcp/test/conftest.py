"""
Shared fixtures of the MCP server's tests: a stand-in plan builder and the MCP server
over it, called in-process as an MCP client calls it.
"""

from __future__ import annotations

import asyncio
import json

import pytest
from mcp import Client
from mcp.server.mcpserver import MCPServer
from typing_extensions import Any, Dict, Iterator

from cramera_mcp.access import AccessToken, ListeningAddress
from cramera_mcp.server import McpApplication
from cramera_mcp.viewer import ViewerClient

from .dataset.plan_builder_stand_in import PlanBuilderStandIn, StandInServer


@pytest.fixture
def stand_in() -> Iterator[PlanBuilderStandIn]:
    """
    :return: The stand-in plan builder's answers and the requests it received.
    """
    yield PlanBuilderStandIn()


@pytest.fixture
def viewer(stand_in: PlanBuilderStandIn) -> Iterator[ViewerClient]:
    """
    :return: A client of the stand-in, served on a free port.
    """
    served = StandInServer(stand_in=stand_in)
    yield ViewerClient(url=served.url, timeout=10)
    served.close()


@pytest.fixture
def application(viewer: ViewerClient) -> McpApplication:
    """
    :return: The MCP application over the stand-in, without installed extensions.
    """
    return McpApplication(
        viewer=viewer,
        address=ListeningAddress(host="127.0.0.1", port=8722),
        token=AccessToken(value="secret-token"),
        load_extensions=False,
    )


@pytest.fixture
def server(application: McpApplication) -> MCPServer:
    """
    :return: The MCP server.
    """
    return application.server()


def call_tools(server: MCPServer, *calls: tuple[str, Dict[str, Any]]) -> list[Any]:
    """
    Call tools in order in one session, as an agent does.

    :return: Each call's answer: its JSON, or the error text as a :class:`ToolFailure`.
    """

    async def session() -> list[Any]:
        answers = []
        async with Client(server) as client:
            for name, arguments in calls:
                result = await client.call_tool(name, arguments)
                text = result.content[0].text
                answers.append(
                    ToolFailure(text) if result.is_error else json.loads(text)
                )
        return answers

    return asyncio.run(session())


class ToolFailure(str):
    """
    The text of a tool call that failed.
    """
