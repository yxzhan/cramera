"""
Goal editors in the plan builder: the interface an editor implements, how installed
editors are found, and the routes that list them, serve their browser files and run
their generators.

An editor describes the goal of a task in the plan builder's own 3D view and generates
the plan's steps from it; see ``docs/plugins.md``, *Goal editors*.
"""

from __future__ import annotations

import re
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from importlib.metadata import EntryPoint, entry_points
from pathlib import Path

from typing_extensions import Callable, Dict, Iterable, List, Optional

from cramera.confinement import ConfinedDirectory
from cramera.http.messages import HttpMethod, Request, Response
from cramera.plugins import PluginPrefixRoute, PluginRoute, RouteDeclaration
from cramera_plan_builder.exceptions import (
    InvalidGoalEditorIdentity,
    UnknownGoalEditor,
    UnknownGoalEditorRoute,
)
from cramera_plan_builder.services import PlanBuilderServices
from cramera_protocol.goal_editors import (
    GeneratedPlan,
    GoalEditorDeclaration,
    GoalEditorGroup,
    GoalEditorList,
    GoalEditorPath,
    GoalEditorRoute,
    GoalGeneration,
)
from cramera_protocol.registry import IdKind, Registry
from cramera_protocol.robot_profile import RobotProfile

# %% fit


@dataclass(frozen=True, kw_only=True)
class GoalEditorFit:
    """
    Which robot profiles a goal editor suits.
    """

    robots: List[str] = field(default_factory=list)
    """
    The identifiers of the robots it suits, in any name the registry knows them by;
    empty for every robot.
    """

    skills: List[str] = field(default_factory=list)
    """
    The identities of the skills a robot profile must offer, such as the skills the
    generated plans are made of.
    """

    def is_suited_to(
        self, *, profile: Optional[RobotProfile], registry: Registry
    ) -> bool:
        """
        :param profile: The configured robot profile, or None.
        :param registry: The identifier registry, which matches the robots' names.
        :return: Whether the profile's robot is among :attr:`robots` and the profile
            offers every skill of :attr:`skills`; without a profile, whether the editor
            asks for neither.
        """
        if profile is None:
            return not self.robots and not self.skills
        robot = registry.public_name_of(IdKind.ROBOT, profile.robot)
        robots = {registry.public_name_of(IdKind.ROBOT, name) for name in self.robots}
        offered = {skill.identifier for skill in profile.skills}
        return (not robots or robot in robots) and set(self.skills) <= offered


# %% editor interface


RouteHandler = Callable[[Request], Response]
"""
Answers one of an editor's own routes.
"""


class GoalEditor(ABC):
    """
    Describes the goal of a task in the plan builder's 3D view and turns it into a plan.

    An installed package declares it in the entry-point group
    :attr:`GoalEditorGroup.EDITORS`; the plan builder creates it without arguments.
    """

    @abstractmethod
    def title(self) -> str:
        """
        :return: The editor's name as people read it, such as "Table-top sorting".
        """

    @abstractmethod
    def description(self) -> str:
        """
        :return: One sentence on what goals the editor describes.
        """

    def fit(self) -> GoalEditorFit:
        """
        :return: The robots and skills the editor suits; every profile by default.
        """
        return GoalEditorFit()

    def is_suited_to(self, *, services: PlanBuilderServices) -> bool:
        """
        :param services: What the plan builder offers, with the configured profile.
        :return: Whether the plan builder offers the editor; by default whether the
            profile meets :meth:`fit`.
        """
        return self.fit().is_suited_to(
            profile=services.profile.profile, registry=services.registry
        )

    @abstractmethod
    def web_directory(self) -> Path:
        """
        :return: The directory of the editor's browser files.
        """

    @abstractmethod
    def module(self) -> str:
        """
        :return: The editor's browser module, relative to :meth:`web_directory`; it
            exports ``openGoalEditor(context)``.
        """

    @abstractmethod
    def generate(
        self, *, generation: GoalGeneration, services: PlanBuilderServices
    ) -> GeneratedPlan:
        """
        :param generation: The goal and the plan it starts from.
        :param services: What the plan builder offers, such as the robot profile, its
            objects and zones standing where a person moved the furniture they stand on.
        :return: The plan that reaches the goal and what it does.
        :raises ViewerError: When the goal cannot be reached; the page shows the
            error's message.
        """

    def routes(self, *, services: PlanBuilderServices) -> Dict[str, RouteHandler]:
        """
        :param services: What the plan builder offers, the profile arranged as for
            :meth:`generate`.
        :return: The editor's own POST routes, by their path below the editor's prefix,
            such as one its controls ask while the goal is edited; none by default.
        """
        return {}


# %% discovery


@dataclass(kw_only=True)
class LoadedGoalEditor:
    """
    An installed goal editor under its identity, or why it could not be loaded.
    """

    identity: str
    """
    The editor's identity, its entry point's name.
    """

    editor: Optional[GoalEditor] = None
    """
    The editor, or None when it could not be loaded.
    """

    error: Optional[str] = None
    """
    Why it could not be loaded, or None.
    """

    def declaration(self) -> GoalEditorDeclaration:
        """
        :return: What the page learns of the editor.
        """
        if self.editor is None:
            return GoalEditorDeclaration(
                identity=self.identity, title=self.identity, error=self.error
            )
        fit = self.editor.fit()
        return GoalEditorDeclaration(
            identity=self.identity,
            title=self.editor.title(),
            description=self.editor.description(),
            robots=list(fit.robots),
            skills=list(fit.skills),
            module=(
                f"{GoalEditorRoute.EDITOR}{self.identity}/"
                f"{GoalEditorPath.FILES}/{self.editor.module()}"
            ),
        )


@dataclass(kw_only=True)
class GoalEditorLoader:
    """
    Creates the installed goal editors from their entry points.
    """

    entry_points: Iterable[EntryPoint] = field(
        default_factory=lambda: entry_points(group=GoalEditorGroup.EDITORS)
    )
    """
    The entry points of the goal editor group.
    """

    def load(self) -> List[LoadedGoalEditor]:
        """
        :return: The editors, ordered by identity.
        :raises InvalidGoalEditorIdentity: When an identity is not a route segment.
        """
        loaded = [self.load_one(entry_point) for entry_point in self.entry_points]
        for editor in loaded:
            if re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", editor.identity) is None:
                raise InvalidGoalEditorIdentity(editor.identity)
        return sorted(loaded, key=lambda editor: editor.identity)

    @staticmethod
    def load_one(entry_point: EntryPoint) -> LoadedGoalEditor:
        """
        Loading one editor is isolated from the others, as a viewer plugin's is: an
        editor whose package fails to import or whose class raises is listed with its
        error, and the plan builder and every other editor keep working.

        :param entry_point: An editor's entry point.
        :return: The editor, or why it could not be loaded.
        """
        try:
            editor = entry_point.load()()
        except Exception as error:
            return LoadedGoalEditor(
                identity=entry_point.name, error=f"{type(error).__name__}: {error}"
            )
        return LoadedGoalEditor(identity=entry_point.name, editor=editor)


# %% routes


@dataclass(kw_only=True)
class GoalEditorRoutes:
    """
    The plan builder's routes of the installed goal editors.
    """

    editors: List[LoadedGoalEditor]
    """
    The installed editors.
    """

    services: PlanBuilderServices
    """
    What the plan builder offers the editors.
    """

    def declarations(self) -> List[RouteDeclaration]:
        """
        :return: The routes, below the plan builder's prefix.
        """
        return [
            PluginRoute(HttpMethod.GET, GoalEditorRoute.EDITORS, self.answer_editors),
            PluginPrefixRoute(HttpMethod.GET, GoalEditorRoute.EDITOR, self.answer_file),
            PluginPrefixRoute(
                HttpMethod.POST, GoalEditorRoute.EDITOR, self.answer_editor_route
            ),
        ]

    def suited_editors(self) -> List[LoadedGoalEditor]:
        """
        :return: The loaded editors that suit the configured robot profile, by title.
        """
        suited = [
            loaded
            for loaded in self.editors
            if loaded.editor is not None
            and loaded.editor.is_suited_to(services=self.services)
        ]
        return sorted(suited, key=lambda loaded: loaded.editor.title())

    def answer_editors(self, request: Request) -> Response:
        """
        :param request: A request for the editors.
        :return: The :class:`GoalEditorList`.
        """
        return Response.of_json(
            GoalEditorList(
                editors=[loaded.declaration() for loaded in self.suited_editors()],
                unloadable=[
                    loaded.declaration()
                    for loaded in self.editors
                    if loaded.editor is None
                ],
            )
        )

    def suited_editor(self, identity: str) -> GoalEditor:
        """
        :param identity: An editor's identity.
        :return: The editor, when it suits the configured profile.
        :raises UnknownGoalEditor: When no suited editor has the identity.
        """
        for loaded in self.suited_editors():
            if loaded.identity == identity:
                return loaded.editor
        raise UnknownGoalEditor(identity)

    def answer_file(self, request: Request, path: str) -> Response:
        """
        :param request: A request for one of an editor's browser files.
        :param path: ``<identity>/files/<file>``.
        :return: The file.
        :raises UnknownGoalEditorRoute: When the path names no editor's files.
        """
        identity, _, rest = path.partition("/")
        folder, _, file = rest.partition("/")
        if folder != GoalEditorPath.FILES:
            raise UnknownGoalEditorRoute(path)
        editor = self.suited_editor(identity)
        return Response.of_file(ConfinedDirectory(editor.web_directory()).file(file))

    def answer_editor_route(self, request: Request, path: str) -> Response:
        """
        :param request: A post to an editor's generator or one of its own routes.
        :param path: ``<identity>/generate`` or ``<identity>/<route>``.
        :return: The :class:`GeneratedPlan`, or the answer of the editor's route.
        :raises UnknownGoalEditorRoute: When the editor has no such route.
        """
        identity, _, route = path.partition("/")
        editor = self.suited_editor(identity)
        services = self.services.arranged()
        if route == GoalEditorPath.GENERATE:
            generation = request.document(GoalGeneration)
            return Response.of_json(
                editor.generate(generation=generation, services=services)
            )
        handler = editor.routes(services=services).get(route)
        if handler is None:
            raise UnknownGoalEditorRoute(path)
        return handler(request)
