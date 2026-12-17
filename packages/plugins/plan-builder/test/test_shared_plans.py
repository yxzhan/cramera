"""
The plan an agent shares with the open pages: its route, its topic, and the validations
of it the pages follow.
"""

from __future__ import annotations

import json
from dataclasses import replace
from http import HTTPStatus

import pytest

from cramera.http.messages import HttpMethod
from cramera_plan_builder.shared_plans import SharedPlans
from cramera_protocol.plan_builder import PlanBuilderRoute, PlanBuilderTopic
from cramera_protocol.validation import (
    SharedPlan,
    SharedPlanAuthor,
    SharedValidation,
    ValidationReport,
    ValidationRequest,
)

from .conftest import send
from .dataset.given_workspace import DATASET
from .test_plugin import validate, validating_plugin


@pytest.fixture
def sharing(serve, output, workspace_loader):
    """
    :return: The plan builder with the stand-in validator and its request answerer.
    """
    plugin = validating_plugin(
        output, workspace_loader, DATASET / "profile" / "tracy.json"
    )
    return plugin, serve(plugin)


def share(answer, plan, author=SharedPlanAuthor.AGENT, identifier=None) -> SharedPlan:
    """
    :return: The shared plan the route answers a share with.
    """
    posted = SharedPlan(plan=plan, identifier=identifier, author=author, version=99)
    answered = send(
        answer,
        HttpMethod.POST,
        PlanBuilderRoute.SHARED_PLAN,
        json.dumps(posted.to_json()).encode(),
    )
    assert answered.status == HTTPStatus.OK, answered.body
    return SharedPlan.from_json(json.loads(answered.body))


def validate_shared(answer, plan):
    """
    :return: The answer to a validation of the plan the pages follow, as an agent's.
    """
    request = ValidationRequest(plan=plan, shared=True)
    return send(
        answer,
        HttpMethod.POST,
        PlanBuilderRoute.VALIDATE,
        json.dumps(request.to_json()).encode(),
    )


def shared(answer) -> SharedPlan:
    """
    :return: The shared plan the route answers.
    """
    return SharedPlan.from_json(
        json.loads(send(answer, HttpMethod.GET, PlanBuilderRoute.SHARED_PLAN).body)
    )


def test_no_plan_is_shared_before_an_agent_shares_one(sharing):
    plugin, answer = sharing

    assert shared(answer) == SharedPlan()


def test_each_share_counts_a_version_and_keeps_who_shared_what(sharing, plan):
    plugin, answer = sharing

    first = share(answer, plan)
    edited = replace(plan, task="carry the milk further")
    second = share(answer, edited, SharedPlanAuthor.PERSON, identifier="milk")

    assert (first.version, first.author) == (1, SharedPlanAuthor.AGENT)
    assert second == SharedPlan(
        version=2, plan=edited, identifier="milk", author=SharedPlanAuthor.PERSON
    )
    assert shared(answer) == second


def test_the_shared_plan_is_a_topic_read_at_once_when_it_changes(sharing, plan):
    plugin, answer = sharing
    [topic] = [t for t in plugin.topics() if t.name == PlanBuilderTopic.SHARED_PLAN]
    generation = topic.signal.generation

    share(answer, plan)

    assert topic.signal.generation > generation
    assert topic.read() == shared(answer)


def test_a_validation_of_the_shared_plan_is_noted_with_its_report(sharing, plan):
    plugin, answer = sharing
    share(answer, plan)

    answered = validate_shared(answer, plan)

    report = ValidationReport.from_json(json.loads(answered.body))
    validation = shared(answer).validation
    assert validation == SharedValidation(running=False, since=0, report=report)
    assert validation.report.grounding is None


def test_a_page_s_own_validation_of_the_shared_plan_is_not_noted(sharing, plan):
    plugin, answer = sharing
    share(answer, plan)

    validate(answer, plan)

    assert shared(answer).validation is None


def test_a_validation_of_another_plan_is_not_noted(sharing, plan):
    plugin, answer = sharing
    share(answer, plan)

    validate_shared(answer, replace(plan, task="another task"))

    assert shared(answer).validation is None


def test_a_refused_validation_of_the_shared_plan_is_noted_with_why(sharing, plan):
    plugin, answer = sharing
    robotless = replace(plan, robots=[])
    share(answer, robotless)

    refused = validate_shared(answer, robotless)

    validation = shared(answer).validation
    assert refused.status >= HTTPStatus.BAD_REQUEST
    assert not validation.running and validation.report is None
    assert validation.refusal == json.loads(refused.body)["error"]


def test_a_new_share_drops_the_validation_of_the_plan_before(sharing, plan):
    plugin, answer = sharing
    share(answer, plan)
    validate_shared(answer, plan)

    assert share(answer, plan).validation is None


def test_a_validation_ending_after_its_plan_was_replaced_is_not_noted(plan):
    plans = SharedPlans()
    plans.share(SharedPlan(plan=plan))
    plans.validation_started(plan, since=3)
    plans.share(SharedPlan(plan=plan))

    plans.validation_ended(plan, SharedValidation(since=3, report=ValidationReport()))

    assert plans.current().validation is None


def test_a_running_validation_is_noted_until_it_ends(plan):
    plans = SharedPlans()
    plans.share(SharedPlan(plan=plan))

    plans.validation_started(plan, since=3)

    assert plans.current().validation == SharedValidation(running=True, since=3)
