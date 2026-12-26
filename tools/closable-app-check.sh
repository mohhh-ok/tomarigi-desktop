#!/bin/sh
# Checks a report whose session can already be closed (docs/design/close-requests.md, F11) in the app itself, with real
# sessions in Ghostty panes made for the check. On the check machine only (tools/README.md "report-app-shot.sh", "Where it
# runs"), after its screen is free. It opens a Ghostty of its own, so no pane of another one is ever a target.
#
#   closable-app-check.sh place <host>        from the checkout: puts the app, the command, the page and this script there
#   closable-app-check.sh serve               the page the debug build loads, on $PORT (leave it running)
#   closable-app-check.sh app                 starts the app
#   closable-app-check.sh open <kind>         a Ghostty of its own whose panes run the kind named last:
#                                             claude, claude-plain, claude-chick, codex (a process of its own),
#                                             codex-daemon (as Codex starts by default), codex-shared,
#                                             codex-idle (sends no report), stay
#   closable-app-check.sh next <kind>         what the next pane runs (split with ⌘D)
#   closable-app-check.sh codex-server        the app-server codex-shared connects to (leave it running)
#   closable-app-check.sh panes               every pane of every Ghostty: the app's pid, the tty, what runs there
#   closable-app-check.sh state               the app's log of these reports, and the reports waiting
#   closable-app-check.sh shot <name>         has the app draw its report windows into $DIR/shots/<name>-….png
set -u
DIR=${CLOSABLE_DIR:-/tmp/tomarigi-desktop/closable}
SUFFIX=closable
PORT=${SHOT_PORT:-4853}
CWD=${CLOSABLE_CWD:-$HOME/Dev/tomarigi-desktop-check}
# Codex's own default when empty. An app-server older than the command may not know the newest one
CODEX_MODEL=${CLOSABLE_CODEX_MODEL:-}
CODEX_CWD=${CLOSABLE_CODEX_CWD:-$HOME/Dev/tomarigi-desktop}
APP=$DIR/tomarigi-$SUFFIX.app
SOCKET=$DIR/codex.sock
LOG=$HOME/Library/Logs/tomarigi-desktop/app-log.txt
export PATH="/opt/homebrew/bin:$PATH"

ask() {
  # $1: what to run in the background, $2: anything to do before
  echo "This is a check of a tool in a throwaway session. ${2:-}Run exactly this command with your shell tool: \`$1\` . It waits for a person and prints one JSON line when done. $3 Do nothing else: read no file, use no skill, and write no more than one short line."
}

case "${1:-}" in
  place)
    host=$2
    root=$(cd "$(dirname "$0")/.." && pwd)
    built=$root/src-tauri/target/debug
    page=${DIST:?the page, a dev-flavoured vite build}
    stage=$(mktemp -d /tmp/tomarigi-desktop/closable-stage.XXXXXX)
    mkdir -p "$stage/tomarigi-$SUFFIX.app/Contents/MacOS" "$stage/shots"
    sed -e "s/tomarigi-desktop\.shot</tomarigi-desktop.$SUFFIX</" -e "s/(shot)/($SUFFIX)/" \
      "$root/tools/report-app-shot.Info.plist" >"$stage/tomarigi-$SUFFIX.app/Contents/Info.plist"
    cp "$built/tomarigi-desktop" "$stage/tomarigi-$SUFFIX.app/Contents/MacOS/tomarigi-desktop"
    # Signed with a certificate, so that macOS keeps the permission to control the terminal over a rebuild
    codesign --force --timestamp=none -s "$(sh "$root/scripts/signing-identity.sh")" "$stage/tomarigi-$SUFFIX.app" || exit 1
    cp "$built/tomarigi-report-send" "$stage/send"
    cp "$0" "$stage/check.sh"
    cp "$root/tools/window-spaces.swift" "$stage/"
    rsync -a "$page/" "$stage/page/"
    printf '# A finished job\n\nThe job is done, and nothing is left to do.\n\n- One thing was made\n- It was checked\n' >"$stage/report.md"
    rsync -a -e 'ssh -4' "$stage/" "$host:$DIR/"
    rsync -a --delete -e "ssh -4" "$stage/page/" "$host:$DIR/page/"
    rm -r "$stage"
    ;;
  serve)
    exec python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$DIR/page"
    ;;
  app)
    # The Keychain isn't read, whose question would take every key; the window is an ordinary one
    mkdir -p "$HOME/.tomarigi/$SUFFIX"
    [ -f "$HOME/.tomarigi/$SUFFIX/settings.json" ] ||
      printf '{"windowMode":"normal","openReportsOnArrival":true,"chirps":false,"readAloud":false}\n' >"$HOME/.tomarigi/$SUFFIX/settings.json"
    # The page server gives no cache headers, so the webview could show the page of the build before
    rm -rf "$HOME/Library/Caches/net.mohtech.tomarigi-desktop.$SUFFIX/WebKit"
    exec open -n -g --env TOMARIGI_KEY_BACKEND=webview --env "TOMARIGI_SHOT_ON_FILE=$DIR/shoot" "$APP"
    ;;
  next)
    echo "$2" >"$DIR/next"
    ;;
  open)
    echo "$2" >"$DIR/next"
    exec open -n -a /Applications/Ghostty.app --args "--command=sh $DIR/check.sh pane" --window-save-state=never \
      --quit-after-last-window-closed=true --window-width=90 --window-height=24 --window-position-x=20 --window-position-y=60
    ;;
  pane)
    kind=$(cat "$DIR/next")
    echo "$(date +%T) $kind pid=$$ tty=$(tty)" >>"$DIR/opened"
    # A folder that Codex already trusts there: its question about another one would write into the user's config
    case $kind in codex*) CWD=$CODEX_CWD ;; esac
    cd "$CWD" || exit 1
    cp "$DIR/report.md" "$DIR/report-$$.md"
    send="$DIR/send --closable $DIR/report-$$.md"
    wait='Run it in the background (run_in_background), then end your turn.'
    # Nothing but the command under check runs without asking, and a subagent only where one is under check
    allowed="Bash($DIR/send:*)"
    [ "$kind" = claude-chick ] && allowed="$allowed,Task"
    set -- claude --model haiku --strict-mcp-config --setting-sources project --allowedTools "$allowed" --
    # shellcheck disable=SC2016
    poll='Keep this turn open and poll it until it prints; if it needs to run outside the sandbox, ask for that.'
    case $kind in
      claude) exec "$@" "$(ask "$send" '' "$wait")" ;;
      claude-plain) exec "$@" "$(ask "$DIR/send $DIR/report-$$.md" '' "$wait")" ;;
      claude-chick) exec "$@" "$(ask "$send" 'Do it with one subagent, not yourself: give the subagent all of this. ' "$wait")" ;;
      codex) exec codex --no-daemon ${CODEX_MODEL:+-m "$CODEX_MODEL"} "$(ask "$send" '' "$poll")" ;;
      codex-shared) exec codex ${CODEX_MODEL:+-m "$CODEX_MODEL"} --remote "unix://$SOCKET" "$(ask "$send" '' "$poll")" ;;
      codex-daemon) exec codex ${CODEX_MODEL:+-m "$CODEX_MODEL"} "$(ask "$send" "" "$poll")" ;;
      codex-idle) exec codex --no-daemon ${CODEX_MODEL:+-m "$CODEX_MODEL"} ;;
      stay) echo "This pane must stay."; exec sleep 86400 ;;
      *) echo "unknown: $kind"; exec sleep 60 ;;
    esac
    ;;
  codex-server)
    cd "$CODEX_CWD" && exec codex app-server --listen "unix://$SOCKET"
    ;;
  panes)
    # Read from the processes, not asked of Ghostty: from ssh that would bring up a permission dialog
    ps -axww -o pid=,ppid=,tty=,command= | awk '
      { pid = $1; parent[pid] = $2; tty[pid] = $3; $1 = $2 = $3 = ""; command[pid] = substr($0, 4, 110) }
      command[pid] ~ /Ghostty\.app\/Contents\/MacOS\/ghostty/ { ghostty[pid] = 1 }
      END { for (p in parent) if (parent[p] in ghostty && tty[p] != "??") print "ghostty=" parent[p], tty[p], p, command[p] }' | sort
    ;;
  state)
    grep '\[reports\]' "$LOG" | tail -"${2:-12}"
    ls -1 "$HOME/.tomarigi/$SUFFIX/reports" 2>/dev/null
    ;;
  shot)
    echo "$DIR/shots/$2" >"$DIR/shoot.new"
    mv "$DIR/shoot.new" "$DIR/shoot"
    sleep 2
    for f in "$DIR/shots/$2"-*.tiff; do
      sips -s format png "$f" --out "${f%.tiff}.png" >/dev/null && rm "$f" && echo "${f%.tiff}.png"
    done
    ;;
  *)
    sed -n '6,20p' "$0" >&2
    exit 2
    ;;
esac
