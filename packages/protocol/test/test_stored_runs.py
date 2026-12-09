"""
The runs of the configured databases and their replays, as documents.
"""

from __future__ import annotations

from cramera_protocol.browser import BrowserModule
from cramera_protocol.stored_runs import (
    StoredRunChoice,
    StoredRunDatabaseListing,
    StoredRunListing,
    StoredRunReplayRequest,
    StoredRunReplays,
    StoredRunReplayState,
    StoredRunReplayStatus,
)

DATABASE = "postgresql://cram:***@db.example/runs"
"""
A database's URI as the listing shows it.
"""

LISTING = {
    "databases": [
        {
            "database": DATABASE,
            "runs": [
                {
                    "database": DATABASE,
                    "identifier": "12",
                    "task": "open the oven, run 12",
                    "robot": "pr2",
                    "environment": "kitchen",
                    "scene": "open_the_oven-12",
                },
                {
                    "database": DATABASE,
                    "identifier": "13",
                    "task": "runs, run 13",
                    "scene": "runs-13",
                },
            ],
        },
        {"database": "sqlite:////gone.sqlite", "runs": [], "problem": "no such file"},
    ]
}


def test_a_listing_reads_every_database_with_its_runs_or_its_problem():
    listing = StoredRunListing.from_json(LISTING)
    [runs, gone] = listing.databases
    assert [run.scene for run in runs.runs] == ["open_the_oven-12", "runs-13"]
    assert runs.runs[1].robot is None and runs.problem is None
    assert gone.problem == "no such file"
    assert listing.to_json() == LISTING


def test_a_database_without_a_problem_writes_none():
    assert "problem" not in StoredRunDatabaseListing(database=DATABASE).to_json()


def test_a_replay_names_its_run_and_how_far_it_is():
    status = StoredRunReplayStatus(
        database=DATABASE,
        run="12",
        scene="open_the_oven-12",
        state=StoredRunReplayState.RECORDING,
        done=40,
        total=900,
    )
    replays = StoredRunReplays(replays=[status])
    assert StoredRunReplays.from_json(replays.to_json()) == replays
    assert "problem" not in status.to_json()
    assert status.request() == StoredRunReplayRequest(database=DATABASE, run="12")


def test_a_replay_has_ended_once_replayed_or_failed():
    assert [state for state in StoredRunReplayState if state.ended] == [
        StoredRunReplayState.REPLAYED,
        StoredRunReplayState.FAILED,
    ]


def test_the_browser_reads_the_names_of_stored_runs():
    source = BrowserModule().source()
    for name in (
        "StoredRunsName",
        "StoredRunsRoute",
        "StoredRunReplayState",
        "StoredRunChoiceKey",
        "StoredRunReplayStatusKey",
    ):
        assert f"export const {name} = " in source
