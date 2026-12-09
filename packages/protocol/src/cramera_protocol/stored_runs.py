"""
Runs a project stored in a database of its own, as the scene picker offers them: which
runs the configured databases hold, the bundle each is replayed into, and how far a
replay is.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from typing_extensions import List, Optional

from cramera_protocol.document import JsonDocument, document_field

# %% names


class StoredRunsName(StrEnum):
    """
    The names of the stored runs plugin.
    """

    PLUGIN = "stored-runs"
    """
    The plugin's name and route segment.
    """


class StoredRunsVariable(StrEnum):
    """
    The environment variables the stored runs plugin reads.
    """

    DATABASES = "CRAMERA_STORED_RUNS"
    """
    The URIs of the databases whose runs the scene picker offers, separated by
    whitespace, which a URI never holds; without it the picker offers none.
    """

    SOURCE = "CRAMERA_STORED_RUN_SOURCE"
    """
    The name of the source that reads the databases, needed where several are installed.
    """


class StoredRunsRoute(StrEnum):
    """
    The plugin's routes, below its prefix.
    """

    RUNS = "runs"
    """
    The runs of every configured database, a :class:`StoredRunListing`.
    """

    REPLAYS = "replays"
    """
    The replays asked for since the viewer started, a :class:`StoredRunReplays`.
    """

    REPLAY = "replay"
    """
    Replays a run into a bundle, given a :class:`StoredRunReplayRequest`; answers the
    run's :class:`StoredRunReplayStatus` at once and replays in the background.
    """


class StoredRunReplayState(StrEnum):
    """
    How far the replay of a run is.
    """

    WAITING = "waiting"
    """
    The replay waits for another one to end; one replays at a time.
    """

    BUILDING = "building"
    """
    The run's source builds the world it is replayed in.
    """

    RECORDING = "recording"
    """
    The world is moved through the run, frame after frame.
    """

    WRITING = "writing"
    """
    The bundle is written and saved.
    """

    REPLAYED = "replayed"
    """
    The bundle is saved.
    """

    FAILED = "failed"
    """
    The run could not be replayed.
    """

    @property
    def ended(self) -> bool:
        """
        Whether the replay ended, replayed or failed.
        """
        return self in (StoredRunReplayState.REPLAYED, StoredRunReplayState.FAILED)


# %% listing


class StoredRunChoiceKey(StrEnum):
    """
    The keys of a stored run as the scene picker offers it.
    """

    DATABASE = "database"
    """
    The URI of the database that holds the run, without its password.
    """

    IDENTIFIER = "identifier"
    """
    How the database's source tells the run from the others.
    """

    TASK = "task"
    """
    The task label the picker offers the run under, and its bundle is saved with.
    """

    ROBOT = "robot"
    """
    The robot label.
    """

    ENVIRONMENT = "environment"
    """
    The environment label.
    """

    SCENE = "scene"
    """
    The name of the bundle the run is replayed into.
    """


@dataclass(kw_only=True)
class StoredRunChoice(JsonDocument):
    """
    A run a configured database holds, as the scene picker offers it.
    """

    database: str = document_field(StoredRunChoiceKey.DATABASE)
    """
    The URI of the database that holds the run, without its password.
    """

    identifier: str = document_field(StoredRunChoiceKey.IDENTIFIER)
    """
    How the database's source tells the run from the others.
    """

    task: str = document_field(StoredRunChoiceKey.TASK)
    """
    The task label the picker offers the run under, and its bundle is saved with; it
    names the run's identifier, so the runs of one task are told apart.
    """

    robot: Optional[str] = document_field(StoredRunChoiceKey.ROBOT, default=None)
    """
    The robot label, if the source names the robot.
    """

    environment: Optional[str] = document_field(
        StoredRunChoiceKey.ENVIRONMENT, default=None
    )
    """
    The environment label, if the source names the environment.
    """

    scene: str = document_field(StoredRunChoiceKey.SCENE)
    """
    The name of the bundle the run is replayed into; once a scenes directory holds it,
    the run was replayed.
    """


class StoredRunDatabaseKey(StrEnum):
    """
    The keys of one configured database in a listing.
    """

    DATABASE = "database"
    """
    The database's URI, without its password.
    """

    RUNS = "runs"
    """
    The runs it holds.
    """

    PROBLEM = "problem"
    """
    Why its runs could not be listed.
    """


@dataclass(kw_only=True)
class StoredRunDatabaseListing(JsonDocument):
    """
    The runs one configured database holds, or why they could not be listed.
    """

    database: str = document_field(StoredRunDatabaseKey.DATABASE)
    """
    The database's URI, without its password.
    """

    runs: List[StoredRunChoice] = document_field(
        StoredRunDatabaseKey.RUNS, default_factory=list
    )
    """
    The runs it holds, in the order its source lists them.
    """

    problem: Optional[str] = document_field(StoredRunDatabaseKey.PROBLEM, default=None)
    """
    Why its runs could not be listed, without the password of any URI; None when they
    were.
    """


class StoredRunListingKey(StrEnum):
    """
    The keys of the listing of the configured databases.
    """

    DATABASES = "databases"
    """
    The databases, in the order they are configured.
    """


@dataclass(kw_only=True)
class StoredRunListing(JsonDocument):
    """
    The runs of every configured database.
    """

    databases: List[StoredRunDatabaseListing] = document_field(
        StoredRunListingKey.DATABASES, default_factory=list
    )
    """
    The databases, in the order they are configured.
    """


# %% replays


class StoredRunReplayRequestKey(StrEnum):
    """
    The keys of a request to replay a run.
    """

    DATABASE = "database"
    """
    The URI of the database that holds the run, as the listing shows it.
    """

    RUN = "run"
    """
    The run's identifier.
    """


@dataclass(kw_only=True)
class StoredRunReplayRequest(JsonDocument):
    """
    A request to replay a run of a configured database into its bundle.
    """

    database: str = document_field(StoredRunReplayRequestKey.DATABASE)
    """
    The URI of the database that holds the run, as the listing shows it, without its
    password.
    """

    run: str = document_field(StoredRunReplayRequestKey.RUN)
    """
    The run's identifier.
    """


class StoredRunReplayStatusKey(StrEnum):
    """
    The keys of how far the replay of a run is.
    """

    DATABASE = "database"
    """
    The URI of the database that holds the run, without its password.
    """

    RUN = "run"
    """
    The run's identifier.
    """

    SCENE = "scene"
    """
    The bundle the run is replayed into.
    """

    STATE = "state"
    """
    How far the replay is.
    """

    DONE = "done"
    """
    How many frames are recorded.
    """

    TOTAL = "total"
    """
    How many frames the replay records.
    """

    PROBLEM = "problem"
    """
    Why the run could not be replayed.
    """


@dataclass(kw_only=True)
class StoredRunReplayStatus(JsonDocument):
    """
    How far the replay of a run is.
    """

    database: str = document_field(StoredRunReplayStatusKey.DATABASE)
    """
    The URI of the database that holds the run, without its password.
    """

    run: str = document_field(StoredRunReplayStatusKey.RUN)
    """
    The run's identifier.
    """

    scene: str = document_field(StoredRunReplayStatusKey.SCENE)
    """
    The bundle the run is replayed into.
    """

    state: StoredRunReplayState = document_field(StoredRunReplayStatusKey.STATE)
    """
    How far the replay is.
    """

    done: int = document_field(StoredRunReplayStatusKey.DONE, default=0)
    """
    How many frames are recorded.
    """

    total: int = document_field(StoredRunReplayStatusKey.TOTAL, default=0)
    """
    How many frames the replay records; 0 until that is known.
    """

    problem: Optional[str] = document_field(
        StoredRunReplayStatusKey.PROBLEM, default=None
    )
    """
    Why the run could not be replayed, without the password of any URI; None unless it
    failed.
    """

    def request(self) -> StoredRunReplayRequest:
        """
        :return: The request that asks for this run.
        """
        return StoredRunReplayRequest(database=self.database, run=self.run)


class StoredRunReplaysKey(StrEnum):
    """
    The keys of the replays asked for.
    """

    REPLAYS = "replays"
    """
    The replays, in the order they were asked for.
    """


@dataclass(kw_only=True)
class StoredRunReplays(JsonDocument):
    """
    The replays asked for since the viewer started, the latest of each run.
    """

    replays: List[StoredRunReplayStatus] = document_field(
        StoredRunReplaysKey.REPLAYS, default_factory=list
    )
    """
    The replays, in the order they were first asked for.
    """
