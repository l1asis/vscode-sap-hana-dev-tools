#!/usr/bin/env bash
# Records docs/media/demo.gif on x64 Linux or WSL. Usage: scripts/demo/record.sh <extension.vsix> [output.gif]
# Tools are downloaded once into $DEMO_CACHE, with pinned versions and checksums. Nothing is installed system-wide.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
CACHE=${DEMO_CACHE:-$HOME/.cache/sap-hana-demo}
VSIX=$(realpath "${1:?usage: record.sh <extension.vsix> [output.gif]}")
OUT=$(realpath -m "${2:-$HERE/../../docs/media/demo.gif}")
FPS=12
WIDTH=${DEMO_WIDTH:-1200}

NODE_VERSION=26.15.0
NODE_SHA=8cca2e7a67e8e7d21ba7929638b18c5ad1c77a3229c1105b687dd1522b7c3fc6
CODE_SERVER_VERSION=4.150.0
CODE_SERVER_SHA=d3f85e164e984c41c763fe15583a3c12644849fa353f10a04c48e96a5a4ff210
GIFSKI_VERSION=1.34.0
GIFSKI_SHA=b9b6591aa163123d737353d9c8581efdf3234d28eeaa45329b31da905cd5a996

# fetch <name-version> <url> <sha256> <tar options...>: unpacks into $CACHE/tools/<name-version>
fetch() {
  local dir=$CACHE/tools/$1 url=$2 sha=$3 file
  shift 3
  [ -d "$dir" ] && return
  file=$CACHE/dl/$(basename "$url")
  mkdir -p "$CACHE/dl" "$dir.tmp"
  [ -f "$file" ] || curl -fL --progress-bar -o "$file" "$url"
  echo "$sha  $file" | sha256sum -c --quiet || { rm -f "$file"; return 1; }
  tar xf "$file" -C "$dir.tmp" "$@"
  mv "$dir.tmp" "$dir"
}

fetch "node-$NODE_VERSION" "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-x64.tar.xz" \
  "$NODE_SHA" --strip-components=1
fetch "code-server-$CODE_SERVER_VERSION" \
  "https://github.com/coder/code-server/releases/download/v$CODE_SERVER_VERSION/code-server-$CODE_SERVER_VERSION-linux-amd64.tar.gz" \
  "$CODE_SERVER_SHA" --strip-components=1
fetch "gifski-$GIFSKI_VERSION" "https://github.com/ImageOptim/gifski/releases/download/$GIFSKI_VERSION/gifski-$GIFSKI_VERSION.tar.xz" \
  "$GIFSKI_SHA" --warning=no-unknown-keyword --strip-components=1 linux/gifski

export PATH=$CACHE/tools/node-$NODE_VERSION/bin:$PATH
export PLAYWRIGHT_BROWSERS_PATH=$CACHE/browsers

# The npm packages live in the cache too, so the checkout stays clean.
APP=$CACHE/app
mkdir -p "$APP"
cp "$HERE/package.json" "$HERE/package-lock.json" "$HERE/record.mjs" "$APP/"
(cd "$APP" && npm ci --no-audit --no-fund --silent && npx playwright install chromium-headless-shell)

# A fresh profile and workspace for every run
RUN=$(mktemp -d)
SERVER=
cleanup() {
  [ -n "$SERVER" ] && kill "$SERVER" 2>/dev/null && wait "$SERVER" 2>/dev/null
  rm -rf "$RUN"
}
trap cleanup EXIT
mkdir -p "$RUN/user/User" "$RUN/extensions" "$RUN/frames" "$RUN/home"
cp "$HERE/settings.json" "$HERE/keybindings.json" "$RUN/user/User/"
cp -r "$HERE/workspace" "$RUN/shop"
printf 'auth: none\ncert: false\n' > "$RUN/config.yaml"

PORT=$(node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
CODE_SERVER=$CACHE/tools/code-server-$CODE_SERVER_VERSION/bin/code-server
ARGS=(--config "$RUN/config.yaml" --user-data-dir "$RUN/user" --extensions-dir "$RUN/extensions")
HOME=$RUN/home "$CODE_SERVER" "${ARGS[@]}" --install-extension "$VSIX"
HOME=$RUN/home "$CODE_SERVER" "${ARGS[@]}" --bind-addr "127.0.0.1:$PORT" --disable-telemetry --disable-update-check \
  --disable-workspace-trust --disable-getting-started-override "$RUN/shop" > "$RUN/server.log" 2>&1 &
SERVER=$!

DEMO_DEBUG=${DEMO_DEBUG:-} node "$APP/record.mjs" "http://127.0.0.1:$PORT/?folder=$RUN/shop" "$RUN/frames" "$FPS" \
  || { tail -20 "$RUN/server.log"; exit 1; }

mkdir -p "$(dirname "$OUT")"
"$CACHE/tools/gifski-$GIFSKI_VERSION/gifski" --quiet --fps "$FPS" --width "$WIDTH" --quality "${DEMO_QUALITY:-90}" \
  -o "$OUT" "$RUN"/frames/*.png
ls -lh "$OUT"
