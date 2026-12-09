"""
The plugin with cramera-bridge's library, reading a database through a source an
installed package registers: a run listed, replayed off the request into the local
scenes directory and then offered as saved.
"""

from __future__ import annotations

import shutil
import time
from pathlib import Path

import pytest

from cramera.http.messages import HttpMethod
from cramera_bridge.documents import DocumentFile
from cramera_bridge.stored_runs.sources import StoredRunGroup
from cramera_protocol.bundle.files import ScenesDirectoryFile
from cramera_protocol.bundle.index import SceneIndex
from cramera_protocol.stored_runs import (
    StoredRunListing,
    StoredRunReplays,
    StoredRunReplayState,
    StoredRunReplayStatus,
    StoredRunsRoute,
    StoredRunsVariable,
)
from cramera_stored_runs.plugin import StoredRunsPlugin

from ..conftest import answered, request, viewer

DATASET = Path(__file__).parent.parent / "dataset"
"""
The source and the world it builds.
"""

MODULE = "cramera_test_cabinet_runs"
"""
The module of the source the package registers.
"""

DATABASE = "sqlite:////work/cabinet_runs.sqlite"
"""
The configured database.
"""

WAIT = 120.0
"""
How long the test waits for the replay, in seconds.
"""


@pytest.fixture
def registered(tmp_path: Path, monkeypatch) -> None:
    """
    Put a package that registers the cabinet's source on the module search path.
    """
    site = tmp_path / "site"
    site.mkdir()
    for file in (f"{MODULE}.py", "cabinet.urdf"):
        shutil.copy(DATASET / file, site / file)
    metadata = site / "cramera_test_cabinet_runs-1.0.dist-info"
    metadata.mkdir()
    (metadata / "METADATA").write_text(
        "Metadata-Version: 2.1\nName: cramera-test-cabinet-runs\nVersion: 1.0\n",
        encoding="utf-8",
    )
    (metadata / "entry_points.txt").write_text(
        f"[{StoredRunGroup.SOURCES}]\ncabinet = {MODULE}:CabinetRuns\n",
        encoding="utf-8",
    )
    monkeypatch.syspath_prepend(str(site))


def test_a_listed_run_is_replayed_and_then_saved(registered, scenes):
    plugin = StoredRunsPlugin(
        environment={
            StoredRunsVariable.DATABASES: DATABASE,
            StoredRunsVariable.SOURCE: "cabinet",
        }
    )
    answerer = viewer(plugin, scenes)
    [database] = StoredRunListing.from_json(
        answered(answerer.answer(request(HttpMethod.GET, StoredRunsRoute.RUNS)))
    ).databases
    [run] = database.runs
    assert (run.scene, run.task) == ("open_the_drawer-1", "open the drawer, run 1")
    body = {"database": DATABASE, "run": "1"}

    waiting = StoredRunReplayStatus.from_json(
        answered(answerer.answer(request(HttpMethod.POST, "replay", body)))
    )

    assert waiting.state is StoredRunReplayState.WAITING
    deadline = time.monotonic() + WAIT
    while time.monotonic() < deadline:
        [status] = StoredRunReplays.from_json(
            answered(answerer.answer(request(HttpMethod.GET, "replays")))
        ).replays
        if status.state.ended:
            break
        time.sleep(0.1)
    assert status.state is StoredRunReplayState.REPLAYED, status.problem
    [entry] = DocumentFile(scenes / ScenesDirectoryFile.INDEX).read(SceneIndex).scenes
    assert (entry.name, entry.task, entry.environment) == (
        "open_the_drawer-1",
        "open the drawer, run 1",
        "cabinet",
    )
    again = StoredRunReplayStatus.from_json(
        answered(answerer.answer(request(HttpMethod.POST, "replay", body)))
    )
    assert again.state is StoredRunReplayState.REPLAYED
