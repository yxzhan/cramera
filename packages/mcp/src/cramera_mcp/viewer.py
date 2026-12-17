"""
The viewer's HTTP routes as the MCP server calls them: the same routes, with the same
bodies, the plan builder page sends, so every check of the server applies unchanged.
"""

from __future__ import annotations

import json
import urllib.request
from dataclasses import dataclass, field
from http import HTTPStatus
from http.client import HTTPResponse

from typing_extensions import Any, Optional

from cramera_protocol.viewer import ErrorKey
from cramera_mcp.exceptions import PlanBuilderRefusal

# %% answers


@dataclass(kw_only=True)
class ViewerAnswer:
    """
    A route's answer: its status and its JSON body.
    """

    route: str
    """
    The route asked, below the viewer's address.
    """

    status: int
    """
    The HTTP status.
    """

    body: Any
    """
    The decoded JSON body; None for an empty one.
    """

    @property
    def refused(self) -> bool:
        """
        Whether the route answered with an error.
        """
        return self.status >= HTTPStatus.BAD_REQUEST

    def refusal(self) -> PlanBuilderRefusal:
        """
        :return: The error the answer carries, worded as the viewer worded it.
        """
        reason = (
            self.body.get(ErrorKey.ERROR, str(self.body))
            if isinstance(self.body, dict)
            else str(self.body)
        )
        return PlanBuilderRefusal(route=self.route, status=self.status, reason=reason)

    def accepted_body(self) -> Any:
        """
        :return: The body of an answer that is no error.
        :raises PlanBuilderRefusal: When the route answered with an error.
        """
        if self.refused:
            raise self.refusal()
        return self.body


class ErrorAnswersAsResponses(urllib.request.HTTPErrorProcessor):
    """
    Hands every answer on as a response, an error status included, so its body is read
    like any other.
    """

    def http_response(self, request: Any, response: HTTPResponse) -> HTTPResponse:
        return response

    https_response = http_response


# %% client


@dataclass(kw_only=True)
class ViewerClient:
    """
    Calls a running viewer's plugin routes on this machine.
    """

    url: str = "http://127.0.0.1:8711"
    """
    The viewer's address, without a trailing slash.
    """

    timeout: float = 1800.0
    """
    Seconds a request may take; a validation answers only once it ended.
    """

    opener: urllib.request.OpenerDirector = field(
        default_factory=lambda: urllib.request.build_opener(ErrorAnswersAsResponses)
    )
    """
    Opens the requests without raising on an error status.
    """

    def request(self, path: str, body: Optional[Any] = None) -> ViewerAnswer:
        """
        :param path: The route's path below the viewer's address.
        :param body: The JSON body of a post; None for a get.
        :return: The answer, an error included.
        """
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(
            f"{self.url}{path}",
            data=data,
            method="GET" if body is None else "POST",
            headers={"Content-Type": "application/json"},
        )
        with self.opener.open(request, timeout=self.timeout) as response:
            text = response.read()
            json_answer = response.headers.get_content_type() == "application/json"
            return ViewerAnswer(
                route=path,
                status=response.status,
                body=(
                    json.loads(text)
                    if text and json_answer
                    else text.decode(errors="replace") or None
                ),
            )
