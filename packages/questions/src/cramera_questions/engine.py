"""
The question engine as the plugin sees it: it takes and gives JSON objects.

The plugin knows nothing of the engine's own types. Whatever answers questions, such as
the question engine of cramera-bridge, is adapted to this class where it is installed,
and the plugin checks every answer against the protocol's documents.
"""

from __future__ import annotations

from abc import ABC, abstractmethod

from typing_extensions import Any, Mapping

# %% engine


class QuestionEngine(ABC):
    """
    Answers questions about recorded scenes.
    """

    @abstractmethod
    def presets(self, *, scene: str) -> Mapping[str, Any]:
        """
        :param scene: A scene's name.
        :return: The scene's ready-made questions, as the JSON of a preset catalog.
        """

    @abstractmethod
    def vocabulary(self, *, scene: str, scope: str) -> Mapping[str, Any]:
        """
        :param scene: A scene's name.
        :param scope: The body of knowledge, a value of the protocol's query scope.
        :return: The names a query may use, as the JSON of a vocabulary.
        """

    @abstractmethod
    def members(self, *, scene: str, scope: str, name: str) -> Mapping[str, Any]:
        """
        :param scene: A scene's name.
        :param scope: The body of knowledge, a value of the protocol's query scope.
        :param name: A type's name or a variable's.
        :return: The members that may follow the name's dot, as the JSON of members.
        """

    @abstractmethod
    def graph_view(self, *, scene: str, view: str) -> Mapping[str, Any]:
        """
        :param scene: A scene's name.
        :param view: A view's name, a value of the protocol's graph view name.
        :return: The graph view, as the JSON of a graph view.
        """

    @abstractmethod
    def answer_query(
        self, *, scene: str, query: Mapping[str, Any]
    ) -> Mapping[str, Any]:
        """
        :param scene: A scene's name.
        :param query: The JSON of a query request.
        :return: The query's answer, as the JSON of a query answer.
        """

    @abstractmethod
    def answer_question(
        self, *, scene: str, question: Mapping[str, Any]
    ) -> Mapping[str, Any]:
        """
        :param scene: A scene's name.
        :param question: The JSON of a question request.
        :return: The ready-made question it asks, as the JSON of a question match.
        """
