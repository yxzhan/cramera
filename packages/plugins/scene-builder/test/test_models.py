"""
Keeping uploaded models as URDF files with their meshes; the routes read them with the
world's parsers through cramera-bridge where it is installed.
"""

from __future__ import annotations

import io
import json
from dataclasses import replace
from http import HTTPStatus
from pathlib import Path
from urllib.parse import urlencode

import pytest

from cramera.http.messages import BodyStream, HttpMethod
from cramera_protocol.scene_builder import (
    ModelFormat,
    ModelUploadParameter,
    ReservedResourceRoot,
    ResourceDescription,
    ResourceKind,
    SceneBuilderCatalog,
    SceneBuilderRoute,
)
from cramera_scene_builder.exceptions import (
    ContentTooLarge,
    IncompleteUpload,
    ModelConversionUnavailable,
    UnsafeStoragePath,
)
from cramera_scene_builder.models import (
    MAXIMUM_MODEL_NAME_LENGTH,
    ModelConversion,
    ModelName,
    ModelStore,
)

from .conftest import DATASET, send

MODELS = DATASET / "models"
"""
The model files the tests upload.
"""


def stream_of(body: bytes, length: int = None) -> BodyStream:
    """
    :return: A request body of the bytes, declared ``length`` long.
    """
    return BodyStream(
        source=io.BytesIO(body), length=len(body) if length is None else length
    )


class RecordedConversion:
    """
    Stands in for cramera-bridge: writes ``<name>.urdf`` holding the uploaded bytes and
    records every call.
    """

    def __init__(self) -> None:
        self.calls = []

    def __call__(
        self, source: Path, model_format: ModelFormat, name: str, output: Path
    ) -> None:
        self.calls.append((source.suffix, model_format, name))
        output.mkdir()
        (output / f"{name}.urdf").write_bytes(source.read_bytes())


@pytest.fixture
def conversion() -> RecordedConversion:
    return RecordedConversion()


@pytest.fixture
def store(storage, limits, conversion) -> ModelStore:
    return ModelStore(storage.models, limits, conversion=lambda: conversion)


# %% names


@pytest.mark.parametrize(
    "given, kept",
    [
        ("kitchen", "kitchen"),
        ("My Kitchen (v2)", "My_Kitchen_v2"),
        ("../../etc", "etc"),
        ("", "model"),
        ("???", "model"),
    ],
)
def test_a_model_name_keeps_letters_digits_underscores_and_dashes(given, kept):
    assert ModelName(given).text() == kept


def test_a_long_model_name_is_cut():
    assert len(ModelName("a" * 200).text()) == MAXIMUM_MODEL_NAME_LENGTH


# %% store


def test_a_kept_model_is_a_urdf_in_a_directory_of_its_name_and_content(
    store, conversion
):
    identifier = store.keep(ModelFormat.USDA, "crate", stream_of(b"stage"))
    folder, file_name = identifier.path.split("/")
    assert identifier.root == ReservedResourceRoot.MODELS
    assert folder.startswith("crate-") and file_name == "crate.urdf"
    assert (store.directory / identifier.path).read_bytes() == b"stage"
    assert conversion.calls == [(".usda", ModelFormat.USDA, "crate")]


def test_uploading_the_same_model_again_reuses_it(store, conversion):
    first = store.keep(ModelFormat.URDF, "drawer", stream_of(b"robot"))
    second = store.keep(ModelFormat.URDF, "drawer", stream_of(b"robot"))
    assert first == second
    assert len(conversion.calls) == 1


def test_models_of_one_name_and_other_content_are_kept_apart(store):
    first = store.keep(ModelFormat.URDF, "drawer", stream_of(b"one"))
    second = store.keep(ModelFormat.URDF, "drawer", stream_of(b"two"))
    assert first != second


def test_nothing_is_left_behind_but_the_kept_model(store):
    store.keep(ModelFormat.URDF, "drawer", stream_of(b"robot"))
    assert [path.name.split("-")[0] for path in store.directory.iterdir()] == ["drawer"]


def test_a_model_larger_than_the_limit_is_refused(storage, limits, conversion):
    store = ModelStore(
        storage.models,
        replace(limits, maximum_model_bytes=3),
        conversion=lambda: conversion,
    )
    with pytest.raises(ContentTooLarge):
        store.keep(ModelFormat.URDF, "drawer", stream_of(b"four"))
    assert conversion.calls == []


def test_an_interrupted_upload_is_refused(store, conversion):
    with pytest.raises(IncompleteUpload):
        store.keep(ModelFormat.URDF, "drawer", stream_of(b"half", length=8))
    assert conversion.calls == []


def test_a_linked_model_directory_is_refused(storage, limits, conversion, tmp_path):
    storage.directory.mkdir(parents=True, exist_ok=True)
    storage.models.symlink_to(tmp_path)
    store = ModelStore(storage.models, limits, conversion=lambda: conversion)
    with pytest.raises(UnsafeStoragePath):
        store.keep(ModelFormat.URDF, "drawer", stream_of(b"robot"))


def test_without_the_bridge_a_model_upload_is_unavailable(storage, limits):
    def missing() -> ModelConversion:
        raise ModelConversionUnavailable()

    store = ModelStore(storage.models, limits, conversion=missing)
    with pytest.raises(ModelConversionUnavailable):
        store.keep(ModelFormat.URDF, "drawer", stream_of(b"robot"))


# %% routes


def upload(answerer, model_format: str, name: str, body: bytes):
    """
    :return: The answer to uploading the body as a model of the format and name.
    """
    return send(
        answerer,
        HttpMethod.POST,
        f"{SceneBuilderRoute.MODELS}{model_format}",
        query=urlencode({ModelUploadParameter.NAME: name}),
        body=body,
    )


def test_an_upload_to_another_format_is_not_found(answerer):
    answer = upload(answerer, "obj", "mesh", b"o")
    assert answer.status is HTTPStatus.NOT_FOUND


@pytest.fixture
def bridge():
    return pytest.importorskip("cramera_bridge.export.uploaded_models")


@pytest.mark.parametrize(
    "file_name, model_format",
    [("drawer.urdf", ModelFormat.URDF), ("crate.usda", ModelFormat.USDA)],
)
def test_an_uploaded_model_joins_the_library_as_a_urdf(
    bridge, answerer, get, file_name, model_format
):
    name = Path(file_name).stem
    answer = upload(answerer, model_format, name, (MODELS / file_name).read_bytes())
    assert answer.status is HTTPStatus.OK, answer.body
    uploaded = ResourceDescription.from_json(json.loads(answer.body))
    offered = SceneBuilderCatalog.from_json(
        json.loads(get(SceneBuilderRoute.CATALOG).body)
    )
    assert uploaded.kind is ResourceKind.URDF
    assert uploaded.name == name
    assert uploaded in offered.resources
    urdf = get(f"{SceneBuilderRoute.ASSETS}{uploaded.identifier}")
    assert urdf.status is HTTPStatus.OK
    assert f'<robot name="{name}">' in urdf.body.decode("utf-8")


def test_a_model_the_parser_cannot_read_is_unprocessable(bridge, answerer):
    answer = upload(answerer, ModelFormat.URDF, "broken", b"no robot")
    assert answer.status is HTTPStatus.UNPROCESSABLE_ENTITY


def test_a_model_without_shapes_is_unprocessable(bridge, answerer):
    body = (MODELS / "empty.usda").read_bytes()
    answer = upload(answerer, ModelFormat.USDA, "empty", body)
    assert answer.status is HTTPStatus.UNPROCESSABLE_ENTITY
