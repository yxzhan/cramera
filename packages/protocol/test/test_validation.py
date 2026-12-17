"""
Validating a plan: the report of how each step fared, which passes only when no step
failed or went unchecked, and the run mode that starts only for a validated plan.
"""

from __future__ import annotations

from dataclasses import replace

import pytest

from cramera_protocol.browser import BROWSER_ENUMERATIONS
from cramera_protocol.plan_builder import (
    DemoDocument,
    PlanDocument,
    PlanStep,
    RunMode,
    RunRequest,
)
from cramera_protocol.bundle.scene import PerceptionImageSource
from cramera_protocol.detection import InlineImage
from cramera_protocol.plan_builder import PlanBuilderRoute, PlanBuilderTopic
from cramera_protocol.validation import (
    GroundedStepDocument,
    MotionFrame,
    MotionFrameKey,
    StepMotion,
    StepMotionKey,
    StepFailureReason,
    StepValidation,
    StepValidationKey,
    StepVerdict,
    ValidationCancellation,
    ValidationOrder,
    ValidatedGrounding,
    ValidationReport,
    ValidationReportKey,
    ValidationPreview,
    ValidationPreviewKey,
    ValidationRequest,
)

# %% reports


def test_a_report_and_its_order_survive_their_json():
    report = ValidationReport(
        steps=[
            StepValidation(step="step_1", verdict=StepVerdict.VALID, arm="left"),
            StepValidation(
                step="step_2",
                verdict=StepVerdict.FAILED,
                reason=StepFailureReason.UNREACHABLE,
                detail="stopped approaching its goal",
            ),
            StepValidation(
                step="step_3",
                verdict=StepVerdict.FAILED,
                reason=StepFailureReason.NOT_PERCEIVED,
                images=[
                    InlineImage(
                        title="PointCloudClusterExtractor",
                        source=PerceptionImageSource.ROBOKUDO,
                        url="data:image/png;base64,iVBORw0KGgo=",
                    )
                ],
            ),
        ],
        seconds=2.5,
    )
    order = ValidationOrder(demo=DemoDocument(plan=PlanDocument(name="plan")))
    request = ValidationRequest(plan=PlanDocument(name="plan"))
    assert ValidationReport.from_json(report.to_json()) == report
    assert ValidationOrder.from_json(order.to_json()) == order
    assert ValidationRequest.from_json(request.to_json()) == request


def test_a_validation_cancellation_survives_a_round_trip():
    cancellation = ValidationCancellation(cancelled=True)

    assert ValidationCancellation.from_json(cancellation.to_json()) == cancellation


@pytest.mark.parametrize(
    "verdicts, passed",
    [
        ([StepVerdict.VALID, StepVerdict.ASSUMED], True),
        ([StepVerdict.VALID, StepVerdict.FAILED], False),
        ([StepVerdict.FAILED, StepVerdict.UNCHECKED], False),
    ],
)
def test_a_report_passes_once_every_step_succeeded_on_seen_or_assumed_objects(
    verdicts, passed
):
    report = ValidationReport(
        steps=[
            StepValidation(step=f"step_{number}", verdict=verdict)
            for number, verdict in enumerate(verdicts)
        ]
    )
    assert report.passed is passed


# %% the robot's run


def test_only_the_robots_run_needs_a_validated_plan():
    assert [mode for mode in RunMode if mode.needs_validation] == [RunMode.ROBOT]


def test_the_robots_run_has_no_executor_of_its_own():
    assert RunMode.ROBOT.default_executor is None
    assert RunMode.ROBOT.performs_plan


def test_a_run_request_keeps_the_validation_unless_it_overrides_it():
    request = RunRequest(plan=PlanDocument(name="plan"), mode=RunMode.ROBOT)
    overriding = RunRequest(
        plan=PlanDocument(name="plan"), mode=RunMode.ROBOT, override_validation=True
    )
    assert RunRequest.from_json(request.to_json()).override_validation is False
    assert RunRequest.from_json(overriding.to_json()) == overriding


def test_the_browser_reads_the_names_of_a_validation():
    assert {
        StepVerdict,
        StepFailureReason,
        StepValidationKey,
    } <= set(BROWSER_ENUMERATIONS)


# %% the grounding a validation passes on


def grounded_tower() -> ValidatedGrounding:
    demo = DemoDocument(plan=PlanDocument(name="tower"))
    return ValidatedGrounding(
        demo=ValidatedGrounding.fingerprint(demo),
        steps=[
            GroundedStepDocument(
                resolved=PlanStep(
                    identifier="step_1",
                    skill="pick",
                    action="pick_up",
                    values={"grasp": "red_cube", "arm": "left"},
                ),
                expected_positions={"red_cube": [0.4, 0.1, 0.95]},
            )
        ],
    )


def test_a_report_keeps_the_grounding_its_validation_passes_on_through_its_json():
    report = ValidationReport(
        steps=[StepValidation(step="step_1", verdict=StepVerdict.VALID, arm="left")],
        grounding=grounded_tower(),
    )

    assert ValidationReport.from_json(report.to_json()) == report


def test_a_report_without_a_grounding_writes_none():
    report = ValidationReport(steps=[])

    assert ValidationReportKey.GROUNDING not in report.to_json()


def test_a_grounding_describes_only_the_demo_it_was_made_in():
    grounding = grounded_tower()

    assert grounding.describes(DemoDocument(plan=PlanDocument(name="tower")))
    assert not grounding.describes(DemoDocument(plan=PlanDocument(name="sort")))


# %% the motion a validation shows while it runs


def placing_motion(failed: bool = False) -> StepMotion:
    return StepMotion(
        step="step_3",
        number=3,
        robot="tracy",
        failed=failed,
        joints=["tracy/left_shoulder_pan_joint", "tracy/left_elbow_joint"],
        frames=[
            MotionFrame(
                pose=[0, 0, 0, 0, 0, 0, 1],
                positions=[0.1, -1.2],
                objects={"red_cube": [0.6, 0.1, 1.0, 0, 0, 0, 1]},
            ),
            MotionFrame(pose=[0, 0, 0, 0, 0, 0, 1], positions=[0.2, -1.1]),
        ],
    )


def test_a_steps_motion_survives_its_json():
    motion = placing_motion(failed=True)

    assert StepMotion.from_json(motion.to_json()) == motion


def test_a_steps_motion_is_not_failed_unless_it_says_so():
    written = placing_motion().to_json()
    del written[StepMotionKey.FAILED]

    assert StepMotion.from_json(written).failed is False


def test_a_frame_without_moved_objects_writes_none():
    frame = MotionFrame(pose=[0, 0, 0, 0, 0, 0, 1], positions=[0.0])

    assert MotionFrameKey.OBJECTS not in frame.to_json()


def test_a_validation_preview_survives_its_json():
    preview = ValidationPreview(validation=4, running=True, steps=[placing_motion()])

    assert ValidationPreview.from_json(preview.to_json()) == preview


def test_an_order_names_where_its_motion_is_written_only_when_asked():
    plain = ValidationOrder(demo=DemoDocument(plan=PlanDocument(name="plan")))
    recording = replace(plain, motion_file="/tmp/validation/motion.jsonl")

    assert ValidationOrder.from_json(plain.to_json()).motion_file is None
    assert ValidationOrder.from_json(recording.to_json()) == recording


def test_the_browser_reads_the_names_of_a_validation_preview():
    assert {StepMotionKey, MotionFrameKey, ValidationPreviewKey} <= set(
        BROWSER_ENUMERATIONS
    )
    assert PlanBuilderRoute.VALIDATE_PREVIEW == "validate/preview"
    assert PlanBuilderTopic.VALIDATION_PREVIEW == "validation-preview"
