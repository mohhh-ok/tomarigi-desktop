#!/bin/sh
# Presses the real green button of a report window opened by a click, and prints where the window is after each step
# (docs/design/reports.md "Full screen"). On the check machine only, unlocked, after `report-app-shot.sh build`,
# `send-build` and `wrap`. See tools/README.md "report-fullscreen-check.sh".
#   sh tools/report-fullscreen-check.sh start floating    # or start normal: the window mode
#   sh tools/report-fullscreen-check.sh green | leave | desktop | line | close | next | quit
set -u
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root" || exit 1
SHOT_SUFFIX=${SHOT_SUFFIX:-shot}
export SHOT_SUFFIX
app=$(sh tools/report-app-shot.sh places | sed -n 1p)
data=$(sh tools/report-app-shot.sh places | sed -n 2p)
work=/tmp/tomarigi-desktop/report-fullscreen-$SHOT_SUFFIX
mkdir -p "$work" "$data"

pid() { pgrep -f "$app/Contents/MacOS"; }
drive() { sh tools/ui-drive-build.sh run "$@"; }
send() {
  printf '# Full screen check\n\nNothing to answer.\n' >"$work/report.md"
  nohup sh tools/report-app-shot.sh send "$1" "$work/report.md" >"$work/$1.log" 2>&1 &
  sleep 5
  touch "$work/open"
}

case "${1:-}" in
  start)
    # Its own settings file, so the mode is the one asked for and reports wait for a click
    printf '{ "windowMode": "%s", "openReportsOnArrival": false, "chirps": false, "readAloud": false }\n' "${2:-floating}" >"$data/settings.json"
    open -n --env TOMARIGI_KEY_BACKEND=webview --env TOMARIGI_OPEN_ON_FILE="$work/open" "$app"
    sleep 8
    send full-one
    ;;
  green)
    # 40 points right of the close button
    at=$(drive ax "$(pid)" | sed -n 's/^close x=\([0-9]*\) y=\([0-9]*\)$/\1 \2/p')
    [ -n "$at" ] || { echo "report-fullscreen-check: no window" >&2; exit 1; }
    drive --on "$(pid)" click $((${at% *} + 40)) "${at#* }"
    ;;
  leave) drive --on "$(pid)" key 3 cmd+ctrl ;;
  desktop) open -a Finder "$HOME" ;;
  line) touch "$work/open" ;;
  close) drive --on "$(pid)" key 13 cmd ;;
  next) send full-two ;;
  quit)
    pkill -f "$app/Contents/MacOS"
    exit 0
    ;;
  *)
    sed -n '5,6p' "$0" >&2
    exit 2
    ;;
esac
sleep 4
swift tools/window-spaces.swift "$(pid)" order | grep '^order'
