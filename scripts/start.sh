#!/bin/sh
# Starts FrostByte from the source code, on macOS or Linux.
#
#   sh scripts/start.sh                 build the screens, start FrostByte, open the browser
#   sh scripts/start.sh --port 9000     use a different port
#   sh scripts/start.sh --no-browser    do not open the browser
#
# You need two things installed first: uv and Node.js. This script checks for
# both and tells you where to get them. Everything else is fetched for you.

set -eu

repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

stop_with_message() {
    printf '\n%s\n\n' "$1" >&2
    exit 1
}

# --- 1. Check that uv and Node.js are installed ---------------------------

command -v uv >/dev/null 2>&1 || stop_with_message "FrostByte needs a free tool called uv, and it is not installed yet.

  1. Install it from https://docs.astral.sh/uv/getting-started/installation/
  2. Close this terminal, open a new one, and run this script again."

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    stop_with_message "FrostByte needs Node.js to build its screens, and it is not installed yet.

  1. Install the LTS version from https://nodejs.org/
  2. Close this terminal, open a new one, and run this script again."
fi

# The build tools need Node.js 20.19 or newer, or 22.12 or newer.
node -e "const [a, b] = process.versions.node.split('.').map(Number); process.exit((a === 20 && b >= 19) || (a === 22 && b >= 12) || a > 22 ? 0 : 1)" ||
    stop_with_message "Your Node.js is $(node --version), which is too old for FrostByte.

  Install the current LTS version from https://nodejs.org/ and run this script again."

# --- 2. Build the web screens ----------------------------------------------

cd "$repo/web"

# Fetch the building blocks the first time, and again whenever the list changes.
installed=node_modules/.package-lock.json
if [ ! -f "$installed" ] || [ package-lock.json -nt "$installed" ]; then
    echo "Getting what the web screens need (first run only, about a minute)..."
    npm ci --no-audit --no-fund ||
        stop_with_message "Could not fetch what the web screens need. Check your internet connection and try again."
fi

echo "Building the web screens..."
npm run build --silent ||
    stop_with_message "The web screens could not be built. The lines above say what went wrong."

# --- 3. Start FrostByte -----------------------------------------------------

# uv installs the right Python and FrostByte's Python packages the first time.
echo "Starting FrostByte..."
exec uv run --project "$repo/server" frostbyte "$@"
