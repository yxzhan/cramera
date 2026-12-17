"""
Where a person moved an environment's furniture: one layout file per environment below
the plan builder's directory, apart from the bundle, and the bridge's check of a move.
"""

from __future__ import annotations

import json
import threading
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path

from cramera_plan_builder.bridge_processes import BridgeModule, BridgeProcess
from cramera_plan_builder.exceptions import ArrangementNotChecked, PlanBuilderError
from cramera_plan_builder.profiles import ConfiguredProfile
from cramera_protocol.arrangement import ArrangementCheck, ArrangementOrder
from cramera_protocol.bundle.index import SceneName
from cramera_protocol.environment_layout import EnvironmentLayout

# %% files


class LayoutFileSuffix(StrEnum):
    """
    The suffix of a layout's file.
    """

    JSON = ".json"
    """
    A layout is a JSON document.
    """


@dataclass(kw_only=True)
class LayoutStore:
    """
    The layouts of the environments, each in a file named after its bundle.
    """

    directory: Path
    """
    The directory of the layout files.
    """

    lock: threading.Lock = field(default_factory=threading.Lock)
    """
    Lets one request at a time read and write a layout.
    """

    def path(self, environment: str) -> Path:
        """
        :param environment: An environment bundle's name.
        :return: The file of its layout.
        :raises InvalidSceneName: When the name is no bundle name.
        """
        return self.directory / f"{SceneName(environment).text}{LayoutFileSuffix.JSON}"

    def layout(self, environment: str) -> EnvironmentLayout:
        """
        :param environment: An environment bundle's name.
        :return: Its layout; one without moved bodies when none was kept.
        """
        path = self.path(environment)
        if not path.is_file():
            return EnvironmentLayout(environment=environment)
        return EnvironmentLayout.from_json(json.loads(path.read_text(encoding="utf-8")))

    def keep(self, layout: EnvironmentLayout) -> None:
        """
        Write the layout; one without moved bodies removes the environment's file.

        :param layout: An environment's layout.
        """
        path = self.path(layout.environment)
        if not layout.bodies:
            path.unlink(missing_ok=True)
            return
        self.directory.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(layout.to_json(), indent=1), encoding="utf-8")

    def arranged(self, configured: ConfiguredProfile) -> ConfiguredProfile:
        """
        :param configured: The configured robot profile.
        :return: The profile with its scene's and templates' objects and its zones moved
            along with the furniture they stand on, as the kept layout of its
            environment says now.
        """
        if configured.profile is None or configured.profile.environment is None:
            return configured
        return configured.arranged(self.layout(configured.profile.environment))

    def layouts(self) -> list[EnvironmentLayout]:
        """
        :return: Every kept layout, by the environment's name.
        """
        if not self.directory.is_dir():
            return []
        return [
            EnvironmentLayout.from_json(json.loads(path.read_text(encoding="utf-8")))
            for path in sorted(self.directory.glob(f"*{LayoutFileSuffix.JSON}"))
        ]


# %% checks


@dataclass(frozen=True)
class EnvironmentArrangements(BridgeProcess):
    """
    Checks a move of an environment's body in the twin, one process per move.
    """

    @property
    def module(self) -> BridgeModule:
        return BridgeModule.ARRANGER

    def describe_failure(self, reason: str, output: str) -> PlanBuilderError:
        return ArrangementNotChecked(reason, output)

    def check(self, order: ArrangementOrder) -> ArrangementCheck:
        """
        :param order: The twin, the body and its new pose.
        :return: What the body would run into there.
        :raises CramUnavailable: Without the CRAM workspace.
        :raises ArrangementNotChecked: When the check ends without an answer.
        """
        return ArrangementCheck.from_json(self.answer(order))
