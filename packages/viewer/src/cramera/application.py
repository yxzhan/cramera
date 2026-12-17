"""
The viewer application: every route the viewer serves, assembled from the scene catalog,
the browser files and the plugins.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from importlib.metadata import version
from pathlib import Path

from typing_extensions import List, Optional

from cramera.branding import Branding
from cramera.confinement import ConfinedDirectory
from cramera.exceptions import FileNotInDirectory
from cramera.http.messages import HttpMethod, MediaType, Request, Response
from cramera.http.routing import ExactRoute, PrefixRoute, Router
from cramera.live_relay import LiveRelay
from cramera.locations import DataLocations
from cramera.plugins import PluginContext, ViewerPlugin
from cramera.scenes import SceneCatalog
from cramera.updates import UpdateHub
from cramera_protocol.browser import BrowserModule
from cramera_protocol.bundle.index import SceneName
from cramera_protocol.viewer import UpdatesParameter, ViewerInfo, ViewerRoute

WEB_DIRECTORY = Path(__file__).parent / "web"
"""
The browser application's files.
"""

INDEX_PAGE = "index.html"
"""
The page served for the root path.
"""

# %% browser files


def browser_file(path: Path, request: Request) -> Response:
    """
    :param path: A browser file the caller has checked may be served.
    :param request: The request for it.
    :return: The file, revalidated; a page is never kept, so the browser cannot bring
        back from its back-forward cache a page that disposed itself as it was left.
    """
    if MediaType.of_path(path) is MediaType.HTML:
        return Response.of_file(path)
    return Response.of_revalidated_file(path, request)


# %% application


@dataclass
class ViewerApplication:
    """
    The viewer's routes.
    """

    catalog: SceneCatalog
    """
    The scenes the viewer shows.
    """

    locations: DataLocations
    """
    Where cramera keeps its data.
    """

    plugins: List[ViewerPlugin] = field(default_factory=list)
    """
    The loaded plugins.
    """

    web_directory: Path = WEB_DIRECTORY
    """
    The browser application's files.
    """

    branding: Branding = field(default_factory=Branding)
    """
    Which logo the pages show.
    """

    live_relay: LiveRelay = field(default_factory=LiveRelay)
    """
    Reads the live publisher on this machine for pages of other devices.
    """

    deployment: Optional[str] = None
    """
    Which build of the deployment the viewer runs in, or None outside a deployment.
    """

    navigation: Optional[List[str]] = None
    """
    The identities of the pages the top bar links, or None for every page.
    """

    scene_panels: Optional[List[str]] = None
    """
    The identities of the side panels the scene page offers as tabs, or None for every
    panel.
    """

    updates: UpdateHub = field(default_factory=UpdateHub)
    """
    The topics the pages follow in the update stream: the live publisher's reads and the
    plugins' topics.
    """

    def router(self) -> Router:
        """
        :return: The router of every viewer and plugin route; the browser files come
            last, so no file can hide a route.
        """
        router = Router()
        router.add(ExactRoute(HttpMethod.GET, ViewerRoute.INFO, self.answer_info))
        router.add(ExactRoute(HttpMethod.GET, ViewerRoute.SCENES, self.answer_scenes))
        router.add(ExactRoute(HttpMethod.GET, ViewerRoute.LOGO, self.answer_logo))
        router.add(
            ExactRoute(
                HttpMethod.GET, ViewerRoute.PROTOCOL_MODULE, self.answer_protocol
            )
        )
        router.add(
            PrefixRoute(HttpMethod.GET, ViewerRoute.SCENE_FILES, self.answer_scene_file)
        )
        router.add(
            PrefixRoute(
                HttpMethod.GET, ViewerRoute.PLUGIN_FILES, self.answer_plugin_file
            )
        )
        router.add(ExactRoute(HttpMethod.GET, ViewerRoute.UPDATES, self.answer_updates))
        for route in self.live_relay.routes():
            router.add(route)
        self.updates.offer(self.live_relay.topics())
        self.add_plugin_routes(router)
        router.add(PrefixRoute(HttpMethod.GET, "/", self.answer_web_file))
        return router

    def add_plugin_routes(self, router: Router) -> None:
        """
        :param router: The router receiving each plugin's routes below its prefix;
            the plugins start once every plugin's routes are built.
        """
        context = PluginContext(catalog=self.catalog, locations=self.locations)
        for plugin in self.plugins:
            for declaration in plugin.routes(context):
                router.add(
                    declaration.route(f"{ViewerRoute.PLUGIN_API}{plugin.name()}/")
                )
            self.updates.offer(topic.below(plugin.name()) for topic in plugin.topics())
        for plugin in self.plugins:
            plugin.start()

    def close(self) -> None:
        """
        End the update streams and release what the plugins own, once the viewer has
        stopped serving.
        """
        self.updates.close()
        for plugin in self.plugins:
            plugin.close()

    # %% answers

    def answer_info(self, request: Request) -> Response:
        """
        :param request: A request for the viewer's information.
        :return: The viewer's version and plugins.
        """
        return Response.of_json(
            ViewerInfo(
                version=version("cramera"),
                plugins=[plugin.info() for plugin in self.plugins],
                logo_text=self.branding.text(),
                deployment=self.deployment,
                navigation=self.navigation,
                scene_panels=self.scene_panels,
            )
        )

    def answer_updates(self, request: Request) -> Response:
        """
        :param request: A request for the update stream of the topics its query names.
        :return: The stream.
        """
        names = [
            name
            for value in request.parameters().get(UpdatesParameter.TOPICS, [])
            for name in value.split(",")
            if name
        ]
        return Response.of_events(self.updates.stream(names))

    def answer_logo(self, request: Request) -> Response:
        """
        :param request: A request for the logo.
        :return: The logo's image, revalidated.
        """
        return Response.of_revalidated_file(self.branding.file(), request)

    def answer_scenes(self, request: Request) -> Response:
        """
        :param request: A request for the scenes index.
        :return: The merged index of every scenes directory.
        """
        return Response.of_json(self.catalog.index())

    def answer_protocol(self, request: Request) -> Response:
        """
        :param request: A request for the protocol module.
        :return: The protocol's names as an ES module.
        """
        return Response.of_text(BrowserModule().source(), MediaType.JAVASCRIPT)

    def answer_scene_file(self, request: Request, path: str) -> Response:
        """
        :param request: A request for a bundle file.
        :param path: ``<bundle>/<file>``.
        :return: The file, revalidated, so a page shown again reuses the meshes it
            loaded; a file of a reserved bundle is never kept, since the publisher
            writes it while it is shown.
        """
        name, _, relative = path.partition("/")
        file = self.catalog.bundle_file(name, relative)
        if SceneName.is_reserved(name):
            return Response.of_file(file)
        return Response.of_revalidated_file(file, request)

    def answer_plugin_file(self, request: Request, path: str) -> Response:
        """
        :param request: A request for a plugin's browser file.
        :param path: ``<plugin>/<file>``.
        :return: The file, as :func:`browser_file` answers it.
        :raises FileNotInDirectory: When no plugin of that name has browser files.
        """
        name, _, relative = path.partition("/")
        directories = {
            plugin.name(): plugin.web_directory()
            for plugin in self.plugins
            if plugin.web_directory() is not None
        }
        if name not in directories:
            raise FileNotInDirectory(Path(ViewerRoute.PLUGIN_FILES), path)
        return browser_file(
            ConfinedDirectory(directories[name]).file(relative), request
        )

    def answer_web_file(self, request: Request, path: str) -> Response:
        """
        :param request: A request for a browser file.
        :param path: The file, relative to the web directory; empty for the page.
        :return: The file, as :func:`browser_file` answers it.
        """
        return browser_file(
            ConfinedDirectory(self.web_directory).file(path or INDEX_PAGE), request
        )
