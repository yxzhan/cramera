"""
Validating a plan in a process of its own, and the gate a run on the robot passes only
with the plan whose validation passed last.
"""

from __future__ import annotations

import json
from dataclasses import replace
from importlib.machinery import ModuleSpec

import pytest

from cramera_plan_builder.bridge_processes import ProcessFile
from cramera_plan_builder.exceptions import ValidationFailed
from cramera_plan_builder.validations import (
    PlanValidations,
    ValidationGate,
    ValidationPreviews,
)
from cramera_plan_builder.workspace import CramModules
from cramera_protocol.plan_builder import DemoDocument
from cramera_protocol.validation import (
    MotionFrame,
    StepMotion,
    StepValidation,
    StepVerdict,
    ValidatedGrounding,
    ValidationOrder,
    ValidationPreview,
    ValidationReport,
)

from .conftest import installed
from .dataset.given_workspace import DATASET

INTERPRETER = DATASET / "validating_interpreter.py"
"""
Writes a report in which every step holds.
"""

# %% fixtures


def report_of(verdict: StepVerdict) -> ValidationReport:
    """
    :return: A report of one step with the verdict.
    """
    return ValidationReport(steps=[StepValidation(step="step_1", verdict=verdict)])


# %% validating


def test_the_report_the_validator_writes_is_answered(plan):
    validations = PlanValidations(interpreter=str(INTERPRETER), modules=installed())

    report = validations.validate(ValidationOrder(demo=DemoDocument(plan=plan)))

    assert {step.verdict for step in report.steps} == {StepVerdict.VALID}


def test_a_validator_ending_without_a_report_fails_the_validation(plan):
    validations = PlanValidations(interpreter="false", modules=installed())

    with pytest.raises(ValidationFailed):
        validations.validate(ValidationOrder(demo=DemoDocument(plan=plan)))


def test_the_next_validator_expects_the_order_validated_last(plan):
    validations = PlanValidations(interpreter=str(INTERPRETER), modules=installed())
    order = ValidationOrder(demo=DemoDocument(plan=plan))

    validations.validate(order)

    expected = validations.next_process.waiting.file(ProcessFile.EXPECTED)
    assert ValidationOrder.from_json(json.loads(expected.read_text("utf-8"))) == order
    validations.close()


# %% the motion a validation shows while it runs


def motion_of(step: str, number: int) -> StepMotion:
    """
    :return: A step's motion of one frame.
    """
    return StepMotion(
        step=step,
        number=number,
        robot="robot_1",
        frames=[MotionFrame(pose=[0, 0, 0, 0, 0, 0, 1])],
    )


def line_of(motion: StepMotion) -> str:
    """
    :return: The motion as the validator appends it to its motion file.
    """
    return json.dumps(motion.to_json()) + "\n"


def test_the_preview_holds_the_motion_of_each_step_the_validator_wrote(plan):
    validations = PlanValidations(interpreter=str(INTERPRETER), modules=installed())

    validations.validate(ValidationOrder(demo=DemoDocument(plan=plan)))

    preview = ValidationPreview.from_json(
        json.loads(validations.previews.topic_value().text)
    )
    robot = plan.performing_robot()
    assert preview.validation == 1
    assert not preview.running
    assert [motion.step for motion in preview.steps] == [
        step.identifier for step in robot.steps
    ]
    validations.close()


def test_each_validation_shows_a_preview_of_its_own(plan):
    validations = PlanValidations(interpreter=str(INTERPRETER), modules=installed())
    order = ValidationOrder(demo=DemoDocument(plan=plan))

    validations.validate(order)
    first = validations.previews.read()
    validations.validate(order)
    second = validations.previews.read()

    assert second.validation == first.validation + 1
    assert second.steps == first.steps
    validations.close()


def test_the_preview_reads_the_steps_written_so_far_while_the_validation_runs(
    tmp_path,
):
    motion_file = tmp_path / "motion.jsonl"
    previews = ValidationPreviews()
    first, second = motion_of("step_1", 1), motion_of("step_2", 2)

    previews.start(motion_file)
    assert previews.read() == ValidationPreview(validation=1, running=True)
    whole, half = line_of(first), line_of(second)
    motion_file.write_text(whole + half[:10], "utf-8")
    assert previews.read().steps == [first]
    with motion_file.open("a", encoding="utf-8") as file:
        file.write(half[10:])
    previews.finish()

    assert previews.read() == ValidationPreview(
        validation=1, running=False, steps=[first, second]
    )


def test_the_preview_changes_its_text_only_when_a_step_comes(tmp_path):
    motion_file = tmp_path / "motion.jsonl"
    previews = ValidationPreviews()
    previews.start(motion_file)
    before = previews.topic_value()

    assert previews.topic_value() is before
    motion_file.write_text(line_of(motion_of("step_1", 1)), "utf-8")
    assert previews.topic_value() is not before


def test_the_validator_is_told_where_to_write_its_motion_in_its_own_directory(plan):
    validations = PlanValidations(interpreter=str(INTERPRETER), modules=installed())
    order = ValidationOrder(demo=DemoDocument(plan=plan))
    process = validations.next_process.take(validations.command)

    addressed = validations.addressed(order, process)

    assert addressed.motion_file == str(process.file(ProcessFile.MOTION))
    assert replace(addressed, motion_file=None) == order
    process.end()


# %% gate


def test_the_gate_admits_only_the_plan_that_passed_last(plan):
    gate = ValidationGate()
    gate.record(plan, report_of(StepVerdict.VALID))

    assert gate.admits(plan)
    assert not gate.admits(replace(plan, task="something else"))


def test_a_failed_validation_closes_the_gate(plan):
    gate = ValidationGate()
    gate.record(plan, report_of(StepVerdict.VALID))
    gate.record(plan, report_of(StepVerdict.FAILED))

    assert not gate.admits(plan)


def test_a_run_closes_the_gate(plan):
    gate = ValidationGate()
    gate.record(plan, report_of(StepVerdict.VALID))
    gate.close()

    assert not gate.admits(plan)


def test_a_run_refused_before_anything_moved_keeps_the_validation(plan):
    gate = ValidationGate()
    gate.record(plan, report_of(StepVerdict.VALID))
    refused = []
    gate.close(kept_if=lambda: bool(refused))

    assert not gate.admits(plan)
    refused.append(True)
    assert gate.admits(plan)
    assert not gate.admits(replace(plan, task="something else"))


def test_the_validation_kept_passes_on_to_the_next_run_only_if_that_is_refused(plan):
    gate = ValidationGate()
    gate.record(plan, report_of(StepVerdict.VALID))
    gate.close(kept_if=lambda: True)
    gate.close(kept_if=lambda: False)

    assert not gate.admits(plan)


def test_a_validation_after_the_refused_run_replaces_the_kept_one(plan):
    gate = ValidationGate()
    gate.record(plan, report_of(StepVerdict.VALID))
    gate.close(kept_if=lambda: True)
    gate.record(plan, report_of(StepVerdict.FAILED))

    assert not gate.admits(plan)


# %% the grounding a passed validation passes on


def grounded(plan) -> ValidationReport:
    """
    :return: A passed report of the plan passing its grounding on.
    """
    return replace(
        report_of(StepVerdict.VALID),
        grounding=ValidatedGrounding(
            demo=ValidatedGrounding.fingerprint(DemoDocument(plan=plan))
        ),
    )


def test_the_gate_keeps_the_grounding_of_the_plan_that_passed_last(plan):
    gate = ValidationGate()
    report = grounded(plan)
    gate.record(plan, report)

    assert gate.grounding_for(plan) == report.grounding
    assert gate.grounding_for(replace(plan, task="something else")) is None


def test_a_failed_validation_leaves_no_grounding(plan):
    gate = ValidationGate()
    gate.record(plan, grounded(plan))
    gate.record(plan, report_of(StepVerdict.FAILED))

    assert gate.grounding_for(plan) is None


def test_a_run_on_the_robot_drops_the_grounding_even_once_refused(plan):
    gate = ValidationGate()
    gate.record(plan, grounded(plan))
    gate.close(kept_if=lambda: True)

    assert gate.admits(plan)
    assert gate.grounding_for(plan) is None
