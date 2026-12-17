"""
Object libraries: directories of ready-made object models whose ``collection.json``
files name each model's folder, its name for people, a short description, its category,
how it is grasped, its color and the annotation its objects carry.

A collection file declares its format version under ``formatVersion``; a file without
one is of the format written before files declared it. A reader reads every minor
version of its own major version and keeps the keys it does not know, so writing a file
back loses nothing a later minor version added.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path

from typing_extensions import Any, Dict, List, Mapping, Optional, Self

from cramera_protocol.document import JsonDocument, document_field, extension_field
from cramera_protocol.version import UNVERSIONED, ProtocolVersion

# %% names


class LibraryVariable(StrEnum):
    """
    The environment variables naming object libraries.
    """

    LIBRARIES = "CRAMERA_OBJECT_LIBRARIES"
    """
    The libraries' directories, separated as the system separates paths.
    """


class CollectionFile(StrEnum):
    """
    The files of an object library.
    """

    COLLECTION = "collection.json"
    """
    Names the models of one directory of the library.
    """


class LibraryPreviewFile(StrEnum):
    """
    The pictures a library may ship in a model's folder, each relative to the folder, in
    the order they are looked for.
    """

    THUMBNAIL_PNG = "thumbnail.png"
    """
    A square picture of the model.
    """

    THUMBNAIL_WEBP = "thumbnail.webp"
    """
    A square picture of the model, in WebP.
    """

    RENDER_AT_REST = "renders/rest.webp"
    """
    A rendering of the model with its joints at rest.
    """


class CollectionKey(StrEnum):
    """
    The keys of a collection file and of its entries.
    """

    FORMAT_VERSION = "formatVersion"
    """
    The collection format's version, ``major.minor``.
    """

    OBJECTS = "objects"
    """
    The models.
    """

    CATEGORIES = "categories"
    """
    The categories the models are sorted into, each with its title for people.
    """

    SLUG = "slug"
    """
    A model's folder name without its catalogue number.
    """

    NAME = "name"
    """
    A model's name for people.
    """

    GRASP = "grasp"
    """
    How a model is taken hold of; from any side when it is left out.
    """

    COLOR = "color"
    """
    The name perception gives a model's color, such as ``red``; left out for a model of
    no single color.
    """

    DESCRIPTION = "desc"
    """
    A model's short description for people.
    """

    CATEGORY = "category"
    """
    The key of the category a model belongs to.
    """

    ANNOTATION = "annotation"
    """
    The registry identifier of the object annotation a model's objects carry, which a
    package contributes, such as ``example.canister``; left out for a model whose
    objects are annotated by how they are grasped.

    Since format 1.2.
    """

    FRAMES = "frames"
    """
    The frames a model's description names for a purpose, such as where a gripper holds
    it or the volume it holds things in, see :class:`CollectionFrame`; left out for a
    model of none.
    """


class FrameKey(StrEnum):
    """
    The keys of a frame a collection entry names.
    """

    NAME = "name"
    """
    The frame's link in the model's description.
    """

    LINK = "link"
    """
    The link the frame is fixed to.
    """

    PURPOSE = "purpose"
    """
    What the frame is for, see :class:`FramePurpose`.
    """


class FramePurpose(StrEnum):
    """
    What a frame of a model is for, of those the plan builder acts on; a collection may
    name others, which are kept as written.
    """

    GRASP = "grasp"
    """
    Where a parallel gripper holds the model, coming down from above and closing along
    the frame's x-axis, such as the rail across the top of a tote.
    """

    CONTAINER_VOLUME = "container_volume"
    """
    The model holds things put into it from above, such as a tote or a box.
    """


class CategoryKey(StrEnum):
    """
    The keys of a collection's category.
    """

    KEY = "key"
    """
    The category's key, which models name.
    """

    TITLE = "title"
    """
    The category's name for people.
    """


COLLECTION_FORMAT = ProtocolVersion(major=1, minor=2)
"""
The collection format version this package reads and writes.
"""

# %% collections


@dataclass(kw_only=True)
class CollectionFrame(JsonDocument):
    """
    A frame a model's description names for a purpose.
    """

    name: str = document_field(FrameKey.NAME)
    """
    The frame's link in the model's description.
    """

    link: Optional[str] = document_field(FrameKey.LINK, default=None)
    """
    The link the frame is fixed to, or None where the entry does not say.
    """

    purpose: str = document_field(FrameKey.PURPOSE)
    """
    What the frame is for, one of :class:`FramePurpose` or another word kept as written.
    """

    unknown: Dict[str, Any] = extension_field()
    """
    The keys this reader does not know, kept as written.
    """


@dataclass(frozen=True)
class CollectionEntry:
    """
    One model of a collection.
    """

    slug: str
    """
    The model's folder name without its catalogue number.
    """

    name: str
    """
    The model's name for people.
    """

    grasp: Optional[str] = None
    """
    How it is grasped, or None for any side.
    """

    color: Optional[str] = None
    """
    Its color name, or None.
    """

    description: Optional[str] = None
    """
    Its short description for people, or None.
    """

    category: Optional[str] = None
    """
    The key of its category, or None.
    """

    annotation: str | None = None
    """
    The registry identifier of the annotation its objects carry, or None.
    """

    frames: List[CollectionFrame] = field(default_factory=list)
    """
    The frames its description names for a purpose.
    """

    unknown: Dict[str, Any] = field(default_factory=dict)
    """
    The keys this reader does not know, kept as written.
    """

    @classmethod
    def from_json(cls, data: Dict[str, Any]) -> Self:
        """
        :param data: An entry of a collection file.
        :return: The entry.
        """
        known = {key.value for key in CollectionKey}
        return cls(
            slug=data[CollectionKey.SLUG],
            name=data[CollectionKey.NAME],
            grasp=data.get(CollectionKey.GRASP),
            color=data.get(CollectionKey.COLOR),
            description=data.get(CollectionKey.DESCRIPTION),
            category=data.get(CollectionKey.CATEGORY),
            annotation=data.get(CollectionKey.ANNOTATION),
            frames=[
                CollectionFrame.from_json(frame)
                for frame in data.get(CollectionKey.FRAMES, [])
            ],
            unknown={key: value for key, value in data.items() if key not in known},
        )

    def grasp_frame(self) -> Optional[str]:
        """
        :return: The first frame a gripper holds the model at, or None for a model of
            none.
        """
        return next(
            (
                frame.name
                for frame in self.frames
                if frame.purpose == FramePurpose.GRASP
            ),
            None,
        )

    def is_container(self) -> bool:
        """
        :return: Whether the model holds things put into it from above.
        """
        return any(
            frame.purpose == FramePurpose.CONTAINER_VOLUME for frame in self.frames
        )

    def to_json(self) -> Dict[str, Any]:
        """
        :return: The entry as a collection file holds it.
        """
        data: Dict[str, Any] = {
            CollectionKey.SLUG.value: self.slug,
            CollectionKey.NAME.value: self.name,
        }
        if self.grasp is not None:
            data[CollectionKey.GRASP.value] = self.grasp
        if self.color is not None:
            data[CollectionKey.COLOR.value] = self.color
        if self.description is not None:
            data[CollectionKey.DESCRIPTION.value] = self.description
        if self.category is not None:
            data[CollectionKey.CATEGORY.value] = self.category
        if self.annotation is not None:
            data[CollectionKey.ANNOTATION.value] = self.annotation
        if self.frames:
            data[CollectionKey.FRAMES.value] = [
                frame.to_json() for frame in self.frames
            ]
        return {**data, **self.unknown}


@dataclass(kw_only=True)
class CollectionCategory(JsonDocument):
    """
    One category of a collection.
    """

    key: str = document_field(CategoryKey.KEY)
    """
    The key its models name.
    """

    title: str = document_field(CategoryKey.TITLE)
    """
    Its name for people.
    """

    unknown: Dict[str, Any] = extension_field()
    """
    The keys this reader does not know, kept as written.
    """


@dataclass(frozen=True)
class ObjectCollection:
    """
    One collection file.
    """

    entries: List[CollectionEntry]
    """
    Its models, in the file's order.
    """

    categories: List[CollectionCategory] = field(default_factory=list)
    """
    Its categories, in the file's order.
    """

    format_version: ProtocolVersion = UNVERSIONED
    """
    The format version the file declares, or :data:`UNVERSIONED`.
    """

    unknown: Dict[str, Any] = field(default_factory=dict)
    """
    The top-level keys this reader does not know, kept as written.
    """

    @classmethod
    def from_json(cls, data: Dict[str, Any]) -> Self:
        """
        :param data: A collection file's content.
        :return: The collection.
        :raises UnsupportedProtocolVersion: When the file is of another major version.
        """
        declared = data.get(CollectionKey.FORMAT_VERSION)
        version = (
            UNVERSIONED if declared is None else ProtocolVersion.from_json(declared)
        )
        version.require_readable_by(COLLECTION_FORMAT)
        known = {
            CollectionKey.FORMAT_VERSION.value,
            CollectionKey.OBJECTS.value,
            CollectionKey.CATEGORIES.value,
        }
        return cls(
            entries=[
                CollectionEntry.from_json(entry)
                for entry in data.get(CollectionKey.OBJECTS, [])
            ],
            categories=[
                CollectionCategory.from_json(category)
                for category in data.get(CollectionKey.CATEGORIES, [])
            ],
            format_version=version,
            unknown={key: value for key, value in data.items() if key not in known},
        )

    @classmethod
    def from_file(cls, path: Path) -> Self:
        """
        :param path: A ``collection.json``.
        :return: The collection.
        :raises UnsupportedProtocolVersion: When the file is of another major version.
        """
        return cls.from_json(json.loads(path.read_text(encoding="utf-8")))

    def to_json(self) -> Dict[str, Any]:
        """
        :return: The collection as its file holds it, unknown keys included.
        """
        data: Dict[str, Any] = {}
        if self.format_version != UNVERSIONED:
            data[CollectionKey.FORMAT_VERSION.value] = self.format_version.to_json()
        if self.categories:
            data[CollectionKey.CATEGORIES.value] = [
                category.to_json() for category in self.categories
            ]
        data.update(self.unknown)
        data[CollectionKey.OBJECTS.value] = [entry.to_json() for entry in self.entries]
        return data

    def category_title(self, key: str) -> Optional[str]:
        """
        :param key: A category's key.
        :return: The title the collection gives the category, or None when it names
            none of that key.
        """
        return next(
            (category.title for category in self.categories if category.key == key),
            None,
        )


# %% catalogue


@dataclass(frozen=True)
class ObjectCatalog:
    """
    What the object libraries say about each model, by the folder name its path ends in.
    """

    descriptions: Dict[str, CollectionEntry] = field(default_factory=dict)
    """
    The entries by slug.
    """

    @classmethod
    def from_directories(cls, directories: List[Path]) -> Self:
        """
        :param directories: Object libraries' root directories.
        :return: The entries of every ``collection.json`` below them.
        """
        descriptions = {}
        for directory in directories:
            for path in sorted(directory.rglob(CollectionFile.COLLECTION)):
                for entry in ObjectCollection.from_file(path).entries:
                    descriptions[entry.slug] = entry
        return cls(descriptions)

    @classmethod
    def from_environment(cls, environment: Mapping[str, str]) -> Self:
        """
        :param environment: The process environment.
        :return: The catalogue of the libraries it names; empty when it names none.
        """
        configured = environment.get(LibraryVariable.LIBRARIES, "")
        return cls.from_directories(
            [Path(entry) for entry in configured.split(os.pathsep) if entry]
        )

    def description(self, model: str) -> Optional[CollectionEntry]:
        """
        :param model: An object model's path, such as
            ``aicor/objects/cubes/red_cube/model.urdf``.
        :return: Its library's entry, or None for a model no library describes.
        """
        return self.descriptions.get(Path(model).parent.name)
