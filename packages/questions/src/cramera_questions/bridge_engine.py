"""
The question engine of cramera-bridge as the plugin's engine.

It turns the plugin's JSON objects into the engine's own documents and the engine's
answers back into JSON. This module imports cramera-bridge, so it is imported only where
cramera-bridge and krrood are installed.
"""

from __future__ import annotations

from dataclasses import dataclass

from typing_extensions import Any, Mapping, Optional

from cramera.scenes import SceneCatalog
from cramera_bridge.questions.contract import (
    QueryRequest,
    QueryScope,
    QuestionRequest,
)
from cramera_bridge.questions.scenes import RecordedSceneQuestions, SceneQuestionCache
from cramera_bridge.questions.workspace_classes import WorkspaceClassIndex
from cramera_questions.engine import QuestionEngine

# %% engine


@dataclass(frozen=True)
class BridgeEngine(QuestionEngine):
    """
    Answers with cramera-bridge's question engine over one catalog's scenes.
    """

    questions: RecordedSceneQuestions
    """
    The engine's answers about the catalog's scenes.
    """

    @classmethod
    def of_catalog(
        cls, *, catalog: SceneCatalog, class_index: Optional[WorkspaceClassIndex] = None
    ) -> BridgeEngine:
        """
        :param catalog: The scenes the viewer shows.
        :param class_index: The workspace classes a query may name; None reads those of
            the installed workspace packages.
        :return: The engine over the catalog's scenes.
        """
        return cls(questions=RecordedSceneQuestions.of_catalog(catalog, class_index))

    @property
    def cache(self) -> SceneQuestionCache:
        """
        The questions of each scene asked about so far.
        """
        return self.questions.cache

    def presets(self, *, scene: str) -> Mapping[str, Any]:
        return self.questions.preset_catalog(scene).to_json()

    def vocabulary(self, *, scene: str, scope: str) -> Mapping[str, Any]:
        return self.questions.vocabulary(scene, QueryScope(scope)).to_json()

    def members(self, *, scene: str, scope: str, name: str) -> Mapping[str, Any]:
        return self.questions.members(scene, QueryScope(scope), name).to_json()

    def graph_view(self, *, scene: str, view: str) -> Mapping[str, Any]:
        return self.questions.graph_view(scene, view).to_json()

    def answer_query(
        self, *, scene: str, query: Mapping[str, Any]
    ) -> Mapping[str, Any]:
        request = QueryRequest.from_json(data=query)
        return self.questions.answer_query(scene, request).to_json()

    def answer_question(
        self, *, scene: str, question: Mapping[str, Any]
    ) -> Mapping[str, Any]:
        request = QuestionRequest.from_json(data=question)
        return self.questions.answer_question(scene, request).to_json()
