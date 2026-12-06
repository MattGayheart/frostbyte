"""Tests for the icon next to the clock: what it says and how it shows notifications."""

from __future__ import annotations

from types import SimpleNamespace

from frostbyte import tray


def test_the_first_note_says_where_the_icon_is_on_each_system():
    assert "next to the clock" in tray.first_words("win32", has_menu=True)
    assert "in the menu bar" in tray.first_words("darwin", has_menu=True)
    # Linux's icon has no menu, so quitting is in Settings.
    assert "Quit FrostByte in Settings" in tray.first_words("linux", has_menu=False)


def test_notifications_show_through_the_icon_when_it_can():
    shown: list[tuple] = []
    icon = SimpleNamespace(HAS_NOTIFICATION=True, notify=lambda message, title: shown.append((message, title)))
    post = tray.poster(icon, which=lambda name: None)
    assert post is not None
    post("2 downloads finished", "FrostByte")
    assert shown == [("2 downloads finished", "FrostByte")]


def test_without_them_notify_send_shows_them(monkeypatch):
    ran: list[list[str]] = []
    monkeypatch.setattr(tray.subprocess, "run", lambda command, **kwargs: ran.append(command))
    icon = SimpleNamespace(HAS_NOTIFICATION=False)
    post = tray.poster(icon, which=lambda name: "/usr/bin/notify-send" if name == "notify-send" else None)
    assert post is not None
    post("2 downloads finished", "Downloads finished")
    assert ran == [["/usr/bin/notify-send", "--app-name=FrostByte", "Downloads finished", "2 downloads finished"]]


def test_with_neither_there_are_none():
    assert tray.poster(SimpleNamespace(HAS_NOTIFICATION=False), which=lambda name: None) is None
