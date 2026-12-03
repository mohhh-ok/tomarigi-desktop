#!/bin/sh
# Shoots the concierge's report lines (docs/design/reports.md "The concierge's lines") in every state a UI check looks
# at: the Garden and the Concierge tab, 1 report with a provider and 5 without, at rest, in English, WebKit and Chromium.
# From a `NODE_ENV=development vite build` output, through tools/concierge-tab-shot.mjs (setup: tools/README.md
# "Playwright"):
#   DIST=/tmp/tomarigi-desktop/dist-dev PLAYWRIGHT=/tmp/pw/node_modules/playwright OUT=/tmp/tomarigi-desktop/report-shots \
#     sh tools/report-lines-shots.sh
# Writes <OUT>/<garden|tab>-<case>-<width>.png and each shot's log to <OUT>/<name>.log. concierge-tab-shot.mjs ends
# with rc 1 on these scenes (its measures are of the state lines), the png is written all the same
set -u
: "${DIST:?DIST=<a vite build --outDir directory> is required}"
: "${OUT:?OUT=<a directory for the shots> is required}"
export DIST OUT
export WAIT='.report-lines'
FIVE='preset=same-project&reports=5'
ONE='preset=same-project&reports=1&concierge='
here=$(dirname "$0")

shot() {
  name=$1
  shift
  env "$@" NAME="$name" node "$here/concierge-tab-shot.mjs" > "$OUT/$name.log" 2>&1
  ls "$OUT/$name"-*.png 2>/dev/null || echo "no shot: $name (see $OUT/$name.log)"
}

mkdir -p "$OUT"
for engine in webkit chromium; do
  shot "garden-reports5-$engine" ENGINE=$engine WIDTHS=340 QUERY="$FIVE"
  shot "garden-reports1-provider-$engine" ENGINE=$engine WIDTHS=340 QUERY="$ONE"
  shot "tab-reports5-$engine" ENGINE=$engine WIDTHS=340,260 QUERY="$FIVE&tab=concierge"
  shot "tab-reports1-provider-$engine" ENGINE=$engine WIDTHS=340 QUERY="$ONE&tab=concierge"
done
shot garden-reports5-rest-webkit ENGINE=webkit WIDTHS=340 REST=1 QUERY="$FIVE"
shot tab-reports5-rest-webkit ENGINE=webkit WIDTHS=340 REST=1 QUERY="$FIVE&tab=concierge"
shot garden-reports5-en-webkit ENGINE=webkit WIDTHS=340 SHOT_LANG=en QUERY="$FIVE"
shot tab-reports5-en-webkit ENGINE=webkit WIDTHS=340 SHOT_LANG=en QUERY="$FIVE&tab=concierge"
