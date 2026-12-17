"""
The MCP server's application and command: the plan builder's tools, and those of the
installed extensions, over Streamable HTTP on this machine, behind the access token.
"""

from __future__ import annotations

import argparse
import inspect
import os
from dataclasses import dataclass
from enum import StrEnum
from importlib.metadata import entry_points
from pathlib import Path

import uvicorn
from mcp.server.mcpserver import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from starlette.types import ASGIApp
from typing_extensions import Optional, Sequence

from cramera_mcp.access import AccessToken, ListeningAddress, TokenGate
from cramera_mcp.session import PlanBuilderSession
from cramera_mcp.tools import PlanBuilderTools, answered_to_agent, server_instructions
from cramera_mcp.viewer import ViewerClient

# %% names


class McpServerName(StrEnum):
    """
    The fixed names of the server.
    """

    SERVER = "cramera-plan-builder"
    """
    The name the server introduces itself with.
    """

    ENDPOINT = "/mcp"
    """
    The path of the Streamable HTTP endpoint.
    """

    EXTENSIONS = "cramera.mcp_tools"
    """
    The entry point group of further tools: each names a callable that takes the
    :class:`ViewerClient` and returns functions, each offered as a tool named by the
    function and described by its docstring.
    """


class McpServerVariable(StrEnum):
    """
    The environment variables the command reads its defaults from.
    """

    PORT = "CRAMERA_MCP_PORT"
    VIEWER = "CRAMERA_MCP_VIEWER"
    TOKEN_FILE = "CRAMERA_MCP_TOKEN_FILE"


# %% the application


@dataclass(kw_only=True)
class McpApplication:
    """
    The MCP server over one viewer's plan builder, served at one loopback address.
    """

    viewer: ViewerClient
    """
    The viewer whose plan builder the tools call.
    """

    address: ListeningAddress
    """
    Where the server listens.
    """

    token: AccessToken
    """
    The token every request presents.
    """

    load_extensions: bool = True
    """
    Whether the tools of the installed extensions are added.
    """

    def server(self) -> MCPServer:
        """
        :return: The MCP server with the plan builder's tools and the extensions'.
        """
        server = MCPServer(
            name=McpServerName.SERVER.value, instructions=server_instructions()
        )
        PlanBuilderTools(session=PlanBuilderSession(viewer=self.viewer)).register(
            server
        )
        if self.load_extensions:
            for extension in entry_points(group=McpServerName.EXTENSIONS):
                for tool in extension.load()(self.viewer):
                    server.add_tool(
                        answered_to_agent(tool, self.viewer.url),
                        name=tool.__name__,
                        description=inspect.cleandoc(tool.__doc__ or ""),
                        structured_output=False,
                    )
        return server

    def asgi_application(self) -> ASGIApp:
        """
        :return: The Streamable HTTP endpoint behind the token; requests naming another
            host than this machine's are refused.
        """
        security = TransportSecuritySettings(
            enable_dns_rebinding_protection=True,
            allowed_hosts=self.address.allowed_hosts(),
            allowed_origins=[f"http://{host}" for host in self.address.allowed_hosts()],
        )
        application = self.server().streamable_http_app(
            streamable_http_path=McpServerName.ENDPOINT.value,
            transport_security=security,
            host=self.address.host,
        )
        return TokenGate(application=application, token=self.token)

    def serve(self) -> None:
        """
        Serve until the process is stopped.
        """
        uvicorn.run(
            self.asgi_application(),
            host=self.address.host,
            port=self.address.port,
            log_level="warning",
        )


# %% command


def arguments_parser() -> argparse.ArgumentParser:
    """
    :return: The command's options.
    """
    parser = argparse.ArgumentParser(
        prog="cramera-mcp",
        description="Serve the plan builder's tools to MCP clients on this machine, in simulation only.",
    )
    parser.add_argument(
        "--host",
        default="127.0.0.1",
        help="a loopback address: 127.0.0.1, ::1 or localhost",
    )
    parser.add_argument(
        "--port", type=int, default=int(os.environ.get(McpServerVariable.PORT, "8722"))
    )
    parser.add_argument(
        "--viewer",
        default=os.environ.get(McpServerVariable.VIEWER, "http://127.0.0.1:8711"),
        help="the running viewer's address",
    )
    parser.add_argument(
        "--token-file",
        type=Path,
        default=Path(
            os.environ.get(McpServerVariable.TOKEN_FILE, "~/.cramera/mcp-token")
        ).expanduser(),
        help="the access token's file, written with a new token when missing",
    )
    return parser


def main(arguments: Optional[Sequence[str]] = None) -> None:
    """
    :param arguments: The command line, without the program; the process's by default.
    """
    options = arguments_parser().parse_args(arguments)
    address = ListeningAddress(host=options.host, port=options.port)
    application = McpApplication(
        viewer=ViewerClient(url=options.viewer.rstrip("/")),
        address=address,
        token=AccessToken.from_file(options.token_file),
    )
    print(
        f"MCP server at {address.url(McpServerName.ENDPOINT)} for the viewer at {options.viewer}",
        flush=True,
    )
    application.serve()
