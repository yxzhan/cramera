"""
What the viewer's page reads from the live publisher on this machine, relayed through
the viewer's own origin.

The publisher answers this machine only, since a query runs code. The page reads the
publisher at its default address through the viewer, so the viewer's port is the only
one a page has to reach: a phone of the network does, and so does a laptop that forwards
that port from a remote server. The observations the page follows a run by are relayed
for every page the viewer answers; the changes the page makes are relayed for this
machine, and stepping through the run's queries also for devices the viewer lets control
runs.
"""

from __future__ import annotations

import re
from contextlib import closing
from dataclasses import dataclass
from enum import StrEnum
from functools import partial
from http import HTTPStatus
from http.client import HTTPConnection, HTTPException
from urllib.parse import urlencode

from typing_extensions import Any, FrozenSet, List, Mapping, Optional, Tuple

from cramera.exceptions import (
    LivePublisherBusy,
    LivePublisherUnreachable,
    UnknownLiveRead,
)
from cramera.http.addresses import url_of
from cramera.http.messages import Header, HttpMethod, MediaType, Request, Response
from cramera.http.routing import ExactRoute, PrefixRoute, Route
from cramera.updates import JsonText, Topic, UpdateSignal
from cramera_protocol.live import LIVE_HOST, LIVE_PORT, LiveRoute
from cramera_protocol.live_messages import LiveParameter
from cramera_protocol.viewer import TopicPrefix, ViewerRoute

RELAYED_READS: Mapping[LiveRoute, FrozenSet[LiveParameter]] = {
    LiveRoute.INFO: frozenset(),
    LiveRoute.STATE: frozenset(),
    LiveRoute.PLAN: frozenset(),
    LiveRoute.STATECHART: frozenset(),
    LiveRoute.RECORDING: frozenset(),
    LiveRoute.LIVE_SCENE: frozenset(),
    LiveRoute.RESOLUTIONS: frozenset(),
    LiveRoute.QUERY_STEPS: frozenset({LiveParameter.REVISION}),
    LiveRoute.DETECTED_EVENTS: frozenset(),
    LiveRoute.PERCEPTION_IMAGE: frozenset({LiveParameter.KEY}),
    LiveRoute.MARKERS: frozenset(),
    LiveRoute.MARKER_TOPICS: frozenset(),
    LiveRoute.OBJECTS: frozenset(),
    LiveRoute.CAPTURED_OBJECTS: frozenset(),
    LiveRoute.ROBOTS: frozenset(),
    LiveRoute.SURFACES: frozenset(),
    LiveRoute.COLLISION_CHECKS: frozenset(),
}
"""
The routes the pages read to follow a run, each with the query parameters it takes: the
scene page's, and the objects, robots and surfaces a plugin's page, such as the plan
builder's, shows; no other route, and no other parameter, is relayed.
"""


class ChangeReach(StrEnum):
    """
    Who may make a change relayed to the publisher.
    """

    THIS_MACHINE = "this_machine"
    """
    Only pages of the machine that serves the viewer.
    """

    CONTROLLING_DEVICES = "controlling_devices"
    """
    Also other devices the viewer lets control runs.
    """


RELAYED_CHANGES: Mapping[LiveRoute, ChangeReach] = {
    LiveRoute.RECORDING_STOP: ChangeReach.THIS_MACHINE,
    LiveRoute.RECORDING_SAVE: ChangeReach.THIS_MACHINE,
    LiveRoute.RECORDING_DISCARD: ChangeReach.THIS_MACHINE,
    LiveRoute.RESOLUTION_EXECUTION: ChangeReach.THIS_MACHINE,
    LiveRoute.MARKER_TOPICS: ChangeReach.THIS_MACHINE,
    LiveRoute.QUERY_STEPS_NEXT: ChangeReach.CONTROLLING_DEVICES,
    LiveRoute.QUERY_STEPS_MODE: ChangeReach.CONTROLLING_DEVICES,
    LiveRoute.MOVE: ChangeReach.THIS_MACHINE,
    LiveRoute.CONSTRAINT: ChangeReach.THIS_MACHINE,
}
"""
The changes the pages make, relayed with their body, each with who may make it: ending,
saving and discarding the recording, executing a resolution, choosing the marker topics
read, moving an object of a staged world and attaching a constraint to the run's plan
stay with this machine, which reached the publisher directly before; letting a held run
carry on and choosing whether it is held at every query are also offered to devices that
control runs.
"""

RELAY_TIMEOUT = 30.0
"""
Seconds to wait for the publisher's answer, which includes bundling its world the first
time the page asks for the live scene; a publisher that takes longer counts as busy.
"""

LIVE_TOPICS: Mapping[LiveRoute, Tuple[float, float]] = {
    LiveRoute.INFO: (1.0, 5.0),
    LiveRoute.STATE: (0.1, 1.0),
    LiveRoute.PLAN: (0.5, 2.0),
    LiveRoute.STATECHART: (0.5, 2.0),
    LiveRoute.RECORDING: (1.0, 2.0),
    LiveRoute.RESOLUTIONS: (0.4, 2.0),
    LiveRoute.QUERY_STEPS: (0.25, 2.0),
    LiveRoute.DETECTED_EVENTS: (0.5, 2.0),
    LiveRoute.MARKER_TOPICS: (2.0, 5.0),
    LiveRoute.OBJECTS: (1.0, 2.0),
    LiveRoute.CAPTURED_OBJECTS: (0.1, 1.0),
    LiveRoute.ROBOTS: (0.1, 1.0),
    LiveRoute.SURFACES: (1.0, 2.0),
}
"""
The reads of the publisher a page may follow in the viewer's update stream, as the topic
``live/<route>``, each with the seconds between two reads while the live world moves and
while it rests: the rates the scene page asked at itself before, but for the information
of a resting world, which costs a publisher the most to answer.

The live world rests once none of them changed for two seconds, and a change of one has
all of them read at their full rate again.
"""

TOPIC_TIMEOUT = 5.0
"""
Seconds to wait for the publisher's answer to a read of a followed topic, so a publisher
that hangs holds the topic back only that long.
"""

UNCHANGED_STEPS = re.compile(rb'"unchanged"\s*:\s*true')
"""
How the publisher says that the query steps' revision named is the newest.
"""

STEPS_REVISION = re.compile(rb'"revision"\s*:\s*(\d+)')
"""
Where the query steps name their revision.
"""

UNCHANGED_LIMIT = 256
"""
The most bytes an answer that the query steps are unchanged takes: it names only their
revision.
"""

MEDIA_TYPES: Mapping[str, MediaType] = {
    media_type.value: media_type for media_type in MediaType
}
"""
The media types the viewer answers in, by the ``Content-Type`` that names them.
"""

# %% relay


@dataclass(frozen=True)
class RelayAnswer:
    """
    How the publisher answered a relayed request.
    """

    response: Optional[Response] = None
    """
    The publisher's answer, or None when no live publisher answered.
    """

    failure: str = ""
    """
    Why no live publisher answered, when none did.
    """

    busy: bool = False
    """
    Whether the publisher took the request but did not answer in time.
    """


@dataclass(frozen=True)
class LiveRelay:
    """
    Reads the live publisher on this machine for pages that cannot reach it themselves.
    """

    host: str = LIVE_HOST
    """
    The address the publisher listens on, one of this machine's own.
    """

    port: int = LIVE_PORT
    """
    The port the publisher listens on.
    """

    timeout: float = RELAY_TIMEOUT
    """
    Seconds to wait for the publisher's answer.
    """

    def address(self) -> str:
        """
        :return: The publisher's base URL.
        """
        return url_of(self.host, self.port)

    def routes(self) -> List[Route]:
        """
        :return: The viewer's routes of the relay: every read below its prefix, and one
            route for each relayed change, offered to whom :data:`RELAYED_CHANGES` names.
        """
        reads: List[Route] = [
            PrefixRoute(HttpMethod.GET, ViewerRoute.LIVE_RELAY, self.answer)
        ]
        changes = [
            ExactRoute(
                HttpMethod.POST,
                f"{ViewerRoute.LIVE_RELAY}{route.lstrip('/')}",
                self.change,
                remote_changes=reach is ChangeReach.CONTROLLING_DEVICES,
            )
            for route, reach in sorted(RELAYED_CHANGES.items())
        ]
        return reads + changes

    def answer(self, request: Request, route: str) -> Response:
        """
        :param request: A read below the relay's prefix.
        :param route: The publisher's route, relative to the prefix.
        :return: The publisher's answer, as it gave it.
        :raises UnknownLiveRead: When the page does not read the route.
        :raises LivePublisherUnreachable: When no live publisher answers.
        :raises LivePublisherBusy: When the publisher does not answer in time.
        """
        path = f"/{route}"
        if path not in RELAYED_READS:
            raise UnknownLiveRead(route)
        pairs = [
            (name, value)
            for name, values in request.parameters().items()
            if name in RELAYED_READS[path]
            for value in values
        ]
        return self.forward(
            HttpMethod.GET, f"{path}?{urlencode(pairs)}" if pairs else path
        )

    def change(self, request: Request) -> Response:
        """
        :param request: A relayed change, one of :data:`RELAYED_CHANGES` below the
            relay's prefix.
        :return: The publisher's answer, as it gave it.
        :raises LivePublisherUnreachable: When no live publisher answers.
        :raises LivePublisherBusy: When the publisher does not answer in time.
        """
        path = f"/{request.path.removeprefix(ViewerRoute.LIVE_RELAY)}"
        return self.forward(
            HttpMethod.POST,
            path,
            request.body,
            request.header(Header.CONTENT_TYPE) or MediaType.JSON,
        )

    def forward(
        self,
        method: HttpMethod,
        target: str,
        body: bytes = b"",
        media_type: Optional[str] = None,
    ) -> Response:
        """
        :param method: The request's method.
        :param target: The path and query of the request.
        :param body: The request's body, for a change.
        :param media_type: The body's media type, for a change.
        :return: The publisher's answer.
        :raises LivePublisherUnreachable: When no live publisher answers.
        :raises LivePublisherBusy: When the publisher does not answer in time.
        """
        answer = self.exchange(method, target, body, media_type, self.timeout)
        if answer.busy:
            raise LivePublisherBusy(self.address(), answer.failure)
        if answer.response is None:
            raise LivePublisherUnreachable(self.address(), answer.failure)
        return answer.response

    def exchange(
        self,
        method: HttpMethod,
        target: str,
        body: bytes = b"",
        media_type: Optional[str] = None,
        timeout: float = RELAY_TIMEOUT,
    ) -> RelayAnswer:
        """
        The relay is where a publisher that does not answer becomes an answer, so this
        is where connection errors are caught: a publisher that took the connection
        but did not answer in time is busy, any other failure means none answers.

        :param method: The request's method.
        :param target: The path and query of the request.
        :param body: The request's body, for a change.
        :param media_type: The body's media type, for a change.
        :param timeout: Seconds to wait for the answer.
        :return: The publisher's answer, or why no live publisher answered and whether
            it took the request but did not answer in time.
        """
        headers = {} if media_type is None else {Header.CONTENT_TYPE: media_type}
        connection = HTTPConnection(self.host, self.port, timeout=timeout)
        with closing(connection):
            try:
                connection.connect()
            except OSError as error:
                return RelayAnswer(failure=str(error) or type(error).__name__)
            try:
                connection.request(method, target, body or None, headers)
                answer = connection.getresponse()
                body = answer.read()
            except TimeoutError:
                return RelayAnswer(failure=f"no answer within {timeout:g} s", busy=True)
            except (OSError, HTTPException) as error:
                return RelayAnswer(failure=str(error) or type(error).__name__)
        media_type = MEDIA_TYPES.get(answer.getheader(Header.CONTENT_TYPE, ""))
        if media_type is None:
            return RelayAnswer(
                failure="the service answering there is no live publisher"
            )
        return RelayAnswer(
            Response(status=HTTPStatus(answer.status), body=body, media_type=media_type)
        )

    # %% topics

    def topics(self) -> List[Topic]:
        """
        :return: The reads of :data:`LIVE_TOPICS` as topics of the update stream, which
            rest together.
        """
        signal = UpdateSignal()
        steps = QueryStepsReads(relay=self)
        return [
            Topic(
                name=f"{TopicPrefix.LIVE}{route}",
                read=(
                    steps.read
                    if route is LiveRoute.QUERY_STEPS
                    else partial(self.observe, route)
                ),
                interval=interval,
                resting_interval=resting_interval,
                signal=signal,
            )
            for route, (interval, resting_interval) in LIVE_TOPICS.items()
        ]

    def observe(self, target: str) -> Optional[JsonText]:
        """
        :param target: A read of :data:`LIVE_TOPICS`, with its query.
        :return: The publisher's answer to it as it gave it, which the page reads, or
            None while no live publisher answers it with JSON.
        """
        answer = self.exchange(HttpMethod.GET, target, timeout=TOPIC_TIMEOUT).response
        if (
            answer is None
            or answer.status is not HTTPStatus.OK
            or answer.media_type is not MediaType.JSON
        ):
            return None
        return JsonText(answer.body)


@dataclass
class QueryStepsReads:
    """
    Reads the publisher's query steps naming the revision read last, as the scene page
    did, so steps that did not change are not sent whole four times a second.

    The revision is found in the answer's text, not by reading it, so a malformed answer
    is read whole each time and stops nothing.
    """

    relay: LiveRelay
    """
    Reads the publisher.
    """

    revision: Optional[bytes] = None
    """
    The revision of :attr:`whole`, or None.
    """

    whole: Optional[JsonText] = None
    """
    The steps read whole last, or None.
    """

    def read(self) -> Optional[JsonText]:
        """
        :return: The newest query steps, whole; None while no publisher answers.
        """
        target = (
            LiveRoute.QUERY_STEPS
            if self.revision is None
            else f"{LiveRoute.QUERY_STEPS}?"
            f"{urlencode({LiveParameter.REVISION: self.revision.decode('ascii')})}"
        )
        answer = self.relay.observe(target)
        if answer is None:
            # another publisher may number its steps anew
            self.revision = None
            self.whole = None
            return None
        unchanged = len(answer.text) <= UNCHANGED_LIMIT and UNCHANGED_STEPS.search(
            answer.text
        )
        if unchanged and self.whole is not None:
            return self.whole
        found = STEPS_REVISION.search(answer.text)
        self.revision = None if found is None else found.group(1)
        self.whole = answer
        return answer
