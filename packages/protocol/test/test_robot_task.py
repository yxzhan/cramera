"""
Robot tasks: the identifiers a page address names a robot task with, kept by bundles,
their index entries, save requests and live publishers, and when a run was saved.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timezone

from cramera_protocol.browser import BROWSER_ENUMERATIONS
from cramera_protocol.bundle.index import IndexEntryKey, SceneIndexEntry
from cramera_protocol.bundle.scene import RobotDescription, SceneDescription, SceneKey
from cramera_protocol.live import LiveInfo, LiveInfoKey
from cramera_protocol.live_messages import RecordingSaveRequest
from cramera_protocol.page import PageParameter
from cramera_protocol.robot_task import RobotTask, RobotTaskKey
from cramera_protocol.timestamps import utc_stamp

FAUCET = RobotTask(
    environment="robocasa_kitchen", robot="panda_omron", task="TurnOnSinkFaucet"
)
"""
A robot task performed in an environment bundle.
"""


def test_a_robot_task_is_written_by_its_identifiers():
    assert FAUCET.to_json() == {
        RobotTaskKey.ENVIRONMENT: "robocasa_kitchen",
        RobotTaskKey.ROBOT: "panda_omron",
        RobotTaskKey.TASK: "TurnOnSinkFaucet",
    }
    assert RobotTask.from_json(FAUCET.to_json()) == FAUCET


def test_a_robot_task_without_an_environment_bundle_names_none():
    task = RobotTask(robot="pr2", task="pick_milk")
    assert RobotTaskKey.ENVIRONMENT not in task.to_json()
    assert RobotTask.from_json({"robot": "pr2", "task": "pick_milk"}) == task


def test_a_bundle_keeps_its_robot_task_and_when_it_was_saved():
    scene = SceneDescription(
        name="robocasa_kitchen_panda_omron_TurnOnSinkFaucet",
        robot_task=FAUCET,
        recorded_at="2026-12-02T13:00:00Z",
    )
    written = scene.to_json()
    assert written[SceneKey.ROBOT_TASK] == FAUCET.to_json()
    assert written[SceneKey.RECORDED_AT] == "2026-12-02T13:00:00Z"
    assert SceneDescription.from_json(written) == scene


def test_a_bundle_without_a_robot_task_is_read_as_before():
    scene = SceneDescription.from_json({"name": "pr2_kitchen"})
    assert scene.robot_task is None
    assert scene.recorded_at is None
    assert SceneKey.ROBOT_TASK not in scene.to_json()


def test_the_index_offers_the_robot_task_and_when_it_was_saved():
    entry = SceneIndexEntry(
        name="robocasa_kitchen_panda_omron_TurnOnSinkFaucet",
        robot="pandaomron",
        robot_task=FAUCET,
        recorded_at="2026-12-02T13:00:00Z",
    )
    written = entry.to_json()
    assert written[IndexEntryKey.ROBOT_TASK][RobotTaskKey.TASK] == "TurnOnSinkFaucet"
    assert written[IndexEntryKey.RECORDED_AT] == "2026-12-02T13:00:00Z"
    assert SceneIndexEntry.from_json(written) == entry
    assert SceneIndexEntry.from_json({"name": "cell"}).robot_task is None


def test_a_live_publisher_names_the_robot_task_it_runs(read_json):
    data = read_json("live/info.json")
    info = LiveInfo.from_json(data)
    assert info.robot_task == RobotTask.from_json(data[LiveInfoKey.ROBOT_TASK])
    assert LiveInfoKey.ROBOT_TASK not in LiveInfo(publisher="p").to_json()


def test_a_save_request_carries_the_robot_task(read_json):
    request = RecordingSaveRequest.from_json(
        read_json("live/recording_save_request.json")
    )
    assert request.robot_task == RobotTask(
        environment="kitchen", robot="pr2", task="pick_milk"
    )
    assert RecordingSaveRequest(name="run").robot_task is None


def test_the_page_address_names_a_robot_task():
    assert [
        PageParameter.ROBOT.value,
        PageParameter.TASK.value,
        PageParameter.ENVIRONMENT.value,
    ] == ["robot", "task", "environment"]
    assert RobotTaskKey in BROWSER_ENUMERATIONS


def test_a_moment_is_stamped_in_utc_to_the_second():
    moment = datetime(2026, 12, 2, 13, 0, 0, 999999, tzinfo=timezone.utc)
    assert utc_stamp(moment) == "2026-12-02T13:00:00Z"


def test_an_index_entry_is_made_from_its_scene():
    scene = SceneDescription(
        name="robocasa_kitchen_panda_omron_TurnOnSinkFaucet",
        robot=RobotDescription(name="pandaomron", prefix="", base_body="base"),
        environment_name="Kitchen",
        task="Turn on the sink faucet",
        robot_task=FAUCET,
        recorded_at="2026-12-02T13:00:00Z",
    )
    entry = SceneIndexEntry.of_scene("faucet", scene)
    assert entry == SceneIndexEntry(
        name="faucet",
        robot="pandaomron",
        environment="Kitchen",
        task="Turn on the sink faucet",
        robot_task=FAUCET,
        recorded_at="2026-12-02T13:00:00Z",
    )
    labelled = SceneIndexEntry.of_scene("faucet", replace(scene, robot_name="Panda"))
    assert labelled.robot == "Panda"
    assert SceneIndexEntry.of_scene("empty", SceneDescription(name="empty")).robot == ""
