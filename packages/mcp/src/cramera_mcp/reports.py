"""
The plan builder's answers as an agent reads them: a validation as the protocol's
diagnostics, a run as its progress, failing step and reason.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from typing_extensions import Any, Dict, List, Optional

from cramera_protocol.grounding import DiagnosticSeverity, PlanDiagnostics
from cramera_protocol.plan_builder import (
    PlanDocument,
    RunEventKind,
    RunState,
    RunStatus,
    StepState,
)
from cramera_protocol.validation import ValidationReport
from cramera_mcp.simulation import SimulationMode

# %% validation


@dataclass(kw_only=True)
class ValidationOutcome:
    """
    A validation of the working plan, as the agent reads it.
    """

    passed: bool
    """
    Whether no step failed.
    """

    seconds: float
    """
    How long the validation took.
    """

    diagnostics: PlanDiagnostics
    """
    A finding for every step that did not simply hold, with stable codes.
    """

    @classmethod
    def from_report(
        cls, plan: PlanDocument, report: ValidationReport
    ) -> ValidationOutcome:
        """
        :param plan: The plan as it was validated.
        :param report: The plan builder's report.
        :return: The outcome.
        """
        return cls(
            passed=report.passed,
            seconds=report.seconds,
            diagnostics=PlanDiagnostics.of_report(plan, report),
        )

    @classmethod
    def from_refusal(cls, reason: str) -> ValidationOutcome:
        """
        :param reason: Why the plan builder refused the plan before trying a step.
        :return: The outcome of a plan refused that way.
        """
        return cls(
            passed=False, seconds=0.0, diagnostics=PlanDiagnostics.of_refusal(reason)
        )

    def to_json(self) -> Dict[str, Any]:
        """
        :return: The outcome as the tool answers it: a summary line, then the
            findings with their codes, messages and the planner's details.
        """
        return {"summary": self.summary(), **self.diagnostics.to_json()}

    def summary(self) -> str:
        """
        :return: One sentence: passed, or the first error and its detail.
        """
        if self.passed:
            return f"Validated in {self.seconds:.1f} s."
        first = next(
            (
                d
                for d in self.diagnostics.diagnostics
                if d.severity is DiagnosticSeverity.ERROR
            ),
            None,
        )
        if first is None:
            return "Validation failed."
        detail = " ".join(
            line.strip() for line in first.detail.splitlines() if line.strip()
        )
        return f"Validation failed: {first.message}" + (f" {detail}" if detail else "")


# %% runs


@dataclass(kw_only=True)
class StepProgress:
    """
    Where one step of a run stands, as its events last reported it.
    """

    step: str
    """
    The step's identity.
    """

    state: StepState
    """
    The state it reported last.
    """

    reason: Optional[str] = None
    """
    Why it failed or is retried, as a person reads it.
    """


@dataclass(kw_only=True)
class RunProgress:
    """
    A simulation's state as the agent reads it.
    """

    status: RunStatus
    """
    The plan builder's run state.
    """

    plan: Optional[PlanDocument] = None
    """
    The plan the run performs, to number and name its steps; None when unknown.
    """

    log_lines: int = 20
    """
    How many of the newest output lines a failed run shows.
    """

    steps: List[StepProgress] = field(init=False)
    """
    The steps' states, in the order they first reported.
    """

    def __post_init__(self) -> None:
        latest: Dict[str, StepProgress] = {}
        for event in self.status.events:
            if (
                event.kind is RunEventKind.STEP
                and event.step is not None
                and event.state is not None
            ):
                latest[event.step] = StepProgress(
                    step=event.step, state=event.state, reason=event.reason
                )
        self.steps = list(latest.values())

    @property
    def ended(self) -> bool:
        """
        Whether the run has ended, its record saved or not.
        """
        return self.status.state not in (RunState.RUNNING, RunState.SAVING)

    def step_label(self, step: str) -> str:
        """
        :param step: A step's identity.
        :return: The step as "step 3 (place, step_3)", numbered in the plan.
        """
        robot = None if self.plan is None else self.plan.performing_robot()
        for index, planned in enumerate([] if robot is None else robot.steps):
            if planned.identifier == step:
                return f"step {index + 1} ({planned.skill or planned.action}, {step})"
        return step

    def total_steps(self) -> Optional[int]:
        """
        :return: How many steps the performing robot's plan has; None when unknown.
        """
        robot = None if self.plan is None else self.plan.performing_robot()
        return None if robot is None else len(robot.steps)

    def failure(self) -> Optional[str]:
        """
        :return: What stopped the run, as a person reads it; None while nothing did.
        """
        status = self.status
        if status.safety_stop is not None:
            return f"Safety stop: {status.safety_stop.constraint}"
        refused = [
            e for e in status.events if e.kind is RunEventKind.REFUSED and e.reason
        ]
        if refused:
            return f"Refused: {refused[-1].reason}"
        failed = [s for s in self.steps if s.state is StepState.FAILED]
        if failed:
            return f"Failed at {self.step_label(failed[-1].step)}: {failed[-1].reason or 'no reason given'}"
        return None

    def to_json(self) -> Dict[str, Any]:
        """
        :return: The progress as the tool answers it.
        """
        status = self.status
        done = sum(1 for s in self.steps if s.state is StepState.DONE)
        current = next(
            (
                s
                for s in reversed(self.steps)
                if s.state in (StepState.RUNNING, StepState.RETRYING)
            ),
            None,
        )
        answer: Dict[str, Any] = {
            "state": status.state.value,
            "simulation": next(
                (mode.value for mode in SimulationMode if mode.run_mode is status.mode),
                None if status.mode is None else status.mode.value,
            ),
            "ended": self.ended,
            "stepsDone": done,
            "stepsTotal": self.total_steps(),
            "currentStep": None if current is None else self.step_label(current.step),
            "failure": self.failure(),
            "steps": [
                {
                    "step": self.step_label(s.step),
                    "state": s.state.value,
                    **({"reason": s.reason} if s.reason else {}),
                }
                for s in self.steps
            ],
        }
        if status.return_code is not None:
            answer["returnCode"] = status.return_code
        if self.ended and status.state is not RunState.FINISHED and status.log:
            answer["logTail"] = status.log.splitlines()[-self.log_lines :]
        return answer
