"""
Moving the furniture of the profile's environment: the move checked in the twin and kept
apart from the bundle, the profile's objects and zones on a moved table moving along,
the twin, runs and validations using the moved furniture, and a reset.
"""

from __future__ import annotations

import json
import math
from http import HTTPStatus
from importlib.machinery import ModuleSpec
from pathlib import Path

import pytest

from cramera.http.messages import HttpMethod, json_body
from cramera.http.server import RequestAnswerer
from cramera.http.messages import Response
from cramera_plan_builder.demos import DemoTemplate
from cramera_plan_builder.exceptions import (
    BodyNotMovable,
    LayoutChangeWhileRunning,
)
from cramera.plugins import PluginContext
from cramera_plan_builder.goal_editors import GoalEditorLoader
from cramera_plan_builder.layouts import EnvironmentArrangements, LayoutStore
from cramera_plan_builder.plugin import PlanBuilderPlugin
from cramera_plan_builder.profiles import ConfiguredProfile
from cramera_plan_builder.services import PlanBuilderServices
from cramera_plan_builder.storage import StorageDirectory
from cramera_plan_builder.validations import PlanValidations
from cramera_plan_builder.workspace import CramModules
from cramera_protocol.environment_layout import (
    EnvironmentLayout,
    BodyCollision,
    BodyPose,
    LayoutProposal,
    LayoutSaving,
    LayoutReset,
    PlacedBody,
    Support,
)
from cramera_protocol.geometry import FloorRectangle, Pose
from cramera_protocol.goal_editors import GoalEditorRoute, GoalGeneration
from cramera_protocol.plan_builder import (
    PlanBuilderCatalog,
    PlanBuilderCatalogKey,
    PlanBuilderRoute,
    PlanBuilderTopic,
    PlanBuilderVariable,
    RunMode,
    RunRequest,
    RunStatus,
    SceneStaging,
)
from cramera_protocol.robot_profile import RobotProfileVariable
from cramera_protocol.validation import ValidationRequest

from .conftest import installed, send
from .dataset.demo_source import demo_document
from .dataset.given_workspace import DATASET
from .test_goal_editors import entry_point
from .dataset.goal_editors import SentenceGoalEditor

PROFILE_FILE = DATASET / "profile" / "furnished.json"
"""
A profile whose environment's table may be moved, with a cup on it and one on the floor.
"""

# %% fixtures


def standing(*, x: float, y: float, angle: float = 0.0) -> Pose:
    """
    :return: A pose on the floor at the point, turned about the vertical.
    """
    return Pose(x, y, 0.0, 0.0, 0.0, math.sin(angle / 2), math.cos(angle / 2))


def furnished_plugin(
    output: Path, workspace_loader, template: str = "waiting_demo.py"
) -> PlanBuilderPlugin:
    """
    :return: A plan builder of the furnished profile, whose arrangement check and
        validator are the stand-ins, whose demos are the template's and whose goal
        editor is the stand-in for every robot.
    """
    return PlanBuilderPlugin(
        goal_editors=GoalEditorLoader(
            entry_points=[entry_point("sentence", SentenceGoalEditor)]
        ),
        environment={
            PlanBuilderVariable.OUTPUT: str(output),
            RobotProfileVariable.PROFILE: str(PROFILE_FILE),
        },
        workspace=workspace_loader,
        template=DemoTemplate(DATASET / "templates" / template),
        demo_preparations=(),
        arrangements=EnvironmentArrangements(
            interpreter=str(DATASET / "arranging_interpreter.py"),
            modules=installed(),
        ),
        validations=PlanValidations(
            interpreter=str(DATASET / "validating_interpreter.py"),
            modules=installed(),
        ),
    )


@pytest.fixture
def plugin(output, workspace_loader) -> PlanBuilderPlugin:
    """
    :return: A plan builder of the furnished profile whose staged demos wait until
        they are stopped.
    """
    return furnished_plugin(output, workspace_loader)


def save(answerer: RequestAnswerer, **poses: Pose) -> Response:
    """
    :param poses: The new pose of each moved body of the lab, by its name.
    :return: The answer to saving the layout.
    """
    proposal = LayoutProposal(
        environment="lab",
        bodies=[BodyPose(body=body, pose=pose) for body, pose in poses.items()],
    )
    return send(
        answerer,
        HttpMethod.POST,
        PlanBuilderRoute.LAYOUT_SAVE,
        json.dumps(proposal.to_json()).encode(),
    )


def saving(answer: Response) -> LayoutSaving:
    """
    :return: The saving an answer reports.
    """
    assert answer.status == HTTPStatus.OK, answer.body
    return LayoutSaving.from_json(json.loads(answer.body))


def catalog(answerer: RequestAnswerer) -> PlanBuilderCatalog:
    """
    :return: The plan builder's catalog.
    """
    return PlanBuilderCatalog.from_json(
        json.loads(send(answerer, HttpMethod.GET, PlanBuilderRoute.CATALOG).body)
    )


def staged(answerer: RequestAnswerer) -> SceneStaging:
    """
    :return: The scene page's staging of the twin.
    """
    return SceneStaging.from_json(
        json.loads(send(answerer, HttpMethod.POST, PlanBuilderRoute.SCENE, b"{}").body)
    )


def moved_table() -> PlacedBody:
    """
    :return: The table moved 0.3 m along y, as the stand-in check describes it.
    """
    return PlacedBody(
        body="Table__table",
        pose=standing(x=1.0, y=0.3),
        original=standing(x=1.0, y=0.0),
        support=Support(
            area=FloorRectangle(min_x=0.5, max_x=1.5, min_y=-1.0, max_y=1.0), top=0.8
        ),
    )


# %% moving


def test_a_layout_the_twin_admits_is_kept_with_the_bundles_places_and_tops(answerer):
    saved = saving(save(answerer, Table__table=standing(x=1.0, y=0.3)))

    expected = EnvironmentLayout(environment="lab", bodies=[moved_table()])
    assert saved == LayoutSaving(layout=expected)
    assert catalog(answerer).layouts == [expected]


def test_a_kept_or_reset_layout_reaches_the_pages_that_follow_the_layouts_at_once(
    answerer, plugin
):
    signal = plugin.routes_built.layout_changes
    before = signal.generation
    save(answerer, Table__table=standing(x=1.0, y=0.3))
    assert signal.generation == before + 1
    layouts = {topic.name: topic for topic in plugin.topics()}[PlanBuilderTopic.LAYOUTS]
    assert (
        json.loads(json_body(layouts.read()))
        == json.loads(send(answerer, HttpMethod.GET, PlanBuilderRoute.CATALOG).body)[
            PlanBuilderCatalogKey.LAYOUTS
        ]
    )
    send(
        answerer,
        HttpMethod.POST,
        PlanBuilderRoute.LAYOUT_RESET,
        json.dumps(LayoutReset(environment="lab").to_json()).encode(),
    )
    assert signal.generation == before + 2


def test_a_saved_layout_replaces_the_kept_one_as_a_whole(answerer):
    save(answerer, Table__table=standing(x=1.0, y=0.3))

    saved = saving(save(answerer, Seat__chair=standing(x=2.0, y=0.0)))

    assert [placed.body for placed in saved.layout.bodies] == ["Seat__chair"]
    assert catalog(answerer).layouts == [saved.layout]


def test_a_layout_without_moved_bodies_puts_everything_back(answerer):
    save(answerer, Table__table=standing(x=1.0, y=0.3))

    saved = saving(save(answerer))

    assert saved == LayoutSaving(layout=EnvironmentLayout(environment="lab"))
    assert catalog(answerer).layouts == []


def test_a_kept_move_is_written_below_the_plan_builders_directory(answerer, locations):
    save(answerer, Table__table=standing(x=1.0, y=0.3))

    store = LayoutStore(
        directory=locations.data / StorageDirectory.BUILDER / StorageDirectory.LAYOUTS
    )
    assert store.layout("lab").bodies == [moved_table()]


def test_the_twins_objects_and_zones_on_the_moved_table_move_along(answerer):
    before = catalog(answerer)

    save(answerer, Table__table=standing(x=1.0, y=0.3))

    after = catalog(answerer)
    poses = {planned.identifier: planned.pose for planned in after.twin.objects}
    original = {planned.identifier: planned.pose for planned in before.twin.objects}
    assert poses["cup"].to_json() == pytest.approx([1.0, 0.3, 0.85, 0, 0, 0, 1])
    assert poses["floor_cup"] == original["floor_cup"]
    assert after.profile.zones[0].area.to_json() == pytest.approx(
        FloorRectangle(min_x=0.9, max_x=1.1, min_y=0.2, max_y=0.4).to_json()
    )
    [template] = [template for template in after.templates if template.plan.objects]
    assert template.plan.objects[0].pose.to_json() == pytest.approx(
        [1.0, 0.5, 0.85, 0, 0, 0, 1]
    )


def test_a_layout_with_a_body_in_the_robot_is_not_kept_and_names_the_body(answerer):
    saved = saving(
        save(
            answerer,
            Seat__chair=standing(x=2.0, y=0.0),
            Table__table=standing(x=-0.5, y=0.0),
        )
    )

    assert saved == LayoutSaving(
        layout=EnvironmentLayout(environment="lab"),
        collisions=[BodyCollision(body="Table__table", obstacles=["Tracy"])],
    )
    assert catalog(answerer).layouts == []


def test_a_body_the_profile_names_no_pattern_for_stays(answerer):
    answer = save(answerer, Wall__wall=standing(x=1.0, y=0.3))

    assert answer.status == BodyNotMovable("").status()
    assert catalog(answerer).layouts == []


def test_nothing_moves_while_a_plan_runs(serve, output, workspace_loader, plan):
    answerer = serve(furnished_plugin(output, workspace_loader, "running_demo.py"))
    started = send(
        answerer,
        HttpMethod.POST,
        PlanBuilderRoute.RUN,
        json.dumps(RunRequest(plan=plan, mode=RunMode.PERFORM).to_json()).encode(),
    )
    assert started.status == HTTPStatus.OK, started.body

    answer = save(answerer, Table__table=standing(x=1.0, y=0.3))
    send(answerer, HttpMethod.POST, PlanBuilderRoute.RUN_STOP, b"{}")

    assert answer.status == LayoutChangeWhileRunning().status()
    assert catalog(answerer).layouts == []


# %% using the layout


def test_the_staged_twin_stands_the_table_where_it_was_moved(answerer):
    save(answerer, Table__table=standing(x=1.0, y=0.3))

    staging = staged(answerer)
    send(answerer, HttpMethod.POST, PlanBuilderRoute.RUN_STOP, b"{}")

    demo = demo_document(Path(staging.run.path).read_text("utf-8"))
    assert demo.environment_layout.bodies == [moved_table()]


def test_a_staged_twin_is_staged_again_once_the_furniture_moved(answerer):
    staged(answerer)
    save(answerer, Table__table=standing(x=1.0, y=0.3))

    staging = staged(answerer)
    send(answerer, HttpMethod.POST, PlanBuilderRoute.RUN_STOP, b"{}")

    demo = demo_document(Path(staging.run.path).read_text("utf-8"))
    assert demo.environment_layout.bodies == [moved_table()]


def running_demo(answerer: RequestAnswerer):
    """
    :return: The demo the plan builder runs now, after stopping it.
    """
    status = RunStatus.from_json(
        json.loads(send(answerer, HttpMethod.GET, PlanBuilderRoute.RUN).body)
    )
    send(answerer, HttpMethod.POST, PlanBuilderRoute.RUN_STOP, b"{}")
    return status, demo_document(Path(status.path).read_text("utf-8"))


def test_the_staged_twin_is_staged_anew_as_soon_as_the_layout_is_kept(answerer):
    """
    The plan builder's live view follows the staged twin: once the table moved, the
    twin's cup stands on it there, not in the air where the table stood.
    """
    staged(answerer)

    save(answerer, Table__table=standing(x=1.0, y=0.3))

    status, demo = running_demo(answerer)
    assert status.mode is RunMode.STAGE
    assert demo.environment_layout.bodies == [moved_table()]
    poses = {planned.identifier: planned.pose for planned in demo.plan.objects}
    assert poses["cup"].to_json() == pytest.approx([1.0, 0.3, 0.85, 0, 0, 0, 1])


def test_the_staged_twin_is_staged_anew_once_the_layout_is_reset(answerer):
    save(answerer, Table__table=standing(x=1.0, y=0.3))
    staged(answerer)

    send(
        answerer,
        HttpMethod.POST,
        PlanBuilderRoute.LAYOUT_RESET,
        json.dumps(LayoutReset(environment="lab").to_json()).encode(),
    )

    status, demo = running_demo(answerer)
    assert status.mode is RunMode.STAGE
    assert demo.environment_layout is None
    poses = {planned.identifier: planned.pose for planned in demo.plan.objects}
    assert poses["cup"].to_json()[:2] == pytest.approx([1.0, 0.0])


def test_keeping_a_layout_stages_nothing_where_no_twin_is_staged(answerer):
    save(answerer, Table__table=standing(x=1.0, y=0.3))

    status = RunStatus.from_json(
        json.loads(send(answerer, HttpMethod.GET, PlanBuilderRoute.RUN).body)
    )
    assert status.mode is None or status.path is None, status


def test_a_run_of_a_plan_in_the_environment_uses_the_layout(answerer, plan):
    save(answerer, Table__table=standing(x=1.0, y=0.3))
    in_lab = catalog(answerer).twin

    started = RunStatus.from_json(
        json.loads(
            send(
                answerer,
                HttpMethod.POST,
                PlanBuilderRoute.RUN,
                json.dumps(
                    RunRequest(plan=in_lab, mode=RunMode.STAGE).to_json()
                ).encode(),
            ).body
        )
    )
    send(answerer, HttpMethod.POST, PlanBuilderRoute.RUN_STOP, b"{}")

    demo = demo_document(Path(started.path).read_text("utf-8"))
    assert demo.environment_layout.bodies == [moved_table()]


def test_a_move_takes_back_the_passed_validation(answerer, plan):
    validated = send(
        answerer,
        HttpMethod.POST,
        PlanBuilderRoute.VALIDATE,
        json.dumps(ValidationRequest(plan=plan).to_json()).encode(),
    )
    assert validated.status == HTTPStatus.OK, validated.body

    save(answerer, Table__table=standing(x=1.0, y=0.3))

    status = RunStatus.from_json(
        json.loads(send(answerer, HttpMethod.GET, PlanBuilderRoute.RUN).body)
    )
    assert status.validation_held is False


# %% goal editors


MOVED_MIDDLE = FloorRectangle(min_x=0.9, max_x=1.1, min_y=0.2, max_y=0.4)
"""
The profile's zone on the table once the table moved 0.3 m along y.
"""


def test_a_goal_editor_sees_the_zones_on_the_moved_table_where_they_now_are(
    answerer,
):
    save(answerer, Table__table=standing(x=1.0, y=0.3))
    twin = catalog(answerer).twin

    answer = send(
        answerer,
        HttpMethod.POST,
        f"{GoalEditorRoute.EDITOR}sentence/zones",
        json.dumps(GoalGeneration(goal=[], plan=twin).to_json()).encode(),
    )

    assert answer.status == HTTPStatus.OK, answer.body
    [zone] = json.loads(answer.body)["zones"]
    assert zone["area"] == pytest.approx(MOVED_MIDDLE.to_json())


def test_the_plugin_services_arrange_the_profile_as_the_kept_layout_says(
    scenes, locations
):
    services = PlanBuilderServices.of(
        PluginContext(catalog=scenes, locations=locations),
        {RobotProfileVariable.PROFILE: str(PROFILE_FILE)},
    )
    services.layouts.keep(EnvironmentLayout(environment="lab", bodies=[moved_table()]))

    arranged = services.arranged()

    assert arranged.profile.profile.zones[0].area.to_json() == pytest.approx(
        MOVED_MIDDLE.to_json()
    )
    [cup] = [o for o in arranged.profile.scene.objects if o.identifier == "cup"]
    assert cup.pose.to_json() == pytest.approx([1.0, 0.3, 0.85, 0, 0, 0, 1])
    assert services.environment_layout("lab").bodies == [moved_table()]
    assert services.profile.profile.zones[0].area.min_y == pytest.approx(-0.1)


def test_plugin_services_without_a_kept_layout_are_as_configured(scenes, locations):
    services = PlanBuilderServices.of(
        PluginContext(catalog=scenes, locations=locations),
        {RobotProfileVariable.PROFILE: str(PROFILE_FILE)},
    )

    assert services.arranged() == services
    assert services.environment_layout("lab") == EnvironmentLayout(environment="lab")


# %% reset


def test_a_reset_puts_the_furniture_and_what_stands_on_it_back(answerer):
    before = catalog(answerer)
    save(answerer, Table__table=standing(x=1.0, y=0.3))

    answer = send(
        answerer,
        HttpMethod.POST,
        PlanBuilderRoute.LAYOUT_RESET,
        json.dumps(LayoutReset(environment="lab").to_json()).encode(),
    )

    assert answer.status == HTTPStatus.OK, answer.body
    after = catalog(answerer)
    assert after.layouts == []
    assert after.twin == before.twin


# %% profile


def test_a_profile_arranged_without_moved_bodies_is_unchanged():
    configured = ConfiguredProfile.of_file(PROFILE_FILE)
    assert configured.arranged(EnvironmentLayout(environment="lab")) == configured
