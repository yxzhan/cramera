"""
The query parameters of the viewer's page.
"""

from __future__ import annotations

from enum import StrEnum

# %% parameters


class PageParameter(StrEnum):
    """
    The query parameters the viewer's page reads from its address.
    """

    SCENE = "scene"
    """
    The bundle the page opens.
    """

    LIVE = "live"
    """
    The address of a live publisher the page follows instead of a bundle.
    """

    LAYOUT = "layout"
    """
    A :class:`PageLayout` other than the full page.
    """

    PANEL = "panel"
    """
    The identity of the panel the page shows first.
    """

    FULLSCREEN = "fullscreen"
    """
    Present, with any value or none: the page takes the whole screen, as F11 does, at a
    person's first click or key press, since browsers allow it only then.
    """

    ROBOT = "robot"
    """
    The robot of the :class:`~cramera_protocol.robot_task.RobotTask` the page shows: its
    newest bundle, the scene picker offering every match when several match, or the live
    publisher's run of it once one is published.
    """

    TASK = "task"
    """
    The task of the robot task the page shows.
    """

    ENVIRONMENT = "environment"
    """
    The environment of the robot task the page shows, when the address narrows it to
    one.
    """


class PageLayout(StrEnum):
    """
    How much of the viewer's page is shown.
    """

    SCENE = "scene"
    """
    The scene alone, as in a window it was popped out into.
    """


# %% appearance


class Theme(StrEnum):
    """
    The colour themes of the viewer's pages.
    """

    DARK = "dark"
    """
    Light text on dark surfaces; the default.
    """

    LIGHT = "light"
    """
    Dark text on light surfaces.
    """


class PageStorageKey(StrEnum):
    """
    What the viewer's pages remember in the browser's local storage, and for
    :attr:`VIEW` in a tab's session storage.
    """

    THEME = "cramera.theme"
    """
    The :class:`Theme` a person chose.
    """

    SPLIT = "cramera.split"
    """
    The share of the scene page's width the side column takes, in percent, as a person
    dragged the divider.
    """

    QUERY_SPLIT = "cramera.query-split"
    """
    The share of the side column's height the query slot takes, in percent, as a person
    dragged the divider below it.
    """

    QUERY_FOLDED = "cramera.query-folded"
    """
    Whether a person folded the query slot to its heading.
    """

    VIEW = "cramera.view"
    """
    The scene a tab's scene page showed last, with its camera and selection, so the
    scene page opened again after another page of the viewer continues where it was.
    """
