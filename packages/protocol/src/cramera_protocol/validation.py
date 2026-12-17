"""
Validating a plan before it runs on the robot: every step of the performing robot is
tried in a copy of the twin without moving anything, and the report says of each step
whether it holds, holds on objects only assumed, or fails and why.

A plan runs on the robot only once its latest version passed; a plan edit or a change of
the scene invalidates the report.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from enum import StrEnum

from typing_extensions import Dict, List, Optional

from cramera_protocol.detection import InlineImage
from cramera_protocol.document import JsonDocument, document_field
from cramera_protocol.plan_builder import (
    DemoDocument,
    PlanDocument,
    PlannedObject,
    PlanStep,
)

# %% verdicts


class StepVerdict(StrEnum):
    """
    How a step fared when the plan was validated.
    """

    VALID = "valid"
    """
    The step succeeded in the copy of the twin.
    """

    ASSUMED = "assumed"
    """
    The step succeeded on objects taken from the twin, since the camera does not see
    them now; they are perceived again when the plan runs.
    """

    FAILED = "failed"
    """
    The step did not succeed.
    """

    UNCHECKED = "unchecked"
    """
    The step was not tried, since a step before it failed.
    """


class StepFailureReason(StrEnum):
    """
    Why a step failed its validation.
    """

    UNREACHABLE = "unreachable"
    """
    The robot cannot reach where the step asks it to.
    """

    COLLISION = "collision"
    """
    The step's motion would bring the robot into collision.
    """

    NOT_PERCEIVED = "not_perceived"
    """
    No object matching the detection was seen, or assumed, in its region.
    """

    AMBIGUOUS = "ambiguous"
    """
    Several objects match the detection and nothing tells them apart.
    """

    SAFETY_LIMIT = "safety_limit"
    """
    The step's motion would break a safety limit of the robot profile: an arm's tool
    would leave its workspace box, or come closer to its edge than a validated plan
    may.
    """

    SKILL_NOT_OFFERED = "skill_not_offered"
    """
    The step names a skill the robot profile does not offer.
    """

    UNSUCCESSFUL = "unsuccessful"
    """
    The step failed for another reason, which its detail names.
    """


class StepValidationKey(StrEnum):
    """
    The keys of one step's validation.
    """

    STEP = "step"
    """
    The step's identity.
    """

    VERDICT = "verdict"
    """
    How the step fared.
    """

    REASON = "reason"
    """
    Why it failed.
    """

    ARM = "arm"
    """
    The arm the step was given.
    """

    DETAIL = "detail"
    """
    What failed it, in the planner's words.
    """

    IMAGES = "images"
    """
    What a detection saw.
    """


@dataclass(kw_only=True)
class StepValidation(JsonDocument):
    """
    How one step of the performing robot fared when the plan was validated.
    """

    step: str = document_field(StepValidationKey.STEP)
    """
    The identity of the step.
    """

    verdict: StepVerdict = document_field(StepValidationKey.VERDICT)
    """
    How it fared.
    """

    reason: Optional[StepFailureReason] = document_field(
        StepValidationKey.REASON, default=None
    )
    """
    Why it failed, or None for a step that did not fail.
    """

    arm: Optional[str] = document_field(StepValidationKey.ARM, default=None)
    """
    The arm a step that leaves its arm to be chosen automatically is given, as the
    member identifier of the arm enumeration; None for any other step.
    """

    detail: str = document_field(StepValidationKey.DETAIL, default="")
    """
    The planner's own account of the failure, for developers.
    """

    images: List[InlineImage] = document_field(
        StepValidationKey.IMAGES, default_factory=list
    )
    """
    What a detection step saw; empty for any other step.
    """


# %% the grounding a validation passes on


class GroundedStepKey(StrEnum):
    """
    The keys of a step as a validation grounded it.
    """

    RESOLVED = "resolved"
    """
    The step naming the arm and the poses its grounding chose.
    """

    EXPECTED_POSITIONS = "expectedPositions"
    """
    Where the objects the step expects in place lay, by their identity.
    """


@dataclass(kw_only=True)
class GroundedStepDocument(JsonDocument):
    """
    A step of the performing robot as a passed validation grounded it.
    """

    resolved: PlanStep = document_field(GroundedStepKey.RESOLVED)
    """
    The step naming the arm it was given in place of an open one, and the poses its
    destinations resolved to.
    """

    expected_positions: Dict[str, List[float]] = document_field(
        GroundedStepKey.EXPECTED_POSITIONS, default_factory=dict
    )
    """
    Where the objects the step expects in place lay when it was grounded, by their
    identity, in the world's coordinates.
    """


class ValidatedGroundingKey(StrEnum):
    """
    The keys of the grounding a validation passes on.
    """

    DEMO = "demo"
    """
    The fingerprint of the plan and its environment that were grounded.
    """

    STEPS = "steps"
    """
    The performing robot's steps as they were grounded.
    """


@dataclass(kw_only=True)
class ValidatedGrounding(JsonDocument):
    """
    How a passed validation grounded the performing robot's steps in a copy of the twin,
    which a simulated run of the same plan in the same twin performs instead of
    grounding the plan again; a run on the real robot always grounds it afresh, since
    the real world may have moved since.
    """

    demo: str = document_field(ValidatedGroundingKey.DEMO)
    """
    The :meth:`fingerprint` of the plan and its environment that were grounded.
    """

    steps: List[GroundedStepDocument] = document_field(
        ValidatedGroundingKey.STEPS, default_factory=list
    )
    """
    The performing robot's steps as they were grounded, in their order.
    """

    @staticmethod
    def fingerprint(demo: DemoDocument) -> str:
        """
        :param demo: A plan and its environment.
        :return: A digest of its JSON, the same for the same plan in the same twin and
            environment, and different once anything of them changed.
        """
        text = json.dumps(demo.to_json(), sort_keys=True)
        return hashlib.sha256(text.encode("utf-8")).hexdigest()

    def describes(self, demo: DemoDocument) -> bool:
        """
        :param demo: The plan and environment of a run.
        :return: Whether this grounding was made of exactly that plan and environment.
        """
        return self.demo == self.fingerprint(demo)


# %% report


class ValidationReportKey(StrEnum):
    """
    The keys of a validation's report.
    """

    STEPS = "steps"
    """
    How each step fared.
    """

    SECONDS = "seconds"
    """
    How long the validation took.
    """

    GROUNDING = "grounding"
    """
    The grounding a simulated run of the validated plan may perform.
    """


@dataclass(kw_only=True)
class ValidationReport(JsonDocument):
    """
    How each step of the performing robot fared when the plan was validated, in the
    order of the steps.
    """

    steps: List[StepValidation] = document_field(
        ValidationReportKey.STEPS, default_factory=list
    )
    """
    How each step fared.
    """

    seconds: float = document_field(ValidationReportKey.SECONDS, default=0.0)
    """
    How long the validation took, in seconds.
    """

    grounding: Optional[ValidatedGrounding] = document_field(
        ValidationReportKey.GROUNDING, default=None
    )
    """
    The grounding of a passed validation that a simulated run of the same plan may
    perform instead of grounding it again; None when the validation failed, perceived
    objects or started from the real robot's posture.

    The plan builder keeps it and never sends it to the page.
    """

    @property
    def passed(self) -> bool:
        """
        Whether every step succeeded, on perceived or on assumed objects.
        """
        return all(
            step.verdict in (StepVerdict.VALID, StepVerdict.ASSUMED)
            for step in self.steps
        )


# %% requests


class ValidationRequestKey(StrEnum):
    """
    The keys of a request to validate a plan.
    """

    PLAN = "plan"
    """
    The plan to validate.
    """

    SHARED = "shared"
    """
    Whether the pages showing the shared plan follow the validation.
    """


@dataclass(kw_only=True)
class ValidationRequest(JsonDocument):
    """
    Asks the plan builder to validate a plan.
    """

    plan: PlanDocument = document_field(ValidationRequestKey.PLAN)
    """
    The plan, whose selected robot's steps are validated.
    """

    shared: bool = document_field(ValidationRequestKey.SHARED, default=False)
    """
    Whether every page showing the shared plan follows the validation as if it had
    asked, as for an agent's validation of the plan it shared; a page's own validation
    is followed by that page alone.
    """


class ValidationCancellationKey(StrEnum):
    """
    The keys of the answer to cancelling the validations running now.
    """

    CANCELLED = "cancelled"
    """
    Whether a validation ran and was cancelled.
    """


@dataclass(kw_only=True)
class ValidationCancellation(JsonDocument):
    """
    What cancelling the validations running now ended; the plan builder records no
    report of a cancelled validation.
    """

    cancelled: bool = document_field(ValidationCancellationKey.CANCELLED)
    """
    Whether a validation ran and was cancelled.
    """


class ValidationOrderKey(StrEnum):
    """
    The keys of what the bridge validates.
    """

    DEMO = "demo"
    """
    The plan and its environment.
    """

    SIMULATED_OBJECTS = "simulatedObjects"
    """
    The objects of the simulated scene the camera is rendered from.
    """

    READS_ROBOT_POSTURE = "readsRobotPosture"
    """
    Whether the robot starts from the joint positions the real robot reports.
    """

    MOTION_FILE = "motionFile"
    """
    Where the validator writes each step's motion as soon as the step is grounded.
    """


@dataclass(kw_only=True)
class ValidationOrder(JsonDocument):
    """
    What the bridge validates: a checked plan in its environment, and the scene the
    robot's camera sees.
    """

    demo: DemoDocument = document_field(ValidationOrderKey.DEMO)
    """
    The plan and its environment.
    """

    simulated_objects: Optional[List[PlannedObject]] = document_field(
        ValidationOrderKey.SIMULATED_OBJECTS, default=None
    )
    """
    The objects standing in a simulated scene that the robot's camera is rendered from,
    or None to ask the robot's own perception.
    """

    reads_robot_posture: bool = document_field(
        ValidationOrderKey.READS_ROBOT_POSTURE, default=False
    )
    """
    Whether the robot starts from the joint positions the real robot reports, rather
    than from the posture the plan gives it.
    """

    motion_file: Optional[str] = document_field(
        ValidationOrderKey.MOTION_FILE, default=None
    )
    """
    The file the validator appends each grounded step's :class:`StepMotion` to, as one
    line of JSON, as soon as the step is grounded, so a page can show the validation
    while it runs; None records no motion.

    What it records changes no verdict.
    """


# %% the motion a validation shows while it runs


class MotionFrameKey(StrEnum):
    """
    The keys of one moment of a step's motion.
    """

    POSE = "pose"
    """
    Where the robot's description starts.
    """

    POSITIONS = "positions"
    """
    The robot's joint positions.
    """

    OBJECTS = "objects"
    """
    Where the objects the step moves lie.
    """


@dataclass(kw_only=True)
class MotionFrame(JsonDocument):
    """
    One moment of a step's motion as a validation tried it in its copy of the twin.
    """

    pose: List[float] = document_field(MotionFrameKey.POSE)
    """
    Where the frame the robot's description starts at stands, as x, y, z and the
    quaternion x, y, z, w, in the world's coordinates.
    """

    positions: List[float] = document_field(
        MotionFrameKey.POSITIONS, default_factory=list
    )
    """
    The position of each of the robot's joints, in the order of
    :attr:`StepMotion.joints`.
    """

    objects: Optional[Dict[str, List[float]]] = document_field(
        MotionFrameKey.OBJECTS, default=None
    )
    """
    The pose of each object of the plan the step moves, such as one it carries, by its
    identity; None when it moves none.
    """


class StepMotionKey(StrEnum):
    """
    The keys of a step's motion.
    """

    STEP = "step"
    """
    The step's identity.
    """

    NUMBER = "number"
    """
    The step's number among the robot's steps.
    """

    ROBOT = "robot"
    """
    The robot moving.
    """

    FAILED = "failed"
    """
    Whether the step failed.
    """

    JOINTS = "joints"
    """
    The names of the robot's joints.
    """

    FRAMES = "frames"
    """
    The moments of the motion.
    """


@dataclass(kw_only=True)
class StepMotion(JsonDocument):
    """
    How the robot moved in one step as a validation tried it in its copy of the twin,
    sampled at a few moments, so a page can play the validation back; a failed step ends
    where the robot stood when it failed.
    """

    step: str = document_field(StepMotionKey.STEP)
    """
    The step's identity.
    """

    number: int = document_field(StepMotionKey.NUMBER)
    """
    The step's number among the performing robot's steps, counted from one.
    """

    robot: str = document_field(StepMotionKey.ROBOT)
    """
    The identity of the plan's robot performing the step.
    """

    failed: bool = document_field(StepMotionKey.FAILED, default=False)
    """
    Whether the step failed; its last frame is then where the robot stood when it did.
    """

    joints: List[str] = document_field(StepMotionKey.JOINTS, default_factory=list)
    """
    The robot's movable joints by their prefixed names, as a live robot names them.
    """

    frames: List[MotionFrame] = document_field(
        StepMotionKey.FRAMES, default_factory=list
    )
    """
    The motion's moments in their order, the first and the last included; one frame for
    a step that did not move.
    """


class ValidationPreviewKey(StrEnum):
    """
    The keys of the motion of the validation started last.
    """

    VALIDATION = "validation"
    """
    Which validation it is.
    """

    RUNNING = "running"
    """
    Whether the validation still runs.
    """

    STEPS = "steps"
    """
    The motion of each step grounded so far.
    """


@dataclass(kw_only=True)
class ValidationPreview(JsonDocument):
    """
    The motion of each step the validation started last grounded so far, in the order
    the steps were grounded, which a page plays back while it waits for the report.
    """

    validation: int = document_field(ValidationPreviewKey.VALIDATION, default=0)
    """
    Counts the validations started, so a page tells a new one from the one before; 0
    before any.
    """

    running: bool = document_field(ValidationPreviewKey.RUNNING, default=False)
    """
    Whether the validation still runs, so more steps may come.
    """

    steps: List[StepMotion] = document_field(
        ValidationPreviewKey.STEPS, default_factory=list
    )
    """
    The motion of each step grounded so far.
    """


# %% the plan shared with the open pages


class SharedPlanAuthor(StrEnum):
    """
    Who shared a plan last.
    """

    AGENT = "agent"
    """
    An agent, through the plan builder's MCP server.
    """

    PERSON = "person"
    """
    A person, editing the shared plan in a plan builder page.
    """


class SharedValidationKey(StrEnum):
    """
    The keys of the latest validation of a shared plan.
    """

    RUNNING = "running"
    """
    Whether it still runs.
    """

    SINCE = "since"
    """
    The number of the validation started before it.
    """

    REPORT = "report"
    """
    Its report, once it ended with one.
    """

    REFUSAL = "refusal"
    """
    Why it ended without a report.
    """


@dataclass(kw_only=True)
class SharedValidation(JsonDocument):
    """
    The latest validation of the shared plan, whoever asked for it, so every page
    showing the plan follows it as if it had asked.
    """

    running: bool = document_field(SharedValidationKey.RUNNING, default=True)
    """
    Whether it still runs.
    """

    since: int = document_field(SharedValidationKey.SINCE, default=0)
    """
    :attr:`ValidationPreview.validation` before it started: the preview of a later
    validation is this one's.
    """

    report: Optional[ValidationReport] = document_field(
        SharedValidationKey.REPORT, default=None
    )
    """
    Its report, without the grounding; None while it runs or when it was refused.
    """

    refusal: Optional[str] = document_field(SharedValidationKey.REFUSAL, default=None)
    """
    Why it ended without a report; None while it runs or once it has one.
    """


class SharedPlanKey(StrEnum):
    """
    The keys of the plan shared with the open pages.
    """

    VERSION = "version"
    """
    Counts the plans shared.
    """

    PLAN = "plan"
    """
    The plan.
    """

    IDENTIFIER = "id"
    """
    The identity it is saved under.
    """

    AUTHOR = "author"
    """
    Who shared it.
    """

    VALIDATION = "validation"
    """
    Its latest validation.
    """


@dataclass(kw_only=True)
class SharedPlan(JsonDocument):
    """
    The plan an agent works on, shown by every open plan builder page: an agent shares
    each change of its working plan, and a page that took it shares the person's edits
    back, so the agent's next tool works on them.
    """

    version: int = document_field(SharedPlanKey.VERSION, default=0)
    """
    Counts the plans shared since the plan builder started, so a reader tells a new one
    from the one it knows; 0 before any.

    The plan builder sets it; a posted one is ignored.
    """

    plan: Optional[PlanDocument] = document_field(SharedPlanKey.PLAN, default=None)
    """
    The plan; None before any was shared.
    """

    identifier: Optional[str] = document_field(SharedPlanKey.IDENTIFIER, default=None)
    """
    The identity the plan is saved under; None for a plan not saved yet.
    """

    author: SharedPlanAuthor = document_field(
        SharedPlanKey.AUTHOR, default=SharedPlanAuthor.AGENT
    )
    """
    Who shared the plan.
    """

    validation: Optional[SharedValidation] = document_field(
        SharedPlanKey.VALIDATION, default=None
    )
    """
    The latest validation of this very plan; None before one.

    The plan builder sets it; a posted one is ignored.
    """
