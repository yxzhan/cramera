"""
``cramera-shot``: a screenshot of a viewer page in a headless browser, taken once the
page reports that its scene is ready.

The browser is driven through the WebDriver HTTP protocol, so only a driver program
(geckodriver or chromedriver) is needed besides the standard library.
"""

from __future__ import annotations

import argparse
import base64
import http.client
import json
import logging
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path

from typing_extensions import Any, Dict, List, Optional, Sequence

from cramera.http.messages import HttpMethod
from cramera_protocol.events import PageReportKey, PageState, PageStateAttribute

logger = logging.getLogger(__name__)

DRIVER_TIMEOUT = 20.0
"""
How long a driver gets to start listening, to answer its status and to exit once
stopped, in seconds.
"""

CACHE_HOME_VARIABLE = "XDG_CACHE_HOME"
"""
The environment variable naming the user's cache directory, ``~/.cache`` when unset.
"""

# %% page state


PAGE_STATE_SCRIPT = (
    "const data = document.documentElement.dataset;"
    f"return {{{PageReportKey.STATE}: data.{PageStateAttribute.STATE} || null,"
    f" {PageReportKey.STATUS}: data.{PageStateAttribute.STATUS} || null}};"
)
"""
The script reading the page's state and status line.
"""


@dataclass(frozen=True)
class PageReport:
    """
    What the page reported when the screenshot was taken.
    """

    state: Optional[str]
    """
    The page state, or None when the page never reported one.
    """

    status: Optional[str]
    """
    The page's status line.
    """

    def succeeded(self) -> bool:
        """
        :return: Whether the page showed its scene.
        """
        return self.state == PageState.READY


# %% browsers


class BrowserKind(StrEnum):
    """
    The browsers a screenshot can be taken in.
    """

    FIREFOX = "firefox"
    """
    Firefox through geckodriver.
    """

    CHROME = "chrome"
    """
    Chrome or Chromium through chromedriver.
    """

    def driver_program(self) -> str:
        """
        :return: The name of the WebDriver program of this browser.
        """
        return {BrowserKind.FIREFOX: "geckodriver", BrowserKind.CHROME: "chromedriver"}[
            self
        ]

    @staticmethod
    def of_driver_status(status: Dict[str, Any]) -> BrowserKind:
        """
        :param status: A driver's answer to ``/status``.
        :return: The browser the driver controls: chromedriver names its build there,
            geckodriver only says whether it is ready.
        """
        if WebDriverKey.BUILD in status:
            return BrowserKind.CHROME
        return BrowserKind.FIREFOX

    def capabilities(self, width: int, height: int) -> Dict[str, Any]:
        """
        :param width: The window width in pixels.
        :param height: The window height in pixels.
        :return: The WebDriver capabilities of a headless window with WebGL.
        """
        if self is BrowserKind.FIREFOX:
            options = {
                WebDriverKey.ARGUMENTS: [
                    "-headless",
                    f"--width={width}",
                    f"--height={height}",
                ],
                WebDriverKey.PREFERENCES: {
                    "webgl.force-enabled": True,
                    "webgl.disabled": False,
                },
            }
            return {
                WebDriverKey.BROWSER_NAME: self.value,
                WebDriverKey.FIREFOX_OPTIONS: options,
            }
        options = {
            WebDriverKey.ARGUMENTS: [
                "--headless=new",
                f"--window-size={width},{height}",
                "--use-angle=swiftshader",
                "--enable-unsafe-swiftshader",
                "--no-sandbox",
            ]
        }
        return {
            WebDriverKey.BROWSER_NAME: self.value,
            WebDriverKey.CHROME_OPTIONS: options,
        }


# %% WebDriver


class WebDriverKey(StrEnum):
    """
    The keys of WebDriver requests and answers.
    """

    VALUE = "value"
    """
    The payload of every answer.
    """

    SESSION_IDENTIFIER = "sessionId"
    """
    The identity of a new session.
    """

    CAPABILITIES = "capabilities"
    """
    The requested browser features of a new session.
    """

    ALWAYS_MATCH = "alwaysMatch"
    """
    Capabilities every matching browser must have.
    """

    URL = "url"
    """
    The page to load.
    """

    SCRIPT = "script"
    """
    A script to run in the page.
    """

    ARGUMENTS = "args"
    """
    The arguments of a script or of a browser program.
    """

    BROWSER_NAME = "browserName"
    """
    The browser a session runs.
    """

    FIREFOX_OPTIONS = "moz:firefoxOptions"
    """
    Firefox's own session options.
    """

    CHROME_OPTIONS = "goog:chromeOptions"
    """
    Chrome's own session options.
    """

    PREFERENCES = "prefs"
    """
    Firefox preferences of a session.
    """

    READY = "ready"
    """
    Whether a driver takes a new session now.
    """

    MESSAGE = "message"
    """
    A driver's explanation of its status.
    """

    BUILD = "build"
    """
    The version a chromedriver reports in its status.
    """


@dataclass(frozen=True)
class WebDriverEndpoint:
    """
    The WebDriver endpoints a screenshot uses.
    """

    session: Optional[str] = None
    """
    The session the endpoints act on, None for creating one.
    """

    def status(self) -> str:
        """
        :return: The endpoint that tells whether the driver takes a new session.
        """
        return "/status"

    def new_session(self) -> str:
        """
        :return: The endpoint that creates a session.
        """
        return "/session"

    def page(self) -> str:
        """
        :return: The endpoint that loads a page.
        """
        return f"/session/{self.session}/url"

    def script(self) -> str:
        """
        :return: The endpoint that runs a script synchronously.
        """
        return f"/session/{self.session}/execute/sync"

    def screenshot(self) -> str:
        """
        :return: The endpoint that captures the window.
        """
        return f"/session/{self.session}/screenshot"

    def end(self) -> str:
        """
        :return: The endpoint that closes the session.
        """
        return f"/session/{self.session}"


class UnusableDriver(RuntimeError):
    """
    What listens on the given driver port cannot take a session of the asked browser.
    """


@dataclass
class WebDriver:
    """
    A WebDriver program listening on a local port, started by this object unless a
    driver is already there.
    """

    kind: BrowserKind
    """
    The browser the driver controls.
    """

    port: int = 0
    """
    The port the driver listens on; 0 uses a driver an earlier run could not stop, or
    starts one on a free port.

    A driver already listening on a given port is used instead of starting one.
    """

    process: Optional[subprocess.Popen] = field(default=None, init=False)
    """
    The driver process while started.
    """

    def start(self) -> WebDriver:
        """
        Start the driver and wait until it accepts sessions.

        A driver already listening on the given port is used instead, and without a
        port, a free driver an earlier run could not stop; neither is stopped.

        :return: This driver.
        :raises FileNotFoundError: When the driver program is not installed.
        :raises UnusableDriver: When what listens on the given port cannot take a
            session of this browser.
        """
        if self.port != 0 and self.is_listening():
            refusal = self.refusal()
            if refusal is not None:
                raise UnusableDriver(refusal)
            return self
        if self.port == 0 and self.use_left_driver():
            return self
        program = shutil.which(self.kind.driver_program())
        if program is None:
            raise FileNotFoundError(self.kind.driver_program())
        if self.port == 0:
            self.port = self.free_port()
        self.process = subprocess.Popen(
            [program, f"--port={self.port}"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        self.wait_until_ready()
        return self

    def status(self) -> Optional[Dict[str, Any]]:
        """
        :return: The driver's answer to ``/status``, None when what listens on the port
            does not answer as a WebDriver.
        """
        try:
            status = self.call(
                HttpMethod.GET, WebDriverEndpoint().status(), timeout=DRIVER_TIMEOUT
            )
        except (OSError, ValueError, KeyError, TypeError, http.client.HTTPException):
            return None
        if not isinstance(status, dict) or WebDriverKey.READY not in status:
            return None
        return status

    def refusal(self) -> Optional[str]:
        """
        :return: Why what listens on the port cannot take a session of this browser
            now, None when it can.
        """
        status = self.status()
        if status is None:
            return f"nothing on port {self.port} answers as a WebDriver"
        program = BrowserKind.of_driver_status(status).driver_program()
        if program != self.kind.driver_program():
            return f"port {self.port} has {program}, not {self.kind.driver_program()}"
        if not status[WebDriverKey.READY]:
            return (
                f"{program} on port {self.port} is busy:"
                f" {status.get(WebDriverKey.MESSAGE)}"
            )
        return None

    def use_left_driver(self) -> bool:
        """
        Use a free driver of this browser that an earlier run could not stop, and forget
        those no longer running.

        :return: Whether such a driver was free.
        """
        left = self.left_ports()
        running = []
        free = None
        for port in left:
            status = WebDriver(self.kind, port=port).status()
            if status is None or BrowserKind.of_driver_status(status) is not self.kind:
                continue
            running.append(port)
            if free is None and status[WebDriverKey.READY]:
                free = port
        if running != left:
            self.remember_left_ports(running)
        if free is None:
            return False
        self.port = free
        return True

    def left_ports_file(self) -> Path:
        """
        :return: The file remembering the ports of the drivers of this browser that
            runs could not stop, in the user's cache directory.
        """
        cache = os.environ.get(CACHE_HOME_VARIABLE) or Path.home() / ".cache"
        return Path(cache) / "cramera" / f"{self.kind.driver_program()}-ports"

    def left_ports(self) -> List[int]:
        """
        :return: The ports of the drivers of this browser that runs could not stop.
        """
        try:
            return [int(port) for port in self.left_ports_file().read_text().split()]
        except (OSError, ValueError):
            return []

    def remember_left_ports(self, ports: Sequence[int]) -> bool:
        """
        :param ports: The ports of the drivers of this browser that runs could not
            stop.
        :return: Whether they were written down.
        """
        file = self.left_ports_file()
        try:
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text("".join(f"{port}\n" for port in ports))
        except OSError:
            return False
        return True

    @staticmethod
    def free_port() -> int:
        """
        :return: A port no program listens on right now.
        """
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            return probe.getsockname()[1]

    def wait_until_ready(self, timeout: float = DRIVER_TIMEOUT) -> None:
        """
        :param timeout: How long to wait in seconds.
        :raises TimeoutError: When the driver does not get ready in time.
        """
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if self.is_listening():
                return
            time.sleep(0.2)
        raise TimeoutError(f"{self.kind.driver_program()} did not start")

    def is_listening(self) -> bool:
        """
        :return: Whether the driver's port accepts connections.
        """
        with socket.socket() as probe:
            return probe.connect_ex(("127.0.0.1", self.port)) == 0

    def call(
        self,
        method: HttpMethod,
        path: str,
        body: Optional[Dict[str, Any]] = None,
        timeout: float = 300.0,
    ) -> Any:
        """
        :param method: The HTTP method.
        :param path: The WebDriver endpoint.
        :param body: The JSON body, if any.
        :param timeout: How long to wait for the answer in seconds.
        :return: The ``value`` of the driver's answer.
        """
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            method=method.value,
            data=None if body is None else json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=timeout) as answer:
            return json.loads(answer.read())[WebDriverKey.VALUE]

    def stop(self) -> None:
        """
        Stop the driver if this object started it.

        A driver whose confinement refuses this process's signals, as the snap
        geckodriver's AppArmor profile refuses those of an application confined by a
        profile of its own, is left running and remembered, so that later runs use it
        instead of starting another.
        """
        if self.process is None:
            return
        process, self.process = self.process, None
        try:
            process.terminate()
        except PermissionError:
            left = [port for port in self.left_ports() if port != self.port]
            if self.remember_left_ports([*left, self.port]):
                outcome = (
                    "later runs use it instead of starting another"
                    f" (remembered in {self.left_ports_file()})"
                )
            else:
                outcome = f"use it again with --driver-port {self.port}"
            logger.warning(
                "%s (process %d) refuses to be stopped and keeps listening on port %d;"
                " %s",
                self.kind.driver_program(),
                process.pid,
                self.port,
                outcome,
            )
            return
        try:
            process.wait(timeout=DRIVER_TIMEOUT)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=DRIVER_TIMEOUT)

    def __enter__(self) -> WebDriver:
        return self.start()

    def __exit__(self, *exception: object) -> None:
        self.stop()


# %% screenshot


@dataclass(frozen=True)
class Screenshot:
    """
    One screenshot of a viewer page.
    """

    url: str
    """
    The page.
    """

    output: Path
    """
    The PNG file to write.
    """

    width: int = 1600
    """
    The window width in pixels.
    """

    height: int = 1000
    """
    The window height in pixels.
    """

    timeout: float = 120.0
    """
    How long to wait for the page to report a final state, in seconds.
    """

    settle: float = 2.0
    """
    How long to let the ready page render before the screenshot, in seconds.
    """

    def take(self, driver: WebDriver) -> PageReport:
        """
        Load the page, wait until it reports ready or failed, and save the screenshot.

        :param driver: A started driver.
        :return: What the page reported.
        """
        capabilities = {
            WebDriverKey.CAPABILITIES: {
                WebDriverKey.ALWAYS_MATCH: driver.kind.capabilities(
                    self.width, self.height
                )
            }
        }
        created = driver.call(
            HttpMethod.POST, WebDriverEndpoint().new_session(), capabilities
        )
        endpoint = WebDriverEndpoint(created[WebDriverKey.SESSION_IDENTIFIER])
        try:
            driver.call(HttpMethod.POST, endpoint.page(), {WebDriverKey.URL: self.url})
            report = self.wait_for_final_state(driver, endpoint)
            time.sleep(self.settle)
            image = driver.call(HttpMethod.GET, endpoint.screenshot())
            self.output.parent.mkdir(parents=True, exist_ok=True)
            self.output.write_bytes(base64.b64decode(image))
        finally:
            driver.call(HttpMethod.DELETE, endpoint.end())
        return report

    def wait_for_final_state(
        self, driver: WebDriver, endpoint: WebDriverEndpoint
    ) -> PageReport:
        """
        :param driver: A started driver.
        :param endpoint: The endpoints of the session showing the page.
        :return: The page's report once it is ready or failed, or the last report
            when the timeout passes.
        """
        deadline = time.monotonic() + self.timeout
        report = PageReport(state=None, status=None)
        while time.monotonic() < deadline:
            values = driver.call(
                HttpMethod.POST,
                endpoint.script(),
                {WebDriverKey.SCRIPT: PAGE_STATE_SCRIPT, WebDriverKey.ARGUMENTS: []},
            )
            report = PageReport(
                state=values[PageReportKey.STATE], status=values[PageReportKey.STATUS]
            )
            if report.state in (PageState.READY, PageState.FAILED):
                return report
            time.sleep(0.5)
        return report


def main(arguments: Optional[Sequence[str]] = None) -> int:
    """
    Take a screenshot of a viewer page.

    :param arguments: The command-line arguments; the process arguments when None.
    :return: 0 when the page showed its scene, 1 otherwise.
    """
    parser = argparse.ArgumentParser(
        prog="cramera-shot", description=__doc__.strip().splitlines()[0]
    )
    parser.add_argument("url")
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--browser",
        type=BrowserKind,
        default=BrowserKind.CHROME,
        choices=list(BrowserKind),
    )
    parser.add_argument(
        "--size", nargs=2, type=int, default=(1600, 1000), metavar=("WIDTH", "HEIGHT")
    )
    parser.add_argument("--timeout", type=float, default=120.0)
    parser.add_argument(
        "--report", type=Path, default=None, help="also write the page report as JSON"
    )
    parser.add_argument(
        "--driver-port",
        type=int,
        default=0,
        metavar="PORT",
        help="the driver's port; a driver already listening there is not stopped",
    )
    parsed = parser.parse_args(arguments)
    screenshot = Screenshot(
        url=parsed.url,
        output=parsed.output,
        width=parsed.size[0],
        height=parsed.size[1],
        timeout=parsed.timeout,
    )
    try:
        with WebDriver(parsed.browser, port=parsed.driver_port) as driver:
            report = screenshot.take(driver)
            if parsed.report is not None:
                parsed.report.write_text(
                    json.dumps(
                        {
                            PageReportKey.STATE: report.state,
                            PageReportKey.STATUS: report.status,
                            PageReportKey.BROWSER: parsed.browser.value,
                        },
                        indent=1,
                    )
                )
    except UnusableDriver as error:
        parser.error(str(error))
    print(f"cramera-shot: {report.state} ({report.status}), saved {parsed.output}")
    return 0 if report.succeeded() else 1


if __name__ == "__main__":
    sys.exit(main())
