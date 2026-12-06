#!/bin/sh
# Builds the packaged app on macOS or Linux, with its checksum, in release/:
#
#   sh scripts/build-release.sh
#
#   on a Mac with Apple silicon   FrostByte-mac-arm64.zip
#   on an Intel Mac               FrostByte-mac-intel.zip
#   on Linux                      FrostByte-linux-x64.tar.gz (or -arm64)
#
# Releases are built by GitHub Actions (.github/workflows/release.yml), never
# on a personal computer. This script is what that workflow runs, so it can
# also be tried locally. You need uv and Node.js, as for scripts/start.sh.
# For Windows, see scripts/build-release.ps1.

set -eu

repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
release="$repo/release"

step() {
    printf '\n== %s\n' "$1"
}

for tool in uv npm; do
    command -v "$tool" >/dev/null 2>&1 || {
        printf '%s is not installed. See README.md.\n' "$tool" >&2
        exit 1
    }
done

case "$(uname -s)-$(uname -m)" in
    Darwin-arm64) name=FrostByte-mac-arm64.zip readme="Read me (Mac).txt" ;;
    Darwin-x86_64) name=FrostByte-mac-intel.zip readme="Read me (Mac).txt" ;;
    Linux-x86_64) name=FrostByte-linux-x64.tar.gz readme="Read me (Linux).txt" ;;
    Linux-aarch64) name=FrostByte-linux-arm64.tar.gz readme="Read me (Linux).txt" ;;
    *)
        printf 'There is no FrostByte build for %s %s.\n' "$(uname -s)" "$(uname -m)" >&2
        exit 1
        ;;
esac

rm -rf "$release"

step 'Installing what the web screens need'
(cd "$repo/web" && npm ci)
step 'Building the web screens'
(cd "$repo/web" && npm run build)

step 'Installing the server and the packaging tools'
(cd "$repo/server" && uv sync --group package)
step 'Packaging FrostByte'
(cd "$repo/server" && uv run --group package pyinstaller --noconfirm --clean \
    --distpath "$release/app" --workpath "$release/work" \
    packaging/FrostByte.spec)

if [ "$(uname -s)" = Darwin ]; then
    # The zip holds a FrostByte folder with the app, the Read me and the license.
    folder="$release/pack/FrostByte"
    mkdir -p "$folder"
    ditto "$release/app/FrostByte.app" "$folder/FrostByte.app"
else
    folder="$release/app/FrostByte"
fi
cp "$repo/server/packaging/$readme" "$folder/Read me.txt"
cp "$repo/LICENSE" "$folder/LICENSE.txt"

step 'Packing it up'
uv run --project "$repo/server" python "$repo/scripts/zip_release.py" "$folder" "$release" "$name"

printf '\nDone. %s and its checksum are in %s\n' "$name" "$release"
