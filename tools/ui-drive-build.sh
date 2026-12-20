#!/bin/sh
# Builds tools/ui-drive.swift as a small app (UIDrive.app) on the check machine, and runs it.
# A tool started from ssh is not its own responsible process, so the Accessibility permission given to it would not
# count; an app opened by `open` is, so the permission is given once to UIDrive.app (System Settings > Privacy &
# Security > Device Control and Data Access on macOS 27). Building it again changes its signature, so the permission
# has to be given again: build only when ui-drive.swift changes.
#
#   sh tools/ui-drive-build.sh build        builds ~/check-tools/UIDrive.app
#   sh tools/ui-drive-build.sh run <args>   runs it with ui-drive.swift's arguments, printing what it prints
set -eu

APP="${UI_DRIVE_APP:-$HOME/check-tools/UIDrive.app}"
here=$(cd "$(dirname "$0")" && pwd)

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
  out=$(mktemp -t ui-drive-out)
  err=$(mktemp -t ui-drive-err)
  # -g: opened without coming to the front, so the app in front (the one a key goes to) stays as it was
  open -g -n -W --stdout "$out" --stderr "$err" "$APP" --args "$@"
  cat "$out"
  cat "$err" >&2
  rm -f "$out" "$err"
  ;;
*)
  echo "usage: $0 build | run <ui-drive arguments>" >&2
  exit 2
  ;;
esac
