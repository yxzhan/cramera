"""
The agent's working plan and what it asks of the plan builder: every request goes to the
plan builder's own route, with the body the plan builder page sends.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace

from typing_extensions import Any, Dict, Optional

from cramera_protocol.plan_builder import (
    PlanBuilderCatalog,
    PlanBuilderFile,
    PlanBuilderName,
    PlanBuilderPageParameter,
    PlanBuilderRoute,
    PlanDocument,
    PlanList,
    PlanRecord,
    RunRequest,
    RunStatus,
)
from cramera_protocol.validation import (
    SharedPlan,
    SharedPlanAuthor,
    ValidationReport,
    ValidationRequest,
)
from cramera_protocol.viewer import ViewerRoute
from cramera_mcp.exceptions import NoWorkingPlan, UnknownTemplate
from cramera_mcp.reports import RunProgress, ValidationOutcome
from cramera_mcp.simulation import SimulationMode, SimulationOnly
from cramera_mcp.viewer import ViewerAnswer, ViewerClient

# %% session


@dataclass(kw_only=True)
class PlanBuilderSession:
    """
    One working plan, edited by agents and checked, validated, simulated and saved
    through the plan builder of a running viewer.
    """

    viewer: ViewerClient
    """
    The viewer whose plan builder serves the requests.
    """

    working_plan: Optional[PlanDocument] = None
    """
    The plan the agent works on; None until one is started, loaded or sent.
    """

    saved_identifier: Optional[str] = None
    """
    The identity the working plan was saved or opened under, so a save overwrites it;
    None for a plan not saved yet.
    """

    simulated_plan: Optional[PlanDocument] = field(default=None, repr=False)
    """
    The plan the simulation started last performs, to name its steps.
    """

    shared_version: int = 0
    """
    The version of the shared plan the working plan is: the one the agent shared last,
    or the person's edits taken last.
    """

    changed_in_page: bool = False
    """
    Whether the working plan was replaced by the person's edits in a plan builder page
    since the agent was last told.
    """

    # %% requests

    def route(self, route: str) -> str:
        """
        :param route: A route of the plan builder.
        :return: Its path below the viewer's address.
        """
        return f"{ViewerRoute.PLUGIN_API}{PlanBuilderName.PLUGIN}/{route}"

    def get(self, route: str) -> Any:
        """
        :param route: A route of the plan builder.
        :return: Its answer's body.
        :raises PlanBuilderRefusal: When it answered with an error.
        """
        return self.viewer.request(self.route(route)).accepted_body()

    def post(self, route: str, body: Any) -> ViewerAnswer:
        """
        :param route: A route of the plan builder.
        :param body: The JSON body.
        :return: The answer, an error included.
        """
        return self.viewer.request(self.route(route), body)

    def catalog(self) -> PlanBuilderCatalog:
        """
        :return: What the plan builder offers now.
        """
        return PlanBuilderCatalog.from_json(self.get(PlanBuilderRoute.CATALOG))

    def simulation_only(self) -> SimulationOnly:
        """
        :return: The check of the plan builder as it is configured now.
        """
        return SimulationOnly(catalog=self.catalog())

    # %% the working plan

    def share(self) -> None:
        """
        Show the working plan in every open plan builder page.
        """
        posted = SharedPlan(
            plan=self.working_plan,
            identifier=self.saved_identifier,
            author=SharedPlanAuthor.AGENT,
        )
        answer = self.post(PlanBuilderRoute.SHARED_PLAN, posted.to_json())
        self.shared_version = SharedPlan.from_json(answer.accepted_body()).version

    def take_page_changes(self) -> None:
        """
        Take the person's edits of the working plan in a plan builder page as the
        working plan, when they came after the agent's last share.
        """
        shared = SharedPlan.from_json(self.get(PlanBuilderRoute.SHARED_PLAN))
        if (
            shared.version <= self.shared_version
            or shared.author is not SharedPlanAuthor.PERSON
            or shared.plan is None
        ):
            return
        self.working_plan = shared.plan
        self.saved_identifier = shared.identifier
        self.shared_version = shared.version
        self.changed_in_page = True

    def plan(self) -> PlanDocument:
        """
        :return: The working plan.
        :raises NoWorkingPlan: Before one was started, loaded or sent.
        """
        if self.working_plan is None:
            raise NoWorkingPlan()
        return self.working_plan

    def start_plan(
        self, plan: PlanDocument, saved_identifier: Optional[str] = None
    ) -> PlanDocument:
        """
        :param plan: The plan the agent works on from now on.
        :param saved_identifier: The identity it is saved under, if any.
        :return: The plan.
        """
        self.working_plan = plan
        self.saved_identifier = saved_identifier
        self.share()
        return plan

    def new_plan(self, name: str, task: str) -> PlanDocument:
        """
        :param name: The plan's name.
        :param task: What the plan is to do.
        :return: A new plan as the page's *New* starts one: a copy of the site's twin,
            its robot and objects, without steps; an empty plan in the profile's
            environment without a twin.
        """
        catalog = self.catalog()
        if catalog.twin is not None:
            return self.start_plan(
                replace(
                    PlanDocument.from_json(catalog.twin.to_json()), name=name, task=task
                )
            )
        environment = None if catalog.profile is None else catalog.profile.environment
        return self.start_plan(
            PlanDocument(name=name, task=task, environment=environment)
        )

    def load_template(self, template: str) -> PlanDocument:
        """
        :param template: A template's identity.
        :return: A copy of the template's plan, now the working plan.
        :raises UnknownTemplate: When the robot profile offers no such template.
        """
        templates = self.catalog().templates
        for offered in templates:
            if offered.identifier == template:
                return self.start_plan(PlanDocument.from_json(offered.plan.to_json()))
        raise UnknownTemplate(
            template=template, offered=[t.identifier for t in templates]
        )

    def set_plan(self, document: Dict[str, Any]) -> PlanDocument:
        """
        :param document: A plan in the plan builder's JSON format.
        :return: The plan, now the working plan; a saved plan's identity is kept.
        :raises ProtocolError: When the document is no plan.
        """
        self.working_plan = PlanDocument.from_json(document)
        self.share()
        return self.working_plan

    def check(self) -> Optional[str]:
        """
        :return: Why the plan builder would refuse to run the working plan, as it
            refuses a demo of it: incomplete, beyond its limits or naming what the
            catalog lacks; None for a plan it accepts. Nothing is tried in the twin.
        """
        answer = self.post(PlanBuilderRoute.DEMO, self.plan().to_json())
        return answer.refusal().reason if answer.refused else None

    # %% validation and simulation

    def validate(self) -> ValidationOutcome:
        """
        Validate the working plan as the page's *Validate* does; a passed validation is
        recorded by the plan builder like the page's.

        :return: The outcome, with the plan builder's refusal as its one finding.
        :raises AttachedToRealRobot: When the platform is attached to the real robot.
        """
        self.simulation_only().require_simulation()
        plan = self.plan()
        answer = self.post(
            PlanBuilderRoute.VALIDATE,
            ValidationRequest(plan=plan, shared=True).to_json(),
        )
        if answer.refused:
            return ValidationOutcome.from_refusal(answer.refusal().reason)
        return ValidationOutcome.from_report(
            plan, ValidationReport.from_json(answer.body)
        )

    def simulate(self, mode: SimulationMode) -> RunProgress:
        """
        :param mode: With or without physics.
        :return: The state of the started simulation of the working plan.
        :raises AttachedToRealRobot: When the platform is attached to the real robot.
        :raises PlanBuilderRefusal: When the plan builder refused to start it.
        """
        self.simulation_only().require_simulation()
        plan = self.plan()
        request = RunRequest(plan=plan, mode=mode.run_mode)
        status = RunStatus.from_json(
            self.post(PlanBuilderRoute.RUN, request.to_json()).accepted_body()
        )
        self.simulated_plan = plan
        return RunProgress(status=status, plan=plan)

    def run_progress(self) -> RunProgress:
        """
        :return: The state of the run started last, by anyone.
        """
        return RunProgress(
            status=RunStatus.from_json(self.get(PlanBuilderRoute.RUN)),
            plan=self.simulated_plan,
        )

    def stop(self) -> RunProgress:
        """
        Stop the simulation going now, as the page's *Stop* does.

        :return: The state of the stopped run.
        :raises AttachedToRealRobot: When the platform is attached to the real robot.
        :raises RealRunNotStoppable: When the run going now is on the real robot.
        """
        self.simulation_only().require_simulated_run(self.run_progress().status)
        status = RunStatus.from_json(
            self.post(PlanBuilderRoute.RUN_STOP, {}).accepted_body()
        )
        return RunProgress(status=status, plan=self.simulated_plan)

    # %% saved plans

    def save(self) -> PlanRecord:
        """
        :return: The working plan saved, under its identity once it has one.
        :raises PlanBuilderRefusal: When the plan builder refused it.
        """
        record = PlanRecord(document=self.plan(), identifier=self.saved_identifier)
        saved = PlanRecord.from_json(
            self.post(PlanBuilderRoute.PLANS, record.to_json()).accepted_body()
        )
        self.saved_identifier = saved.identifier
        self.share()
        return saved

    def saved_plans(self) -> PlanList:
        """
        :return: The saved plans.
        """
        return PlanList.from_json(self.get(PlanBuilderRoute.PLANS))

    def open_saved(self, identifier: str) -> PlanDocument:
        """
        :param identifier: A saved plan's identity.
        :return: The saved plan, now the working plan.
        """
        record = PlanRecord.from_json(self.get(f"{PlanBuilderRoute.PLAN}{identifier}"))
        return self.start_plan(record.document, record.identifier)

    def builder_page_address(self) -> str:
        """
        :return: The plan builder page's address, for a person to open.
        """
        return (
            f"{self.viewer.url}/plugins/{PlanBuilderName.PLUGIN}/{PlanBuilderFile.PAGE}"
        )

    def page_address(self) -> Optional[str]:
        """
        :return: Where a person opens the saved working plan in the plan builder page;
            None before it was saved.
        """
        if self.saved_identifier is None:
            return None
        return f"{self.builder_page_address()}?{PlanBuilderPageParameter.PLAN}={self.saved_identifier}"
