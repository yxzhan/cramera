"""
What the MCP server refuses: a request the plan builder refused, anything that would
touch the real robot, and a server that would listen beyond this machine.
"""

from __future__ import annotations

from dataclasses import dataclass

from mcp.server.mcpserver.exceptions import ToolError
from typing_extensions import List

# %% base


@dataclass(kw_only=True)
class McpServerError(ToolError):
    """
    A request or configuration the MCP server refuses; as a tool's anticipated failure,
    the agent reads its message.
    """

    def __post_init__(self) -> None:
        super().__init__(self.message())

    def message(self) -> str:
        """
        :return: The sentence the agent reads when this error is raised.
        """
        return type(self).__name__


# %% the plan builder's answers


@dataclass(kw_only=True)
class PlanBuilderRefusal(McpServerError):
    """
    A request the plan builder answered with an error, as the page would show it.
    """

    route: str
    """
    The plan builder's route that refused.
    """

    status: int
    """
    The HTTP status of the answer.
    """

    reason: str
    """
    The plan builder's own message.
    """

    def message(self) -> str:
        return f"The plan builder refused ({self.route}, {self.status}): {self.reason}"


@dataclass(kw_only=True)
class MalformedDocument(McpServerError):
    """
    A plan or answer that is no document of the plan builder's format.
    """

    reason: str
    """
    Why it cannot be read, as the protocol words it.
    """

    def message(self) -> str:
        return f"The plan cannot be read: {self.reason}"


@dataclass(kw_only=True)
class ViewerUnreachable(McpServerError):
    """
    A viewer that does not answer, as while it restarts at another site.
    """

    url: str
    """
    The viewer's address.
    """

    reason: str
    """
    Why the connection failed.
    """

    def message(self) -> str:
        return (
            f"The platform at {self.url} does not answer ({self.reason}). It may be "
            "restarting, as after opening another site: try again in a minute."
        )


# %% simulation only


@dataclass(kw_only=True)
class AttachedToRealRobot(McpServerError):
    """
    A validation, simulation or stop asked of a platform attached to the real robot.
    """

    def message(self) -> str:
        return (
            "The platform is attached to the real robot. Agents work in simulation "
            "only: plans can be read, edited and saved, but nothing is validated, run "
            "or stopped through MCP until the platform is back in simulation."
        )


@dataclass(kw_only=True)
class RealRunNotStoppable(McpServerError):
    """
    A stop asked for while the run started last moves the real robot.
    """

    def message(self) -> str:
        return (
            "The run going now is on the real robot; it is stopped from the plan "
            "builder page or the emergency stop, never by an agent."
        )


# %% the working plan


@dataclass(kw_only=True)
class NoWorkingPlan(McpServerError):
    """
    A tool that needs the working plan, called before one was started or loaded.
    """

    def message(self) -> str:
        return (
            "There is no working plan yet: start one with new_plan, load_template or "
            "open_saved_plan, or send one with set_plan."
        )


@dataclass(kw_only=True)
class UnknownTemplate(McpServerError):
    """
    A template the robot profile does not offer.
    """

    template: str
    """
    The identity asked for.
    """

    offered: List[str]
    """
    The identities of the profile's templates.
    """

    def message(self) -> str:
        offered = ", ".join(self.offered) or "none"
        return f"There is no template {self.template!r}; the site offers: {offered}."


# %% serving


@dataclass(kw_only=True)
class NotALoopbackHost(McpServerError):
    """
    An address to listen on that other machines could reach.
    """

    host: str
    """
    The address asked for.
    """

    def message(self) -> str:
        return (
            f"The MCP server listens on this machine only (127.0.0.1, ::1 or "
            f"localhost), not on {self.host!r}."
        )


@dataclass(kw_only=True)
class EmptyAccessToken(McpServerError):
    """
    A token file that holds no token.
    """

    path: str
    """
    The file.
    """

    def message(self) -> str:
        return f"The MCP access token file {self.path} is empty; delete it to get a new one."
