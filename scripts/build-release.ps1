# Builds the packaged Windows app: release\FrostByte-windows.zip and its checksum.
#
#   .\scripts\build-release.ps1
#
# Releases are built by GitHub Actions (.github\workflows\release.yml), never
# on a personal computer. This script is what that workflow runs, so it can
# also be tried locally. You need uv and Node.js, as for scripts\start.ps1.
# For macOS and Linux, see scripts/build-release.sh.

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$release = Join-Path $repo 'release'

function Invoke-Step([string] $what, [scriptblock] $step) {
    Write-Host ''
    Write-Host "== $what" -ForegroundColor Cyan
    # npm, uv and PyInstaller report progress on stderr. Windows PowerShell would
    # take that for an error, so each step is judged by its exit code instead.
    $ErrorActionPreference = 'Continue'
    & $step
    $code = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($code -ne 0) { throw "$what failed (exit code $code)." }
}

foreach ($tool in 'uv', 'npm') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool is not installed. See README.md." }
}

if (Test-Path $release) { Remove-Item -Recurse -Force $release }

Push-Location (Join-Path $repo 'web')
try {
    Invoke-Step 'Installing what the web screens need' { npm ci }
    Invoke-Step 'Building the web screens' { npm run build }
}
finally { Pop-Location }

Push-Location (Join-Path $repo 'server')
try {
    Invoke-Step 'Installing the server and the packaging tools' { uv sync --group package }
    Invoke-Step 'Packaging FrostByte.exe' {
        uv run --group package pyinstaller --noconfirm --clean `
            --distpath (Join-Path $release 'app') --workpath (Join-Path $release 'work') `
            packaging\FrostByte.spec
    }
}
finally { Pop-Location }

$app = Join-Path $release 'app\FrostByte'
Copy-Item (Join-Path $repo 'server\packaging\Read me.txt') $app
Copy-Item (Join-Path $repo 'LICENSE') (Join-Path $app 'LICENSE.txt')

Invoke-Step 'Zipping it up' { uv run --project (Join-Path $repo 'server') python (Join-Path $PSScriptRoot 'zip_release.py') $app $release 'FrostByte-windows.zip' }

Write-Host ''
Write-Host "Done. The zip and its checksum are in $release" -ForegroundColor Green
