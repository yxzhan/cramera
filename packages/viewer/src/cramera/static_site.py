"""
``cramera-export-site``: the viewer and a directory of scenes as a static site, which
any web server can serve without Python, such as GitHub Pages.

The viewer's two JSON routes become files at the same paths, and ``protocol.js`` is
generated next to the page. Plugins named with ``--plugin`` contribute their browser
files; their routes do not exist on a static site, which the viewer's information says.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import StrEnum
from importlib.metadata import version
from pathlib import Path

from typing_extensions import List, Optional, Sequence

from cramera.application import WEB_DIRECTORY
from cramera.branding import Branding
from cramera.exceptions import (
    DefaultSceneNotExported,
    LogoNotFound,
    NoScenesToExport,
    PluginNotInstalled,
    UnsupportedLogo,
)
from cramera.plugins import PluginLoader, ViewerPlugin
from cramera.scenes import SceneCatalog, SceneDirectory, SceneSource
from cramera_protocol.browser import BrowserModule
from cramera_protocol.bundle.index import SceneIndex
from cramera_protocol.document import JsonDocument
from cramera_protocol.timestamps import utc_stamp
from cramera_protocol.viewer import BuildStamp, Serving, ViewerInfo, ViewerRoute

# %% vocabulary


class SiteFile(StrEnum):
    """
    The files the export writes besides the viewer's own.
    """

    PROTOCOL_MODULE = "protocol.js"
    """
    The protocol's names as an ES module.
    """

    NO_JEKYLL = ".nojekyll"
    """
    Tells GitHub Pages to serve files and directories starting with ``_`` as they are.
    """


class ExportOption(StrEnum):
    """
    The command's options.
    """

    SCENES = "--scenes"
    """
    The directory of the bundles to publish.
    """

    DEFAULT_SCENE = "--default-scene"
    """
    The bundle the page opens first.
    """

    COMMIT = "--commit"
    """
    The commit the site is built from.
    """

    SOURCE = "--source"
    """
    The web address of the repository.
    """

    LOGO = "--logo"
    """
    An image the site's top bar shows instead of the AICOR logo.
    """

    LOGO_TEXT = "--logo-text"
    """
    What that image shows, for people who cannot see it.
    """

    PLUGIN = "--plugin"
    """
    An installed plugin whose browser files the site includes; may be repeated.
    """


# %% export


class SiteDirectoryNotEmpty(FileExistsError):
    """
    An export target that already holds files.
    """


@dataclass(frozen=True)
class StaticSite:
    """
    Writes the viewer and the bundles of one scenes directory as a static site.
    """

    output: Path
    """
    The directory to write the site to; it must be absent or empty.
    """

    scenes: Path
    """
    The directory of the bundles to publish.
    """

    default_scene: Optional[str] = None
    """
    The bundle the page opens first, or None for the first bundle.
    """

    build: Optional[BuildStamp] = None
    """
    The build stamp the page shows, or None for none.
    """

    web_directory: Path = WEB_DIRECTORY
    """
    The browser application's files.
    """

    plugins: List[ViewerPlugin] = field(default_factory=list)
    """
    The plugins whose browser files the site includes.
    """

    branding: Branding = field(default_factory=Branding)
    """
    Which logo the site's pages show.
    """

    def write(self) -> SceneIndex:
        """
        :return: The index of the published bundles.
        :raises SiteDirectoryNotEmpty: When the output directory holds files.
        :raises NoScenesToExport: When the scenes directory holds no readable bundle.
        :raises DefaultSceneNotExported: When the default scene is not among the
            published bundles.
        """
        if self.output.exists() and any(self.output.iterdir()):
            raise SiteDirectoryNotEmpty(str(self.output))
        index = self.scene_index()
        shutil.copytree(
            self.web_directory,
            self.output,
            dirs_exist_ok=True,
            ignore=shutil.ignore_patterns(SiteFile.PROTOCOL_MODULE, "__pycache__"),
        )
        (self.output / SiteFile.PROTOCOL_MODULE).write_text(
            BrowserModule().source(), encoding="utf-8"
        )
        (self.output / SiteFile.NO_JEKYLL).write_text("", encoding="utf-8")
        for entry in index.scenes:
            shutil.copytree(
                self.scenes / entry.name,
                self.route_file(ViewerRoute.SCENE_FILES) / entry.name,
            )
        self.write_route(ViewerRoute.SCENES, index)
        logo = self.route_file(ViewerRoute.LOGO)
        logo.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(self.branding.file(), logo)
        for plugin in self.plugins:
            if plugin.web_directory() is None:
                continue
            shutil.copytree(
                plugin.web_directory(),
                self.route_file(ViewerRoute.PLUGIN_FILES) / plugin.name(),
                ignore=shutil.ignore_patterns("__pycache__"),
            )
        self.write_route(
            ViewerRoute.INFO,
            ViewerInfo(
                version=version("cramera"),
                build=self.build,
                plugins=[plugin.info() for plugin in self.plugins],
                serving=Serving.STATIC,
                logo_text=self.branding.text(),
            ),
        )
        return index

    def scene_index(self) -> SceneIndex:
        """
        :return: The index of the readable bundles of the scenes directory, opening the
            default scene first when one is given.
        :raises NoScenesToExport: When the scenes directory holds no readable bundle.
        :raises DefaultSceneNotExported: When the default scene is not among them.
        """
        index = SceneCatalog([SceneDirectory(self.scenes, SceneSource.DEMO)]).index()
        if not index.scenes:
            raise NoScenesToExport(self.scenes)
        if self.default_scene is None:
            return index
        if index.entry(self.default_scene) is None:
            raise DefaultSceneNotExported(
                self.default_scene, [entry.name for entry in index.scenes]
            )
        index.default = self.default_scene
        return index

    def route_file(self, route: str) -> Path:
        """
        :param route: A viewer route.
        :return: The file or directory of the site that answers it.
        """
        return self.output / route.strip("/")

    def write_route(self, route: str, document: JsonDocument) -> None:
        """
        :param route: A JSON route of the viewer.
        :param document: Its answer.
        """
        path = self.route_file(route)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(document.to_json()), encoding="utf-8")


def installed_plugins(names: Sequence[str], loader: PluginLoader) -> List[ViewerPlugin]:
    """
    :param names: The names of the plugins to include, in any order.
    :param loader: Creates the installed plugins.
    :return: The named plugins, sorted by name; none without names, so no plugin is
        loaded then.
    :raises PluginNotInstalled: When a name names no installed plugin.
    """
    if not names:
        return []
    plugins = {plugin.name(): plugin for plugin in loader.load()}
    for name in names:
        if name not in plugins:
            raise PluginNotInstalled(name, sorted(plugins))
    return [plugins[name] for name in sorted(set(names))]


def main(arguments: Optional[Sequence[str]] = None) -> int:
    """
    Export the site.

    :param arguments: The command-line arguments; the process arguments when None.
    :return: The process exit code.
    """
    parser = argparse.ArgumentParser(
        prog="cramera-export-site", description=__doc__.strip().splitlines()[0]
    )
    parser.add_argument("output", type=Path)
    parser.add_argument(ExportOption.SCENES, type=Path, required=True)
    parser.add_argument(ExportOption.DEFAULT_SCENE, default=None)
    parser.add_argument(ExportOption.COMMIT, default=None)
    parser.add_argument(ExportOption.SOURCE, default=None)
    parser.add_argument(ExportOption.PLUGIN, action="append", default=[])
    parser.add_argument(ExportOption.LOGO, type=Path, default=None)
    parser.add_argument(ExportOption.LOGO_TEXT, default=None)
    parsed = parser.parse_args(arguments)
    # a logo that cannot be shown is a usage error of the command, said as one
    try:
        branding = Branding.of(parsed.logo, parsed.logo_text, os.environ)
    except (LogoNotFound, UnsupportedLogo) as error:
        parser.error(error.message())
    build = None
    if parsed.commit:
        build = BuildStamp(
            commit=parsed.commit,
            built_at=utc_stamp(datetime.now(timezone.utc)),
            source=parsed.source,
        )
    index = StaticSite(
        parsed.output,
        parsed.scenes,
        parsed.default_scene,
        build,
        plugins=installed_plugins(parsed.plugin, PluginLoader()),
        branding=branding,
    ).write()
    print(f"exported {len(index.scenes)} scenes to {parsed.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
