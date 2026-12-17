"""
Where the plan builder keeps its files, below cramera's data directory.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path

from typing_extensions import Mapping

from cramera.locations import DataLocations
from cramera_protocol.plan_builder import PlanBuilderVariable

# %% storage


class StorageDirectory(StrEnum):
    """
    The directories the plan builder writes, below cramera's data directory.
    """

    BUILDER = "plan-builder"
    """
    The plan builder's own directory.
    """

    PLANS = "plans"
    """
    The saved plans, below :attr:`BUILDER`.
    """

    DEMOS = "demos"
    """
    The generated demos, below :attr:`BUILDER`, unless the environment names another
    directory.
    """

    ROBOTS = "robots"
    """
    The robots' model descriptions the 3D view loads, below :attr:`BUILDER`.
    """

    LAYOUTS = "environment-layouts"
    """
    Where a person moved each environment's furniture, below :attr:`BUILDER`.
    """

    THUMBNAILS = "object-thumbnails"
    """
    The object models' pictures the builder page rendered, below :attr:`BUILDER`; a
    cache, which may be deleted.
    """


@dataclass(frozen=True)
class PlanBuilderStorage:
    """
    Where the plan builder keeps plans and writes demos, apart from every CRAM checkout.
    """

    directory: Path
    """
    The plan builder's directory.
    """

    demos: Path
    """
    The directory generated demos are written to.
    """

    @classmethod
    def of(
        cls, locations: DataLocations, environment: Mapping[str, str]
    ) -> PlanBuilderStorage:
        """
        :param locations: Where cramera keeps its data.
        :param environment: The process environment, which may name the demo directory.
        :return: The storage below cramera's data directory.
        """
        directory = locations.data / StorageDirectory.BUILDER
        configured = environment.get(PlanBuilderVariable.OUTPUT)
        return cls(
            directory=directory,
            demos=(
                Path(configured).expanduser()
                if configured
                else directory / StorageDirectory.DEMOS
            ),
        )

    @property
    def plans(self) -> Path:
        """
        The directory of the saved plans.
        """
        return self.directory / StorageDirectory.PLANS

    @property
    def robots(self) -> Path:
        """
        The directory of the robots' model descriptions.
        """
        return self.directory / StorageDirectory.ROBOTS

    @property
    def layouts(self) -> Path:
        """
        The directory of the environments' layouts.
        """
        return self.directory / StorageDirectory.LAYOUTS

    @property
    def thumbnails(self) -> Path:
        """
        The directory of the object models' rendered pictures.
        """
        return self.directory / StorageDirectory.THUMBNAILS
