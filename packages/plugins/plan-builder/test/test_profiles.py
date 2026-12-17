"""
The robot profile a deployment configures: its templates and how its skills keep saved
plans current.
"""

from __future__ import annotations

import json
import shutil
from dataclasses import replace
from pathlib import Path

import pytest

from cramera_plan_builder.exceptions import RunModeNotOffered
from cramera_plan_builder.profiles import ConfiguredProfile
from cramera_protocol.geometry import Pose
from cramera_protocol.registry import DeclaredEntryPoint, Registry, RegistryGroup
from cramera_protocol.validation import ValidationOrder
from cramera_protocol.plan_builder import (
    DemoDocument,
    PlanDocument,
    PlannedRobot,
    PlanStep,
    RunMode,
)
from cramera_protocol.robot_profile import (
    CameraMount,
    ExecutorKind,
    RobotProfile,
    RobotConnection,
    RobotProfileKey,
    RobotProfileVariable,
    RobotSync,
)
from cramera_protocol.detection import DetectionRegion, RegionKind, SceneScanOrder

# %% reading


@pytest.fixture
def profile_file() -> Path:
    """
    :return: The test dataset's profile of Tracy, with one template.
    """
    return Path(__file__).parent / "dataset" / "profile" / "tracy.json"


@pytest.fixture
def configured(profile_file) -> ConfiguredProfile:
    """
    :return: The test dataset's profile with its templates.
    """
    return ConfiguredProfile.of_file(profile_file)


def test_the_templates_are_read_relative_to_the_profile_file(configured):
    [template] = configured.templates
    assert template.identifier == "park"
    assert template.plan.robots[0].steps[0].skill == "park"


def test_the_validation_expected_first_is_of_the_twin_a_new_plan_copies(configured):
    expected = configured.expected_validation_order()

    assert expected.demo.plan == configured.twin()
    assert expected.demo.safety == configured.profile.safety
    assert expected.simulated_objects == configured.simulated_objects


def test_a_profile_names_the_constraint_sentences_it_offers(configured):
    assert configured.constraint_sentences() is None
    looking = replace(
        configured,
        profile=replace(configured.profile, constraints=["Look where it operates"]),
    )

    assert looking.constraint_sentences() == ["Look where it operates"]
    assert RobotProfile.from_json(looking.profile.to_json()).constraints == [
        "Look where it operates"
    ]


def test_without_a_profile_no_validation_is_expected():
    assert ConfiguredProfile().expected_validation_order() is None


def test_the_environment_names_the_profile_file(profile_file, configured):
    named = ConfiguredProfile.of_environment(
        {RobotProfileVariable.PROFILE: str(profile_file)}
    )
    assert named == configured


def test_without_a_named_file_there_is_no_profile():
    assert ConfiguredProfile.of_environment({}) == ConfiguredProfile()


def test_the_simulated_scene_is_read_relative_to_the_profile_file(configured):
    assert [item.identifier for item in configured.simulated_objects] == [
        "left_cup",
        "right_cup",
    ]


def test_the_profile_names_how_its_robots_camera_is_mounted(configured):
    assert configured.camera_mount() is CameraMount.FIXED


def test_without_a_profile_the_camera_mount_is_unknown():
    assert ConfiguredProfile().camera_mount() is None


def test_without_a_simulated_scene_the_robot_perceives_its_own(tmp_path, profile_file):
    without = tmp_path / "tracy.json"
    document = json.loads(profile_file.read_text("utf-8"))
    del document[RobotProfileKey.SIMULATED_SCENE]
    without.write_text(json.dumps(document), "utf-8")
    (tmp_path / "templates").symlink_to(profile_file.parent / "templates")
    assert ConfiguredProfile.of_file(without).simulated_objects is None


def test_the_twin_is_the_simulated_scene_with_the_profile_s_robot(configured):
    twin = configured.twin()
    assert [item.identifier for item in twin.objects] == ["left_cup", "right_cup"]
    [robot] = twin.robots
    assert robot.model == "tracy"
    assert robot.label == "Tracy"
    assert robot.pose == Pose(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0)
    assert twin.selected_robot == robot.identifier
    assert twin.environment is None


def test_the_twin_keeps_where_the_scene_stands_the_robot_and_its_environment(
    tmp_path, profile_file
):
    document = json.loads(profile_file.read_text("utf-8"))
    document[RobotProfileKey.ENVIRONMENT] = "kitchen"
    profile = tmp_path / "tracy.json"
    profile.write_text(json.dumps(document), "utf-8")
    scene = json.loads((profile_file.parent / "scenes" / "two_cups.json").read_text())
    standing = PlannedRobot(
        identifier="robot_1",
        model="tracy",
        label="Tracy at the table",
        pose=Pose(1.0, 0.0, 0.9, 0.0, 0.0, 0.0, 1.0),
    )
    scene["robots"] = [standing.to_json()]
    (tmp_path / "scenes").mkdir()
    (tmp_path / "scenes" / "two_cups.json").write_text(json.dumps(scene), "utf-8")
    (tmp_path / "templates").symlink_to(profile_file.parent / "templates")
    twin = ConfiguredProfile.of_file(profile).twin()
    assert twin.robots == [standing]
    assert twin.environment == "kitchen"


def test_the_twin_of_the_attached_real_robot_holds_no_simulated_objects(
    profile_with_a_real_run,
):
    attached = ConfiguredProfile.of_file(profile_with_a_real_run, RobotConnection.REAL)
    twin = attached.twin()
    assert twin.objects == []
    assert [robot.model for robot in twin.robots] == ["tracy"]


def test_without_a_profile_there_is_no_twin():
    assert ConfiguredProfile().twin() is None


# %% resolving skills


def plan_of(*steps: PlanStep) -> PlanDocument:
    """
    :param steps: The steps of the plan's one robot.
    :return: A plan of Tracy taking the steps.
    """
    return PlanDocument(
        name="plan",
        robots=[
            PlannedRobot(
                identifier="robot-1",
                model="tracy",
                label="Tracy",
                pose=Pose(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0),
                steps=list(steps),
            )
        ],
    )


def test_a_step_of_a_skill_names_the_action_the_profile_maps_it_to(configured):
    step = PlanStep(identifier="step-1", skill="pick", action="grasp_older_name")
    resolved = configured.resolved(plan_of(step))
    pick = configured.profile.skill_named("pick")
    assert resolved.robots[0].steps[0].action == pick.action


def test_a_step_of_a_native_action_or_an_unknown_skill_keeps_its_action(configured):
    native = PlanStep(identifier="step-1", action="navigate")
    unknown = PlanStep(identifier="step-2", skill="dance", action="navigate")
    resolved = configured.resolved(plan_of(native, unknown))
    assert resolved.robots[0].steps == [native, unknown]


def test_a_resolved_plan_carries_the_profiles_platform_version(configured):
    resolved = configured.resolved(plan_of())
    assert resolved.platform_version == configured.profile.platform_version


def test_without_a_profile_a_plan_stays_as_it_is():
    plan = plan_of(PlanStep(identifier="step-1", skill="pick", action="x"))
    assert ConfiguredProfile().resolved(plan) == plan


# %% executors


@pytest.mark.parametrize(
    "mode",
    [mode for mode in RunMode if mode.default_executor or not mode.performs_plan],
)
def test_without_a_profile_each_mode_runs_on_its_default_executor(mode):
    assert ConfiguredProfile().executor_for(mode) is mode.default_executor


def test_a_run_on_the_robot_needs_a_profile_naming_its_executor():
    with pytest.raises(RunModeNotOffered):
        ConfiguredProfile().executor_for(RunMode.ROBOT)
    with pytest.raises(RunModeNotOffered):
        ConfiguredProfile(
            RobotProfile(
                robot="tracy",
                label="Tracy",
                executors={RunMode.SIMULATE: ExecutorKind.PERCEIVED_PHYSICS},
            )
        ).executor_for(RunMode.ROBOT)


def test_a_profile_chooses_the_executor_of_each_mode_it_offers():
    configured = ConfiguredProfile(
        RobotProfile(
            robot="tracy",
            label="Tracy",
            executors={RunMode.PERFORM: ExecutorKind.PHYSICS},
        )
    )
    assert configured.executor_for(RunMode.STAGE) is None
    assert configured.executor_for(RunMode.PERFORM) is ExecutorKind.PHYSICS
    with pytest.raises(RunModeNotOffered):
        configured.executor_for(RunMode.SIMULATE)


# %% the real robot


@pytest.fixture
def profile_with_a_real_run(tmp_path, profile_file) -> Path:
    """
    :return: The test dataset's profile, its robot run executed on the real robot.
    """
    document = json.loads(profile_file.read_text("utf-8"))
    document[RobotProfileKey.EXECUTORS] = {
        RunMode.PERFORM: ExecutorKind.KINEMATIC,
        RunMode.ROBOT: ExecutorKind.REAL,
    }
    real = tmp_path / "tracy.json"
    real.write_text(json.dumps(document), "utf-8")
    for referenced in ("templates", "scenes"):
        (tmp_path / referenced).symlink_to(profile_file.parent / referenced)
    return real


def test_a_deployment_attached_to_the_real_robot_runs_on_it_and_perceives_with_it(
    profile_with_a_real_run,
):
    configured = ConfiguredProfile.of_environment(
        {
            RobotProfileVariable.PROFILE: str(profile_with_a_real_run),
            RobotProfileVariable.CONNECTION: RobotConnection.REAL,
        }
    )
    assert configured.connection is RobotConnection.REAL
    assert configured.executor_for(RunMode.ROBOT) is ExecutorKind.REAL
    assert configured.simulated_objects is None


def test_a_validation_starts_where_the_attached_real_robot_stands(
    profile_with_a_real_run,
):
    demo = DemoDocument(plan=plan_of())
    attached = ConfiguredProfile.of_file(profile_with_a_real_run, RobotConnection.REAL)
    simulated = ConfiguredProfile.of_file(profile_with_a_real_run)
    assert attached.validation_order(demo).reads_robot_posture is True
    assert simulated.validation_order(demo) == ValidationOrder(
        demo=demo, simulated_objects=simulated.simulated_objects
    )


def test_on_the_real_robot_a_step_without_a_skill_is_offered_only_as_a_skill_s_action(
    profile_with_a_real_run,
):
    # the test profile's skills are park (park_arms) and pick (pick_up)
    parking = PlanStep(identifier="step-1", action="park_arms")
    navigating = PlanStep(identifier="step-2", action="navigate")
    attached = ConfiguredProfile.of_file(profile_with_a_real_run, RobotConnection.REAL)

    assert attached.find_unoffered_steps(plan_of(parking, navigating)) == [navigating]


def test_in_simulation_a_step_without_a_skill_is_offered_whatever_its_action(
    profile_with_a_real_run,
):
    navigating = PlanStep(identifier="step-1", action="navigate")
    simulated = ConfiguredProfile.of_file(profile_with_a_real_run)

    assert simulated.find_unoffered_steps(plan_of(navigating)) == []


@pytest.mark.parametrize("sync", list(RobotSync))
def test_attached_to_the_real_robot_a_scan_syncs_as_the_profile_declares(
    tmp_path, profile_with_a_real_run, sync
):
    document = json.loads(profile_with_a_real_run.read_text("utf-8"))
    document[RobotProfileKey.SYNC] = sync.value
    profile_with_a_real_run.write_text(json.dumps(document), "utf-8")
    demo = DemoDocument(plan=plan_of())
    region = DetectionRegion(kind=RegionKind.TABLE)

    attached = ConfiguredProfile.of_file(profile_with_a_real_run, RobotConnection.REAL)
    simulated = ConfiguredProfile.of_file(profile_with_a_real_run)

    assert attached.scan_order(demo, region) == SceneScanOrder(
        demo=demo, region=region, sync=sync
    )
    assert simulated.scan_order(demo, region) == SceneScanOrder(
        demo=demo, region=region, simulated_objects=simulated.simulated_objects
    )


def test_a_simulated_deployment_offers_no_run_on_the_real_robot(
    profile_with_a_real_run,
):
    configured = ConfiguredProfile.of_environment(
        {RobotProfileVariable.PROFILE: str(profile_with_a_real_run)}
    )
    assert configured.connection is RobotConnection.SIMULATED
    assert configured.profile.executors == {RunMode.PERFORM: ExecutorKind.KINEMATIC}
    with pytest.raises(RunModeNotOffered):
        configured.executor_for(RunMode.ROBOT)
    assert configured.simulated_objects is not None


# %% registry names


def test_a_profile_naming_its_robot_and_skills_by_namespaced_identifiers_reads_as_today(
    tmp_path, profile_file
):
    registry = Registry.from_declarations(
        [
            DeclaredEntryPoint("bridge", RegistryGroup.NAMESPACES, "cram", "coraplex"),
            DeclaredEntryPoint("bridge", RegistryGroup.ROBOTS, "tracy", "t:Tracy"),
            DeclaredEntryPoint("bridge", RegistryGroup.ACTIONS, "park_arms", "p:Park"),
        ]
    )
    data = json.loads(profile_file.read_text("utf-8"))
    today = ConfiguredProfile.of_file(profile_file, registry=registry).profile
    data["robot"] = "cram.tracy"
    for skill in data["skills"]:
        if skill["action"] == "park_arms":
            skill["action"] = "cram.park_arms"
    shutil.copytree(profile_file.parent, tmp_path / "profile")
    namespaced = tmp_path / "profile" / profile_file.name
    namespaced.write_text(json.dumps(data), "utf-8")
    read = ConfiguredProfile.of_file(namespaced, registry=registry).profile
    assert read.robot == today.robot == "tracy"
    assert [skill.action for skill in read.skills] == [
        skill.action for skill in today.skills
    ]


def test_a_profile_naming_a_robot_of_another_package_keeps_its_identifier(
    profile_file,
):
    registry = Registry.from_declarations(
        [
            DeclaredEntryPoint(
                "example-robots", RegistryGroup.NAMESPACES, "example", "s"
            ),
            DeclaredEntryPoint(
                "example-robots", RegistryGroup.ROBOTS, "walker_s2", "s:WalkerS2"
            ),
        ]
    )
    profile = ConfiguredProfile.of_file(profile_file, registry=registry).profile
    renamed = ConfiguredProfile.with_registry_names(
        replace(profile, robot="example.walker_s2"), registry
    )
    assert renamed.robot == "example.walker_s2"
