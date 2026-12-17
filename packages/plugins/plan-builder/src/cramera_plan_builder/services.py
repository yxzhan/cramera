"""
What the plan builder offers a plugin and a goal editor: its saved plans, the configured
robot profile, the object catalogue, the identifier registry, where a person moved the
environments' furniture and the page opening a plan.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from pathlib import Path

from typing_extensions import Mapping, Optional, Self

from cramera.plugins import PluginContext
from cramera_plan_builder.layouts import LayoutStore
from cramera_plan_builder.plans import PlanStore
from cramera_plan_builder.profiles import ConfiguredProfile
from cramera_plan_builder.storage import PlanBuilderStorage
from cramera_protocol.environment_layout import EnvironmentLayout
from cramera_protocol.object_library import ObjectCatalog
from cramera_protocol.plan_builder import (
    PlanBuilderFile,
    PlanBuilderName,
    PlanBuilderPageParameter,
)
from cramera_protocol.registry import Registry
from cramera_protocol.robot_profile import RobotProfileVariable
from cramera_protocol.viewer import ViewerRoute

# %% services


@dataclass(frozen=True)
class PlanBuilderServices:
    """
    What the plan builder offers a plugin.
    """

    plans: PlanStore
    """
    The plan builder's saved plans.
    """

    profile: ConfiguredProfile
    """
    The configured robot profile, which may be none.
    """

    profile_path: Optional[Path]
    """
    The robot profile's file, which its templates and simulated scene are read relative
    to, or None.
    """

    objects: ObjectCatalog
    """
    What the object libraries say about the object models.
    """

    registry: Registry
    """
    The robots and actions the installed packages declare.
    """

    layouts: Optional[LayoutStore] = None
    """
    Where a person moved each environment's furniture, as the plan builder keeps it;
    None keeps every body where its bundle places it.
    """

    @classmethod
    def of(cls, context: PluginContext, environment: Mapping[str, str]) -> Self:
        """
        :param context: What the viewer gives the plugin.
        :param environment: The process environment, which names the robot profile and
            the object libraries.
        :return: The services the plan builder of this viewer uses.
        """
        configured = environment.get(RobotProfileVariable.PROFILE)
        storage = PlanBuilderStorage.of(context.locations, environment)
        return cls(
            plans=PlanStore(storage.plans),
            profile=ConfiguredProfile.of_environment(environment),
            profile_path=None if configured is None else Path(configured).expanduser(),
            objects=ObjectCatalog.from_environment(environment),
            registry=Registry.installed(),
            layouts=LayoutStore(directory=storage.layouts),
        )

    def arranged(self) -> Self:
        """
        :return: These services with the profile's scene and template objects and its
            zones moved along with the furniture they stand on, as the kept layout of the
            profile's environment says now; the plan builder hands these to a goal
            editor at each request.
        """
        if self.layouts is None:
            return self
        return replace(self, profile=self.layouts.arranged(self.profile))

    def environment_layout(self, environment: str) -> EnvironmentLayout:
        """
        :param environment: An environment bundle's name.
        :return: Where a person moved its furniture; one without moved bodies when
            nothing moved or no layouts are kept.
        """
        if self.layouts is None:
            return EnvironmentLayout(environment=environment)
        return self.layouts.layout(environment)

    @staticmethod
    def plan_builder_page(plan: str) -> str:
        """
        :param plan: A saved plan's identity.
        :return: The address of the plan builder's page opening it.
        """
        return (
            f"{ViewerRoute.PLUGIN_FILES}{PlanBuilderName.PLUGIN}/{PlanBuilderFile.PAGE}"
            f"?{PlanBuilderPageParameter.PLAN}={plan}"
        )
