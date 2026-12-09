"""
Errors the stored runs plugin raises.
"""

from __future__ import annotations

from dataclasses import dataclass
from http import HTTPStatus

from typing_extensions import List

from cramera.exceptions import ViewerError


@dataclass
class StoredRunsError(ViewerError):
    """
    Stored runs the plugin cannot list or replay.
    """


@dataclass
class StoredRunsUnavailable(StoredRunsError):
    """
    A request for stored runs in a viewer without cramera-bridge or the CRAM workspace,
    which read them.
    """

    missing: List[str]
    """
    The modules that cannot be found.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.SERVICE_UNAVAILABLE

    def message(self) -> str:
        return (
            f"Stored runs are read through cramera-bridge and the CRAM workspace, and "
            f"{', '.join(self.missing)} cannot be found."
        )


@dataclass
class StoredRunReplaying(StoredRunsError):
    """
    A request to replay a run whose replay has not ended yet.
    """

    task: str
    """
    The task label of the run.
    """

    def status(self) -> HTTPStatus:
        return HTTPStatus.CONFLICT

    def message(self) -> str:
        return (
            f"{self.task} is being replayed already; its bundle opens once it is "
            f"written."
        )
