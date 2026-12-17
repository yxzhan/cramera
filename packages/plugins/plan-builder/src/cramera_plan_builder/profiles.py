"""
The robot profile a deployment configures: the profile itself, the plan templates its
file names, and how the profile's skills keep saved plans current.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field, replace
from pathlib import Path

from typing_extensions import List, Mapping, Optional

from cramera_plan_builder.exceptions import RunModeNotOffered
from cramera_protocol.environment_layout import EnvironmentLayout
from cramera_protocol.geometry import Pose
from cramera_protocol.plan_builder import (
    DemoDocument,
    PlanDocument,
    PlannedObject,
    PlannedRobot,
    PlanStep,
    PlanTemplate,
    RunMode,
)
from cramera_protocol.robot_profile import (
    CameraMount,
    ExecutorKind,
    RobotConnection,
    RobotProfile,
    RobotProfileVariable,
)
from cramera_protocol.detection import DetectionRegion, SceneScanOrder
from cramera_protocol.registry import IdKind, Registry
from cramera_protocol.validation import ValidationOrder

# %% configured profile

TWIN_NAME = "twin"
"""
The name of the twin of a profile that names no simulated scene.
"""

TWIN_ROBOT = "robot_1"
"""
The identity of the robot the twin adds when its scene holds none of the profile's.
"""


@dataclass(frozen=True)
class ConfiguredProfile:
    """
    The robot profile a deployment names, with the templates its file refers to.
    """

    profile: Optional[RobotProfile] = None
    """
    The profile, or None when the deployment names none.
    """

    templates: List[PlanTemplate] = field(default_factory=list)
    """
    The plans the profile offers to start from, in the profile's order.
    """

    scene: Optional[PlanDocument] = None
    """
    The profile's simulated scene, or None when it names none.
    """

    simulated_objects: Optional[List[PlannedObject]] = None
    """
    The objects of the simulated scene the robot's camera sees, or None when the robot's
    own perception sees the scene.
    """

    standing_height: Optional[float] = None
    """
    How high the profile's scene, or else its first template holding the profile's
    robot, stands that robot's root, in metres; None when none of them holds it.
    """

    connection: RobotConnection = RobotConnection.SIMULATED
    """
    Whether the deployment is attached to the real robot.
    """

    unvalidated_real_runs: bool = False
    """
    Whether developer mode may run unvalidated plans on the real robot.
    """

    unprofiled_label: str = "This deployment"
    """
    How a deployment without a profile is named where it offers no run.
    """

    @classmethod
    def of_environment(cls, environment: Mapping[str, str]) -> ConfiguredProfile:
        """
        :param environment: The process environment, which may name the profile's file
            and whether the real robot is attached.
        :return: The profile it names with its templates, or no profile.
        """
        path = environment.get(RobotProfileVariable.PROFILE)
        connection = RobotConnection(
            environment.get(RobotProfileVariable.CONNECTION, RobotConnection.SIMULATED)
        )
        configured = cls.of_file(Path(path).expanduser(), connection) if path else cls()
        unvalidated = environment.get(RobotProfileVariable.UNVALIDATED_REAL_RUNS) == "1"
        return replace(configured, unvalidated_real_runs=unvalidated)

    @classmethod
    def of_file(
        cls,
        path: Path,
        connection: RobotConnection = RobotConnection.SIMULATED,
        registry: Optional[Registry] = None,
    ) -> ConfiguredProfile:
        """
        :param path: A profile's JSON file.
        :param connection: Whether the deployment is attached to the real robot.
        :param registry: The identifier registry the profile's robot and skill actions
            are named by; the installed packages' by default.
        :return: The profile with the templates and the simulated scene it names, read
            relative to the file; attached to the real robot, the robot perceives the
            scene itself, else no run mode executes on the real robot.
        """
        profile = cls.with_registry_names(
            RobotProfile.from_file(path),
            Registry.installed() if registry is None else registry,
        )
        if connection is RobotConnection.SIMULATED:
            profile = replace(
                profile,
                executors={
                    mode: executor
                    for mode, executor in profile.executors.items()
                    if executor is not ExecutorKind.REAL
                },
            )
        templates = [
            PlanTemplate(
                identifier=Path(template).stem,
                plan=cls.plan_file(path.parent / template),
            )
            for template in profile.templates
        ]
        scene = (
            None
            if profile.simulated_scene is None
            else cls.plan_file(path.parent / profile.simulated_scene)
        )
        plans = [] if scene is None else [scene]
        plans.extend(template.plan for template in templates)
        return cls(
            profile=profile,
            templates=templates,
            scene=scene,
            simulated_objects=(
                None
                if scene is None or connection is RobotConnection.REAL
                else scene.objects
            ),
            standing_height=next(
                (
                    robot.pose.z
                    for plan in plans
                    for robot in plan.robots
                    if robot.model == profile.robot
                ),
                None,
            ),
            connection=connection,
        )

    def arranged(self, layout: EnvironmentLayout) -> ConfiguredProfile:
        """
        :param layout: Where a person moved bodies of an environment.
        :return: This profile with its scene's and templates' objects, and its zones,
            standing on a moved body of the profile's environment moved along with it;
            plans in another environment are left as they are.
        """
        profile = self.profile
        if profile is None or profile.environment != layout.environment:
            return self
        scene = None if self.scene is None else self.carried_plan(self.scene, layout)
        return replace(
            self,
            profile=replace(
                profile,
                zones=[
                    replace(zone, area=layout.carried_area(zone.area))
                    for zone in profile.zones
                ],
            ),
            templates=[
                replace(template, plan=self.carried_plan(template.plan, layout))
                for template in self.templates
            ],
            scene=scene,
            simulated_objects=(
                None
                if self.simulated_objects is None or scene is None
                else scene.objects
            ),
        )

    def carried_plan(
        self, plan: PlanDocument, layout: EnvironmentLayout
    ) -> PlanDocument:
        """
        :param plan: The profile's scene or one of its templates.
        :param layout: Where a person moved bodies of the profile's environment.
        :return: The plan with every object standing on a moved body moved along, when
            it is in the layout's environment.
        """
        environment = plan.environment or self.profile.environment
        if environment != layout.environment:
            return plan
        return replace(
            plan,
            objects=[
                replace(planned, pose=layout.carried_pose(planned.pose))
                for planned in plan.objects
            ],
        )

    @staticmethod
    def with_registry_names(profile: RobotProfile, registry: Registry) -> RobotProfile:
        """
        A profile may name its robot and its skills' actions by any of their names in
        the registry, such as ``cram.tracy``, ``tracy`` or ``Tracy``; the catalog and
        plans use one name each.

        :param profile: A profile as its file names things.
        :param registry: The identifier registry.
        :return: The profile naming its robot and its skills' actions as the catalog
            does; names no installed package declares are kept.
        """
        return replace(
            profile,
            robot=registry.public_name_of(IdKind.ROBOT, profile.robot),
            skills=[
                replace(
                    skill, action=registry.public_name_of(IdKind.ACTION, skill.action)
                )
                for skill in profile.skills
            ],
        )

    def validation_order(self, demo: DemoDocument) -> ValidationOrder:
        """
        :param demo: A checked plan and its environment.
        :return: Its validation in the scene the robot's camera sees, starting where the
            real robot stands when the deployment is attached to it.
        """
        return ValidationOrder(
            demo=demo,
            simulated_objects=self.simulated_objects,
            reads_robot_posture=self.connection is RobotConnection.REAL,
        )

    def scan_order(self, demo: DemoDocument, region: DetectionRegion) -> SceneScanOrder:
        """
        :param demo: A checked plan and its environment.
        :param region: Where the scan looks.
        :return: Its scan in the scene the robot's camera sees; attached to the real
            robot, the scan syncs the plan's objects as the profile declares.
        """
        attached = self.connection is RobotConnection.REAL
        return SceneScanOrder(
            demo=demo,
            region=region,
            simulated_objects=self.simulated_objects,
            sync=(self.profile.sync if attached and self.profile is not None else None),
        )

    def expected_validation_order(self) -> Optional[ValidationOrder]:
        """
        :return: The validation of the twin, which a new plan starts as a copy of, so a
            validator started ahead may expect its world first; None without a profile.
        """
        twin = self.twin()
        if twin is None:
            return None
        profile = self.profile
        return self.validation_order(
            DemoDocument(
                plan=twin,
                zones=list(profile.zones),
                safety=profile.safety,
                perception=profile.perception,
            )
        )

    def camera_mount(self) -> Optional[CameraMount]:
        """
        :return: How the profile's robot has its camera mounted; None without a
            profile or when it does not say.
        """
        return None if self.profile is None else self.profile.camera_mount

    def constraint_sentences(self) -> Optional[List[str]]:
        """
        :return: The sentences of the constraint rules the profile offers; None without
            a profile or when it names none, which offers every rule.
        """
        return None if self.profile is None else self.profile.constraints

    def twin(self) -> Optional[PlanDocument]:
        """
        :return: The deployment's world as its plans start from it, which the viewer's
            scene page shows: the profile's environment, its robot where the simulated
            scene stands it (at the origin when the scene holds none of its model) and,
            in simulation, the simulated scene's objects; attached to the real robot,
            the robot's own perception finds the objects, so the twin holds none. None
            without a profile.
        """
        profile = self.profile
        if profile is None:
            return None
        scene = self.scene or PlanDocument(name=TWIN_NAME)
        robot = next(
            (robot for robot in scene.robots if robot.model == profile.robot),
            PlannedRobot(
                identifier=TWIN_ROBOT,
                model=profile.robot,
                label=profile.label,
                pose=Pose(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0),
            ),
        )
        return replace(
            scene,
            environment=scene.environment or profile.environment,
            robots=[replace(robot, steps=[])],
            selected_robot=robot.identifier,
            objects=list(self.simulated_objects or []),
        )

    @staticmethod
    def plan_file(path: Path) -> PlanDocument:
        """
        :param path: A plan's JSON file.
        :return: The plan it holds.
        """
        return PlanDocument.from_json(json.loads(path.read_text("utf-8")))

    def executor_for(self, mode: RunMode) -> Optional[ExecutorKind]:
        """
        :param mode: How a plan is to be run.
        :return: How a run of the mode executes the plan: as the profile says, else
            the mode's default; None for a mode that performs nothing.
        :raises RunModeNotOffered: When neither the profile nor the mode's default
            names an executor for a mode that performs the plan.
        """
        if not mode.performs_plan:
            return None
        executor = (
            mode.default_executor
            if self.profile is None
            else self.profile.executor_for(mode, mode.default_executor)
        )
        if executor is None:
            raise RunModeNotOffered(
                mode.value,
                self.unprofiled_label if self.profile is None else self.profile.label,
            )
        return executor

    def moves_real_robot(self, mode: RunMode) -> bool:
        """
        :param mode: How a plan is to be run.
        :return: Whether a run of the mode moves the real robot, as the profile says.
        """
        return (
            self.profile is not None
            and self.profile.executor_for(mode, mode.default_executor)
            is ExecutorKind.REAL
        )

    def find_unoffered_steps(self, plan: PlanDocument) -> List[PlanStep]:
        """
        :param plan: A plan.
        :return: The performing robot's steps the profile does not offer, see
            :meth:`offers`; none without a profile.
        """
        robot = plan.performing_robot()
        if self.profile is None or robot is None:
            return []
        return [step for step in robot.steps if not self.offers(step)]

    def offers(self, step: PlanStep) -> bool:
        """
        :param step: A step of a plan.
        :return: Whether the profile offers the step: a step naming a skill when the
            profile has that skill. A step naming no skill everywhere but on the real
            robot, and there only when the profile lists no skills or one of them
            carries out the step's action, so a plan written by hand cannot move the
            real robot with an action its site leaves out.
        """
        if step.skill is not None:
            return self.profile.skill_named(step.skill) is not None
        if not self.profile.skills or not self.moves_real_robot(RunMode.ROBOT):
            return True
        action = Registry.installed().public_name_of(IdKind.ACTION, step.action)
        return any(skill.action == action for skill in self.profile.skills)

    def resolved(self, plan: PlanDocument) -> PlanDocument:
        """
        :param plan: A plan whose steps may name skills of the profile.
        :return: The plan with every step of a known skill naming that skill's current
            action, and stamped with the profile's platform version; a plan unchanged
            without a profile.
        """
        if self.profile is None:
            return plan
        return replace(
            plan,
            platform_version=self.profile.platform_version,
            robots=[
                replace(robot, steps=[self.resolved_step(step) for step in robot.steps])
                for robot in plan.robots
            ],
        )

    def resolved_step(self, step: PlanStep) -> PlanStep:
        """
        :param step: A step of a plan.
        :return: The step naming the action its skill maps to now; a step without a
            skill, or of a skill the profile no longer has, unchanged.
        """
        skill = None if step.skill is None else self.profile.skill_named(step.skill)
        if skill is None:
            return step
        return replace(step, action=skill.action)
