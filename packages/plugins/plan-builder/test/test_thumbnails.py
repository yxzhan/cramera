"""
The object models' pictures: the picture a library ships beside a model, the picture the
builder page rendered and kept in the cache, and the routes serving and keeping them.
"""

from __future__ import annotations

import json
from http import HTTPStatus

import pytest

from cramera.exceptions import FileNotInDirectory
from cramera.http.messages import HttpMethod, MediaType
from cramera_plan_builder.exceptions import ContentTooLarge, NotAPicture
from cramera_plan_builder.plugin import PlanBuilderPlugin, PlanBuilderVariable
from cramera_plan_builder.thumbnails import ObjectThumbnails
from cramera_plan_builder.workspace import WorkspaceLoader
from cramera_protocol.object_library import LibraryPreviewFile
from cramera_protocol.plan_builder import (
    ObjectModelKey,
    PlanBuilderCatalogKey,
    PlanBuilderLimits,
    PlanBuilderRoute,
)

from .conftest import DEMO_PORT, send
from .dataset.given_workspace import DATASET, LIBRARY, LibraryWorkspace

CUP = f"{LIBRARY.name}/objects/cup/model.urdf"
"""
The library model that ships its picture.
"""

MILK = "milk.stl"
"""
A mesh of the object directory, which ships no picture.
"""

RENDERED = (DATASET / "rendered_thumbnail.png").read_bytes()
"""
A picture as the builder page renders one.
"""


@pytest.fixture
def library_loader() -> WorkspaceLoader:
    """
    :return: A loader that has read the test workspace with its object library.
    """
    loader = WorkspaceLoader()
    loader.loaded = LibraryWorkspace()
    return loader


@pytest.fixture
def thumbnails(library_loader, tmp_path) -> ObjectThumbnails:
    """
    :return: The pictures of the test workspace's models, cached in the test's directory.
    """
    return ObjectThumbnails(workspace=library_loader, cache=tmp_path / "cache")


# %% pictures


def test_a_library_model_shows_the_picture_its_library_ships(thumbnails):
    assert thumbnails.picture(CUP) == (
        LIBRARY / "objects" / "cup" / LibraryPreviewFile.THUMBNAIL_PNG
    )


def test_a_model_without_a_picture_shows_the_one_rendered_for_it(thumbnails):
    assert thumbnails.picture(MILK) is None
    kept = thumbnails.keep(MILK, RENDERED)
    assert kept.parent == thumbnails.cache
    assert thumbnails.picture(MILK) == kept
    assert kept.read_bytes() == RENDERED


def test_only_a_png_picture_of_a_served_model_within_the_limit_is_kept(thumbnails):
    with pytest.raises(NotAPicture):
        thumbnails.keep(MILK, b"<svg/>")
    with pytest.raises(ContentTooLarge):
        thumbnails.keep(MILK, RENDERED + bytes(thumbnails.maximum_bytes))
    with pytest.raises(FileNotInDirectory):
        thumbnails.keep("anvil.stl", RENDERED)
    assert not thumbnails.cache.exists()


def test_the_catalog_names_the_picture_of_every_model_that_has_one(thumbnails):
    thumbnails.keep(MILK, RENDERED)
    shown = {
        model.identifier: model.thumbnail for model in thumbnails.models_with_pictures()
    }
    assert shown["cup.obj"] is None
    assert shown[MILK].startswith(f"{PlanBuilderRoute.OBJECT_THUMBNAILS}{MILK}?v=")
    assert shown[CUP].startswith(f"{PlanBuilderRoute.OBJECT_THUMBNAILS}{CUP}?v=")


# %% routes


@pytest.fixture
def library_answerer(serve, output, library_loader):
    """
    :return: The viewer's request answerer with a plan builder of the library workspace.
    """
    return serve(
        PlanBuilderPlugin(
            environment={
                PlanBuilderVariable.OUTPUT: str(output),
                PlanBuilderVariable.PORT: DEMO_PORT,
            },
            limits=PlanBuilderLimits(),
            workspace=library_loader,
        )
    )


def test_the_routes_serve_a_shipped_picture_and_keep_a_rendered_one(
    library_answerer, locations
):
    shipped = send(
        library_answerer, HttpMethod.GET, f"{PlanBuilderRoute.OBJECT_THUMBNAILS}{CUP}"
    )
    assert (shipped.status, shipped.media_type) == (HTTPStatus.OK, MediaType.PNG)
    route = f"{PlanBuilderRoute.OBJECT_THUMBNAILS}{MILK}"
    missing = send(library_answerer, HttpMethod.GET, route)
    assert missing.status == HTTPStatus.NOT_FOUND
    kept = send(library_answerer, HttpMethod.POST, route, RENDERED)
    assert kept.status == HTTPStatus.OK
    assert send(library_answerer, HttpMethod.GET, route).body == RENDERED
    assert [picture.read_bytes() for picture in locations.data.rglob("*.png")] == [
        RENDERED
    ]
    catalog = send(library_answerer, HttpMethod.GET, PlanBuilderRoute.CATALOG)
    pictures = {
        model[ObjectModelKey.IDENTIFIER]: model.get(ObjectModelKey.THUMBNAIL)
        for model in json.loads(catalog.body)[PlanBuilderCatalogKey.OBJECTS]
    }
    assert pictures[MILK].startswith(route)
