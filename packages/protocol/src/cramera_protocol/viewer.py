"""
The viewer's own routes, environment variables and plugin entry points.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from typing_extensions import List, Optional

from cramera_protocol.document import JsonDocument, document_field
from cramera_protocol.live import Capability
from cramera_protocol.version import CURRENT_VERSION, ProtocolVersion

# %% routes


class ViewerRoute(StrEnum):
    """
    The routes the viewer itself serves; plugins add routes below :attr:`PLUGIN_API`.
    """

    INFO = "/api/info"
    """
    The viewer's version, its plugins and their capabilities.
    """

    SCENES = "/api/scenes"
    """
    The merged index of every scenes directory.
    """

    SCENE_FILES = "/scenes/"
    """
    The prefix of bundle files: ``/scenes/<bundle>/<file>``.
    """

    PROTOCOL_MODULE = "/protocol.js"
    """
    The protocol's names as an ES module for the browser.
    """

    PLUGIN_FILES = "/plugins/"
    """
    The prefix of plugin browser files: ``/plugins/<plugin>/<file>``.
    """

    PLUGIN_API = "/api/plugins/"
    """
    The prefix of plugin routes: ``/api/plugins/<plugin>/<route>``.
    """

    LOGO = "/api/logo"
    """
    The logo the top bar of every page shows: the AICOR logo unless the viewer was given
    another.
    """

    LIVE_RELAY = "/api/live/"
    """
    The prefix of what the page reads from and changes at the live publisher on this
    machine, ``/api/live/<route>``, relayed so that the viewer's port is the only one a
    page has to reach.
    """

    UPDATES = "/api/updates"
    """
    A stream of server-sent events: for each topic the query parameter
    :attr:`UpdatesParameter.TOPICS` names, its value when the page connects and again
    each time it changes, as an event named after the topic whose data is the value as
    JSON.
    """


class UpdatesParameter(StrEnum):
    """
    The query parameters of :attr:`ViewerRoute.UPDATES`.
    """

    TOPICS = "topics"
    """
    The topics followed, separated by commas.
    """


class UpdateEvent(StrEnum):
    """
    The events of :attr:`ViewerRoute.UPDATES` that name no topic.
    """

    UNAVAILABLE = "unavailable"
    """
    The topics, as a JSON list, the viewer could no longer read; the stream ends after
    it, so the page reads them by their routes instead.
    """


class TopicPrefix(StrEnum):
    """
    What the name of a topic of :attr:`ViewerRoute.UPDATES` starts with, followed by
    ``/``; a plugin's topics start with the plugin's name.
    """

    LIVE = "live"
    """
    A read of the live publisher the viewer relays, named after its route:

    ``live/state`` follows ``/api/live/state``.
    """


# %% answers


class ErrorKey(StrEnum):
    """
    The keys of an error answer of the viewer or a live publisher.
    """

    ERROR = "error"
    """
    The reason the request failed.
    """

    OUTPUT = "output"
    """
    The whole output of the process behind the failure, for a person looking into it;
    absent when no process printed one.
    """


# %% environment


class EnvironmentVariable(StrEnum):
    """
    The environment variables cramera reads.
    """

    SCENES = "CRAMERA_SCENES"
    """
    The shared scenes directory.
    """

    DATA = "CRAMERA_DATA"
    """
    The directory of cramera's own data; local recordings go to its ``scenes``.
    """

    LOGO = "CRAMERA_LOGO"
    """
    An image file the viewer shows as its logo instead of the AICOR logo.
    """

    DEPLOYMENT = "CRAMERA_DEPLOYMENT"
    """
    Which build of the deployment the viewer runs in, such as the AICOR platform's build
    id, shown beside the viewer's version.
    """

    NAVIGATION = "CRAMERA_NAVIGATION"
    """
    The pages the top bar links, as identities separated by commas: ``scene``,
    ``ontology`` and the names of plugins with a navigation entry.

    A product built on cramera names the pages it offers; the others stay reachable by
    their address. Unset, the top bar links every page.
    """

    SCENE_PANELS = "CRAMERA_SCENE_PANELS"
    """
    The side panels the scene page offers as tabs, in their order, as identities
    separated by commas, such as ``knowledge`` and ``details``.

    A product built on cramera names the panels its people need; the others get no tab.
    Unset, the scene page offers every panel.
    """


# %% plugins


class PluginGroup(StrEnum):
    """
    The entry-point groups cramera discovers.
    """

    VIEWER = "cramera.plugins"
    """
    Plugins of the viewer; each entry point names a factory of a viewer plugin.
    """


class PluginKey(StrEnum):
    """
    The keys of one plugin in the viewer's information.
    """

    NAME = "name"
    """
    The plugin's name.
    """

    VERSION = "version"
    """
    The plugin's version.
    """

    MODULE = "module"
    """
    The URL of the plugin's browser module.
    """

    CAPABILITIES = "capabilities"
    """
    What the plugin adds.
    """

    NAVIGATION = "navigation"
    """
    The plugin's entry in the viewer's navigation.
    """

    HEADER = "header"
    """
    The URL of the plugin's header module, which adds items to the top bar.
    """

    ERROR = "error"
    """
    Why the plugin could not be loaded.
    """


class NavigationGroup(StrEnum):
    """
    The groups of the viewer's navigation, in the order the header shows them; within a
    group, entries are ordered by title.
    """

    ANALYSIS = "analysis"
    """
    Pages that ask questions of data, such as a probabilistic model.
    """

    BUILDER = "builder"
    """
    Pages that compose plans and scenes.
    """

    LABORATORY = "laboratory"
    """
    Simulated workplaces a person operates.
    """


class NavigationKey(StrEnum):
    """
    The keys of a plugin's navigation entry.
    """

    TITLE = "title"
    """
    The entry's text.
    """

    GROUP = "group"
    """
    The :class:`NavigationGroup` the entry belongs to.
    """

    PAGE = "page"
    """
    The route of the plugin's own page below :attr:`ViewerRoute.PLUGIN_FILES`.
    """


class HeaderSlot(StrEnum):
    """
    The places of the top bar a plugin's header module adds its items to; the module's
    ``addHeaderItems(slots, context)`` receives one element per slot.
    """

    START = "start"
    """
    After the logo, before the page links: what the page works on, such as a site.
    """

    END = "end"
    """
    Among the actions on the right, before the theme switch, such as a button that
    closes the product.
    """


@dataclass(kw_only=True)
class PluginNavigation(JsonDocument):
    """
    A plugin's entry in the viewer's navigation: either a page of its own or its panel
    on the scene page, whose identity is the plugin's name.
    """

    title: str = document_field(NavigationKey.TITLE)
    """
    The entry's text.
    """

    group: NavigationGroup = document_field(NavigationKey.GROUP)
    """
    The group the entry is shown in.
    """

    page: Optional[str] = document_field(NavigationKey.PAGE, default=None)
    """
    The URL of the plugin's own page relative to the viewer's root, or None for an entry
    that shows the plugin's panel on the scene page.
    """


@dataclass(kw_only=True)
class PluginInfo(JsonDocument):
    """
    One loaded plugin as the browser learns about it.
    """

    name: str = document_field(PluginKey.NAME)
    """
    The plugin's name, which is also its route segment.
    """

    version: str = document_field(PluginKey.VERSION)
    """
    The plugin's version.
    """

    module: Optional[str] = document_field(PluginKey.MODULE, default=None)
    """
    The URL of the plugin's browser module, or None for a plugin without one.
    """

    capabilities: List[Capability] = document_field(
        PluginKey.CAPABILITIES, default_factory=list
    )
    """
    What the plugin adds.
    """

    navigation: Optional[PluginNavigation] = document_field(
        PluginKey.NAVIGATION, default=None
    )
    """
    The plugin's entry in the viewer's navigation, or None for a plugin without one.
    """

    header: Optional[str] = document_field(PluginKey.HEADER, default=None)
    """
    The URL of the plugin's header module, or None for a plugin that adds nothing to the
    top bar.

    The module exports ``addHeaderItems(slots, context)``, see :class:`HeaderSlot`.
    """

    error: Optional[str] = document_field(PluginKey.ERROR, default=None)
    """
    Why the plugin could not be loaded, or None for a loaded plugin; a plugin that could
    not be loaded adds nothing to the viewer.
    """


class BuildKey(StrEnum):
    """
    The keys of a build stamp.
    """

    COMMIT = "commit"
    """
    The commit the build was made from.
    """

    BUILT_AT = "builtAt"
    """
    When the build was made.
    """

    SOURCE = "source"
    """
    The repository the build was made from.
    """


@dataclass(kw_only=True)
class BuildStamp(JsonDocument):
    """
    Which commit a published build of the viewer shows, and when it was made.
    """

    commit: str = document_field(BuildKey.COMMIT)
    """
    The full hash of the commit the build was made from.
    """

    built_at: str = document_field(BuildKey.BUILT_AT)
    """
    When the build was made, as an ISO 8601 date and time in UTC.
    """

    source: Optional[str] = document_field(BuildKey.SOURCE, default=None)
    """
    The web address of the repository the build was made from.
    """


class ViewerInfoKey(StrEnum):
    """
    The keys of the answer to :attr:`ViewerRoute.INFO`.
    """

    PROTOCOL_VERSION = "protocolVersion"
    """
    The protocol version the viewer speaks.
    """

    VERSION = "version"
    """
    The viewer's version.
    """

    PLUGINS = "plugins"
    """
    The loaded plugins.
    """

    BUILD = "build"
    """
    The build stamp of a published build.
    """

    SERVING = "serving"
    """
    How the viewer is served, a :class:`Serving` value.
    """

    LOGO_TEXT = "logoText"
    """
    What the logo shows, for people who cannot see it.
    """

    DEPLOYMENT = "deployment"
    """
    Which build of the deployment the viewer runs in.
    """

    NAVIGATION = "navigation"
    """
    The pages the top bar links, or null for every page.
    """

    SCENE_PANELS = "scenePanels"
    """
    The side panels the scene page offers as tabs, in their order, or null for every
    panel.
    """


class Serving(StrEnum):
    """
    How the viewer's files reach the browser.
    """

    SERVER = "server"
    """
    The viewer's server answers every route, the plugins' included.
    """

    STATIC = "static"
    """
    A static site: the viewer's JSON routes are files and plugin routes are absent.
    """


@dataclass(kw_only=True)
class ViewerInfo(JsonDocument):
    """
    What the viewer says about itself.
    """

    version: str = document_field(ViewerInfoKey.VERSION)
    """
    The viewer's version.
    """

    protocol_version: ProtocolVersion = document_field(
        ViewerInfoKey.PROTOCOL_VERSION, default=CURRENT_VERSION
    )
    """
    The protocol version the viewer speaks.
    """

    plugins: List[PluginInfo] = document_field(
        ViewerInfoKey.PLUGINS, default_factory=list
    )
    """
    The loaded plugins.
    """

    build: Optional[BuildStamp] = document_field(ViewerInfoKey.BUILD, default=None)
    """
    The build stamp of a published build, or None for a viewer served from an
    installation.
    """

    serving: Serving = document_field(ViewerInfoKey.SERVING, default=Serving.SERVER)
    """
    How the viewer is served.
    """

    logo_text: Optional[str] = document_field(ViewerInfoKey.LOGO_TEXT, default=None)
    """
    What the logo at :attr:`ViewerRoute.LOGO` shows, or None for the AICOR logo.
    """

    deployment: Optional[str] = document_field(ViewerInfoKey.DEPLOYMENT, default=None)
    """
    Which build of the deployment the viewer runs in, as
    :attr:`EnvironmentVariable.DEPLOYMENT` names it, or None outside a deployment.
    """

    navigation: Optional[List[str]] = document_field(
        ViewerInfoKey.NAVIGATION, default=None
    )
    """
    The identities of the pages the top bar links, as
    :attr:`EnvironmentVariable.NAVIGATION` names them, or None for every page.
    """

    scene_panels: Optional[List[str]] = document_field(
        ViewerInfoKey.SCENE_PANELS, default=None
    )
    """
    The identities of the side panels the scene page offers as tabs, in their order, as
    :attr:`EnvironmentVariable.SCENE_PANELS` names them, or None for every panel.
    """
