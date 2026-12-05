"""Starts FrostByte: ``frostbyte`` on the command line, or ``python -m frostbyte``."""

from __future__ import annotations

import argparse
import os
import socket
import sys
import threading
import time
import webbrowser

import uvicorn

from . import __version__
from .app import create_app

# FrostByte listens only on this computer. Letting phones on the home network
# in is a switch that arrives in a later stage.
HOST = "127.0.0.1"
DEFAULT_PORT = 8787
PORT_ENV = "FROSTBYTE_PORT"


def _port_is_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        try:
            probe.bind((HOST, port))
        except OSError:
            return False
    return True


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
        default=int(os.environ.get(PORT_ENV) or DEFAULT_PORT),
        help=f"the port to listen on (default {DEFAULT_PORT})",
    )
    parser.add_argument(
        "--no-browser", action="store_true", help="do not open the browser automatically"
    )
    parser.add_argument("--version", action="version", version=f"FrostByte {__version__}")
    args = parser.parse_args(argv)

    url = f"http://localhost:{args.port}"
    if not _port_is_free(args.port):
        print(
            f"Port {args.port} is already in use on this computer.\n"
            f"FrostByte may already be running: try opening {url} in your browser.\n"
            f"To use a different port, add --port {args.port + 1}",
            file=sys.stderr,
        )
        return 1

    server = uvicorn.Server(
        uvicorn.Config(create_app(), host=HOST, port=args.port, log_level="warning")
    )
    if not args.no_browser:
        threading.Thread(target=_open_when_ready, args=(server, url), daemon=True).start()

    print(f"FrostByte {__version__} is running at {url}")
    print("Leave this window open while you use it. Press Ctrl+C here to stop it.", flush=True)
    server.run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
