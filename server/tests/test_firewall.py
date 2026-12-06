"""Tests for the Windows Firewall help: the check, the fixes, and that only the computer itself may use them."""

from __future__ import annotations

import base64
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from frostbyte import firewall, network
from frostbyte.app import create_app

from test_network import HOME_IP, FakeListeners, allow, computer, phone

HOME = firewall.Network(index=14, name="1634", adapter="Ethernet", public=True)


class FakeFirewall(firewall.Firewall):
    """Windows Firewall as a few flags. Each fix records what it was asked."""

    def __init__(self, outcome: firewall.Outcome = "done") -> None:
        self.supported = True
        self.allowed = False
        self.blocked = True
        self.network: firewall.Network | None = HOME
        self.outcome = outcome
        self.asked: list[str] = []
        self.checked_ip: list[str | None] = []

    def status(self, home_ip: str | None) -> firewall.Status:
        self.checked_ip.append(home_ip)
        return firewall.Status(supported=True, allowed=self.allowed, blocked=self.blocked, network=self.network)

    def allow(self) -> firewall.Outcome:
        self.asked.append("allow")
        if self.outcome == "done":
            self.allowed, self.blocked = True, False
        return self.outcome

    def make_private(self, index: int) -> firewall.Outcome:
        self.asked.append(f"private {index}")
        if self.outcome == "done" and self.network:
            self.network = firewall.Network(self.network.index, self.network.name, self.network.adapter, public=False)
        return self.outcome

    def open_page(self, page: firewall.Page, wireless: bool = False) -> bool:
        self.asked.append(f"open {page}{' wireless' if wireless else ''}")
        return True


@pytest.fixture(autouse=True)
def home_address(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(network, "_primary_ip", lambda: HOME_IP)
    monkeypatch.setattr(network, "_all_ips", lambda: [HOME_IP, "100.73.1.2"])


@pytest.fixture
def wall() -> FakeFirewall:
    return FakeFirewall()


@pytest.fixture
def app(tmp_path: Path, wall: FakeFirewall):
    return create_app(web_dir=tmp_path / "no-web", port=8787, listeners=FakeListeners(), windows_firewall=wall)


def test_the_check_reports_a_block_and_a_public_home_network(app, wall):
    answer = computer(app).get("/api/network/firewall").json()
    assert answer == {
        "supported": True,
        "allowed": False,
        "blocked": True,
        "unknown": False,
        "network": {"name": "1634", "adapter": "Ethernet", "public": True, "wireless": False},
    }
    assert wall.checked_ip == [HOME_IP]


def test_allow_removes_the_block_after_the_windows_yes(app, wall):
    answer = computer(app).post("/api/network/firewall/allow").json()
    assert answer["outcome"] == "done"
    assert answer["firewall"]["allowed"] is True and answer["firewall"]["blocked"] is False
    assert wall.asked == ["allow"]


def test_saying_no_to_windows_changes_nothing(tmp_path):
    wall = FakeFirewall(outcome="declined")
    app = create_app(web_dir=tmp_path / "no-web", listeners=FakeListeners(), windows_firewall=wall)
    answer = computer(app).post("/api/network/firewall/allow").json()
    assert answer["outcome"] == "declined"
    assert answer["firewall"]["blocked"] is True


def test_home_network_is_found_by_the_server_and_made_private(app, wall):
    answer = computer(app).post("/api/network/firewall/home").json()
    assert answer["outcome"] == "done"
    assert answer["firewall"]["network"]["public"] is False
    assert wall.asked == ["private 14"]
    # Already private: nothing is asked of Windows.
    computer(app).post("/api/network/firewall/home")
    assert wall.asked == ["private 14"]


def test_home_network_needs_a_network(app, wall):
    wall.network = None
    assert computer(app).post("/api/network/firewall/home").status_code == 409


def test_opens_the_windows_page_for_wifi_or_cable(app, wall):
    assert computer(app).post("/api/network/firewall/open", json={"page": "rules"}).json() == {"opened": True}
    computer(app).post("/api/network/firewall/open", json={"page": "network"})
    wall.network = firewall.Network(3, "HomeWiFi", "Wi-Fi", public=True)
    computer(app).post("/api/network/firewall/open", json={"page": "network"})
    assert wall.asked == ["open rules", "open network", "open network wireless"]
    assert computer(app).post("/api/network/firewall/open", json={"page": "regedit"}).status_code == 422


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", "/api/network/firewall"),
        ("post", "/api/network/firewall/allow"),
        ("post", "/api/network/firewall/home"),
        ("post", "/api/network/firewall/open"),
    ],
)
def test_a_phone_can_never_use_these(app, wall, method, path):
    allow(app)
    client: TestClient = phone(app)
    answer = getattr(client, method)(path, json={"page": "network"}) if method == "post" else client.get(path)
    assert answer.status_code == 403
    assert answer.json()["detail"] == "Change this on the computer running FrostByte."
    assert wall.asked == []


# --- The PowerShell FrostByte writes --------------------------------------------


def test_paths_are_quoted_so_nothing_inside_runs():
    script = firewall.allow_script("C:\\Bob's $(evil)\\FrostByte.exe")
    assert "-Program 'C:\\Bob''s $(evil)\\FrostByte.exe'" in script
    assert "-Profile Private " in script and "Public" not in script


def test_the_check_only_takes_a_plain_address():
    assert "-IPAddress '10.0.0.101'" in firewall.status_script("C:\\FrostByte.exe", "10.0.0.101")
    with pytest.raises(ValueError):
        firewall.status_script("C:\\FrostByte.exe", "1.2.3.4'; Remove-Item C:\\ #")


def test_making_private_takes_only_a_number():
    assert "Set-NetConnectionProfile -InterfaceIndex 14 -NetworkCategory Private" in firewall.private_script(14)


def test_scripts_go_to_powershell_encoded():
    script = firewall.private_script(14)
    assert base64.b64decode(firewall._encoded(script)).decode("utf-16-le") == script


def test_wifi_adapters_are_told_apart():
    assert firewall.is_wireless("Wi-Fi 2") and firewall.is_wireless("Wireless Network Connection")
    assert not firewall.is_wireless("Ethernet")
