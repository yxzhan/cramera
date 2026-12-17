"""
The plan an agent works on, shared with every open plan builder page: the pages show
each plan the agent shares and follow its validations, and a page that took it shares
the person's edits back for the agent's next tool.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass, field, replace

from cramera.updates import UpdateSignal
from cramera_protocol.plan_builder import PlanDocument
from cramera_protocol.validation import SharedPlan, SharedValidation


@dataclass(eq=False)
class SharedPlans:
    """
    The shared plan, kept in memory: a restart of the plan builder forgets it.
    """

    shared: SharedPlan = field(default_factory=SharedPlan)
    """
    The plan shared last.
    """

    signal: UpdateSignal = field(default_factory=UpdateSignal)
    """
    Has the shared plan's topic read at once after it changed.
    """

    lock: threading.Lock = field(default_factory=threading.Lock)
    """
    Guards :attr:`shared`; routes run on several threads.
    """

    def current(self) -> SharedPlan:
        """
        :return: The plan shared last, with its latest validation.
        """
        with self.lock:
            return self.shared

    def share(self, posted: SharedPlan) -> SharedPlan:
        """
        :param posted: The plan, its identity and its author; its version and
            validation are ignored.
        :return: The shared plan under its new version, without a validation.
        """
        with self.lock:
            self.shared = SharedPlan(
                version=self.shared.version + 1,
                plan=posted.plan,
                identifier=posted.identifier,
                author=posted.author,
            )
            shared = self.shared
        self.signal.notify()
        return shared

    def validation_started(self, plan: PlanDocument, since: int) -> None:
        """
        :param plan: A plan whose validation starts; only the shared plan's is noted.
        :param since: The number of the validation started before it.
        """
        self.note(plan, SharedValidation(running=True, since=since))

    def validation_ended(self, plan: PlanDocument, ended: SharedValidation) -> None:
        """
        :param plan: A plan whose validation ended; only the shared plan's is noted,
            and only when its start was.
        :param ended: How it ended.
        """
        with self.lock:
            running = self.shared.validation
            if running is None or running.since != ended.since:
                return
        self.note(plan, replace(ended, running=False))

    def note(self, plan: PlanDocument, validation: SharedValidation) -> None:
        """
        :param plan: A validated plan.
        :param validation: Its validation, noted when it is the shared plan.
        """
        with self.lock:
            if self.shared.plan is None or self.shared.plan != plan:
                return
            self.shared = replace(self.shared, validation=validation)
        self.signal.notify()
