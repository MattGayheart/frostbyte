# Starts FrostByte from the source code, on Windows.
#
#   .\scripts\start.ps1                 build the screens, start FrostByte, open the browser
#   .\scripts\start.ps1 --port 9000     use a different port
#   .\scripts\start.ps1 --no-browser    do not open the browser
#
# You need two things installed first: uv and Node.js. This script checks for
# both and tells you where to get them. Everything else is fetched for you.
#
# If Windows refuses to run this script, use scripts\start.cmd instead. It
# does the same thing.

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot

function Stop-WithMessage([string[]] $lines) {
    Write-Host ''
    foreach ($line in $lines) { Write-Host $line -ForegroundColor Yellow }
    Write-Host ''
    exit 1
}

# --- 1. Check that uv and Node.js are installed ---------------------------

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    Stop-WithMessage @(
        'FrostByte needs a free tool called uv, and it is not installed yet.',
        '',
        '  1. Install it from https://docs.astral.sh/uv/getting-started/installation/',
        '  2. Close this window, open a new one, and run this script again.'
    )
}

if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Stop-WithMessage @(
        'FrostByte needs Node.js to build its screens, and it is not installed yet.',
        '',
        '  1. Install the LTS version from https://nodejs.org/',
        '  2. Close this window, open a new one, and run this script again.'
    )
}

# The build tools need Node.js 20.19 or newer, or 22.12 or newer.
node -e "const [a, b] = process.versions.node.split('.').map(Number); process.exit((a === 20 && b >= 19) || (a === 22 && b >= 12) || a > 22 ? 0 : 1)"
if ($LASTEXITCODE -ne 0) {
    Stop-WithMessage @(
        "Your Node.js is $(node --version), which is too old for FrostByte.",
        '',
        '  Install the current LTS version from https://nodejs.org/ and run this script again.'
    )
}

# --- 2. Build the web screens ----------------------------------------------

Push-Location (Join-Path $repo 'web')
try {
    # Fetch the building blocks the first time, and again whenever the list changes.
    $installed = 'node_modules\.package-lock.json'
    if (-not (Test-Path $installed) -or (Get-Item 'package-lock.json').LastWriteTime -gt (Get-Item $installed).LastWriteTime) {
        Write-Host 'Getting what the web screens need (first run only, about a minute)...'
        npm ci --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) {
            Stop-WithMessage @('Could not fetch what the web screens need. Check your internet connection and try again.')
        }
    }

    Write-Host 'Building the web screens...'
    npm run build --silent
    if ($LASTEXITCODE -ne 0) {
        Stop-WithMessage @('The web screens could not be built. The lines above say what went wrong.')
    }
}
finally {
    Pop-Location
}

# --- 3. Start FrostByte -----------------------------------------------------

# uv installs the right Python and FrostByte's Python packages the first time.
Write-Host 'Starting FrostByte...'
uv run --project (Join-Path $repo 'server') frostbyte @args
exit $LASTEXITCODE
