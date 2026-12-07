"""Tests for starting FrostByte: the address it listens on, opening the browser, a busy port."""

from __future__ import annotations

import socket
from types import SimpleNamespace

import pytest

from frostbyte import __main__ as entry
from frostbyte import store


class FakeServer:
    """Stands in for the real web server, so nothing actually listens."""

    last: FakeServer

    def __init__(self, config) -> None:
        self.config = config
        self.ran = False
        FakeServer.last = self

    def run(self) -> None:
        self.ran = True


class FakeThread:
    """Records the background job main() sets up, instead of running it."""

    jobs: list[tuple] = []

    def __init__(self, target, args=(), daemon=None, **kwargs) -> None:
        self.job = (target, args)

    def start(self) -> None:
        # Only the browser-opening job matters here, not the download queue's worker.
        if self.job[0] is entry._open_when_ready:
            FakeThread.jobs.append(self.job)


@pytest.fixture(autouse=True)
def stay_offline(monkeypatch: pytest.MonkeyPatch) -> None:
    """main() looks for newer helper tools, a newer FrostByte and new videos; never online in tests."""
    from frostbyte import releases, tools, watch

    monkeypatch.setattr(tools.Fetcher, "keep_up_to_date", lambda self, *args, **kwargs: None)
    monkeypatch.setattr(releases.UpdateCheck, "start", lambda self, *args, **kwargs: None)
    monkeypatch.setattr(watch.Watcher, "start", lambda self: None)


@pytest.fixture
def fake_start(monkeypatch: pytest.MonkeyPatch) -> None:
    FakeThread.jobs = []
    monkeypatch.setattr(entry.uvicorn, "Server", FakeServer)
    monkeypatch.setattr(entry.threading, "Thread", FakeThread)
    monkeypatch.setattr(entry, "_port_is_free", lambda port: True)
    monkeypatch.delenv(entry.PORT_ENV, raising=False)


def test_listens_on_this_computer_only_on_port_8787(fake_start):
    assert entry.main([]) == 0
    config = FakeServer.last.config
    assert config.host == "127.0.0.1"
    assert config.port == 8787
    assert FakeServer.last.ran


def test_arranges_to_open_the_browser_at_its_address(fake_start):
    entry.main([])
    assert FakeThread.jobs == [
        (entry._open_when_ready, (FakeServer.last, "http://localhost:8787"))
    ]


def test_browser_opens_once_the_server_is_up(monkeypatch: pytest.MonkeyPatch):
    opened: list[str] = []
    monkeypatch.setattr(entry.webbrowser, "open", opened.append)
    entry._open_when_ready(SimpleNamespace(started=True), "http://localhost:8787")
    assert opened == ["http://localhost:8787"]


def test_port_can_be_changed_and_browser_can_be_left_closed(fake_start):
    assert entry.main(["--port", "9001", "--no-browser"]) == 0
    assert FakeServer.last.config.port == 9001
    assert FakeThread.jobs == []


def test_port_can_come_from_the_environment(fake_start, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv(entry.PORT_ENV, "9100")
    assert entry.main(["--no-browser"]) == 0
    assert FakeServer.last.config.port == 9100


def test_port_saved_in_settings_is_used(fake_start):
    store.save_settings({"port": 9500})
    assert entry.main(["--no-browser"]) == 0
    assert FakeServer.last.config.port == 9500


def test_command_line_and_environment_win_over_the_saved_port(fake_start, monkeypatch):
    store.save_settings({"port": 9500})
    monkeypatch.setenv(entry.PORT_ENV, "9600")
    entry.main(["--no-browser"])
    assert FakeServer.last.config.port == 9600
    entry.main(["--port", "9700", "--no-browser"])
    assert FakeServer.last.config.port == 9700


def test_busy_port_gives_a_plain_message_instead_of_a_crash(monkeypatch, capsys):
    monkeypatch.setattr(entry.uvicorn, "Server", FakeServer)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as busy:
        busy.bind(("127.0.0.1", 0))
        busy.listen()
        port = busy.getsockname()[1]
        assert entry.main(["--port", str(port), "--no-browser"]) == 1
    message = capsys.readouterr().err
    assert f"Port {port} is already in use" in message
    assert f"http://localhost:{port}" in message


# --- The packaged app: an icon next to the clock instead of a window ---------


class StartedServer(FakeServer):
    started = True
    should_exit = False


def test_with_the_tray_the_server_runs_behind_the_icon_until_quit(monkeypatch):
    from frostbyte import tray

    shown: list[tuple] = []
    monkeypatch.setattr(entry.uvicorn, "Server", StartedServer)
    monkeypatch.setattr(entry, "_port_is_free", lambda port: True)
    options: list[dict] = []
    monkeypatch.setattr(tray, "run", lambda *args, **kwargs: (shown.append(args), options.append(kwargs)))
    monkeypatch.delenv(entry.PORT_ENV, raising=False)

    assert entry.main(["--tray", "--no-browser"]) == 0
    url, image, phone_address, first_time, on_ready = shown[0]
    assert url == "http://localhost:8787"
    assert image.name == "icon-192.png"
    assert first_time is True
    assert phone_address() is None  # phones are not allowed
    assert callable(on_ready)  # notifications show through the icon once it is up
    # Run from the source code, there is no app to start with the computer: the menu leaves it out.
    assert options[0]["start_with_computer"] is None
    assert options[0]["starts_with_computer"]() is False
    assert options[0]["keep_running"]() is False  # the stand-in server has already stopped
    assert FakeServer.last.ran and FakeServer.last.should_exit
    # The welcome note is shown only the first time.
    entry.main(["--tray", "--no-browser"])
    assert shown[1][3] is False


def test_starting_the_packaged_app_twice_shows_the_running_one(monkeypatch):
    opened: list[str] = []
    monkeypatch.setattr(entry, "_port_is_free", lambda port: False)
    monkeypatch.setattr(entry, "_frostbyte_answers", lambda port: True)
    monkeypatch.setattr(entry.webbrowser, "open", opened.append)
    monkeypatch.delenv(entry.PORT_ENV, raising=False)
    assert entry.main(["--tray"]) == 0
    assert opened == ["http://localhost:8787"]


def test_another_program_on_the_port_is_reported_in_plain_words(monkeypatch):
    told: list[str] = []
    monkeypatch.setattr(entry, "_port_is_free", lambda port: False)
    monkeypatch.setattr(entry, "_frostbyte_answers", lambda port: False)
    monkeypatch.setattr(entry, "_tell", told.append)
    monkeypatch.delenv(entry.PORT_ENV, raising=False)
    assert entry.main(["--tray"]) == 1
    assert told[0].startswith("Port 8787 is already in use by another program")


def test_without_a_place_for_its_icon_frostbyte_keeps_running(monkeypatch, capsys):
    from frostbyte import tray

    def no_tray(*args, **kwargs):
        raise RuntimeError("no system tray")

    monkeypatch.setattr(entry.uvicorn, "Server", StartedServer)
    monkeypatch.setattr(entry, "_port_is_free", lambda port: True)
    monkeypatch.setattr(tray, "run", no_tray)
    monkeypatch.delenv(entry.PORT_ENV, raising=False)
    # The server (here a stand-in that stops at once) runs until it is stopped.
    assert entry.main(["--tray", "--no-browser"]) == 0
    assert FakeServer.last.ran
    assert "runs without one" in capsys.readouterr().out


@pytest.mark.parametrize(
    ("before", "after"),
    [({"LD_LIBRARY_PATH": "/app/_internal", "LD_LIBRARY_PATH_ORIG": "/opt/lib"}, "/opt/lib"), ({"LD_LIBRARY_PATH": "/app/_internal"}, None)],
)
def test_the_packaged_linux_app_hands_on_the_computers_own_library_path(monkeypatch, before, after):
    monkeypatch.setattr(entry.sys, "platform", "linux")
    monkeypatch.setattr(entry.sys, "frozen", True, raising=False)
    monkeypatch.delenv("LD_LIBRARY_PATH_ORIG", raising=False)
    for name, value in before.items():
        monkeypatch.setenv(name, value)
    entry._clean_library_path()
    assert entry.os.environ.get("LD_LIBRARY_PATH") == after
    assert "LD_LIBRARY_PATH_ORIG" not in entry.os.environ


def test_the_library_path_is_left_alone_elsewhere(monkeypatch):
    monkeypatch.setenv("LD_LIBRARY_PATH", "/mine")
    entry._clean_library_path()  # not packaged
    assert entry.os.environ["LD_LIBRARY_PATH"] == "/mine"


# --- Quit FrostByte, from its page -------------------------------------------


def test_quit_in_settings_stops_the_server(monkeypatch):
    monkeypatch.setattr(entry.uvicorn, "Server", FakeServer)
    monkeypatch.setattr(entry, "_port_is_free", lambda port: True)
    monkeypatch.delenv(entry.PORT_ENV, raising=False)
    entry.main(["--no-browser"])
    server = FakeServer.last
    assert not getattr(server, "should_exit", False)
    server.config.app.state.quit()
    assert server.should_exit


def test_only_the_computer_can_quit_frostbyte(tmp_path):
    from test_network import FakeListeners, allow, computer, phone

    from frostbyte.app import create_app

    app = create_app(web_dir=tmp_path, listeners=FakeListeners())
    here = computer(app)
    assert here.post("/api/quit").status_code == 409  # nothing to stop while testing
    stopped: list[bool] = []
    app.state.quit = lambda: stopped.append(True)
    allow(app)
    assert phone(app).post("/api/quit").status_code == 403
    assert stopped == []
    assert here.post("/api/quit").json() == {"quitting": True}
    assert stopped == [True]


def test_a_server_listens_on_the_network_with_no_browser_or_icon(fake_start, monkeypatch: pytest.MonkeyPatch, capsys):
    from frostbyte import paths

    monkeypatch.setenv(paths.SERVER_ENV, "1")
    monkeypatch.setattr(entry, "_packaged", lambda: True)  # even packaged, a server shows no icon
    monkeypatch.setattr(entry, "_log_to_file", lambda: None)
    monkeypatch.setattr(entry, "_run_with_tray", lambda *args: pytest.fail("a server has no icon"))
    assert entry.main([]) == 0
    assert FakeServer.last.config.host == "0.0.0.0"
    assert FakeServer.last.ran
    assert FakeThread.jobs == []  # no browser to open
    assert "running as a server on port 8787" in capsys.readouterr().out
