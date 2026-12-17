"""
Who may use the MCP server: clients on this machine that present its access token.
"""

from __future__ import annotations

import hmac
import os
import secrets
from dataclasses import dataclass
from enum import StrEnum
from http import HTTPStatus
from pathlib import Path

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send
from typing_extensions import Optional

from cramera_mcp.exceptions import EmptyAccessToken, NotALoopbackHost

# %% addresses


class LoopbackHost(StrEnum):
    """
    The names of this machine a server may listen on.
    """

    IPV4 = "127.0.0.1"
    IPV6 = "::1"
    LOCALHOST = "localhost"


@dataclass(kw_only=True)
class ListeningAddress:
    """
    Where the server listens: a loopback address of this machine only.
    """

    host: str
    """
    The host name or address.
    """

    port: int
    """
    The TCP port.
    """

    def __post_init__(self) -> None:
        if self.host not in set(LoopbackHost):
            raise NotALoopbackHost(host=self.host)

    def allowed_hosts(self) -> list[str]:
        """
        :return: The ``Host`` headers a client of this machine sends; any other is a
            page of another site rebinding a name to this machine, and is refused.
        """
        return [
            f"{LoopbackHost.IPV4}:{self.port}",
            f"{LoopbackHost.LOCALHOST}:{self.port}",
            f"[{LoopbackHost.IPV6}]:{self.port}",
        ]

    def url(self, path: str) -> str:
        """
        :param path: The endpoint's path.
        :return: The endpoint's address for a client of this machine.
        """
        host = f"[{self.host}]" if ":" in self.host else self.host
        return f"http://{host}:{self.port}{path}"


# %% the token


class AuthorizationScheme(StrEnum):
    """
    The scheme the access token is presented with, ``Authorization: Bearer <token>``.
    """

    BEARER = "Bearer"


@dataclass(kw_only=True)
class AccessToken:
    """
    The secret a client presents, kept in a file only this machine's user reads.
    """

    value: str
    """
    The token.
    """

    @classmethod
    def from_file(cls, path: Path) -> AccessToken:
        """
        :param path: The token's file; written with a new token when it is missing.
        :return: The token the file holds.
        :raises EmptyAccessToken: When the file holds no token.
        """
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(descriptor, "w") as file:
                file.write(secrets.token_urlsafe(32) + "\n")
        value = path.read_text().strip()
        if not value:
            raise EmptyAccessToken(path=str(path))
        return cls(value=value)

    def admits(self, authorization: Optional[str]) -> bool:
        """
        :param authorization: A request's ``Authorization`` header, or None.
        :return: Whether it presents this token.
        """
        if authorization is None:
            return False
        scheme, _, presented = authorization.partition(" ")
        return scheme == AuthorizationScheme.BEARER and hmac.compare_digest(
            presented.strip().encode(), self.value.encode()
        )


@dataclass(kw_only=True)
class TokenGate:
    """
    Answers every HTTP request that does not present the access token with 401, before
    the MCP transport sees it.
    """

    application: ASGIApp
    """
    The MCP server's application.
    """

    token: AccessToken
    """
    The token a request must present.
    """

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.application(scope, receive, send)
            return
        headers = {
            key.decode().lower(): value.decode() for key, value in scope["headers"]
        }
        if self.token.admits(headers.get("authorization")):
            await self.application(scope, receive, send)
            return
        refusal = JSONResponse(
            {
                "error": "This MCP server needs its access token: Authorization: Bearer <token>."
            },
            status_code=HTTPStatus.UNAUTHORIZED,
            headers={"WWW-Authenticate": AuthorizationScheme.BEARER.value},
        )
        await refusal(scope, receive, send)
