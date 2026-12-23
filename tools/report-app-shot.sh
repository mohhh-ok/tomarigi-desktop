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
# Another worktree shooting at the same time takes its own (SHOT_PORT, SHOT_TARGET, SHOT_SUFFIX): the build's dev URL
# has the port, and a build with the same identifier hands its launch over to the one running (single instance)
target=${SHOT_TARGET:-/tmp/tomarigi-desktop/target-shot}
port=${SHOT_PORT:-4843}
suffix=${SHOT_SUFFIX:-shot}
config="{\"productName\":\"tomarigi-desktop ($suffix)\",\"identifier\":\"net.mohtech.tomarigi-desktop.$suffix\",\"build\":{\"devUrl\":\"http://localhost:$port\"}}"
# The wrapped app `run` makes, and the build's own data folder
app=/tmp/tomarigi-desktop/$suffix-app/tomarigi-$suffix.app
data=$HOME/.tomarigi/$suffix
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
    out="${SHOT_DIR:-/tmp/tomarigi-desktop}/report-app-$name.png"
    mkdir -p "$(dirname "$out")"
    if ! curl -s -o /dev/null "http://localhost:$port/"; then
      echo "report-app-shot: no dev server on $port (run: sh tools/report-app-shot.sh serve)" >&2
      exit 2
    fi
    # SHOT_LANG (en, ja…): the web view's navigator.language follows the app's AppleLanguages, given as arguments
    if [ -n "${SHOT_LANG:-}" ]; then
      set -- -AppleLanguages "($SHOT_LANG)"
    else
      set --
    fi
    TOMARIGI_REPORT_MOCK="$query" TOMARIGI_REPORT_MOCK_SIZE="$size" "$target/debug/tomarigi-desktop" "$@" >/dev/null 2>&1 &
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
  places)
    # For the other tools: the wrapped app and the data folder, a line each
    printf '%s\n%s\n' "$app" "$data"
    ;;
  wrap | run)
    # The built app, or for `wrap` the binary given, without the mock: it handles the reports in its own data folder
    # (R21's checks with real reports).
    # Wrapped as an app (Info.plist beside this script), so tools that work on apps find it by its identifier
    # The bundle's identifier is the build's (SHOT_SUFFIX), so a check with its own suffix gets its own app and permissions
    mkdir -p "$app/Contents/MacOS"
    sed -e "s/tomarigi-desktop\.shot</tomarigi-desktop.$suffix</" -e "s/(shot)/($suffix)/" \
      "$root/tools/report-app-shot.Info.plist" >"$app/Contents/Info.plist"
    built="$target/debug/tomarigi-desktop"
    [ "$1" = wrap ] && built="${2:-$built}"
    cp "$built" "$app/Contents/MacOS/tomarigi-desktop" || exit 1
    [ "$1" = wrap ] && exit 0
    # Opened through Launch Services (a bare exec isn't seen as an app); -W waits until it quits
    exec open -W -n "$app"
    ;;
  send-build)
    # The real command, sending to this build's reports folder (report-send reads the identifier when it is built)
    cd "$root" && TOMARIGI_IDENTIFIER="net.mohtech.tomarigi-desktop.$suffix" CARGO_TARGET_DIR="$target" \
      cargo build --manifest-path src-tauri/Cargo.toml -p tomarigi-report-send
    ;;
  send)
    # From a folder of the session's name, with a made-up Codex thread id that no session has, so the report has no
    # bird and is named by its folder (R3). Waits for the user's comments as an agent's command does: run it in the
    # background; it prints the result
    session="$2"
    file=$(cd "$(dirname "$3")" && pwd)/$(basename "$3")
    dir="/tmp/tomarigi-desktop/report-sessions/$session"
    mkdir -p "$dir"
    thread=$(uuidgen | tr 'A-Z' 'a-z')
    cd "$dir" && exec env -u CLAUDE_CODE_SESSION_ID -u CODEX_SANDBOX CODEX_THREAD_ID="$thread" "$target/debug/tomarigi-report-send" "$file"
    ;;
  *)
    echo "usage: sh tools/report-app-shot.sh build | serve | shot <name> <WxH> <query> | wrap [binary] | run | places | send-build | send <session> <file.md>" >&2
    exit 2
    ;;
esac
