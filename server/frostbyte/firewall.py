"""Windows Firewall: whether it lets phones reach FrostByte, and the fixes.

Turning on "Allow phones on my network" makes FrostByte listen on the home
network. Windows then shows its own firewall window, and pressing Cancel there
quietly saves a rule that blocks FrostByte for good, with no way back that an
average person would find. So FrostByte asks first, in plain words, and adds
its own allow rule after one Windows "Yes" (User Account Control). The window
never comes up.

It also spots the two things that keep a phone out afterwards: a rule that
blocks FrostByte, and a home network that Windows treats as public. Each has
a button that fixes it, again after one "Yes", and a Windows settings page to
do it by hand when the "Yes" is not given.

Only on Windows. The routes that use this only answer the computer itself.
"""

from __future__ import annotations

import base64
import ctypes
import ipaddress
import json
import os
import subprocess
import sys
from dataclasses import dataclass
from typing import Literal

Outcome = Literal["done", "declined", "failed"]
Page = Literal["firewall", "rules", "network"]

RULE_NAME = "FrostByte"
RULE_DESCRIPTION = "Lets phones and tablets on your home network open FrostByte. Added by FrostByte."

# Generous: a person may take a while to read the Windows "Yes" window.
_ELEVATED_WAIT_MS = 5 * 60 * 1000
_CHECK_TIMEOUT = 30
_ERROR_CANCELLED = 1223  # the person said No in the User Account Control window
_NO_WINDOW = 0x08000000  # CREATE_NO_WINDOW: no console flashes up


@dataclass(frozen=True)
class Network:
    """The network the home address is on, as Windows names it."""

    index: int  # the network adapter's interface index
    name: str  # "MyWiFi", or "Network 3" for a cable
    adapter: str  # "Ethernet", "Wi-Fi"
    public: bool


@dataclass(frozen=True)
class Status:
    supported: bool
    # An inbound rule lets FrostByte in on private networks.
    allowed: bool = False
    # An inbound rule blocks FrostByte (what Cancel in the Windows window leaves).
    blocked: bool = False
    network: Network | None = None
    # The check itself did not work; nothing is known.
    unknown: bool = False

    def report(self) -> dict:
        return {
            "supported": self.supported,
            "allowed": self.allowed,
            "blocked": self.blocked,
            "unknown": self.unknown,
            "network": None
            if self.network is None
            else {
                "name": self.network.name,
                "adapter": self.network.adapter,
                "public": self.network.public,
                "wireless": is_wireless(self.network.adapter),
            },
        }


def is_wireless(adapter: str) -> bool:
    lowered = adapter.lower()
    return any(word in lowered for word in ("wi-fi", "wifi", "wireless", "wlan"))


def program_path() -> str:
    """The program that is running, as Windows sees it (FrostByte.exe, or python.exe from the source)."""
    if sys.platform == "win32":
        try:
            kernel = ctypes.windll.kernel32
            size = ctypes.c_ulong(32768)
            buffer = ctypes.create_unicode_buffer(size.value)
            if kernel.QueryFullProcessImageNameW(kernel.GetCurrentProcess(), 0, buffer, ctypes.byref(size)):
                return buffer.value
        except (AttributeError, OSError):
            pass
    return sys.executable


def _quote(text: str) -> str:
    """A PowerShell single-quoted string: nothing inside is expanded."""
    return "'" + text.replace("'", "''") + "'"


def _rules(program: str) -> str:
    """PowerShell for FrostByte's inbound rules that are switched on."""
    return (
        f"@(Get-NetFirewallApplicationFilter -Program {_quote(program)} -ErrorAction SilentlyContinue"
        " | Get-NetFirewallRule -ErrorAction SilentlyContinue"
        " | Where-Object { $_.Direction -eq 'Inbound' -and $_.Enabled -eq 'True' })"
    )


def status_script(program: str, home_ip: str | None) -> str:
    """Read-only: FrostByte's rules and the home network's type, as JSON."""
    lines = [
        "$ErrorActionPreference = 'Stop'",
        "$ProgressPreference = 'SilentlyContinue'",
        f"$rules = {_rules(program)}",
        "$allowed = @($rules | Where-Object { $_.Action -eq 'Allow' -and ($_.Profile -eq 'Any' -or \"$($_.Profile)\" -match 'Private') }).Count -gt 0",
        "$blocked = @($rules | Where-Object { $_.Action -eq 'Block' }).Count -gt 0",
        "$net = $null",
    ]
    if home_ip is not None:
        ip = str(ipaddress.IPv4Address(home_ip))  # only ever a plain address
        lines += [
            f"$address = Get-NetIPAddress -IPAddress {_quote(ip)} -ErrorAction SilentlyContinue | Select-Object -First 1",
            "if ($address) {",
            "  $netProfile = Get-NetConnectionProfile -InterfaceIndex $address.InterfaceIndex -ErrorAction SilentlyContinue | Select-Object -First 1",
            "  if ($netProfile) { $net = @{ index = [int]$netProfile.InterfaceIndex; name = [string]$netProfile.Name;"
            " adapter = [string]$netProfile.InterfaceAlias; public = (\"$($netProfile.NetworkCategory)\" -eq 'Public') } }",
            "}",
        ]
    lines.append("@{ allowed = $allowed; blocked = $blocked; network = $net } | ConvertTo-Json -Compress")
    return "\n".join(lines)


def allow_script(program: str) -> str:
    """Run as administrator: drop the rules that block FrostByte and let it in on private networks."""
    return "\n".join(
        [
            "$ErrorActionPreference = 'Stop'",
            "try {",
            f"  $rules = {_rules(program)}",
            "  $rules | Where-Object { $_.Action -eq 'Block' } | Remove-NetFirewallRule",
            "  $ok = @($rules | Where-Object { $_.Action -eq 'Allow' -and ($_.Profile -eq 'Any' -or \"$($_.Profile)\" -match 'Private') }).Count -gt 0",
            f"  if (-not $ok) {{ New-NetFirewallRule -DisplayName {_quote(RULE_NAME)} -Description {_quote(RULE_DESCRIPTION)}"
            f" -Direction Inbound -Action Allow -Profile Private -Program {_quote(program)} | Out-Null }}",
            "  exit 0",
            "} catch { exit 1 }",
        ]
    )


def private_script(index: int) -> str:
    """Run as administrator: tell Windows the home network is a private one."""
    return "\n".join(
        [
            "$ErrorActionPreference = 'Stop'",
            f"try {{ Set-NetConnectionProfile -InterfaceIndex {int(index)} -NetworkCategory Private; exit 0 }} catch {{ exit 1 }}",
        ]
    )


def _encoded(script: str) -> str:
    return base64.b64encode(script.encode("utf-16-le")).decode("ascii")


class Firewall:
    """The real Windows Firewall. Tests use a stand-in with the same methods."""

    def __init__(self) -> None:
        self.supported = sys.platform == "win32"

    def status(self, home_ip: str | None) -> Status:
        if not self.supported:
            return Status(supported=False)
        try:
            done = subprocess.run(
                ["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", _encoded(status_script(program_path(), home_ip))],
                capture_output=True,
                text=True,
                timeout=_CHECK_TIMEOUT,
                creationflags=_NO_WINDOW,
            )
            answer = json.loads(done.stdout.strip() or "null")
        except (OSError, subprocess.SubprocessError, ValueError):
            return Status(supported=True, unknown=True)
        if done.returncode != 0 or not isinstance(answer, dict):
            return Status(supported=True, unknown=True)
        net = answer.get("network")
        network = None
        if isinstance(net, dict):
            network = Network(int(net["index"]), str(net["name"]), str(net["adapter"]), bool(net["public"]))
        return Status(supported=True, allowed=bool(answer["allowed"]), blocked=bool(answer["blocked"]), network=network)

    def allow(self) -> Outcome:
        return self._as_administrator(allow_script(program_path()))

    def make_private(self, index: int) -> Outcome:
        return self._as_administrator(private_script(index))

    def open_page(self, page: Page, wireless: bool = False) -> bool:
        """Open the Windows page to fix it by hand. False when it could not be opened."""
        if not self.supported:
            return False
        try:
            if page == "firewall":
                # "Allow an app through Windows Firewall"
                subprocess.Popen(["control.exe", "/name", "Microsoft.WindowsFirewall", "/page", "pageConfigureApps"])
            elif page == "rules":
                # Windows Defender Firewall with Advanced Security, where block rules are listed
                os.startfile("wf.msc")  # type: ignore[attr-defined]
            else:
                os.startfile("ms-settings:network-wifi" if wireless else "ms-settings:network-ethernet")  # type: ignore[attr-defined]
        except OSError:
            return False
        return True

    def _as_administrator(self, script: str) -> Outcome:
        """Run a PowerShell script with the Windows "Yes" (User Account Control) and wait for it."""
        if not self.supported:
            return "failed"
        from ctypes import wintypes

        class ShellExecuteInfo(ctypes.Structure):
            _fields_ = [
                ("cbSize", wintypes.DWORD),
                ("fMask", ctypes.c_ulong),
                ("hwnd", wintypes.HWND),
                ("lpVerb", wintypes.LPCWSTR),
                ("lpFile", wintypes.LPCWSTR),
                ("lpParameters", wintypes.LPCWSTR),
                ("lpDirectory", wintypes.LPCWSTR),
                ("nShow", ctypes.c_int),
                ("hInstApp", wintypes.HINSTANCE),
                ("lpIDList", ctypes.c_void_p),
                ("lpClass", wintypes.LPCWSTR),
                ("hkeyClass", wintypes.HKEY),
                ("dwHotKey", wintypes.DWORD),
                ("hIconOrMonitor", wintypes.HANDLE),
                ("hProcess", wintypes.HANDLE),
            ]

        see_mask_nocloseprocess = 0x00000040
        see_mask_noasync = 0x00000100
        shell32 = ctypes.WinDLL("shell32", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        shell32.ShellExecuteExW.argtypes = [ctypes.POINTER(ShellExecuteInfo)]
        shell32.ShellExecuteExW.restype = wintypes.BOOL
        kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
        kernel32.CloseHandle.argtypes = [wintypes.HANDLE]

        # The script goes on the command line, not in a file another program could change first.
        info = ShellExecuteInfo()
        info.cbSize = ctypes.sizeof(info)
        info.fMask = see_mask_nocloseprocess | see_mask_noasync
        info.lpVerb = "runas"
        info.lpFile = "powershell.exe"
        info.lpParameters = f"-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand {_encoded(script)}"
        info.nShow = 0  # SW_HIDE
        ctypes.windll.ole32.CoInitializeEx(None, 0x2 | 0x4)  # apartment-threaded, no OLE1 DDE
        if not shell32.ShellExecuteExW(ctypes.byref(info)):
            return "declined" if ctypes.get_last_error() == _ERROR_CANCELLED else "failed"
        if not info.hProcess:
            return "failed"
        try:
            if kernel32.WaitForSingleObject(info.hProcess, _ELEVATED_WAIT_MS) != 0:
                return "failed"
            code = wintypes.DWORD()
            if not kernel32.GetExitCodeProcess(info.hProcess, ctypes.byref(code)):
                return "failed"
            return "done" if code.value == 0 else "failed"
        finally:
            kernel32.CloseHandle(info.hProcess)
