"""
The goal editor slot: installed editors are found through their entry points, listed
where they suit the robot profile, serve their browser files and generate plans.
"""

from __future__ import annotations

import json
from importlib.metadata import EntryPoint
from pathlib import Path

import pytest

from cramera.http.messages import HttpMethod
from cramera_plan_builder.goal_editors import (
    GoalEditorFit,
    GoalEditorLoader,
    LoadedGoalEditor,
)
from cramera_plan_builder.plugin import PlanBuilderPlugin
from cramera_plan_builder.services import PlanBuilderServices
from cramera.plugins import PluginContext
from cramera_protocol.goal_editors import (
    GeneratedPlan,
    GoalEditorGroup,
    GoalEditorList,
    GoalEditorPath,
    GoalEditorRoute,
    GoalGeneration,
)
from cramera_protocol.plan_builder import PlanBuilderVariable
from cramera_protocol.registry import DeclaredEntryPoint, Registry, RegistryGroup
from cramera_protocol.robot_profile import RobotProfile, RobotProfileVariable

from .conftest import DEMO_PORT, send
from .dataset import goal_editors
from .dataset.goal_editors import (
    PickingGoalEditor,
    SentenceGoalEditor,
    UnreachableGoal,
)

PROFILE = Path(__file__).parent / "dataset" / "profile" / "tracy.json"
"""
The test dataset's profile of Tracy, with the skills ``park`` and ``pick``.
"""

# %% fixtures


@pytest.fixture(autouse=True)
def stand_in_registry(monkeypatch) -> Registry:
    """
    :return: A registry that declares CRAM's namespace and Tracy as a package would, so
        the tests need no installed bridge; it is the installed registry meanwhile.
    """
    registry = Registry.from_declarations(
        [
            DeclaredEntryPoint(
                distribution="stand-in-cram",
                group=RegistryGroup.NAMESPACES.value,
                name="cram",
                value="coraplex",
            ),
            DeclaredEntryPoint(
                distribution="stand-in-cram",
                group=RegistryGroup.ROBOTS.value,
                name="tracy",
                value="semantic_digital_twin.robots.tracy:Tracy",
            ),
            DeclaredEntryPoint(
                distribution="stand-in-cram",
                group=RegistryGroup.ALIASES.value,
                name="Tracy",
                value="cram.tracy",
            ),
        ]
    )
    monkeypatch.setattr(Registry, "installed", classmethod(lambda cls: registry))
    return registry


def entry_point(name: str, editor: type) -> EntryPoint:
    """
    :param name: The editor's identity.
    :param editor: A stand-in editor class.
    :return: The entry point declaring it.
    """
    return EntryPoint(
        name=name,
        value=f"{goal_editors.__name__}:{editor.__name__}",
        group=GoalEditorGroup.EDITORS,
    )


@pytest.fixture
def stand_in_editors() -> GoalEditorLoader:
    """
    :return: The stand-in editors: one for Tracy, one for every robot and one broken.
    """
    return GoalEditorLoader(
        entry_points=[
            entry_point("picking", PickingGoalEditor),
            entry_point("sentence", SentenceGoalEditor),
            entry_point("broken", goal_editors.BrokenGoalEditor),
        ]
    )


@pytest.fixture
def editor_answerer(serve, output, workspace_loader, stand_in_editors):
    """
    :return: Builds the viewer's answerer with the stand-in editors, for a robot
        profile file or none.
    """

    def build(profile: Path | None):
        environment = {
            PlanBuilderVariable.OUTPUT: str(output),
            PlanBuilderVariable.PORT: DEMO_PORT,
        }
        if profile is not None:
            environment[RobotProfileVariable.PROFILE] = str(profile)
        return serve(
            PlanBuilderPlugin(
                environment=environment,
                workspace=workspace_loader,
                goal_editors=stand_in_editors,
            )
        )

    return build


def editors_listed(answerer) -> GoalEditorList:
    answer = send(answerer, HttpMethod.GET, GoalEditorRoute.EDITORS)
    assert answer.status == 200
    return GoalEditorList.from_json(json.loads(answer.body))


def generation(plan, goal) -> bytes:
    return json.dumps(GoalGeneration(goal=goal, plan=plan).to_json()).encode()


# %% fit


def test_an_editor_fits_a_profile_with_its_robot_and_skills():
    profile = RobotProfile.from_file(PROFILE)
    registry = Registry.installed()
    assert GoalEditorFit(robots=["tracy"], skills=["pick"]).is_suited_to(
        profile=profile, registry=registry
    )
    assert GoalEditorFit().is_suited_to(profile=profile, registry=registry)
    assert not GoalEditorFit(skills=["pick", "stack"]).is_suited_to(
        profile=profile, registry=registry
    )
    assert not GoalEditorFit(robots=["example.walker"]).is_suited_to(
        profile=profile, registry=registry
    )


def test_without_a_profile_only_an_editor_asking_for_nothing_fits():
    registry = Registry.installed()
    assert GoalEditorFit().is_suited_to(profile=None, registry=registry)
    assert not GoalEditorFit(skills=["pick"]).is_suited_to(
        profile=None, registry=registry
    )


# %% discovery


def test_the_loader_creates_the_editors_and_reports_a_broken_one(stand_in_editors):
    loaded = stand_in_editors.load()
    assert [editor.identity for editor in loaded] == ["broken", "picking", "sentence"]
    broken, picking, sentence = loaded
    assert broken.editor is None
    assert broken.error == "RuntimeError: the editor's model is missing"
    assert isinstance(picking.editor, PickingGoalEditor)
    assert isinstance(sentence.editor, SentenceGoalEditor)


def test_a_declaration_names_the_editor_and_its_browser_module():
    declaration = LoadedGoalEditor(
        identity="picking", editor=PickingGoalEditor()
    ).declaration()
    assert declaration.title == PickingGoalEditor().title()
    assert declaration.description == PickingGoalEditor().description()
    assert declaration.robots == PickingGoalEditor().fit().robots
    assert declaration.skills == PickingGoalEditor().fit().skills
    assert declaration.module == (
        f"{GoalEditorRoute.EDITOR}picking/{GoalEditorPath.FILES}/editor.js"
    )


# %% routes


def test_the_plan_builder_lists_the_editors_suiting_the_profile_by_title(
    editor_answerer,
):
    listed = editors_listed(editor_answerer(PROFILE))
    assert [editor.identity for editor in listed.editors] == ["sentence", "picking"]
    assert [editor.identity for editor in listed.unloadable] == ["broken"]


def test_without_a_profile_only_the_editors_for_every_robot_are_listed(
    editor_answerer,
):
    listed = editors_listed(editor_answerer(None))
    assert [editor.identity for editor in listed.editors] == ["sentence"]


def test_an_editor_serves_its_browser_files_and_nothing_outside(editor_answerer):
    answerer = editor_answerer(PROFILE)
    module = editors_listed(answerer).editors[1].module
    answer = send(answerer, HttpMethod.GET, module)
    assert answer.status == 200
    assert b"openGoalEditor" in answer.body
    outside = send(
        answerer,
        HttpMethod.GET,
        f"{GoalEditorRoute.EDITOR}picking/files/../goal_editors.py",
    )
    assert outside.status in (403, 404)


def test_an_editor_that_does_not_suit_the_profile_is_not_served(editor_answerer):
    answerer = editor_answerer(None)
    answer = send(
        answerer, HttpMethod.GET, f"{GoalEditorRoute.EDITOR}picking/files/editor.js"
    )
    assert answer.status == 404


def test_the_generator_turns_the_goal_into_a_plan_from_the_given_one(
    editor_answerer, read_plan
):
    start = read_plan("milk_to_table.json")
    answer = send(
        editor_answerer(PROFILE),
        HttpMethod.POST,
        f"{GoalEditorRoute.EDITOR}picking/{GoalEditorPath.GENERATE}",
        generation(start, ["milk"]),
    )
    assert answer.status == 200
    generated = GeneratedPlan.from_json(json.loads(answer.body))
    assert [step.identifier for step in generated.plan.robots[0].steps] == ["pick_milk"]
    assert generated.plan.objects == start.objects
    assert generated.summary == ["Pick the milk"]


def test_a_goal_the_generator_refuses_is_answered_with_its_message(
    editor_answerer, read_plan
):
    answer = send(
        editor_answerer(PROFILE),
        HttpMethod.POST,
        f"{GoalEditorRoute.EDITOR}picking/{GoalEditorPath.GENERATE}",
        generation(read_plan("milk_to_table.json"), "unreachable"),
    )
    assert answer.status == UnreachableGoal("unreachable").status()
    assert json.loads(answer.body)["error"] == UnreachableGoal("unreachable").message()


def test_an_editor_answers_its_own_routes_and_refuses_others(
    editor_answerer, read_plan
):
    answerer = editor_answerer(PROFILE)
    start = read_plan("milk_to_table.json")
    answer = send(
        answerer,
        HttpMethod.POST,
        f"{GoalEditorRoute.EDITOR}picking/objects",
        generation(start, []),
    )
    assert json.loads(answer.body) == {
        "objects": [planned.identifier for planned in start.objects]
    }
    unknown = send(
        answerer, HttpMethod.POST, f"{GoalEditorRoute.EDITOR}picking/nothing", b"{}"
    )
    assert unknown.status == 404


def test_the_plugin_services_reach_a_generator(scenes, locations):
    services = PlanBuilderServices.of(
        PluginContext(catalog=scenes, locations=locations),
        {RobotProfileVariable.PROFILE: str(PROFILE)},
    )
    assert PickingGoalEditor().is_suited_to(services=services)
