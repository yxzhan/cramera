"""
Tools of other packages: an entry point of the group ``cramera.mcp_tools`` hands the
server plain functions over the viewer, which it offers as tools like its own.
"""

from __future__ import annotations

from importlib.metadata import EntryPoint

import pytest
from typing_extensions import Any, Callable, List

import cramera_mcp.server
from cramera_mcp.server import McpApplication, McpServerName
from cramera_mcp.viewer import ViewerClient

from .conftest import ToolFailure, call_tools


def greeting_tools(viewer: ViewerClient) -> List[Callable[..., Any]]:
    def greet_site(name: str) -> dict:
        """
        Greet a site by its name.
        """
        return {"greeting": f"hello {name}", "viewer": viewer.url}

    def unreachable_site() -> dict:
        """
        Ask a viewer that does not answer.
        """
        return ViewerClient(url="http://127.0.0.1:9", timeout=2).request("/").body

    return [greet_site, unreachable_site]


@pytest.fixture
def extended(application: McpApplication, monkeypatch) -> McpApplication:
    entry = EntryPoint(
        name="greetings",
        value=f"{__name__}:greeting_tools",
        group=McpServerName.EXTENSIONS.value,
    )
    monkeypatch.setattr(
        cramera_mcp.server,
        "entry_points",
        lambda group: [entry] if group == entry.group else [],
    )
    application.load_extensions = True
    return application


def test_an_extension_s_functions_are_tools_named_and_described_by_themselves(
    extended: McpApplication,
):
    greeting, unreachable = call_tools(
        extended.server(), ("greet_site", {"name": "lab"}), ("unreachable_site", {})
    )
    assert greeting == {"greeting": "hello lab", "viewer": extended.viewer.url}
    assert isinstance(unreachable, ToolFailure) and "does not answer" in unreachable
