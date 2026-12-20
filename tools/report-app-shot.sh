#!/bin/sh
# Shoots the report window's mock in a report window of the app itself (Tauri's web view), not in a browser
# (docs/design/reports.md "Shooting it in a report window"). Runs beside the user's own dev run: its own identifier,
# dev server port and Cargo target folder. See tools/README.md "report-app-shot.sh".
#
#   sh tools/report-app-shot.sh build                       # build the app once (later runs rebuild what changed)
#   sh tools/report-app-shot.sh serve                       # the worktree's dev server on 4843 (leave it running)
#   sh tools/report-app-shot.sh shot <name> <WxH> <query>   # e.g. shot list 1200x720 'mockList=sample,gallery,withdrawn'
#
# A shot goes to /tmp/tomarigi-desktop/report-app-<name>.png
set -u
root=$(cd "$(dirname "$0")/.." && pwd)
target=/tmp/tomarigi-desktop/target-shot
port=4843
config="{\"productName\":\"tomarigi-desktop (shot)\",\"identifier\":\"net.mohtech.tomarigi-desktop.shot\",\"build\":{\"devUrl\":\"http://localhost:$port\"}}"
mkdir -p /tmp/tomarigi-desktop

case "${1:-}" in
  build)
    cd "$root" && TAURI_CONFIG="$config" CARGO_TARGET_DIR="$target" cargo build --manifest-path src-tauri/Cargo.toml
    ;;
  serve)
    cd "$root" && exec bunx vite --port "$port" --strictPort
    ;;
  shot)
    name="$2"
    size="$3"
    query="$4"
    out="/tmp/tomarigi-desktop/report-app-$name.png"
    if ! curl -s -o /dev/null "http://localhost:$port/"; then
      echo "report-app-shot: no dev server on $port (run: sh tools/report-app-shot.sh serve)" >&2
      exit 2
    fi
    TOMARIGI_REPORT_MOCK="$query" TOMARIGI_REPORT_MOCK_SIZE="$size" "$target/debug/tomarigi-desktop" >/dev/null 2>&1 &
    pid=$!
    number=""
    tries=0
    while [ -z "$number" ] && [ "$tries" -lt 40 ]; do
      sleep 0.5
      tries=$((tries + 1))
      number=$(swift "$root/tools/window-number.swift" "$pid" " — " 2>/dev/null || true)
    done
    if [ -z "$number" ]; then
      echo "report-app-shot: no report window from pid $pid" >&2
      kill "$pid" 2>/dev/null
      exit 1
    fi
    # The page's fonts and layout settle after the window shows
    sleep "${SHOT_WAIT:-3}"
    screencapture -x -o -l "$number" "$out"
    kill "$pid" 2>/dev/null
    echo "report-app-shot: $out"
    ;;
  *)
    echo "usage: sh tools/report-app-shot.sh build | serve | shot <name> <WxH> <query>" >&2
    exit 2
    ;;
esac
