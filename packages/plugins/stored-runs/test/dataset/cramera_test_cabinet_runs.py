"""
A source of stored runs as a project registers it: one run opening a cabinet's drawer,
replayed in a world built from ``cabinet.urdf`` beside this module's copy in the tests.

It reaches the CRAM workspace only through cramera-bridge.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from typing_extensions import Any, List, Optional

from cramera_bridge.scenes.environment import SceneEnvironment

DRAWER = "cabinet/drawer_joint"
"""
The degree of freedom of the cabinet's drawer.
"""


@dataclass(frozen=True)
class Entry:
    identifier: str
    task: Optional[str] = None
    robot: Optional[str] = None
    environment: Optional[str] = None


@dataclass(frozen=True)
class Moment:
    simulation_time: float
    positions: List[float]


@dataclass(frozen=True)
class States:
    degree_of_freedom_names: List[str]
    moments: List[Moment]


@dataclass(frozen=True)
class Replayable:
    world: Any
    robot: Any
    states: States


class CabinetRuns:
    """
    The runs every database holds: the drawer opening in one second.
    """

    def stored_runs(self, uri: str) -> List[Entry]:
        return [Entry("1", task="open the drawer", environment="cabinet")]

    def replayable_run(self, uri: str, identifier: str) -> Replayable:
        world = SceneEnvironment.parse_model(
            Path(__file__).parent / "cabinet.urdf", prefix=""
        )
        moments = [Moment(0.0, [0.0]), Moment(0.5, [0.2]), Moment(1.0, [0.4])]
        return Replayable(world=world, robot=None, states=States([DRAWER], moments))
