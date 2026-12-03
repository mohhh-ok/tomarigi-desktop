#!/bin/sh
# Checks that a release binary has none of the local-dev-only reports (docs/design/reports.md "Release build"): the Rust
# side is compiled only under debug_assertions, so a release binary must not carry its skill name or its log lines.
# Usage: sh tools/release-binary-check.sh <path to the built tomarigi-desktop binary>
bin="$1"
if [ ! -f "$bin" ]; then
  echo "release-binary-check: no binary at '$bin'" >&2
  exit 2
fi
found=0
for mark in "tomarigi-report" "[reports]" "reports_link_skill" "reports_attach"; do
  if grep -a -F -q -- "$mark" "$bin"; then
    echo "release-binary-check: '$mark' is in $bin (reports must be in local dev runs only)" >&2
    found=1
  fi
done
[ "$found" = 0 ] && echo "release-binary-check: ok, none of the reports in $bin"
exit "$found"
