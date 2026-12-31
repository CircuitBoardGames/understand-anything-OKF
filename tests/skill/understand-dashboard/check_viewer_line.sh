#!/usr/bin/env bash
# Runs the viewer block of understand-dashboard/SKILL.md as it stands, under the npm of the box that uses
# the skill, and asks the viewer for its page and its graph. It downloads the release from GitHub.
# Usage: check_viewer_line.sh <npm version>
set -euo pipefail
npm_version="$1"
repo="$(cd "$(dirname "$0")/../../.." && pwd -P)"
dir="$(mktemp -d)"
viewer=
trap '[ -z "$viewer" ] || { kill -- "-$viewer"; wait "$viewer"; } 2>/dev/null || true; rm -rf "$dir" || true' EXIT

npm install --silent --no-audit --no-fund --prefix "$dir/npm" "npm@$npm_version"
mkdir -p "$dir/project/.ua"
cp "$repo/tests/skill/understand-dashboard/minimal-graph.json" "$dir/project/.ua/knowledge-graph.json"

# The one fenced block that sets VIEWER_URL.
awk '/^ *```/ { if (inside && block ~ /VIEWER_URL=/) printf "%s", block; inside = !inside; block = ""; next }
     inside { block = block $0 "\n" }' "$repo/understand-anything-plugin/skills/understand-dashboard/SKILL.md" > "$dir/viewer.sh"
[ "$(grep -c '^ *npx ' "$dir/viewer.sh")" = 1 ] || { echo "no single npx line in the viewer block"; exit 1; }

cd "$dir/project"
export PATH="$dir/npm/node_modules/.bin:$PATH" PLUGIN_ROOT="$repo/understand-anything-plugin" PROJECT_DIR="$dir/project"
[ "$(npx --version)" = "$npm_version" ] || { echo "npx is $(npx --version), not $npm_version"; exit 1; }
setsid bash "$dir/viewer.sh" > "$dir/log" 2>&1 &
viewer=$!

url=
for _ in $(seq 120); do
  url="$(sed -n 's/.*Dashboard URL: *\(http[^ ]*\).*/\1/p' "$dir/log")"
  [ -z "$url" ] || break
  kill -0 "$viewer" 2>/dev/null || break
  sleep 1
done
cat "$dir/log"
[ -n "$url" ] || { echo "the viewer did not start under npm $npm_version"; exit 1; }
curl -fsS "$url" | grep -qi '<html'
curl -fsS "${url/\?/knowledge-graph.json?}" | grep -q 'alpha\.ts'
echo "the viewer serves its page and the graph under npm $npm_version"
