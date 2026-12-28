#!/bin/sh
# Checks that a built bundle has the report command and the skill, and that the command runs with no bun or Node on the
# PATH (docs/design/reports.md "The release build (RB7) and CI"). Run by release.yml after each build.
# BUNDLE_APP=hatobumi checks Hatobumi's (docs/design/reports-app.md "Updates and the release (A12)"); without it Tomarigi's
# Usage:
#   sh tools/bundle-check.sh macos <path to the .app> [<architectures lipo must list, e.g. "x86_64 arm64">]
#   sh tools/bundle-check.sh deb <path to the .deb>
#   sh tools/bundle-check.sh appimage <path to the .AppImage>
#   sh tools/bundle-check.sh windows <folder the NSIS installer installed into>
kind="$1"
target="$2"
failed=0
case "${BUNDLE_APP:-tomarigi}" in
  tomarigi) command=tomarigi-report-send lib=tomarigi-desktop binary=tomarigi-desktop receiver= ;;
  hatobumi) command=hatobumi-report-send lib=Hatobumi binary=hatobumi receiver=hatobumi ;;
  *) echo "bundle-check: no app '$BUNDLE_APP'" >&2; exit 2 ;;
esac
fail() {
  echo "bundle-check: $*" >&2
  failed=1
}
need() {
  [ -e "$1" ] || fail "missing: $1"
}

# The program prints the usage error as JSON when run with no report; a minimal PATH has neither bun nor node
runs_bare() {
  out=$(env -i SYSTEMROOT="${SYSTEMROOT:-}" PATH=/usr/bin:/bin "$@" 2>&1)
  case "$out" in
    *'"reason":"usage"'*) echo "bundle-check: runs with no bun or Node: $*" ;;
    *) fail "'$*' printed: $out" ;;
  esac
}

# skill folder, program
check() {
  need "$1/SKILL.md"
  need "$1/send"
  need "$1/tomarigi-app.json"
  need "$2"
  # The reports would go to the other app with its skill
  named=$(sed -n 's/.*"receiver": "\([a-z]*\)".*/\1/p' "$1/tomarigi-app.json")
  [ "$named" = "$receiver" ] || fail "$1 is the skill of '$named', not of '$receiver'"
  if [ -e "$2" ]; then runs_bare "$2"; fi
}

case "$kind" in
  macos)
    skill="$target/Contents/Resources/skills/tomarigi-report"
    program="$target/Contents/MacOS/$command"
    check "$skill" "$program"
    # The skill's own script finds the program inside the .app, as an agent runs it through the link
    [ -e "$skill/send" ] && runs_bare sh "$skill/send"
    if [ -n "$3" ] && [ -e "$program" ]; then
      archs=$(lipo -archs "$program")
      for arch in $3; do
        case " $archs " in
          *" $arch "*) ;;
          *) fail "$program has '$archs', not $arch" ;;
        esac
      done
    fi
    ;;
  deb)
    # Tauri writes the paths in data.tar without the "./" that dpkg-deb's own packages have, so compare without it
    listing=$(dpkg -c "$target" | awk '{ sub(/^\.\//, "", $NF); print $NF }')
    for path in "usr/bin/$command" "usr/lib/$lib/skills/tomarigi-report/SKILL.md"; do
      echo "$listing" | grep -q -x -F "$path" || fail "$target doesn't list $path"
    done
    dir=$(mktemp -d)
    dpkg-deb -x "$target" "$dir"
    check "$dir/usr/lib/$lib/skills/tomarigi-report" "$dir/usr/bin/$command"
    rm -rf "$dir"
    ;;
  appimage)
    dir=$(mktemp -d)
    abs=$(cd "$(dirname "$target")" && pwd)/$(basename "$target")
    chmod +x "$abs"
    (cd "$dir" && "$abs" --appimage-extract >/dev/null)
    check "$dir/squashfs-root/usr/lib/$lib/skills/tomarigi-report" "$dir/squashfs-root/usr/bin/$command"
    rm -rf "$dir"
    ;;
  windows)
    # The app copies the skill with the program as send.exe (report_skill.rs), from beside the app's own exe
    check "$target/skills/tomarigi-report" "$target/$command.exe"
    need "$target/$binary.exe"
    ;;
  *)
    echo "usage: sh tools/bundle-check.sh macos|deb|appimage|windows <bundle> [architectures]" >&2
    exit 2
    ;;
esac
[ "$failed" = 0 ] && echo "bundle-check: ok, $kind bundle $target has the report command and the skill"
exit "$failed"
