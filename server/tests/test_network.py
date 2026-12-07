"""Tests for letting phones in: the access check, the PIN, the network switch and the QR code."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from frostbyte import network, store
from frostbyte.app import create_app

PHONE = ("192.168.1.50", 50123)
HOME_IP = "192.168.1.20"


class FakeListeners(network.Listeners):
    def __init__(self) -> None:
        super().__init__()
        self.calls: list[bool] = []

    def apply(self, allowed: bool) -> None:
        self.calls.append(allowed)

    @property
    def listening(self) -> bool:
        return bool(self.calls and self.calls[-1])


@pytest.fixture(autouse=True)
def home_address(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(network, "_primary_ip", lambda: HOME_IP)
    monkeypatch.setattr(network, "_all_ips", lambda: [HOME_IP, "100.73.1.2", "172.26.144.1"])


@pytest.fixture
def app(tmp_path: Path):
    return create_app(web_dir=tmp_path / "no-web", port=8787, listeners=FakeListeners())


def computer(app) -> TestClient:
    return TestClient(app, base_url="http://localhost")


def phone(app, host: str = f"{HOME_IP}:8787") -> TestClient:
    return TestClient(app, client=PHONE, base_url=f"http://{host}")


def allow(app, pin: str | None = None) -> None:
    body: dict = {"allowed": True}
    if pin:
        body["pin"] = pin
    assert computer(app).put("/api/network", json=body).status_code == 200


# --- Addresses and the QR code ------------------------------------------------


def test_addresses_list_the_home_network_then_tailscale_and_leave_out_virtual_adapters():
    found = network.addresses()
    assert [(a.ip, a.kind) for a in found] == [(HOME_IP, "home"), ("100.73.1.2", "tailscale")]


def test_without_a_known_route_the_first_private_address_is_used():
    found = network.addresses(primary=lambda: None, every=lambda: ["127.0.0.1", "169.254.3.4", "10.0.0.7"])
    assert [a.ip for a in found] == ["10.0.0.7"]


def test_the_qr_code_is_an_svg_for_one_of_the_computers_addresses(app):
    response = computer(app).get("/api/network/qr", params={"ip": HOME_IP})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("image/svg+xml")
    assert response.text.startswith("<svg")
    assert computer(app).get("/api/network/qr", params={"ip": "8.8.8.8"}).status_code == 404


# --- Who may come in ------------------------------------------------------------


def test_phones_are_turned_away_while_the_switch_is_off(app):
    page = phone(app).get("/")
    assert page.status_code == 403
    assert "Allow phones on my network" in page.text
    assert phone(app).get("/api/health").status_code == 403


def test_with_the_switch_on_phones_get_in_by_address(app):
    allow(app)
    assert phone(app).get("/api/health").status_code == 200
    assert phone(app).get("/api/access").json() == {"local": False, "pin_needed": False}
    # The page says "this computer" on the computer, and names the computer on a phone.
    assert computer(app).get("/api/health").json()["here"] is True
    assert phone(app).get("/api/health").json()["here"] is False


def test_made_up_addresses_are_still_refused_with_the_switch_on(app):
    allow(app)
    assert phone(app, "evil.example").get("/api/health").status_code == 400
    assert computer(app).get("/api/health").status_code == 200


def test_the_computers_own_name_is_accepted_with_the_switch_on(app, monkeypatch):
    from frostbyte import paths

    monkeypatch.setattr(paths, "computer_name", lambda: "DESKTOP-ABC")
    allow(app)
    assert phone(app, "desktop-abc.local:8787").get("/api/health").status_code == 200
    assert phone(app, "desktop-abc:8787").get("/api/health").status_code == 200


def test_ip_addresses_are_only_accepted_as_hosts_with_the_switch_on(app):
    assert TestClient(app, base_url=f"http://{HOME_IP}:8787").get("/api/health").status_code == 400
    assert TestClient(app, base_url="http://127.0.0.1:8787").get("/api/health").status_code == 200
    assert TestClient(app, base_url="http://[::1]:8787").get("/api/health").status_code == 200


def test_turning_the_switch_off_turns_phones_away_at_once(app):
    allow(app)
    computer(app).put("/api/network", json={"allowed": False})
    assert phone(app).get("/api/health").status_code == 403
    assert app.state.listeners.calls == [True, False]


# --- The switch and the PIN ---------------------------------------------------------


def test_the_network_report_lists_addresses_with_links(app):
    body = computer(app).get("/api/network").json()
    assert body["allowed"] is False and body["listening"] is False and body["pin_set"] is False
    assert body["local"] is True
    assert body["addresses"][0] == {"ip": HOME_IP, "kind": "home", "url": f"http://{HOME_IP}:8787"}
    allow(app)
    assert computer(app).get("/api/network").json()["listening"] is True


def test_only_the_computer_can_change_the_switch_or_the_pin(app):
    allow(app)
    response = phone(app).put("/api/network", json={"allowed": False})
    assert response.status_code == 403
    assert response.json()["detail"] == "Change this on the computer running FrostByte."
    assert phone(app).put("/api/network", json={"pin": "1234"}).status_code == 403
    assert store.load_settings()["allow_network"] is True


def test_only_the_computer_can_choose_the_browser_to_sign_in_through(app):
    # It signs in as the person using the computer, with their own accounts.
    allow(app)
    response = phone(app).put("/api/settings", json={"signin_browser": "firefox"})
    assert response.status_code == 403
    assert store.load_settings()["signin_browser"] is None
    # A phone can still change the theme, and sees which browser is chosen.
    assert phone(app).put("/api/settings", json={"theme": "mono"}).status_code == 200
    assert computer(app).put("/api/settings", json={"signin_browser": "firefox"}).status_code == 200
    assert phone(app).get("/api/settings").json()["signin_browser"] == "firefox"


def test_only_the_computer_is_asked_about_a_newer_frostbyte(app):
    allow(app)
    assert phone(app).put("/api/settings", json={"check_updates": False}).status_code == 403
    assert phone(app).put("/api/settings", json={"dismiss_update": "9.9.9"}).status_code == 403
    assert phone(app).put("/api/settings", json={"auto_update_tools": False}).status_code == 403
    assert phone(app).put("/api/settings", json={"notifications": False}).status_code == 403
    assert phone(app).put("/api/settings", json={"webhook": "https://discord.com/api/webhooks/1/abc"}).status_code == 403
    assert phone(app).post("/api/notifications/test", json={"webhook": "https://discord.com/api/webhooks/1/abc"}).status_code == 403
    assert store.load_settings()["webhook"] is None
    assert store.load_settings()["notifications"] is True
    assert store.load_settings()["auto_update_tools"] is True
    assert store.load_settings()["check_updates"] is True
    assert phone(app).get("/api/network").json()["local"] is False


@pytest.mark.parametrize("pin", ["123", "123456789", "12a4", ""])
def test_pins_must_be_4_to_8_digits(app, pin: str):
    response = computer(app).put("/api/network", json={"pin": pin})
    assert response.status_code == 422
    assert response.json()["detail"] == "Use 4 to 8 digits for the PIN."


def test_the_pin_itself_is_never_saved(app):
    allow(app, "4821")
    saved = store.settings_path().read_text(encoding="utf-8")
    assert "4821" not in saved
    assert computer(app).get("/api/network").json()["pin_set"] is True


def test_with_a_pin_a_phone_must_give_it_before_using_frostbyte(app):
    allow(app, "4821")
    device = phone(app)
    assert device.get("/api/access").json() == {"local": False, "pin_needed": True}
    assert device.get("/api/health").status_code == 401
    # The page itself holds nothing private, so it loads and shows the PIN screen.
    assert device.get("/").status_code != 401

    wrong = device.post("/api/unlock", json={"pin": "0000"})
    assert wrong.status_code == 401
    assert wrong.json()["detail"] == "That PIN is not right. Check it on the computer and try again."

    right = device.post("/api/unlock", json={"pin": "4821"})
    assert right.status_code == 200
    cookie = right.headers["set-cookie"]
    assert "HttpOnly" in cookie and "SameSite=strict" in cookie
    assert device.get("/api/access").json()["pin_needed"] is False
    assert device.get("/api/health").status_code == 200


def test_the_computer_never_needs_the_pin(app):
    allow(app, "4821")
    assert computer(app).get("/api/access").json() == {"local": True, "pin_needed": False}
    assert computer(app).get("/api/health").status_code == 200


def test_a_new_pin_locks_out_phones_that_had_the_old_one(app):
    allow(app, "4821")
    device = phone(app)
    device.post("/api/unlock", json={"pin": "4821"})
    computer(app).put("/api/network", json={"pin": "9999"})
    assert device.get("/api/health").status_code == 401


def test_removing_the_pin_lets_phones_straight_in(app):
    allow(app, "4821")
    computer(app).put("/api/network", json={"pin": None})
    assert computer(app).get("/api/network").json()["pin_set"] is False
    assert phone(app).get("/api/health").status_code == 200


def test_leaving_the_pin_out_keeps_it(app):
    allow(app, "4821")
    computer(app).put("/api/network", json={"allowed": True})
    assert computer(app).get("/api/network").json()["pin_set"] is True


def test_too_many_wrong_pins_make_a_phone_wait(tmp_path: Path):
    now = [1000.0]
    app = create_app(web_dir=tmp_path / "no-web", listeners=FakeListeners(), tries=network.Tries(clock=lambda: now[0]))
    allow(app, "4821")
    device = phone(app)
    for _ in range(network.MAX_TRIES):
        assert device.post("/api/unlock", json={"pin": "0000"}).status_code == 401
    blocked = device.post("/api/unlock", json={"pin": "4821"})
    assert blocked.status_code == 429
    assert blocked.json()["detail"].startswith("Too many wrong PINs. Wait ")
    now[0] += network.WAIT_SECONDS + 1
    assert device.post("/api/unlock", json={"pin": "4821"}).status_code == 200


# --- Listeners ------------------------------------------------------------------------


def test_listeners_start_one_per_address_and_stop_them_all():
    started, stopped = [], []

    def start(ip: str):
        started.append(ip)
        return lambda: stopped.append(ip)

    listeners = network.Listeners(start)
    listeners.apply(True)
    listeners.apply(True)  # already listening: nothing new starts
    assert started == [HOME_IP, "100.73.1.2"]
    assert listeners.listening
    listeners.apply(False)
    assert stopped == [HOME_IP, "100.73.1.2"]
    assert not listeners.listening


def test_an_address_that_cannot_be_used_is_skipped():
    def start(ip: str):
        if ip == HOME_IP:
            raise OSError("in use")
        return lambda: None

    listeners = network.Listeners(start)
    listeners.apply(True)
    assert listeners.listening


def test_started_with_phones_allowed_nothing_more_is_started():
    listeners = network.Listeners(lambda ip: pytest.fail("should not start"), everywhere=True)
    listeners.apply(True)
    assert listeners.listening
