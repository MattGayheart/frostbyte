# syntax=docker/dockerfile:1
#
# FrostByte for a home server or NAS: it runs all the time, checks watched
# channels while your computer is off, and every device on your network opens
# it in a browser. How to run it: docs/DOCKER.md.
#
#   docker build -t frostbyte .

# --- The web screens ----------------------------------------------------------
FROM node:22-slim AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# --- The server ---------------------------------------------------------------
FROM python:3.12-slim

# tzdata, so a watch set to check "every day at 6 PM" keeps to the TZ given.
RUN apt-get update \
    && apt-get install -y --no-install-recommends tzdata \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:0.13.13 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never

WORKDIR /app/server
# The libraries first, so a code change does not fetch them again.
COPY server/pyproject.toml server/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY server/ ./
RUN uv sync --frozen --no-dev
COPY --from=web /src/web/dist /app/web/dist

# Settings, save locations, the helper tools (yt-dlp, ffmpeg and deno, fetched on
# first run and kept up to date) and every cache live in /data. Files are saved
# to /downloads until other save locations are added in Settings.
ENV PATH="/app/server/.venv/bin:$PATH" \
    HOME=/data \
    FROSTBYTE_SERVER=1 \
    FROSTBYTE_DATA_DIR=/data \
    FROSTBYTE_DOWNLOADS=/downloads \
    FROSTBYTE_WEB_DIR=/app/web/dist \
    FROSTBYTE_PORT=8787 \
    FROSTBYTE_NAME="the server"
RUN mkdir -p /data /downloads && chmod 777 /data /downloads
VOLUME ["/data", "/downloads"]
EXPOSE 8787

HEALTHCHECK --interval=1m --timeout=15s --start-period=30s \
    CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/api/health' % os.environ['FROSTBYTE_PORT'], timeout=10)"

CMD ["frostbyte"]
