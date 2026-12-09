"""
Keeping uploaded models: a URDF or USD file is written to disk as it arrives, read with
the world's parsers through cramera-bridge and kept as a URDF with its meshes, in a
directory named after the model and the hash of the file, so uploading it again reuses
it.
"""

from __future__ import annotations

import hashlib
import importlib
import os
import re
import tempfile
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path

from typing_extensions import Callable

from cramera.http.messages import BodyStream
from cramera_protocol.scene_builder import (
    ModelFormat,
    ReservedResourceRoot,
    SceneBuilderLimits,
)
from cramera_scene_builder.exceptions import (
    ContentTooLarge,
    IncompleteUpload,
    ModelConversionUnavailable,
    UnsafeStoragePath,
)
from cramera_scene_builder.resources import (
    GenericModelName,
    ModelSuffix,
    ResourceIdentifier,
)

# %% names


class ModelFile(StrEnum):
    """
    The prefixes of what is written to the model directory.
    """

    UPLOAD_PREFIX = ".model-"
    """
    The hidden directory an uploaded model is written to while it is read.
    """

    SOURCE = "source"
    """
    The uploaded file in that directory, with its format's suffix.
    """

    OUTPUT = "output"
    """
    The directory in it the URDF and its meshes are written to.
    """


UNSAFE_NAME_CHARACTERS = re.compile(r"[^A-Za-z0-9_-]+")
"""
The characters a model name loses, since it names a directory and the URDF's links.
"""

MAXIMUM_MODEL_NAME_LENGTH = 64
"""
How many characters of the uploaded file's name the model keeps.
"""

HASH_LENGTH = 16
"""
How many hexadecimal digits of the file's hash tell equally named models apart.
"""


@dataclass(frozen=True)
class ModelName:
    """
    The name a model is kept under, from the name the upload gives.
    """

    given: str
    """
    The name the upload gives, the file's name without its suffix.
    """

    def text(self) -> str:
        """
        :return: The given name with every run of characters other than letters,
            digits, ``_`` and ``-`` turned into one ``_``, at most
            :data:`MAXIMUM_MODEL_NAME_LENGTH` characters long; ``model`` when nothing
            is left.
        """
        name = UNSAFE_NAME_CHARACTERS.sub("_", self.given).strip("_")
        return name[:MAXIMUM_MODEL_NAME_LENGTH] or GenericModelName.MODEL.value


# %% conversion

ModelConversion = Callable[[Path, ModelFormat, str, Path], None]
"""
Reads a model file of a format and writes it under a name as ``<name>.urdf`` with its
meshes into a directory.
"""

CONVERSION_MODULE = "cramera_bridge.export.uploaded_models"
"""
The module that reads models with the world's parsers, imported only when a model is
uploaded.
"""


def bridge_conversion() -> ModelConversion:
    """
    :return: The conversion of cramera-bridge.
    :raises ModelConversionUnavailable: When cramera-bridge or the CRAM workspace it
        imports is not installed.
    """
    try:
        module = importlib.import_module(CONVERSION_MODULE)
    except ModuleNotFoundError as error:
        raise ModelConversionUnavailable() from error

    def convert(
        source: Path, model_format: ModelFormat, name: str, output: Path
    ) -> None:
        module.UploadedModel(source, model_format, name).write(output)

    return convert


# %% store


@dataclass(frozen=True)
class ModelStore:
    """
    The directory of uploaded models, the library's root
    :attr:`ReservedResourceRoot.MODELS`.
    """

    directory: Path
    """
    The model directory.
    """

    limits: SceneBuilderLimits
    """
    The builder's limits.
    """

    conversion: Callable[[], ModelConversion] = field(default=bridge_conversion)
    """
    Gives the conversion when a model is uploaded.
    """

    def keep(
        self, model_format: ModelFormat, given_name: str, stream: BodyStream
    ) -> ResourceIdentifier:
        """
        Write an uploaded model to a hidden directory chunk by chunk, read it and keep
        the URDF written from it; a model of the same name and content is kept once.

        :param model_format: The file's format.
        :param given_name: The name the upload gives the model.
        :param stream: The file's bytes as the client sends them.
        :return: The kept URDF's resource identifier.
        :raises ModelConversionUnavailable: When cramera-bridge is not installed.
        :raises ContentTooLarge: When the file is larger than the builder reads.
        :raises IncompleteUpload: When the client stops before the declared length.
        :raises UnsafeStoragePath: When the model directory is a symbolic link.
        """
        conversion = self.conversion()
        if stream.length > self.limits.maximum_model_bytes:
            raise ContentTooLarge(stream.length, self.limits.maximum_model_bytes)
        if self.directory.is_symlink():
            raise UnsafeStoragePath(self.directory)
        self.directory.mkdir(parents=True, exist_ok=True)
        name = ModelName(given_name).text()
        with tempfile.TemporaryDirectory(
            dir=self.directory, prefix=ModelFile.UPLOAD_PREFIX
        ) as scratch:
            source = Path(scratch) / f"{ModelFile.SOURCE}{model_format.suffix()}"
            content_hash = hashlib.sha256()
            with source.open("wb") as file:
                for chunk in stream.chunks():
                    content_hash.update(chunk)
                    file.write(chunk)
            if stream.read_bytes < stream.length:
                raise IncompleteUpload(stream.read_bytes, stream.length)
            folder = f"{name}-{content_hash.hexdigest()[:HASH_LENGTH]}"
            identifier = ResourceIdentifier(
                ReservedResourceRoot.MODELS, f"{folder}/{name}{ModelSuffix.URDF}"
            )
            target = self.directory / folder
            if target.is_symlink():
                raise UnsafeStoragePath(target)
            if not target.exists():
                output = Path(scratch) / ModelFile.OUTPUT
                conversion(source, model_format, name, output)
                os.replace(output, target)
        return identifier
