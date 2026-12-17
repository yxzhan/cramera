"""
The processes started ahead for later requests wait until the warm-ups are released:
once the deployment's twin is shown, once a request needs one, or at a deadline.
"""

from __future__ import annotations

import threading
import time

from cramera_plan_builder.warm_ups import WarmUps


def test_released_warm_ups_start_at_once():
    started = []
    warm_ups = WarmUps.released_now()

    warm_ups.when_released(lambda: started.append("validator"))

    assert started == ["validator"]


def test_held_warm_ups_start_once_released_and_only_once():
    started = []
    warm_ups = WarmUps()
    warm_ups.when_released(lambda: started.append("validator"))
    warm_ups.when_released(lambda: started.append("demo"))
    assert started == [] and not warm_ups.is_released()

    warm_ups.release()
    warm_ups.release()

    assert started == ["validator", "demo"]
    assert warm_ups.is_released()


def test_the_warm_ups_are_released_once_the_watched_twin_is_shown():
    shown = threading.Event()
    warm_ups = WarmUps(interval=0.01)

    watching = warm_ups.release_when(shown.is_set, deadline=10.0)
    time.sleep(0.1)
    assert not warm_ups.is_released()
    shown.set()
    watching.join(5)

    assert warm_ups.is_released()


def test_the_warm_ups_are_released_at_the_deadline_though_the_twin_never_shows():
    warm_ups = WarmUps(interval=0.01)

    warm_ups.release_when(lambda: False, deadline=0.1).join(5)

    assert warm_ups.is_released()


def test_a_watch_after_the_release_starts_no_thread():
    warm_ups = WarmUps.released_now()

    assert warm_ups.release_when(lambda: False, deadline=10.0) is None
