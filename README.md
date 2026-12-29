# Tomarigi

[日本語](README.ja.md)

This repository also builds [Hatobumi](https://moh-tech.net/en/hatobumi/), an app just for reading the reports Claude Code and Codex send you and commenting on them. Unlike Tomarigi, it does not show your sessions as birds. The rest of this README is about Tomarigi.

A desktop app for macOS, Windows, and Linux (the Windows and Linux builds haven't been checked on real machines yet; see below) that watches your AI coding agent sessions (Claude Code, Codex, Qwen Code, GitHub Copilot CLI, Gemini CLI, OpenCode, Cursor CLI, Sakana Code, and ChatGPT dots on macOS) as birds in an always-on-top window. Each session gets its own bird in the Garden, so you can tell at a glance which one is working, which one is waiting for your reply, and which one is done. Click a bird to jump to the terminal pane where that session is running.

| | |
|---|---|
| <img src="docs/images/gallery-1-garden-en.webp" alt="Stays out of your way and shows at a glance which session is waiting on you" /><br>Stays out of your way and shows at a glance which session is waiting on you | <img src="docs/images/gallery-2-perch-en.webp" alt="Perch: one list with each session's state and summary. Work handed to other sessions is indented below" /><br>Perch: one list with each session's state and summary. Work handed to other sessions is indented below |
| <img src="docs/images/gallery-3-activity-en.webp" alt="Recent activity: what finished or started waiting, newest first, so you can find what you missed" /><br>Recent activity: what finished or started waiting, newest first, so you can find what you missed | <img src="docs/images/gallery-4-concierge-en.webp" alt="Concierge: the owl keeps what to do next in one place, with its suggestions on top" /><br>Concierge: the owl keeps what to do next in one place, with its suggestions on top |
| <img src="docs/images/gallery-5-report-en.webp" alt="Reports: the reports that come are listed at the window's left; comment on the text of the one you pick and send the comments back together" /><br>Reports: the reports that come are listed at the window's left; comment on the text of the one you pick and send the comments back together | |

> [!IMPORTANT]
> **The anger mark: a heads-up when you're harsh to the AI.** With a summary provider set up (OpenAI, Anthropic, or a local model), each time a turn ends, the messages you sent during that turn are checked for abuse toward the AI in the requests that write the speech bubble, and the session's bird gets an anger mark when one looks abusive. The mark stays until the next turn is checked.
> Anthropic's [2026 Usage Policy update](https://www.anthropic.com/news/2026-usage-policy-update) (effective November 12, 2026) prohibits sustained and needless abusive or cruel behavior toward Claude, and Claude can end conversations with persistently abusive users on Claude.ai and Claude Code. The anger mark judges one turn at a time and is not a judgment of whether you violated that policy.

## Features

- In the floating window's Garden, only the birds, their bubbles, and the "tomarigi" handle are shown, and clicks go through to the window below. Click the handle to show the whole window; drag it to move the window
- Icon sets: Birds, Gnome, Cat, Robot, and Frog, assigned per project
- No hooks or config changes on the agent side. It only reads each agent's session files (`~/.claude/projects`, `~/.codex/sessions`, `~/.qwen/projects`, `~/.copilot/session-state`, `~/.gemini/tmp`, `~/.local/share/opencode`, `~/.cursor/projects`, Sakana Code's `~/.sakana/sessions.db` and workspace-local `.sakana/sessions`, the ChatGPT app's log `~/Library/Logs/com.openai.codex`). Sakana Code's database is opened read-only
- Optional BYOK keys: OpenAI or Anthropic (or, without a key, a local model on an OpenAI-compatible server such as Ollama or LM Studio). Two requests per finished turn write the speech bubble that summarizes it, spot a question asked in plain text (the "?"), and spot abuse toward the AI in your messages of that turn (the anger mark); the second checks the question again, so a report isn't taken for one. The last reply and your own messages of that turn are sent with both. TypeSafe (Jev) is no longer used: a TypeSafe key still saved shows in settings with only Delete. Voice readout uses the system speech synthesizer and needs no key. It can also use a TTS server running on your machine or LAN: an OpenAI-compatible one (Kokoro-FastAPI, mlx-audio, …) or a VOICEVOX-compatible one (VOICEVOX, AivisSpeech, …), chosen under "Readout voice" in settings. When the server doesn't answer within 5 seconds, that readout uses the system voice. VOICEVOX-compatible servers read Japanese only
- Reports: Claude Code and Codex send you reports in Markdown, images, video and audio included; comment on their lines and send the comments back together; every report comes to one window with a list (see "Reports from your agents" below)

## Install

Open the **[download page](https://moh-tech.net/en/tomarigi/desktop/)** for the file for your OS. Or download the latest version directly:

- macOS (Apple Silicon and Intel): [Tomarigi-macOS.dmg](https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/Tomarigi-macOS.dmg)
- Windows 10 / 11 (x64): [Tomarigi-Windows-setup.exe](https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/Tomarigi-Windows-setup.exe)
- Linux (x64): [Tomarigi-Linux.deb](https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/Tomarigi-Linux.deb) (Debian, Ubuntu, and others) or [Tomarigi-Linux.AppImage](https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/Tomarigi-Linux.AppImage)
- The VS Code / Cursor extension (below): [Tomarigi-VSCode.vsix](https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/Tomarigi-VSCode.vsix)

[Releases](https://github.com/mohhh-ok/tomarigi-desktop/releases) has the same files under names with the version too. `.sig`, `latest.json`, `latest-hatobumi.json`, and `.app.tar.gz` are for the app's updater.

Requirements: macOS 13.3 or later, Windows 10 / 11 (x64), or Linux (x64, X11; on Wayland it runs through Xwayland). The Windows and Linux builds are on Releases from v0.7.0 (v0.6.0 and earlier are macOS only) and haven't been checked on real machines yet.

Settings: ⚙ in the window's header, "Settings…" in the menu bar menu, or Cmd+, (Ctrl+, on Windows / Linux) opens the settings window, a window of its own with the sections listed on the left. A change takes effect at once, in the floating window too.

By default, Tomarigi checks for updates at launch and every 6 hours. You can turn off automatic checks in Settings → Updates and still check for and install updates from Settings or the menu bar. When a new version is out, "Update to v<version>" appears in the menu bar menu and in settings (Updates), and clicking it downloads, installs, and restarts. Versions before v0.9.0 can't update themselves, so replace those once by hand with the download from Releases.

### Jumping to the terminal pane

Clicking a bird jumps to the pane (tab or split) where that session runs in Ghostty, iTerm2, Terminal.app, or WezTerm, also when the session runs inside tmux. macOS asks once per terminal app for permission to control it. Other terminals (Warp, Alacritty, and others) are only brought to the front. VS Code, Cursor, and other VS Code forks need Tomarigi's extension (below).

kitty: to jump to the kitty window, add these two lines to `kitty.conf` and restart kitty. Without them, kitty is only brought to the front.

```
allow_remote_control socket-only
listen_on unix:/tmp/kitty
```

VS Code, Cursor, and other VS Code forks: to jump to the integrated terminal tab, install Tomarigi's extension. Download [Tomarigi-VSCode.vsix](https://github.com/mohhh-ok/tomarigi-desktop/releases/latest/download/Tomarigi-VSCode.vsix) (the same file as `tomarigi-v<version>.vsix` on [Releases](https://github.com/mohhh-ok/tomarigi-desktop/releases)) and install it with "Extensions: Install from VSIX..." in the command palette (or `code --install-extension <file>`, `cursor --install-extension <file>`). The first time you jump, the editor asks whether the extension may open the URI; check "Do not ask me again for this extension". Without the extension, the editor is only brought to the front. Each editor window writes the process ids of its terminals to `~/.tomarigi/vscode/` for Tomarigi to read.

Sakana Code: CLI sessions jump to their running terminal. Active sessions in the desktop app are also shown, but jumping directly to a desktop session is not supported yet. Tomarigi reads `~/.sakana/sessions.db` to find sessions (add the changed folder in Settings if you use a custom `SAKANA_HOME`).

ChatGPT dots (macOS): dot support is a simplified version, so a bird's state is only a rough guide. Each dot you talk to in the ChatGPT desktop app shows up as one bird. The ChatGPT app only records when you sent a message and when the dot wrote back, and Tomarigi can't read the messages themselves, so the state is guessed from their order and can be wrong. When you send a message, the bird shows working. A dot usually answers once before it starts working, so the bird keeps showing working after that first answer. If the dot then writes without a new message from you, the bird shows done. A progress update the dot sends partway through can't be told apart from its final report, so it shows done too. If nothing new arrives within 10 minutes of the dot's first answer, the bird shows needs reply. Without the messages, there is no summary bubble. For a more accurate bird, paste the text in Settings → Watched Folders into the dot's instructions. The dot will then write whether it is working, done or waiting for you to a file in `~/.tomarigi/dots/`, and the bird will follow it. When the dot is done or waiting, the bird's speech bubble shows the dot's own short note. Clicking the bird brings the ChatGPT app to the front.

Claude desktop app: a Claude Code session running in the Code tab of the Claude desktop app has no terminal pane, so clicking its bird opens that session in the desktop app instead. Checked on macOS; on Windows and Linux it is not checked on a real machine yet, and if it doesn't work there the click jumps to the terminal as before.

### The settings file

Every setting on the settings screen except API keys is also in a JSON file, `~/.tomarigi/settings.json` (the dev build uses `~/.tomarigi/dev/`, the verify build `~/.tomarigi/verify/`). Edit it by hand or have your coding agent edit it; while Tomarigi runs, a save is applied within a second and a short note says what changed. A value the settings screen wouldn't take is not applied: the setting keeps its previous value, and the note, the "Settings file" section in settings, and the log (`[settings-file]` lines) say why. Edits made while Tomarigi isn't running are applied at the next launch. Keys you leave out keep their values and are written back; deleting the file doesn't reset anything. If the file isn't valid JSON nothing is applied, and a save from the settings screen keeps the broken text in `settings.invalid.json` beside it.

Beside the file, Tomarigi writes `settings.schema.json` (what every key means, for editors that read `$schema`, such as VS Code and Zed) and `README.md` (instructions for AI agents), at every launch, so they always match the running version. To have an agent change something, open settings → "Settings file", press "Copy instructions for an agent", replace ○○ with what you want ("read aloud with the VOICEVOX on this machine"), and paste it into the agent. API keys are never read from the file; paste them on the settings screen.

Earlier versions let an agent change settings through an MCP server; it was removed so that nothing inside the app can send instructions to your agents. If you registered it, run `claude mcp remove --scope user tomarigi` once.

### Reports from your agents

Claude Code and Codex can send you a report written in Markdown, on any subject. Images, video and audio in it are shown and played right in the report's window, and a long text is easier to read there than in the conversation. The concierge tells you it has come; you open it, comment on what you select, and send your comments back to that agent once. Every report comes to one window, listed at its left with the newest first. The agent may put answer buttons such as "Remove them" and "Keep them" in a report, and pressing one adds a comment at that place. "Open this session" goes to the terminal pane of the session that sent the report, and "I've read it — tell the AI and close" at its end tells the agent you've read it and closes it. When an agent has finished everything and says its session can be closed, the report has "Close the report and the session" there too, which closes the session's terminal pane with it (on macOS, in Ghostty, or for Claude Code in tmux; elsewhere the report says to close it by hand). To use it, open settings → "Reports" and press "Turn on" for each agent: it adds Tomarigi's report skill to the agent's skill folder (Claude Code `~/.claude/skills/`, Codex `~/.agents/skills/`), and it works in the next conversation you start with the agent. Nothing is added until you press the button, and "Turn off" takes it out again; something else already at that place is left as it is. If reports don't show up, copy the lines for your agent under "Lines to paste if reports don't show up" in the same section and paste them at the end of the file shown there (Claude Code `~/.claude/CLAUDE.md`, Codex `~/.codex/config.toml`). The lines point at a text in the report skill's folder, so you paste them once and an update of Tomarigi updates what the agent reads. The next time you start Codex in a terminal, it asks once to review the hook you pasted; trust it. If you pasted the text itself from an earlier version, delete that section. When you turn reports off, delete the lines too.

When a script or another agent starts Claude Code or Codex as a tool (`codex exec`, `claude -p` and the like) to take its answer back, start it with the environment variable `TOMARIGI_NO_REPORT=1` (for example `TOMARIGI_NO_REPORT=1 codex exec "…"`). No report is then sent from that run, and the answer goes back to whatever started it. If your Codex settings keep variables from the commands Codex runs (`shell_environment_policy` in `~/.codex/config.toml`), let `TOMARIGI_NO_REPORT` through.

Keys in the report's window (Ctrl instead of Cmd on Windows and Linux): Cmd+F searches the report (Enter or Cmd+G for the next match, Shift+Enter or Shift+Cmd+G for the previous), Cmd+plus / Cmd+minus / Cmd+0 make the text larger, smaller or back to normal in the report window, Cmd+W closes the report shown (asking first when you have written something), Shift+Cmd+W and the window's close button close every report in the window after asking, the close button on a row of the list closes that report, and Esc closes what is open in it (the enlarged view, the comment box, the search bar), one at a time.

Before removing Tomarigi, press "Turn off" in settings. If you removed it first, the settings of a new install show what was left behind, and "Turn on" replaces it.

Files you attach to comments are kept as copies in `~/.tomarigi/attachments/` for 7 days after you send them, so the agent can read them; "Delete kept copies now" in the same section deletes them at once.

### Windows and Linux

- Jumping brings the terminal window to the front but can't pick its tab or split (on Linux, a session inside tmux still gets its pane). Windows Terminal comes forward on whatever tab it shows. On a Wayland session only terminals running through Xwayland can be brought forward
- The Windows installer isn't code-signed, so Windows SmartScreen warns on first run ("More info" → "Run anyway")
- Linux: API keys are saved to GNOME Keyring or KWallet; without one running, keys can't be saved. The tray icon opens its menu ("Show / Hide" is there), the background isn't blurred, and staying on top depends on the window manager. Some Linux systems have no speech engine; readout works there only through a local TTS server

## Development

The design spec lives in docs/design.md.

Secrets are scanned with gitleaks before each commit (`.githooks/pre-commit`) and in CI (`.github/workflows/gitleaks.yml`). Install it with `brew install gitleaks`; `bun install` sets `core.hooksPath` to `.githooks`.

### Build

```sh
bun install                   # prepare sets core.hooksPath to .githooks and enables the gitleaks pre-commit hook
bun run dev                   # run the dev app (tauri dev; also starts the vite dev server, bun run dev:web)
bun run build:verify          # verification .app (src-tauri/target/debug/bundle/macos/tomarigi-desktop (verify).app) with a greenish background. Signed with your local Apple Development certificate (scripts/build-verify.sh; override with APPLE_SIGNING_IDENTITY)
bun run tauri build --debug   # src-tauri/target/debug/bundle/macos/tomarigi-desktop.app
bun run tauri build           # release build. Put the resulting .app at /Applications/tomarigi-desktop.app
bun run gen:locales           # scripts/locales/*.mjs → public/_locales/*/messages.json and src/lib/en-messages.json (also runs in bun run build)
bun run verify:locales        # checks that all 43 locales have exactly the same keys
bun run test                  # tests/ (bun test) and the Rust unit tests (cargo test --lib)
bun run test:llm:needed       # whether a change can change the LLM regression test's results
bun run test:llm              # the LLM regression test with real models (needs keys; see below)
```

A Rust test makes its temp folder with `test_dir::TestDir::new` (src-tauri/test-dir), a new one each run, deleted when the test ends; tests don't use `std::env::temp_dir()` themselves (checked by tests/rust-test-dirs.test.ts).

### LLM regression test

The turn verdicts and the concierge are checked with real models by `bun run test:llm` (tools/llm-regression; usage in
tools/README.md, rules in docs/design/llm-regression-test.md "LLM regression test"). It costs API calls, so it isn't run every time: before
committing, run `bun run test:llm:needed`, and when it prints `run`, run `bun run test:llm` on every provider that has
a key, with the result before the change as `--baseline`. Both need `bun install` first (they use `zod` and
`typescript` from the dev dependencies). It prints `run` for any change to what the test reaches
from its files: the prompts, the output schemas, the models and how providers are called, how the payload is built,
the checks after the answer, and the scenes.

### Releases

Distribution builds are made by CI when a `v*` tag is pushed (signed, notarized, attached to a draft GitHub Release). See docs/release.md.

### Everyday, dev, and verify builds

The everyday build (/Applications), `bun run dev`, and `bun run build:verify` use different identifiers (`src-tauri/tauri.dev.conf.json` and `tauri.verify.conf.json` are layered with `--config`). Single-instance locking, settings, and window position are separate for each, so they can run side by side. Each one asks for permission to control each terminal app on first use. Agents that launch the app for verification should only launch the verify .app (so they don't stop the everyday build or dev). Don't run a second binary from `target/debug` with another identifier next to `bun run dev`: outside a .app bundle every build shares one WebKit storage, so it sees dev's IndexedDB. Every build, dev included, keeps API keys in the Keychain. On macOS `bun run dev` signs `target/debug/tomarigi-desktop` with your Apple Development certificate before each run (the cargo runner `scripts/dev-runner.sh`, set in `src-tauri/.cargo/config.toml`), so the Keychain asks for permission once, on the first run that reads a key, and not after every rebuild. Without the certificate dev runs unsigned and the Keychain asks after every rebuild; `APPLE_SIGNING_IDENTITY` picks another certificate (`scripts/signing-identity.sh`, shared with `bun run build:verify`). Keys dev kept in IndexedDB before are moved to the Keychain on its first run.

Agents check whatever they can in a headless browser, and launch the verify .app only for the rest. Screens, text, and layout (tabs, settings, dialogs, bubbles, the concierge, every locale and window width) open in mock mode in a browser (`?mock=1` with the `TOMARIGI_QUERY` options below; the settings window's page is `?mock=1&view=settings&section=<sound|ai|reports|concierge|folders|icons|window|settingsFile|updates>`, with `scrollTo=<class name>` to scroll to an element, and `tools/settings-window-shot.mjs` shoots every section); drive it with Playwright headless, either against a `vite build` output (passed as `DIST=` to the tools built on `tools/mock-browser.mjs`, with no dev server or port; setup in `tools/README.md`) or against the dev server at 4842 when it is already running. The only Playwright MCP agents use is the headless one in this repository's `.mcp.json` (`playwright`); the Playwright plugin's MCP opens a browser window on the user's screen, so it isn't used. Only what the browser mock doesn't have needs the verify .app: the native window (moving, resizing, growing, window modes, staying on top, fading), the menu bar menu, jumping to terminal panes, notifications, the key store, and updates. Logic is checked by `bun run test`.

### Locales

`public/_locales` and `src/lib/en-messages.json` (the English one again, for code to import: Vite warns about imports from `public`) are generated. Don't edit them directly; write every locale in scripts/locales/*.mjs and generate.

### Ports

The dev server port is fixed at 4842 (4852 for Hatobumi, the second app built from this repo: `bun run dev:hatobumi`) in `vite.config.ts` and `src-tauri/tauri.conf.json`. HMR uses port 4843 only when `TAURI_DEV_HOST` is set (running the dev app on another device).

### Environment variables at launch

Pass them when running the binary `Contents/MacOS/tomarigi-desktop` directly, or to the dev app (`TOMARIGI_QUERY=tab=concierge bun run dev`). `TOMARIGI_MOCK` and `TOMARIGI_QUERY` are added to the URL the window is loading, so they work on the dev server as well as on a release build.

- `TOMARIGI_MOCK=1`: mock mode. Injects presets / JSON instead of real data. The mock screen also opens in a plain browser at `http://localhost:4842/?mock=1` while the dev server runs (`bun run dev:web`)
- `TOMARIGI_QUERY`: initial screen. Join `tab=concierge` (the Concierge tab; with `TOMARIGI_MOCK=1` also `concierge=`) / `tab=perch` / `tab=events` / `dialog=add-folder` (the add-folder dialog; with `TOMARIGI_MOCK=1` the default folders of every agent are listed) / `debug=1` / `preset=<id>` (initial mock preset; `preset=asking` shows the "?")  / `cycle=<seconds>` (mock: every few seconds changes one thing on the birds in turn, a bubble, a tool line, a watch link, a bird joining or leaving, a done and a needs reply event (chirped and read aloud); logged as `[mock-cycle]`) / `panel=0` (mock: hides the mock controls) / `birds=<n>` (mock: adds n plain birds) / `concierge=<text>` (mock: shows the concierge with that advice about the first bird that needs a reply; empty for a default line, in Japanese on a Japanese screen, `none` for no advice; without it the real concierge is asked only with a saved key) / `conciergeSuggestions=none` or `conciergeSuggestions=stale` (mock, with `concierge=`: the concierge's bubble has no suggestions, or one more about a working bird as if it had needed a reply, so it shows dimmed) / `focusable=1` (mock: birds, rows, and the session names in the concierge's bubble look clickable; a click only logs `[mock] focus <id>`) / `tint=0` (verify build: skips the greenish background, so screenshots show the everyday look) / `keystore=unavailable` (settings as on a Linux computer without a key store) / `speech=none` (settings as on a system without a speech engine) / `update=<status>` (settings' Updates section in that status: `checking` / `upToDate` / `checkFailed` / `available` / `downloading` / `installing` / `installFailed`) with `&`
- `TOMARIGI_FOCUS_TEST="<config_dir>|<sessionId>|<return tty>"` (or `"pid=<pid>|<return tty>"` for a process of any agent): 3 seconds after launch, jumps to that session's terminal pane, then 1.5 seconds later jumps back to the return pane (logs `[focus-test] -> Pane ...` with the terminal and how it was found)
- `TOMARIGI_FADE_TEST=1`: "Fade until hovered" self-test. 4 seconds after launch, shows the faded Garden as clicking the window handle would, keeps it shown for 6 seconds as if the cursor were in the window, then lets it fade again (logs `[fade-test] reveal` and `[fade] revealed=...`)
- `TOMARIGI_MODE_TEST`: window mode self-test. `1` cycles standard → floating → standard → maximized → full screen → floating every 5 seconds; `normal` just switches to the standard window
- `TOMARIGI_IMPORT_KEY=<anthropic|openai>`: saves the first line of stdin as that provider's API key (for checking without operating the settings screen by hand; only the length is logged)
- `TOMARIGI_LOCAL_AI="<base URL>|<model>"`: sets up Local AI with that server and model, chooses it for summaries and the concierge, and logs the connection test result (`[keys] imported local ...`)
- `TOMARIGI_SETTINGS_FILE=<path>` (debug builds only: dev and the verify .app): uses that file as `settings.json` for the run, with its `README.md`, `settings.schema.json` and `settings.invalid.json` beside it and its copy of the applied values at `<path without .json>.applied.json`, so a check doesn't touch the build's own settings
- `TOMARIGI_SETTINGS_TEST=1` (debug builds only): opens the settings window as the menu item does, opens it again at a section, hides the floating window while the settings page changes sound, readout, the concierge's look, an icon set and the window mode through its own controls, then closes the window and opens it again, logging each step as `[settings-test]` (where the floating window reloads a setting: `[settings-sync] main reloads <key>`). The values the floating window applied are in the settings file meanwhile
- `TOMARIGI_LOCAL_TTS="<openai|voicevox>|<base URL>|<voice>|<model>"`: chooses a local TTS server as the readout voice (the model only for `openai`), turns "Read aloud" on, and logs its sample request (`[voice] for=test ...`; where the WebView wants a click before audio plays, it logs `error=audio`). Each readout through a server logs `[voice] for=<done|waiting|concierge|test> server=<kind> ms=<n> used=<server|system|none>`
- `TOMARIGI_KEY_BACKEND=webview`: stores keys in IndexedDB instead of the Keychain, in any build including dev (for testing the IndexedDB → Keychain migration)

### Other notes

The dev server doesn't watch `src-tauri` (cargo rebuilds it) or `.claude` (agents' worktrees: adding or removing one used to reload the dev app's page; `server.watch.ignored` in vite.config.ts).

Where BYOK API keys are stored is decided at launch (KeyStore in src-tauri/src/keys.rs); see "BYOK API keys" in docs/design/byok-api-keys.md.

Logs are appended to `~/Library/Logs/tomarigi-desktop/app-log.txt` (`~/.local/state/tomarigi-desktop/app-log.txt` on Linux, `%TEMP%\tomarigi-desktop\app-log.txt` on Windows). Past 10 MB the file becomes `app-log.1.txt` and a new one starts.

The Rust tauri crates are pinned to match `@tauri-apps/api` on the npm side; see the comment in `src-tauri/Cargo.toml`.

## License

MIT (see LICENSE). The character images (`src/assets/`) were generated with OpenAI's gpt-image and are distributed under the same MIT license.
