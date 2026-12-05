"""The FrostByte server: a small API under /api, plus the built web screens."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import __version__, errors, jobs, paths, plan, store, tools, ytdlp

# FrostByte only answers when it is addressed as this computer. That stops
# another website from reaching it through a made-up address.
LOCAL_HOSTS = ("localhost", "127.0.0.1")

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
        report[key] = entry
    return {
        "app": {"name": paths.APP_NAME, "version": __version__},
        "ready": all(entry["state"] == "ready" for entry in report.values()),
        "fetching": fetcher.running,
        "tools": report,
        "saving_to": {
            "computer": paths.computer_name(),
            "folder": str(paths.default_save_folder()),
        },
    }


class SettingsChange(BaseModel):
    port: int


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
        "running_port": running_port,
        "default_port": store.DEFAULT_PORT,
        "min_port": store.MIN_PORT,
        "max_port": store.MAX_PORT,
    }


def create_app(
    web_dir: Path | None = None,
    fetcher: tools.Fetcher | None = None,
    allowed_hosts: tuple[str, ...] = LOCAL_HOSTS,
    port: int = store.DEFAULT_PORT,
    port_is_free: Callable[[int], bool] = lambda port: True,
    queue: jobs.Queue | None = None,
) -> FastAPI:
    app = FastAPI(
        title="FrostByte",
        version=__version__,
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
    )
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(allowed_hosts))
    app.state.fetcher = fetcher or tools.Fetcher()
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
            return plan.check(download_plan)
        except plan.PlanProblem as problem:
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

    web = web_dir if web_dir is not None else paths.web_dir()
    if (web / "index.html").is_file():
        app.mount("/", StaticFiles(directory=web, html=True), name="web")
    else:

        @app.get("/", response_class=HTMLResponse, include_in_schema=False)
        def not_built() -> str:
            return _NOT_BUILT_PAGE

    return app
