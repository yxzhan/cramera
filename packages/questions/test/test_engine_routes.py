"""
The plugin's routes over a question engine, without krrood and cramera-bridge.
"""

from __future__ import annotations

import json
import subprocess
import sys
from http import HTTPStatus

import pytest

from cramera.http.messages import HttpMethod, Request
from cramera_protocol.exceptions import ProtocolError
from cramera_protocol.questions import (
    GraphViewName,
    QueryAnswer,
    QueryRequest,
    QueryScope,
    QuestionRequest,
    QuestionsParameter,
)
from cramera_questions.exceptions import MissingParameter, UnknownScope
from cramera_questions.routes import QuestionRoutes

from .dataset.stand_in_engine import StandInEngine

SCENE = "annotated_run"
"""
A scene's name.
"""

# %% fixtures


@pytest.fixture
def engine() -> StandInEngine:
    """
    :return: An engine answering with fixed documents.
    """
    return StandInEngine()


@pytest.fixture
def routes(engine) -> QuestionRoutes:
    """
    :return: The plugin's routes over the engine.
    """
    return QuestionRoutes(engine=engine)


def get(**parameters: str) -> Request:
    """
    :param parameters: The query parameters.
    :return: A GET request carrying them.
    """
    query = "&".join(f"{key}={value}" for key, value in parameters.items())
    return Request(method=HttpMethod.GET, path="/", query=query)


def post(document) -> Request:
    """
    :param document: The request body.
    :return: A POST request carrying it.
    """
    return Request(
        method=HttpMethod.POST, path="/", body=json.dumps(document.to_json()).encode()
    )


# %% handing requests to the engine


def test_presets_are_asked_of_the_engine_for_the_scene(routes, engine):
    response = routes.answer_presets(get(**{QuestionsParameter.SCENE: SCENE}))
    assert response.status is HTTPStatus.OK
    assert json.loads(response.body) == engine.answers["presets"]
    assert engine.asked == [("presets", {"scene": SCENE})]


def test_the_scope_of_a_vocabulary_is_the_current_state_by_default(routes, engine):
    routes.answer_vocabulary(get(**{QuestionsParameter.SCENE: SCENE}))
    assert engine.asked == [
        (
            "vocabulary",
            {"scene": SCENE, "scope": QueryScope.CURRENT_STATE.value},
        )
    ]


def test_members_are_asked_for_a_name_in_a_scope(routes, engine):
    routes.answer_members(
        get(
            **{
                QuestionsParameter.SCENE: SCENE,
                QuestionsParameter.SCOPE: QueryScope.DETECTED_EVENTS.value,
                QuestionsParameter.NAME: "robot",
            }
        )
    )
    assert engine.asked == [
        (
            "members",
            {
                "scene": SCENE,
                "scope": QueryScope.DETECTED_EVENTS.value,
                "name": "robot",
            },
        )
    ]


def test_a_graph_view_is_asked_by_its_name(routes, engine):
    routes.answer_graph(
        get(
            **{
                QuestionsParameter.SCENE: SCENE,
                QuestionsParameter.VIEW: GraphViewName.PLAN.value,
            }
        )
    )
    assert engine.asked == [
        ("graph_view", {"scene": SCENE, "view": GraphViewName.PLAN.value})
    ]


def test_a_query_reaches_the_engine_as_the_protocol_reads_it(routes, engine):
    query = QueryRequest(code="robot", scene=SCENE)
    response = routes.answer_query(post(query))
    assert QueryAnswer.from_json(json.loads(response.body)).count == 3
    assert engine.asked == [
        ("answer_query", {"scene": SCENE, "query": query.to_json()})
    ]


def test_a_question_reaches_the_engine_as_the_protocol_reads_it(routes, engine):
    question = QuestionRequest(text="Which robot?", scene=SCENE)
    routes.answer_question(post(question))
    assert engine.asked == [
        ("answer_question", {"scene": SCENE, "question": question.to_json()})
    ]


# %% what the plugin refuses


def test_an_answer_that_breaks_the_protocol_is_refused(routes, engine):
    engine.answers["presets"] = {"ok": "yes"}
    with pytest.raises(ProtocolError):
        routes.answer_presets(get(**{QuestionsParameter.SCENE: SCENE}))


def test_a_request_without_a_scene_is_refused(routes, engine):
    with pytest.raises(MissingParameter):
        routes.answer_presets(get())
    assert engine.asked == []


def test_a_query_without_a_scene_is_refused(routes, engine):
    with pytest.raises(MissingParameter):
        routes.answer_query(post(QueryRequest(code="robot")))
    assert engine.asked == []


def test_an_unknown_scope_is_refused_before_the_engine_is_asked(routes, engine):
    with pytest.raises(UnknownScope) as refused:
        routes.answer_vocabulary(
            get(**{QuestionsParameter.SCENE: SCENE, QuestionsParameter.SCOPE: "dreams"})
        )
    assert refused.value.status() is HTTPStatus.NOT_FOUND
    assert engine.asked == []


# %% independence


def test_the_routes_import_without_cramera_bridge():
    script = (
        "import sys; import cramera_questions.routes; "
        "print('cramera_bridge' in sys.modules, 'krrood' in sys.modules)"
    )
    result = subprocess.run(
        [sys.executable, "-c", script], capture_output=True, text=True
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.split() == ["False", "False"]
