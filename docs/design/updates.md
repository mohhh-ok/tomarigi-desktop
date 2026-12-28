# Updates

## Automatic checks (#63)

Requirement: users can opt out of automatic update checks and still check for and install updates manually.

Basic design: provide a persistent switch in Settings under Updates, on by default. Turning it off skips scheduled checks and checks at subsequent launches. The manual actions in Settings and the menu remain available.

### Detailed design

| User action or expectation | Implementation | Verification |
| --- | --- | --- |
| Open Settings → Updates | Show a localized switch alongside the current version and manual action. Store `automaticUpdateChecks` as a boolean in settings.json, defaulting to true. | Check the initial state, toggle it and reopen Settings. Test file conversions and validation. |
| Relaunch with checks disabled | Before the webview loads, Rust applies the saved boolean during settings initialization. For a missing or invalid value, use the last applied boolean, then true. | Test startup with no preference, explicit true and false, and an invalid file with a previous opt-out. |
| Disable or re-enable scheduled checks | At launch and each six-hour interval, read the current applied preference before starting a request. Changes affect future checks and leave pending updates intact. | Test both values at the automatic check entry point and changes between checks. |
| Check and install manually while opted out | Settings and the menu continue to use the manual check and install commands independently of the switch. | Exercise the manual check with both preference values and verify the install action remains available when an update is found. |

## Update flow

The app updates itself with Tauri's official updater plugin (the user chose it over only telling about a new version: 「aかなぁ」)

- When enabled, automatic checks run at launch and every 6 hours after that. "Check for updates" in the menu bar menu and in settings checks at once (Claude's own decision)
- A found update is not installed by itself. The menu bar menu and settings show "Update to v<version>"; clicking it downloads, installs, and relaunches, with progress shown in settings. Nothing is added to the Garden, since it is fully transparent at rest (Claude's own decision)
- Up to date / check failed are shown in settings only after a manual check; automatic checks stay silent when there is nothing new (Claude's own decision)
- Where updates come from: `latest.json` on the newest published GitHub Release (`https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/latest.json`), in the shape tauri-action makes it, written once by the release workflow's last job (docs/release.md). Hatobumi reads `latest-hatobumi.json` beside it (docs/design/reports-app.md "Updates and the release (A12)"). Draft releases aren't "latest", so users get a version only once it is published
- Bundles: macOS `.app.tar.gz` (universal), Windows NSIS, Linux AppImage and .deb (the updater plugin supports .deb from 2.10.0)
- Signing: update bundles are signed with an updater key pair, separate from Apple's signing (the plugin requires it). The public key is in `tauri.conf.json`. The private key and its password are GitHub secrets for CI, with a backup in Google Secret Manager (the user has no password manager: 「1passwordとかもってないんだよなぁ。google secret managerくらいしかもってない」; the project is the user's personal one (its id is in the local `.env` as `UPDATER_KEY_GCP_PROJECT`, see docs/release.md), which already keeps their other backup secrets, Claude's own decision). Losing the key would leave existing users unable to update, so the backup is required. Names and steps are in docs/release.md
- Versions before the first one with the updater can't update themselves; their users replace the app by hand once
- The checking, downloading, and installing are done on the Rust side (`src-tauri/src/updater.rs`), since the menu bar item has to work without the window; the window only shows the status and asks for a check or an install. So the webview gets no updater permissions, and the relaunch is Tauri's own `AppHandle::restart` instead of the process plugin (Claude's own decision)
- Clicking the menu bar item opens the settings window on its Updates section ("Settings window"), so the result of a check and the download progress are visible (Claude's own decision)
- The menu bar item is "Check for Updates", "Checking for Updates…" (greyed) during a manual check, "Update to v<version>" once found, and "Updating…" (greyed) while downloading and installing. Japanese / English like the rest of the menu (Claude's own decision)
- A debug build checks `TOMARIGI_UPDATER_ENDPOINT` instead of GitHub when it is set, so the whole flow can be tried against a local `latest.json` before a release (the plugin allows http only in debug builds) (Claude's own decision)
