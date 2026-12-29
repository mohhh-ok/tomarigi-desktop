# Release

Pushing a `v*` tag runs `.github/workflows/release.yml`. A first job (`prep`) creates a draft GitHub Release. Then, at the same time, one job builds a universal (Apple Silicon + Intel) .app and .dmg, signs them with the Developer ID certificate, and notarizes them, and two others build the Windows installer (NSIS `.exe`, unsigned) and the Linux packages (`.deb`, `.AppImage`); all three attach theirs to the draft ("How the jobs are laid out" below). Each of the three runs twice, for Tomarigi and for Hatobumi ("The two apps" below). Each job also attaches the updater bundles with their signatures, and a copy of its download under a name without the version (`Tomarigi-macOS.dmg`, `Tomarigi-Windows-setup.exe`, `Tomarigi-Linux.deb`, `Tomarigi-Linux.AppImage`, `Tomarigi-VSCode.vsix`), which the download page links to (docs/design/download-page.md "Download page"); Hatobumi has the first four under its own name. When all are done, a last job (`updater-json`) writes `latest.json` and `latest-hatobumi.json` for every platform onto the draft ("The updater key" below). Publish the draft by hand after checking it; the app's updater only sees a release once it is published (docs/design/updates.md "Updates").

## The two apps

One tag releases both apps, with one version, on one GitHub Release (docs/design/reports-app.md "Updates and the release (A12)"). `prep` outputs a row for each app, and the macOS, Windows and Linux jobs are a `matrix` over the rows, so the six builds run side by side and one that fails doesn't stop the others.

| | Tomarigi | Hatobumi |
| --- | --- | --- |
| `--config` files, on top of `tauri.conf.json` | `tauri.bundle.conf.json` | `tauri.hatobumi.conf.json`, `tauri.hatobumi.bundle.conf.json` |
| Bundles' names | `tomarigi-desktop_<version>_…` | `Hatobumi_<version>_…` |
| Fixed names | `Tomarigi-macOS.dmg` and so on, with `Tomarigi-VSCode.vsix` | `Hatobumi-macOS.dmg`, `Hatobumi-Windows-setup.exe`, `Hatobumi-Linux.deb`, `Hatobumi-Linux.AppImage` |
| The updater reads | `latest.json` | `latest-hatobumi.json` |

- `tests/release-apps.test.ts` checks the rows against the configurations. A new place that names a bundle takes the name from the row
- `updater-json` makes both files before it uploads either, and stops when a platform of either app is missing
- The version is in `tauri.conf.json` only: Hatobumi's configuration is laid over it
- The weekly run builds Tomarigi alone, to save the caches ("The Rust cache" below)
- The extension is one for both ("The VS Code extension" below)

## Cutting a release

1. Set the same version in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `vscode-extension/package.json` (the workflow stops if any of them differ from the tag), and in the report crates `src-tauri/report-core/Cargo.toml` and `src-tauri/report-send/Cargo.toml` (not checked by the workflow; kept in step so they never read as another version, Claude's own decision). Run `cargo metadata --manifest-path src-tauri/Cargo.toml --format-version 1 > /dev/null` so `src-tauri/Cargo.lock` picks up the new version, and commit it too
2. Commit, then `git tag v<version>` and `git push origin v<version>`
3. When the workflow finishes (about as long as the slowest of the three builds plus `updater-json`, since they run at the same time: v0.22.0 took 12.5 minutes, with Windows the slowest at 12 minutes, macOS 8.5 and Linux 9; v0.23.0 took 17.5 minutes, with macOS the slowest at 17 minutes, Windows 12.5 and Linux 8.5; v0.25.2, the first with the Rust cache restored, took 14 minutes, with macOS the slowest at 13.5 minutes, Windows 7 and Linux 4.5. The macOS job can take twice as long from one release to the next, as its runner's speed varies ("How long the macOS job takes" below); v0.21.0 took 30 minutes when Windows and Linux still waited for macOS), check that the tag has only one draft and that its `latest.json` and `latest-hatobumi.json` each list macOS, Windows, and Linux, verify both apps' .dmg and the fixed-name copies as below, write release notes on the draft, and publish
4. After publishing, check that the fixed-name links download (below)

Every job that uses Bun installs the version written in `.bun-version` (`bun-version-file` of `setup-bun`), the same as CI, so a new Bun can't change a release build or the tests before it has been tried (docs/design/requests.md "One switch").

## Building without a release

To check that the macOS, Windows, Linux, and VS Code extension builds pass before cutting a tag, start the same workflow by hand. It runs the same jobs and build steps, but skips the version checks, signing, notarization, and everything that makes or uploads to a GitHub Release. The bundles are kept as workflow artifacts on the run instead, named after the app first since the two apps' would otherwise have one name (the .dmg is unsigned, so Gatekeeper blocks it; it is only for checking the build).

```sh
gh workflow run release.yml -R mohhh-ok/tomarigi-desktop --ref <branch>
gh run list -R mohhh-ok/tomarigi-desktop --workflow release.yml -L 1      # the run id
gh run watch <run id> -R mohhh-ok/tomarigi-desktop
gh run download <run id> -R mohhh-ok/tomarigi-desktop -D /tmp/tomarigi-desktop/ci-run-<run id>
```

Job permissions can't depend on the event, so a manual run's token also has `contents: write`; the steps that run on a manual run get no token or secrets, and checkout runs with `persist-credentials: false` so the token isn't left in `.git/config` for `bun install`, the build scripts, or the tests to read. The tag run doesn't need it there either: tauri-action and `gh release upload` get the token from their own `env`.

## Verifying the .dmg

The workflow notarizes the .app (tauri-action) and then the .dmg itself (a separate step, since tauri-action only notarizes the .app). Check both on the downloaded file, for each app; Hatobumi's is `Hatobumi_<version>_universal.dmg`, with `Hatobumi.app` and `Contents/MacOS/hatobumi` in it:

```sh
gh release download v<version> -R mohhh-ok/tomarigi-desktop -D /tmp/tomarigi-desktop/release-v<version> -p '*.dmg'
D=/tmp/tomarigi-desktop/release-v<version>/tomarigi-desktop_<version>_universal.dmg
xcrun stapler validate "$D"                                        # "The validate action worked!"
spctl -a -vv -t open --context context:primary-signature "$D"     # accepted, source=Notarized Developer ID
M=$(hdiutil attach -nobrowse -readonly "$D" | awk -F'\t' '/Volumes/{print $NF}')
spctl -a -vv "$M/tomarigi-desktop.app"                            # accepted, source=Notarized Developer ID
codesign -d --entitlements - "$M/tomarigi-desktop.app" 2>&1 | grep apple-events
lipo -archs "$M/tomarigi-desktop.app/Contents/MacOS/tomarigi-desktop"   # x86_64 arm64
hdiutil detach "$M"
```

## Verifying the fixed-name copies

The download page (https://moh-tech.net/tomarigi/desktop/) links to `releases/latest/download/<name>` with Tomarigi's five names below. Hatobumi's page (https://moh-tech.net/hatobumi/) links to its four. Every release must carry all nine. On the draft:

```sh
gh release view v<version> -R mohhh-ok/tomarigi-desktop --json assets --jq '.assets[].name' | grep -E '^(Tomarigi|Hatobumi)-'
# Hatobumi-Linux.AppImage, Hatobumi-Linux.deb, Hatobumi-Windows-setup.exe, Hatobumi-macOS.dmg
# Tomarigi-Linux.AppImage, Tomarigi-Linux.deb, Tomarigi-VSCode.vsix, Tomarigi-Windows-setup.exe, Tomarigi-macOS.dmg
```

After publishing, each link redirects (302) to the file of the new release and the file answers 200. `-I` reads only the headers, so the files aren't downloaded:

```sh
for n in Tomarigi-macOS.dmg Tomarigi-Windows-setup.exe Tomarigi-Linux.deb Tomarigi-Linux.AppImage Tomarigi-VSCode.vsix Hatobumi-macOS.dmg Hatobumi-Windows-setup.exe Hatobumi-Linux.deb Hatobumi-Linux.AppImage; do
  echo "== $n"; curl -sIL "https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/$n" | grep -iE '^(HTTP|location)'
done
```

The `location` of the first redirect has the new tag (`/releases/download/v<version>/<name>`).

GitHub keeps its answer to `releases/latest/…` for a few minutes, apart for each file and `Accept` header. An app started from the draft before publishing asks for its update file (`Accept: application/json`), and for a few minutes after publishing GitHub still sends that request to the release before: "Check for updates" fails, or finds nothing. Ask as the app does, and try the app again once the new tag comes:

```sh
curl -sI -H 'Accept: application/json' https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/latest-hatobumi.json | grep -i '^location'
```

## How the jobs are laid out

macOS, Windows, and Linux run at the same time from the start (issue #11). Windows and Linux used to wait for the macOS job only because it created the draft; they take nothing else from it. On v0.21.0 (run 47333279110) that wait put Windows' 12.5 minutes after macOS' 17, for 30 minutes in all; with the three side by side the run is about as long as the slowest of them plus `updater-json`. On v0.22.0 (run 47464076801, the first tag run laid out this way) it took 12.5 minutes: macOS 8.5, Linux 9, Windows 12, then `updater-json` 10 seconds.

### Jobs and what they wait for

| Job | Waits for | Does |
| --- | --- | --- |
| `prep` (ubuntu-latest) | nothing | Tag run: checks that the tag matches `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `vscode-extension/package.json` (moved here from the macOS and `vsix` jobs, so no build starts on a wrong tag), then creates the draft and outputs its id as `release_id`. Every run: outputs the apps to build. Manual or weekly run: nothing else, so the jobs after it still run |
| `release` (macOS), `release-windows`, `release-linux`, `vsix` | `prep` | Build and upload, to the draft `prep` made; the first three once for each app |
| `updater-json` | `release`, `release-windows`, `release-linux` | Writes `latest.json` and `latest-hatobumi.json` once, tag run only |

`prep` runs on a manual or weekly run too, with its steps skipped, because a job whose `needs` job was skipped is skipped as well.

### The draft

`prep` looks for a release whose `tag_name` is the tag (listing the releases through the API, since a draft can't be fetched by tag):

- none: it creates one with `draft: true` and the name `tomarigi-desktop v<version>` (the name tauri-action used to give it), no body (the release notes are written on the draft by hand, step 3 of "Cutting a release")
- one draft: it reuses it, so re-running the workflow on the same tag doesn't make a second draft
- a published release, or more than one: it fails, since uploading would change a release users already download or pick the wrong one

The three tauri-action steps of a tag run get `releaseId: ${{ needs.prep.outputs.release_id }}` and no `tagName` / `releaseName` / `releaseDraft`. In tauri-action v1.0.0 (`src/index.ts`), a `releaseId` makes it upload to that release and skip its own lookup (`getOrCreateRelease` in `src/create-release.ts`, which is called only when `tagName` is set and `releaseId` is not). So none of the three can create a second draft, and whether tauri-action would have found a draft `prep` made doesn't matter. "Re-run failed jobs" keeps the outputs of the jobs that passed, so a re-run OS job gets the same id.

The fixed-name copies and the .dmg after notarization are still uploaded with `gh release upload <tag> --clobber`; it finds the draft by tag as it does today, and there is only one.

### Three jobs uploading at once

tauri-action lists the assets of the release, deletes one with the same name if there is one, and uploads (`src/upload-release-assets.ts`). No two jobs upload the same name (macOS: `.dmg`, `.app.tar.gz` and their `.sig`, `Tomarigi-macOS.dmg`; Windows: `-setup.exe` and its `.sig`, `Tomarigi-Windows-setup.exe`; Linux: `.deb`, `.AppImage` and their `.sig`, `Tomarigi-Linux.*`; `vsix`: the two `.vsix`; Hatobumi's all start with `Hatobumi`), so a job never deletes another's file. Windows, Linux, and `vsix` already upload to the same draft at the same time; macOS joins them. The two update files are written only by `updater-json`, after them.

### The Rust cache

- The two apps share a job's cache, and only Tomarigi's jobs save it: the key has the job's id and not the app, and only the app crate differs, which compiles every time anyway.
- A tag run doesn't save the cache (`save-if: ${{ github.event_name != 'push' }}` on `swatinem/rust-cache`). A cache is only visible to runs on the ref that made it and on the default branch, and each tag is a new ref, so no tag run ever restored one (`No cache found.` on every tag run looked at) while each saved about 2 GB in all (about 730 MB on macOS, 650 MB on Windows, 590 MB on Linux) and spent 12 to 37 seconds on it, pushing the repository past the 10 GB limit and evicting the caches CI uses on main.
- A manual run still saves. Measured with two manual runs on the same branch, one after the other (runs 47350634377 and 47354434568): the second restored each job's cache (`full match: true`) and compiled only the workspace crates and the vendored `mdurl`.

  | Job | Compiling lines (1st → 2nd) | Job length (1st → 2nd) |
  | --- | --- | --- |
  | macOS | 701 → 16 | 21m08s → 10m05s |
  | Windows | 409 → 8 | 12m36s → 7m02s |
  | Linux | 487 → 8 | 10m08s → 4m46s |

  Restoring took 12 to 24 seconds (cache of 565 to 698 MB). The app crate and its LTO still compile every time (macOS 3m59s + 3m30s for the two arches in the second run).
- The cache key is `v0-rust-<job id>-<OS>-<arch>-<hash of rustc's version and the CARGO* / RUST* / CC* environment>-<hash of the dependencies>`. The second hash ignores the versions of the workspace's own crates, so bumping the version for a release doesn't change it; nothing in it depends on the event, so a tag run would find a cache a manual run of the same job saved on main. A new rustc changes the first hash, and then nothing matches until a run on main saves again.
- The workflow also runs once a week on main (`schedule`, Monday 03:00 UTC) to save them there. It runs the three build jobs the way a manual run does (unsigned, no release) but keeps no artifacts, and skips `vsix`. Weekly, because a new rustc (stable comes out about every six weeks) changes the key and nothing matches until main saves again; a change to the dependencies still restores the closest cache through the restore key. GitHub drops a cache nobody has used for 7 days, and a tag run restoring it counts as a use. One weekly run costs about 21 (macOS), 13 (Windows), and 10 (Linux) runner minutes (free on a public repository) and about 2 GB of cache on main.
- Not run on every push to main that changes `src-tauri/Cargo.lock`: the steps tell a tag run from the others with `github.event_name == 'push'`, so a branch push would run the release steps; supporting it would mean changing every condition to look at the ref instead (Claude's decision).
- In the second manual run the macOS job waited 10 minutes for a runner (created 14:29:21, started 14:39:26 UTC; the other three started within 3 seconds). No other run of this repository was running then.
- Dependencies built for one `[profile.release]` aren't reused for another: going from `lto = true` to `lto = "thin"` recompiled 340 crates in the same target dir. After a change to the profile, tag runs compile everything until the next weekly run saves again.

### How long the macOS job takes

Measured from the step times of the macOS job (`release`) and the lines of its tauri-action step (issue #11):

| Part | v0.25.2, cache restored (run 48560213159) | v0.22.0, no cache (run 47464076801) |
| --- | --- | --- |
| Setup (checkout, bun, rustup, cache restore, `bun install`) | 39 s | 12 s |
| `tomarigi-report-send` for both arches (`beforeBuildCommand`) | 1m14s | 45 s |
| aarch64: dependencies / app crate (compile, LTO, link) | 5 s / 4m57s | 57 s / 2m16s |
| x86_64: dependencies / app crate | 2 s / 4m08s | 44 s / 2m01s |
| .app bundle, signing, notarization | 34 s | 30 s |
| .dmg bundle and signing, upload | 43 s | 39 s |
| .dmg notarization, staple, upload; fixed-name copy | 33 s | 31 s |
| Whole job | 13m17s | 8m43s |

- The cache only skips the dependencies. The app crate compiles and goes through LTO on every run, and that part took 4m17s to 9m05s for the two arches across seven runs on the same runner image and rustc (v0.22.0 to v0.25.2 and the weekly run). v0.25.1 and v0.25.2, nearly the same code, took 4m27s and 9m05s; the runs slow there were slow on the dependencies too, so it is the runner's speed, not the code. v0.25.2 drew the slowest yet, which is why it took longer than v0.22.0 with the cache.
- Notarization (the .app and the .dmg) takes about a minute in every run.
- With `lto = true` (fat) the app crate's LTO ran on one core. `lto = "thin"` (from the first release after v0.25.2) spreads it over the runner's 3 cores: rebuilding only the app crate for aarch64 with `-j3` took 33–36 s with fat and 17–20 s with thin, using 2.5 GB and 1.35 GB at most; the binary is 12.4 MB → 13.5 MB (6.40 MB → 6.63 MB gzipped). `codegen-units = 16` with thin took 25 s for a 15.2 MB binary, so it stays at 1 (Claude's decisions).
- The first run with thin LTO, a manual run on main with no cache (run 48710325209, 2026-12-11): the app crate took 4m16s (aarch64) and 3m31s (x86_64), 7m47s in all, and the whole job 18m50s. That runner was slow: the dependencies took 3m51s and 2m50s, four times v0.22.0's 57 s and 44 s, while the app crate took 1.8 times v0.22.0's 4m17s with fat. So thin is consistent with the local measurement, but one run on a runner of another speed can't show it by itself; the next tag runs, with the cache, are where to read it
- The two arches are still built one after the other (tauri-action builds a universal app that way). Building them at once would save little with thin LTO, which already uses the cores, and would need a step that builds both exactly as tauri-action's own build does, or cargo builds them again (Claude's decision).

### What can still go wrong

- The draft is only created and used on a tag run, so a run by hand doesn't exercise `prep` and the `releaseId` path. If `prep` fails, nothing has been uploaded; fix and re-run. Check that the draft is the only one for the tag and that both update files have all three platforms (step 3 of "Cutting a release").
- A manual run makes no release and keeps the bundles as artifacts, as before ("Building without a release").
- Seven jobs (macOS, Windows and Linux for each app, and `vsix`) start together, and one may wait for a runner (0.36.0: Hatobumi's macOS job started 5 minutes after the others).

## Repository secrets

| Secret | Value |
| --- | --- |
| `APPLE_CERTIFICATE` | The "Developer ID Application" certificate exported from Keychain Access as .p12, base64 encoded (`openssl base64 -A -in cert.p12`) |
| `APPLE_CERTIFICATE_PASSWORD` | The password set when exporting the .p12. Make sure it has no trailing newline (pasting from `pbcopy < file` can include one) |
| `APPLE_SIGNING_IDENTITY` | The certificate name, e.g. `Developer ID Application: <name> (<team id>)` (`security find-identity -v -p codesigning`) |
| `KEYCHAIN_PASSWORD` | Any string. Used for the temporary keychain on the runner |
| `APPLE_ID` | The Apple ID email of the developer account |
| `APPLE_PASSWORD` | An app-specific password for that Apple ID (account.apple.com → Sign-In and Security → App-Specific Passwords) |
| `APPLE_TEAM_ID` | The team ID (developer.apple.com → Membership details) |
| `TAURI_SIGNING_PRIVATE_KEY` | The updater's private key (the file written by `bunx tauri signer generate -w <file>`), as is |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | The password of that key, with no trailing newline |

The Developer ID Application certificate can only be created by the Account Holder of the developer account (developer.apple.com → Certificates → +). The Apple Development certificate used by `bun run build:verify` can't be used for distribution.

### The updater key

The updater (docs/design/updates.md "Updates") only installs bundles signed with the key whose public half is `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`. The tag run signs the macOS `.app.tar.gz`, the Windows `.exe`, and the Linux `.AppImage` / `.deb` with the two secrets above and attaches each bundle with its `.sig`. tauri-action's own `latest.json` is turned off in every job (`uploadUpdaterJson: false`), since each job would read it from the release, add its platforms, and upload it again, and the three jobs running at the same time would drop each other's entries. The `updater-json` job runs after all of them and writes one for each app with `scripts/updater-json.ts --app <app>`, from the bundles and `.sig` files on the draft, in the same shape tauri-action writes (keys `{os}-{arch}` and `{os}-{arch}-{bundle}`, the asset's API URL, the `.sig` contents; `tests/updater-json.test.ts` compares it with v0.15.3's). It fails if macOS, Windows, or Linux is missing. Both apps' bundles are signed with the one key, which can't tell them apart, so the script takes each app's by their names. The manual run builds without updater bundles (`createUpdaterArtifacts: false` in its `--config`), since it gets no secrets.

The key and its password are also kept in Google Secret Manager, as `tomarigi-desktop-updater-private-key` and `tomarigi-desktop-updater-private-key-password` (GitHub secrets can't be read back). The GCP project is the maintainer's personal one; its id is not written in this public repo but kept as `UPDATER_KEY_GCP_PROJECT` in the local `.env` (the user's decision). To restore them into the repository secrets:

```sh
set -a; source .env; set +a
gcloud secrets versions access latest --secret=tomarigi-desktop-updater-private-key --project "$UPDATER_KEY_GCP_PROJECT" | gh secret set TAURI_SIGNING_PRIVATE_KEY -R mohhh-ok/tomarigi-desktop
gcloud secrets versions access latest --secret=tomarigi-desktop-updater-private-key-password --project "$UPDATER_KEY_GCP_PROJECT" | gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD -R mohhh-ok/tomarigi-desktop
```

If the key is lost, nothing installed can update itself again: a new key pair means a new public key in the app, which the versions already installed don't have, so every user would have to replace the app by hand once more. If the key leaks, anyone with it could sign an update the app would accept; make a new pair, ship it, and ask users to replace the app by hand.

## Signing and Apple Events

Notarization requires the hardened runtime (Tauri enables it by default). The hardened runtime blocks Apple Events unless the app has the `com.apple.security.automation.apple-events` entitlement, so `src-tauri/Entitlements.plist` sets it (`bundle.macOS.entitlements` in `tauri.conf.json`). Without it, jumping to a terminal pane fails (Ghostty, iTerm2, and Terminal.app are driven by Apple Events).

## The VS Code extension

The `vsix` job in the same workflow runs the extension's tests (unit tests, then the integration test inside a downloaded VS Code under `xvfb-run`), builds `tomarigi-v<version>.vsix`, and attaches it to the same draft release. To build it locally: `cd vscode-extension && bun install && bun run package` (writes `vscode-extension/tomarigi.vsix`). `bun run test:integration` opens a VS Code window, so run it on a machine where that is fine.

`@types/vscode` in `vscode-extension/package.json` stays on the minor of `engines.vscode` (`~1.90.0` with `^1.90.0`): `vsce package` refuses types newer than the engine, and raising the engine stops the extension from installing on older VS Code and on forks such as Cursor that lag behind. Dependabot ignores its minor and major updates (`.github/dependabot.yml`), so the two are raised by hand together, and CI runs `bun run package` so a mismatch fails on the pull request.

Not published to a marketplace yet; both need the user's own accounts. The extension ID is `publisher` + `name` in `vscode-extension/package.json` (`mohtech.tomarigi`); it is the authority of the URI Tomarigi opens, and the publisher on each marketplace must be the same string.

VS Code Marketplace (VS Code) — https://code.visualstudio.com/api/working-with-extensions/publishing-extension
1. Sign in to https://marketplace.visualstudio.com/manage with a Microsoft account and create a publisher whose ID is the `publisher` in `vscode-extension/package.json` (the ID can't be changed later)
2. Make a token: an Azure DevOps personal access token with the scope Marketplace → Manage and organization "All accessible organizations". The page says global PATs are retired on December 1, 2026 and recommends Microsoft Entra ID (`vsce publish --azure-credential`) instead; check the page before setting this up
3. `cd vscode-extension && bunx vsce login <publisher>`, then `bunx vsce publish --packagePath tomarigi-v<version>.vsix` (or upload the .vsix on the publisher management page)

Open VSX (Cursor, Windsurf, VSCodium and other forks) — https://github.com/eclipse/openvsx/wiki/Publishing-Extensions
1. Log in to https://open-vsx.org with GitHub, link an eclipse.org account ("Log in with Eclipse" on the profile page), and agree to the Publisher Agreement
2. Make an access token in the account settings
3. Once: `bunx ovsx create-namespace <publisher> -p <token>`. Each release: `bunx ovsx publish tomarigi-v<version>.vsix -p <token>`

When the extension is published, README can point to the marketplace instead of the .vsix on Releases.

## Windows and Linux

The Windows and Linux jobs run at the same time as the macOS job and add to the draft `prep` created ("How the jobs are laid out" above); none of them writes `latest.json` ("The updater key" above). They need no secrets other than the updater key. The Windows installer is not code-signed (docs/design/platforms.md "Platforms"), so SmartScreen warns on first run.

What has been checked without real machines (on a Mac): the Linux build, `cargo test`, and a launch under Xvfb in a Docker container (arm64, Debian bookworm; Garden, Perch, and the settings without Secret Service); the Windows build only as far as `cargo check --target x86_64-pc-windows-gnu` (rustup's windows-gnu std, zig as the C compiler, `llvm-rc` for the resources). Nothing below has been checked on a real Windows or Linux machine yet.

### Checks on a real Windows 10 / 11 (x64) machine

- [ ] The NSIS installer installs and the app starts; SmartScreen shows its warning and "Run anyway" works
- [ ] Floating window: transparent with Acrylic behind it, borderless, always on top, not in the taskbar; it stays above other windows after switching apps
- [ ] Fade until hovered: at rest clicks go through to the window below except on birds, the handle, and the concierge's bubble (its empty space too); clicking the handle shows the window; leaving the window fades it. Dragging a bird and dragging the window work while faded
- [ ] Clicking a bird while faded doesn't take focus from the terminal before the jump (the window is not focusable while faded); after the handle click, the settings inputs (API keys) can be typed in
- [ ] Standard window: title bar, can maximize, shows in the taskbar; switching back to floating restores the floating look and position
- [ ] Position and size are restored per mode after a restart, also with two displays and display scaling other than 100%
- [ ] Tray icon is visible on a dark and a light taskbar; left click shows / hides; the menu is in the system language (Japanese / English)
- [ ] Claude Code (native install) sessions under `%USERPROFILE%\.claude\projects` appear as birds, and birds of ended sessions are removed (`%USERPROFILE%\.claude\sessions\<pid>.json` exists on Windows)
- [ ] Codex sessions under `%USERPROFILE%\.codex\sessions` appear, and `thread-writer-locks\<threadId>.lock` is held open while codex runs (liveness through the Restart Manager). Check that a codex starting a new thread is not disturbed by Tomarigi's sharing check on the lock files
- [ ] Agents found by their process (Qwen Code, Copilot CLI, Gemini CLI, OpenCode, Cursor CLI, Sakana Code's CLI): their processes are recognised from the command line (node-based CLIs run as `node.exe <script>`, whose script name may not be the agent's name)
- [ ] Jumping: clicking a bird brings the terminal window forward (Windows Terminal, PowerShell / cmd in conhost, VS Code); check that SetForegroundWindow is allowed (the log line `[focus] ... foreground=true`)
- [ ] API keys: saved to Credential Manager (`net.mohtech.tomarigi-desktop.byok`), kept after a restart, deleted from settings
- [ ] Readout speaks with the system voice
- [ ] "Save" in the debug log writes to `%USERPROFILE%\Downloads`; the app log is at `%TEMP%\tomarigi-desktop\app-log.txt` (Linux: `~/.local/state/tomarigi-desktop/app-log.txt`)
- [ ] The UI font is Segoe UI / Yu Gothic UI; Japanese text has no missing glyphs
- [ ] Settings window (docs/design/settings-window.md "Settings window"): it opens from ⚙, the tray menu's "Settings…" and Ctrl+, and takes focus; a value changed there (sound, read aloud, icon set) takes effect in the floating window, also while it is hidden, and "Read aloud" from the tray menu shows in the settings window at once (the two windows share one IndexedDB; not checked on Windows yet). `TOMARIGI_SETTINGS_TEST=1` with the verify build runs the same steps and logs `[settings-test]` / `[settings-sync]`
- [ ] A report's image, video and audio dragged out of the report window (docs/design/reports.md "Out of the window (issue #47)"): dropped in Explorer and on the desktop they land as files with their names and extensions and open; dropped on a mail or chat app they attach; Esc during the drag and a drop where nothing takes files do nothing; dropped back on the same window it attaches as a drag inside it does, on another report's window nothing. The app keeps answering (tray, the Garden) during and after each; `[reports] drag out of …` is in the app log, and `stuck with no button down` never is unless the drag hung

### Checks on a real Linux (x64) machine

Check on GNOME (X11 and Wayland sessions) and KDE Plasma at least, with the `.deb` on Ubuntu 22.04 / 24.04 and the `.AppImage` on another distribution.

- [ ] The app starts from the `.deb` and the `.AppImage`; on a Wayland session it runs through Xwayland (`xprop` can click it)
- [ ] Floating window: transparent (with a compositor), borderless, always on top (window manager dependent), not in the taskbar, shown on every workspace
- [ ] Fade until hovered: click-through except on birds, the handle, and the concierge's bubble, the handle click shows the window, leaving fades it; dragging works
- [ ] Clicking a bird while faded doesn't take focus from the terminal; after the handle click, the settings inputs can be typed in
- [ ] Standard window and switching back; position and size restored per mode after a restart
- [ ] Tray icon is shown (GNOME needs the AppIndicator extension); the menu opens and "Show / Hide" works; menu language follows the system locale
- [ ] API keys: saved to GNOME Keyring / KWallet and kept after a restart; with no Secret Service running, the settings say keys can't be saved (no key rows are shown)
- [ ] Readout: speaks where WebKitGTK has speech synthesis; where it doesn't, the "Read aloud" checkbox is disabled with the note under it
- [ ] Jumping: in tmux the pane is selected and the terminal window comes forward; outside tmux the terminal window comes forward (GNOME Terminal, Konsole, Ghostty, kitty, Alacritty); on Wayland, native Wayland terminals can't be brought forward (the log says `no window of an ancestor`)
- [ ] Codex liveness through `/proc/<pid>/fd`; processes of agents without a pid file are found (`ps` from procps is needed)
- [ ] NVIDIA: no white window (if it happens, check `WEBKIT_DISABLE_DMABUF_RENDERER=1`; https://v2.tauri.app/develop/debug/linux-graphics/)
- [ ] Settings window: it opens from ⚙, the tray menu's "Settings…" and Ctrl+, and takes focus; a value changed there takes effect in the floating window, also while it is hidden, and "Read aloud" from the tray menu shows in the settings window at once (the two windows share one IndexedDB; not checked on Linux yet)
- [ ] Japanese text renders with Noto Sans CJK

