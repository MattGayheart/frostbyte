"""The FrostByte server: a small API under /api, plus the built web screens."""

from __future__ import annotations

import asyncio
import ipaddress
import json
import sqlite3
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from typing import Literal

from pydantic import BaseModel

from . import (
    __version__,
    autostart,
    browsers,
    errors,
    finish,
    firewall,
    folders,
    jobs,
    library,
    memory,
    network,
    notify,
    paths,
    plan,
    releases,
    space,
    store,
    tools,
    watch,
    ytdlp,
)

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


def health_report(fetcher: tools.Fetcher, here: bool = True, update: dict | None = None) -> dict:
    """Everything the first-run card needs: the app version and the state of each helper tool.

    `here` is whether the page asking is on the computer FrostByte runs on, so
    it can say "this computer" rather than naming the computer. `update` is a
    newer FrostByte to tell the person about (see releases.py), if there is one.
    """
    progress = fetcher.snapshot()
    report: dict[str, dict] = {}
    for key in tools.TOOLS:
        entry = tools.status(key).as_dict()
        entry["download"] = progress[key]
        latest = fetcher.latest_version(key)
        entry["latest"] = latest
        if key == tools.FFMPEG:
            entry["update_available"] = fetcher.ffmpeg_due()
        else:
            # A yt-dlp on PATH can be swapped for FrostByte's own newer copy; deno only updates its own.
            replaceable = entry["source"] == "app" or (key == tools.YTDLP and entry["source"] == "system")
            entry["update_available"] = bool(
                latest and entry["version"] and replaceable and tools.is_newer(latest, entry["version"])
            )
        report[key] = entry
    return {
        "app": {"name": paths.APP_NAME, "version": __version__, "packaged": releases.packaged(), "update": update},
        "ready": all(entry["state"] == "ready" for entry in report.values()),
        "fetching": fetcher.running,
        "tools": report,
        "saving_to": _saving_to(),
        "here": here,
        "server": paths.server_mode(),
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
    extra = paths.extra_hosts()
    if "*" in extra or host in extra:
        return True
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        pass
    name = paths.computer_name().lower()
    return host in (name, f"{name}.local", f"{name}.lan", f"{name}.home")


def _pause() -> float:
    """Seconds to rest between downloads: "Pause between downloads" in Settings, or none."""
    settings = store.load_settings()
    return float(settings["pause_seconds"]) if settings["pause_between"] else 0.0


def _is_local(request: Request) -> bool:
    return bool(request.client) and request.client.host in LOCAL_CLIENTS


def _in_charge(request: Request) -> bool:
    """Whether this device may change FrostByte's settings: the computer itself, or, on a
    server, any device that got in (with the PIN, if there is one)."""
    return _is_local(request) or paths.server_mode()


class SettingsChange(BaseModel):
    port: int | None = None
    theme: Literal["color", "mono"] | None = None
    # The browser to sign in through (see browsers.py), or null for none. Left out, it stays as it is.
    signin_browser: str | None = None
    # Look for a newer FrostByte every 6 hours.
    check_updates: bool | None = None
    # Fetch newer helper tools by itself, while nothing is downloading.
    auto_update_tools: bool | None = None
    # Say when downloads finish, and when watched channels have something new.
    notifications: bool | None = None
    # Also post them to this webhook, as Discord messages, or null for none. Left out, it stays as it is.
    webhook: str | None = None
    # How many downloads run at the same time, or 0 for all of them.
    downloads_at_once: int | None = None
    # Add a download's details, subtitles and cover in one copy of the file (see finish.py).
    one_step_finish: bool | None = None
    # The most all downloads together may use, in MB/s, or 0 for no limit.
    speed_limit: float | None = None
    # Wait between downloads, so a site is less likely to take FrostByte for a bot, and for how many seconds.
    pause_between: bool | None = None
    pause_seconds: float | None = None
    # Start the packaged app with the computer (see autostart.py).
    start_with_computer: bool | None = None
    # "Not now" for this newer FrostByte: it is not shown again until a newer one comes out.
    dismiss_update: str | None = None


class WebhookTest(BaseModel):
    # The webhook to try before saving it. Left out, the saved one.
    webhook: str | None = None


class QueueChange(BaseModel):
    paused: bool


class MoveDownload(BaseModel):
    where: Literal["up", "down", "top", "bottom"]


class NewPlace(BaseModel):
    name: str
    path: str


class NetworkChange(BaseModel):
    allowed: bool | None = None
    # A new PIN of 4 to 8 digits, or null to remove it. Left out, the PIN stays as it is.
    pin: str | None = None


class ShowSaved(BaseModel):
    path: str


class FirewallPage(BaseModel):
    page: Literal["firewall", "rules", "network"]


class Unlock(BaseModel):
    pin: str


# What "Clear what FrostByte keeps" in Settings can forget.
#   downloads: the Downloads list (finished and failed)
#   saved:     the record of saved files, behind "Saved before"
#   settings:  the last setup (steps 1 to 4, names, clean-ups), the theme and browser sign-in
#   places:    the save locations added in Settings
#   phones:    phone access, the PIN, and every phone let in (computer only)
#   log:       the log of what FrostByte did, for finding problems
DataKind = Literal["downloads", "saved", "settings", "places", "phones", "log"]


class ClearData(BaseModel):
    items: list[DataKind]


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
    settings = store.load_settings()
    return {
        "port": settings["port"],
        "theme": settings["theme"],
        "signin_browser": settings["signin_browser"],
        "check_updates": settings["check_updates"],
        "auto_update_tools": settings["auto_update_tools"],
        "notifications": settings["notifications"],
        # Only enough to recognise it: the whole URL works like a password.
        "webhook": notify.webhook_hint(settings["webhook"]) if settings["webhook"] else None,
        "downloads_at_once": settings["downloads_at_once"],
        "one_step_finish": settings["one_step_finish"],
        "speed_limit": settings["speed_limit"],
        "pause_between": settings["pause_between"],
        "pause_seconds": settings["pause_seconds"],
        "recommended_pause": store.RECOMMENDED_PAUSE,
        "start_with_computer": autostart.state().as_dict(),
        "browsers": browsers.report(settings["signin_browser"]),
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
    update_check: releases.UpdateCheck | None = None,
    notifier: notify.Notifier | None = None,
    watcher: watch.Watcher | None = None,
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
    app.state.update_check = update_check or releases.UpdateCheck()
    # No download starts while a helper tool is being replaced.
    app.state.queue.held = lambda: app.state.fetcher.running
    app.state.queue.at_once = lambda: store.load_settings()["downloads_at_once"]
    app.state.queue.speed_limit = lambda: store.load_settings()["speed_limit"]
    app.state.queue.pause = _pause
    app.state.notifier = notifier or notify.Notifier()
    # One notification once the Downloads list has finished everything it was given.
    app.state.queue.on_settled = lambda results: app.state.notifier.send(
        *notify.downloads_summary(results), tone=notify.downloads_tone(results)
    )
    app.state.queue.on_no_room = lambda drive: app.state.notifier.send(
        f"Downloads paused: {drive} is almost full",
        f"Make some room on {drive}. FrostByte carries on by itself once there is room.",
        tone="problem",
    )
    # Watched channels and playlists. Checked in the background once started (see __main__).
    app.state.watcher = watcher or watch.Watcher(app.state.queue, app.state.notifier)
    app.state.watcher.held = lambda: app.state.fetcher.running
    # How to stop FrostByte, set when it starts (see __main__); None while testing.
    app.state.quit = None

    def _health(request: Request) -> dict:
        settings = store.load_settings()
        update = app.state.update_check.report(settings["check_updates"], settings["update_dismissed"])
        return health_report(app.state.fetcher, _is_local(request), update)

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
            detail = "FrostByte does not answer to that address."
            if paths.server_mode():
                detail += f" To open it by this name, add the name to {paths.HOSTS_ENV}."
            return JSONResponse({"detail": detail}, status_code=400)
        if local:
            return await call_next(request)
        needs_pin = network.pin_is_set(settings) and not network.has_pass(settings, request.cookies.get(network.PIN_COOKIE))
        if needs_pin and path.startswith("/api/") and path not in OPEN_PATHS:
            return JSONResponse({"detail": "Enter the PIN first."}, status_code=401)
        return await call_next(request)

    # Plain "def" on purpose: checking a tool can mean running it, and FastAPI
    # runs plain functions on a worker thread so the server stays responsive.
    @app.get("/api/health")
    def health(request: Request) -> dict:
        return _health(request)

    @app.post("/api/tools/fetch", status_code=202)
    def fetch_tools(request: Request) -> dict:
        """Start downloading whichever tools are missing. Progress shows in /api/health."""
        app.state.fetcher.start()
        return _health(request)

    @app.post("/api/tools/update", status_code=202)
    def update_downloader(request: Request) -> dict:
        """Fetch whichever helper tools have a newer copy out. Progress shows in /api/health."""
        if all(tools.status(key).source == "custom" for key in tools.TOOLS):
            raise HTTPException(
                status_code=409,
                detail="FrostByte is using your own copies of the helper tools. Update those yourself.",
            )
        if app.state.queue.running():
            raise HTTPException(status_code=409, detail="Wait for the download to finish, then update the helper tools.")
        if not app.state.fetcher.update():
            raise HTTPException(status_code=409, detail="FrostByte is already fetching a helper tool. Wait for it to finish.")
        return _health(request)

    @app.post("/api/notifications/test")
    def test_webhook(test: WebhookTest, request: Request) -> dict:
        """Post a message to the webhook now, to see that it works, whether or not notifications are on."""
        _only_here(request)
        webhook = (test.webhook or "").strip() or store.load_settings()["webhook"]
        if not webhook:
            raise HTTPException(status_code=422, detail="Paste a webhook URL first.")
        if not store.valid_webhook(webhook):
            raise HTTPException(status_code=422, detail="Paste the whole webhook URL, starting with https://.")
        problem = notify.post_webhook(webhook, notify.connected_message())
        if problem:
            raise HTTPException(status_code=502, detail=problem)
        return {"sent": True}

    @app.get("/api/notifications")
    def notifications(after: int = 0) -> dict:
        """Notifications sent after the one numbered `after`, for the page to show when there is no icon to."""
        notifier = app.state.notifier
        return {"system": notifier.system, "latest": notifier.latest, "events": notifier.since(after)}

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

    @app.post("/api/downloads/check")
    def check_files(download_plan: plan.DownloadPlan) -> dict:
        """Which of the plan's files are already there, and which links were saved before.

        Nothing is changed. The screens ask the person what to do with each one.
        """
        checked_plan, items = _checked(download_plan)
        return {"files": library.check(checked_plan, items), "room": space.report(items[0].save_root)}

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
            browser=ytdlp.signin_browser(),
            one_step=finish.applies(checked_plan, split=bool(items[0].chapters)),
        )
        return {
            "command": ytdlp.readable_command(command),
            "videos": len(items),
            "split": bool(items[0].chapters),
        }

    # --- Watched channels and playlists --------------------------------------

    def _watch_or_404(found: dict | None) -> dict:
        if found is None:
            raise HTTPException(status_code=404, detail="FrostByte is not watching that any more.")
        return found

    def _watch_problem(problem: watch.WatchProblem) -> HTTPException:
        return HTTPException(status_code=problem.status, detail=problem.message)

    @app.get("/api/watches")
    def list_watches() -> dict:
        return {"watches": app.state.watcher.snapshot(), "shortest_minutes": watch.SHORTEST // 60}

    @app.post("/api/watches", status_code=201)
    def start_watching(new: watch.NewWatch) -> dict:
        """Watch a channel or playlist for new videos, from what Ready to go set up."""
        try:
            return app.state.watcher.add(new)
        except watch.WatchProblem as problem:
            raise _watch_problem(problem) from problem

    @app.post("/api/watches/preview")
    def preview_watch(link: watch.JustALink) -> dict:
        """Add, first step: what the link is, its newest video, and whether it is watched already."""
        try:
            return app.state.watcher.preview(link.url)
        except watch.WatchProblem as problem:
            raise _watch_problem(problem) from problem

    @app.post("/api/watches/link", status_code=201)
    def watch_link(new: watch.LinkWatch) -> dict:
        """Add, second step: watch it from now on. Nothing already there is downloaded."""
        try:
            return app.state.watcher.add_link(new)
        except watch.WatchProblem as problem:
            raise _watch_problem(problem) from problem

    @app.put("/api/watches/{watch_id}")
    def change_watch(watch_id: str, change: watch.WatchChange) -> dict:
        """Edit (its name, how often, what new videos become and where they go), and Pause."""
        try:
            return _watch_or_404(app.state.watcher.change(watch_id, change))
        except watch.WatchProblem as problem:
            raise _watch_problem(problem) from problem

    @app.delete("/api/watches/{watch_id}")
    def stop_watching(watch_id: str) -> dict:
        if not app.state.watcher.remove(watch_id):
            raise HTTPException(status_code=404, detail="FrostByte is not watching that any more.")
        return {"watches": app.state.watcher.snapshot()}

    @app.post("/api/watches/{watch_id}/check", status_code=202)
    def check_watch(watch_id: str) -> dict:
        """Check now, in the background. The watch says "checking" until it is done."""
        return _watch_or_404(app.state.watcher.check_soon(watch_id))

    @app.post("/api/watches/{watch_id}/download", status_code=202)
    def download_waiting(watch_id: str) -> dict:
        """Download the new videos waiting on the Watching page."""
        try:
            return _watch_or_404(app.state.watcher.download_waiting(watch_id))
        except watch.WatchProblem as problem:
            raise _watch_problem(problem) from problem

    @app.post("/api/watches/{watch_id}/dismiss")
    def dismiss_waiting(watch_id: str) -> dict:
        """Forget the new videos waiting on the Watching page."""
        return _watch_or_404(app.state.watcher.dismiss(watch_id))

    def _queue_report() -> dict:
        return {"downloads": app.state.queue.snapshot(), "paused": app.state.queue.paused}

    @app.get("/api/downloads")
    def list_downloads() -> dict:
        return _queue_report()

    @app.put("/api/downloads/queue")
    def pause_queue(change: QueueChange) -> dict:
        """"Pause all" and "Resume all". Paused downloads keep what they have."""
        app.state.queue.pause_all(change.paused)
        return _queue_report()

    @app.post("/api/downloads/cancel")
    def cancel_all() -> dict:
        """"Cancel all": every download that has not finished comes off the list. Saved and failed ones stay."""
        cancelled = app.state.queue.cancel_all()
        return {"cancelled": cancelled, **_queue_report()}

    @app.post("/api/downloads/{job_id}/pause")
    def pause_download(job_id: str) -> dict:
        if not app.state.queue.hold(job_id, True):
            raise HTTPException(status_code=404, detail="There is no waiting or running download with that id.")
        return _queue_report()

    @app.post("/api/downloads/{job_id}/resume")
    def resume_download(job_id: str) -> dict:
        if not app.state.queue.hold(job_id, False):
            raise HTTPException(status_code=404, detail="There is no waiting or running download with that id.")
        return _queue_report()

    @app.post("/api/downloads/{job_id}/move")
    def move_download(job_id: str, change: MoveDownload) -> dict:
        """Move a waiting download up or down the list, or to the top so it goes next."""
        if not app.state.queue.move(job_id, change.where):
            raise HTTPException(status_code=404, detail="There is no waiting download with that id.")
        return _queue_report()

    @app.post("/api/downloads/clear")
    def clear_finished() -> dict:
        """Take finished downloads off the list. The files stay where they are."""
        cleared = app.state.queue.clear_finished()
        return {"cleared": cleared, "downloads": app.state.queue.snapshot()}

    @app.post("/api/downloads/{job_id}/retry")
    def retry_download(job_id: str) -> dict:
        if not app.state.queue.retry(job_id):
            raise HTTPException(status_code=404, detail="There is no failed or paused download with that id.")
        return {"downloads": app.state.queue.snapshot()}

    @app.post("/api/downloads/{job_id}/show")
    def show_download(job_id: str, request: Request) -> dict:
        """Open the file manager at a saved file. Only on the computer FrostByte runs on."""
        if not _is_local(request):
            raise HTTPException(status_code=403, detail="Files can only be shown on the computer running FrostByte.")
        file = app.state.queue.saved_file(job_id)
        if file is None:
            raise HTTPException(status_code=404, detail="There is no saved download with that id.")
        try:
            folders.show(Path(file))
        except folders.FolderProblem as problem:
            raise HTTPException(status_code=problem.status, detail=problem.message) from problem
        except OSError as failed:
            raise HTTPException(status_code=500, detail="FrostByte could not open the folder.") from failed
        return {"shown": True}

    def _open_here(request: Request, file: str | None, missing: str) -> dict:
        """Open a saved file in the computer's own app for it. Only on the computer FrostByte runs on."""
        if not _is_local(request):
            raise HTTPException(status_code=403, detail="Files open on a phone through their link instead.")
        if file is None:
            raise HTTPException(status_code=404, detail=missing)
        try:
            folders.open_file(Path(file))
        except folders.FolderProblem as problem:
            raise HTTPException(status_code=problem.status, detail=problem.message) from problem
        except OSError as failed:
            raise HTTPException(status_code=500, detail="FrostByte could not open the file.") from failed
        return {"opened": True}

    def _send_file(file: str | None, missing: str) -> FileResponse:
        """A saved file itself, for a phone (or any browser) to play or keep. Only files FrostByte saved."""
        if file is None:
            raise HTTPException(status_code=404, detail=missing)
        path = Path(file)
        if not path.is_file():
            raise HTTPException(status_code=404, detail="That file is not there any more. It may have been moved or deleted.")
        # Inline, so a phone plays a video or song where it can, and offers to keep anything else.
        return FileResponse(path, filename=path.name, content_disposition_type="inline")

    @app.post("/api/downloads/{job_id}/open")
    def open_download(job_id: str, request: Request) -> dict:
        return _open_here(request, app.state.queue.saved_file(job_id), "There is no saved download with that id.")

    @app.get("/api/downloads/{job_id}/file")
    def download_file(job_id: str) -> FileResponse:
        return _send_file(app.state.queue.saved_file(job_id), "There is no saved download with that id.")

    @app.post("/api/saved/{file_id}/open")
    def open_saved(file_id: int, request: Request) -> dict:
        return _open_here(request, library.path_of(file_id), "FrostByte has no record of saving that file.")

    @app.get("/api/saved/{file_id}/file")
    def saved_file(file_id: int) -> FileResponse:
        return _send_file(library.path_of(file_id), "FrostByte has no record of saving that file.")

    @app.get("/api/saved")
    def saved_files(
        search: str = "", kind: str | None = None, format: str | None = None, offset: int = 0
    ) -> dict:
        """Every file FrostByte saved, newest first, a page at a time, for the Saved files page."""
        try:
            return library.saved(search[:200], kind, format, offset)
        except sqlite3.Error as failed:
            raise HTTPException(status_code=500, detail="FrostByte could not read its record of saved files.") from failed

    @app.post("/api/saved/show")
    def show_saved(shown: ShowSaved, request: Request) -> dict:
        """Open the file manager at a saved file. Only on the computer, and only files FrostByte saved."""
        if not _is_local(request):
            raise HTTPException(status_code=403, detail="Files can only be shown on the computer running FrostByte.")
        if not library.is_recorded(shown.path):
            raise HTTPException(status_code=404, detail="FrostByte has no record of saving that file.")
        try:
            folders.show(Path(shown.path))
        except folders.FolderProblem as problem:
            raise HTTPException(status_code=problem.status, detail=problem.message) from problem
        except OSError as failed:
            raise HTTPException(status_code=500, detail="FrostByte could not open the folder.") from failed
        return {"shown": True}

    @app.get("/api/folders")
    def list_folders(request: Request, path: str | None = None) -> dict:
        """A folder's subfolders, for choosing a save location. Only on the computer FrostByte runs on, or on a server."""
        if not _in_charge(request):
            raise HTTPException(status_code=403, detail="Folders can only be browsed on the computer running FrostByte.")
        try:
            return folders.listing(path)
        except folders.FolderProblem as problem:
            raise HTTPException(status_code=problem.status, detail=problem.message) from problem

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
                    yield f"data: {json.dumps({'downloads': downloads.snapshot(), 'paused': downloads.paused})}\n\n"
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
    def change_settings(change: SettingsChange, request: Request) -> dict:
        """Save new settings. A new port is used the next time FrostByte starts."""
        if "signin_browser" in change.model_fields_set:
            # It signs in as the person using this computer, so only they may choose it.
            _only_here(request)
            if change.signin_browser is not None and change.signin_browser not in browsers.KEYS:
                raise HTTPException(status_code=422, detail="FrostByte cannot sign in through that browser.")
            store.save_settings({"signin_browser": change.signin_browser})
        if change.start_with_computer is not None:
            _only_here(request)
            try:
                autostart.turn(change.start_with_computer)
            except autostart.NotAvailable:
                raise HTTPException(
                    status_code=409,
                    detail="Only the FrostByte app can start with the computer. This copy runs from the source code.",
                ) from None
            except OSError as error:
                raise HTTPException(
                    status_code=500, detail=f"FrostByte could not change what starts with the computer: {error}"
                ) from None
        if change.notifications is not None:
            # They show on the computer, so only it decides.
            _only_here(request)
            store.save_settings({"notifications": change.notifications})
        if "webhook" in change.model_fields_set:
            _only_here(request)
            webhook = (change.webhook or "").strip() or None
            if webhook is not None and not store.valid_webhook(webhook):
                raise HTTPException(status_code=422, detail="Paste the whole webhook URL, starting with https://.")
            store.save_settings({"webhook": webhook})
        if change.downloads_at_once is not None:
            _only_here(request)
            if not store.valid_at_once(change.downloads_at_once):
                raise HTTPException(status_code=422, detail="Type a whole number of downloads at once, or 0 to download them all at the same time.")
            store.save_settings({"downloads_at_once": change.downloads_at_once})
            app.state.queue.wake()
        if change.speed_limit is not None:
            _only_here(request)
            if not store.valid_speed_limit(change.speed_limit):
                raise HTTPException(status_code=422, detail="Type a speed in MB/s, such as 5 or 2.5, or 0 for no limit.")
            store.save_settings({"speed_limit": change.speed_limit})
        if change.pause_seconds is not None:
            _only_here(request)
            if not store.valid_pause(change.pause_seconds):
                raise HTTPException(status_code=422, detail="Type how many seconds to wait, such as 3 or 1.5.")
            store.save_settings({"pause_seconds": change.pause_seconds})
            app.state.queue.wake()
        if change.pause_between is not None:
            _only_here(request)
            store.save_settings({"pause_between": change.pause_between})
            app.state.queue.wake()
        if change.one_step_finish is not None:
            _only_here(request)
            store.save_settings({"one_step_finish": change.one_step_finish})
        if change.auto_update_tools is not None:
            _only_here(request)
            store.save_settings({"auto_update_tools": change.auto_update_tools})
            if change.auto_update_tools:
                app.state.fetcher.check_soon()
        if change.check_updates is not None or change.dismiss_update is not None:
            # Only the computer can update FrostByte, so only it is told and asked.
            _only_here(request)
        if change.check_updates is not None:
            store.save_settings({"check_updates": change.check_updates})
            if change.check_updates:
                app.state.update_check.check_soon()
        if change.dismiss_update is not None:
            store.save_settings({"update_dismissed": change.dismiss_update[:32]})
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
            "server": paths.server_mode(),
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

    # --- Clearing what FrostByte keeps ---------------------------------------

    def _data_report(request: Request) -> dict:
        settings = store.load_settings()
        return {
            # Only the computer itself (or, on a server, anyone who got in) may clear phone access.
            "local": _in_charge(request),
            "downloads": app.state.queue.history_count(),
            "saved": library.count(),
            "settings": memory.has_setup() or settings["theme"] != "color" or settings["signin_browser"] is not None,
            "places": memory.place_count(),
            # A server always lets devices in, so only its PIN is there to clear.
            "phones": (bool(settings["allow_network"]) and not paths.server_mode()) or network.pin_is_set(settings),
            "server": paths.server_mode(),
            "log": store.log_size(),
        }

    @app.get("/api/data")
    def data_report(request: Request) -> dict:
        """How much of each kind FrostByte keeps, so Settings can say what clearing it does."""
        return _data_report(request)

    @app.post("/api/data/clear")
    def clear_data(choice: ClearData, request: Request) -> dict:
        """Forget what was ticked. Files that were saved are never touched."""
        if "phones" in choice.items:
            _only_here(request)
        for item in dict.fromkeys(choice.items):
            if item == "downloads":
                app.state.queue.clear_history()
            elif item == "saved":
                library.forget()
            elif item == "settings":
                memory.forget_setup()
                store.save_settings({"theme": "color", "signin_browser": None})
            elif item == "places":
                memory.forget_places()
            elif item == "phones":
                store.forget_phones()
                app.state.listeners.apply(False)
            elif item == "log":
                store.forget_log()
        return _data_report(request)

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
        """Let phones in or keep them out, and set or remove the PIN. Only from the computer itself, or on a server."""
        if not _in_charge(request):
            raise HTTPException(status_code=403, detail="Change this on the computer running FrostByte.")
        if change.allowed is False and paths.server_mode():
            raise HTTPException(
                status_code=409,
                detail="FrostByte runs as a server here, so devices on the network can always open it. Set a PIN to keep other people out.",
            )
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
        if not _in_charge(request):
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

    @app.post("/api/quit")
    def quit_frostbyte(request: Request) -> dict:
        """Stop FrostByte, from its page on the computer. Running downloads stop with it."""
        _only_here(request)
        if app.state.quit is None:
            raise HTTPException(status_code=409, detail="FrostByte cannot stop itself here. Stop it where it was started.")
        app.state.quit()
        return {"quitting": True}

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
