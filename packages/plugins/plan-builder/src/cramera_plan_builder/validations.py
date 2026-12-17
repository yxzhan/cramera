"""
Validating a plan before it runs on the robot: each validation runs cramera-bridge's
validator as a child process of its own, which expects the order validated last and
builds its robots meanwhile, and the plan builder remembers the plan whose validation
passed last, which alone may then run on the robot, and the grounding it passed on,
which a simulated run of that plan performs instead of grounding it again.
"""

from __future__ import annotations

import json
import threading
import time
from dataclasses import dataclass, field, replace
from pathlib import Path

from typing_extensions import Callable, List, Optional

from cramera.updates import JsonText, UpdateSignal
from cramera_plan_builder.bridge_processes import (
    BridgeModule,
    BridgeProcess,
    ProcessFile,
    StartedProcess,
)
from cramera_plan_builder.exceptions import (
    PlanBuilderError,
    ValidationCancelled,
    ValidationFailed,
)
from cramera_protocol.document import JsonDocument
from cramera_protocol.plan_builder import PlanDocument
from cramera_protocol.validation import (
    StepMotion,
    ValidatedGrounding,
    ValidationOrder,
    ValidationPreview,
    ValidationReport,
)

LINE_END = b"\n"
"""
What ends each step's motion in a validator's motion file.
"""

# %% preview


@dataclass(eq=False)
class ValidationPreviews:
    """
    The motion of each step the validation started last grounded so far, read from its
    validator's motion file while it runs, so a page can play the validation back while
    it waits for the report; read and written by request threads and the reader of its
    topic.
    """

    validation: int = 0
    """
    Counts the validations started.
    """

    motion_file: Optional[Path] = None
    """
    The motion file of the validation running now, None while none runs.
    """

    read_bytes: int = 0
    """
    How much of :attr:`motion_file` was read: up to the end of its last whole line.
    """

    steps: List[StepMotion] = field(default_factory=list)
    """
    The motion of each step read so far.
    """

    text: Optional[JsonText] = None
    """
    The preview's JSON as its topic sends it, None once it changed since.
    """

    lock: threading.Lock = field(default_factory=threading.Lock)
    """
    Guards the fields above.
    """

    signal: UpdateSignal = field(default_factory=UpdateSignal)
    """
    Has the preview's topic read at once when a validation starts or ends.
    """

    def start(self, motion_file: Path) -> None:
        """
        :param motion_file: The motion file of a validation starting now, which its
            validator may not have written yet.
        """
        with self.lock:
            self.validation += 1
            self.motion_file = motion_file
            self.read_bytes = 0
            self.steps = []
            self.text = None
        self.signal.notify()

    def finish(self) -> None:
        """
        Read the steps the validation running now wrote last, and keep them once its
        file is gone.
        """
        with self.lock:
            self.read_new_lines()
            self.motion_file = None
            self.text = None
        self.signal.notify()

    def read(self) -> ValidationPreview:
        """
        :return: The validation started last as far as it is grounded.
        """
        with self.lock:
            self.read_new_lines()
            return self.preview()

    def topic_value(self) -> JsonText:
        """
        :return: The preview's JSON, the same text while it did not change.
        """
        with self.lock:
            self.read_new_lines()
            if self.text is None:
                self.text = JsonText(json.dumps(self.preview().to_json()).encode())
            return self.text

    def preview(self) -> ValidationPreview:
        """
        :return: The preview as read so far; the caller holds :attr:`lock`.
        """
        return ValidationPreview(
            validation=self.validation,
            running=self.motion_file is not None,
            steps=list(self.steps),
        )

    def read_new_lines(self) -> None:
        """
        Read the whole lines the running validation's motion file gained since it was
        read last; the caller holds :attr:`lock`.
        """
        if self.motion_file is None or not self.motion_file.is_file():
            return
        with self.motion_file.open("rb") as file:
            file.seek(self.read_bytes)
            written = file.read()
        whole = written[: written.rfind(LINE_END) + 1]
        if not whole:
            return
        self.read_bytes += len(whole)
        self.steps.extend(
            StepMotion.from_json(json.loads(line))
            for line in whole.splitlines()
            if line.strip()
        )
        self.text = None


# %% validator


@dataclass(frozen=True)
class PlanValidations(BridgeProcess):
    """
    Validates plans, one process per validation.
    """

    @property
    def module(self) -> BridgeModule:
        return BridgeModule.VALIDATOR

    previews: ValidationPreviews = field(
        default_factory=ValidationPreviews, compare=False
    )
    """
    The motion of the validation started last, as far as it is grounded.
    """

    def describe_failure(self, reason: str, output: str) -> PlanBuilderError:
        return ValidationFailed(reason, output)

    def addressed(
        self, order: ValidationOrder, process: StartedProcess
    ) -> ValidationOrder:
        """
        :return: The order naming the motion file in the process's directory, which the
            preview reads from now on.
        """
        motion_file = process.file(ProcessFile.MOTION)
        self.previews.start(motion_file)
        return replace(order, motion_file=str(motion_file))

    def ended(self, process: StartedProcess) -> None:
        """
        Keep the motion the validator wrote last before its directory is removed.
        """
        self.previews.finish()

    def describe_cancellation(self) -> PlanBuilderError:
        return ValidationCancelled(self.module)

    def expected_order(self, answered: JsonDocument) -> Optional[JsonDocument]:
        """
        :return: The order validated last: a plan is validated again after each edit,
            mostly with the same robots.
        """
        return answered

    def validate(self, order: ValidationOrder) -> ValidationReport:
        """
        :param order: The checked plan and the scene the robot's camera sees.
        :return: How each step of the performing robot fared, and how long the
            validation took, its process's start included.
        :raises CramUnavailable: Without the CRAM workspace.
        :raises ValidationFailed: When the validator ends without a report.
        :raises ValidationCancelled: When the validation is cancelled before it ends.
        """
        started = time.monotonic()
        report = ValidationReport.from_json(self.answer(order))
        return replace(report, seconds=time.monotonic() - started)


# %% gate


@dataclass
class ValidationGate:
    """
    The plan whose validation passed last, which a run needing a validated plan must be;
    read and written by request threads.
    """

    validated: Optional[str] = None
    """
    The JSON text of the plan whose validation passed last, None when the latest
    validation failed or none ran.
    """

    grounding: Optional[ValidatedGrounding] = None
    """
    The grounding the validation that passed last passed on, which a simulated run of
    its plan performs; None when it passed none on or a run on the robot closed the gate
    since.
    """

    kept: Optional[str] = None
    """
    The JSON text of the plan whose passed validation the run that closed the gate last
    took away, which it gives back once it was refused before anything moved.
    """

    kept_if: Callable[[], bool] = lambda: False
    """
    Whether the run that closed the gate last was refused before anything moved.
    """

    lock: threading.Lock = field(default_factory=threading.Lock)
    """
    Guards :attr:`validated`, :attr:`kept` and :attr:`kept_if`.
    """

    def record(self, plan: PlanDocument, report: ValidationReport) -> None:
        """
        :param plan: A plan as it was validated.
        :param report: How its validation went; a failed one closes the gate.
        """
        with self.lock:
            self.validated = self.serialize(plan) if report.passed else None
            self.grounding = report.grounding if report.passed else None
            self.kept = None

    def grounding_for(self, plan: PlanDocument) -> Optional[ValidatedGrounding]:
        """
        :param plan: A plan to run in simulation.
        :return: The grounding the validation that passed last passed on, when that
            validated this plan unchanged and no run on the robot followed it; else
            None, and the run grounds the plan itself.
        """
        with self.lock:
            if self.validated != self.serialize(plan):
                return None
            return self.grounding

    def admits(self, plan: PlanDocument) -> bool:
        """
        :param plan: A plan to run.
        :return: Whether it is the plan whose validation passed last, unchanged.
        """
        with self.lock:
            admitted = self.admitted()
        return admitted is not None and admitted == self.serialize(plan)

    def holds_validation(self) -> bool:
        """
        :return: Whether a plan is admitted now, see :meth:`admitted`.
        """
        with self.lock:
            return self.admitted() is not None

    def admitted(self) -> Optional[str]:
        """
        :return: The JSON text of the plan admitted now: the one whose validation passed
            last, unless a run took it away and was not refused before anything moved;
            the caller holds :attr:`lock`.
        """
        if self.validated is not None:
            return self.validated
        return self.kept if self.kept is not None and self.kept_if() else None

    def close(self, kept_if: Callable[[], bool] = lambda: False) -> None:
        """
        Admit no plan until the next validation passes, as once the robot moved the
        latest validation no longer describes where it stands; a run refused before
        anything moved gives the validation back.

        :param kept_if: Whether the run closing the gate was refused before anything
            moved, asked whenever a plan is to be admitted.
        """
        with self.lock:
            self.kept = self.admitted()
            self.kept_if = kept_if
            self.validated = None
            self.grounding = None

    @staticmethod
    def serialize(plan: PlanDocument) -> str:
        """
        :param plan: A plan.
        :return: Its JSON, the same for the same plan.
        """
        return json.dumps(plan.to_json(), sort_keys=True)
