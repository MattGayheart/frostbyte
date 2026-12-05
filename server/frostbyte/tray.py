"""The FrostByte icon next to the clock, for the packaged Windows app.

The packaged app has no window of its own: the screens are in the browser.
This icon shows that FrostByte is running, opens it, shows the address for
phones when they are allowed, and quits it.

pystray and Pillow are only installed for the packaged app (the "package"
dependency group), so they are imported here and nowhere else.
"""

from __future__ import annotations

import webbrowser
from collections.abc import Callable
from pathlib import Path


def run(
    url: str,
    image_path: Path,
    phone_address: Callable[[], str | None],
    first_time: bool,
) -> None:
    """Show the icon until "Quit FrostByte" is chosen. Blocks until then."""
    import pystray
    from PIL import Image

    try:
        image = Image.open(image_path)
    except OSError:
        image = Image.new("RGB", (64, 64), (0xFF, 0x8A, 0x3D))

    def open_page(icon, item) -> None:
        webbrowser.open(url)

    def quit_app(icon, item) -> None:
        icon.stop()

    def phones_text(item) -> str:
        return f"Phones: {phone_address() or 'not allowed'}"

    menu = pystray.Menu(
        pystray.MenuItem("Open FrostByte", open_page, default=True),
        pystray.MenuItem(phones_text, None, enabled=False),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem("Quit FrostByte", quit_app),
    )
    icon = pystray.Icon("FrostByte", image, f"FrostByte is running at {url}", menu)

    def setup(icon) -> None:
        icon.visible = True
        if first_time:
            icon.notify(
                "FrostByte is running. Its icon is here, next to the clock: click it to open FrostByte, "
                "or right-click it to quit.",
                "FrostByte",
            )

    icon.run(setup=setup)
