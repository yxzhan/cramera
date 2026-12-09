"""
How the protocol's documents write a moment.
"""

from __future__ import annotations

from datetime import datetime

# %% timestamps


def utc_stamp(moment: datetime) -> str:
    """
    :param moment: A moment in UTC.
    :return: The moment as an ISO 8601 date and time to the second, with ``Z`` for UTC,
        such as ``2026-12-02T13:00:00Z``.
    """
    return moment.replace(microsecond=0).isoformat().replace("+00:00", "Z")
