"""Letting phones on the home network in: addresses, the QR code, the PIN and the listeners.

By default FrostByte listens only on the computer itself. "Allow phones on my
network" in Settings lets other devices in:

- At start, FrostByte then listens on every address of the computer.
- Switched on while running, it adds a listener on each home-network address
  straight away, so nobody has to restart it.
- Switched off while running, the access check (see app.py) turns other
  devices away at once, and the extra listeners stop.

An optional PIN keeps out other people on the same Wi-Fi. A device that gives
the right PIN gets a cookie, so it is asked only once. The computer itself
never needs the PIN.
"""

from __future__ import annotations

import hashlib
import hmac
import io
import ipaddress
import logging
import re
import secrets
import socket
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass

import segno

from . import store

log = logging.getLogger(__name__)

PIN_COOKIE = "frostbyte_pin"
PIN_PATTERN = re.compile(r"^[0-9]{4,8}$")
# Wrong PINs allowed from one device before it has to wait.
MAX_TRIES = 5
WAIT_SECONDS = 60

_TAILSCALE = ipaddress.ip_network("100.64.0.0/10")


# ---------------------------------------------------------------------------
# Addresses
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Address:
    ip: str
    kind: str  # "home" (the Wi-Fi or cable network) or "tailscale"


def _primary_ip() -> str | None:
    """The address this computer uses to reach other machines. Nothing is sent."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        try:
            probe.connect(("192.0.2.1", 9))  # a documentation address: no packet leaves
            return probe.getsockname()[0]
        except OSError:
            return None


def _all_ips() -> list[str]:
    try:
        found = socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
    except OSError:
        return []
    return sorted({entry[4][0] for entry in found})


def _kind(ip: str) -> str | None:
    try:
        address = ipaddress.ip_address(ip)
    except ValueError:
        return None
    if address in _TAILSCALE:
        return "tailscale"
    if address.is_private and not address.is_loopback and not address.is_link_local:
        return "home"
    return None


def addresses(primary: Callable[[], str | None] | None = None, every: Callable[[], list[str]] | None = None) -> list[Address]:
    """Where a phone can reach this computer: the home-network address first, then Tailscale.

    Other private addresses (virtual adapters for WSL or Hyper-V, say) are left
    out when the home-network address is known, because a phone cannot reach them.
    """
    main = (primary or _primary_ip)()
    every = every or _all_ips
    out: list[Address] = []
    if main and _kind(main) == "home":
        out.append(Address(main, "home"))
    for ip in every():
        kind = _kind(ip)
        if kind is None or any(a.ip == ip for a in out):
            continue
        if kind == "tailscale" or not out:
            out.append(Address(ip, kind))
    if main and _kind(main) == "tailscale" and all(a.ip != main for a in out):
        out.append(Address(main, "tailscale"))
    return out


def qr_svg(text: str) -> str:
    """A QR code as SVG. Always black on white, which every phone camera reads."""
    buffer = io.BytesIO()
    segno.make(text, error="m").save(buffer, kind="svg", scale=6, border=4, dark="#000", light="#fff", xmldecl=False)
    return buffer.getvalue().decode("utf-8")


# ---------------------------------------------------------------------------
# The PIN
# ---------------------------------------------------------------------------


def _hash(pin: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(salt), 200_000).hex()


def pin_settings(pin: str | None) -> dict:
    """The settings that store a new PIN, or none. The PIN itself is never stored."""
    if pin is None:
        return {"pin_hash": None, "pin_salt": None}
    salt = secrets.token_hex(16)
    return {"pin_hash": _hash(pin, salt), "pin_salt": salt}


def pin_is_set(settings: dict) -> bool:
    return bool(settings.get("pin_hash") and settings.get("pin_salt"))


def pin_matches(settings: dict, pin: str) -> bool:
    if not pin_is_set(settings) or not PIN_PATTERN.match(pin):
        return False
    return hmac.compare_digest(_hash(pin, settings["pin_salt"]), settings["pin_hash"])


def pass_token(settings: dict) -> str:
    """What the cookie holds once the PIN was right. A new PIN makes old cookies useless."""
    return hmac.new(store.secret().encode(), f"pin:{settings.get('pin_hash')}".encode(), hashlib.sha256).hexdigest()


def has_pass(settings: dict, cookie: str | None) -> bool:
    return bool(cookie) and hmac.compare_digest(cookie, pass_token(settings))


class Tries:
    """Counts wrong PINs per device, so a PIN cannot be guessed by trying them all."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._wrong: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def wait_left(self, who: str) -> int:
        """Seconds this device must wait before trying again, or 0."""
        with self._lock:
            recent = self._recent(who)
            if len(recent) < MAX_TRIES:
                return 0
            return max(1, int(recent[0] + WAIT_SECONDS - self._clock()) + 1)

    def wrong(self, who: str) -> None:
        with self._lock:
            self._recent(who).append(self._clock())

    def right(self, who: str) -> None:
        with self._lock:
            self._wrong.pop(who, None)

    def _recent(self, who: str) -> list[float]:
        now = self._clock()
        kept = [t for t in self._wrong.get(who, []) if now - t < WAIT_SECONDS][-MAX_TRIES:]
        self._wrong[who] = kept
        return kept


# ---------------------------------------------------------------------------
# Listening
# ---------------------------------------------------------------------------


class Listeners:
    """The extra listeners that let phones in without a restart.

    ``everywhere`` is True when FrostByte was started with phones allowed: it
    then already listens on every address, and nothing needs starting.
    """

    def __init__(self, start: Callable[[str], Callable[[], None]] | None = None, everywhere: bool = False) -> None:
        # start(ip) begins listening on one address and returns how to stop it.
        self._start = start
        self.everywhere = everywhere
        self._running: dict[str, Callable[[], None]] = {}
        self._lock = threading.Lock()

    def apply(self, allowed: bool) -> None:
        if self.everywhere or self._start is None:
            return
        with self._lock:
            if allowed:
                for address in addresses():
                    if address.ip in self._running:
                        continue
                    try:
                        self._running[address.ip] = self._start(address.ip)
                    except OSError as error:
                        log.warning("Could not listen on %s: %s", address.ip, error)
            else:
                for stop in self._running.values():
                    stop()
                self._running.clear()

    def set_starter(self, start: Callable[[str], Callable[[], None]]) -> None:
        self._start = start

    @property
    def listening(self) -> bool:
        """True when a phone can reach FrostByte right now."""
        return self.everywhere or bool(self._running)
