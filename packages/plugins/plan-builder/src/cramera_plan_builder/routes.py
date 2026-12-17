"""
The plan builder's routes: the catalog, saved plans, constraint compilation, generated
demos, validation, the demo process and the object and robot models' files.
"""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from dataclasses import dataclass, field, replace
from pathlib import Path
from urllib.parse import urlsplit

from typing_extensions import Any, List, Optional

from cramera.http.messages import HttpMethod, Request, Response
from cramera.plugins import PluginPrefixRoute, PluginRoute, RouteDeclaration
from cramera.live_relay import LiveRelay
from cramera.scenes import SceneCatalog
from cramera.updates import Topic, UpdateSignal
from cramera_plan_builder.constraints import ConstraintCompiler
from cramera_plan_builder.demos import DemoDirectory, DemoTemplate
from cramera_plan_builder.environments import (
    EnvironmentAnnotationCache,
    EnvironmentBundles,
)
from cramera_plan_builder.exceptions import (
    ContentTooLarge,
    NoTwin,
    MalformedRequestBody,
    NotAUrdfFile,
    ThumbnailNotFound,
    PlanBuilderError,
    RefusedRequest,
    PlanNotValidated,
    UnsupportedByCatalog,
    BodyNotMovable,
    LayoutChangeWhileRunning,
)
from cramera_plan_builder.layouts import EnvironmentArrangements, LayoutStore
from cramera_plan_builder.mirroring import PostureMirror
from cramera_plan_builder.plans import CatalogCheck, PlanCheck, PlanStore
from cramera_plan_builder.profiles import ConfiguredProfile
from cramera_plan_builder.reaches import RobotReaches
from cramera_plan_builder.runs import DemoRunner
from cramera_plan_builder.scans import SceneScans
from cramera_plan_builder.shared_plans import SharedPlans
from cramera_plan_builder.thumbnails import ObjectThumbnails
from cramera_plan_builder.urdf_folders import URDF_SOURCE_SUFFIXES, UrdfFolders
from cramera_plan_builder.validations import PlanValidations, ValidationGate
from cramera_plan_builder.warm_ups import WarmUps
from cramera_plan_builder.workspace import RobotModelFiles, WorkspaceLoader
from cramera_protocol.arrangement import ArrangementOrder
from cramera_protocol.detection import ScanRequest
from cramera_protocol.environment_layout import (
    BodyLabel,
    EnvironmentLayout,
    BodyCollision,
    LayoutProposal,
    LayoutSaving,
    LayoutReset,
    PlacedBody,
)
from cramera_protocol.grounding import PlanDiagnostics
from cramera_protocol.plan_builder import (
    ActionSchema,
    ObjectModelKey,
    SceneStaging,
    ConstraintText,
    DemoDocument,
    PlanBuilderCatalog,
    PlanBuilderLimits,
    PlanBuilderRoute,
    PlanBuilderTopic,
    PlanDocument,
    PlanList,
    PlanRecord,
    RobotModel,
    RunMode,
    RunRequest,
    RunState,
    RunStatus,
    SavedNames,
    UrdfEnvironment,
    UrdfFolderParameter,
    EnvironmentAnnotationsParameter,
)
from cramera_protocol.live import LiveRoute
from cramera_protocol.reach import ReachRequest, ReachRequestKey
from cramera_protocol.robot_profile import (
    ExecutorKind,
    RobotConnection,
    RobotProfileVariable,
)
from cramera_protocol.validation import (
    SharedPlan,
    SharedValidation,
    StepFailureReason,
    StepValidation,
    StepVerdict,
    ValidationCancellation,
    ValidationReport,
    ValidationRequest,
)

logger = logging.getLogger(__name__)

RUN_TOPIC_INTERVALS = (0.2, 0.5)
"""
Seconds between two reads of the run's state for the pages that follow it, while it
changes and once it rests: a step the run reports reaches the page within a fifth of a
second, and a page left open costs two reads a second of this process's own state.
"""

POSTURE_TOPIC_INTERVALS = (0.1, 1.0)
"""
Seconds between two reads of the real robot's posture, while it moves and once it rests.
"""

VALIDATION_PREVIEW_TOPIC_INTERVALS = (0.1, 0.5)
"""
Seconds between two reads of the validation's motion while steps come and once none came
for a while: a grounded step reaches the page within a tenth of a second, and a page
left open costs two reads a second of a value kept in memory.
"""

LAYOUTS_TOPIC_INTERVAL = 5.0
"""
Seconds between two reads of the kept layouts; a layout kept or reset by a route is read
at once.
"""

SHARED_PLAN_TOPIC_INTERVAL = 5.0
"""
Seconds between two reads of the shared plan; a plan shared or a validation of it noted
is read at once.
"""

TWIN_PROBE_TIMEOUT = 1.0
"""
How long, in seconds, the plan builder waits for the staged twin's publisher to answer
whether it is up.
"""

LOCAL_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
"""
Opens addresses on this computer, such as the live publisher's, directly: a web proxy
the environment names, as WSL names the Windows proxy to its distributions, cannot reach
this computer's loopback and would answer each probe with an error.
"""

# %% request bodies


@dataclass(frozen=True)
class JsonBody:
    """
    The JSON body of a request, read within a size limit.
    """

    request: Request
    """
    The request.
    """

    limit: int
    """
    How large the body may be, in bytes.
    """

    def read(self) -> Any:
        """
        The HTTP boundary is where a malformed body becomes a refusal, so this is the
        one place where the decoder's errors become the builder's.

        :return: The decoded body.
        :raises ContentTooLarge: When the body is larger than :attr:`limit`.
        :raises MalformedRequestBody: When the body is no UTF-8 JSON text.
        """
        if len(self.request.body) > self.limit:
            raise ContentTooLarge(len(self.request.body), self.limit)
        try:
            return json.loads(self.request.body.decode("utf-8"))
        except ValueError as error:
            raise MalformedRequestBody(str(error)) from error


# %% the live publisher


@dataclass
class PublisherProbe:
    """
    Whether the live publisher of the demo running now answers, asked until it did once
    for that demo: the pages read a run's live world only from then on, so a world still
    being built is not asked for each second.
    """

    published: Optional[object] = None
    """
    The running demo whose publisher answered, or None.
    """

    def answers(self, live_url: str, demo: Optional[object]) -> bool:
        """
        :param live_url: The base URL of the live publisher.
        :param demo: The running demo.
        :return: Whether its publisher answers, as it does once its world is built.
        """
        if demo is None:
            return False
        if self.published is demo:
            return True
        # A publisher that does not answer yet is still building its world; its
        # pages wait, and the warm-ups say on the console when and why they start.
        try:
            with LOCAL_OPENER.open(
                f"{live_url}{LiveRoute.INFO}", timeout=TWIN_PROBE_TIMEOUT
            ):
                pass
        except (urllib.error.URLError, OSError) as error:
            logger.debug("the demo's live publisher does not answer yet: %s", error)
            return False
        self.published = demo
        return True


# %% routes


@dataclass(frozen=True)
class PlanBuilderRoutes:
    """
    Answers the plan builder's requests.
    """

    scenes: SceneCatalog
    """
    The scenes the viewer shows, whose bundles without a robot are environments.
    """

    local_scenes: Path
    """
    The scenes directory environments loaded from a URDF are written to.
    """

    workspace: WorkspaceLoader
    """
    Reads what the CRAM workspace offers.
    """

    annotations: EnvironmentAnnotationCache
    """
    The environments' semantic annotations read so far.
    """

    robot_files: RobotModelFiles
    """
    The robots' model descriptions and their meshes.
    """

    thumbnails: ObjectThumbnails
    """
    The object models' pictures.
    """

    plans: PlanStore
    """
    The saved plans.
    """

    compiler: ConstraintCompiler
    """
    Compiles constraints written in plain language.
    """

    demos: DemoDirectory
    """
    Where generated demos are written.
    """

    runner: DemoRunner
    """
    Runs the demo of a plan.
    """

    limits: PlanBuilderLimits
    """
    The bounds plans and demos stay within.
    """

    live_url: str
    """
    Where started demos publish their world.
    """

    layout_store: Optional[LayoutStore] = None
    """
    Where a person moved each environment's furniture; None keeps no layout, so every
    body stands where its bundle places it.
    """

    template: DemoTemplate = field(default_factory=DemoTemplate)
    """
    Renders a plan into its demo.
    """

    urdf_folders: UrdfFolders = field(default_factory=UrdfFolders)
    """
    Lists the folders the URDF picker browses.
    """

    configured_profile: ConfiguredProfile = field(default_factory=ConfiguredProfile)
    """
    The robot profile new plans start from and its templates as the deployment
    configured them; none by default.
    """

    arrangements: EnvironmentArrangements = field(
        default_factory=EnvironmentArrangements
    )
    """
    Checks a move of an environment's body in the twin.
    """

    scans: SceneScans = field(default_factory=SceneScans)
    """
    Scans the scene for a plan's objects.
    """

    validations: PlanValidations = field(default_factory=PlanValidations)
    """
    Validates plans.
    """

    gate: ValidationGate = field(default_factory=ValidationGate)
    """
    The plan whose validation passed last, which alone may run where a run needs one.
    """

    reaches: RobotReaches = field(default_factory=RobotReaches)
    """
    Measures what robot models reach.
    """

    warm_ups: WarmUps = field(default_factory=WarmUps.released_now)
    """
    Holds back the processes started ahead while the twin starts; a request that needs
    one releases them.
    """

    mirror: PostureMirror = field(default_factory=PostureMirror)
    """
    Mirrors where the real robot stands, while the builder is attached to it.
    """

    publisher: PublisherProbe = field(default_factory=PublisherProbe)
    """
    Whether the running demo's live publisher answers yet.
    """

    run_changes: UpdateSignal = field(default_factory=UpdateSignal)
    """
    Has the run's topic read at once after a route started, stopped or acknowledged a
    run.
    """

    layout_changes: UpdateSignal = field(default_factory=UpdateSignal)
    """
    Has the layouts' topic read at once after a route kept or reset a layout.
    """

    shared_plans: SharedPlans = field(default_factory=SharedPlans)
    """
    The plan an agent works on, shown by the open pages.
    """

    @property
    def profile(self) -> ConfiguredProfile:
        """
        The robot profile with its scene's and templates' objects and its zones moved
        along with the furniture they stand on, as the layout of its environment says.
        """
        if self.layout_store is None:
            return self.configured_profile
        return self.layout_store.arranged(self.configured_profile)

    def declarations(self) -> List[RouteDeclaration]:
        """
        :return: The routes, below the plugin's prefix.
        """
        return [
            PluginRoute(HttpMethod.GET, PlanBuilderRoute.CATALOG, self.answer_catalog),
            PluginRoute(HttpMethod.GET, PlanBuilderRoute.POSTURE, self.answer_posture),
            PluginRoute(
                HttpMethod.POST, PlanBuilderRoute.ENVIRONMENTS, self.answer_environment
            ),
            # the listing names any folder of this machine, so other devices may not ask
            PluginRoute(
                HttpMethod.GET,
                PlanBuilderRoute.URDF_FOLDER,
                self.answer_urdf_folder,
                local_only=True,
            ),
            PluginRoute(
                HttpMethod.GET,
                PlanBuilderRoute.ENVIRONMENT_ANNOTATIONS,
                self.answer_environment_annotations,
            ),
            PluginRoute(HttpMethod.GET, PlanBuilderRoute.PLANS, self.answer_plans),
            PluginRoute(HttpMethod.POST, PlanBuilderRoute.PLANS, self.answer_save),
            PluginPrefixRoute(HttpMethod.GET, PlanBuilderRoute.PLAN, self.answer_plan),
            PluginRoute(
                HttpMethod.POST, PlanBuilderRoute.CONSTRAINT, self.answer_constraint
            ),
            PluginRoute(HttpMethod.POST, PlanBuilderRoute.DEMO, self.answer_demo),
            PluginRoute(HttpMethod.POST, PlanBuilderRoute.DEMOS, self.answer_write),
            PluginRoute(HttpMethod.GET, PlanBuilderRoute.RUN, self.answer_run_status),
            PluginRoute(HttpMethod.POST, PlanBuilderRoute.RUN, self.answer_run),
            PluginRoute(HttpMethod.POST, PlanBuilderRoute.RUN_STOP, self.answer_stop),
            PluginRoute(
                HttpMethod.POST,
                PlanBuilderRoute.RUN_ACKNOWLEDGE,
                self.answer_acknowledge,
            ),
            PluginRoute(HttpMethod.POST, PlanBuilderRoute.SCAN, self.answer_scan),
            PluginRoute(HttpMethod.POST, PlanBuilderRoute.SCENE, self.answer_scene),
            PluginRoute(
                HttpMethod.POST, PlanBuilderRoute.VALIDATE, self.answer_validate
            ),
            PluginRoute(
                HttpMethod.POST,
                PlanBuilderRoute.VALIDATE_CANCEL,
                self.answer_cancel_validation,
            ),
            PluginRoute(
                HttpMethod.GET,
                PlanBuilderRoute.VALIDATE_PREVIEW,
                self.answer_validation_preview,
            ),
            PluginRoute(HttpMethod.POST, PlanBuilderRoute.CHECK, self.answer_check),
            PluginRoute(
                HttpMethod.GET, PlanBuilderRoute.SHARED_PLAN, self.answer_shared_plan
            ),
            PluginRoute(
                HttpMethod.POST, PlanBuilderRoute.SHARED_PLAN, self.answer_share_plan
            ),
            PluginRoute(HttpMethod.POST, PlanBuilderRoute.REACH, self.answer_reach),
            PluginRoute(
                HttpMethod.POST, PlanBuilderRoute.LAYOUT_SAVE, self.answer_layout_save
            ),
            PluginRoute(
                HttpMethod.POST, PlanBuilderRoute.LAYOUT_RESET, self.answer_layout_reset
            ),
            PluginPrefixRoute(
                HttpMethod.GET, PlanBuilderRoute.OBJECT_FILES, self.answer_object_file
            ),
            PluginPrefixRoute(
                HttpMethod.GET, PlanBuilderRoute.ROBOT_FILES, self.answer_robot_file
            ),
            PluginPrefixRoute(
                HttpMethod.GET,
                PlanBuilderRoute.OBJECT_THUMBNAILS,
                self.answer_object_thumbnail,
            ),
            # a kept picture is written to this machine's disk, so other devices may not
            PluginPrefixRoute(
                HttpMethod.POST,
                PlanBuilderRoute.OBJECT_THUMBNAILS,
                self.answer_keep_object_thumbnail,
                local_only=True,
            ),
        ]

    def topics(self) -> List[Topic]:
        """
        :return: What the plan builder's pages follow in the viewer's update stream:
            the reads of the live publisher its runs publish on, named
            ``live/<route>`` below the plugin as the viewer names the default
            publisher's, the run's state, the real robot's posture, the motion of the
            validation started last, the kept layouts and the plan an agent shares.
        """
        publisher = urlsplit(self.live_url)
        live = LiveRelay(host=publisher.hostname, port=publisher.port).topics()
        return [
            *live,
            Topic(
                name=PlanBuilderTopic.RUN,
                read=lambda: self.with_validation_held(self.runner.status()),
                interval=RUN_TOPIC_INTERVALS[0],
                resting_interval=RUN_TOPIC_INTERVALS[1],
                signal=self.run_changes,
            ),
            Topic(
                name=PlanBuilderTopic.POSTURE,
                read=self.mirror.shown_posture,
                interval=POSTURE_TOPIC_INTERVALS[0],
                resting_interval=POSTURE_TOPIC_INTERVALS[1],
            ),
            Topic(
                name=PlanBuilderTopic.VALIDATION_PREVIEW,
                read=self.validations.previews.topic_value,
                interval=VALIDATION_PREVIEW_TOPIC_INTERVALS[0],
                resting_interval=VALIDATION_PREVIEW_TOPIC_INTERVALS[1],
                signal=self.validations.previews.signal,
            ),
            Topic(
                name=PlanBuilderTopic.LAYOUTS,
                read=self.layouts_json,
                interval=LAYOUTS_TOPIC_INTERVAL,
                signal=self.layout_changes,
            ),
            Topic(
                name=PlanBuilderTopic.SHARED_PLAN,
                read=self.shared_plans.current,
                interval=SHARED_PLAN_TOPIC_INTERVAL,
                signal=self.shared_plans.signal,
            ),
        ]

    def layouts_json(self) -> List[Any]:
        """
        :return: The kept layouts as JSON, as the catalog lists them.
        """
        if self.layout_store is None:
            return []
        return [layout.to_json() for layout in self.layout_store.layouts()]

    # %% catalog

    def catalog(self) -> PlanBuilderCatalog:
        """
        :return: What the builder offers: the workspace's robots, objects and actions,
            the viewer's bundles without a robot, the rules and the saved plans.
        """
        workspace = self.workspace.workspace()
        actions = workspace.action_catalog()
        return PlanBuilderCatalog(
            live_url=self.live_url,
            robots=self.robots_standing_as_profiled(workspace.robots()),
            environments=EnvironmentBundles(self.scenes).entries(),
            objects=self.thumbnails.models_with_pictures(),
            surface_types=workspace.surface_types(),
            saved_surface_types=workspace.saved_surface_types(),
            actions=actions.actions,
            failed_action_modules=actions.failed_modules,
            constraint_rules=self.compiler.offered_rules(),
            plans=self.plans.summaries(),
            limits=self.limits,
            missing=workspace.missing(),
            profile=self.profile.profile,
            templates=self.profile.templates,
            unvalidated_real_runs=self.profile.unvalidated_real_runs,
            twin=self.profile.twin(),
            layouts=[] if self.layout_store is None else self.layout_store.layouts(),
        )

    def robots_standing_as_profiled(self, robots: List[RobotModel]) -> List[RobotModel]:
        """
        :param robots: The robot models the workspace offers.
        :return: The same models, the profile's robot standing at the height the
            profile's scene or templates stand it at, where they do.
        """
        height = self.profile.standing_height
        profile = self.profile.profile
        if height is None or profile is None:
            return robots
        return [
            (
                replace(robot, standing_height=height)
                if robot.name == profile.robot
                else robot
            )
            for robot in robots
        ]

    def answer_catalog(self, request: Request) -> Response:
        """
        :param request: A request for the catalog.
        :return: The catalog.
        """
        return Response.of_json(self.catalog())

    def answer_environment(self, request: Request) -> Response:
        """
        Write a URDF or xacro file of this machine, with its meshes, as an environment
        bundle into the local scenes, where the catalog then lists it.

        :param request: A request whose body is a :class:`UrdfEnvironment`.
        :return: The written bundle's :class:`LoadedEnvironment`.
        :raises NotAUrdfFile: When the path names no URDF or xacro file.
        """
        given = UrdfEnvironment.from_json(self.body(request)).path
        source = Path(given.strip()).expanduser()
        if source.suffix not in URDF_SOURCE_SUFFIXES or not source.is_file():
            raise NotAUrdfFile(given)
        taken = {entry.name for entry in self.scenes.index().scenes}
        return Response.of_json(
            self.workspace.workspace().write_environment(
                source.resolve(), self.local_scenes, taken
            )
        )

    def answer_environment_annotations(self, request: Request) -> Response:
        """
        :param request: A request naming an environment with
            :attr:`EnvironmentAnnotationsParameter.ENVIRONMENT`.
        :return: The environment's :class:`EnvironmentAnnotations`.
        :raises UnknownScene: When no scenes directory holds the environment.
        """
        name = request.parameters().get(
            EnvironmentAnnotationsParameter.ENVIRONMENT, [""]
        )[0]
        directory = self.scenes.directory_of(name).path / name
        return Response.of_json(self.annotations.of(directory.resolve()))

    def answer_urdf_folder(self, request: Request) -> Response:
        """
        :param request: A request naming a folder with :attr:`UrdfFolderParameter.PATH`,
            or none for the home folder.
        :return: The folder's :class:`UrdfFolder`.
        """
        given = request.parameters().get(UrdfFolderParameter.PATH, [None])[0]
        return Response.of_json(self.urdf_folders.listing(given))

    def answer_object_file(self, request: Request, path: str) -> Response:
        """
        :param request: A request for an object model's file.
        :param path: The file, relative to the workspace's object directory.
        :return: The file, revalidated.
        """
        return Response.of_revalidated_file(
            self.workspace.workspace().object_file(path), request
        )

    def answer_object_thumbnail(self, request: Request, model: str) -> Response:
        """
        :param request: A request for an object model's picture.
        :param model: The model's identifier.
        :return: The picture.
        :raises ThumbnailNotFound: While the model has no picture.
        """
        picture = self.thumbnails.picture(model)
        if picture is None:
            raise ThumbnailNotFound(model)
        return Response.of_file(picture)

    def answer_keep_object_thumbnail(self, request: Request, model: str) -> Response:
        """
        :param request: A post of the PNG picture the page rendered of a model.
        :param model: The model's identifier.
        :return: The kept picture's address in the catalog's form.
        """
        kept = self.thumbnails.keep(model, request.body)
        return Response.of_json(
            {ObjectModelKey.THUMBNAIL: self.thumbnails.address(model, kept)}
        )

    def answer_robot_file(self, request: Request, path: str) -> Response:
        """
        :param request: A request for a robot model's file.
        :param path: The file: ``<robot>/<path>``.
        :return: The file, revalidated.
        """
        return Response.of_revalidated_file(self.robot_files.file(path), request)

    # %% plans

    def answer_plans(self, request: Request) -> Response:
        """
        :param request: A request for the saved plans.
        :return: The saved plans.
        """
        return Response.of_json(PlanList(plans=self.plans.summaries()))

    def answer_plan(self, request: Request, identifier: str) -> Response:
        """
        :param request: A request for one saved plan.
        :param identifier: The plan's identity.
        :return: The plan with its identity.
        """
        record = self.plans.load(identifier)
        return Response.of_json(
            replace(record, document=self.translated(record.document))
        )

    def answer_save(self, request: Request) -> Response:
        """
        Check a plan against the limits, then save it; a saved plan may still lack
        parameters a demo needs.

        :param request: A request whose body is a :class:`PlanRecord`.
        :return: The saved plan with its identity.
        """
        record = PlanRecord.from_json(self.body(request))
        record = replace(record, document=self.translated(record.document))
        PlanCheck(self.limits).check(record.document)
        return Response.of_json(self.plans.save(record))

    # %% constraints

    def answer_constraint(self, request: Request) -> Response:
        """
        :param request: A request whose body is a :class:`ConstraintText`.
        :return: The compiled constraint.
        """
        text = ConstraintText.from_json(self.body(request))
        PlanCheck(self.limits).text(PlanBuilderRoute.CONSTRAINT, text.text)
        return Response.of_json(
            self.compiler.compile(text, self.action_schema(text.step_action))
        )

    def action_schema(self, name: Optional[str]) -> Optional[ActionSchema]:
        """
        :param name: An action's class name, or None.
        :return: The schema of the workspace's action of that name, or None.
        """
        for schema in self.workspace.workspace().action_catalog().actions:
            if schema.name == name:
                return schema
        return None

    # %% demos

    def translated(self, plan: PlanDocument) -> PlanDocument:
        """
        :param plan: A plan as it was saved or sent.
        :return: The plan naming actions and robots by the catalog's identifiers; a plan
            of the planner's class names is translated through the names the catalog
            lists them as having been saved under, and a step of a profile's skill names
            the action the profile maps the skill to now.
        """
        return self.profile.resolved(
            SavedNames.of_catalog(self.catalog()).translated(plan)
        )

    def runnable(self, plan: PlanDocument) -> DemoDocument:
        """
        :param plan: A plan as a browser sent it.
        :return: What the plan's demo runs, once the plan is complete and uses only
            what the catalog offers; the catalog lists only environments the viewer
            holds, so the environment's directory is found.
        """
        plan = self.translated(plan)
        check = PlanCheck(self.limits)
        check.check(plan)
        check.complete(plan)
        CatalogCheck(self.catalog(), self.limits).check(plan)
        return self.demo_document(plan)

    def demo_document(
        self, plan: PlanDocument, layout: Optional[EnvironmentLayout] = None
    ) -> DemoDocument:
        """
        :param plan: A checked plan.
        :return: The plan with its environment's directory, found among the viewer's
            scenes, and the robot profile's zones, safety limits, how its runs in
            physics move a walking robot's base and the topics a run on the real robot
            needs for the plan's steps, and where a person moved the environment's
            furniture: as `layout` says, else as the kept layout says.
        """
        profile = self.profile.profile
        environment_directory = None
        if plan.environment is not None:
            directory = self.scenes.directory_of(plan.environment).path
            environment_directory = str((directory / plan.environment).resolve())
            if layout is None and self.layout_store is not None:
                layout = self.layout_store.layout(plan.environment)
        demo = DemoDocument(
            plan=plan,
            environment_directory=environment_directory,
            environment_layout=layout if layout is not None and layout.bodies else None,
        )
        if profile is None:
            return demo
        return replace(
            demo,
            zones=list(profile.zones),
            safety=profile.safety,
            perception=profile.perception,
            grasp_closing_axis=profile.grasp_closing_axis,
            camera_mount=profile.camera_mount,
            base_in_physics=profile.base_in_physics,
            required_topics=plan.topics_required_on_the_real_robot(
                skills=profile.skills
            ),
        )

    def answer_demo(self, request: Request) -> Response:
        """
        :param request: A request whose body is a :class:`PlanDocument`.
        :return: The demo generated from the plan, not written.
        """
        demo = self.runnable(PlanDocument.from_json(self.body(request)))
        return Response.of_json(self.template.render(demo))

    def answer_write(self, request: Request) -> Response:
        """
        :param request: A request whose body is a :class:`PlanDocument`.
        :return: Where the plan's demo was written and how to run it.
        """
        demo = self.runnable(PlanDocument.from_json(self.body(request)))
        return Response.of_json(self.demos.write(self.template.render(demo)))

    # %% runs

    def answer_run(self, request: Request) -> Response:
        """
        :param request: A request whose body is a :class:`RunRequest`.
        :return: The state of the started demo.
        :raises PlanNotValidated: When the mode needs a validated plan, the plan is not
            the one whose validation passed last and the request does not override it.
            A run on the real robot is only overridden where the deployment allows
            unvalidated real runs. A run on the real robot moves it, so the next run
            needs a new validation, unless the robot's check refused the run before
            anything moved.
        """
        self.warm_ups.release()
        run = RunRequest.from_json(self.body(request))
        demo = self.runnable(run.plan)
        if run.mode.needs_validation and not self.gate.admits(demo.plan):
            real = self.profile.moves_real_robot(run.mode)
            if not run.override_validation or (
                real and not self.profile.unvalidated_real_runs
            ):
                raise PlanNotValidated(run.mode.value, real=real)
            if real:
                logger.warning(
                    "A plan runs on the real robot without a passed validation (%s=1).",
                    RobotProfileVariable.UNVALIDATED_REAL_RUNS.value,
                )
        executor = self.profile.executor_for(run.mode)
        status = self.runner.start(
            demo,
            run.mode,
            executor,
            grounding=self.gate.grounding_for(demo.plan),
        )
        if executor is ExecutorKind.REAL:
            self.gate.close(kept_if=self.runner.current.refused_before_motion)
        self.run_changes.notify()
        return Response.of_json(self.with_validation_held(status))

    def answer_run_status(self, request: Request) -> Response:
        """
        :param request: A request for the demo's state.
        :return: The state of the demo started last.
        """
        return Response.of_json(self.with_validation_held(self.runner.status()))

    def with_validation_held(self, status: RunStatus) -> RunStatus:
        """
        :param status: The state of the demo started last.
        :return: The state, saying whether the gate holds a passed validation, which
            the page compares with its own, as a restart of the plan builder empties
            the gate, and whether the demo only stages the twin in a simulation, which
            an application around the plan builder may let end with leaving the site,
            and, while it runs, whether its live world is published yet.
        """
        running = (
            status.state is RunState.RUNNING and self.runner.running_mode() is not None
        )
        return replace(
            status,
            validation_held=self.gate.holds_validation(),
            simulated_twin=status.mode is RunMode.STAGE
            and self.profile.connection is not RobotConnection.REAL,
            published=(
                self.publisher.answers(self.live_url, self.runner.current)
                if running
                else None
            ),
        )

    def answer_posture(self, request: Request) -> Response:
        """
        :param request: A request for the real robot's posture.
        :return: The joint positions its drivers reported last and how long ago each
            arm's did; none while the builder is not attached to the real robot.
        """
        return Response.of_json(self.mirror.posture())

    def answer_stop(self, request: Request) -> Response:
        """
        :param request: A request to stop the demo.
        :return: The state of the stopped demo.
        """
        status = self.runner.stop()
        self.run_changes.notify()
        return Response.of_json(self.with_validation_held(status))

    def answer_acknowledge(self, request: Request) -> Response:
        """
        :param request: A request acknowledging the safety stop of the demo.
        :return: The state of the demo started last, its stop acknowledged.
        """
        status = self.runner.acknowledge()
        self.run_changes.notify()
        return Response.of_json(self.with_validation_held(status))

    # %% the scene page

    def answer_scene(self, request: Request) -> Response:
        """
        Show the viewer's scene page the deployment's world: the robot profile's twin,
        staged as a live scene, unless a demo runs, whose world the page follows
        instead. A staged scene moves nothing, on the real robot neither.

        :param request: A post; its body is not read.
        :return: The :class:`SceneStaging`.
        :raises NoTwin: When no robot profile is configured.
        :raises SafetyStopNotAcknowledged: While nobody acknowledged the safety stop of
            the demo started last.
        :raises RunRecordSaving: While the demo started last saves its run's record.
        """
        twin = self.profile.twin()
        if twin is None:
            raise NoTwin()
        status = self.runner.stage_unless_running(self.runnable(twin))
        self.run_changes.notify()
        return Response.of_json(
            SceneStaging(live_url=self.live_url, run=self.with_validation_held(status))
        )

    def twin_shown(self) -> bool:
        """
        :return: Whether a staged world runs and its live publisher answers, as it does
            once the world is built and shown.
        """
        if self.runner.running_mode() is not RunMode.STAGE:
            return False
        return self.publisher.answers(self.live_url, self.runner.current)

    # %% scans

    def answer_scan(self, request: Request) -> Response:
        """
        Scan the scene the plan's robot sees: the simulated scene the profile names, or
        what the robot's own perception sees. The plan's steps are not checked, since a
        scan finds the objects they may still lack.

        :param request: A request whose body is a :class:`ScanRequest`.
        :return: The :class:`SceneScan`, the plan's objects after the scan.
        :raises PlanRunning: While a demo performs a plan, or when one started while
            the scene was scanned: a scan never looks while the robot moves.
        :raises SafetyStopNotAcknowledged: While nobody acknowledged the safety stop of
            the demo started last.
        :raises RunRecordSaving: While the demo started last saves its run's record.
        """
        self.warm_ups.release()
        before = self.runner.refuse_to_validate(RefusedRequest.SCAN)
        scan = ScanRequest.from_json(self.body(request))
        plan = self.translated(scan.plan)
        PlanCheck(self.limits).check(plan)
        CatalogCheck(self.catalog(), self.limits).check_scene(plan)
        scanned = self.scans.scan(
            self.profile.scan_order(self.demo_document(plan), scan.region)
        )
        self.runner.refuse_validated(before, RefusedRequest.SCAN)
        return Response.of_json(scanned)

    # %% validation

    def answer_validate(self, request: Request) -> Response:
        """
        Validate a plan the plan builder checked: a step naming a skill the robot
        profile does not offer fails it, else every step is tried in a copy of the twin.
        The plan may run where a run needs a validated plan once it passed. A validation
        the request shares, as an agent's, is noted on the shared plan for the pages
        following it.

        :param request: A request whose body is a :class:`ValidationRequest`.
        :return: The :class:`ValidationReport`, without the grounding it passes on,
            which the gate keeps for a simulated run.
        :raises SafetyStopNotAcknowledged: While nobody acknowledged the safety stop of
            the demo started last.
        :raises RunRecordSaving: While the demo started last saves its run's record.
        :raises PlanRunning: While a demo performs a plan, or when one started while the
            plan was validated; the gate stays as it was.
        :raises ValidationCancelled: When the validation was cancelled before it ended;
            the gate stays as it was.
        """
        self.warm_ups.release()
        asked = ValidationRequest.from_json(self.body(request))
        plan = asked.plan
        since = self.validations.previews.validation
        if asked.shared:
            self.shared_plans.validation_started(plan, since)
        ended = SharedValidation(since=since, refusal="The validation stopped.")
        # User-facing (approved exception): the pages following a validation of the
        # shared plan say why it ended without a report; the refusal is raised on.
        try:
            before = self.runner.refuse_to_validate()
            demo = self.runnable(plan)
            report = self.report_unoffered_skills(
                demo.plan
            ) or self.validations.validate(self.profile.validation_order(demo))
            self.runner.refuse_validated(before)
            self.gate.record(demo.plan, report)
            shown = replace(report, grounding=None)
            ended = SharedValidation(since=since, report=shown)
        except PlanBuilderError as refusal:
            ended = SharedValidation(since=since, refusal=refusal.message())
            raise
        finally:
            self.shared_plans.validation_ended(plan, ended)
        return Response.of_json(shown)

    def answer_shared_plan(self, request: Request) -> Response:
        """
        :param request: A request for the shared plan.
        :return: The plan an agent shared last, or a person's edits of it, with its
            latest validation.
        """
        return Response.of_json(self.shared_plans.current())

    def answer_share_plan(self, request: Request) -> Response:
        """
        Share a plan with every open page.

        It only shows the plan: nothing is validated, staged or run, on the real robot neither.

        :param request: A request whose body is a :class:`SharedPlan`.
        :return: The shared plan under its new version.
        """
        posted = SharedPlan.from_json(self.body(request))
        return Response.of_json(self.shared_plans.share(posted))

    def answer_check(self, request: Request) -> Response:
        """
        Check a plan for whatever generated it, such as a goal page or a goal planner:
        the plan is validated as :meth:`answer_validate` validates it, but the check
        leaves the gate as it is, so only a validation admits a plan to a run.

        :param request: A request whose body is a :class:`ValidationRequest`.
        :return: The :class:`PlanDiagnostics`; a plan the builder refuses before trying
            a step is one diagnostic saying why.
        :raises SafetyStopNotAcknowledged: While nobody acknowledged the safety stop of
            the demo started last.
        :raises RunRecordSaving: While the demo started last saves its run's record.
        :raises PlanRunning: While a demo performs a plan, or when one started while the
            plan was checked.
        :raises ValidationCancelled: When the validation was cancelled before it ended.
        """
        plan = ValidationRequest.from_json(self.body(request)).plan
        # User-facing (approved exception): a generator iterating on its plan reads
        # why the builder refused it as a diagnostic, instead of an error answer.
        try:
            demo = self.runnable(plan)
        except PlanBuilderError as refusal:
            return Response.of_json(PlanDiagnostics.of_refusal(refusal.message()))
        before = self.runner.refuse_to_validate()
        report = self.report_unoffered_skills(demo.plan) or self.validations.validate(
            self.profile.validation_order(demo)
        )
        self.runner.refuse_validated(before)
        return Response.of_json(PlanDiagnostics.of_report(demo.plan, report))

    def answer_cancel_validation(self, request: Request) -> Response:
        """
        End the validations running now, as the plan they validate changed; each answers
        that it was cancelled and records nothing, so the gate stays as it was.

        :param request: A request to cancel the validations running now.
        :return: The :class:`ValidationCancellation`.
        """
        return Response.of_json(
            ValidationCancellation(cancelled=self.validations.cancel())
        )

    def answer_validation_preview(self, request: Request) -> Response:
        """
        :param request: A request for the motion of the validation started last.
        :return: The :class:`ValidationPreview`, as far as the validation is grounded.
        """
        return Response.of_json(self.validations.previews.read())

    def report_unoffered_skills(self, plan: PlanDocument) -> Optional[ValidationReport]:
        """
        :param plan: A checked plan.
        :return: The report failing every step of the performing robot that names a
            skill the robot profile does not offer, the others unchecked; None when
            every step's skill is offered.
        """
        unoffered = {
            step.identifier for step in self.profile.find_unoffered_steps(plan)
        }
        if not unoffered:
            return None
        return ValidationReport(
            steps=[
                (
                    StepValidation(
                        step=step.identifier,
                        verdict=StepVerdict.FAILED,
                        reason=StepFailureReason.SKILL_NOT_OFFERED,
                    )
                    if step.identifier in unoffered
                    else StepValidation(
                        step=step.identifier, verdict=StepVerdict.UNCHECKED
                    )
                )
                for step in plan.performing_robot().steps
            ]
        )

    # %% reach

    def answer_reach(self, request: Request) -> Response:
        """
        :param request: A request whose body is a :class:`ReachRequest`.
        :return: The :class:`RobotReach` of the robot model.
        :raises UnsupportedByCatalog: When the catalog offers no such robot model.
        """
        self.warm_ups.release()
        reach = ReachRequest.from_json(self.body(request))
        offered = [robot.name for robot in self.workspace.workspace().robots()]
        if reach.robot not in offered:
            raise UnsupportedByCatalog(ReachRequestKey.ROBOT, reach.robot, offered)
        return Response.of_json(self.reaches.reach(reach))

    # %% environment layouts

    def answer_layout_save(self, request: Request) -> Response:
        """
        Keep a proposed layout of the profile's environment once the twin shows that no
        moved body runs into anything it did not touch before, every moved body at its
        new pose at once; the objects standing on each move along.

        :param request: A request whose body is a :class:`LayoutProposal`.
        :return: The :class:`LayoutSaving`: the proposal kept, or the layout kept before
            with what each colliding body runs into.
        :raises NoTwin: When no robot profile is configured.
        :raises BodyNotMovable: When the profile does not let a person move a body.
        :raises LayoutChangeWhileRunning: While a plan runs.
        """
        proposal = LayoutProposal.from_json(self.body(request))
        twin = self.configured_profile.twin()
        if twin is None or self.layout_store is None:
            raise NoTwin()
        movable = self.configured_profile.profile.movable_environment_bodies()
        for body_pose in proposal.bodies:
            if proposal.environment != twin.environment or not movable.is_movable(
                body_pose.body
            ):
                raise BodyNotMovable(BodyLabel(body=body_pose.body).text())
        self.refuse_layout_change_while_running()
        self.warm_ups.release()
        store = self.layout_store
        with store.lock:
            kept = store.layout(proposal.environment)
            saved = EnvironmentLayout(environment=proposal.environment)
            if proposal.bodies:
                arranged_twin = self.configured_profile.arranged(kept).twin()
                check = self.arrangements.check(
                    ArrangementOrder(
                        demo=self.demo_document(self.translated(arranged_twin), kept),
                        bodies=proposal.bodies,
                    )
                )
                collisions = [
                    BodyCollision(
                        body=checked.body,
                        obstacles=self.obstacle_labels(
                            arranged_twin, checked.obstacles
                        ),
                    )
                    for checked in check.bodies
                    if checked.obstacles
                ]
                if collisions:
                    return Response.of_json(
                        LayoutSaving(layout=kept, collisions=collisions)
                    )
                saved.bodies = [
                    PlacedBody(
                        body=checked.body,
                        pose=body_pose.pose,
                        original=checked.original,
                        support=checked.support,
                    )
                    for checked, body_pose in zip(check.bodies, proposal.bodies)
                ]
            store.keep(saved)
        self.gate.close()
        self.layout_changes.notify()
        self.restage_twin()
        return Response.of_json(LayoutSaving(layout=saved))

    def answer_layout_reset(self, request: Request) -> Response:
        """
        Put every body of an environment back where its bundle places it.

        :param request: A request whose body is a :class:`LayoutReset`.
        :return: The environment's layout, without moved bodies.
        :raises NoTwin: When no layouts are kept.
        :raises LayoutChangeWhileRunning: While a plan runs.
        """
        reset = LayoutReset.from_json(self.body(request))
        if self.layout_store is None:
            raise NoTwin()
        self.refuse_layout_change_while_running()
        emptied = EnvironmentLayout(environment=reset.environment)
        with self.layout_store.lock:
            self.layout_store.keep(emptied)
        self.gate.close()
        self.layout_changes.notify()
        self.restage_twin()
        return Response.of_json(emptied)

    def restage_twin(self) -> None:
        """
        Stage the profile's twin anew, with its furniture and the objects on it as the
        kept layout has them now, while the twin is staged: the plan builder's live view
        and the scene page follow the staged world, which otherwise keeps its objects
        where the furniture stood.
        """
        twin = self.profile.twin()
        if twin is not None:
            self.runner.restage_if_staged(self.runnable(twin))
            self.run_changes.notify()

    def refuse_layout_change_while_running(self) -> None:
        """
        :raises LayoutChangeWhileRunning: While a demo other than a staged world runs.
        """
        if self.runner.running_mode() not in (None, RunMode.STAGE):
            raise LayoutChangeWhileRunning()

    @staticmethod
    def obstacle_labels(twin: PlanDocument, obstacles: List[str]) -> List[str]:
        """
        :param twin: The world the body was moved in.
        :param obstacles: What the arrangement check says it would run into.
        :return: Each as a person is told of it: a robot by its label, an object by
            its identity, a body of the environment by its kind.
        """
        robots = {robot.identifier: robot.label for robot in twin.robots}
        objects = {planned.identifier for planned in twin.objects}
        return [
            (
                robots[name]
                if name in robots
                else (name if name in objects else f"the {BodyLabel(body=name).text()}")
            )
            for name in obstacles
        ]

    def body(self, request: Request) -> Any:
        """
        :param request: A request with a JSON body.
        :return: The decoded body, read within the document limit.
        """
        return JsonBody(request, self.limits.maximum_document_bytes).read()
