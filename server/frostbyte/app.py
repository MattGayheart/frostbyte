"""The FrostByte server: a small API under /api, plus the built web screens."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import __version__, paths, tools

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


def create_app(
    web_dir: Path | None = None,
    fetcher: tools.Fetcher | None = None,
    allowed_hosts: tuple[str, ...] = LOCAL_HOSTS,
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

    web = web_dir if web_dir is not None else paths.web_dir()
    if (web / "index.html").is_file():
        app.mount("/", StaticFiles(directory=web, html=True), name="web")
    else:

        @app.get("/", response_class=HTMLResponse, include_in_schema=False)
        def not_built() -> str:
            return _NOT_BUILT_PAGE

    return app
