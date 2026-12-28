#!/usr/bin/env bash
# Records the pictures of the README and the user guide in docs/media, on x64 Linux or WSL.
# Usage: scripts/demo/record.sh <extension.vsix> [scene...]
# A scene is a folder of scripts/demo/scenes. Without a name, all of them are recorded, $DEMO_JOBS at a time.
# Tools are downloaded once into $DEMO_CACHE, with pinned versions and checksums. Nothing is installed system-wide.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
CACHE=${DEMO_CACHE:-$HOME/.cache/sap-hana-demo}
VSIX=$(realpath "${1:?usage: record.sh <extension.vsix> [scene...]}")
shift
OUT=$(realpath -m "${DEMO_OUT:-$HERE/../../docs/media}")
# A GIF counts in hundredths of a second: at 25 frames per second, all of them last the same time
FPS=25
# A lower quality leaves traces of closed lists and old captions on the dark background
QUALITY=${DEMO_QUALITY:-100}
WIDTH=${DEMO_WIDTH:-1920}

SCENES=("$@")
[ $# -gt 0 ] || SCENES=($(ls "$HERE/scenes"))
for scene in "${SCENES[@]}"; do
  [ -f "$HERE/scenes/$scene/scene.mjs" ] || { echo "No scene $scene. There are:" $(ls "$HERE/scenes") >&2; exit 1; }
done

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

RUN=$(mktemp -d)
trap 'rm -rf "$RUN"' EXIT

# The npm packages live in the cache, so the checkout stays clean. They are installed again when the lock file changes.
APP=$CACHE/app
mkdir -p "$APP"
if ! cmp -s "$HERE/package-lock.json" "$APP/installed.json"; then
  cp "$HERE/package.json" "$HERE/package-lock.json" "$APP/"
  (cd "$APP" && npm ci --no-audit --no-fund --silent && npx playwright install chromium-headless-shell)
  cp "$HERE/package-lock.json" "$APP/installed.json"
fi
# The same paths as in the checkout: the scenes use the compiled stand-ins of the tests
DEMO=$RUN/scripts/demo
mkdir -p "$DEMO"
cp -r "$HERE/record.mjs" "$HERE/scenes" "$DEMO/"
ln -s "$APP/node_modules" "$DEMO/node_modules"
ln -s "$(realpath "$HERE/../../out")" "$RUN/out"

CODE_SERVER=$CACHE/tools/code-server-$CODE_SERVER_VERSION/bin/code-server
GIFSKI=$CACHE/tools/gifski-$GIFSKI_VERSION/gifski
mkdir -p "$RUN/home" "$OUT"
printf 'auth: none\ncert: false\n' > "$RUN/config.yaml"
HOME=$RUN/home "$CODE_SERVER" --config "$RUN/config.yaml" --user-data-dir "$RUN/install" \
  --extensions-dir "$RUN/extensions" --install-extension "$VSIX" > /dev/null

# record <scene>: a server, a profile and a workspace of its own for every scene
record() (
  scene=$1 dir=$RUN/run/$1 server=
  trap '[ -z "$server" ] || { kill "$server" && wait "$server"; } 2>/dev/null || true' EXIT
  mkdir -p "$dir/user/User" "$dir/home" "$dir/frames"
  cp "$HERE/settings.json" "$HERE/keybindings.json" "$dir/user/User/"
  cp -r "$RUN/extensions" "$dir/extensions"
  if [ -f "$HERE/scenes/$scene/database.cjs" ]; then
    for driver in "$dir"/extensions/*/node_modules/hdb/index.js; do
      echo "module.exports = require('$DEMO/scenes/$scene/database.cjs');" > "$driver"
    done
  fi
  cp -r "$HERE/scenes/$scene/workspace" "$dir/shop"
  port=$(node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
  HOME=$dir/home "$CODE_SERVER" --config "$RUN/config.yaml" --user-data-dir "$dir/user" --extensions-dir "$dir/extensions" \
    --bind-addr "127.0.0.1:$port" --disable-telemetry --disable-update-check --disable-workspace-trust \
    --disable-getting-started-override "$dir/shop" > "$dir/server.log" 2>&1 &
  server=$!
  node "$DEMO/record.mjs" "$scene" "http://127.0.0.1:$port/?folder=$dir/shop" "$dir/frames" "$FPS" \
    || { tail -20 "$dir/server.log"; exit 1; }
  frames=("$dir"/frames/*.png)
  if [ ${#frames[@]} -eq 1 ]; then
    out=$OUT/$scene.png
    cp "${frames[0]}" "$out"
  else
    out=$OUT/$scene.gif
    "$GIFSKI" --quiet --fps "$FPS" --width "$WIDTH" --quality "$QUALITY" -o "$out" "${frames[@]}"
  fi
  echo "$scene: $(du -h --apparent-size "$out" | cut -f1) $out"
)

failed=0
for scene in "${SCENES[@]}"; do
  while [ "$(jobs -rp | wc -l)" -ge "${DEMO_JOBS:-3}" ]; do wait -n || failed=1; done
  record "$scene" &
done
while [ -n "$(jobs -p)" ]; do wait -n || failed=1; done
exit $failed
