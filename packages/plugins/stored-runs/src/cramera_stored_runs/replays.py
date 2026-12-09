"""
Replaying the runs the scene picker offers, off the threads that answer requests: one
replay at a time, since each builds a world with the CRAM workspace, and never two of
the same run at once.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass, field, replace

from typing_extensions import Callable, Dict, Protocol, Tuple

from cramera_protocol.stored_runs import (
    StoredRunChoice,
    StoredRunListing,
    StoredRunReplayRequest,
    StoredRunReplays,
    StoredRunReplayState,
    StoredRunReplayStatus,
)
from cramera_stored_runs.exceptions import StoredRunReplaying

REPLAY_THREAD = "cramera-stored-run-replay"
"""
The name of the threads replays run in.
"""

NO_ANSWER = "The replay stopped without an answer; the viewer's output says why."
"""
The problem of a replay that ended without the library answering how.
"""

# %% library


class RunLibrary(Protocol):
    """
    What lists and replays the runs of the configured databases: cramera-bridge's
    :class:`~cramera_bridge.stored_runs.library.StoredRunLibrary`, or a stand-in.
    """

    def listing(self) -> StoredRunListing:
        """
        :return: The runs of every configured database, or why they could not be
            listed.
        """

    def choice(self, request: StoredRunReplayRequest) -> StoredRunChoice:
        """
        :param request: A request to replay a run.
        :return: The run, as the picker offers it.
        :raises ViewerError: When no configured database holds such a run.
        """

    def replay(
        self,
        choice: StoredRunChoice,
        report: Callable[[StoredRunReplayStatus], None],
    ) -> StoredRunReplayStatus:
        """
        :param choice: A run, as :meth:`choice` returned it.
        :param report: Told how far the replay is whenever that changes.
        :return: How the replay ended.
        """


# %% replays


def in_a_thread(work: Callable[[], None]) -> None:
    """
    :param work: A replay; it runs in a daemon thread of its own, so a replay that
        still builds its world does not keep the viewer from ending.
    """
    threading.Thread(target=work, name=REPLAY_THREAD, daemon=True).start()


ReplayKey = Tuple[str, str]
"""
A replay's run: its database, as a listing shows it, and its identifier.
"""


def key_of(status: StoredRunReplayStatus) -> ReplayKey:
    """
    :param status: The state of a replay.
    :return: Its run.
    """
    return status.database, status.run


@dataclass
class StoredRunReplayer:
    """
    Replays the runs pages ask for and keeps how far each replay is.
    """

    library: RunLibrary
    """
    Lists and replays the runs.
    """

    holds: Callable[[str], bool]
    """
    Whether a scenes directory of the viewer holds a bundle of a name, so a run whose
    bundle it holds is replayed already.
    """

    start: Callable[[Callable[[], None]], None] = in_a_thread
    """
    Starts a replay away from the request that asked for it.
    """

    statuses: Dict[ReplayKey, StoredRunReplayStatus] = field(
        default_factory=dict, init=False
    )
    """
    The latest state of the replay of each run asked for, in the order first asked.
    """

    lock: threading.Lock = field(default_factory=threading.Lock, init=False)
    """
    Lets one thread at a time read or change :attr:`statuses`.
    """

    turn: threading.Lock = field(default_factory=threading.Lock, init=False)
    """
    Held by the replay that runs; the others wait for it.
    """

    def replays(self) -> StoredRunReplays:
        """
        :return: The latest state of the replay of each run asked for.
        """
        with self.lock:
            return StoredRunReplays(replays=list(self.statuses.values()))

    def replay(self, request: StoredRunReplayRequest) -> StoredRunReplayStatus:
        """
        Start the replay of a run, which waits for the replay that runs, if any.

        :param request: The run.
        :return: The replay's state: replayed at once where its bundle exists, else
            waiting.
        :raises StoredRunReplaying: When the run's replay has not ended yet.
        :raises ViewerError: When no configured database holds such a run.
        """
        choice = self.library.choice(request)
        waiting = StoredRunReplayStatus(
            database=choice.database,
            run=choice.identifier,
            scene=choice.scene,
            state=StoredRunReplayState.WAITING,
        )
        with self.lock:
            current = self.statuses.get(key_of(waiting))
            if current is not None and not current.state.ended:
                raise StoredRunReplaying(choice.task)
            if self.holds(choice.scene):
                status = replace(waiting, state=StoredRunReplayState.REPLAYED)
                self.statuses[key_of(status)] = status
                return status
            self.statuses[key_of(waiting)] = waiting
        self.start(lambda: self.perform(choice, waiting))
        return waiting

    def perform(self, choice: StoredRunChoice, waiting: StoredRunReplayStatus) -> None:
        """
        Replay a run once no other replay runs; a replay that ends without the library's
        answer has failed.

        :param choice: The run.
        :param waiting: The replay's state until it starts.
        """
        ended = replace(waiting, state=StoredRunReplayState.FAILED, problem=NO_ANSWER)
        try:
            with self.turn:
                ended = self.library.replay(choice, self.update)
        finally:
            self.update(ended)

    def update(self, status: StoredRunReplayStatus) -> None:
        """
        :param status: The latest state of a replay.
        """
        with self.lock:
            self.statuses[key_of(status)] = status
