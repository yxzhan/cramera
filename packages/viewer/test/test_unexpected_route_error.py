"""
A route that fails with an error the viewer does not expect.
"""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from http import HTTPStatus

import pytest

from cramera.http.messages import Header, HttpMethod, Request
from cramera.http.origin import OriginPolicy
from cramera.http.routing import ExactRoute, Router
from cramera.http.server import HttpServer, RequestAnswerer
from cramera_protocol.viewer import ErrorKey

# %% unexpected errors


def test_an_unexpected_error_in_a_route_is_answered_as_a_server_error():
    def failing(_):
        raise TypeError("a fault in a plugin")

    answerer = RequestAnswerer(
        router=Router([ExactRoute(HttpMethod.GET, "/failing", failing)]),
        policy=OriginPolicy(),
    )
    answer = answerer.answer(
        Request(
            method=HttpMethod.GET,
            path="/failing",
            headers={Header.HOST: "127.0.0.1:8711"},
        )
    )
    assert answer.status is HTTPStatus.INTERNAL_SERVER_ERROR


def failing_answerer() -> RequestAnswerer:
    """
    :return: An answerer whose GET and POST routes at ``/failing`` raise a ``TypeError``.
    """

    def failing(_):
        raise TypeError("a fault in a plugin")

    return RequestAnswerer(
        router=Router(
            [
                ExactRoute(HttpMethod.GET, "/failing", failing),
                ExactRoute(HttpMethod.POST, "/failing", failing),
            ]
        ),
        policy=OriginPolicy(),
    )


def test_the_server_error_names_the_error_in_the_shape_of_the_other_error_answers():
    answer = failing_answerer().answer(
        Request(
            method=HttpMethod.GET,
            path="/failing",
            headers={Header.HOST: "127.0.0.1:8711"},
        )
    )
    assert json.loads(answer.body) == {ErrorKey.ERROR: "TypeError: a fault in a plugin"}


def test_the_traceback_of_an_unexpected_error_is_logged(caplog):
    with caplog.at_level(logging.ERROR, logger="cramera.http.server"):
        failing_answerer().answer(
            Request(
                method=HttpMethod.GET,
                path="/failing",
                headers={Header.HOST: "127.0.0.1:8711"},
            )
        )
    (record,) = caplog.records
    assert record.exc_info is not None
    assert record.exc_info[0] is TypeError
    assert "/failing" in record.getMessage()


@pytest.mark.parametrize("method", [HttpMethod.GET, HttpMethod.HEAD, HttpMethod.POST])
def test_every_method_gets_the_server_error_over_the_socket(method):
    with HttpServer(failing_answerer()) as server:
        sent = urllib.request.Request(
            server.url() + "/failing",
            method=method,
            data=b"{}" if method is HttpMethod.POST else None,
        )
        with pytest.raises(urllib.error.HTTPError) as caught:
            urllib.request.urlopen(sent)
    assert caught.value.code == HTTPStatus.INTERNAL_SERVER_ERROR
    body = caught.value.read()
    if method is HttpMethod.HEAD:
        assert body == b""
    else:
        assert json.loads(body) == {ErrorKey.ERROR: "TypeError: a fault in a plugin"}
