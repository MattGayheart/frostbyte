"""The FrostByte icon next to the clock (in the menu bar on a Mac), for the packaged app.

The packaged app has no window of its own: the screens are in the browser.
This icon shows that FrostByte is running, opens it, shows the address for
phones when they are allowed, turns starting with the computer on and off
(see autostart.py), and quits it. Notifications (see notify.py)
show through it. The icon Linux gets has no menu and cannot show
notifications: there, clicking it opens FrostByte, Settings has Quit, and
notifications go through notify-send when the desktop has it.

pystray and Pillow are only installed for the packaged app (the "package"
dependency group), so they are imported here and nowhere else.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
import threading
import webbrowser
from collections.abc import Callable
from pathlib import Path

Post = Callable[[str, str], None]


def first_words(platform: str, has_menu: bool) -> str:
    """The note shown the first time, saying where the icon is."""
    if platform == "darwin":
        return "FrostByte is running. Its icon is here, in the menu bar: click it to open FrostByte or to quit."
    if not has_menu:
        return "FrostByte is running. Its icon is in the tray: click it to open FrostByte. To quit, use Quit FrostByte in Settings."
    return "FrostByte is running. Its icon is here, next to the clock: click it to open FrostByte, or right-click it to quit."


def poster(icon, which: Callable[[str], str | None] = shutil.which) -> Post | None:
    """A way to show a notification, (message, title), or None when there is none."""
    if icon.HAS_NOTIFICATION:
        return lambda message, title: icon.notify(message, title)
    sender = which("notify-send")
    if sender is None:
        return None
    return lambda message, title: subprocess.run(
        [sender, "--app-name=FrostByte", title, message], check=False, timeout=10, capture_output=True
    )


def run(
    url: str,
    image_path: Path,
    phone_address: Callable[[], str | None],
    first_time: bool,
    on_ready: Callable[[Callable[[str, str], None]], None] | None = None,
    starts_with_computer: Callable[[], bool] | None = None,
    start_with_computer: Callable[[bool], None] | None = None,
    start_words: str = "Start with the computer",
    keep_running: Callable[[], bool] = lambda: True,
) -> None:
    """Show the icon until "Quit FrostByte" is chosen, or `keep_running` says no.

    Blocks until then. Once the icon shows, `on_ready` gets a way to post
    notifications through it: (message, title), unless it has none.
    """
    import pystray
    from PIL import Image

    try:
        image = Image.open(image_path)
    except OSError:
        image = Image.new("RGB", (64, 64), (0xFF, 0x8A, 0x3D))

    def open_page(icon, item) -> None:
        webbrowser.open(url)

    done = threading.Event()

    def quit_app(icon, item) -> None:
        done.set()
        icon.stop()

    def phones_text(item) -> str:
        return f"Phones: {phone_address() or 'not allowed'}"

    def starts(item) -> bool:
        try:
            return starts_with_computer is not None and starts_with_computer()
        except OSError:
            return False

    def flip_start(icon, item) -> None:
        if start_with_computer is None:
            return
        try:
            start_with_computer(not starts(item))
        except OSError:
            icon.notify("FrostByte could not change what starts with the computer.", "FrostByte")

    items = [
        pystray.MenuItem("Open FrostByte", open_page, default=True),
        pystray.MenuItem(phones_text, None, enabled=False),
        pystray.Menu.SEPARATOR,
    ]
    if start_with_computer is not None:
        items.append(pystray.MenuItem(start_words, flip_start, checked=starts))
    items.append(pystray.MenuItem("Quit FrostByte", quit_app))
    menu = pystray.Menu(*items)
    icon = pystray.Icon("FrostByte", image, f"FrostByte is running at {url}", menu)

    def setup(icon) -> None:
        icon.visible = True
        post = poster(icon)
        if on_ready is not None and post is not None:
            on_ready(post)
        if first_time and post is not None:
            post(first_words(sys.platform, icon.HAS_MENU), "FrostByte")
        # Quit FrostByte in Settings stops the server: take the icon away with it.
        while not done.wait(0.5):
            if not keep_running():
                done.set()
                icon.stop()

    try:
        icon.run(setup=setup)
    finally:
        done.set()
