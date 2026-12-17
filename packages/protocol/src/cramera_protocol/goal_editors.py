"""
Goal editors: packages that let a person describe the goal of a task in the plan
builder's 3D view and turn it into the plan's steps.

A package declares each editor in the entry-point group :attr:`GoalEditorGroup.EDITORS`:
the entry point's name is the editor's identity, its value the editor class
(``module:Class``), which the plan builder loads.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from typing_extensions import Any, List, Optional

from cramera_protocol.document import JsonDocument, document_field
from cramera_protocol.plan_builder import PlanDocument

# %% names


class GoalEditorGroup(StrEnum):
    """
    The entry-point group goal editors are declared in.
    """

    EDITORS = "cramera.goal_editors"
    """
    One entry per editor: the name is the editor's identity, the value its class.
    """


class GoalEditorRoute(StrEnum):
    """
    The plan builder's routes of the goal editors, below its plugin prefix.
    """

    EDITORS = "goal-editors"
    """
    Answers the :class:`GoalEditorList` of the editors that suit the robot profile.
    """

    EDITOR = "goal-editors/"
    """
    The prefix of one editor's routes: ``<identity>/files/<path>`` serves its browser
    files, ``<identity>/generate`` its generator and ``<identity>/<route>`` the routes
    of its own.
    """


class GoalEditorPath(StrEnum):
    """
    The fixed path segments below one editor's prefix.
    """

    FILES = "files"
    """
    The editor's browser files.
    """

    GENERATE = "generate"
    """
    Turns a :class:`GoalGeneration` into a :class:`GeneratedPlan`.
    """


# %% declarations


class GoalEditorKey(StrEnum):
    """
    The keys of a goal editor's declaration.
    """

    IDENTITY = "id"
    """
    The editor's identity, its entry point's name.
    """

    TITLE = "title"
    """
    The editor's name as people read it.
    """

    DESCRIPTION = "description"
    """
    One sentence on what goals it describes.
    """

    ROBOTS = "robots"
    """
    The robots it suits; none means every robot.
    """

    SKILLS = "skills"
    """
    The skills a robot profile must offer for it.
    """

    MODULE = "module"
    """
    Its browser module, below the plan builder's plugin prefix.
    """

    ERROR = "error"
    """
    Why the editor could not be loaded.
    """


@dataclass(kw_only=True)
class GoalEditorDeclaration(JsonDocument):
    """
    What the plan builder page learns of one installed goal editor.
    """

    identity: str = document_field(GoalEditorKey.IDENTITY)
    """
    The editor's identity.
    """

    title: str = document_field(GoalEditorKey.TITLE)
    """
    The editor's name as people read it, such as the title of its mode's bar.
    """

    description: str = document_field(GoalEditorKey.DESCRIPTION, default="")
    """
    One sentence on what goals the editor describes, shown in the chooser.
    """

    robots: List[str] = document_field(GoalEditorKey.ROBOTS, default_factory=list)
    """
    The identifiers of the robots the editor suits; empty for every robot.
    """

    skills: List[str] = document_field(GoalEditorKey.SKILLS, default_factory=list)
    """
    The identities of the skills a robot profile must offer for the editor.
    """

    module: Optional[str] = document_field(GoalEditorKey.MODULE, default=None)
    """
    The address of the editor's browser module, relative to the plan builder's plugin
    prefix; None for an editor that could not be loaded.
    """

    error: Optional[str] = document_field(GoalEditorKey.ERROR, default=None)
    """
    Why the editor could not be loaded, or None.
    """


class GoalEditorListKey(StrEnum):
    """
    The keys of the goal editor list.
    """

    EDITORS = "editors"
    """
    The editors that suit the robot profile.
    """

    UNLOADABLE = "unloadable"
    """
    The installed editors that could not be loaded.
    """


@dataclass(kw_only=True)
class GoalEditorList(JsonDocument):
    """
    The goal editors the plan builder offers.
    """

    editors: List[GoalEditorDeclaration] = document_field(
        GoalEditorListKey.EDITORS, default_factory=list
    )
    """
    The editors that suit the configured robot profile, ordered by title.
    """

    unloadable: List[GoalEditorDeclaration] = document_field(
        GoalEditorListKey.UNLOADABLE, default_factory=list
    )
    """
    The installed editors that could not be loaded, each with its error.
    """


# %% generation


class GoalGenerationKey(StrEnum):
    """
    The keys of a goal generation request.
    """

    GOAL = "goal"
    """
    The goal, in the editor's own vocabulary.
    """

    PLAN = "plan"
    """
    The plan as it stood when the goal mode started.
    """


@dataclass(kw_only=True)
class GoalGeneration(JsonDocument):
    """
    A goal an editor's generator turns into a plan.
    """

    goal: Any = document_field(GoalGenerationKey.GOAL)
    """
    The goal's JSON value, which only the editor reads.
    """

    plan: PlanDocument = document_field(GoalGenerationKey.PLAN)
    """
    The plan the goal starts from: its robots, objects and environment stand where the
    task begins.
    """


class GeneratedPlanKey(StrEnum):
    """
    The keys of a generated plan.
    """

    PLAN = "plan"
    """
    The plan.
    """

    SUMMARY = "summary"
    """
    What the plan does, as people read it.
    """


@dataclass(kw_only=True)
class GeneratedPlan(JsonDocument):
    """
    The plan a generator built from a goal, which the page previews before it replaces
    the plan being edited.
    """

    plan: PlanDocument = document_field(GeneratedPlanKey.PLAN)
    """
    The plan; it is not validated.
    """

    summary: List[str] = document_field(GeneratedPlanKey.SUMMARY, default_factory=list)
    """
    What the plan does, one sentence per line, in the order it does it.
    """
