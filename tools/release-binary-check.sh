#!/bin/sh
# Checks that a release binary has the reports (docs/design/reports.md "In every build"): the Rust side must not be cut
# from a release build again, so the binary must carry the scheme's name, its log lines and its commands.
# Usage: sh tools/release-binary-check.sh <path to the built tomarigi-desktop binary>
bin="$1"
if [ ! -f "$bin" ]; then
  echo "release-binary-check: no binary at '$bin'" >&2
  exit 2
fi
missing=0
for mark in "tomarigi-report" "[reports]" "reports_attach" "reports_send"; do
  if ! grep -a -F -q -- "$mark" "$bin"; then
    echo "release-binary-check: '$mark' is not in $bin (reports must be in every build)" >&2
    missing=1
  fi
done
# The debug build's mock window (docs/design/reports.md "Shooting it in a report window") must not be in a release
if grep -a -F -q -- "TOMARIGI_REPORT_MOCK" "$bin"; then
  echo "release-binary-check: 'TOMARIGI_REPORT_MOCK' is in $bin (debug builds only)" >&2
  missing=1
fi
[ "$missing" = 0 ] && echo "release-binary-check: ok, the reports are in $bin"
exit "$missing"
