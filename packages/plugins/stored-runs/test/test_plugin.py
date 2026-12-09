"""
The plugin's routes in the viewer: the runs of the configured databases, a replay off
the request thread, and what is refused.
"""

from __future__ import annotations

import time
from http import HTTPStatus

import pytest

from cramera.http.messages import Header, HttpMethod
from cramera.http.origin import LOCAL_HOSTS, OriginPolicy
from cramera_protocol.stored_runs import (
    StoredRunListing,
    StoredRunReplays,
    StoredRunReplayState,
    StoredRunReplayStatus,
    StoredRunsName,
    StoredRunsRoute,
    StoredRunsVariable,
)
from cramera_protocol.viewer import ErrorKey, ViewerRoute
from cramera_stored_runs.plugin import (
    WEB_DIRECTORY,
    StoredRunsConfiguration,
    StoredRunsDependency,
    StoredRunsPlugin,
)
from cramera_stored_runs.replays import NO_ANSWER

from .conftest import (
    CONFIGURED,
    DATABASE,
    DRAWER,
    OVEN,
    answered,
    request,
    viewer,
)

WAIT = 10.0
"""
How long a test waits for a replay to reach a state, in seconds.
"""

PUBLIC_HOST = "cramera.example.org"
"""
The host name a password-checking proxy serves the viewer at.
"""


def replay(answerer, run) -> StoredRunReplayStatus:
    """
    :return: How far the replay of a run is, once asked for.
    """
    return StoredRunReplayStatus.from_json(
        answered(
            answerer.answer(
                request(
                    HttpMethod.POST,
                    StoredRunsRoute.REPLAY,
                    {"database": run.database, "run": run.identifier},
                )
            )
        )
    )


def replays(answerer) -> StoredRunReplays:
    """
    :return: The replays asked for.
    """
    return StoredRunReplays.from_json(
        answered(answerer.answer(request(HttpMethod.GET, StoredRunsRoute.REPLAYS)))
    )


def reached(answerer, run, *states: StoredRunReplayState) -> StoredRunReplayStatus:
    """
    :return: The replay of a run, once in one of the states.
    """
    deadline = time.monotonic() + WAIT
    while time.monotonic() < deadline:
        for status in replays(answerer).replays:
            if status.run == run.identifier and status.state in states:
                return status
        time.sleep(0.01)
    raise AssertionError(f"the replay of {run.identifier} reached none of {states}")


# %% configuration


def test_the_plugin_offers_its_module_where_databases_are_configured(plugin):
    info = plugin.info()
    assert info.name == StoredRunsName.PLUGIN
    assert info.module == f"{ViewerRoute.PLUGIN_FILES}{StoredRunsName.PLUGIN}/index.js"
    assert (WEB_DIRECTORY / "index.js").is_file()


def test_without_databases_the_plugin_loads_no_module():
    assert StoredRunsPlugin(environment={}).info().module is None
    assert (
        StoredRunsPlugin(environment={StoredRunsVariable.DATABASES: "  \n"})
        .info()
        .module
        is None
    )


def test_the_databases_are_separated_by_whitespace_and_a_source_may_be_named():
    configuration = StoredRunsConfiguration.of_environment(
        {
            StoredRunsVariable.DATABASES: f" {CONFIGURED}\n sqlite:////work/b.sqlite ",
            StoredRunsVariable.SOURCE: "robocasa",
        }
    )
    assert configuration.databases == [CONFIGURED, "sqlite:////work/b.sqlite"]
    assert configuration.source == "robocasa"
    assert StoredRunsConfiguration.of_environment({}).source is None


def test_without_databases_the_plugin_offers_no_routes_and_makes_no_library(
    library, made, scenes
):
    plugin = StoredRunsPlugin(environment={}, library=lambda *given: made.append(given))

    answer = viewer(plugin, scenes).answer(request(HttpMethod.GET, "runs"))

    assert answer.status is HTTPStatus.NOT_FOUND
    assert made == []


def test_the_library_is_made_of_the_configuration_and_the_viewers_locations(
    plugin, made, scenes
):
    viewer(plugin, scenes)
    assert made == [StoredRunsConfiguration(databases=[CONFIGURED])]


# %% listing


def test_the_runs_of_every_database_are_listed(plugin, scenes):
    listing = StoredRunListing.from_json(
        answered(viewer(plugin, scenes).answer(request(HttpMethod.GET, "runs")))
    )
    [database, gone] = listing.databases
    assert database.runs == [OVEN, DRAWER]
    assert gone.problem == "no such file"


# %% replaying


def test_a_run_is_replayed_off_the_request_and_its_progress_read(
    plugin, library, scenes
):
    answerer = viewer(plugin, scenes)

    waiting = replay(answerer, OVEN)

    assert waiting.state is StoredRunReplayState.WAITING
    assert waiting.scene == OVEN.scene
    recording = reached(answerer, OVEN, StoredRunReplayState.RECORDING)
    assert (recording.done, recording.total) == (1, 2)
    library.released.set()
    assert reached(answerer, OVEN, StoredRunReplayState.REPLAYED).problem is None
    assert library.replayed == ["12"]


def test_a_second_replay_of_a_run_is_refused_while_the_first_has_not_ended(
    plugin, library, scenes
):
    answerer = viewer(plugin, scenes)
    replay(answerer, OVEN)

    again = answerer.answer(
        request(
            HttpMethod.POST,
            StoredRunsRoute.REPLAY,
            {"database": DATABASE, "run": "12"},
        )
    )

    assert again.status is HTTPStatus.CONFLICT
    assert "open the oven, run 12 is being replayed already" in again.body.decode()
    library.released.set()
    reached(answerer, OVEN, StoredRunReplayState.REPLAYED)
    assert library.replayed == ["12"]


def test_another_run_waits_for_the_replay_that_runs(plugin, library, scenes):
    answerer = viewer(plugin, scenes)
    replay(answerer, OVEN)
    reached(answerer, OVEN, StoredRunReplayState.RECORDING)

    assert replay(answerer, DRAWER).state is StoredRunReplayState.WAITING
    time.sleep(0.05)

    assert library.replayed == ["12"]
    assert [status.run for status in replays(answerer).replays] == ["12", "13"]
    library.released.set()
    reached(answerer, DRAWER, StoredRunReplayState.REPLAYED)
    assert library.replayed == ["12", "13"]


def test_a_run_whose_bundle_exists_is_replayed_already(plugin, library, scenes):
    (scenes / OVEN.scene).mkdir()
    (scenes / OVEN.scene / "scene.json").write_text("{}", encoding="utf-8")

    status = replay(viewer(plugin, scenes), OVEN)

    assert status.state is StoredRunReplayState.REPLAYED
    assert library.replayed == []


def test_a_failed_replay_says_why_and_may_be_asked_for_again(plugin, library, scenes):
    library.failing["12"] = "the source broke"
    library.released.set()
    answerer = viewer(plugin, scenes)
    replay(answerer, OVEN)

    failed = reached(answerer, OVEN, StoredRunReplayState.FAILED)

    assert failed.problem == "the source broke"
    del library.failing["12"]
    replay(answerer, OVEN)
    reached(answerer, OVEN, StoredRunReplayState.REPLAYED)


@pytest.mark.filterwarnings("ignore::pytest.PytestUnhandledThreadExceptionWarning")
def test_a_replay_that_ends_without_an_answer_has_failed(plugin, library, scenes):
    library.broken = True
    library.released.set()
    answerer = viewer(plugin, scenes)

    replay(answerer, OVEN)

    assert reached(answerer, OVEN, StoredRunReplayState.FAILED).problem == NO_ANSWER


def test_a_run_the_library_does_not_hold_is_refused(plugin, scenes):
    answer = viewer(plugin, scenes).answer(
        request(HttpMethod.POST, "replay", {"database": DATABASE, "run": "99"})
    )
    assert answer.status is HTTPStatus.NOT_FOUND


def test_a_request_that_is_no_replay_request_is_refused(plugin, scenes):
    answer = viewer(plugin, scenes).answer(
        request(HttpMethod.POST, "replay", {"run": "12"})
    )
    assert answer.status is HTTPStatus.BAD_REQUEST


def test_a_page_behind_the_proxy_may_replay_a_run(plugin, library, scenes):
    library.released.set()
    answerer = viewer(
        plugin,
        scenes,
        OriginPolicy(allowed_hosts=LOCAL_HOSTS | {PUBLIC_HOST}, proxied=True),
    )
    answer = answerer.answer(
        request(
            HttpMethod.POST,
            StoredRunsRoute.REPLAY,
            {"database": DATABASE, "run": "12"},
            headers={
                Header.HOST: PUBLIC_HOST,
                Header.ORIGIN: f"https://{PUBLIC_HOST}",
            },
        )
    )
    assert answer.status is HTTPStatus.OK, answer.body


# %% without cramera-bridge


@pytest.mark.parametrize("route", ["runs", "replays"])
def test_without_cramera_bridge_every_route_says_what_is_missing(scenes, route):
    plugin = StoredRunsPlugin(
        environment={StoredRunsVariable.DATABASES: CONFIGURED},
        finder=lambda name: None,
    )
    answer = viewer(plugin, scenes).answer(request(HttpMethod.GET, route))
    assert answer.status is HTTPStatus.SERVICE_UNAVAILABLE
    message = answer.body.decode()
    assert ErrorKey.ERROR in message
    for dependency in StoredRunsDependency:
        assert dependency.value in message


def test_a_directory_named_like_a_missing_module_does_not_count(scenes):
    class Namespace:
        origin = None

    plugin = StoredRunsPlugin(environment={}, finder=lambda name: Namespace())
    assert plugin.missing() == [dependency.value for dependency in StoredRunsDependency]
