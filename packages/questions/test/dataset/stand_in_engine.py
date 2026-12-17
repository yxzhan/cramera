"""
A question engine for the plugin's tests that needs neither krrood nor cramera-bridge.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from typing_extensions import Any, Dict, List, Mapping, Tuple

from cramera_protocol.questions import (
    GraphView,
    GraphViewName,
    Members,
    PresetCatalog,
    PresetDescription,
    QueryAnswer,
    QuestionMatch,
    Vocabulary,
)
from cramera_questions.engine import QuestionEngine

# %% engine


@dataclass
class StandInEngine(QuestionEngine):
    """
    Answers every question with a fixed document and keeps what it was asked.
    """

    asked: List[Tuple[str, Dict[str, Any]]] = field(default_factory=list)
    """
    The name of each method called with the arguments it got.
    """

    answers: Dict[str, Mapping[str, Any]] = field(
        default_factory=lambda: {
            "presets": PresetCatalog(
                title="stand-in",
                presets=[PresetDescription(text="Which robot?", code="robot")],
            ).to_json(),
            "vocabulary": Vocabulary().to_json(),
            "members": Members(name="robot").to_json(),
            "graph_view": GraphView(view=GraphViewName.KNOWLEDGE).to_json(),
            "answer_query": QueryAnswer(count=3).to_json(),
            "answer_question": QuestionMatch(matched=False, similarity=0.0).to_json(),
        }
    )
    """
    What each method answers.
    """

    def presets(self, *, scene: str) -> Mapping[str, Any]:
        return self.answer("presets", scene=scene)

    def vocabulary(self, *, scene: str, scope: str) -> Mapping[str, Any]:
        return self.answer("vocabulary", scene=scene, scope=scope)

    def members(self, *, scene: str, scope: str, name: str) -> Mapping[str, Any]:
        return self.answer("members", scene=scene, scope=scope, name=name)

    def graph_view(self, *, scene: str, view: str) -> Mapping[str, Any]:
        return self.answer("graph_view", scene=scene, view=view)

    def answer_query(
        self, *, scene: str, query: Mapping[str, Any]
    ) -> Mapping[str, Any]:
        return self.answer("answer_query", scene=scene, query=dict(query))

    def answer_question(
        self, *, scene: str, question: Mapping[str, Any]
    ) -> Mapping[str, Any]:
        return self.answer("answer_question", scene=scene, question=dict(question))

    def answer(self, method: str, **arguments: Any) -> Mapping[str, Any]:
        """
        :param method: The name of the method called.
        :param arguments: What it was called with.
        :return: The fixed answer of the method.
        """
        self.asked.append((method, arguments))
        return self.answers[method]
