"""
Checking a proposed layout of an environment before it is kept: the bridge stands every
moved body at its new pose in the twin at once and names, for each, everything it then
runs into that it did not touch before.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from cramera_protocol.document import JsonDocument, document_field
from cramera_protocol.environment_layout import BodyPose, Support
from cramera_protocol.geometry import Pose
from cramera_protocol.plan_builder import DemoDocument

# %% orders


class ArrangementOrderKey(StrEnum):
    """
    The keys of a layout the bridge checks.
    """

    DEMO = "demo"
    """
    The twin the bodies are moved in.
    """

    BODIES = "bodies"
    """
    The moved bodies at their new poses.
    """


@dataclass(kw_only=True)
class ArrangementOrder(JsonDocument):
    """
    A proposed layout the bridge checks: the demo's world as its kept layout has it, and
    every body of the proposal at its new pose.
    """

    demo: DemoDocument = document_field(ArrangementOrderKey.DEMO)
    """
    The twin, its environment laid out as kept, with its robots and objects.
    """

    bodies: list[BodyPose] = document_field(
        ArrangementOrderKey.BODIES, default_factory=list
    )
    """
    Every body that stands elsewhere than the bundle places it, at its new pose.
    """


# %% answers


class CheckedBodyKey(StrEnum):
    """
    The keys of a checked body.
    """

    BODY = "body"
    """
    The body.
    """

    ORIGINAL = "original"
    """
    Where the bundle places it.
    """

    SUPPORT = "support"
    """
    Its top where the bundle places it.
    """

    OBSTACLES = "obstacles"
    """
    What it runs into.
    """


@dataclass(kw_only=True)
class CheckedBody(JsonDocument):
    """
    A body of a proposed layout, as the bridge found it.
    """

    body: str = document_field(CheckedBodyKey.BODY)
    """
    The body's link name.
    """

    original: Pose = document_field(CheckedBodyKey.ORIGINAL)
    """
    Where the environment bundle places the body's frame, in world coordinates.
    """

    support: Support | None = document_field(CheckedBodyKey.SUPPORT, default=None)
    """
    The body's top where the bundle places it, or None for a body without collision
    geometry.
    """

    obstacles: list[str] = document_field(
        CheckedBodyKey.OBSTACLES, default_factory=list
    )
    """
    What the body runs into at its new pose and did not touch where it stood, each once,
    a robot by its plan identity, an object by its identity, another body by its name.
    """


class ArrangementCheckKey(StrEnum):
    """
    The keys of a checked layout.
    """

    BODIES = "bodies"
    """
    The checked bodies.
    """


@dataclass(kw_only=True)
class ArrangementCheck(JsonDocument):
    """
    How a proposed layout was checked: kept only when no body runs into anything.
    """

    bodies: list[CheckedBody] = document_field(
        ArrangementCheckKey.BODIES, default_factory=list
    )
    """
    Every body of the order, in its order.
    """
