"""
The questions plugin in a viewer installation without krrood and cramera-bridge.
"""

from __future__ import annotations

import json
import subprocess
import sys
from http import HTTPStatus
from importlib.machinery import ModuleSpec

import pytest

from cramera.application import ViewerApplication
from cramera.http.messages import Header, HttpMethod, Request
from cramera.http.origin import OriginPolicy
from cramera.http.server import RequestAnswerer
from cramera.locations import DataLocations
from cramera_protocol.plugins import PluginName
from cramera_protocol.questions import QuestionsRoute
from cramera_protocol.viewer import ErrorKey, ViewerRoute
from cramera_questions.exceptions import QueryLanguageMissing
from cramera_questions.plugin import (
    QueryLanguageInstallation,
    QuestionsDependency,
    QuestionsPlugin,
)

from .dataset.files import IMPORT_PLUGIN_WITHOUT_KRROOD

LOCAL_HOST = {Header.HOST: "127.0.0.1:8711"}
"""
The headers of a request addressed to this machine.
"""


@pytest.fixture
def answerer(catalog, tmp_path) -> RequestAnswerer:
    """
    :return: The viewer's request answerer with a plugin that finds neither krrood nor
        cramera-bridge.
    """
    plugin = QuestionsPlugin(
        installation=QueryLanguageInstallation(finder=lambda name: None)
    )
    application = ViewerApplication(
        catalog=catalog,
        locations=DataLocations(data=tmp_path / "data", shared_scenes=None),
        plugins=[plugin],
    )
    return RequestAnswerer(router=application.router(), policy=OriginPolicy())


def test_the_plugin_imports_without_krrood():
    result = subprocess.run(
        [sys.executable, str(IMPORT_PLUGIN_WITHOUT_KRROOD)],
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == PluginName.QUESTIONS.value


@pytest.mark.parametrize("method", [HttpMethod.GET, HttpMethod.POST])
@pytest.mark.parametrize("plugin_route", list(QuestionsRoute))
def test_every_route_answers_what_is_missing(answerer, method, plugin_route):
    response = answerer.answer(
        Request(
            method=method,
            path=f"{ViewerRoute.PLUGIN_API}{PluginName.QUESTIONS}/{plugin_route}",
            headers=LOCAL_HOST,
        )
    )
    assert response.status is HTTPStatus.SERVICE_UNAVAILABLE
    assert (
        json.loads(response.body)[ErrorKey.ERROR]
        == QueryLanguageMissing(
            [dependency.value for dependency in QuestionsDependency]
        ).message()
    )


def test_the_plugin_still_offers_its_browser_module():
    info = QuestionsPlugin().info()
    assert info.module == f"{ViewerRoute.PLUGIN_FILES}{PluginName.QUESTIONS}/index.js"


def test_a_directory_named_like_krrood_is_no_installation():
    installation = QueryLanguageInstallation(
        finder=lambda name: ModuleSpec(name, loader=None)
    )
    assert not installation.is_installed()


def test_with_cramera_bridge_but_without_krrood_only_krrood_is_missing():
    installation = QueryLanguageInstallation(
        finder=lambda name: (
            None
            if name == QuestionsDependency.KRROOD.module
            else ModuleSpec(name, loader=None, origin=f"{name}.py")
        )
    )
    assert installation.missing() == [QuestionsDependency.KRROOD.value]


def test_krrood_split_into_namespace_distributions_is_an_installation(tmp_path):
    empty = tmp_path / "checkout" / "krrood"
    empty.mkdir(parents=True)
    distribution = tmp_path / "krrood-eql" / "src" / "krrood"
    (distribution / "entity_query_language").mkdir(parents=True)
    (distribution / "entity_query_language" / "__init__.py").write_text("")
    namespace = ModuleSpec(
        QuestionsDependency.KRROOD.value, loader=None, is_package=True
    )
    namespace.submodule_search_locations = [str(empty), str(distribution)]
    installation = QueryLanguageInstallation(
        finder=lambda name: (
            namespace
            if name == QuestionsDependency.KRROOD
            else ModuleSpec(name, loader=None, origin=f"{name}.py")
        )
    )
    assert installation.is_installed()


def test_a_namespace_of_empty_directories_named_like_krrood_is_no_installation(
    tmp_path,
):
    (tmp_path / "krrood").mkdir()
    namespace = ModuleSpec(
        QuestionsDependency.KRROOD.value, loader=None, is_package=True
    )
    namespace.submodule_search_locations = [str(tmp_path / "krrood")]
    installation = QueryLanguageInstallation(finder=lambda name: namespace)
    assert not installation.is_installed()


def test_a_bridge_without_the_engine_contract_is_reported_as_missing():
    installation = QueryLanguageInstallation(
        finder=lambda name: (
            None
            if name == QuestionsDependency.ENGINE_CONTRACT
            else ModuleSpec(name, loader=None, origin=f"{name}.py")
        )
    )
    assert installation.missing() == [QuestionsDependency.ENGINE_CONTRACT.value]


def test_a_bridge_without_the_engine_contract_answers_what_is_missing(
    catalog, tmp_path
):
    plugin = QuestionsPlugin(
        installation=QueryLanguageInstallation(
            finder=lambda name: (
                None
                if name == QuestionsDependency.ENGINE_CONTRACT
                else ModuleSpec(name, loader=None, origin=f"{name}.py")
            )
        )
    )
    application = ViewerApplication(
        catalog=catalog,
        locations=DataLocations(data=tmp_path / "data", shared_scenes=None),
        plugins=[plugin],
    )
    response = RequestAnswerer(
        router=application.router(), policy=OriginPolicy()
    ).answer(
        Request(
            method=HttpMethod.GET,
            path=f"{ViewerRoute.PLUGIN_API}{PluginName.QUESTIONS}/{QuestionsRoute.PRESETS}",
            headers=LOCAL_HOST,
        )
    )
    assert response.status is HTTPStatus.SERVICE_UNAVAILABLE
    assert (
        json.loads(response.body)[ErrorKey.ERROR]
        == QueryLanguageMissing([QuestionsDependency.ENGINE_CONTRACT.value]).message()
    )
