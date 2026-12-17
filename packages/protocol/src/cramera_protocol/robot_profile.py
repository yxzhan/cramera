"""
A robot profile: how the plan builder is set up for one robot at one site, which robot
plans start with, the environment it stands in, the skills people compose plans from and
the plans they start from.

A deployment names its profile with :attr:`RobotProfileVariable.PROFILE`; without one
the plan builder offers every robot and action of the CRAM workspace.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path

from typing_extensions import Any, Dict, List, Optional, Self

from cramera_protocol.environment_layout import MovableBodies
from cramera_protocol.document import JsonDocument, document_field
from cramera_protocol.geometry import AxisAlignedBox, FloorRectangle
from cramera_protocol.version import ProtocolVersion

PROFILE_FORMAT_VERSION = ProtocolVersion(major=1, minor=0)
"""
The version profiles are written with.
"""


class RobotProfileVariable(StrEnum):
    """
    The environment variables a deployment configures the profile with.
    """

    PROFILE = "CRAMERA_ROBOT_PROFILE"
    """
    The path of the robot profile's JSON file.
    """

    CONNECTION = "CRAMERA_ROBOT_CONNECTION"
    """
    Whether the deployment is attached to the real robot, a :class:`RobotConnection`
    value; simulated when it is not set.
    """

    UNVALIDATED_REAL_RUNS = "CRAMERA_UNVALIDATED_REAL_RUNS"
    """
    Set to ``1``, developer mode may run unvalidated plans on the real robot.

    Dangerous:
    only workspace boxes, velocity limits and collision avoidance still hold.
    """


class RobotConnection(StrEnum):
    """
    What a deployment's robot is: the real one, or only its simulation.
    """

    SIMULATED = "simulated"
    """
    No real robot is attached: scans and validations look at the profile's simulated
    scene, and no run executes on the real robot.
    """

    REAL = "real"
    """
    The real robot is attached: scans and validations ask its own perception, a
    validation starts from the joint positions it reports, and the robot run mode
    executes on it.
    """


class ExecutorKind(StrEnum):
    """
    How a run of a plan executes its motions, which picks the plan executor the
    generated program runs the plan with.

    A profile names :attr:`REAL` for the run mode that runs on the robot.
    """

    KINEMATIC = "kinematic"
    """
    Moves the world kinematically, as fast as the controller computes the motions.
    """

    PHYSICS = "physics"
    """
    Runs the motions against a physics simulation of the world (MuJoCo), where an object
    is held by friction alone.
    """

    PERCEIVED_PHYSICS = "perceived_physics"
    """
    Runs the motions in physics as :attr:`PHYSICS` does, and has a RoboKudo pipeline
    look through the robot's simulated camera for the objects the plan detects, as the
    real robot's perception does.
    """

    REAL = "real"
    """
    Moves the real robot: Giskard commands its controllers, the plan's world follows the
    joint positions it reports, and RoboKudo looks through its camera.
    """


class BaseInPhysics(StrEnum):
    """
    How a run in physics moves the base of a robot that walks on legs, as its profile
    chooses.

    Holding the base is a simulation shortcut; the real robot keeps balancing.
    """

    FIXED = "fixed"
    """
    The base is held where the run starts it, and nothing walks it.
    """

    WALK_THEN_FIX = "walk_then_fix"
    """
    The robot walks on its legs to every pose a step sends it to; once it stands still
    there, its base is held where it stands until the next walk.
    """

    WALKING = "walking"
    """
    The robot balances on its legs all the time, also while its arms work.
    """


class CameraMount(StrEnum):
    """
    How a robot's camera is mounted, which decides how a step keeps an object in view.
    """

    FIXED = "fixed"
    """
    The camera cannot be turned, so keeping an object in view is observed.
    """

    HEAD = "head"
    """
    The camera turns with a head, so keeping an object in view is a gaze the robot
    actuates.
    """


class RobotSync(StrEnum):
    """
    How a robot attached to the platform brings the objects of a plan in line with what
    its perception sees, as its profile declares.
    """

    WORKSPACE = "workspace"
    """
    A stationary robot that sees its whole workspace: one look replaces the plan's
    objects with what it sees.
    """

    VIEW = "view"
    """
    A mobile robot that sees only what is in view: a look updates the objects in its
    camera's view, and the others keep where they were last seen.
    """


class GraspClosingAxis(StrEnum):
    """
    The axis of an object taken from above, in the object's own frame, that the robot's
    hand closes along.
    """

    X = "x"
    """
    The object's x-axis, as a parallel gripper such as Tracy's takes a block.
    """

    Y = "y"
    """
    The object's y-axis, which a hand reaching forward over a table, such as a
    humanoid's, closes along with its wrist barely turned.
    """


class SkillKey(StrEnum):
    """
    The keys of a skill.
    """

    IDENTIFIER = "id"
    """
    The skill's stable identity, which plans name.
    """

    LABEL = "label"
    """
    The skill's name in the palette.
    """

    ACTION = "action"
    """
    The native action the skill carries out.
    """

    VALUES = "values"
    """
    The values the skill sets on its action's fields.
    """

    FIELDS = "fields"
    """
    The action's fields a person edits.
    """

    DOCUMENTATION = "documentation"
    """
    What the skill does, in a sentence.
    """

    NOT_CHECKED_IN_SIMULATION = "notCheckedInSimulation"
    """
    What a simulated run of the skill does not check, in a sentence.
    """

    REAL_ROBOT_TOPICS = "realRobotTopics"
    """
    The topics a run on the real robot needs published while its plan has a step of the
    skill.
    """


@dataclass(kw_only=True)
class Skill(JsonDocument):
    """
    A capability the robot offers people, carried out by a native action with some of
    its fields set.

    A plan names the skill by its identifier, so the platform can map the skill to
    another action without breaking saved plans.
    """

    identifier: str = document_field(SkillKey.IDENTIFIER)
    """
    The skill's stable identity, which a step keeps across platform versions.
    """

    label: str = document_field(SkillKey.LABEL)
    """
    The skill's name in the palette and on its steps.
    """

    action: str = document_field(SkillKey.ACTION)
    """
    The identifier of the native action that carries the skill out, as the catalog's
    action schemas name it.
    """

    values: Dict[str, Any] = document_field(SkillKey.VALUES, default_factory=dict)
    """
    The JSON values a new step of the skill starts with, by field name.
    """

    fields: Optional[List[str]] = document_field(SkillKey.FIELDS, default=None)
    """
    The names of the action's fields a person edits on a step of the skill; the others
    keep their values.

    None shows every field.
    """

    documentation: str = document_field(SkillKey.DOCUMENTATION, default="")
    """
    What the skill does, shown with its palette entry.
    """

    not_checked_in_simulation: str = document_field(
        SkillKey.NOT_CHECKED_IN_SIMULATION, default=""
    )
    """
    What neither a validation nor a simulated run of the skill checks, such as a contact
    force no simulation measures, shown on each of its steps; empty when they check
    everything the skill relies on.
    """

    real_robot_topics: List[str] = document_field(
        SkillKey.REAL_ROBOT_TOPICS, default_factory=list
    )
    """
    The topics a run on the real robot needs published when its plan has a step of the
    skill, such as those of a sensor the skill watches; the run is refused while one is
    not published.
    """


class ZoneKey(StrEnum):
    """
    The keys of a named zone.
    """

    IDENTIFIER = "id"
    """
    The zone's stable identity, which plans name.
    """

    LABEL = "label"
    """
    The zone's name shown to people.
    """

    AREA = "area"
    """
    The rectangle the zone covers.
    """


@dataclass(kw_only=True)
class Zone(JsonDocument):
    """
    A named rectangle on the table the robot works at, such as a tray, which a step puts
    an object into or looks for objects in.
    """

    identifier: str = document_field(ZoneKey.IDENTIFIER)
    """
    The zone's stable identity, which a step keeps across platform versions.
    """

    label: str = document_field(ZoneKey.LABEL)
    """
    The zone's name in the step's choices and in the 3D view.
    """

    area: FloorRectangle = document_field(ZoneKey.AREA)
    """
    The rectangle the zone covers, in metres, in the frame of the pose a plan stands the
    robot at; it lies on the top of the robot's table.
    """


class ArmWorkspaceKey(StrEnum):
    """
    The keys of the workspace of an arm.
    """

    ARM = "arm"
    """
    The arm, as a step names it.
    """

    LABEL = "label"
    """
    The workspace's name shown to people.
    """

    BOX = "box"
    """
    The box the arm's tool stays inside.
    """


@dataclass(kw_only=True)
class ArmWorkspace(JsonDocument):
    """
    The box an arm's tool stays inside while the robot moves; leaving it stops the run.
    """

    arm: str = document_field(ArmWorkspaceKey.ARM)
    """
    The arm, by the name a step gives its side, such as ``left``.
    """

    label: str = document_field(ArmWorkspaceKey.LABEL)
    """
    The workspace's name, which a safety stop on leaving it shows.
    """

    box: AxisAlignedBox = document_field(ArmWorkspaceKey.BOX)
    """
    The box, in metres, in the frame of the pose a plan stands the robot at.
    """


class SafetyLimitsKey(StrEnum):
    """
    The keys of the safety limits of a robot.
    """

    WORKSPACES = "workspaces"
    """
    The workspace of each arm.
    """

    MAXIMUM_TOOL_VELOCITY = "maximumToolVelocity"
    """
    The speed no arm's tool may exceed.
    """

    MAXIMUM_REAL_ROBOT_TOOL_VELOCITY = "maximumRealRobotToolVelocity"
    """
    The speed no arm's tool may exceed in a run on the real robot.
    """


@dataclass(kw_only=True)
class SafetyLimits(JsonDocument):
    """
    The safety limits every motion of a robot's runs is held to; breaking one stops the
    run, which nothing resumes.

    The robot's own safety controller stays authoritative. The velocity no arm joint may
    exceed is the robot's own, set by its description.
    """

    workspaces: List[ArmWorkspace] = document_field(
        SafetyLimitsKey.WORKSPACES, default_factory=list
    )
    """
    The box each arm's tool stays inside; an arm without one is not held to a box.
    """

    maximum_tool_velocity: Optional[float] = document_field(
        SafetyLimitsKey.MAXIMUM_TOOL_VELOCITY, default=None
    )
    """
    The speed, in metres per second, no arm's tool may exceed; None sets none.
    """

    maximum_real_robot_tool_velocity: Optional[float] = document_field(
        SafetyLimitsKey.MAXIMUM_REAL_ROBOT_TOOL_VELOCITY, default=None
    )
    """
    The speed, in metres per second, no arm's tool may exceed in a run on the real
    robot; None holds it to :attr:`maximum_tool_velocity`.
    """


class PerceptionSettingsKey(StrEnum):
    """
    The keys of the settings of a robot's perception.
    """

    ANSWER_TIMEOUT = "answerTimeout"
    """
    How long the robot's perception may take to answer a query.
    """

    RUNTIME_CHECK = "runtimeCheck"
    """
    How a run treats what it perceives of a step's objects before the step moves.
    """


class RuntimeCheck(StrEnum):
    """
    How a run treats what it perceives of the objects a step expects in place, around
    where the plan was grounded with them, before the step moves.

    Neither touches the safety limits, the collision avoidance or the validation before
    a run.
    """

    STRICT = "strict"
    """
    An object found more than 2 cm from where the plan was grounded with it, or not
    found there, is detected again on the table and the step grounded anew where it
    lies; an object found nowhere, or a perception that does not answer, fails the
    attempt.
    """

    LENIENT = "lenient"
    """
    For first tests on a real robot: an object found anywhere around where the plan was
    grounded with it is acted on where it was found; one found elsewhere on the table
    grounds the step anew as :attr:`STRICT` does; one found nowhere, or a perception
    that does not answer, leaves the step acting where the plan was grounded with the
    object, which the run log says.

    A robot whose camera sees the table without turning does not detect the object once
    more before the final approach of a grasp.
    """


@dataclass(kw_only=True)
class PerceptionSettings(JsonDocument):
    """
    How a robot's perception pipeline, answering in a process of its own, is asked.
    """

    answer_timeout: float = document_field(
        PerceptionSettingsKey.ANSWER_TIMEOUT, default=30.0
    )
    """
    How long, in seconds, a scan, a validation or a run waits for the pipeline to answer
    a query before the query fails.
    """

    runtime_check: RuntimeCheck = document_field(
        PerceptionSettingsKey.RUNTIME_CHECK, default=RuntimeCheck.STRICT
    )
    """
    How a run treats what it perceives of a step's objects before the step moves.
    """


class ArmCommandTopicKey(StrEnum):
    """
    The keys of an arm's velocity command topic.
    """

    ARM = "arm"
    """
    The arm the topic commands.
    """

    TOPIC = "topic"
    """
    The topic.
    """


@dataclass(kw_only=True)
class ArmCommandTopic(JsonDocument):
    """
    The topic an arm's velocity controller takes its joint velocity commands on.
    """

    arm: str = document_field(ArmCommandTopicKey.ARM)
    """
    The arm, by the name a step gives its side, such as ``left``.
    """

    topic: str = document_field(ArmCommandTopicKey.TOPIC)
    """
    The topic.
    """


class RealRobotSettingsKey(StrEnum):
    """
    The keys of how a deployment reaches its real robot.
    """

    COMMANDING_GISKARD = "commandingGiskard"
    """
    The Giskard that commands the real robot.
    """

    SIMULATING_GISKARD = "simulatingGiskard"
    """
    The Giskard that simulates the robot's arms instead.
    """

    VELOCITY_COMMAND_TOPICS = "velocityCommandTopics"
    """
    The topics the arms' velocity controllers take their commands on.
    """

    CAMERA_TOPICS = "cameraTopics"
    """
    The topics the perception reads the camera's images from.
    """

    GUIDE = "guide"
    """
    Where a person reads how to bring the real robot up.
    """


@dataclass(kw_only=True)
class RealRobotSettings(JsonDocument):
    """
    How a deployment reaches its real robot beyond what the robot's description says:

    the description names the topics the arms' and grippers' drivers publish and serve,
    and how many joints each arm has; these name the Giskard a run starts, the arms'
    velocity command topics a halt and the arm watchdog send zero velocities on, and
    what the site adds, such as its camera.
    """

    commanding_giskard: str = document_field(RealRobotSettingsKey.COMMANDING_GISKARD)
    """
    The module run as the main module of the Giskard that commands the real robot's
    controllers, reading its drivers.
    """

    simulating_giskard: Optional[str] = document_field(
        RealRobotSettingsKey.SIMULATING_GISKARD, default=None
    )
    """
    The module run as the main module of a Giskard that simulates the arms instead of
    commanding them and needs no driver, for a rehearsal; None offers none.
    """

    velocity_command_topics: List[ArmCommandTopic] = document_field(
        RealRobotSettingsKey.VELOCITY_COMMAND_TOPICS, default_factory=list
    )
    """
    The topic each arm's velocity controller takes its commands on.
    """

    camera_topics: List[str] = document_field(
        RealRobotSettingsKey.CAMERA_TOPICS, default_factory=list
    )
    """
    The topics the perception reads the camera's images from, which a real run needs
    published.
    """

    guide: Optional[str] = document_field(RealRobotSettingsKey.GUIDE, default=None)
    """
    Where a person reads how to bring the real robot up and recover it, as a message
    names it, such as a document's path; None names none.
    """


class RobotProfileKey(StrEnum):
    """
    The keys of a robot profile.
    """

    FORMAT_VERSION = "formatVersion"
    """
    The format version the profile is written in.
    """

    ROBOT = "robot"
    """
    The robot model plans start with.
    """

    LABEL = "label"
    """
    The name the site gives the robot.
    """

    ENVIRONMENT = "environment"
    """
    The environment bundle the robot stands in.
    """

    PLATFORM_VERSION = "platformVersion"
    """
    The version of the platform the profile belongs to.
    """

    SKILLS = "skills"
    """
    The skills people compose plans from.
    """

    TEMPLATES = "templates"
    """
    The files of the plans people start from.
    """

    EXECUTORS = "executors"
    """
    How each run mode the robot offers executes its plan.
    """

    SIMULATED_SCENE = "simulatedScene"
    """
    The file of the objects a simulated robot's camera sees.
    """

    ZONES = "zones"
    """
    The named zones on the robot's table.
    """

    CAMERA_MOUNT = "cameraMount"
    """
    How the robot's camera is mounted.
    """

    GRASP_CLOSING_AXIS = "graspClosingAxis"
    """
    The axis of an object taken from above the robot's hand closes along.
    """

    SAFETY = "safety"
    """
    The safety limits the robot's runs are held to.
    """

    PERCEPTION = "perception"
    """
    How the robot's perception is asked.
    """

    REAL_ROBOT = "realRobot"
    """
    How the deployment reaches the real robot.
    """

    BASE_IN_PHYSICS = "baseInPhysics"
    """
    How a run in physics moves the base of a robot that walks on legs.
    """

    SYNC = "sync"
    """
    How the robot, once attached, brings a plan's objects in line with what it sees.
    """

    CONSTRAINTS = "constraints"
    """
    The sentences of the constraint rule book the plan builder offers.
    """

    MOVABLE_BODIES = "movableBodies"
    """
    The bodies of the environment a person may move in the scene page.
    """


@dataclass(kw_only=True)
class RobotProfile(JsonDocument):
    """
    The plan builder's setup for one robot.
    """

    robot: str = document_field(RobotProfileKey.ROBOT)
    """
    The identifier of the robot model a new plan starts with, as the catalog lists it.
    """

    label: str = document_field(RobotProfileKey.LABEL)
    """
    The name shown for the robot.
    """

    environment: Optional[str] = document_field(
        RobotProfileKey.ENVIRONMENT, default=None
    )
    """
    The environment bundle a new plan is set in, or None for an empty floor.
    """

    platform_version: Optional[str] = document_field(
        RobotProfileKey.PLATFORM_VERSION, default=None
    )
    """
    The version of the platform the profile belongs to, which plans saved with it
    record; None outside a platform.
    """

    skills: List[Skill] = document_field(RobotProfileKey.SKILLS, default_factory=list)
    """
    The skills the palette offers, in order; empty offers every native action.
    """

    templates: List[str] = document_field(
        RobotProfileKey.TEMPLATES, default_factory=list
    )
    """
    The plan files a new plan can start from, relative to the profile's file.
    """

    executors: Dict[str, ExecutorKind] = document_field(
        RobotProfileKey.EXECUTORS, default_factory=dict
    )
    """
    How a run of each mode the robot offers executes, by the run mode's value; empty
    offers every run mode with its default executor.
    """

    simulated_scene: Optional[str] = document_field(
        RobotProfileKey.SIMULATED_SCENE, default=None
    )
    """
    The plan file whose objects stand in the simulated scene the robot's camera is
    rendered from while no real robot perceives, relative to the profile's file; None
    asks the robot's own perception.
    """

    zones: List[Zone] = document_field(RobotProfileKey.ZONES, default_factory=list)
    """
    The named zones on the robot's table that steps put objects into or look in.
    """

    camera_mount: Optional[CameraMount] = document_field(
        RobotProfileKey.CAMERA_MOUNT, default=None
    )
    """
    How the robot's camera is mounted, which decides the constraints keeping an object
    in view it is offered; None offers every one.
    """

    grasp_closing_axis: GraspClosingAxis = document_field(
        RobotProfileKey.GRASP_CLOSING_AXIS, default=GraspClosingAxis.X
    )
    """
    The axis of an object taken from above, in its own frame, the robot's hand closes
    along.
    """

    safety: Optional[SafetyLimits] = document_field(
        RobotProfileKey.SAFETY, default=None
    )
    """
    The safety limits every motion of the robot's runs is held to; None holds them to
    none.
    """

    perception: PerceptionSettings = document_field(
        RobotProfileKey.PERCEPTION, default_factory=PerceptionSettings
    )
    """
    How the robot's perception is asked.
    """

    real_robot: Optional[RealRobotSettings] = document_field(
        RobotProfileKey.REAL_ROBOT, default=None
    )
    """
    How the deployment reaches the real robot; None reaches none, so no run moves it.
    """

    base_in_physics: Optional[BaseInPhysics] = document_field(
        RobotProfileKey.BASE_IN_PHYSICS, default=None
    )
    """
    How a run in physics moves the base of a robot that walks on legs; None walks it on
    its legs all the time.
    """

    sync: Optional[RobotSync] = document_field(RobotProfileKey.SYNC, default=None)
    """
    How the robot, once attached, brings a plan's objects in line with what its
    perception sees; None offers no sync beyond adding objects by hand.
    """

    constraints: Optional[List[str]] = document_field(
        RobotProfileKey.CONSTRAINTS, default=None
    )
    """
    The sentences of the constraint rule book the plan builder offers for the robot, by
    the rule's sentence, such as ``Look where it operates``; the person then writes no
    sentences of their own.

    None offers every rule that suits the robot's camera mount.
    """

    movable_bodies: List[str] = document_field(
        RobotProfileKey.MOVABLE_BODIES, default_factory=list
    )
    """
    Shell-style patterns of the link names of the environment's bodies a person may move
    in the scene page, such as ``Table__*``: furniture, never walls, floors or doors.

    None of them makes every body fixed.
    """

    format_version: ProtocolVersion = document_field(
        RobotProfileKey.FORMAT_VERSION, default=PROFILE_FORMAT_VERSION
    )
    """
    The format version the profile is written in.
    """

    def __post_init__(self) -> None:
        self.format_version.require_readable_by(PROFILE_FORMAT_VERSION)

    def movable_environment_bodies(self) -> MovableBodies:
        """
        :return: The bodies of the environment a person may move.
        """
        return MovableBodies(patterns=list(self.movable_bodies))

    def skill_named(self, identifier: str) -> Optional[Skill]:
        """
        :param identifier: A skill's identifier.
        :return: The profile's skill of that identifier, or None when it has none.
        """
        return next(
            (skill for skill in self.skills if skill.identifier == identifier), None
        )

    def zone_named(self, identifier: str) -> Optional[Zone]:
        """
        :param identifier: A zone's identifier.
        :return: The profile's zone of that identifier, or None when it has none.
        """
        return next(
            (zone for zone in self.zones if zone.identifier == identifier), None
        )

    def executor_for(
        self, mode: str, default: Optional[ExecutorKind]
    ) -> Optional[ExecutorKind]:
        """
        :param mode: The value of a run mode that performs the plan.
        :param default: How the mode executes unless the profile says otherwise.
        :return: How the profile executes a run of that mode: the executor it names,
            the default when it names none at all, or None when it names others only.
        """
        if not self.executors:
            return default
        return self.executors.get(mode)

    @classmethod
    def from_file(cls, path: Path) -> Self:
        """
        :param path: A profile's JSON file.
        :return: The profile it holds.
        """
        return cls.from_json(json.loads(path.read_text(encoding="utf-8")))
