"""
A stand-in for a viewer's plan builder routes: it answers from a catalog file and from
answers a test sets, and records every request, so a test sees what the MCP server sent.
"""

from __future__ import annotations

import json
import threading
from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from typing_extensions import Any, Dict, List, Optional, Tuple

from cramera_protocol.plan_builder import (
    PlanBuilderName,
    PlanBuilderRoute,
    RunMode,
    RunState,
    RunStatus,
)
from cramera_protocol.viewer import ErrorKey, ViewerRoute

CATALOG = Path(__file__).parent / "catalog.json"
"""
A plan builder's catalog: one mobile robot with two arms, its skills, zones, scene and a
kitting template, in a generic lab.
"""


@dataclass(kw_only=True)
class RecordedRequest:
    """
    One request the stand-in answered.
    """

    method: str
    route: str
    body: Any


@dataclass(kw_only=True)
class PlanBuilderStandIn:
    """
    The routes' answers, which a test may change, and the requests received.
    """

    catalog: Dict[str, Any] = field(
        default_factory=lambda: json.loads(CATALOG.read_text())
    )
    validation: Dict[str, Any] = field(
        default_factory=lambda: {"steps": [], "seconds": 1.5}
    )
    demo_refusal: Optional[str] = None
    run_statuses: List[Dict[str, Any]] = field(default_factory=list)
    """
    The answers of GET run, one per read; the last one stays.
    """

    requests: List[RecordedRequest] = field(default_factory=list)
    saved: Dict[str, Dict[str, Any]] = field(default_factory=dict)
    shared: Dict[str, Any] = field(default_factory=lambda: {"version": 0})
    """
    The shared plan, as the plan builder answers it.
    """

    def person_edits(self, plan: Dict[str, Any]) -> None:
        """
        Share a plan as a page shares the person's edits.
        """
        self.shared = {
            "version": self.shared["version"] + 1,
            "plan": plan,
            "author": "person",
        }

    def attach_to_real_robot(self) -> None:
        """
        Answer as a plan builder attached to the real robot does: its profile keeps the
        real executor.
        """
        self.catalog["profile"]["executors"]["robot"] = "real"

    def posted(self, route: str) -> List[Any]:
        """
        :return: The bodies posted to a plan builder route.
        """
        return [
            r.body for r in self.requests if r.method == "POST" and r.route == route
        ]

    def answer(self, method: str, route: str, body: Any) -> Tuple[int, Any]:
        """
        :return: The status and JSON body the route answers.
        """
        self.requests.append(RecordedRequest(method=method, route=route, body=body))
        match method, route:
            case "GET", PlanBuilderRoute.CATALOG:
                return HTTPStatus.OK, self.catalog
            case "GET", PlanBuilderRoute.SHARED_PLAN:
                return HTTPStatus.OK, self.shared
            case "POST", PlanBuilderRoute.SHARED_PLAN:
                self.shared = {**body, "version": self.shared["version"] + 1}
                return HTTPStatus.OK, self.shared
            case "POST", PlanBuilderRoute.DEMO:
                if self.demo_refusal is not None:
                    return HTTPStatus.BAD_REQUEST, {ErrorKey.ERROR: self.demo_refusal}
                return HTTPStatus.OK, {"demo": "rendered"}
            case "POST", PlanBuilderRoute.VALIDATE:
                return HTTPStatus.OK, self.validation
            case "POST", PlanBuilderRoute.RUN:
                status = RunStatus(state=RunState.RUNNING, mode=RunMode(body["mode"]))
                return HTTPStatus.OK, status.to_json()
            case "GET", PlanBuilderRoute.RUN:
                if not self.run_statuses:
                    return HTTPStatus.OK, RunStatus().to_json()
                return HTTPStatus.OK, (
                    self.run_statuses.pop(0)
                    if len(self.run_statuses) > 1
                    else self.run_statuses[0]
                )
            case "POST", PlanBuilderRoute.RUN_STOP:
                return HTTPStatus.OK, RunStatus(state=RunState.STOPPED).to_json()
            case "POST", PlanBuilderRoute.PLANS:
                identifier = body.get("id") or f"plan-{len(self.saved) + 1}"
                self.saved[identifier] = body["document"]
                return HTTPStatus.OK, {"id": identifier, "document": body["document"]}
            case "GET", PlanBuilderRoute.PLANS:
                plans = [
                    {
                        "id": key,
                        "name": plan["name"],
                        "updatedAt": "2026-12-03T00:00:00Z",
                    }
                    for key, plan in self.saved.items()
                ]
                return HTTPStatus.OK, {"plans": plans}
        if (
            method == "GET"
            and route.startswith(PlanBuilderRoute.PLAN)
            and route[len(PlanBuilderRoute.PLAN) :] in self.saved
        ):
            identifier = route[len(PlanBuilderRoute.PLAN) :]
            return HTTPStatus.OK, {"id": identifier, "document": self.saved[identifier]}
        return HTTPStatus.NOT_FOUND, {ErrorKey.ERROR: f"No route {method} {route}."}


@dataclass(kw_only=True)
class StandInServer:
    """
    Serves a :class:`PlanBuilderStandIn` on a free port of this machine.
    """

    stand_in: PlanBuilderStandIn
    server: ThreadingHTTPServer = field(init=False)

    def __post_init__(self) -> None:
        stand_in = self.stand_in
        prefix = f"{ViewerRoute.PLUGIN_API}{PlanBuilderName.PLUGIN}/"

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *arguments: Any) -> None:
                pass

            def reply(self, method: str, body: Any) -> None:
                route = (
                    self.path[len(prefix) :]
                    if self.path.startswith(prefix)
                    else self.path
                )
                status, answer = stand_in.answer(method, route, body)
                data = json.dumps(answer).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self) -> None:
                self.reply("GET", None)

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                self.reply("POST", json.loads(self.rfile.read(length) or b"null"))

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @property
    def url(self) -> str:
        """
        The stand-in's address.
        """
        return f"http://127.0.0.1:{self.server.server_address[1]}"

    def close(self) -> None:
        """
        Stop serving.
        """
        self.server.shutdown()
        self.server.server_close()
