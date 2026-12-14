"""Starts FrostByte: ``frostbyte`` on the command line, or ``python -m frostbyte``."""

from __future__ import annotations

import argparse
import atexit
import os
import socket
import sys
import threading
import time
import webbrowser

import uvicorn

from . import __version__, cover, network, paths, store
from .app import create_app

# FrostByte listens only on this computer, unless "Allow phones on my network"
# is on in Settings. Then it listens on every address the computer has.
HOST = "127.0.0.1"
EVERYWHERE = "0.0.0.0"
DEFAULT_PORT = store.DEFAULT_PORT
PORT_ENV = "FROSTBYTE_PORT"
# The icon's menu item for starting with the computer.
START_WORDS = {"windows": "Start with Windows", "mac": "Open at login", "linux": "Start when I log in"}


def port_is_free(port: int, host: str = HOST) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        try:
            probe.bind((host, port))
        except OSError:
            return False
    return True


def _config(app, host: str, port: int) -> uvicorn.Config:
    return uvicorn.Config(
        app,
        host=host,
        port=port,
        log_level="warning",
        # Open pages keep a live-progress connection. Do not wait long for them on Ctrl+C.
        timeout_graceful_shutdown=2,
    )


def _listener_starter(app, port: int):
    """How to start listening on one more address while FrostByte runs, for phones."""

    def start(ip: str):
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            sock.bind((ip, port))  # raises OSError here, where Listeners can report it
        except OSError:
            sock.close()
            raise
        server = uvicorn.Server(_config(app, ip, port))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()

        def stop() -> None:
            server.should_exit = True
            thread.join(timeout=5)
            sock.close()

        return stop

    return start


# The tests swap this out, so nothing they do depends on which ports are busy.
_port_is_free = port_is_free


def _choose_port(from_command_line: int | None) -> int:
    """--port wins, then FROSTBYTE_PORT, then the port saved in Settings, then 8787."""
    if from_command_line is not None:
        return from_command_line
    from_environment = os.environ.get(PORT_ENV)
    if from_environment:
        return int(from_environment)
    return store.load_settings()["port"]


def _open_when_ready(server: uvicorn.Server, url: str) -> None:
    deadline = time.monotonic() + 30
    while not server.started and time.monotonic() < deadline:
        time.sleep(0.1)
    if server.started:
        webbrowser.open(url)


def _packaged() -> bool:
    """True in the packaged app, built with PyInstaller."""
    return bool(getattr(sys, "frozen", False))


def _clean_library_path() -> None:
    """Let the programs FrostByte starts find the computer's own libraries, not the app's.

    The packaged Linux app points LD_LIBRARY_PATH at the libraries packed with
    it. FrostByte itself already has them loaded, but a browser, xdg-open or
    ffmpeg started from here would load them too, and can break. PyInstaller
    keeps the value from before in LD_LIBRARY_PATH_ORIG.
    """
    if not (_packaged() and sys.platform.startswith("linux")):
        return
    before = os.environ.pop("LD_LIBRARY_PATH_ORIG", None)
    if before:
        os.environ["LD_LIBRARY_PATH"] = before
    else:
        os.environ.pop("LD_LIBRARY_PATH", None)


def _log_to_file() -> None:
    """The packaged app has no window to print to, so messages go to a log file in the data folder."""
    folder = paths.data_dir()
    folder.mkdir(parents=True, exist_ok=True)
    log = folder / "frostbyte.log"
    try:
        if log.exists() and log.stat().st_size > 1_000_000:
            os.replace(log, log.with_suffix(".old.log"))
    except OSError:
        pass
    stream = open(log, "a", encoding="utf-8", buffering=1)  # noqa: SIM115 - open for the whole run
    sys.stdout = sys.stderr = stream


def _tell(message: str) -> None:
    """Report a problem: in a message box in the packaged app, otherwise in the terminal."""
    print(message, file=sys.stderr, flush=True)
    if not _packaged():
        return
    if sys.platform == "win32":
        import ctypes

        ctypes.windll.user32.MessageBoxW(None, message, "FrostByte", 0x10)  # MB_ICONERROR
        return
    import shutil
    import subprocess

    if sys.platform == "darwin":
        # AppleScript strings are quoted with ", so the message's own are escaped.
        quoted = message.replace("\\", "\\\\").replace('"', '\\"')
        command = ["osascript", "-e", f'display alert "FrostByte" message "{quoted}" as critical']
    elif shutil.which("zenity"):
        command = ["zenity", "--error", "--title=FrostByte", f"--text={message}"]
    else:
        return  # the message is in frostbyte.log
    try:
        subprocess.run(command, check=False, timeout=600)
    except (OSError, subprocess.SubprocessError):
        pass


def _frostbyte_answers(port: int) -> bool:
    """True when the program on this port is FrostByte itself, already running."""
    import httpx

    try:
        answer = httpx.get(f"http://127.0.0.1:{port}/api/health", headers={"Host": "localhost"}, timeout=3)
        return answer.json().get("app", {}).get("name") == paths.APP_NAME
    except (httpx.HTTPError, ValueError, AttributeError):
        return False


def _phone_address(port: int):
    """For the tray menu: the address phones can open, or None while they are not allowed."""

    def address() -> str | None:
        if not store.load_settings()["allow_network"]:
            return None
        found = network.addresses()
        return f"http://{found[0].ip}:{port}" if found else None

    return address


def _run_with_tray(server: uvicorn.Server, url: str, port: int, notifier=None) -> int:
    """Run the server in the background and the icon next to the clock in front, until Quit."""
    from . import autostart, tray

    thread = threading.Thread(target=server.run, name="frostbyte-server")
    thread.start()
    deadline = time.monotonic() + 30
    while not server.started and thread.is_alive() and time.monotonic() < deadline:
        time.sleep(0.1)
    if not server.started:
        server.should_exit = True
        _tell(
            f"FrostByte could not start on port {port}. Another program may be using it.\n\n"
            f"The details are in {paths.data_dir() / 'frostbyte.log'}."
        )
        return 1
    first_time = not store.settings_path().exists()
    if first_time:
        store.save_settings({})  # so the welcome note shows only once
    try:
        _show_icon(tray, autostart, url, port, first_time, notifier, keep_running=thread.is_alive)
    except Exception as failed:  # noqa: BLE001 - no icon is no reason to stop
        # Some Linux desktops have no place for icons (GNOME without an extension, a
        # server with no screen). FrostByte then runs without one, as from a terminal.
        print(f"FrostByte could not show its icon ({failed}), so it runs without one.", flush=True)
        try:
            while thread.is_alive():
                thread.join(timeout=1)
        except KeyboardInterrupt:
            pass
    server.should_exit = True
    thread.join(timeout=10)
    return 0


def _show_icon(tray, autostart, url: str, port: int, first_time: bool, notifier, keep_running) -> None:
    """The icon next to the clock, until Quit. Raises when this computer has no place for it."""
    tray.run(
        url,
        paths.web_dir() / "icon-192.png",
        _phone_address(port),
        first_time,
        notifier.attach if notifier is not None else None,
        starts_with_computer=lambda: autostart.state().on,
        start_with_computer=autostart.turn if autostart.program() is not None else None,
        start_words=START_WORDS[autostart.system()],
        keep_running=keep_running,
    )


def main(argv: list[str] | None = None) -> int:
    arguments = sys.argv[1:] if argv is None else argv
    if arguments[:1] == [cover.COMMAND_LINE]:
        return cover.command_line(arguments[1:])  # yt-dlp asking for a cover to be trimmed
    parser = argparse.ArgumentParser(prog="frostbyte", description="A friendly web UI for yt-dlp.")
    parser.add_argument(
        "--port",
        type=int,
        default=None,
        help=f"the port to listen on (default: the one saved in Settings, or {DEFAULT_PORT})",
    )
    parser.add_argument(
        "--no-browser", action="store_true", help="do not open the browser automatically"
    )
    parser.add_argument(
        "--tray",
        action="store_true",
        help="run with an icon next to the clock instead of in this window (the packaged app does this)",
    )
    parser.add_argument("--version", action="version", version=f"FrostByte {__version__}")
    args = parser.parse_args(argv)
    # A server has nobody at it: no icon, no browser, and it listens on the network from the start.
    server_mode = paths.server_mode()
    with_tray = (args.tray or _packaged()) and not server_mode
    if _packaged():
        _log_to_file()
    _clean_library_path()

    port = _choose_port(args.port)
    url = f"http://localhost:{port}"
    phones_allowed = store.load_settings()["allow_network"]  # always on a server
    host = EVERYWHERE if phones_allowed else HOST
    if not _port_is_free(port):
        if with_tray and _frostbyte_answers(port):
            # Started a second time: show the one that is already running.
            webbrowser.open(url)
            return 0
        if with_tray:
            _tell(
                f"Port {port} is already in use by another program, so FrostByte cannot start.\n\n"
                f"Close the other program and start FrostByte again."
            )
            return 1
        print(
            f"Port {port} is already in use on this computer.\n"
            f"FrostByte may already be running: try opening {url} in your browser.\n"
            f"To use a different port, add --port {port + 1},\n"
            f"or change the port in FrostByte's Settings once it is running.",
            file=sys.stderr,
        )
        return 1

    listeners = network.Listeners(everywhere=phones_allowed)
    app = create_app(port=port, port_is_free=port_is_free, listeners=listeners)
    listeners.set_starter(_listener_starter(app, port))
    # Sites change often and yt-dlp keeps up, so look for newer helper tools now and once a
    # day, and fetch them while nothing is downloading (unless turned off in Settings).
    app.state.fetcher.keep_up_to_date(
        lambda: store.load_settings()["auto_update_tools"],
        lambda: not app.state.queue.running(),
    )
    # And whether a newer FrostByte is out: now, then every 6 hours, unless turned off in Settings.
    app.state.update_check.start(lambda: store.load_settings()["check_updates"])
    # Check watched channels and playlists when they are due, while FrostByte runs.
    app.state.watcher.start()
    # Stop a running download's yt-dlp along with FrostByte, instead of leaving it behind.
    atexit.register(app.state.queue.shutdown)
    server = uvicorn.Server(_config(app, host, port))
    # Quit FrostByte in Settings (the only way to quit on Linux, whose icon has no menu).
    app.state.quit = lambda: setattr(server, "should_exit", True)
    if not args.no_browser and not server_mode:
        threading.Thread(target=_open_when_ready, args=(server, url), daemon=True).start()

    if server_mode:
        print(f"FrostByte {__version__} is running as a server on port {port}.", flush=True)
        print("Open it from any device on your network at this machine's address and port.", flush=True)
        server.run()
        return 0
    print(f"FrostByte {__version__} is running at {url}")
    if phones_allowed:
        for address in network.addresses():
            print(f"Phones on your network can open http://{address.ip}:{port}")
    if with_tray:
        return _run_with_tray(server, url, port, app.state.notifier)
    print("Leave this window open while you use it. Press Ctrl+C here to stop it.", flush=True)
    server.run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
