#!/bin/sh
# Builds tools/ui-drive.swift as a small app (UIDrive.app) on the check machine, and runs it.
# A tool started from ssh is not its own responsible process, so the Accessibility permission given to it would not
# count; an app opened by `open` is, so the permission is given once to UIDrive.app (System Settings > Privacy &
# Security > Device Control and Data Access on macOS 27). Building it again changes its signature, so the permission
# has to be given again: build only when ui-drive.swift changes.
#
#   sh tools/ui-drive-build.sh build        builds ~/check-tools/UIDrive.app
#   sh tools/ui-drive-build.sh run <args>   runs it with ui-drive.swift's arguments, printing what it prints
#   sh tools/ui-drive-build.sh run --on <pid> click|drag|key <args>
#   sh tools/ui-drive-build.sh menu-icon <pid> <log>   presses its menu bar icon, whose place it writes to its log
#
# A press or a key is sent only to the process named: tools/ui-target.swift looks right before it goes, and when another
# app's window or menu would take it nothing is sent and the exit status is 1. One at a time: a second run while one is
# still going sends nothing either, so read what a press did before the next.
set -eu

APP="${UI_DRIVE_APP:-$HOME/check-tools/UIDrive.app}"
TARGET=$(dirname "$APP")/ui-target
here=$(cd "$(dirname "$0")" && pwd)

fail() {
  echo "ui-drive: $1" >&2
  exit "${2:-1}"
}

number() {
  case "$1" in '' | *[!0-9]*) return 1 ;; esac
}

drive() {
  out=$(mktemp "${TMPDIR:-/tmp}/ui-drive-out.XXXXXX")
  err=$(mktemp "${TMPDIR:-/tmp}/ui-drive-err.XXXXXX")
  # -g: opened without coming to the front, so the app in front (the one a key goes to) stays as it was
  open -g -n -W --stdout "$out" --stderr "$err" "$APP" --args "$@"
  cat "$out"
  cat "$err" >&2
  rm -f "$out" "$err"
}

# Holds what is sent to one at a time, and has ui-target ready
begin() {
  lock=$(dirname "$APP")/ui-drive.lock
  if ! mkdir "$lock" 2>/dev/null; then
    holder=$(cat "$lock/pid" 2>/dev/null || true)
    # Left by a run that was killed
    if number "$holder" && ! kill -0 "$holder" 2>/dev/null; then
      rm -f "$lock/pid"
    else
      fail "another press or key is still being sent (pid ${holder:-?}); nothing sent"
    fi
  fi
  echo $$ >"$lock/pid"
  trap 'rm -f "$lock/pid"; rmdir "$lock" 2>/dev/null || true' EXIT
  if [ ! -x "$TARGET" ] || [ "$here/ui-target.swift" -nt "$TARGET" ]; then
    swiftc -O "$here/ui-target.swift" -o "$TARGET"
  fi
}

case "${1:-}" in
build)
  mkdir -p "$APP/Contents/MacOS"
  swiftc -O "$here/ui-drive.swift" -o "$APP/Contents/MacOS/ui-drive"
  cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>net.mohtech.tomarigi-desktop.ui-drive</string>
  <key>CFBundleName</key><string>UIDrive</string>
  <key>CFBundleExecutable</key><string>ui-drive</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
PLIST
  codesign --force --sign - "$APP"
  echo "built $APP"
  ;;
run)
  shift
  on=
  if [ "${1:-}" = --on ]; then
    on=${2:-}
    number "$on" || fail "--on needs the pid of the process the press or key is for; nothing sent" 2
    shift 2
  fi
  case "${1:-}" in
  click | drag | key)
    [ -n "$on" ] || fail "say whose it is: run --on <pid> $1 …; nothing sent" 2
    begin
    case "$1" in
    click) "$TARGET" point "$on" "${2:-}" "${3:-}" || fail "nothing sent" ;;
    drag) "$TARGET" point "$on" "${2:-}" "${3:-}" "${4:-}" "${5:-}" || fail "nothing sent" ;;
    key) "$TARGET" key "$on" || fail "nothing sent" ;;
    esac
    ;;
  esac
  drive "$@"
  # macOS goes on holding the modifiers of a key sent this way, and a press with one is another press: with ⌘ held an
  # icon on the menu bar is moved, not opened. The ⌘ key alone, let go, ends it, and does nothing in any app
  if [ "${1:-}" = key ] && [ -n "${3:-}" ]; then drive key 55 >/dev/null; fi
  ;;
menu-icon)
  pid=${2:-}
  log=${3:-}
  number "$pid" && [ -f "$log" ] || fail "usage: menu-icon <pid> <log>" 2
  begin
  # No list of windows has a menu bar icon or its owner, so its app writes the place, again each time it moves
  at=$(sed -n "s/.*\[menu\] icon of $pid at x=\([0-9]*\) y=\([0-9]*\)$/\1 \2/p" "$log" | tail -1)
  [ -n "$at" ] || fail "$log has no place of pid $pid's icon; nothing sent"
  "$TARGET" bar "${at% *}" "${at#* }" || fail "nothing sent"
  before=$("$TARGET" above)
  drive click "${at% *}" "${at#* }"
  tries=0
  while [ "$tries" -lt 10 ]; do
    "$TARGET" menu "$pid" 2>/dev/null && exit 0
    tries=$((tries + 1))
    sleep 0.2
  done
  # The tooltip its own icon shows under the pointer is nothing to close either, and Esc would go to the app in front
  opened=$("$TARGET" above | grep -vxF -- "$before" | grep -v "^a window of .* pid=$pid (" || true)
  # With nothing opened there is nothing to close, and Esc would go to whatever app is in front
  [ -n "$opened" ] || fail "pressed x=${at% *} y=${at#* }: pid $pid's menu isn't open, and nothing else opened"
  echo "ui-drive: pressed x=${at% *} y=${at#* }, and this opened instead of pid $pid's menu:" >&2
  echo "$opened" >&2
  drive key 53
  left=$("$TARGET" above | grep -vxF -- "$before" || true)
  [ -z "$left" ] || fail "sent Esc, and it is still open"
  fail "sent Esc, which closed it"
  ;;
*)
  echo "usage: $0 build | run [--on <pid>] <ui-drive arguments> | menu-icon <pid> <log>" >&2
  exit 2
  ;;
esac
