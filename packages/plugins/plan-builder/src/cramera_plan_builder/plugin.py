"""
The plan builder as a viewer plugin: where it keeps its files, where generated demos go
and run, and the routes and browser files it adds.
"""

from __future__ import annotations

import os
import shlex
from dataclasses import dataclass, field
from enum import StrEnum
from importlib.metadata import version
from pathlib import Path

from typing_extensions import List, Mapping, Optional, Tuple

from cramera.plugins import (
    NavigationEntry,
    PageEntry,
    PluginContext,
    RouteDeclaration,
    ViewerPlugin,
)
from cramera.updates import Topic
from cramera_plan_builder.constraints import ConstraintCompiler
from cramera_plan_builder.demos import DemoDirectory, DemoTemplate
from cramera_plan_builder.plans import PlanStore
from cramera_plan_builder.profiles import ConfiguredProfile
from cramera_plan_builder.environments import EnvironmentAnnotationCache
from cramera_plan_builder.goal_editors import GoalEditorLoader, GoalEditorRoutes
from cramera_plan_builder.mirroring import PostureMirror
from cramera_plan_builder.routes import PlanBuilderRoutes
from cramera_plan_builder.runs import DEMO_PREPARATION, DemoRunner
from cramera_plan_builder.layouts import EnvironmentArrangements, LayoutStore
from cramera_plan_builder.reaches import RobotReaches
from cramera_plan_builder.scans import SceneScans
from cramera_plan_builder.services import PlanBuilderServices
from cramera_plan_builder.storage import PlanBuilderStorage
from cramera_plan_builder.thumbnails import ObjectThumbnails
from cramera_plan_builder.validations import PlanValidations
from cramera_plan_builder.warm_ups import WarmUps
from cramera_plan_builder.workspace import RobotModelFiles, WorkspaceLoader
from cramera_protocol.live import LIVE_HOST, LIVE_PORT
from cramera_protocol.plan_builder import (
    PlanBuilderFile,
    PlanBuilderLimits,
    PlanBuilderName,
    PlanBuilderVariable,
)
from cramera_protocol.robot_profile import RobotConnection
from cramera_protocol.viewer import NavigationGroup

WEB_DIRECTORY = Path(__file__).parent / "web"
"""
The plan builder's browser files.
"""

LIVE_SCHEME = "http"
"""
The scheme of the live publisher's URL.
"""

NAVIGATION_TITLE = "Plan Builder"
"""
The text of the plugin's entry in the viewer's navigation.
"""

# %% distribution


class Distribution(StrEnum):
    """
    The package the plan builder is installed from.
    """

    NAME = "cramera-plan-builder"
    """
    The distribution's name, under which its version is recorded.
    """


# %% plugin


@dataclass
class PlanBuilderPlugin(ViewerPlugin):
    """
    Composes robot plans and runs the demos generated from them.
    """

    environment: Mapping[str, str] = field(default_factory=lambda: dict(os.environ))
    """
    The process environment, which may name the demo directory and port.
    """

    limits: PlanBuilderLimits = field(default_factory=PlanBuilderLimits)
    """
    The bounds plans and demos stay within.
    """

    workspace: WorkspaceLoader = field(default_factory=WorkspaceLoader)
    """
    Reads what the CRAM workspace offers.
    """

    template: DemoTemplate = field(default_factory=DemoTemplate)
    """
    Renders a plan into its demo.
    """

    scans: SceneScans = field(default_factory=SceneScans)
    """
    Scans the scene for a plan's objects.
    """

    validations: PlanValidations = field(default_factory=PlanValidations)
    """
    Validates plans.
    """

    reaches: RobotReaches = field(default_factory=RobotReaches)
    """
    Measures what robot models reach.
    """

    arrangements: EnvironmentArrangements = field(
        default_factory=EnvironmentArrangements
    )
    """
    Checks a move of an environment's body in the twin.
    """

    mirror: PostureMirror = field(default_factory=PostureMirror)
    """
    Mirrors where the real robot stands, while the builder is attached to it.
    """

    goal_editors: GoalEditorLoader = field(default_factory=GoalEditorLoader)
    """
    Finds the installed goal editors.
    """

    warm_ups: WarmUps = field(default_factory=WarmUps)
    """
    Holds back the validator and the demo's interpreter started ahead until the
    profile's twin is shown, a request needs one, or :attr:`warm_up_deadline` passed.
    """

    demo_preparations: Tuple[str, ...] = (DEMO_PREPARATION,)
    """
    What the demo's interpreter prepared ahead does before its demo comes, each as
    ``module:function``.
    """

    warm_up_deadline: float = 120.0
    """
    How long, in seconds after the start, the warm-ups wait for the twin at most.
    """

    routes_built: Optional[PlanBuilderRoutes] = field(default=None, init=False)
    """
    The routes built last, whose staged twin the warm-ups wait for.
    """

    def name(self) -> str:
        return PlanBuilderName.PLUGIN

    def version(self) -> str:
        return version(Distribution.NAME)

    def port(self) -> int:
        """
        :return: The port started demos publish on: the configured one, else the live
            publisher's.
        """
        return int(self.environment.get(PlanBuilderVariable.PORT, LIVE_PORT))

    def routes(self, context: PluginContext) -> List[RouteDeclaration]:
        """
        :param context: What the viewer offers the plugin.
        :return: The plan builder's routes.
        """
        storage = PlanBuilderStorage.of(context.locations, self.environment)
        profile = ConfiguredProfile.of_environment(self.environment)
        demos = DemoDirectory(
            storage.demos,
            command_prefix=tuple(
                shlex.split(self.environment.get(PlanBuilderVariable.RUN_PREFIX, ""))
            ),
        )
        port = self.port()
        if profile.connection is RobotConnection.REAL:
            self.mirror.start()
        runner = DemoRunner(
            directory=demos,
            port=port,
            log_limit=self.limits.maximum_log_bytes,
            template=self.template,
            prepared_program=DemoRunner.prepared_program_command(
                demos.interpreter, self.demo_preparations
            ),
            warm_ups=self.warm_ups,
        )
        self.warm_ups.when_released(runner.prepare_ahead)
        self.routes_built = PlanBuilderRoutes(
            scenes=context.catalog,
            local_scenes=context.locations.local_scenes,
            workspace=self.workspace,
            annotations=EnvironmentAnnotationCache(self.workspace),
            robot_files=RobotModelFiles(self.workspace, storage.robots),
            thumbnails=ObjectThumbnails(
                workspace=self.workspace, cache=storage.thumbnails
            ),
            plans=PlanStore(storage.plans),
            compiler=ConstraintCompiler.of_file(
                camera_mount=profile.camera_mount(),
                sentences=profile.constraint_sentences(),
            ),
            demos=demos,
            runner=runner,
            limits=self.limits,
            live_url=f"{LIVE_SCHEME}://{LIVE_HOST}:{port}",
            template=self.template,
            configured_profile=profile,
            layout_store=LayoutStore(directory=storage.layouts),
            arrangements=self.arrangements,
            scans=self.scans,
            validations=self.validations,
            reaches=self.reaches,
            mirror=self.mirror,
            warm_ups=self.warm_ups,
        )
        return (
            self.routes_built.declarations()
            + GoalEditorRoutes(
                editors=self.goal_editors.load(),
                services=PlanBuilderServices.of(context, self.environment),
            ).declarations()
        )

    def topics(self) -> List[Topic]:
        """
        :return: The run's state, the real robot's posture and the kept layouts, once
            the routes are built.
        """
        return [] if self.routes_built is None else self.routes_built.topics()

    def start(self) -> None:
        """
        Read the CRAM workspace in the background, so the first catalog request does not
        wait for CRAM's import; with a robot profile, start the validator of the first
        validation ahead, expecting the profile's first template, once the warm-ups are
        released: once the profile's twin is shown, a request needs one, or at the
        deadline. Without a twin to show they are released at once.
        """
        self.workspace.preload()
        profile = ConfiguredProfile.of_environment(self.environment)
        if profile.profile is not None:
            expected = profile.expected_validation_order()
            self.warm_ups.when_released(lambda: self.validations.prepare(expected))
            if profile.profile.movable_bodies:
                self.warm_ups.when_released(self.arrangements.prepare)
        if profile.twin() is None or self.routes_built is None:
            self.warm_ups.release()
            return
        self.warm_ups.release_when(self.routes_built.twin_shown, self.warm_up_deadline)

    def close(self) -> None:
        """
        End the posture mirror, the validator and the demo's interpreter started ahead.
        """
        self.mirror.close()
        self.validations.close()
        self.arrangements.close()
        if self.routes_built is not None:
            self.routes_built.runner.end_prepared()

    def web_directory(self) -> Optional[Path]:
        return WEB_DIRECTORY

    def module(self) -> Optional[str]:
        return PlanBuilderFile.MODULE

    def navigation(self) -> Optional[NavigationEntry]:
        return PageEntry(
            NAVIGATION_TITLE, NavigationGroup.BUILDER, PlanBuilderFile.PAGE.value
        )
