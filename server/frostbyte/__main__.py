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

from . import __version__, network, store
from .app import create_app

# FrostByte listens only on this computer, unless "Allow phones on my network"
# is on in Settings. Then it listens on every address the computer has.
HOST = "127.0.0.1"
EVERYWHERE = "0.0.0.0"
DEFAULT_PORT = store.DEFAULT_PORT
PORT_ENV = "FROSTBYTE_PORT"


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


def main(argv: list[str] | None = None) -> int:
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
    parser.add_argument("--version", action="version", version=f"FrostByte {__version__}")
    args = parser.parse_args(argv)

    port = _choose_port(args.port)
    url = f"http://localhost:{port}"
    phones_allowed = store.load_settings()["allow_network"]
    host = EVERYWHERE if phones_allowed else HOST
    if not _port_is_free(port):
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
    # Stop a running download's yt-dlp along with FrostByte, instead of leaving it behind.
    atexit.register(app.state.queue.shutdown)
    server = uvicorn.Server(_config(app, host, port))
    if not args.no_browser:
        threading.Thread(target=_open_when_ready, args=(server, url), daemon=True).start()

    print(f"FrostByte {__version__} is running at {url}")
    if phones_allowed:
        for address in network.addresses():
            print(f"Phones on your network can open http://{address.ip}:{port}")
    print("Leave this window open while you use it. Press Ctrl+C here to stop it.", flush=True)
    server.run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
