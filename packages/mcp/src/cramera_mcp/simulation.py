"""
The only run modes an agent may start, and the check that keeps every validation, run
and stop asked through MCP off the real robot.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from cramera_protocol.plan_builder import PlanBuilderCatalog, RunMode, RunStatus
from cramera_protocol.robot_profile import ExecutorKind
from cramera_mcp.exceptions import (
    AttachedToRealRobot,
    RealRunNotStoppable,
)

# %% modes


class SimulationMode(StrEnum):
    """
    How an agent's simulation of the working plan executes; there is no member for the
    real robot, so no tool can ask for it.
    """

    NO_PHYSICS = "no_physics"
    """
    Kinematic: the plan's motions are replayed in the twin, as *Simulate (no physics)*.
    """

    PHYSICS = "physics"
    """
    In the physics simulation, as *Simulate with physics*.
    """

    @property
    def run_mode(self) -> RunMode:
        """
        The plan builder's run mode of this simulation.
        """
        match self:
            case SimulationMode.NO_PHYSICS:
                return RunMode.PERFORM
            case SimulationMode.PHYSICS:
                return RunMode.SIMULATE


# %% the check


@dataclass(kw_only=True)
class SimulationOnly:
    """
    Refuses what would reach the real robot, read from the plan builder's own catalog
    and run state: a robot profile attached to the real robot keeps its real executor,
    one in simulation has it removed.
    """

    catalog: PlanBuilderCatalog
    """
    The catalog the plan builder serves now.
    """

    def require_simulation(self) -> None:
        """
        :raises AttachedToRealRobot: When any run mode of the profile executes on the
            real robot.
        """
        profile = self.catalog.profile
        if profile is not None and ExecutorKind.REAL in profile.executors.values():
            raise AttachedToRealRobot()

    def require_simulated_run(self, status: RunStatus) -> None:
        """
        :param status: The state of the run started last.
        :raises AttachedToRealRobot: When the platform is attached to the real robot.
        :raises RealRunNotStoppable: When that run is a run on the real robot.
        """
        self.require_simulation()
        if status.mode is RunMode.ROBOT:
            raise RealRunNotStoppable()
