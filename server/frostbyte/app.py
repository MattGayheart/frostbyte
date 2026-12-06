"""The FrostByte server: a small API under /api, plus the built web screens."""

from __future__ import annotations

import asyncio
import ipaddress
import json
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from typing import Literal

from pydantic import BaseModel

from . import __version__, errors, firewall, jobs, memory, network, paths, plan, store, tools, ytdlp

# FrostByte only answers when it is addressed as this computer: by "localhost",
# or, with phones allowed, by an IP address or the computer's name. That stops
# another website from reaching it through a made-up address.
LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1")
# Requests from these addresses come from the computer itself. They never need
# the PIN and may change the network settings.
LOCAL_CLIENTS = {"127.0.0.1", "::1", "::ffff:127.0.0.1", "testclient"}  # the last is the tests' stand-in
# API paths a phone may use before it has given the PIN.
OPEN_PATHS = ("/api/access", "/api/unlock")

_TURNED_AWAY_PAGE = """<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>FrostByte</title></head>
<body style="margin:0;padding:24px;background:#101114;color:#F2F0EA;font-family:system-ui,sans-serif;line-height:1.5">
<h1 style="margin-top:0;font-size:22px">FrostByte is not letting phones in right now</h1>
<p>On the computer running FrostByte, open <strong>Settings</strong> and turn on
<strong>Allow phones on my network</strong>. Then open this page again.</p>
</body>
</html>
"""

_NOT_BUILT_PAGE = """<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>FrostByte</title></head>
<body style="margin:0;padding:32px;background:#101114;color:#F2F0EA;font-family:system-ui,sans-serif;line-height:1.5">
<h1 style="margin-top:0">FrostByte is running, but its screens have not been built yet</h1>
<p>Close this, then start FrostByte with <code>scripts/start.ps1</code> (Windows)
or <code>scripts/start.sh</code> (macOS or Linux). The script builds the screens for you.</p>
</body>
</html>
"""


def health_report(fetcher: tools.Fetcher) -> dict:
    """Everything the first-run card needs: the app version and the state of both tools."""
    progress = fetcher.snapshot()
    report: dict[str, dict] = {}
    for key in tools.TOOLS:
        entry = tools.status(key).as_dict()
        entry["download"] = progress[key]
        entry["latest"] = None
        entry["update_available"] = False
        report[key] = entry
    ytdlp_entry = report[tools.YTDLP]
    latest = fetcher.latest
    if latest:
        ytdlp_entry["latest"] = latest
        ytdlp_entry["update_available"] = bool(
            ytdlp_entry["version"] and ytdlp_entry["source"] != "custom" and tools.is_newer(latest, ytdlp_entry["version"])
        )
    return {
        "app": {"name": paths.APP_NAME, "version": __version__},
        "ready": all(entry["state"] == "ready" for entry in report.values()),
        "fetching": fetcher.running,
        "tools": report,
        "saving_to": _saving_to(),
    }


def _saving_to() -> dict:
    name, folder = memory.folder_in_use()
    return {"computer": paths.computer_name(), "name": name, "folder": str(folder)}


def _host_name(header: str) -> str:
    """The host a request was addressed to, without its port."""
    host = header.strip().lower()
    if host.startswith("["):
        return host[1:].split("]")[0]
    return host.rsplit(":", 1)[0] if host.count(":") == 1 else host


def _host_allowed(host: str, network_on: bool) -> bool:
    if host in LOCAL_HOSTS:
        return True
    if not network_on:
        return False
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        pass
    name = paths.computer_name().lower()
    return host in (name, f"{name}.local", f"{name}.lan", f"{name}.home")


def _is_local(request: Request) -> bool:
    return bool(request.client) and request.client.host in LOCAL_CLIENTS


class SettingsChange(BaseModel):
    port: int | None = None
    theme: Literal["color", "mono"] | None = None


class NewPlace(BaseModel):
    name: str
    path: str


class NetworkChange(BaseModel):
    allowed: bool | None = None
    # A new PIN of 4 to 8 digits, or null to remove it. Left out, the PIN stays as it is.
    pin: str | None = None


class FirewallPage(BaseModel):
    page: Literal["firewall", "rules", "network"]


class Unlock(BaseModel):
    pin: str


class LookupRequest(BaseModel):
    url: str


def _problem_status(problem: errors.Problem) -> int:
    if problem is errors.BAD_LINK:
        return 422
    if problem is errors.NO_YTDLP:
        return 503
    return 502  # the site, or yt-dlp, said no


def settings_report(running_port: int) -> dict:
    """The saved settings, plus what the Settings panel needs to explain them."""
    return {
        "port": store.load_settings()["port"],
        "theme": store.load_settings()["theme"],
        "running_port": running_port,
        "default_port": store.DEFAULT_PORT,
        "min_port": store.MIN_PORT,
        "max_port": store.MAX_PORT,
    }


def create_app(
    web_dir: Path | None = None,
    fetcher: tools.Fetcher | None = None,
    port: int = store.DEFAULT_PORT,
    port_is_free: Callable[[int], bool] = lambda port: True,
    queue: jobs.Queue | None = None,
    listeners: network.Listeners | None = None,
    tries: network.Tries | None = None,
    windows_firewall: firewall.Firewall | None = None,
) -> FastAPI:
    app = FastAPI(
        title="FrostByte",
        version=__version__,
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
    )
    app.state.fetcher = fetcher or tools.Fetcher()
    app.state.listeners = listeners or network.Listeners()
    app.state.tries = tries or network.Tries()
    app.state.firewall = windows_firewall or firewall.Firewall()
    app.state.port = port
    app.state.queue = queue or jobs.Queue()

    @app.middleware("http")
    async def no_stale_pages(request: Request, call_next):
        # Built files under /assets have unique names and can be kept by the
        # browser. Everything else is checked each time, so a rebuilt app or a
        # fresh status always shows.
        response = await call_next(request)
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        elif not request.url.path.startswith("/assets/"):
            response.headers["Cache-Control"] = "no-cache"
        return response

    @app.middleware("http")
    async def who_may_come_in(request: Request, call_next):
        """The computer itself always may. Other devices only with phones allowed, and the PIN if there is one."""
        settings = store.load_settings()
        local = _is_local(request)
        path = request.url.path
        if not local and not settings["allow_network"]:
            if path.startswith("/api/"):
                return JSONResponse({"detail": "FrostByte is not letting phones in right now."}, status_code=403)
            return HTMLResponse(_TURNED_AWAY_PAGE, status_code=403)
        if not _host_allowed(_host_name(request.headers.get("host", "")), settings["allow_network"]):
            return JSONResponse({"detail": "FrostByte does not answer to that address."}, status_code=400)
        if local:
            return await call_next(request)
        needs_pin = network.pin_is_set(settings) and not network.has_pass(settings, request.cookies.get(network.PIN_COOKIE))
        if needs_pin and path.startswith("/api/") and path not in OPEN_PATHS:
            return JSONResponse({"detail": "Enter the PIN first."}, status_code=401)
        return await call_next(request)

    # Plain "def" on purpose: checking a tool can mean running it, and FastAPI
    # runs plain functions on a worker thread so the server stays responsive.
    @app.get("/api/health")
    def health() -> dict:
        return health_report(app.state.fetcher)

    @app.post("/api/tools/fetch", status_code=202)
    def fetch_tools() -> dict:
        """Start downloading whichever tools are missing. Progress shows in /api/health."""
        app.state.fetcher.start()
        return health_report(app.state.fetcher)

    @app.post("/api/tools/update", status_code=202)
    def update_downloader() -> dict:
        """Fetch the newest yt-dlp into FrostByte's tools folder. Progress shows in /api/health."""
        current = tools.status(tools.YTDLP)
        if current.source == "custom":
            raise HTTPException(
                status_code=409,
                detail=f"FrostByte is using the yt-dlp set in {tools.TOOLS[tools.YTDLP].env}. Update that copy yourself.",
            )
        if app.state.queue.busy():
            raise HTTPException(status_code=409, detail="Wait for the downloads to finish, then update yt-dlp.")
        if not app.state.fetcher.update():
            raise HTTPException(status_code=409, detail="FrostByte is already fetching a helper tool. Wait for it to finish.")
        return health_report(app.state.fetcher)

    @app.post("/api/lookup")
    def look_up(request: LookupRequest):
        """Look up a link: its details, a playlist's videos, and the formats on offer."""
        try:
            return ytdlp.look_up(request.url)
        except ytdlp.LinkProblem as failure:
            return JSONResponse(
                status_code=_problem_status(failure.problem),
                content={"detail": failure.problem.as_dict()},
            )

    @app.post("/api/lookup/details")
    def look_up_details(request: LookupRequest):
        """One video's title, channel, dates and chapters, for building names and tags."""
        try:
            return ytdlp.details(request.url)
        except ytdlp.LinkProblem as failure:
            return JSONResponse(
                status_code=_problem_status(failure.problem),
                content={"detail": failure.problem.as_dict()},
            )

    # --- Downloads ---------------------------------------------------------

    def _checked(download_plan: plan.DownloadPlan):
        try:
            return plan.check(download_plan, memory.place_folder(download_plan.place))
        except (plan.PlanProblem, memory.MemoryProblem) as problem:
            raise HTTPException(
                status_code=422,
                detail=errors.Problem("FrostByte cannot start this download", problem.message).as_dict(),
            ) from problem

    @app.post("/api/downloads", status_code=202)
    def start_downloads(download_plan: plan.DownloadPlan) -> dict:
        """Check a download plan and add each of its videos to the queue."""
        checked_plan, items = _checked(download_plan)
        return {"added": app.state.queue.add(checked_plan, items)}

    @app.post("/api/downloads/command")
    def download_command(download_plan: plan.DownloadPlan) -> dict:
        """The yt-dlp command FrostByte would run for the plan's first video, for the curious."""
        checked_plan, items = _checked(download_plan)
        found = tools.find(tools.YTDLP)
        ffmpeg = tools.find(tools.FFMPEG)
        first = items[0]
        if first.chapters:
            # A split video is saved whole first, then cut into its files with ffmpeg.
            first = replace(first, target=first.save_root / jobs.WORK_FOLDER / "source")
        command = ytdlp.download_command(
            found.path if found else Path("yt-dlp"),
            ffmpeg.path if ffmpeg else None,
            checked_plan,
            first,
            for_people=True,
        )
        return {
            "command": ytdlp.readable_command(command),
            "videos": len(items),
            "split": bool(items[0].chapters),
        }

    @app.get("/api/downloads")
    def list_downloads() -> dict:
        return {"downloads": app.state.queue.snapshot()}

    @app.post("/api/downloads/{job_id}/retry")
    def retry_download(job_id: str) -> dict:
        if not app.state.queue.retry(job_id):
            raise HTTPException(status_code=404, detail="There is no failed download with that id.")
        return {"downloads": app.state.queue.snapshot()}

    @app.delete("/api/downloads/{job_id}")
    def remove_download(job_id: str) -> dict:
        if not app.state.queue.remove(job_id):
            raise HTTPException(status_code=404, detail="There is no download with that id.")
        return {"downloads": app.state.queue.snapshot()}

    @app.get("/api/downloads/events")
    async def download_events(request: Request) -> StreamingResponse:
        """Live progress: a fresh copy of the Downloads list whenever it changes.

        Server-Sent Events, which the browser reconnects to on its own.
        """
        downloads = app.state.queue

        async def stream():
            seen = -1
            quiet = 0
            while not await request.is_disconnected():
                if downloads.version != seen:
                    seen = downloads.version
                    yield f"data: {json.dumps({'downloads': downloads.snapshot()})}\n\n"
                    quiet = 0
                else:
                    quiet += 1
                    if quiet >= 60:  # a comment every 15 seconds keeps the line open
                        yield ": still here\n\n"
                        quiet = 0
                await asyncio.sleep(0.25)

        return StreamingResponse(
            stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )

    @app.get("/api/settings")
    def get_settings() -> dict:
        return settings_report(app.state.port)

    @app.put("/api/settings")
    def change_settings(change: SettingsChange) -> dict:
        """Save new settings. A new port is used the next time FrostByte starts."""
        if change.theme is not None:
            store.save_settings({"theme": change.theme})
        if change.port is None:
            return settings_report(app.state.port)
        if not store.valid_port(change.port):
            raise HTTPException(
                status_code=422,
                detail=f"Choose a port from {store.MIN_PORT} to {store.MAX_PORT}.",
            )
        if change.port != app.state.port and not port_is_free(change.port):
            raise HTTPException(
                status_code=409,
                detail=f"Another program on this computer is already using port {change.port}. "
                "Choose a different one.",
            )
        store.save_settings({"port": change.port})
        return settings_report(app.state.port)

    # --- What is remembered ------------------------------------------------

    def _memory(action: Callable[[], dict]) -> dict:
        try:
            return action()
        except memory.MemoryProblem as problem:
            raise HTTPException(status_code=problem.status, detail=problem.message) from problem

    @app.get("/api/remembered")
    def remembered() -> dict:
        """The last setup, the save locations and the theme: all a screen needs to reopen."""
        return {**memory.remembered(), "theme": store.load_settings()["theme"]}

    @app.put("/api/setup")
    def save_setup(setup: memory.Setup) -> dict:
        return {"setup": memory.save_setup(setup)}

    @app.post("/api/places")
    def add_place(place: NewPlace) -> dict:
        return _memory(lambda: memory.add_place(place.name, place.path))

    @app.delete("/api/places/{place_id}")
    def remove_place(place_id: str) -> dict:
        return _memory(lambda: memory.remove_place(place_id))

    # --- Phones on the home network ----------------------------------------

    def _network_report(request: Request) -> dict:
        settings = store.load_settings()
        port_now = app.state.port
        return {
            "allowed": settings["allow_network"],
            "listening": settings["allow_network"] and app.state.listeners.listening,
            "pin_set": network.pin_is_set(settings),
            "local": _is_local(request),
            "addresses": [
                {"ip": a.ip, "kind": a.kind, "url": f"http://{a.ip}:{port_now}"} for a in network.addresses()
            ],
        }

    @app.get("/api/access")
    def access(request: Request) -> dict:
        """Whether this device must give the PIN before it can use FrostByte."""
        settings = store.load_settings()
        local = _is_local(request)
        locked = (
            not local
            and network.pin_is_set(settings)
            and not network.has_pass(settings, request.cookies.get(network.PIN_COOKIE))
        )
        return {"local": local, "pin_needed": locked}

    @app.post("/api/unlock")
    def unlock(attempt: Unlock, request: Request) -> Response:
        settings = store.load_settings()
        if _is_local(request) or not network.pin_is_set(settings):
            return JSONResponse({"ok": True})
        who = request.client.host if request.client else "?"
        wait = app.state.tries.wait_left(who)
        if wait:
            raise HTTPException(status_code=429, detail=f"Too many wrong PINs. Wait {wait} seconds, then try again.")
        if not network.pin_matches(settings, attempt.pin.strip()):
            app.state.tries.wrong(who)
            raise HTTPException(status_code=401, detail="That PIN is not right. Check it on the computer and try again.")
        app.state.tries.right(who)
        response = JSONResponse({"ok": True})
        response.set_cookie(
            network.PIN_COOKIE,
            network.pass_token(settings),
            max_age=365 * 24 * 3600,
            httponly=True,
            samesite="strict",
        )
        return response

    @app.get("/api/network")
    def network_report(request: Request) -> dict:
        return _network_report(request)

    @app.put("/api/network")
    def change_network(change: NetworkChange, request: Request) -> dict:
        """Let phones in or keep them out, and set or remove the PIN. Only from the computer itself."""
        if not _is_local(request):
            raise HTTPException(status_code=403, detail="Change this on the computer running FrostByte.")
        changes: dict = {}
        if "pin" in change.model_fields_set:
            if change.pin is not None and not network.PIN_PATTERN.match(change.pin.strip()):
                raise HTTPException(status_code=422, detail="Use 4 to 8 digits for the PIN.")
            changes.update(network.pin_settings(change.pin.strip() if change.pin else None))
        if change.allowed is not None:
            changes["allow_network"] = change.allowed
        if changes:
            store.save_settings(changes)
        if change.allowed is not None:
            app.state.listeners.apply(change.allowed)
        return _network_report(request)

    # --- Windows Firewall, so phones can get through --------------------------
    # Only the computer itself may ask: these change the computer's own settings.

    def _only_here(request: Request) -> None:
        if not _is_local(request):
            raise HTTPException(status_code=403, detail="Change this on the computer running FrostByte.")

    def _firewall_status() -> firewall.Status:
        home = next((a.ip for a in network.addresses() if a.kind == "home"), None)
        return app.state.firewall.status(home)

    @app.get("/api/network/firewall")
    def firewall_report(request: Request) -> dict:
        """Whether Windows lets phones reach FrostByte, and whether the home network counts as public."""
        _only_here(request)
        return _firewall_status().report()

    @app.post("/api/network/firewall/allow")
    def firewall_allow(request: Request) -> dict:
        """Remove rules that block FrostByte and let it in on private networks, after the Windows "Yes"."""
        _only_here(request)
        outcome = app.state.firewall.allow()
        return {"outcome": outcome, "firewall": _firewall_status().report()}

    @app.post("/api/network/firewall/home")
    def firewall_home(request: Request) -> dict:
        """Tell Windows the network the home address is on is private, after the Windows "Yes"."""
        _only_here(request)
        # The server finds the network itself; the page cannot name a different one.
        found = _firewall_status().network
        if found is None:
            raise HTTPException(status_code=409, detail="FrostByte could not find the network this computer is on.")
        outcome = app.state.firewall.make_private(found.index) if found.public else "done"
        return {"outcome": outcome, "firewall": _firewall_status().report()}

    @app.post("/api/network/firewall/open")
    def firewall_open(choice: FirewallPage, request: Request) -> dict:
        """Open the Windows page where this can be fixed by hand."""
        _only_here(request)
        found = _firewall_status().network if choice.page == "network" else None
        wireless = bool(found and firewall.is_wireless(found.adapter))
        if not app.state.firewall.open_page(choice.page, wireless):
            raise HTTPException(status_code=502, detail="Windows did not open that page. Open it from the Start menu instead.")
        return {"opened": True}

    @app.get("/api/network/qr")
    def network_qr(ip: str) -> Response:
        """The QR code for one of this computer's addresses, to scan with a phone."""
        if ip not in {a.ip for a in network.addresses()}:
            raise HTTPException(status_code=404, detail="That is not one of this computer's addresses.")
        return Response(network.qr_svg(f"http://{ip}:{app.state.port}"), media_type="image/svg+xml")

    web = web_dir if web_dir is not None else paths.web_dir()
    if (web / "index.html").is_file():
        app.mount("/", StaticFiles(directory=web, html=True), name="web")
    else:

        @app.get("/", response_class=HTMLResponse, include_in_schema=False)
        def not_built() -> str:
            return _NOT_BUILT_PAGE

    return app
