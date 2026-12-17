"""
The object models' pictures the builder page shows in its object picker: the picture a
library ships in a model's folder, else the one the page rendered and the builder keeps
in its cache, outside every repository.
"""

from __future__ import annotations

import dataclasses
import hashlib
import urllib.parse
from dataclasses import dataclass
from enum import Enum
from pathlib import Path

from typing_extensions import List, Optional

from cramera_plan_builder.exceptions import ContentTooLarge, NotAPicture
from cramera_plan_builder.workspace import DESCRIPTION_SUFFIX, WorkspaceLoader
from cramera_protocol.object_library import LibraryPreviewFile
from cramera_protocol.plan_builder import ObjectModel, PlanBuilderRoute


class PictureFormat(bytes, Enum):
    """
    The picture format kept pictures are written in, by the bytes its files start with.
    """

    PNG = b"\x89PNG\r\n\x1a\n"
    """
    PNG, which the page's canvas writes.
    """


@dataclass(frozen=True)
class ObjectThumbnails:
    """
    Finds, keeps and names the object models' pictures.
    """

    workspace: WorkspaceLoader
    """
    Reads what the CRAM workspace offers, and resolves a model to its files.
    """

    cache: Path
    """
    The directory the rendered pictures are kept in.
    """

    maximum_bytes: int = 512 * 1024
    """
    How large a kept picture may be.
    """

    def picture(self, model: str) -> Optional[Path]:
        """
        :param model: An object model's identifier.
        :return: The picture its library ships, else the one kept for it, else None.
        :raises FileNotInDirectory: For a model the workspace does not serve.
        :raises PathOutsideDirectory: For a model leaving its directory.
        """
        description = self.workspace.workspace().object_file(model)
        if description.suffix.lower() == DESCRIPTION_SUFFIX:
            for preview in LibraryPreviewFile:
                shipped = description.parent / preview
                if shipped.is_file():
                    return shipped
        kept = self.kept_picture(model)
        return kept if kept.is_file() else None

    def kept_picture(self, model: str) -> Path:
        """
        :param model: An object model's identifier.
        :return: Where the picture rendered for it is kept, named by a hash of the
            identifier so that no identifier reaches outside the cache.
        """
        digest = hashlib.sha256(model.encode("utf-8")).hexdigest()
        return self.cache / f"{digest}.png"

    def keep(self, model: str, picture: bytes) -> Path:
        """
        :param model: An object model's identifier.
        :param picture: Its rendered picture.
        :return: The kept file, replacing an earlier one.
        :raises ContentTooLarge: When the picture is larger than :attr:`maximum_bytes`.
        :raises NotAPicture: When the picture is no PNG image.
        :raises FileNotInDirectory: For a model the workspace does not serve.
        """
        if len(picture) > self.maximum_bytes:
            raise ContentTooLarge(len(picture), self.maximum_bytes)
        if not picture.startswith(PictureFormat.PNG.value):
            raise NotAPicture(model)
        self.workspace.workspace().object_file(model)
        kept = self.kept_picture(model)
        self.cache.mkdir(parents=True, exist_ok=True)
        written = kept.with_suffix(".part")
        written.write_bytes(picture)
        written.replace(kept)
        return kept

    def models_with_pictures(self) -> List[ObjectModel]:
        """
        :return: The workspace's object models, each naming its picture's address when
            it has one.
        """
        models: List[ObjectModel] = []
        for model in self.workspace.workspace().objects():
            picture = self.picture(model.identifier)
            if picture is None:
                models.append(model)
                continue
            address = self.address(model.identifier, picture)
            models.append(dataclasses.replace(model, thumbnail=address))
        return models

    @staticmethod
    def address(model: str, picture: Path) -> str:
        """
        :param model: An object model's identifier.
        :param picture: Its picture.
        :return: The picture's address below the plan builder's routes, with the
            picture's time of change, so a new picture is not hidden by an old one.
        """
        path = urllib.parse.quote(model)
        version = picture.stat().st_mtime_ns
        return f"{PlanBuilderRoute.OBJECT_THUMBNAILS}{path}?v={version}"
