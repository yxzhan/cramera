"""
Shared fixtures of the stored runs plugin's tests: a library of runs that stands in for
cramera-bridge's, and the viewer serving the plugin.
"""

from __future__ import annotations

import json
import threading
from dataclasses import dataclass, field, replace
from http import HTTPStatus
from pathlib import Path

import pytest
from typing_extensions import Any, Callable, Dict, List, Optional

from cramera.application import ViewerApplication
from cramera.exceptions import ViewerError
from cramera.http.messages import Header, HttpMethod, Request, Response
from cramera.http.origin import OriginPolicy
from cramera.http.server import RequestAnswerer
from cramera.locations import DataLocations
from cramera.scenes import SceneCatalog, SceneDirectory, SceneSource
from cramera_protocol.stored_runs import (
    StoredRunChoice,
    StoredRunDatabaseListing,
    StoredRunListing,
    StoredRunReplayRequest,
    StoredRunReplayState,
    StoredRunReplayStatus,
    StoredRunsName,
    StoredRunsVariable,
)
from cramera_protocol.viewer import ViewerRoute
from cramera_stored_runs.plugin import StoredRunsConfiguration, StoredRunsPlugin

PREFIX = f"{ViewerRoute.PLUGIN_API}{StoredRunsName.PLUGIN}/"
"""
The plugin's routes.
"""

CONFIGURED = "postgresql://cram:s3cret@db.example/kitchen_runs"
"""
The configured database.
"""

DATABASE = "postgresql://cram:***@db.example/kitchen_runs"
"""
The configured database, as the listing shows it.
"""

OVEN = StoredRunChoice(
    database=DATABASE,
    identifier="12",
    task="open the oven, run 12",
    robot="pr2",
    environment="kitchen",
    scene="open_the_oven-12",
)
"""
A run of the database.
"""

DRAWER = StoredRunChoice(
    database=DATABASE,
    identifier="13",
    task="kitchen_runs, run 13",
    scene="kitchen_runs-13",
)
"""
A run of the database that names no task, robot or environment.
"""


@dataclass
class UnknownRun(ViewerError):
    """
    A run the stand-in library does not hold.
    """

    run: str
    """
    The run asked for.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.NOT_FOUND

    def message(self) -> str:
        return f"No run {self.run!r}."


@dataclass
class RunsAtHand:
    """
    A library of runs that stands in for cramera-bridge's: each replay reports building
    and two frames, then waits until the test lets it end, as it was told to.
    """

    runs: List[StoredRunChoice] = field(default_factory=lambda: [OVEN, DRAWER])
    """
    The runs of the database.
    """

    failing: Dict[str, str] = field(default_factory=dict)
    """
    The problem of each run whose replay fails, by its identifier.
    """

    broken: bool = False
    """
    Whether a replay raises instead of answering.
    """

    released: threading.Event = field(default_factory=threading.Event)
    """
    Lets the replays end.
    """

    replayed: List[str] = field(default_factory=list)
    """
    The runs whose replay started, in the order they started.
    """

    def listing(self) -> StoredRunListing:
        return StoredRunListing(
            databases=[
                StoredRunDatabaseListing(database=DATABASE, runs=list(self.runs)),
                StoredRunDatabaseListing(
                    database="sqlite:////gone.sqlite", problem="no such file"
                ),
            ]
        )

    def choice(self, request: StoredRunReplayRequest) -> StoredRunChoice:
        for run in self.runs:
            if (run.database, run.identifier) == (request.database, request.run):
                return run
        raise UnknownRun(request.run)

    def replay(
        self,
        choice: StoredRunChoice,
        report: Callable[[StoredRunReplayStatus], None],
    ) -> StoredRunReplayStatus:
        self.replayed.append(choice.identifier)
        building = StoredRunReplayStatus(
            database=choice.database,
            run=choice.identifier,
            scene=choice.scene,
            state=StoredRunReplayState.BUILDING,
        )
        report(building)
        report(replace(building, state=StoredRunReplayState.RECORDING, done=1, total=2))
        self.released.wait(timeout=10)
        if self.broken:
            raise RuntimeError("the library broke")
        if choice.identifier in self.failing:
            return replace(
                building,
                state=StoredRunReplayState.FAILED,
                problem=self.failing[choice.identifier],
            )
        return replace(building, state=StoredRunReplayState.REPLAYED)


@pytest.fixture
def library() -> RunsAtHand:
    """
    :return: The stand-in library; its replays end with the test at the latest.
    """
    library = RunsAtHand()
    yield library
    library.released.set()


@pytest.fixture
def scenes(tmp_path) -> Path:
    """
    :return: The viewer's local scenes directory.
    """
    directory = tmp_path / "data" / "scenes"
    directory.mkdir(parents=True)
    return directory


@pytest.fixture
def made() -> List[StoredRunsConfiguration]:
    """
    :return: The configurations the plugin made a library of, in the order it did.
    """
    return []


@pytest.fixture
def plugin(library, made) -> StoredRunsPlugin:
    """
    :return: The plugin, configured with one database, reading it through the stand-in.
    """

    def make(configuration: StoredRunsConfiguration, locations: DataLocations):
        made.append(configuration)
        return library

    return StoredRunsPlugin(
        environment={StoredRunsVariable.DATABASES: CONFIGURED}, library=make
    )


def viewer(
    plugin: StoredRunsPlugin, scenes: Path, policy: OriginPolicy = OriginPolicy()
) -> RequestAnswerer:
    """
    :return: The viewer with the plugin, whose local scenes directory is ``scenes``.
    """
    application = ViewerApplication(
        catalog=SceneCatalog([SceneDirectory(scenes, SceneSource.LOCAL)]),
        locations=DataLocations(data=scenes.parent, shared_scenes=None),
        plugins=[plugin],
    )
    return RequestAnswerer(router=application.router(), policy=policy)


def request(
    method: HttpMethod,
    route: str,
    body: Optional[Any] = None,
    headers: Optional[Dict[str, str]] = None,
) -> Request:
    """
    :return: A request of this machine to one of the plugin's routes, with a JSON body.
    """
    return Request(
        method=method,
        path=f"{PREFIX}{route}",
        headers=headers or {Header.HOST: "localhost"},
        body=b"" if body is None else json.dumps(body).encode("utf-8"),
    )


def answered(answer: Response) -> Any:
    """
    :return: The JSON of an answer that succeeded.
    """
    assert answer.status is HTTPStatus.OK, answer.body
    return json.loads(answer.body)


# %% cramera-bridge

if StoredRunsPlugin().missing():
    collect_ignore = ["cram"]
