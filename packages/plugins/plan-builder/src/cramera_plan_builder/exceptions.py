"""
Requests, plans and configurations the plan builder refuses.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from http import HTTPStatus
from pathlib import Path

from typing_extensions import Any, List

from cramera.exceptions import ViewerError
from cramera_protocol.bundle.index import MAXIMUM_SCENE_NAME_LENGTH

# %% base


@dataclass
class PlanBuilderError(ViewerError):
    """
    A request or configuration the plan builder cannot serve.
    """


# %% request bodies


@dataclass
class ContentTooLarge(PlanBuilderError):
    """
    A request body larger than the builder accepts.
    """

    size: int
    """
    The body's size in bytes.
    """

    limit: int
    """
    The largest accepted size in bytes.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.REQUEST_ENTITY_TOO_LARGE

    def message(self) -> str:
        return f"The request is too large: {self.size} bytes (limit {self.limit})."


@dataclass
class MalformedRequestBody(PlanBuilderError):
    """
    A request body that is no UTF-8 JSON text.
    """

    reason: str
    """
    Why the decoder refused it.
    """

    def message(self) -> str:
        return f"The request is not valid JSON: {self.reason}"


@dataclass
class NotAPicture(PlanBuilderError):
    """
    A model's picture that is no PNG image.
    """

    model: str
    """
    The object model the picture was sent for.
    """

    def message(self) -> str:
        return f"The picture of {self.model} is no PNG image."


@dataclass
class ThumbnailNotFound(PlanBuilderError):
    """
    An object model that has no picture yet.
    """

    model: str
    """
    The object model's identifier.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.NOT_FOUND

    def message(self) -> str:
        return f"{self.model} has no picture yet."


# %% plans


@dataclass
class InvalidPlanText(PlanBuilderError):
    """
    A name, label, task or constraint that is blank, too long or holds control
    characters.
    """

    location: str
    """
    Where the text sits in the plan.
    """

    text: str
    """
    The text.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return (
            f"{self.location} must be a short text without control characters, "
            f"not {self.text!r}."
        )


@dataclass
class InvalidPlanName(PlanBuilderError):
    """
    A plan name that is not a valid plan name, see
    :class:`~cramera_protocol.plan_builder.PlanName`.
    """

    name: str
    """
    The name.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return (
            f"{self.name!r} cannot be a plan's name: use 1 to {MAXIMUM_SCENE_NAME_LENGTH} "
            f"letters, digits, spaces, '_' or '-', with no space at the start or end."
        )


@dataclass
class InvalidIdentifier(PlanBuilderError):
    """
    A plan, robot, object or step identity of other characters than a plan allows.
    """

    location: str
    """
    Where the identity sits in the plan.
    """

    identifier: str
    """
    The identity.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return (
            f"{self.location} {self.identifier!r} must start with a letter and hold "
            f"only letters, digits and '_'."
        )


@dataclass
class DuplicateIdentifier(PlanBuilderError):
    """
    Two robots, objects or steps of a plan with one identity.
    """

    location: str
    """
    Where the identities sit in the plan.
    """

    identifier: str
    """
    The identity they share.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return f"Two entries of {self.location} are named {self.identifier!r}."


@dataclass
class TooManyEntries(PlanBuilderError):
    """
    More robots, objects, steps or constraints than a plan holds.
    """

    location: str
    """
    Where the entries sit in the plan.
    """

    count: int
    """
    How many entries there are.
    """

    limit: int
    """
    How many entries fit.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return f"{self.location} has {self.count} entries (limit {self.limit})."


@dataclass
class ValueOutOfRange(PlanBuilderError):
    """
    A coordinate or joint value that is not finite or beyond the limit.
    """

    location: str
    """
    Where the number sits in the plan.
    """

    value: float
    """
    The number.
    """

    limit: float
    """
    The largest allowed magnitude.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return (
            f"{self.location} is {self.value}; it must be between -{self.limit} and "
            f"{self.limit}."
        )


@dataclass
class UnknownReference(PlanBuilderError):
    """
    A plan entry naming a robot or object the plan does not hold.
    """

    location: str
    """
    Where the reference sits in the plan.
    """

    reference: str
    """
    The name that was referred to.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return f"{self.location} names {self.reference!r}, which is not in the plan."


class MissingValue(StrEnum):
    """
    What a step's field lacks, as a person reads it.
    """

    VALUE = "a value"
    """
    A required field without any value.
    """

    POSE = "a pose"
    """
    A destination or region at a pose or marker that names no pose.
    """

    ZONE = "a zone"
    """
    A destination or region in a zone that names no zone.
    """

    OBJECT = "an object"
    """
    A destination on top of an object that names no object.
    """

    SURFACE = "a surface"
    """
    A destination on a surface that names no surface type.
    """


@dataclass
class MissingStepParameter(PlanBuilderError):
    """
    A step without a value its action needs.
    """

    location: str
    """
    Where the value is missing in the plan.
    """

    parameter: str
    """
    The name of the missing field or key.
    """

    step_number: int
    """
    The step's position in its robot's plan, counted from one, as the page numbers it.
    """

    step_title: str
    """
    The step's title as the page shows it: its skill's label, else its action's.
    """

    field_label: str
    """
    The label of the field the value is missing in, as the page shows it.
    """

    needed: MissingValue
    """
    What the field lacks.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return (
            f"Step {self.step_number} ({self.step_title}) needs {self.needed} for "
            f"“{self.field_label}”."
        )


@dataclass
class UnknownStepAction(PlanBuilderError):
    """
    A step naming an action the installed CRAM workspace does not offer.
    """

    location: str
    """
    Where the step's action sits in the plan.
    """

    action: str
    """
    The action's class name.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return f"{self.location}: no action {self.action!r} is installed."


@dataclass
class UnavailableStepAction(PlanBuilderError):
    """
    A step naming an action the builder cannot fill in, since a required field has no
    form control.
    """

    location: str
    """
    Where the step's action sits in the plan.
    """

    action: str
    """
    The action's class name.
    """

    reason: str
    """
    Why the action is unavailable.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return f"{self.location}: {self.action!r} is unavailable: {self.reason}."


@dataclass
class UnknownStepField(PlanBuilderError):
    """
    A step giving a value of a field its action does not have.
    """

    location: str
    """
    Where the value sits in the plan.
    """

    name: str
    """
    The field's name.
    """

    action: str
    """
    The action's class name.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return f"{self.location}: {self.action} has no field {self.name!r}."


@dataclass
class InvalidStepValue(PlanBuilderError):
    """
    A step's value that does not fit the kind of its field.
    """

    location: str
    """
    Where the value sits in the plan.
    """

    value: Any
    """
    The value.
    """

    expected: str
    """
    What the value must be.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return f"{self.location} is {self.value!r}; it must be {self.expected}."


@dataclass
class PlanWithoutRobot(PlanBuilderError):
    """
    A plan whose demo is asked for while it holds no robot to perform it.
    """

    name: str
    """
    The plan's name.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return f"The plan {self.name!r} has no robot."


@dataclass
class UnsupportedByCatalog(PlanBuilderError):
    """
    A plan entry the catalog does not offer: an unknown robot, object model,
    environment, surface type or zone, or an enumeration member the robot does not have.
    """

    location: str
    """
    Where the entry sits in the plan.
    """

    value: str
    """
    The value the catalog does not offer.
    """

    offered: List[str]
    """
    What the catalog offers there.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return (
            f"{self.location} is {self.value!r}; choose one of: "
            f"{', '.join(self.offered)}."
        )


@dataclass
class PlanTooLarge(PlanBuilderError):
    """
    A plan whose JSON is larger than the builder keeps.
    """

    size: int
    """
    The plan's size in bytes.
    """

    limit: int
    """
    The largest size in bytes.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.REQUEST_ENTITY_TOO_LARGE

    def message(self) -> str:
        return f"The plan is too large: {self.size} bytes (limit {self.limit})."


@dataclass
class UnknownPlan(PlanBuilderError):
    """
    A plan identity no saved plan has.
    """

    identifier: str
    """
    The identity.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.NOT_FOUND

    def message(self) -> str:
        return f"No saved plan is named {self.identifier!r}."


@dataclass
class UnreadablePlan(PlanBuilderError):
    """
    A saved plan whose file is damaged.
    """

    identifier: str
    """
    The plan's identity.
    """

    reason: str
    """
    Why it cannot be read.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.INTERNAL_SERVER_ERROR

    def message(self) -> str:
        return f"The saved plan {self.identifier!r} cannot be read: {self.reason}"


@dataclass
class RunModeNotOffered(PlanBuilderError):
    """
    A run mode the robot profile offers no executor for.
    """

    mode: str
    """
    The run mode's value.
    """

    robot: str
    """
    The label of the profile's robot.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return f"{self.robot} offers no {self.mode!r} run."


@dataclass
class UnsafeStoragePath(PlanBuilderError):
    """
    A storage directory or file that is a symbolic link, which could lead writes
    elsewhere.
    """

    path: Path
    """
    The path.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.INTERNAL_SERVER_ERROR

    def message(self) -> str:
        return f"{str(self.path)!r} is a symbolic link, which is not allowed."


# %% constraints


@dataclass
class ConstraintSubjectMissing(PlanBuilderError):
    """
    A constraint whose monitor needs an object while neither the sentence nor its step
    names one.
    """

    text: str
    """
    The constraint as it was written.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return (
            f"{self.text!r} names no object: name one, or attach it to a step that "
            f"acts on one."
        )


@dataclass
class ConstraintReferenceMissing(PlanBuilderError):
    """
    A constraint whose monitor measures against a second object the sentence does not
    name.
    """

    text: str
    """
    The constraint as it was written.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.UNPROCESSABLE_ENTITY

    def message(self) -> str:
        return (
            f"{self.text!r} needs a second object to keep the distance from: name "
            f"two objects."
        )


# %% environments


@dataclass
class NotAUrdfFile(PlanBuilderError):
    """
    A path given to load as an environment that names no URDF or xacro file.
    """

    path: str
    """
    The path as it was given.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.NOT_FOUND

    def message(self) -> str:
        return f"No URDF or xacro file at {self.path!r}."


@dataclass
class NotAFolder(PlanBuilderError):
    """
    A path the URDF picker is asked to list that names no folder.
    """

    path: str
    """
    The path as it was given.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.NOT_FOUND

    def message(self) -> str:
        return f"No folder at {self.path!r}."


@dataclass
class FolderNotReadable(PlanBuilderError):
    """
    A folder the viewer may not list.
    """

    path: str
    """
    The folder.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.FORBIDDEN

    def message(self) -> str:
        return f"No permission to open the folder {self.path!r}."


# %% CRAM


@dataclass
class CramUnavailable(PlanBuilderError):
    """
    A request that needs the CRAM workspace, which this interpreter cannot import.
    """

    missing: List[str]
    """
    The modules that cannot be found.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.SERVICE_UNAVAILABLE

    def message(self) -> str:
        return (
            f"CRAM is not installed here; missing modules: {', '.join(self.missing)}."
        )


# %% runs


@dataclass
class DemoNotStarted(PlanBuilderError):
    """
    A demo whose process could not be started.
    """

    path: Path
    """
    The demo file.
    """

    reason: str
    """
    Why the operating system refused.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.INTERNAL_SERVER_ERROR

    def message(self) -> str:
        return f"Could not start {str(self.path)!r}: {self.reason}"


# %% bridge processes


@dataclass
class BridgeProcessFailed(PlanBuilderError):
    """
    A request whose bridge process ended without an answer.
    """

    reason: str
    """
    Why it failed in one short line: the message of the exception the process ended
    with, or its last printed line.
    """

    output: str
    """
    The newest output of the process, warnings and traceback included.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.BAD_GATEWAY

    def diagnostic_output(self) -> str:
        return self.output


@dataclass
class OrderCancelled(PlanBuilderError):
    """
    A request whose bridge process was ended before it answered, as it was cancelled.
    """

    module: str
    """
    The command module whose process was ended.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.CONFLICT

    def message(self) -> str:
        return f"The request to {self.module} was cancelled."


# %% scans


@dataclass
class ScanFailed(BridgeProcessFailed):
    """
    A scan of the scene whose process ended without a scan.
    """

    def message(self) -> str:
        return f"Scan failed: {self.reason}"


# %% validation


@dataclass
class ValidationFailed(BridgeProcessFailed):
    """
    A validation of a plan whose process ended without a report.
    """

    def message(self) -> str:
        return f"Validation failed: {self.reason}"


@dataclass
class ValidationCancelled(OrderCancelled):
    """
    A validation of a plan whose process was ended before it reported, as it was
    cancelled.
    """

    def message(self) -> str:
        return "Validation cancelled."


@dataclass
class PlanNotValidated(PlanBuilderError):
    """
    A run that needs the plan's passed validation, of a plan whose latest version did
    not pass one.
    """

    mode: str
    """
    The run mode's value.
    """

    real: bool = False
    """
    Whether the run moves the real robot.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.CONFLICT

    def message(self) -> str:
        if self.real:
            return "Validate the plan before running it on the real robot."
        return f"Validate the plan as it is now before a {self.mode!r} run."


@dataclass
class SafetyStopNotAcknowledged(PlanBuilderError):
    """
    A run or a validation asked for while nobody acknowledged the safety stop that
    cancelled the demo started last.
    """

    constraint: str
    """
    The broken safety limit.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.CONFLICT

    def message(self) -> str:
        return (
            f"Safety stop: {self.constraint}. Acknowledge it before running or "
            f"validating again."
        )


class RefusedRequest(StrEnum):
    """
    A request the plan builder refuses while a demo performs a plan, by the verb the
    refusal tells the person to try again with.
    """

    VALIDATION = "validate"
    """
    A validation, whose report would let the plan run again while it runs.
    """

    SCAN = "scan"
    """
    A scan of the scene, which would look at a scene the running plan changes.
    """


@dataclass
class PlanRunning(PlanBuilderError):
    """
    A validation or a scan asked for while a demo performs a plan, or one during which
    such a demo started.
    """

    mode: str
    """
    The running demo's run mode value.
    """

    request: RefusedRequest = RefusedRequest.VALIDATION
    """
    What was refused.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.CONFLICT

    def message(self) -> str:
        return (
            f"A {self.mode!r} run is in progress; {self.request.value} once it ends or "
            f"is stopped."
        )


@dataclass
class RunRecordSaving(PlanBuilderError):
    """
    A run or a validation asked for while the demo started last still saves the record
    of its run, which a new demo would cut short.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.CONFLICT

    def message(self) -> str:
        return "The last run is still being saved; try again in a moment."


# %% reach


@dataclass
class ReachNotMeasured(BridgeProcessFailed):
    """
    A measure of what a robot reaches whose process ended without one.
    """

    def message(self) -> str:
        return f"Could not measure the robot's reach: {self.reason}"


@dataclass
class ArrangementNotChecked(BridgeProcessFailed):
    """
    A move of an environment's body whose check ended without an answer.
    """

    def message(self) -> str:
        return f"Could not check where the furniture would stand: {self.reason}"


# %% environment layouts


@dataclass
class BodyNotMovable(PlanBuilderError):
    """
    A move of an environment's body the robot profile does not let a person move, such
    as a wall or the floor.
    """

    body: str
    """
    The body's kind in words, such as ``wall``.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.FORBIDDEN

    def message(self) -> str:
        return f"The {self.body} is part of the room and stays where it is."


@dataclass
class LayoutChangeWhileRunning(PlanBuilderError):
    """
    A change of an environment's layout while a plan runs in it.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.CONFLICT

    def message(self) -> str:
        return "A plan is running. Stop it before moving furniture."


@dataclass
class NoTwin(PlanBuilderError):
    """
    A request for the deployment's scene where no robot profile is configured, so the
    deployment has no twin of its own.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.NOT_FOUND

    def message(self) -> str:
        return "This deployment names no robot profile, so it has no scene of its own."


# %% goal editors


@dataclass
class InvalidGoalEditorIdentity(PlanBuilderError):
    """
    A goal editor whose identity is no route segment.
    """

    identity: str
    """
    The identity its entry point declares.
    """

    def message(self) -> str:
        return (
            f"The goal editor {self.identity!r} needs an identity of lowercase letters, "
            "digits and single hyphens."
        )


@dataclass
class UnknownGoalEditor(PlanBuilderError):
    """
    A request for a goal editor that is not installed or does not suit the robot
    profile.
    """

    identity: str
    """
    The requested editor's identity.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.NOT_FOUND

    def message(self) -> str:
        return f"There is no goal editor {self.identity!r} for this robot."


@dataclass
class UnknownGoalEditorRoute(PlanBuilderError):
    """
    A request below a goal editor's prefix that names none of its routes.
    """

    path: str
    """
    The requested path below the goal editors' prefix.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.NOT_FOUND

    def message(self) -> str:
        return f"No goal editor answers {self.path!r}."
