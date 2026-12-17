"""
Who reaches the server: it listens on this machine only, and answers only requests that
present its access token and name this machine as their host.
"""

from __future__ import annotations

import asyncio
import socket
import stat
import threading
import time
import urllib.request
from http import HTTPStatus
from pathlib import Path

import pytest
import uvicorn
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from mcp.shared._httpx_utils import create_mcp_http_client
from typing_extensions import Dict, Iterator

from cramera_mcp.access import AccessToken, ListeningAddress, LoopbackHost
from cramera_mcp.exceptions import NotALoopbackHost
from cramera_mcp.server import McpApplication, McpServerName, main
from cramera_mcp.tools import ToolName
from cramera_mcp.viewer import ErrorAnswersAsResponses

# %% the address


@pytest.mark.parametrize("host", ["0.0.0.0", "::", "192.168.1.20", "example.com", ""])
def test_the_server_refuses_to_listen_beyond_this_machine(host: str):
    with pytest.raises(NotALoopbackHost):
        ListeningAddress(host=host, port=8722)


@pytest.mark.parametrize("host", list(LoopbackHost))
def test_the_server_listens_on_a_loopback_address(host: LoopbackHost):
    assert ListeningAddress(host=host, port=8722).host == host


def test_the_command_refuses_a_host_beyond_this_machine(tmp_path: Path):
    with pytest.raises(NotALoopbackHost):
        main(["--host", "0.0.0.0", "--token-file", str(tmp_path / "token")])


# %% the token


def test_a_missing_token_file_gets_a_new_token_only_its_owner_reads(tmp_path: Path):
    path = tmp_path / "cramera" / "mcp-token"
    token = AccessToken.from_file(path)
    assert len(token.value) >= 32
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert AccessToken.from_file(path) == token


@pytest.mark.parametrize(
    "authorization",
    [None, "", "Bearer", "Bearer wrong", "Basic secret-token", "secret-token"],
)
def test_only_the_bearer_token_is_admitted(authorization):
    assert not AccessToken(value="secret-token").admits(authorization)
    assert AccessToken(value="secret-token").admits("Bearer secret-token")


# %% over HTTP


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


@pytest.fixture
def served(application: McpApplication) -> Iterator[McpApplication]:
    """
    :return: The application served over HTTP on a free loopback port.
    """
    application.address = ListeningAddress(host="127.0.0.1", port=free_port())
    server = uvicorn.Server(
        uvicorn.Config(
            application.asgi_application(),
            host=application.address.host,
            port=application.address.port,
            log_level="warning",
        )
    )
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.05)
    yield application
    server.should_exit = True
    thread.join(timeout=10)


def post_status(application: McpApplication, headers: Dict[str, str]) -> int:
    request = urllib.request.Request(
        application.address.url(McpServerName.ENDPOINT),
        data=b'{"jsonrpc": "2.0", "id": 1, "method": "ping"}',
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            **headers,
        },
    )
    opener = urllib.request.build_opener(ErrorAnswersAsResponses)
    with opener.open(request, timeout=10) as answer:
        return answer.status


def test_a_request_without_the_token_is_unauthorized(served: McpApplication):
    assert post_status(served, {}) == HTTPStatus.UNAUTHORIZED
    assert (
        post_status(served, {"Authorization": "Bearer wrong"})
        == HTTPStatus.UNAUTHORIZED
    )


def test_a_request_naming_another_host_is_refused(served: McpApplication):
    status = post_status(
        served,
        {
            "Authorization": f"Bearer {served.token.value}",
            "Host": "attacker.example:80",
        },
    )
    assert status >= HTTPStatus.BAD_REQUEST


@pytest.mark.parametrize("mode", ["legacy", "auto"])
def test_a_client_with_the_token_lists_the_tools(served: McpApplication, mode: str):
    async def listing() -> set:
        http = create_mcp_http_client(
            headers={"Authorization": f"Bearer {served.token.value}"}
        )
        transport = streamable_http_client(
            served.address.url(McpServerName.ENDPOINT), http_client=http
        )
        async with http, Client(transport, mode=mode) as client:
            return {tool.name for tool in (await client.list_tools()).tools}

    assert asyncio.run(listing()) == {name.value for name in ToolName}
