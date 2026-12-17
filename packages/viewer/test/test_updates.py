"""
The update stream: the viewer pushes the values its pages follow as server-sent events,
reads each topic only while a page follows it, and leaves no thread behind a page that
went away.
"""

from __future__ import annotations

import json
import os
import socket
import threading
import time
from http import HTTPStatus

import pytest

from cramera.application import ViewerApplication
from cramera.exceptions import TooManyUpdateStreams, UnknownUpdateTopic
from cramera.http.messages import Header, HttpMethod, MediaType, Request, Response
from cramera.http.routing import ExactRoute, Router
from cramera.http.origin import OriginPolicy
from cramera.http.server import HttpServer, RequestAnswerer, SocketChannel
from cramera.live_relay import LIVE_TOPICS, LiveRelay
from cramera.plugins import ViewerPlugin
from cramera.updates import (
    REST_AFTER,
    JsonText,
    Topic,
    UpdateHub,
    UpdateSignal,
    event_text,
)
from cramera_protocol.live import LiveRoute
from cramera_protocol.viewer import (
    TopicPrefix,
    UpdateEvent,
    UpdatesParameter,
    ViewerRoute,
)

WAIT = 5.0
"""
Seconds a test waits at most for what the stream sends.
"""

# %% helpers


class Value:
    """
    A topic's value a test changes, counting how often it was read.
    """

    def __init__(self, value: object = 0) -> None:
        self.value = value
        self.reads = 0
        self.failing = False
        self.delay = 0.0

    def read(self) -> object:
        self.reads += 1
        time.sleep(self.delay)
        if self.failing:
            raise RuntimeError("the value cannot be read")
        return self.value


class EventReader:
    """
    A page's connection to the update stream, read event by event.
    """

    def __init__(self, port: int, query: str, method: str = "GET") -> None:
        self.connection = socket.create_connection(("127.0.0.1", port), timeout=WAIT)
        self.connection.sendall(
            f"{method} {ViewerRoute.UPDATES}?{query} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n".encode()
        )
        self.buffer = b""
        self.head = self.until(b"\r\n\r\n")

    def until(self, separator: bytes) -> bytes:
        while separator not in self.buffer:
            chunk = self.connection.recv(4096)
            if not chunk:
                raise EOFError(self.buffer)
            self.buffer += chunk
        part, self.buffer = self.buffer.split(separator, 1)
        return part

    def block(self) -> bytes:
        """
        :return: The next block of the stream: an event, a heartbeat or the reconnect
            delay.
        """
        return self.until(b"\n\n")

    def event(self) -> tuple[str, object]:
        """
        :return: The next event's name and data, skipping heartbeats.
        """
        while True:
            lines = dict(
                line.split(": ", 1) if ": " in line else (line, "")
                for line in self.block().decode().split("\n")
            )
            if "event" in lines:
                return lines["event"], json.loads(lines["data"])

    def ended(self) -> bool:
        """
        :return: Whether the server closed the stream.
        """
        while True:
            chunk = self.connection.recv(4096)
            if not chunk:
                return True
            self.buffer += chunk

    def close(self) -> None:
        self.connection.close()


def eventually(condition, timeout: float = WAIT) -> bool:
    """
    :return: Whether the condition held within the timeout.
    """
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if condition():
            return True
        time.sleep(0.02)
    return condition()


class TopicPlugin(ViewerPlugin):
    """
    A plugin offering one topic.
    """

    def __init__(self, topic: Topic) -> None:
        self.topic = topic

    def name(self) -> str:
        return "watch"

    def version(self) -> str:
        return "1.0"

    def topics(self) -> list[Topic]:
        return [self.topic]


@pytest.fixture
def value() -> Value:
    return Value({"step": 1})


@pytest.fixture
def hub() -> UpdateHub:
    hub = UpdateHub(max_streams=2, heartbeat_interval=0.3, client_check_interval=0.05)
    yield hub
    hub.close()


def serving(hub: UpdateHub, catalog, locations, *topics: Topic) -> HttpServer:
    """
    :return: A viewer serving the hub, whose plugin offers the topics.
    """
    application = ViewerApplication(
        catalog=catalog,
        locations=locations,
        plugins=[TopicPlugin(topic) for topic in topics],
        updates=hub,
    )
    server = HttpServer(
        RequestAnswerer(router=application.router(), policy=OriginPolicy()),
        on_stop=[application.close],
    )
    return server


# %% the stream


def test_a_stream_sends_a_topics_value_at_once_and_again_when_it_changed(
    hub, catalog, locations, value
):
    topic = Topic(name="step", read=value.read, interval=0.02)
    with serving(hub, catalog, locations, topic) as server:
        page = EventReader(server.bound_port(), f"{UpdatesParameter.TOPICS}=watch/step")
        assert page.head.startswith(b"HTTP/1.1 200")
        assert f"Content-Type: {MediaType.EVENT_STREAM}".encode() in page.head
        assert page.block() == b"retry: 2000"
        assert page.event() == ("watch/step", {"step": 1})
        value.value = {"step": 2}
        assert page.event() == ("watch/step", {"step": 2})
        page.close()


def test_an_unchanged_value_is_not_sent_again(hub, catalog, locations, value):
    topic = Topic(name="step", read=value.read, interval=0.02)
    with serving(hub, catalog, locations, topic) as server:
        page = EventReader(server.bound_port(), f"{UpdatesParameter.TOPICS}=watch/step")
        page.block()
        assert page.event() == ("watch/step", {"step": 1})
        assert eventually(lambda: value.reads > 10)
        # only heartbeats came meanwhile
        assert page.block() == b":"
        page.close()


def test_a_topic_is_read_only_while_a_page_follows_it(hub, catalog, locations, value):
    topic = Topic(name="step", read=value.read, interval=0.02)
    with serving(hub, catalog, locations, topic) as server:
        time.sleep(0.2)
        assert value.reads == 0
        page = EventReader(server.bound_port(), f"{UpdatesParameter.TOPICS}=watch/step")
        page.event()
        page.close()
        assert eventually(lambda: hub.streams == 0)
        assert eventually(lambda: hub.feeds["watch/step"].reader is None)
        reads = value.reads
        time.sleep(0.2)
        assert value.reads == reads


def test_a_page_that_leaves_takes_its_streams_thread_with_it(
    hub, catalog, locations, value
):
    topic = Topic(name="step", read=value.read, interval=0.02)
    with serving(hub, catalog, locations, topic) as server:
        before = threading.active_count()
        pages = [
            EventReader(server.bound_port(), f"{UpdatesParameter.TOPICS}=watch/step")
            for _ in range(2)
        ]
        for page in pages:
            page.event()
        assert threading.active_count() >= before + 3
        for page in pages:
            page.close()
        assert eventually(lambda: hub.streams == 0)
        assert eventually(lambda: threading.active_count() <= before)


def test_a_page_following_a_topic_anew_gets_its_value_as_it_is_now(
    hub, catalog, locations, value
):
    topic = Topic(name="step", read=value.read, interval=0.02)
    with serving(hub, catalog, locations, topic) as server:
        query = f"{UpdatesParameter.TOPICS}=watch/step"
        page = EventReader(server.bound_port(), query)
        assert page.event() == ("watch/step", {"step": 1})
        page.close()
        assert eventually(lambda: hub.feeds["watch/step"].reader is None)
        value.value = {"step": 2}
        # the new reader takes a while to read it
        value.delay = 0.3
        again = EventReader(server.bound_port(), query)
        assert again.event() == ("watch/step", {"step": 2})
        again.close()


def test_an_idle_stream_sends_heartbeats(hub, catalog, locations, value):
    topic = Topic(name="step", read=value.read, interval=10.0)
    with serving(hub, catalog, locations, topic) as server:
        page = EventReader(server.bound_port(), f"{UpdatesParameter.TOPICS}=watch/step")
        page.event()
        assert page.block() == b":"
        assert page.block() == b":"
        page.close()


def test_the_viewer_serves_a_bounded_number_of_streams(hub, catalog, locations, value):
    topic = Topic(name="step", read=value.read, interval=0.02)
    with serving(hub, catalog, locations, topic) as server:
        query = f"{UpdatesParameter.TOPICS}=watch/step"
        pages = [EventReader(server.bound_port(), query) for _ in range(2)]
        refused = EventReader(server.bound_port(), query)
        assert refused.head.startswith(b"HTTP/1.1 503")
        pages[0].close()
        assert eventually(lambda: hub.streams == 1)
        admitted = EventReader(server.bound_port(), query)
        assert admitted.head.startswith(b"HTTP/1.1 200")
        for page in [pages[1], admitted, refused]:
            page.close()


def test_a_head_request_gets_the_headers_and_holds_no_stream(
    hub, catalog, locations, value
):
    topic = Topic(name="step", read=value.read, interval=0.02)
    with serving(hub, catalog, locations, topic) as server:
        page = EventReader(
            server.bound_port(), f"{UpdatesParameter.TOPICS}=watch/step", method="HEAD"
        )
        assert page.head.startswith(b"HTTP/1.1 200")
        assert page.ended()
        assert eventually(lambda: hub.streams == 0)
        assert value.reads == 0


def test_closing_the_viewer_ends_every_stream(hub, catalog, locations, value):
    topic = Topic(name="step", read=value.read, interval=0.02)
    server = serving(hub, catalog, locations, topic).start()
    page = EventReader(server.bound_port(), f"{UpdatesParameter.TOPICS}=watch/step")
    page.event()
    server.stop()
    assert page.ended()
    assert eventually(lambda: hub.feeds["watch/step"].reader is None)


# the reader's error is reported as a thread's error is
@pytest.mark.filterwarnings("ignore::pytest.PytestUnhandledThreadExceptionWarning")
def test_a_topic_that_cannot_be_read_ends_its_streams_and_says_so(
    hub, catalog, locations, value
):
    topic = Topic(name="step", read=value.read, interval=0.02)
    with serving(hub, catalog, locations, topic) as server:
        query = f"{UpdatesParameter.TOPICS}=watch/step"
        page = EventReader(server.bound_port(), query)
        page.event()
        value.failing = True
        assert page.event() == (UpdateEvent.UNAVAILABLE, ["watch/step"])
        assert page.ended()
        value.failing = False
        again = EventReader(server.bound_port(), query)
        assert again.event() == ("watch/step", {"step": 1})
        again.close()


def test_only_offered_topics_are_followed(hub):
    hub.offer([Topic(name="step", read=lambda: 1, interval=1.0)])
    with pytest.raises(UnknownUpdateTopic):
        hub.stream(["step", "other"])
    with pytest.raises(UnknownUpdateTopic):
        hub.stream([])
    assert hub.streams == 0


def test_a_refused_stream_is_answered_with_its_status(hub, catalog, locations):
    application = ViewerApplication(catalog=catalog, locations=locations, updates=hub)
    answerer = RequestAnswerer(router=application.router(), policy=OriginPolicy())
    answer = answerer.answer(
        Request(
            method=HttpMethod.GET,
            path=ViewerRoute.UPDATES,
            query=f"{UpdatesParameter.TOPICS}=nothing",
            headers={Header.HOST: "127.0.0.1:8711"},
        )
    )
    assert answer.status is HTTPStatus.NOT_FOUND
    hub.max_streams = 0
    with pytest.raises(TooManyUpdateStreams):
        hub.stream([f"{TopicPrefix.LIVE}{LiveRoute.INFO}"])


def test_a_plugins_topics_are_named_below_the_plugin(hub, catalog, locations):
    topic = Topic(name="step", read=lambda: 1, interval=1.0)
    application = ViewerApplication(
        catalog=catalog, locations=locations, plugins=[TopicPlugin(topic)], updates=hub
    )
    application.router()
    assert "watch/step" in hub.names()


def test_a_stream_writes_one_event_per_change():
    assert (
        event_text("live/state", b'{"a":1}') == b'event: live/state\ndata: {"a":1}\n\n'
    )


def test_a_client_is_seen_to_leave_on_a_connection_numbered_beyond_select(tmp_path):
    descriptor = os.open(tmp_path / "file", os.O_CREAT | os.O_WRONLY)
    held = [descriptor]
    # every lower number taken, the connection's is beyond what select takes
    while held[-1] < 1100:
        held.append(os.dup(descriptor))
    server, client = socket.socketpair()
    channel = SocketChannel(
        output=server.makefile("wb", buffering=0), connection=server
    )
    assert server.fileno() >= 1024
    assert channel.closed() is False
    client.close()
    assert channel.closed() is True
    server.close()
    for each in held:
        os.close(each)


# %% reading


def test_a_signal_has_its_topic_read_at_once(hub, value):
    signal = UpdateSignal()
    hub.offer([Topic(name="step", read=value.read, interval=60.0, signal=signal)])
    stream = hub.stream(["step"])
    hub.follow(stream.feeds)
    assert eventually(lambda: value.reads == 1)
    signal.notify()
    assert eventually(lambda: value.reads == 2, timeout=1.0)
    stream.release()


def test_topics_sharing_a_signal_rest_together_and_wake_together():
    signal = UpdateSignal()
    still = Topic(
        name="still", read=lambda: 1, interval=0.1, resting_interval=1.0, signal=signal
    )
    now = time.monotonic()
    assert still.next_interval(now) == 1.0
    signal.changed(now)
    assert still.next_interval(now) == 0.1
    assert still.next_interval(now + REST_AFTER) == 1.0
    generation = signal.generation
    signal.changed(now + REST_AFTER)
    # the first change after a rest wakes every topic; further changes do not
    assert signal.generation == generation + 1
    signal.changed(now + REST_AFTER + 0.1)
    assert signal.generation == generation + 1


# %% the live publisher's topics


@pytest.fixture
def publisher():
    """
    :return: A publisher answering each live read with its route.
    """
    router = Router()
    for route in LiveRoute:
        router.add(
            ExactRoute(
                HttpMethod.GET,
                route,
                lambda request: Response.of_json({"route": request.path}),
            )
        )
    with HttpServer(RequestAnswerer(router=router, policy=OriginPolicy())) as server:
        yield server


@pytest.fixture
def closed_port() -> int:
    """
    :return: A port of this machine nothing listens on.
    """
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def test_each_read_the_scene_page_follows_is_a_live_topic():
    names = {topic.name for topic in LiveRelay().topics()}
    assert names == {f"{TopicPrefix.LIVE}{route}" for route in LIVE_TOPICS}
    assert f"{TopicPrefix.LIVE}{LiveRoute.STATE}" == "live/state"


def live_topic(relay: LiveRelay, route: LiveRoute) -> Topic:
    """
    :return: The relay's topic of the route.
    """
    return {topic.name: topic for topic in relay.topics()}[f"{TopicPrefix.LIVE}{route}"]


def test_a_live_topic_follows_the_publisher(publisher):
    relay = LiveRelay(port=publisher.bound_port())
    state = live_topic(relay, LiveRoute.STATE).read()
    assert json.loads(state.text)["route"] == LiveRoute.STATE


def test_a_publishers_answer_is_passed_on_as_it_is_so_a_malformed_one_stops_no_reader():
    router = Router()
    router.add(
        ExactRoute(
            HttpMethod.GET,
            LiveRoute.STATE,
            lambda request: Response(body=b'{"broken": \n', media_type=MediaType.JSON),
        )
    )
    with HttpServer(RequestAnswerer(router=router, policy=OriginPolicy())) as server:
        state = live_topic(LiveRelay(port=server.bound_port()), LiveRoute.STATE)
        assert state.read() == JsonText(b'{"broken": \n')
    # each line of a value is a line of the event's data, which the browser joins
    assert (
        event_text("live/state", b'{"a":\n1}')
        == b'event: live/state\ndata: {"a":\ndata: 1}\n\n'
    )


def test_the_query_steps_are_read_whole_only_when_their_revision_changed():
    asked = []
    whole = {"revision": 3, "unchanged": False, "steps": [{"query": "x"}]}

    def query_steps(request: Request) -> Response:
        asked.append(request.query)
        if request.parameters().get("revision") == ["3"]:
            return Response.of_json({"revision": 3, "unchanged": True})
        return Response.of_json(whole)

    router = Router()
    router.add(ExactRoute(HttpMethod.GET, LiveRoute.QUERY_STEPS, query_steps))
    with HttpServer(RequestAnswerer(router=router, policy=OriginPolicy())) as server:
        steps = live_topic(LiveRelay(port=server.bound_port()), LiveRoute.QUERY_STEPS)
        first, second = steps.read(), steps.read()
    assert asked == ["", "revision=3"]
    assert json.loads(first.text) == whole
    assert second == first


def test_a_live_topic_is_null_while_no_publisher_answers(closed_port):
    relay = LiveRelay(port=closed_port)
    assert all(topic.read() is None for topic in relay.topics())


def test_the_live_world_rests_together():
    topics = LiveRelay().topics()
    assert len({id(topic.signal) for topic in topics}) == 1
