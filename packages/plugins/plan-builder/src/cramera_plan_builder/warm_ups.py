"""
The processes the plan builder starts ahead for later requests, such as the validator of
the first validation and the interpreter of the next demo, each import CRAM and build
worlds for half a minute or more.

Started together with the deployment's twin, they took the processors the twin needs to
be shown. They wait until the warm-ups are released: once the twin is shown, once a
request needs one, or at a deadline at the latest.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass, field

from typing_extensions import Callable, List, Optional

logger = logging.getLogger(__name__)

# %% warm-ups


@dataclass
class WarmUps:
    """
    Holds back the starts of processes started ahead until it is released; read and
    released by request threads and its own watching thread.
    """

    interval: float = 0.5
    """
    How often, in seconds, a watch asks whether the twin is shown.
    """

    released: threading.Event = field(default_factory=threading.Event)
    """
    Set once the warm-ups may start.
    """

    held: List[Callable[[], None]] = field(default_factory=list)
    """
    The starts waiting for the release, in the order they were held.
    """

    lock: threading.Lock = field(default_factory=threading.Lock)
    """
    Guards :attr:`held`, so each start runs once.
    """

    @classmethod
    def released_now(cls) -> WarmUps:
        """
        :return: Warm-ups that start at once, for a plan builder that shows no twin.
        """
        warm_ups = cls()
        warm_ups.release()
        return warm_ups

    def is_released(self) -> bool:
        """
        :return: Whether the warm-ups may start.
        """
        return self.released.is_set()

    def when_released(self, start: Callable[[], None]) -> None:
        """
        :param start: Starts a warm-up; called now when released, else on the release.
        """
        with self.lock:
            if not self.released.is_set():
                self.held.append(start)
                return
        start()

    def release(self) -> None:
        """
        Let the warm-ups start, and start those held back; a later release does nothing.
        """
        with self.lock:
            self.released.set()
            held, self.held = self.held, []
        for start in held:
            start()

    def release_when(
        self, shown: Callable[[], bool], deadline: float
    ) -> Optional[threading.Thread]:
        """
        Release the warm-ups once the twin is shown, or after the deadline when it never
        is, so they never wait for good.

        :param shown: Whether the twin is shown, asked every :attr:`interval`.
        :param deadline: How long, in seconds, to wait at most.
        :return: The thread watching, or None when the warm-ups are released already.
        """
        if self.is_released():
            return None
        watching = threading.Thread(
            target=self.watch, args=(shown, deadline), name="warm-ups", daemon=True
        )
        watching.start()
        return watching

    def watch(self, shown: Callable[[], bool], deadline: float) -> None:
        """
        :meth:`release_when`, in the watching thread.
        """
        started = time.monotonic()
        until = started + deadline
        while not self.is_released() and time.monotonic() < until:
            if shown():
                logger.info(
                    "the twin is shown after %.1f s; the warm-ups start",
                    time.monotonic() - started,
                )
                break
            self.released.wait(self.interval)
        else:
            if not self.is_released():
                logger.info(
                    "no twin shown within %g s; the warm-ups start anyway", deadline
                )
        self.release()
