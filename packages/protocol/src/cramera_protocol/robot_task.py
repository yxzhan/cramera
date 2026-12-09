"""
Which robot performs which task in which environment, by the identifiers a page address
names them with.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from typing_extensions import Optional

from cramera_protocol.document import JsonDocument, document_field

# %% robot task


class RobotTaskKey(StrEnum):
    """
    The keys of a :class:`RobotTask`.
    """

    ENVIRONMENT = "environment"
    """
    The environment's identifier.
    """

    ROBOT = "robot"
    """
    The robot's identifier.
    """

    TASK = "task"
    """
    The task's identifier.
    """


@dataclass(kw_only=True)
class RobotTask(JsonDocument):
    """
    A robot task as a robot task demo names its recording,
    ``<environment>_<robot>_<task>``, kept as its parts so that a page address can name
    them: ``?robot=<robot>&task=<task>&environment=<environment>``.
    """

    robot: str = document_field(RobotTaskKey.ROBOT)
    """
    The robot's identifier, such as ``pr2``.
    """

    task: str = document_field(RobotTaskKey.TASK)
    """
    The task's identifier, such as ``TurnOnSinkFaucet``.
    """

    environment: Optional[str] = document_field(RobotTaskKey.ENVIRONMENT, default=None)
    """
    The environment's identifier, the name of the environment bundle the task is
    performed in, or None for a task performed without one.
    """
