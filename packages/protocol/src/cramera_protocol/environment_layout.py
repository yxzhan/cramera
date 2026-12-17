"""
Where a person moved the furniture of an environment: each moved body's pose in the
world, with where the environment bundle places it and the top other objects stand on.

A layout belongs to one environment bundle and is kept apart from it, so the bundle
stays as it was built and a reset brings its own places back. Every pose is the pose of
the body's own frame in world coordinates, z up.
"""

from __future__ import annotations

import fnmatch
import math
from dataclasses import dataclass, field, replace
from enum import StrEnum

from cramera_protocol.document import JsonDocument, document_field
from cramera_protocol.exceptions import InvalidDocumentValue
from cramera_protocol.geometry import FloorRectangle, Pose

# %% rotations


@dataclass(frozen=True, kw_only=True)
class Rotation:
    """
    A rotation as a unit quaternion.
    """

    qx: float
    """
    The x component.
    """

    qy: float
    """
    The y component.
    """

    qz: float
    """
    The z component.
    """

    qw: float
    """
    The scalar component.
    """

    @classmethod
    def from_pose(cls, pose: Pose) -> Rotation:
        """
        :param pose: A pose.
        :return: Its orientation.
        """
        return cls(qx=pose.qx, qy=pose.qy, qz=pose.qz, qw=pose.qw)

    def inverse(self) -> Rotation:
        """
        :return: The rotation turning back by as much.
        """
        return Rotation(qx=-self.qx, qy=-self.qy, qz=-self.qz, qw=self.qw)

    def then_after(self, first: Rotation) -> Rotation:
        """
        :param first: The rotation applied first.
        :return: The rotation of applying `first`, then this one.
        """
        return Rotation(
            qx=self.qw * first.qx
            + self.qx * first.qw
            + self.qy * first.qz
            - self.qz * first.qy,
            qy=self.qw * first.qy
            - self.qx * first.qz
            + self.qy * first.qw
            + self.qz * first.qx,
            qz=self.qw * first.qz
            + self.qx * first.qy
            - self.qy * first.qx
            + self.qz * first.qw,
            qw=self.qw * first.qw
            - self.qx * first.qx
            - self.qy * first.qy
            - self.qz * first.qz,
        )

    def rotated_point(
        self, *, x: float, y: float, z: float
    ) -> tuple[float, float, float]:
        """
        :return: The point turned about the origin.
        """
        turned = self.then_after(Rotation(qx=x, qy=y, qz=z, qw=0.0)).then_after(
            self.inverse()
        )
        return turned.qx, turned.qy, turned.qz


@dataclass(frozen=True, kw_only=True)
class RigidMotion:
    """
    The motion that takes a body from one pose to another, applied to whatever moves
    along with it.
    """

    start: Pose
    """
    Where the body was.
    """

    end: Pose
    """
    Where the body is now.
    """

    def moved_pose(self, pose: Pose) -> Pose:
        """
        :param pose: A pose that moves along with the body.
        :return: The pose after the motion.
        """
        turn = Rotation.from_pose(self.end).then_after(
            Rotation.from_pose(self.start).inverse()
        )
        x, y, z = turn.rotated_point(
            x=pose.x - self.start.x, y=pose.y - self.start.y, z=pose.z - self.start.z
        )
        orientation = turn.then_after(Rotation.from_pose(pose))
        return Pose(
            x + self.end.x,
            y + self.end.y,
            z + self.end.z,
            orientation.qx,
            orientation.qy,
            orientation.qz,
            orientation.qw,
        )


# %% support


class SupportKey(StrEnum):
    """
    The keys of the top of a body other objects stand on.
    """

    AREA = "area"
    """
    The rectangle the body covers.
    """

    TOP = "top"
    """
    The height of its top.
    """


@dataclass(kw_only=True)
class Support(JsonDocument):
    """
    The top of a body where the environment bundle places it: an object standing on it
    moves along when the body is moved.
    """

    area: FloorRectangle = document_field(SupportKey.AREA)
    """
    The rectangle the body covers.
    """

    top: float = document_field(SupportKey.TOP)
    """
    The height of its top, in metres.
    """

    def holds(
        self, pose: Pose, *, below_top: float = 0.03, above_top: float = 0.5
    ) -> bool:
        """
        :param pose: An object's pose.
        :param below_top: How far below the top, in metres, the object's origin may lie.
        :param above_top: How far above the top, in metres, the object's origin may lie.
        :return: Whether the object stands on the top.
        """
        return (
            self.area.contains(x=pose.x, y=pose.y)
            and self.top - below_top <= pose.z <= self.top + above_top
        )


# %% placed bodies


class PlacedBodyKey(StrEnum):
    """
    The keys of a moved body.
    """

    BODY = "body"
    """
    The body's name.
    """

    POSE = "pose"
    """
    Where it stands now.
    """

    ORIGINAL = "original"
    """
    Where the environment bundle places it.
    """

    SUPPORT = "support"
    """
    Its top where the bundle places it.
    """


@dataclass(kw_only=True)
class PlacedBody(JsonDocument):
    """
    A body of an environment a person moved.
    """

    body: str = document_field(PlacedBodyKey.BODY)
    """
    The body's name, its link name in the environment bundle.
    """

    pose: Pose = document_field(PlacedBodyKey.POSE)
    """
    Where the body's frame stands now, in world coordinates.
    """

    original: Pose = document_field(PlacedBodyKey.ORIGINAL)
    """
    Where the environment bundle places the body's frame, in world coordinates.
    """

    support: Support | None = document_field(PlacedBodyKey.SUPPORT, default=None)
    """
    The body's top where the bundle places it, or None for a body nothing stands on.
    """

    def carried_pose(self, pose: Pose) -> Pose:
        """
        :param pose: An object's pose in the bundle's own layout.
        :return: Its pose once the body moved: moved along when it stands on the body,
            else as it was.
        """
        if self.support is None or not self.support.holds(pose):
            return pose
        return RigidMotion(start=self.original, end=self.pose).moved_pose(pose)


# %% layouts


class EnvironmentLayoutKey(StrEnum):
    """
    The keys of an environment's layout.
    """

    ENVIRONMENT = "environment"
    """
    The environment bundle's name.
    """

    BODIES = "bodies"
    """
    The moved bodies.
    """


@dataclass(kw_only=True)
class EnvironmentLayout(JsonDocument):
    """
    The bodies of an environment a person moved; every other body stands where the
    environment bundle places it.
    """

    environment: str = document_field(EnvironmentLayoutKey.ENVIRONMENT)
    """
    The environment bundle's name.
    """

    bodies: list[PlacedBody] = document_field(
        EnvironmentLayoutKey.BODIES, default_factory=list
    )
    """
    The moved bodies, each once, in the order they were first moved.
    """

    def placed_body(self, body: str) -> PlacedBody | None:
        """
        :param body: A body's name.
        :return: Where it was moved, or None when it stands where the bundle places it.
        """
        return next((placed for placed in self.bodies if placed.body == body), None)

    def including(self, placed: PlacedBody) -> EnvironmentLayout:
        """
        :param placed: A body at its new pose.
        :return: This layout with the body there, in its first place when it was moved
            before.
        """
        bodies = [
            placed if existing.body == placed.body else existing
            for existing in self.bodies
        ]
        if self.placed_body(placed.body) is None:
            bodies.append(placed)
        return replace(self, bodies=bodies)

    def carried_pose(self, pose: Pose) -> Pose:
        """
        :param pose: An object's pose in the bundle's own layout.
        :return: Its pose in this layout: moved along with the body it stands on, if one
            moved.
        """
        for placed in self.bodies:
            carried = placed.carried_pose(pose)
            if carried is not pose:
                return carried
        return pose

    def carried_area(self, area: FloorRectangle) -> FloorRectangle:
        """
        :param area: A rectangle on a body's top in the bundle's own layout, such as a
            zone on a table.
        :return: The rectangle of the same size around its middle as
            :meth:`carried_pose` moves the middle at the top's height.
        """
        middle_x = (area.min_x + area.max_x) / 2
        middle_y = (area.min_y + area.max_y) / 2
        for placed in self.bodies:
            if placed.support is None:
                continue
            middle = Pose(middle_x, middle_y, placed.support.top, 0.0, 0.0, 0.0, 1.0)
            carried = placed.carried_pose(middle)
            if carried is middle:
                continue
            shift_x, shift_y = carried.x - middle_x, carried.y - middle_y
            return FloorRectangle(
                min_x=area.min_x + shift_x,
                max_x=area.max_x + shift_x,
                min_y=area.min_y + shift_y,
                max_y=area.max_y + shift_y,
            )
        return area


# %% movable bodies


@dataclass(frozen=True, kw_only=True)
class MovableBodies:
    """
    The bodies of an environment a person may move, named by shell-style patterns of
    their link names, such as ``Table__*``.
    """

    patterns: list[str] = field(default_factory=list)
    """
    The patterns; none makes every body fixed.
    """

    def is_movable(self, body: str) -> bool:
        """
        :param body: A body's link name, possibly behind a prefix ending in ``/``.
        :return: Whether a pattern matches its name.
        """
        name = body.rpartition("/")[2]
        return any(fnmatch.fnmatchcase(name, pattern) for pattern in self.patterns)


@dataclass(frozen=True, kw_only=True)
class BodyLabel:
    """
    How a person is told of an environment's body: by its kind, the part of its link
    name before ``__``, as a converted bundle names each body after its class.
    """

    body: str
    """
    The body's link name, possibly behind a prefix ending in ``/``.
    """

    def text(self) -> str:
        """
        :return: The kind in lower case words, such as ``electrical equipment`` for
            ``Electrical_equipment__cabinet_2``; a name without ``__`` in words whole.
        """
        name = self.body.rpartition("/")[2]
        return name.partition("__")[0].replace("_", " ").strip().lower() or name


# %% requests


class BodyPoseKey(StrEnum):
    """
    The keys of a body of an environment at a pose.
    """

    BODY = "body"
    """
    The body's name.
    """

    POSE = "pose"
    """
    Where the body is to stand.
    """


@dataclass(kw_only=True)
class BodyPose(JsonDocument):
    """
    A body of an environment and where its frame is to stand.
    """

    body: str = document_field(BodyPoseKey.BODY)
    """
    The body's link name.
    """

    pose: Pose = document_field(BodyPoseKey.POSE)
    """
    Where the body's frame is to stand, in world coordinates.
    """

    def __post_init__(self) -> None:
        if not all(math.isfinite(number) for number in self.pose.to_json()):
            raise InvalidDocumentValue(
                type(self).__name__,
                BodyPoseKey.POSE,
                self.pose.to_json(),
                "finite numbers",
            )


class LayoutProposalKey(StrEnum):
    """
    The keys of a layout a person proposes for an environment.
    """

    ENVIRONMENT = "environment"
    """
    The environment bundle's name.
    """

    BODIES = "bodies"
    """
    Every body that stands elsewhere than its bundle places it.
    """


@dataclass(kw_only=True)
class LayoutProposal(JsonDocument):
    """
    Where a person arranged an environment's furniture, to be checked and kept as a
    whole: every body it does not name stands where the bundle places it.
    """

    environment: str = document_field(LayoutProposalKey.ENVIRONMENT)
    """
    The environment bundle's name.
    """

    bodies: list[BodyPose] = document_field(
        LayoutProposalKey.BODIES, default_factory=list
    )
    """
    The moved bodies at their new poses, each once.
    """


class BodyCollisionKey(StrEnum):
    """
    The keys of a moved body that runs into something.
    """

    BODY = "body"
    """
    The body's name.
    """

    OBSTACLES = "obstacles"
    """
    What it runs into.
    """


@dataclass(kw_only=True)
class BodyCollision(JsonDocument):
    """
    A moved body of a proposed layout that runs into something it did not touch before.
    """

    body: str = document_field(BodyCollisionKey.BODY)
    """
    The body's link name.
    """

    obstacles: list[str] = document_field(
        BodyCollisionKey.OBSTACLES, default_factory=list
    )
    """
    What it runs into, each as a person is told of it, such as ``the workbench``.
    """


class LayoutSavingKey(StrEnum):
    """
    The keys of the answer to saving a proposed layout.
    """

    LAYOUT = "layout"
    """
    The environment's layout as kept now.
    """

    COLLISIONS = "collisions"
    """
    The moved bodies that run into something.
    """


@dataclass(kw_only=True)
class LayoutSaving(JsonDocument):
    """
    How saving a proposed layout went: kept when no moved body runs into anything, else
    the layout kept before stays and the collisions say why.
    """

    layout: EnvironmentLayout = document_field(LayoutSavingKey.LAYOUT)
    """
    The environment's layout as kept now.
    """

    collisions: list[BodyCollision] = document_field(
        LayoutSavingKey.COLLISIONS, default_factory=list
    )
    """
    The moved bodies that run into something, in the proposal's order; none when the
    proposal was kept.
    """


class LayoutResetKey(StrEnum):
    """
    The keys of a request putting an environment's bodies back.
    """

    ENVIRONMENT = "environment"
    """
    The environment bundle's name.
    """


@dataclass(kw_only=True)
class LayoutReset(JsonDocument):
    """
    Asks to put every body of an environment back where its bundle places it.
    """

    environment: str = document_field(LayoutResetKey.ENVIRONMENT)
    """
    The environment bundle's name.
    """
