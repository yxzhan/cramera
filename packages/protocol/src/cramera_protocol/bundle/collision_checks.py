"""
The collision checks of a run: which body pairs were checked, how far apart they were
and how that compares to the collision rule of each pair.

A recording keeps them in
``collision_checks.json``; a live publisher serves the newest ones.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from typing_extensions import List, Tuple

from cramera_protocol.document import JsonDocument, document_field
from cramera_protocol.geometry import Vector3

# %% classification


class CollisionProximity(StrEnum):
    """
    How close the bodies of a checked pair are, compared with the distances of the
    collision rule of the pair.
    """

    VIOLATED = "violated"
    """
    Closer than the distance the rule counts as violated.
    """

    BUFFER_ZONE = "buffer_zone"
    """
    Within the rule's buffer zone, but not violating it.
    """

    CLEAR = "clear"
    """
    Further apart than the rule's buffer zone.
    """


# %% pairs


class CollisionPairKey(StrEnum):
    """
    The keys of one checked body pair.
    """

    BODIES = "bodies"
    """
    The keys of both bodies.
    """

    NAMES = "names"
    """
    The names of both bodies.
    """

    VIOLATED_DISTANCE = "violatedDistance"
    """
    The distance below which the pair's rule is violated.
    """

    BUFFER_ZONE_DISTANCE = "bufferZoneDistance"
    """
    The distance below which the pair is within the rule's buffer zone.
    """


@dataclass(kw_only=True)
class CollisionPair(JsonDocument):
    """
    Two bodies checked against each other under one collision rule.
    """

    bodies: List[str] = document_field(CollisionPairKey.BODIES)
    """
    The keys of the two bodies, under which the viewer lights them up: a free object's
    key, or the name of a link.
    """

    names: List[str] = document_field(CollisionPairKey.NAMES)
    """
    The names of the two bodies as a label shows them, in the order of :attr:`bodies`.
    """

    violated_distance: float = document_field(CollisionPairKey.VIOLATED_DISTANCE)
    """
    The distance in metres below which the rule of the pair is violated.
    """

    buffer_zone_distance: float = document_field(CollisionPairKey.BUFFER_ZONE_DISTANCE)
    """
    The distance in metres below which the pair is within the buffer zone of its rule.
    """

    def identity(self) -> CollisionPairIdentity:
        """
        :return: What tells the pair apart from other pairs.
        """
        return CollisionPairIdentity(
            bodies=tuple(self.bodies),
            names=tuple(self.names),
            violated_distance=self.violated_distance,
            buffer_zone_distance=self.buffer_zone_distance,
        )


@dataclass(frozen=True)
class CollisionPairIdentity:
    """
    What tells two checked pairs apart: their bodies and their rule's distances, so that
    a pair is kept once.
    """

    bodies: Tuple[str, ...]
    """
    The keys of the two bodies.
    """

    names: Tuple[str, ...]
    """
    The names of the two bodies.
    """

    violated_distance: float
    """
    The distance below which the rule of the pair is violated.
    """

    buffer_zone_distance: float
    """
    The distance below which the pair is within the buffer zone of its rule.
    """


# %% checks


class CollisionCheckKey(StrEnum):
    """
    The keys of one collision check.
    """

    PAIR = "pair"
    """
    The position of the checked pair.
    """

    DISTANCE = "distance"
    """
    How far apart the bodies are.
    """

    POINTS = "points"
    """
    The closest point on each body.
    """

    PROXIMITY = "proximity"
    """
    How close the bodies are compared with their rule.
    """


@dataclass(kw_only=True)
class CollisionCheck(JsonDocument):
    """
    The closest points of one body pair at one collision check.
    """

    pair: int = document_field(CollisionCheckKey.PAIR)
    """
    The position of the pair among the pairs of the enclosing document.
    """

    distance: float = document_field(CollisionCheckKey.DISTANCE)
    """
    The distance between the two bodies in metres, negative where they penetrate.
    """

    points: List[Vector3] = document_field(CollisionCheckKey.POINTS)
    """
    The closest point on each body in world coordinates, in the order of the pair's
    bodies.
    """

    proximity: CollisionProximity = document_field(CollisionCheckKey.PROXIMITY)
    """
    How close the bodies are compared with the distances of their rule.
    """


# %% recording


class RecordedCollisionChecksKey(StrEnum):
    """
    The keys of ``collision_checks.json``.
    """

    PAIRS = "pairs"
    """
    Every pair checked during the run.
    """

    SETS = "sets"
    """
    The distinct results of collision checking.
    """

    FRAMES = "frames"
    """
    The result shown at each trajectory frame.
    """


NO_COLLISION_CHECKS = -1
"""
The position in :attr:`RecordedCollisionChecks.sets` of a frame before which no
collisions were checked.
"""


@dataclass(kw_only=True)
class RecordedCollisionChecks(JsonDocument):
    """
    The content of ``collision_checks.json``.
    """

    pairs: List[CollisionPair] = document_field(
        RecordedCollisionChecksKey.PAIRS, default_factory=list
    )
    """
    Every pair checked during the run, each with its rule once.
    """

    sets: List[List[CollisionCheck]] = document_field(
        RecordedCollisionChecksKey.SETS, default_factory=list
    )
    """
    The distinct results of collision checking, each the checks of one call, whose pairs
    are positions in :attr:`pairs`.
    """

    frames: List[int] = document_field(
        RecordedCollisionChecksKey.FRAMES, default_factory=list
    )
    """
    The position in :attr:`sets` of the newest result at each trajectory frame, or
    :data:`NO_COLLISION_CHECKS` before the first.
    """
