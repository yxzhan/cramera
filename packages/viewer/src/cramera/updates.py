"""
Updates the viewer pushes to its pages as server-sent events, instead of the pages
asking for them again and again.

A topic is a value the viewer reads, such as the state of a run or a part of the live
world. While a page follows a topic, one thread reads it at the topic's interval, and
more rarely while it rests; every update stream that follows the topic sends the value
each time it changed. A stream that falls behind sends only the newest value, so no
stream holds more than one value per topic. The viewer serves a bounded number of
streams; each sends a heartbeat and ends as soon as its page closes the connection, so
no thread is left behind by a page that went away.
"""

from __future__ import annotations

import logging
import re
import threading
from dataclasses import dataclass, field, replace
from time import monotonic

from typing_extensions import Any, Callable, Dict, Iterable, List, Optional, Tuple

from cramera.exceptions import TooManyUpdateStreams, UnknownUpdateTopic
from cramera.http.messages import EventChannel, StreamedBody, json_body
from cramera_protocol.viewer import UpdateEvent

logger = logging.getLogger(__name__)
"""
The logger of the update streams.
"""

MAX_UPDATE_STREAMS = 32
"""
How many update streams the viewer serves at once; each holds a thread of the server.

A page refused a stream reads by the routes instead.
"""

HEARTBEAT_INTERVAL = 15.0
"""
Seconds between two heartbeats of a stream that has nothing else to send, so proxies
keep the connection and a client that went away without closing it is noticed.
"""

CLIENT_CHECK_INTERVAL = 1.0
"""
Seconds between two looks whether the client of a stream closed its connection.
"""

REST_AFTER = 2.0
"""
Seconds a topic, or each topic of a group that rests together, has to stay unchanged
before it is read at its resting interval.
"""

RECONNECT_DELAY = 2000
"""
Milliseconds the browser waits before it connects again to a stream that dropped.
"""

TopicReader = Callable[[], Any]
"""
Reads a topic's value: a protocol value, a JSON-serializable value, or
:class:`JsonText`.
"""

LINE_BREAK = re.compile(rb"\r\n|\r|\n")
"""
What ends a line of an event's data.
"""


@dataclass(frozen=True)
class JsonText:
    """
    A value someone else wrote as JSON, such as a live publisher's answer, sent as it
    is: the viewer neither reads nor checks it, so a malformed one reaches the page,
    which says so, and stops no reader.
    """

    text: bytes
    """
    The JSON text.
    """


# %% topics


class UpdateSignal:
    """
    Wakes the readers of the topics that share it, and notes when one of them changed
    last, so that they rest together: a live world whose state stays still lets all its
    parts be read rarely, and the first change of one has all of them read at their full
    rate again.
    """

    def __init__(self) -> None:
        self.condition = threading.Condition()
        """
        Guards :attr:`generation` and :attr:`changed_at`.
        """

        self.generation = 0
        """
        Counts the wake-ups, so a reader notices one it was not waiting for yet.
        """

        self.changed_at = float("-inf")
        """
        When, by :func:`time.monotonic`, a topic sharing the signal changed last.
        """

    def notify(self) -> None:
        """
        Have every topic sharing the signal read at once, as after a change the reader
        cannot see coming, such as a run started.
        """
        with self.condition:
            self.generation += 1
            self.condition.notify_all()

    def changed(self, now: float) -> int:
        """
        Note a change of a topic sharing the signal; the topics that rested are read at
        once.

        :param now: When the change was seen, by :func:`time.monotonic`.
        :return: The generation after the change, which the changed topic's reader has
            seen.
        """
        with self.condition:
            rested = self.rests(now)
            self.changed_at = now
            if rested:
                self.generation += 1
                self.condition.notify_all()
            return self.generation

    def rests(self, now: float) -> bool:
        """
        :param now: The time, by :func:`time.monotonic`.
        :return: Whether no topic sharing the signal changed for :data:`REST_AFTER`.
        """
        return now - self.changed_at >= REST_AFTER

    def wait(self, generation: int, timeout: float) -> int:
        """
        :param generation: The generation the caller has seen.
        :param timeout: The longest wait, in seconds.
        :return: The generation once it moved on, or after the timeout.
        """
        with self.condition:
            self.condition.wait_for(lambda: self.generation != generation, timeout)
            return self.generation


@dataclass(frozen=True)
class Topic:
    """
    A value the viewer reads for the pages that follow it.
    """

    name: str
    """
    The topic's name in the update stream; a plugin's topics are named
    ``<plugin>/<name>`` there.
    """

    read: TopicReader
    """
    Reads the value; None when there is nothing to show, such as a live publisher that
    does not answer.
    """

    interval: float
    """
    Seconds between two reads while the value changes.
    """

    resting_interval: Optional[float] = None
    """
    Seconds between two reads once the value, or every value sharing its :attr:`signal`,
    stayed unchanged for :data:`REST_AFTER`; None reads at :attr:`interval` always.
    """

    signal: UpdateSignal = field(default_factory=UpdateSignal, compare=False)
    """
    Wakes the topic's reader at once when the reader's owner knows the value changed,
    and lets topics rest together.
    """

    def below(self, prefix: str) -> Topic:
        """
        :param prefix: The prefix, such as a plugin's name.
        :return: The same topic named ``<prefix>/<name>``.
        """
        return replace(self, name=f"{prefix}/{self.name}")

    def next_interval(self, now: float) -> float:
        """
        :param now: The time, by :func:`time.monotonic`.
        :return: Seconds until the next read.
        """
        if self.resting_interval is not None and self.signal.rests(now):
            return self.resting_interval
        return self.interval


@dataclass(eq=False)
class TopicFeed:
    """
    A topic's newest value, shared by the streams that follow it; guarded by its hub's
    condition.
    """

    topic: Topic
    """
    The topic.
    """

    data: Optional[bytes] = None
    """
    The newest value as JSON, or None before its reader read it once.
    """

    version: int = 0
    """
    Counts the changes of :attr:`data`.
    """

    followers: int = 0
    """
    How many streams follow the topic; its reader runs while one does.
    """

    reader: Optional[threading.Thread] = None
    """
    The thread reading the topic, or None.
    """

    failed: bool = False
    """
    Whether the reader stopped on an error; a stream that follows the topic anew starts
    a new reader.
    """


# %% hub


@dataclass(eq=False)
class UpdateHub:
    """
    The topics the viewer offers and the update streams that follow them.
    """

    max_streams: int = MAX_UPDATE_STREAMS
    """
    How many streams are served at once.
    """

    heartbeat_interval: float = HEARTBEAT_INTERVAL
    """
    Seconds between two heartbeats of an idle stream.
    """

    client_check_interval: float = CLIENT_CHECK_INTERVAL
    """
    Seconds between two looks whether a stream's client left.
    """

    feeds: Dict[str, TopicFeed] = field(default_factory=dict)
    """
    The offered topics, by name.
    """

    streams: int = 0
    """
    How many streams are served now.
    """

    closed: bool = False
    """
    Whether the hub closed with the viewer; every stream ends then.
    """

    condition: threading.Condition = field(default_factory=threading.Condition)
    """
    Guards the feeds, :attr:`streams` and :attr:`closed`, and announces their changes.
    """

    def offer(self, topics: Iterable[Topic]) -> None:
        """
        :param topics: Topics the pages may follow, named as the stream names them.
        """
        with self.condition:
            for topic in topics:
                self.feeds[topic.name] = TopicFeed(topic=topic)

    def names(self) -> List[str]:
        """
        :return: The names of the offered topics.
        """
        with self.condition:
            return sorted(self.feeds)

    def stream(self, names: List[str]) -> UpdateStream:
        """
        :param names: The topics to follow.
        :return: A stream of their values, holding one of the hub's places for streams
            until it is released.
        :raises UnknownUpdateTopic: When a topic is not offered, or none is named.
        :raises TooManyUpdateStreams: When the hub serves :attr:`max_streams` already.
        """
        with self.condition:
            unknown = [name for name in names if name not in self.feeds] or (
                [] if names else [""]
            )
            if unknown:
                raise UnknownUpdateTopic(unknown[0])
            if self.streams >= self.max_streams or self.closed:
                raise TooManyUpdateStreams(self.max_streams)
            self.streams += 1
            feeds = [self.feeds[name] for name in dict.fromkeys(names)]
        return UpdateStream(hub=self, feeds=feeds)

    def close(self) -> None:
        """
        End every stream and stop every reader.
        """
        with self.condition:
            self.closed = True
            self.condition.notify_all()
            signals = [feed.topic.signal for feed in self.feeds.values()]
        for signal in signals:
            signal.notify()

    # %% followers

    def follow(self, feeds: List[TopicFeed]) -> None:
        """
        :param feeds: Topics a stream starts to follow; a topic without a reader gets
            one.
        """
        with self.condition:
            for feed in feeds:
                feed.followers += 1
                if feed.reader is None:
                    feed.failed = False
                    feed.reader = threading.Thread(
                        target=self.read,
                        args=(feed,),
                        name=f"update topic {feed.topic.name}",
                        daemon=True,
                    )
                    feed.reader.start()

    def unfollow(self, feeds: List[TopicFeed]) -> None:
        """
        :param feeds: Topics a stream stops following; a reader whose topic nobody
            follows ends at its next read.
        """
        with self.condition:
            for feed in feeds:
                feed.followers -= 1

    def released(self) -> None:
        """
        Free the place of a stream that ended.
        """
        with self.condition:
            self.streams -= 1
            self.condition.notify_all()

    def read(self, feed: TopicFeed) -> None:
        """
        Read a topic until nobody follows it or the hub closes, and announce each
        change. An error of the read ends the reader and is reported as a thread's error
        is; the streams following the topic say so to their pages and end.

        :param feed: The topic.
        """
        topic = feed.topic
        generation = topic.signal.generation
        ended = False
        try:
            while not ended:
                with self.condition:
                    ended = self.closed or feed.followers == 0
                    if ended:
                        # nobody reads the value any more, so it ages: the next page
                        # gets it once it was read anew
                        feed.reader = None
                        feed.data = None
                        break
                value = topic.read()
                data = value.text if isinstance(value, JsonText) else json_body(value)
                now = monotonic()
                with self.condition:
                    changed = data != feed.data
                    if changed:
                        feed.data = data
                        feed.version += 1
                        self.condition.notify_all()
                if changed:
                    generation = topic.signal.changed(now)
                generation = topic.signal.wait(generation, topic.next_interval(now))
        finally:
            if not ended:
                with self.condition:
                    feed.reader = None
                    feed.data = None
                    feed.failed = True
                    self.condition.notify_all()

    def news(
        self, sent: Dict[TopicFeed, int], timeout: float
    ) -> Tuple[Optional[List[Tuple[TopicFeed, int, bytes]]], List[TopicFeed]]:
        """
        Wait until a followed topic changed or failed, or the timeout passed.

        :param sent: The version of each followed topic its stream sent last.
        :param timeout: The longest wait, in seconds.
        :return: Each changed topic with its newest version and value, or None once the
            hub closed; and the topics whose reader failed.
        """

        def changes() -> List[Tuple[TopicFeed, int, bytes]]:
            return [
                (feed, feed.version, feed.data)
                for feed, version in sent.items()
                if feed.version != version and feed.data is not None
            ]

        def failures() -> List[TopicFeed]:
            return [feed for feed in sent if feed.failed]

        with self.condition:
            self.condition.wait_for(
                lambda: self.closed or bool(changes()) or bool(failures()), timeout
            )
            if self.closed:
                return None, []
            return changes(), failures()


# %% streams


def event_text(name: str, data: bytes) -> bytes:
    """
    :param name: The event's name.
    :param data: Its data, JSON; each of its lines is a data line, which the browser
        joins again.
    :return: The event as the stream writes it.
    """
    lines = b"".join(b"data: " + line + b"\n" for line in LINE_BREAK.split(data))
    return b"event: " + name.encode("utf-8") + b"\n" + lines + b"\n"


HEARTBEAT = b":\n\n"
"""
A comment line, which the browser ignores.
"""


@dataclass(eq=False)
class UpdateStream(StreamedBody):
    """
    One page's stream of the topics it follows.
    """

    hub: UpdateHub
    """
    The hub whose topics are followed.
    """

    feeds: List[TopicFeed]
    """
    The followed topics.
    """

    following: bool = False
    """
    Whether the stream follows its topics now.
    """

    held: bool = True
    """
    Whether the stream holds its place among the hub's streams.
    """

    clock: Callable[[], float] = field(default=monotonic)
    """
    The stream's clock, in seconds.
    """

    def serve(self, channel: EventChannel) -> None:
        """
        Send each topic's value as soon as it is known and again whenever it changed, a
        heartbeat while nothing changes, until the client leaves, a topic's reader
        failed, or the hub closed.

        :param channel: The client's connection.
        """
        hub = self.hub
        hub.follow(self.feeds)
        self.following = True
        channel.send(f"retry: {RECONNECT_DELAY}\n\n".encode("ascii"))
        sent = {feed: 0 for feed in self.feeds}
        heartbeat_due = self.clock() + hub.heartbeat_interval
        while True:
            changes, failed = hub.news(sent, hub.client_check_interval)
            if changes is None:
                return
            for feed, version, data in changes:
                channel.send(event_text(feed.topic.name, data))
                sent[feed] = version
            if failed:
                names = [feed.topic.name for feed in failed]
                logger.warning("The update topics %s stopped being read.", names)
                channel.send(event_text(UpdateEvent.UNAVAILABLE, json_body(names)))
                return
            if channel.closed():
                return
            now = self.clock()
            if now >= heartbeat_due:
                channel.send(HEARTBEAT)
                heartbeat_due = now + hub.heartbeat_interval

    def release(self) -> None:
        if self.following:
            self.following = False
            self.hub.unfollow(self.feeds)
        if self.held:
            self.held = False
            self.hub.released()
