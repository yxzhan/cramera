"""
The stored runs plugin: the scene picker offers the runs of the databases the viewer is
configured with beside the saved bundles, and a run is replayed into its bundle when it
is first opened.

The databases are named the way the viewer's scenes directories are, in its environment
(:class:`~cramera_protocol.stored_runs.StoredRunsVariable`), which keeps a database's
password off every command line. The plugin itself imports nothing of cramera-bridge or
the CRAM workspace, so a viewer without them still loads it; its routes read the
databases through :mod:`cramera_bridge.stored_runs.library`, imported only where both
are installed, and otherwise answer what is missing.
"""

from __future__ import annotations

import importlib
import importlib.util
import os
from dataclasses import dataclass, field
from enum import StrEnum
from importlib.machinery import ModuleSpec
from importlib.metadata import version
from pathlib import Path

from typing_extensions import Callable, List, Mapping, Optional

from cramera.http.messages import HttpMethod, Request, Response
from cramera.locations import DataLocations
from cramera.plugins import PluginContext, PluginRoute, ViewerPlugin
from cramera.scenes import SceneCatalog
from cramera_protocol.stored_runs import (
    StoredRunReplayRequest,
    StoredRunsName,
    StoredRunsRoute,
    StoredRunsVariable,
)
from cramera_stored_runs.exceptions import StoredRunsUnavailable
from cramera_stored_runs.replays import RunLibrary, StoredRunReplayer

WEB_DIRECTORY = Path(__file__).parent / "web"
"""
The plugin's browser files.
"""

MODULE = "index.js"
"""
The plugin's browser module, in :data:`WEB_DIRECTORY`.
"""

LIBRARY_MODULE = "cramera_bridge.stored_runs.library"
"""
The module of cramera-bridge that lists and replays stored runs, imported only where it
and the CRAM workspace are installed.
"""

ModuleFinder = Callable[[str], Optional[ModuleSpec]]
"""
Finds a top-level module without importing it; :func:`importlib.util.find_spec` outside
of tests.
"""


class StoredRunsDependency(StrEnum):
    """
    The top-level modules listing and replaying stored runs needs.
    """

    CRAMERA_BRIDGE = "cramera_bridge"
    """
    Reads the databases through their sources and replays their runs.
    """

    SEMANTIC_DIGITAL_TWIN = "semantic_digital_twin"
    """
    The worlds the runs are replayed in.
    """


# %% configuration


@dataclass(frozen=True)
class StoredRunsConfiguration:
    """
    The databases whose runs the picker offers, as the viewer's environment names them.
    """

    databases: List[str]
    """
    The databases' URIs, in the order they are named.
    """

    source: Optional[str] = None
    """
    The name of the source that reads them, or None for the only one installed.
    """

    @classmethod
    def of_environment(cls, environment: Mapping[str, str]) -> StoredRunsConfiguration:
        """
        :param environment: The viewer's environment.
        :return: The databases it names, none without
            :attr:`StoredRunsVariable.DATABASES`.
        """
        return cls(
            databases=environment.get(StoredRunsVariable.DATABASES, "").split(),
            source=environment.get(StoredRunsVariable.SOURCE) or None,
        )


LibraryFactory = Callable[[StoredRunsConfiguration, DataLocations], RunLibrary]
"""
Makes what lists and replays the runs of the configured databases into the scenes
directories of the given locations.
"""


def installed_library(
    configuration: StoredRunsConfiguration, locations: DataLocations
) -> RunLibrary:
    """
    :param configuration: The configured databases.
    :param locations: Where cramera keeps its scenes.
    :return: cramera-bridge's library of the databases' runs.
    """
    library = importlib.import_module(LIBRARY_MODULE).StoredRunLibrary
    return library(
        uris=configuration.databases,
        locations=locations,
        source=configuration.source,
    )


@dataclass(frozen=True)
class UnavailableStoredRunRoutes:
    """
    The plugin's routes in a viewer without cramera-bridge or the CRAM workspace: each
    answers what is missing.
    """

    missing: List[str]
    """
    The modules that cannot be found.
    """

    def routes(self) -> List[PluginRoute]:
        """
        :return: One route per :class:`StoredRunsRoute`, with the method it answers.
        """
        return [
            PluginRoute(HttpMethod.GET, StoredRunsRoute.RUNS, self.refuse),
            PluginRoute(HttpMethod.GET, StoredRunsRoute.REPLAYS, self.refuse),
            PluginRoute(HttpMethod.POST, StoredRunsRoute.REPLAY, self.refuse),
        ]

    def refuse(self, request: Request) -> Response:
        """
        :param request: Any request of the plugin.
        :raises StoredRunsUnavailable: Always.
        """
        raise StoredRunsUnavailable(self.missing)


# %% plugin


@dataclass
class StoredRunsPlugin(ViewerPlugin):
    """
    Lists the runs of the configured databases and replays one on request.
    """

    environment: Mapping[str, str] = field(default_factory=lambda: os.environ)
    """
    The environment naming the databases.
    """

    library: Optional[LibraryFactory] = None
    """
    Makes what lists and replays the runs; None for cramera-bridge's, where it and the
    CRAM workspace are installed.
    """

    finder: ModuleFinder = field(default=importlib.util.find_spec)
    """
    Finds a module without importing it.
    """

    replayer: Optional[StoredRunReplayer] = field(default=None, init=False)
    """
    Replays the runs, once the viewer asked for the routes.
    """

    def name(self) -> str:
        return StoredRunsName.PLUGIN

    def version(self) -> str:
        return version("cramera-stored-runs")

    def web_directory(self) -> Optional[Path]:
        return WEB_DIRECTORY

    def module(self) -> Optional[str]:
        """
        :return: The module offering the runs in the picker where databases are
            configured, else None, so a viewer configured with none loads nothing.
        """
        if not self.configuration().databases:
            return None
        return MODULE

    def configuration(self) -> StoredRunsConfiguration:
        """
        :return: The databases the environment names.
        """
        return StoredRunsConfiguration.of_environment(self.environment)

    def missing(self) -> List[str]:
        """
        :return: The modules listing and replaying stored runs needs that cannot be
            found; a directory that only shares a module's name does not count.
        """
        return [
            dependency.value
            for dependency in StoredRunsDependency
            if not has_code(self.finder(dependency.value))
        ]

    def routes(self, context: PluginContext) -> List[PluginRoute]:
        """
        :param context: What the viewer offers the plugin.
        :return: The runs, the replays and the request to replay a run, which pages
            behind a password-checking proxy may send; none where no database is
            configured, so a viewer that offers no stored runs imports nothing of
            cramera-bridge or the CRAM workspace for them.
        """
        configuration = self.configuration()
        if not configuration.databases:
            return []
        if self.library is None and self.missing():
            return UnavailableStoredRunRoutes(self.missing()).routes()
        catalog = context.catalog
        make = installed_library if self.library is None else self.library
        self.replayer = StoredRunReplayer(
            library=make(configuration, context.locations),
            holds=lambda name: holds(catalog, name),
        )
        return [
            PluginRoute(HttpMethod.GET, StoredRunsRoute.RUNS, self.answer_runs),
            PluginRoute(HttpMethod.GET, StoredRunsRoute.REPLAYS, self.answer_replays),
            PluginRoute(
                HttpMethod.POST,
                StoredRunsRoute.REPLAY,
                self.answer_replay,
                remote_changes=True,
            ),
        ]

    def answer_runs(self, request: Request) -> Response:
        """
        :param request: A request for the runs.
        :return: The runs of every configured database, or why they could not be
            listed.
        """
        return Response.of_json(self.replayer.library.listing())

    def answer_replays(self, request: Request) -> Response:
        """
        :param request: A request for the replays.
        :return: How far the replay of each run asked for is.
        """
        return Response.of_json(self.replayer.replays())

    def answer_replay(self, request: Request) -> Response:
        """
        :param request: A request to replay a run, a
            :class:`~cramera_protocol.stored_runs.StoredRunReplayRequest`.
        :return: How far its replay is.
        """
        return Response.of_json(
            self.replayer.replay(request.document(StoredRunReplayRequest))
        )


def has_code(specification: Optional[ModuleSpec]) -> bool:
    """
    :param specification: What the import system found for a module, if anything.
    :return: Whether it is a module with code of its own.
    """
    return specification is not None and specification.origin is not None


def holds(catalog: SceneCatalog, name: str) -> bool:
    """
    :param catalog: The viewer's scenes.
    :param name: A bundle name.
    :return: Whether a scenes directory of the viewer holds it.
    """
    return any(directory.holds(name) for directory in catalog.ordered_directories())
