#!/bin/sh
# Builds the .app for verification (identifier .verify). BYOK keys live in the Keychain, so to avoid being asked for
# Keychain permission after every rebuild, sign with the local Apple Development certificate (docs/design/byok-api-keys.md "BYOK API keys").
# The identity is chosen by scripts/signing-identity.sh (APPLE_SIGNING_IDENTITY, or the first Apple Development
# certificate in the Keychain), the same as dev's cargo runner (scripts/dev-runner.sh)
APPLE_SIGNING_IDENTITY=$(sh "$(dirname "$0")/signing-identity.sh")
if [ -z "$APPLE_SIGNING_IDENTITY" ]; then
  echo "build-verify: no Apple Development signing certificate found, building unsigned (Keychain permission will be asked every time)" >&2
else
  export APPLE_SIGNING_IDENTITY
fi
# The report command and the skill are bundled as in a release (tauri[.hatobumi].bundle.conf.json), with the program built for
# the verify build's own reports folder (docs/design/reports.md "In every build")
if [ "$1" = "--app" ] && [ "$2" = "hatobumi" ]; then
  shift 2
  exec tauri build --debug --config src-tauri/tauri.hatobumi.conf.json --config src-tauri/tauri.hatobumi.verify.conf.json --config src-tauri/tauri.hatobumi.bundle.conf.json \
    --config '{"build":{"beforeBuildCommand":"bun scripts/build-report-send.ts --identifier net.mohtech.hatobumi.verify && bun scripts/build-skill.ts && bun run build:hatobumi"}}' "$@"
fi
exec tauri build --debug --config src-tauri/tauri.verify.conf.json --config src-tauri/tauri.bundle.conf.json \
  --config '{"build":{"beforeBuildCommand":"bun scripts/build-report-send.ts --identifier net.mohtech.tomarigi-desktop.verify && bun run build"}}' "$@"
