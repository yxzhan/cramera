"""
Where a person moved the furniture of an environment: the layout's document, which
bodies may move, and how the objects standing on a moved body move along.
"""

from __future__ import annotations

import math

import pytest

from cramera_protocol.arrangement import (
    ArrangementCheck,
    ArrangementOrder,
    CheckedBody,
)
from cramera_protocol.environment_layout import (
    BodyCollision,
    BodyPose,
    EnvironmentLayout,
    LayoutProposal,
    LayoutSaving,
    MovableBodies,
    PlacedBody,
    Support,
)
from cramera_protocol.exceptions import InvalidDocumentValue
from cramera_protocol.geometry import FloorRectangle, Pose
from cramera_protocol.plan_builder import (
    DemoDocument,
    PlanBuilderCatalog,
    PlanDocument,
)
from cramera_protocol.robot_profile import RobotProfile

# %% fixtures


def turned_about_z(*, x: float, y: float, z: float, angle: float) -> Pose:
    """
    :return: A pose at the point, turned about the vertical by the angle in radians.
    """
    return Pose(x, y, z, 0.0, 0.0, math.sin(angle / 2), math.cos(angle / 2))


def moved_table() -> PlacedBody:
    """
    :return: A table whose top covers 1 m by 2 m around (1, 0) at 0.8 m, moved 0.5 m
        along x and turned a quarter turn about its own frame at (0.5, -1).
    """
    return PlacedBody(
        body="Table__table_1",
        original=turned_about_z(x=0.5, y=-1.0, z=0.0, angle=0.0),
        pose=turned_about_z(x=1.0, y=-1.0, z=0.0, angle=math.pi / 2),
        support=Support(
            area=FloorRectangle(min_x=0.5, max_x=1.5, min_y=-1.0, max_y=1.0), top=0.8
        ),
    )


def assert_pose_close(pose: Pose, expected: Pose) -> None:
    """
    Assert both poses agree to a micrometre.
    """
    assert pose.to_json() == pytest.approx(expected.to_json(), abs=1e-6)


# %% documents


def test_a_layout_reads_back_as_it_was_written():
    layout = EnvironmentLayout(environment="lab", bodies=[moved_table()])
    assert EnvironmentLayout.from_json(layout.to_json()) == layout


def test_including_a_body_moved_again_replaces_its_place_and_keeps_the_order():
    chair = PlacedBody(
        body="Seat__chair",
        original=turned_about_z(x=3.0, y=0.0, z=0.0, angle=0.0),
        pose=turned_about_z(x=3.5, y=0.0, z=0.0, angle=0.0),
    )
    layout = EnvironmentLayout(environment="lab", bodies=[moved_table(), chair])
    again = PlacedBody(
        body="Table__table_1",
        original=moved_table().original,
        pose=turned_about_z(x=2.0, y=0.0, z=0.0, angle=0.0),
    )
    included = layout.including(again)
    assert included.bodies == [again, chair]
    assert layout.placed_body("Table__table_1") == moved_table()


def test_including_a_body_moved_first_adds_it_last():
    chair = PlacedBody(
        body="Seat__chair",
        original=turned_about_z(x=3.0, y=0.0, z=0.0, angle=0.0),
        pose=turned_about_z(x=3.5, y=0.0, z=0.0, angle=0.0),
    )
    layout = EnvironmentLayout(environment="lab", bodies=[moved_table()])
    assert layout.including(chair).bodies == [moved_table(), chair]


def test_a_body_pose_that_is_not_finite_is_refused():
    with pytest.raises(InvalidDocumentValue):
        BodyPose(body="Seat__chair", pose=Pose(math.nan, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0))


def test_a_proposal_and_its_saving_read_back_as_written():
    proposal = LayoutProposal(
        environment="lab",
        bodies=[
            BodyPose(
                body="Seat__chair", pose=turned_about_z(x=1.0, y=2.0, z=0.0, angle=0.3)
            )
        ],
    )
    saving = LayoutSaving(
        layout=EnvironmentLayout(environment="lab"),
        collisions=[BodyCollision(body="Seat__chair", obstacles=["the wall"])],
    )
    assert LayoutProposal.from_json(proposal.to_json()) == proposal
    assert LayoutSaving.from_json(saving.to_json()) == saving


def test_a_demo_carries_its_environments_layout():
    layout = EnvironmentLayout(environment="lab", bodies=[moved_table()])
    demo = DemoDocument(plan=PlanDocument(name="twin"), environment_layout=layout)
    assert DemoDocument.from_json(demo.to_json()).environment_layout == layout


def test_the_catalog_lists_the_layouts():
    layout = EnvironmentLayout(environment="lab", bodies=[moved_table()])
    catalog = PlanBuilderCatalog(live_url="http://localhost:1", layouts=[layout])
    assert PlanBuilderCatalog.from_json(catalog.to_json()).layouts == [layout]


def test_an_arrangement_order_and_its_check_read_back_as_written():
    order = ArrangementOrder(
        demo=DemoDocument(plan=PlanDocument(name="twin")),
        bodies=[
            BodyPose(
                body="Seat__chair", pose=turned_about_z(x=1.0, y=2.0, z=0.0, angle=0.3)
            ),
            BodyPose(
                body="Table__table_1",
                pose=turned_about_z(x=0.5, y=0.0, z=0.0, angle=0.0),
            ),
        ],
    )
    check = ArrangementCheck(
        bodies=[
            CheckedBody(
                body="Seat__chair",
                original=turned_about_z(x=1.0, y=1.0, z=0.0, angle=0.0),
                support=moved_table().support,
                obstacles=["robot_1"],
            )
        ]
    )
    assert ArrangementOrder.from_json(order.to_json()) == order
    assert ArrangementCheck.from_json(check.to_json()) == check


# %% movable bodies


def test_only_bodies_a_pattern_names_are_movable_whatever_their_prefix():
    movable = MovableBodies(patterns=["Table__*", "Seat__*"])
    assert movable.is_movable("Table__table_1")
    assert movable.is_movable("lab/Seat__chair_2")
    assert not movable.is_movable("Wall__wall_1")
    assert not movable.is_movable("Floor__floor")


def test_a_profile_without_patterns_makes_every_body_fixed():
    profile = RobotProfile(robot="tracy", label="Tracy")
    assert not profile.movable_environment_bodies().is_movable("Table__table_1")


def test_a_profile_names_its_movable_bodies():
    profile = RobotProfile.from_json(
        {"robot": "tracy", "label": "Tracy", "movableBodies": ["Table__*"]}
    )
    assert profile.movable_environment_bodies().is_movable("Table__table_1")


# %% objects moving along


def test_an_object_standing_on_a_moved_table_moves_and_turns_with_it():
    cube = turned_about_z(x=1.0, y=0.0, z=0.825, angle=0.0)
    carried = EnvironmentLayout(environment="lab", bodies=[moved_table()]).carried_pose(
        cube
    )
    # the cube stood 0.5 m along x and 1 m along y from the table's frame; a quarter
    # turn puts it 1 m back along x and 0.5 m along y from the frame's new place
    assert_pose_close(
        carried, turned_about_z(x=0.0, y=-0.5, z=0.825, angle=math.pi / 2)
    )


def test_an_object_beside_a_moved_table_stays():
    cube = turned_about_z(x=2.0, y=0.0, z=0.825, angle=0.0)
    layout = EnvironmentLayout(environment="lab", bodies=[moved_table()])
    assert layout.carried_pose(cube) == cube


def test_an_object_on_the_floor_below_a_moved_table_stays():
    cube = turned_about_z(x=1.0, y=0.0, z=0.025, angle=0.0)
    layout = EnvironmentLayout(environment="lab", bodies=[moved_table()])
    assert layout.carried_pose(cube) == cube


def test_a_body_without_a_top_carries_nothing():
    stool = PlacedBody(
        body="Seat__stool",
        original=turned_about_z(x=1.0, y=0.0, z=0.0, angle=0.0),
        pose=turned_about_z(x=2.0, y=0.0, z=0.0, angle=0.0),
    )
    cube = turned_about_z(x=1.0, y=0.0, z=0.825, angle=0.0)
    assert (
        EnvironmentLayout(environment="lab", bodies=[stool]).carried_pose(cube) == cube
    )


def test_a_zone_on_a_moved_table_keeps_its_size_around_its_moved_middle():
    zone = FloorRectangle(min_x=0.9, max_x=1.1, min_y=-0.2, max_y=0.2)
    carried = EnvironmentLayout(environment="lab", bodies=[moved_table()]).carried_area(
        zone
    )
    assert carried.to_json() == pytest.approx(
        FloorRectangle(min_x=-0.1, max_x=0.1, min_y=-0.7, max_y=-0.3).to_json()
    )
