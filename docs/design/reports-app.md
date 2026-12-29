# The app with reports only

A second app built from this repo, for people who want reports from their agents ("Reports") without the birds. Tomarigi keeps its reports as they are.

Status: step 1 of "Order of the work" is built ("Detailed design of the border"). Step 2 is built and released since 0.36.0 ("Detailed design of the reports app"), step 3 is published (https://moh-tech.net/hatobumi/ ), and step 4 is done ("The trademark search").

Decided by the user (2026-12-29):
- Its name is Hatobumi (鳩 + 文, a letter a pigeon carries; "the reports app" below), chosen over Hatobue, Fumibako, Tomarigi Reports, Buncho, Tsubamebin, Karigane and Torifumi. Looked up the same day: no GitHub repository, npm package or App Store app (Japan) of that name, and hatobumi.com and hatobumi.app not registered. Trademarks: "The trademark search" below
- It is for people who want only the reports (chosen among the reasons for splitting reports from Tomarigi)
- One repo, two builds, an introduction page for each (「repoはひとつで、紹介ページを分けることを考えてる。ビルドも2つ生成する感じ。どう？」)
- The shape Claude then proposed and the user approved: the same code, differing in name, icon, identifier and whether the birds are in; one version number, released together; no bird window, the app lives in the menu bar; a report's window opens by itself from the start (the switch is off from the start in Tomarigi); the first launch shows the settings' "Reports"
- Tomarigi keeps reports; someone who installs both chooses in the settings which app receives them

Everything else below is Claude's own decision, and may be changed.

## The user's first minutes

1. The user finds the reports app's own page, downloads it from there and opens it. The page doesn't ask them to know Tomarigi
2. The settings window opens on "Reports", with a row for each agent and its "Turn on" button, and a switch to start the app at login. With neither agent installed, it says which agents it works with, and a row gets its button once its agent is installed
3. The user presses "Turn on" for the agent they use, and the row says to start a new session and ask for a report
4. The agent sends a report. Its window opens by itself, without taking the keys from the app the user is typing in
5. The user comments and sends, as in Tomarigi

## Requirements

- A1. No birds, tabs, bubbles, concierge or summaries, in the app or in its settings, and nothing asks for an AI key
- A2. Everything the report window does in Tomarigi works: comments, buttons, answer and secret fields, media, attachments, search, going to the session's pane, closing the session with the report, the close request. Where going to a pane needs more set up (an editor's extension, a permission), the app's own page and settings say so
- A3. A report that comes is noticed with no bird window: its window opens by itself unless the user turned that off. With it off, the menu bar icon shows that a report waits, and the report is opened from there
- A4. A report is named after its session by the same rule as in Tomarigi
- A5. The answer to a close request ("Close requests") is noticed as a report is, also with no report window open, with what it offers in Tomarigi (going to the pane, closing it)
- A6. With nothing waiting, the user can still open the app and learn how to ask for a report
- A7. Reports, settings and Quit can be reached without the menu bar icon, which may be hidden or missing (a crowded menu bar, a Linux desktop without a tray): opening the app again is enough
- A8. After the computer restarts, reports work again without the user having to remember the app, if they turned starting at login on
- A9. Someone with both apps gets each report in one of them only, sees in both apps' settings which one receives reports for each agent, and can change it there, both ways. Installing or starting one never takes reports away from the other. A report already waiting stays in the app it came to
- A10. When the app that receives reports is removed, the other one's settings show that reports go nowhere, and one press there brings them to it
- A11. What the agent says to the user, and what a permission request shows, names the app that receives the reports
- A12. Each app updates to its own next version by itself, never to the other app
- A13. Tomarigi's users notice nothing: its name, settings, data, registered skill, updates and download links stay
- A14. macOS, Windows and Linux, and every language Tomarigi has
- A15. Each app has an introduction page of its own, in Japanese and English, that stands without the other and links to it

Pass/fail, on macOS with released builds (Windows and Linux as far as CI goes, as RB14 in "Reports"):
- On an account with neither app: go through the first minutes above with Claude Code and with Codex; the same with neither agent installed, then installing one
- With opening by itself off: a report comes, the icon shows it, and it opens from the menu
- With the icon hidden: opening the app again reaches the waiting report, the settings and Quit
- Log out and in with starting at login on: a report arrives
- Each control of the report window pressed once in the reports app; a close request answered with the window closed
- With both installed: register in one, then the other; each time a report comes to the one registered last and the settings of both say so; restart both and see that it stays; remove the one that receives and bring reports to the other
- The reports app beside a Tomarigi from before the split: neither breaks the other's skill, and either can take the reports
- An older version of each app installed together: each updates to its own new version
- Tomarigi updated from the version before the split: settings, registered skill and reports work with nothing done by hand

## Basic design

- One codebase, one version number, one tag, one GitHub Release holding both apps' files. Reason: two version numbers would need two "latest" releases, and GitHub has one per repo, which both the updater and the download links read
- Each app has its own identifier, name, icon, data folder and update file (`latest.json` stays Tomarigi's; the reports app gets another name on the same release). The identifier is fixed before the first release, since changing it later loses users' settings. `dir_for` in `report-core` has to learn it: today it gives an identifier it doesn't know Tomarigi's own data folder
- What an app includes is decided when it is built: the identifier says which app it is. A choice inside Tomarigi to turn the birds off isn't planned
- The parts reports need from the rest go through a narrow border: a session's name, going to and closing its pane, whether it still runs, and telling the user that a report or an answer came. Tomarigi answers the last with the concierge, the reports app with its window and icon. The report code doesn't import birds or the concierge
- The skill keeps its name, `tomarigi-report`, in both apps, so files users pasted the lines into keep working. The last app registered receives the reports, as for two builds today (RB10); the other's settings row names the app that has it and offers to replace it. The mark in the skill's folder stays one that a Tomarigi from before the split takes as its own kind, since otherwise it couldn't take the reports back (`report_skill.rs`)
- The app's name in the command's messages and in the skill's text comes from the app that registered it
- The menu bar menu: the waiting reports (or that none waits), opening the app, Settings…, Update, Quit. Opening the app again while it runs opens the report window, which has a way to the settings, where Quit is too
- The report window opens also with nothing waiting, and then says how to ask for a report. The answers to close requests are shown in its list, and an answer opens the window or marks the icon by the same switch as a report
- Settings: Reports (with opening by itself, and starting at login, off until the user turns it on), Watched folders (Claude Code's folders decide where the skill goes), Read aloud (a report or an answer has come; off from the start), Updates, Settings file. They aren't shared with Tomarigi
- Stored: what reports store today, in the app's own data folder with the same clean-up. No event history

## Screens

The user approved the three samples below for building (2026-12-29). They are pictures made over Tomarigi's screens, in Japanese; what they show is settled, the exact sizes aren't.

- First launch (`reports-app/first.png`): three numbered steps (turn on for the agent used, start a new session, a request to try with a Copy button), then the two switches (open the window when a report comes; start at login), then a closed part for when no report comes, holding the lines to paste
- The report window with nothing waiting (`reports-app/empty.png`): how to ask for a report, and a link to the settings; at the left the sessions asked whether they can be closed, each with its answer, showing the terminal, closing the session, and taking the notice away
- The menu (`reports-app/menu.png`): each waiting report by its title, with its session and time; opening the app, Settings…, Update…, Quit

To put right while building (left from the reviews of the samples; the user was told):
- "Watched folders" says what the folders are for
- An answer has no ×: beside "It can be closed" it read as closing the session. "Dismiss notice", in words, stands with the other buttons
- One word for a session throughout (the first launch says 会話, the other window セッション)
- The request to try doesn't wrap its last two characters, and the first window's end isn't cut off at the default size

## Order of the work

1. The narrow border of "Basic design", inside Tomarigi alone. Nothing a user sees changes
2. The reports app as a second build: identifier, icon, data folder, window and menu, settings, updates, release
3. Its introduction page and Tomarigi's link to it, once there is an app to take pictures of
4. The trademark search, before the first release

## The trademark search

Searched on 2026-12-29 in WIPO's Global Brand Database (https://branddb.wipo.int ), which had the Japan Patent Office's marks up to 2026-12-22. It is a look by eye, not a legal opinion.

- Name: no mark contains "hatobumi", and none is exactly 鳩文, ハトブミ or はとぶみ. None of the 90 closest spellings is the same word
- Icon: compared as a picture ("Conceptual similarity") with Japanese marks in class 9 and class 42, the first 60 of each looked at
  - The first icon, a white folded pigeon facing left with a raised wing, came near several flat white pigeons in a square with the same pose, some with green. The user had it changed for that
  - The icon now, a folded pigeon facing right with a letter in its beak: none of those marks is among the first 60 any more. One mark in both classes has the same subject, a bird with an envelope in its beak, drawn in thin lines in a light blue circle and facing left
- Not done: J-PlatPat's search by how a name sounds (it shows a maintenance page to an automated browser), and a patent attorney's view

## To check before the detailed design

Where each was answered: the last four rows of "Where each point is met" in "Detailed design of the reports app".

- Naming, opening by itself and going to the pane run in the floating window's page today. Whether a page whose window is never shown keeps running on each platform, or that work moves elsewhere: answered in "Whether a page whose window is never shown keeps running" and, measured on macOS, in "The page that isn't shown"
- Which permissions macOS asks for in the first minutes (reading the agents' folders, controlling the terminal)
- The editor extension that takes the user to a pane is Tomarigi's by name and by its folder: whether one extension serves both apps
- How much longer a release takes with two apps signed and notarized

## Detailed design of the border

Claude's own decisions; may be changed. Only step 1 of "Order of the work": Tomarigi alone, nothing a user sees changes. "The report code" below is every file named for reports (`report-*`, `reports`, `use-report*`, `open-reports`, `mock-reports`, `mock-secrets`, `mock-attachments`) or close requests (`close-requests`, `use-close-requests`), and `settings/report-settings.tsx`, but not `report-lines.tsx` (Tomarigi's) nor `use-report-host.ts` (each app's side of the border), as below; in Rust `report_*`, `reports`, `close_requests` and `secret_write*`.

### Checked before designing the border

- The page: 52 files (`report-lines.tsx` counted) import 24 files outside the report code, and through them reach 87. All of the reach into the birds comes through a few: the bird's type and what is looked up by its id (`session-types`, `sessions`, `session-of-view`, `session-liveness`, `session-store`, `session-wake`, `codex-rollout`, `watched-deciders`), `voice`, `terminal-focus` (its result's type), `settings-store` (the setting for opening by itself, and the watched folders' type), `agents` (two names) and `settings-file-settings` (one word). The other files imported (words, clipboard, phrases, window events, following a list of the app's) know nothing of birds
- The report window's own page needs no bird already: it gets each report's name and `reach` with the list, and asks for going to the pane by an event. What uses the birds is `useReports` and `useCloseRequests`, both run by `App.tsx`, and `report-lines.tsx`, the concierge's lines
- Rust: the report code uses `focus` (going, closing, the permission to control the terminal), `liveness` and `session_db` (whether a session's process runs), and small shared modules. Those three read processes, terminals and the agents' files, not birds. The ties to the floating window are `window::current_mode()` (asked only to know whether the app runs in the background with no Dock icon, so the app in front is remembered), `window`'s helpers for a native window, the label `main` in `reports_go_to_session`, and the check `TOMARIGI_GO_PROBE`, which switches the floating window's mode

### Whether a page whose window is never shown keeps running

It can't be relied on for a poll by a timer. Events are safer, and what a user would miss must not depend on the page.

| | What is known | From |
| --- | --- | --- |
| macOS, measured | The floating window's page, 2 s after being hidden, answered an event in 1 to 4 ms in both window modes. Never shown, for 15 minutes: "The page that isn't shown" | docs/design/reports.md "Going to the session's pane (R22)", Tests |
| macOS, documented | A web view "that's not in a window" is suspended unless the policy is `none` (macOS 14 and later; `backgroundThrottling: "disabled"` in Tauri). Apple doesn't say whether a hidden window counts. A WebKit fault let `none` suspend all the same; fixed in its sources in March 2024, in which macOS isn't said | Apple's `WKPreferences.InactiveSchedulingPolicy`, WebKit bug 270609, `tauri-utils` |
| macOS, reported | One user of Tauri: a window hidden to the tray was suspended until the policy was `none`; timers then still ran only about every 2 s | tauri issue 5250 |
| Windows | Chrome runs a hidden page's timers once a second, and once a minute after 5 minutes hidden (chained timers, a silent page). Whether WebView2 does the same isn't said; of a view that isn't visible it says that some tasks run less often. Tauri has no setting for it there | Chrome 88's article on timer throttling, WebView2's `IsVisible`, `tauri-utils` |
| Linux | Nothing found, for or against | |

What follows:
- The work stays in a page and isn't moved to Rust: a report's name, and whether a session works, come from the scan of the transcripts (`sessions.ts` and what it uses), all in TypeScript. Moving it means a second copy of its rules, or rewriting Tomarigi's scan
- The hooks don't care which page runs them, nor what sets off the next poll: both come through the border. So step 2 can run them in a page of the reports app that is never shown, with the policy `none` on macOS and the poll set off by an event from the app's own loop (Rust's thread) in place of `setInterval`
- In step 2, noticing a report mustn't wait for that page: Rust opens the window, or marks the icon, when the page hasn't answered within the wait there is today (`AUTO_OPEN_WAIT_FOR_SESSIONS_MS`, 5 s), named by the folder until the page names it. Not in step 1, since it changes how Tomarigi opens a report
- Not tried: macOS before 27, Windows, and Linux (X11 and Wayland). Step 2 is designed so that a report is noticed there even if the page stops

### The border on the page

`src/lib/report-host.ts` is all the report code knows of the rest: types and pure functions, importing nothing of the sessions.

```ts
export interface ReportHost {
  sessions: ReportSession[];  // their names, and that they still run: one that ended isn't here
  sessionsRead: boolean;      // the first scan has ended
  poll: unknown;              // a new value on each scan
  parentOf(threadId: string): string | undefined;  // a Codex child's parent
  askAbout(sessions: AgentSession[]): void;        // the deciding sessions to look for in the watched folders
  isWatched(session: AgentSession): boolean;       // found there by the last scan
  canFocus(id: string): boolean;                   // going to the pane
  goToSession(id: string): Promise<FocusResult>;
  notice: {                                        // telling that something came
    reportCame(name: string): void;
    closeAnswered(line: CloseRequestLine): void;
  };
}

export interface ReportSession {
  id: string;                 // the host's own: the report code only hands it back
  agent: ReportAgent;
  sessionId: string;
  name: string;
  chicks: { id: string; name: string }[];
  state: "working" | "waiting" | "stopped";
  sinceMs: number;            // since its last write, at the scan
  transcript?: { path: string; size: number; modified: number; saidAt: number; inputAt?: number; turnAt?: number };
  startedAgainAt: number;
  pane(): { root: string; jumpPid: number | null } | undefined;  // closing the pane: where Rust looks for it
  wakePending(now: number): boolean;
}
```

- Closing a pane needs more than a key, since Rust checks right before closing that the session is as the page saw it: `transcript` and `pane` are what `close_requests_pane` and `reports_closable_seen` take today, unchanged. `pane` and `wakePending` are asked when used, since the scan changes the pids and the wakes in place
- Tomarigi's side is `src/lib/sessions-for-reports.ts` (pure: birds in, `ReportSession`s out, in the same order) and `src/perch/use-report-host.ts`, which puts the host together from what `App.tsx` has. `goToSession` is `App.tsx`'s, so a jump still counts for the concierge. `notice` reads aloud when "Read aloud" is on, as today
- What decides when to notice stays in the report code: once per report and per answer, not one older than `NOTICE_FRESH_MS`, not in the mock (`reportsToNotice`, `answersToNotice`). One counts as noticed also with reading aloud off, as today, so turning it on reads nothing old
- `useReports(enabled, mock, host)` and `useCloseRequests(mock, host)` replace their eight and six arguments. Their effects keep their conditions and order
- The concierge's lines (`report-lines.tsx`) are Tomarigi's answer to "a report came", not report code: the reports app shows the same things in its window and menu. The file stays where it is and may import both sides

What moves. No file of the report code does: a new folder would change paths all over the docs, tools and tests, and the names already tell.

| What | From | To |
| --- | --- | --- |
| `FocusLevel`, `FOCUS_LEVELS`, `FocusResult` | `terminal-focus.ts` | `lib/focus-result.ts` |
| `KEY_REPORTS_AUTO_OPEN` with its load and save (same key, same default) | `settings-store.ts` | `lib/report-auto-open.ts` |
| The word for showing a file in the file manager (`REVEAL`) | `settings-file-settings.tsx` | `perch/settings/reveal.ts` |
| The names "Claude Code" and "Codex" | `agents.ts` | `lib/agent-names.ts`, which `agents.ts` reads |
| `ReportAgent` | `session-of-view.ts` | `lib/report-host.ts` |
| Matching a bird to its session, `startedAgainAt`, the pane's place, the pending wake | `session-of-view.ts`, `close-requests.ts`, `report-closable.ts`, `use-close-requests.ts` | `lib/sessions-for-reports.ts` |

### The border in Rust

`src-tauri/src/report_host.rs`: what the app tells the report code once, at setup, before any window opens.

```rust
pub(crate) struct ReportHost {
    /// The label of the window whose page has the sessions: `report-go` goes to it
    pub sessions_page: &'static str,
    /// The app has no Dock icon now, so the app in front is remembered when a window opens, and given back
    pub in_background: fn() -> bool,
}
```

- Tomarigi gives `main`, and "the window mode is floating", read each time it is asked, so a switch of the mode counts at once as today
- `native_window.rs` takes `ns_window` and `is_or_goes_fullscreen` from `window.rs`, for every window's use
- `window_front.rs`, shared by the settings window and the report window, asks `report_host` instead of `window` too
- `TOMARIGI_GO_PROBE` moves from `reports.rs` to `go_probe.rs`, since it works the floating window
- Going, closing and whether a process runs stay direct calls of `focus`, `liveness` and `session_db`: both apps use them as they are, so an indirection would have one answer
- One tie is left on purpose: `settings_file.rs`, which the report code uses for the text size and the watched folders, applies the window mode when that field is edited. It goes with the reports app's settings (step 2), which decide what a settings file without a window mode is
- Commands, events, `app-commands.rs`, the folders and the log lines stay as they are

### The test that keeps the border

`tests/report-border.test.ts`, over the sources' text, type-only imports included:
- The page: everything reached from the report code, through any number of files, is report code or on a list of shared files written out in the test (those that know nothing of birds). A new import fails until someone adds it there on purpose
- Rust: every `crate::` module the report code names is report code or on a list of shared modules, and the shared ones name no others either. The settings file was a tie on both sides until step 2 ("The settings file without a window mode")
- The lists can't go stale: a name on them that nothing reaches fails
- The reading itself is tested: a type-only import, an `export … from` and a dynamic `import()` in a made-up text are all found, and the graph from `App.tsx` has the birds in it

### Order of step 1

Each is a commit that works by itself, with the typecheck and the tests of what it touched:
1. The small moves: the table's first four rows
2. `report-host.ts`, Tomarigi's side of it, the two hooks and `App.tsx`; the page's part of the test
3. Rust: `report_host.rs`, `native_window.rs`, `go_probe.rs`; Rust's part of the test

### Where each point of the border is met

| Point | Where |
| --- | --- |
| Basic design: the report code doesn't import birds or the concierge | "The test that keeps the border" |
| Basic design: a session's name | `ReportSession.name` and `chicks`, made by Tomarigi from the bird, so the rule stays one (A4) |
| Basic design: going to its pane | `canFocus`, `goToSession`; with no session known, `reports_focus_waiter` as today |
| Basic design: closing its pane | `transcript`, `pane`, `startedAgainAt`, `wakePending`, handed to the same commands |
| Basic design: whether it still runs | being in `sessions`, with `sessionsRead` and `poll`; `state` for whether it works; `parentOf`, `askAbout`, `isWatched` for a session that answers for another or has no bird; in Rust the waiting command's process, as today |
| Basic design: telling that a report or an answer came | `notice`, and the concierge's lines from the lists the hooks return |
| Basic design: the reports app answers that with its window and icon | step 2: it gives a `ReportHost` of its own |
| A2, A3, A5 (the reports app does what Tomarigi does) | the two hooks run on any `ReportHost`; the rest is step 2 |
| A13: Tomarigi's users notice nothing | keys, folders, skill, commands, events and words untouched; the shots of "Checks of step 1" |
| A1, A6 to A12, A14, A15 | steps 2 and 3: nothing in step 1 decides them |

### Checks of step 1

- `bun run typecheck`; the tests of reports, close requests, readout, jumping and settings; `cargo test --lib` for the Rust commit
- The existing tests of the pure rules (`report-reach`, `report-go`, `report-closable`, `close-requests`, `reports`) keep their cases and expected values, with the birds passed through `sessions-for-reports.ts`: they then test both sides together
- The mock's shots before and after, compared pixel by pixel with a fixed clock: the report window, the concierge's report and close request lines in the Garden and in the Concierge tab, the settings' "Reports", in Japanese and English
- The mock doesn't run what calls the app (naming, opening by itself, going to the pane, closing it). Their rules are in the tests; the wiring is checked once with a real report in the shot build on the check machine (docs/design/reports.md "Checked in the app (M2, `tools/report-app-shot.sh run` and `send`)")

## Detailed design of the reports app

Step 2 of "Order of the work". Claude's own decisions; may be changed. Built: all of "Order of step 2", and released first in 0.36.0. The released macOS build was started on the check machine: the settings opened first, a report sent to it opened its window by itself, and the update check read `latest-hatobumi.json`. Not tried yet: going from one released version to the next, which needs a second release. "Tomarigi" below is today's app, "Hatobumi" the reports app.

### Found before designing it

What would have broken with the two apps side by side:
- `report_core::dir_for` gives an identifier it doesn't know Tomarigi's own folder, so Hatobumi would have written its settings and reports into Tomarigi's
- On Linux a `.deb` puts every program in `/usr/bin` under its own file name (tauri-bundler's `debian.rs`). Both packages would own `/usr/bin/tomarigi-report-send` and `/usr/bin/tomarigi-desktop`, so the second couldn't be installed; and the skill's `send` falls back to `/usr/bin/tomarigi-report-send`, so Hatobumi's skill would have sent to Tomarigi
- `updater-json.ts` puts every signed bundle of a release into one `latest.json`. With two apps' bundles there, one app's entry would replace the other's
- On Windows and in an AppImage the skill is a copy, which stays when its app is removed. It then looks registered, though reports go nowhere (A10)
- The command says that the app isn't running when `handler.json` is older than 10 s. An app with no window on screen is what macOS slows down (App Nap), and a slow loop would refuse reports
- The unbundled dev builds of every identifier share one WebKit storage on macOS (`keys.rs`), so the store's name has to differ too

### Which app this is

One table in `report-core`, read by the app and by the command:

```rust
pub struct App {
    pub identifier: &'static str,  // net.mohtech.tomarigi-desktop | net.mohtech.hatobumi
    pub name: &'static str,        // as told to the user: Tomarigi | Hatobumi
    pub folder: &'static str,      // under the home: .tomarigi | .hatobumi
    pub receiver: &'static str,    // in the skill's mark: tomarigi | hatobumi
    pub program: &'static str,     // tomarigi-report-send | hatobumi-report-send
    pub log_folder: &'static str,  // tomarigi-desktop | hatobumi
}
pub const APPS: [App; 2];
/// The app and what follows its identifier: "" for the everyday build, "dev", "verify", …
pub fn app_of(identifier: &str) -> Option<(&'static App, &str)>;
pub fn dir_for(home: &Path, identifier: &str) -> Option<PathBuf>;
```

- `app_of` takes the identifier itself, or it followed by `.` and one name of letters, digits and `-`. Anything else is None, never Tomarigi's. `dir_for` keeps every path Tomarigi's builds have today
- An identifier not in the table can't be shipped: the command checks its own at compile time (a `const` assertion), and a test reads the identifier of every `tauri*.conf.json`. The app stops at launch with the reason in its output, before it touches a folder
- `src-tauri/src/this_app.rs` holds the app's own entry, set from the configuration before anything is logged. `log_dir()`, `reports_dir()` (whose fallback to Tomarigi's identifier goes), the settings file and the skill read it
- The page knows by a constant set when it is built (`VITE_APP`, read in `src/lib/this-app.ts`, and in `src/perch/main.tsx` to pick the boot: the bundler leaves the other one out only when the condition is in the same file), so the other app's pages aren't in the bundle. A test checks that each configuration builds the page and the command with its own identifier

| | Tomarigi (as today) | Hatobumi |
| --- | --- | --- |
| Identifier | `net.mohtech.tomarigi-desktop` | `net.mohtech.hatobumi`, with `.dev` and `.verify` |
| `productName`, main program | `tomarigi-desktop` | `Hatobumi`, `hatobumi` (`mainBinaryName`) |
| Data | `~/.tomarigi/` | `~/.hatobumi/` |
| Log | `…/Logs/tomarigi-desktop/` | `…/Logs/hatobumi/`, the same on Linux and Windows |
| Page's store | IndexedDB `tomarigi` | IndexedDB `hatobumi` |
| Update file | `latest.json` | `latest-hatobumi.json` |
| Dev page's port | 4842 | 4852 |

The installer's folder, its uninstall entry and the package's name follow `productName`, the single instance and the web view's folder the identifier, so they are apart with nothing more done. The handover folder (`tomarigi-reports/<identifier>/`) is too.

Configuration: `tauri.hatobumi.conf.json` is merged over `tauri.conf.json` (JSON Merge Patch: an array replaces the whole array), then `tauri.hatobumi.bundle.conf.json`, or the `.dev` / `.verify` one. It has the names, `app.windows` (the page of "The page that isn't shown" alone), its icons, its own `InfoPlist.strings` (what macOS shows when the app asks to control the terminal, naming Hatobumi and no bird), its update file, and `security.capabilities: ["hatobumi"]`. Tomarigi's gets `["default"]`, so neither app takes the other's list.

### The files

- `src/hatobumi/`: `boot.tsx`, `sessions-page.tsx` (never shown), `settings-app.tsx`, `reports-section.tsx` (the first launch's section). Both apps' settings windows are made of `perch/settings-frame.tsx`, `perch/settings-sections.ts`, `perch/report-setup.tsx` and the sections in `perch/settings/`; each names its own sections. `src/perch/main.tsx` starts this boot or Tomarigi's. The report window is the same component in both; what only Hatobumi's has is in `perch/report-empty.tsx`, `perch/report-answers.tsx`, `perch/use-report-answers.ts` and `lib/report-answers.ts`
- `src-tauri/src/hatobumi/`: `mod.rs` (the setup), `menu.rs` (icon and menu), `arrivals.rs` (noticing), `answers.rs` (the answers to close requests), `login.rs` (starting at login). What `lib.rs` does for Tomarigi's window at setup moves to `perch_app.rs`, unchanged; `run()` picks one of the two by `this_app`
- The commands stay one list in one binary. What a page of Hatobumi may call is the capability `hatobumi`: files, sessions, focus, reports, close requests, settings, updates, and the system's and the local server's voice. Not the AI keys, the AI calls, the icon sets or the floating window's
- `tests/hatobumi-border.test.ts`: from Hatobumi's boot no bird, garden, bubble, tab, concierge, summary, AI key or judge file is reached. Parted for it: `voice.ts` (the voice itself is `lib/readout.ts`, a report's and an answer's words `lib/report-readout.ts`; the sessions' and the concierge's stay), `chirp.ts` (the AudioContext is `lib/audio-context.ts`), `settings-store.ts` (the chirps', the concierge's and the tab's are `lib/perch-store.ts`), `judge.ts` (two types, `lib/http-reply.ts`), `source.ts` (`use-roots.ts` needs two fields of it) and `settings-file.ts` (below). The scan (`sessions.ts`) is reached, as the sessions' names come from it (A4)

### The page that isn't shown

It keeps running on macOS. Measured on macOS 27.3 with a bare Tauri app whose windows were never shown, for 15 minutes: every one of the 20 events a minute was answered, at most 191 ms late, with the policy `none` and with the default one, and with and without the activity below. The app's own loop was at most 10 ms late. A 3 s `setInterval` in the page fired about every 4 s. With the screen locked, Hatobumi's debug build kept scanning for the 6 minutes it ran, and its page was loaded again at once when its process was killed; Tomarigi, whose scan is set off by a timer in the page, logged its first scan and then missed a session that started and ended (the same before the border was drawn; whether the timer stops there wasn't looked at). With the screen locked for an hour and a report sent at 0, 15, 30, 45 and 60 minutes, the page of a release build took in every one, at most 1.8 s after it was sent (an empty report window was open meanwhile). Not measured: a window made for a report after that hour with none open, longer than an hour, after sleep, macOS before 27, Windows and Linux. So events set the page to work, and no report waits for it.

- Its label is `main`, so what Rust sends to `main` today reaches it: `report-go`, the settings file's edits. Its window is never shown and has `backgroundThrottling: "disabled"`
- It scans the watched folders with `scanSessions`, as Tomarigi does, makes the sessions with `sessionsForReports`, and runs `useReports` and `useCloseRequests` with a `ReportHost` from `use-report-host.ts`: the same rule for names (A4) and the same guards for closing a pane
- The scan is set off by an event from the app's loop every 3 s (`sessions-poll`), not by a timer. The page scans at one unless it is still at the scan before, and answers with which of the two it is, so scans don't pile up
- With no answer for 60 s, or a scan that takes 20 minutes, the page is loaded again and the log says so: it may have hung, and nobody would see it. A long scan is told from a hung page because the first one can take over a minute (seen in a debug build with long transcripts), and loading the page again throws away what it has read
- When the page's process ends on macOS, Tauri loads the page again at once unless the app handles it (`on_web_content_process_terminate`), so a page that ends at the same place each time does so without a pause. Hatobumi handles it for this page: loaded again at once the first time, then after 10 s, doubling up to 10 minutes, and at once again after a scan has ended well. The 60 s above grows the same way. Reports open meanwhile, named by the folder
- On macOS the app holds an activity (`NSProcessInfo.beginActivity`, `UserInitiatedAllowingIdleSystemSleep`) for as long as it runs, so its loop isn't slowed; the Mac still sleeps when idle

#### Reading large transcripts

A transcript can be gigabytes long, and at launch some reads start from its top. What the scan holds at once of one file:

| Read | At once |
| --- | --- |
| The end of a transcript (`transcript.ts`, `codex-transcript.ts`, `agent-tail.ts`), and what was added since the last scan (`session-tail.ts`) | about 2 MB at most |
| A chick's signals, from the top (`scanChickSignals`) | 4 MB, widened only for a line longer than that |
| Codex's launches, from the top (`codex-children.ts`) | 1 MB, widened the same way |
| ChatGPT dots' logs (`agents.ts`, `chatgpt-dots.ts`) | 8 MB |
| Names, turns and launches, from the top (`scan_transcript_peers`, in Rust) | one line, one file at a time. While a session's first prompt hasn't come, only what was added is read |

A single line is still read whole whatever its length, as it can't be understood in parts.

### Noticing a report or an answer (A3, A5)

Rust does it, in `arrivals.rs`; the page only makes it better.

- When a report joins the list or an answer lands on a request, the icon is marked at once
- With "open the window when a report comes" on, the page is given `AUTO_OPEN_WAIT_FOR_SESSIONS_MS` (5 s) to ask for the window with the session's name, by the rules it has today (`autoOpenChoices`). If the report is then still waiting, not withdrawn and never opened, Rust opens the window itself, with the folder's name in the title until the page names it. A page that asks later finds the window open, which does nothing, as today
- An answer opens the window by the same switch and the same way: once the page has told of it with what can be pressed, or after the same 5 s without. One older than a minute (`NOTICE_FRESH_MS`), left from an earlier run, only marks the icon. "No answer" is found by the page from the session's state, so without the page it isn't noticed; the request then stays shown as being checked
- The window opens as Tomarigi's does by itself: it takes neither the front nor the keys. If it is already open, only its list changes
- The mark stays while a waiting report has never been shown in the window (one only added to the list of an open window hasn't), or an answer hasn't been on screen in the window. It is counted from the list each time, not kept
- The page reads aloud when that is on, as in Tomarigi

### The report window in Hatobumi

- Opening the app (its icon in Finder or the start menu, a second launch, "Open Hatobumi" in the menu) opens the window with the newest waiting report, or with nothing waiting. On macOS this is `RunEvent::Reopen`, since opening a running app there starts no second one; elsewhere the single-instance callback (A7)
- With nothing waiting it shows `empty.png`: how to ask, the request to try with Copy, and the link to the settings' "Reports"
- While reports can't come yet, it says that instead, since a request would bring nothing: which button to press in the settings, that they go to the other app now, or that no agent is on the computer, and a button that opens the settings. Rust decides it from the rows the settings show (`reports_not_ready`): ready once one agent has this build's skill. The window isn't given the rows, which name the user's folders. Looked at again when the window gets the focus
- Under the list are the sessions asked whether they can be closed, each with its answer, "Show the terminal", "Close the session" and "Dismiss notice", whose tooltip says that the session keeps running. An icon in a colour of its own at the row's start tells the four states apart. One that can be closed but has no "Close the session" says to close it in its terminal
- The reports and the answers scroll as one, so a low window doesn't leave either a strip; the heading and "Settings" stay. An answer counts as shown once half of its row has been on screen. One that comes below the list's end is scrolled to, unless the pointer or the keys are in the list
- In a narrow window they are in the list's drawer: it opens by itself when no report is there and an answer hasn't been on screen. The button that opens it counts them: "Report list (2), answers: 1"
- These rows' states are worked out by the page that isn't shown, which has the transcripts. It hands Rust the lines at each scan (`reports_answers_set`), the window reads them (`reports_answers`, `reports-answers-changed`), and a press on one line of the list (`reports_answer_press`) goes back as an event (`report-answer-press`: go or close), as `report-go` does today; what didn't work comes back on the line. Taking the notice away needs nothing of the session, so Rust does it. A request that changed and that the page hasn't told of is listed from its file, without the two buttons, so an answer shows also while the page is stopped. So the window can't name a pane or a file, and closing still passes `close_requests_pane`'s checks. Only Hatobumi's report window may call these commands (`HATOBUMI_REPORT_WINDOW_COMMANDS`, given through `ReportHost.window_permission`)
- At the bottom left "Settings" always shows, also with reports waiting (`reports_open_settings`)
- When the last report ends, the window closes as in Tomarigi, unless an answer is still shown in it: then it shows what it shows with nothing waiting, and the next report that comes. Closed by the user (its close button or ⇧⌘W, after the dialog), it closes with answers in it too: they are kept, and are there the next time it opens
- With nothing waiting ⌘W and ⇧⌘W close the window, which has no report to close
- In Tomarigi's window none of this shows: the concierge has it

### The icon and the menu

- The menu, made again when the list changes: a line with the count (or that no report waits), the waiting reports newest first, at most 10 and then "N more…", which opens the window; Open Hatobumi, Settings…, the update item, Quit Hatobumi. A click on the icon opens the menu, on every platform
- Two things differ from `menu.png`, for the system's menus have no such parts: a report is one line, "title — session · 0:37" ("12/28 23:05" for another day's, as in the window's list), with "• " before it until the window has shown it, by the same rule as the icon's mark, the title cut at 40 characters, in place of the session and time at the right edge (both the user's decision, 2026-12-29); and the mark on the icon is a dot in the icon's own colour, since macOS colours a menu bar icon itself, black or white as the bar needs. An orange dot would take a picture in fixed colours, wrong on one of the two bars. Windows and Linux show the app's icon with an orange dot
- Under the reports, parted by a line and under the window's heading for them, the answers the window hasn't shown yet, "• docs — It can be closed", which open the window: without them the icon's mark would be for nothing the menu has. Once shown they leave the menu, as the window has them
- The icon's tooltip has the count
- Where no icon shows, nothing depends on it: opening the app reaches the reports, the settings and Quit (A7), and windows open by themselves unless turned off. On Linux the app asks the desktop whether anything shows such icons (`org.kde.StatusNotifierWatcher`, `IsStatusNotifierHostRegistered`); when not, the note under the switch says that with it off nothing tells of a report. macOS doesn't tell an app that its icon is hidden for lack of room, so there the note says what to do: open Hatobumi again
- The app has no Dock icon, as Tomarigi with the floating window
- The app icon (Finder, the notes macOS shows, the taskbar) and the menu bar's are one picture: a folded-paper pigeon with a letter in its beak, white on green; the menu bar has its outline (the user's decision, 2026-12-29, in place of one with its wing raised: "The trademark search"). It isn't Tomarigi's bird, which is round and blue. `tools/hatobumi-icons.mjs` has the shapes and the colours and makes every file of `src-tauri/icons/hatobumi/`; at 32 points and below, and in the menu bar, the pigeon is shorter and the letter larger, since the large drawing's letter is lost there

### Settings

A window of its own as today, 760 × 720 at first (less on a smaller screen), so the end of the first launch's section isn't cut off. Sections: Reports, Read aloud, Watched folders, Settings file, Updates; under them "Quit Hatobumi" (A7).

- It opens by itself on "Reports" when `settings.json` wasn't there at launch, only then
- Reports, as `first.png`: the three steps, the two switches, then closed "When no report comes" with the lines to paste, and the attachments' deletion under it (RB12). A row in use says what its button does before it is pressed: the skill is removed and reports stop. Step 1 names the button its rows have, which is another one while the other app receives the reports. With no agent installed, step 1 says which agents it works with; a row gets its button when its agent is there, looked at again when the window gets the focus, as today
- The switches: opening by itself (on from the start in Hatobumi, so `report-auto-open.ts` takes its default from `this-app.ts`), and starting at login
- Going to a pane: lines at the end of the same section say that VS Code and Cursor need the extension, with a link, and that macOS asks once for each terminal app (A2)
- Read aloud: the switch, the volume and the voice (the system's or a local server's). No AI key anywhere
- Watched folders: Claude Code's and Codex's only, also when adding one. A line above says what they are for: Hatobumi reads the sessions there to name each report after its session and to find its terminal, and to add a folder when Claude Code's or Codex's records were moved. A folder added for Claude Code also gets a row in "Reports" (its skill goes beside `projects`, in `skills`), whose button must be pressed: an agent with a moved place doesn't read the skill in `~/.claude`; Codex's skill has one place, so no row comes
- One word for a session in every text: セッション in Japanese, "session" in English, and the word each language already uses in the report window. The first launch's step 2 changes to it
- The request to try is laid out so that its last line isn't a scrap (`text-wrap: balance` with the phrase breaks the app has), checked in every language at the window's smallest and first sizes

### The settings file without a window mode

`~/.hatobumi/settings.json`, with a README and a schema of its own (`src-tauri/settings-file/hatobumi/`). Its keys: `readAloud`, `readAloudVolume`, `readoutVoice`, `watchedFolders`, `defaultFolderLabels`, `openReportsOnArrival`, `reportTextSize`, `automaticUpdateChecks`. Any other key, `windowMode` too, is what an unknown key is today: left in the file and named as ignored.

This takes away the two ties step 1 left:
- Rust: `settings_file::init` is given what the app has (`SettingsApp`): its keys, its README and schema, and `accepted(app, field, value)`, called when an edit passed. Tomarigi's is `settings_tomarigi.rs`: it switches the window mode, and reads the mode to start in from what `init` returns. Rust has no defaults: the page fills them in at launch (`settings_file_fill`). `settings_file` no longer names `window`, and removing the old MCP token moves to Tomarigi's setup, so Hatobumi never touches the Keychain
- Page: `settings-file-fields.ts` keeps the shared keys and the conversions, `settings-file.ts` the checks of the shared keys; Tomarigi's own of both (chirps, AI, window mode, concierge, icon sets) go to `settings-fields-tomarigi.ts`, and each app's boot registers its table (`registerFileSettings`) before the store is first read. `kv.ts` stops with an error when none is. `use-settings-file.ts` is given the app's checks and what an earlier version kept elsewhere (`SettingsFileApp`; Tomarigi's is `settings-file-tomarigi.ts`). `readout-voice.ts` knows nothing of birds and joins the test's shared files
- `tests/report-border.test.ts` then follows every import, with nothing left out on purpose

Starting at login isn't in the file: the system holds it, and a copy could say otherwise. The section "Settings file" says so in Hatobumi.

### Starting at login (A8)

- `tauri-plugin-autostart`, with the entry named `Hatobumi`: a LaunchAgent on macOS, the user's `Run` key on Windows (which the uninstaller removes, as it is named like the product), or the machine's when it is turned on while the app runs as administrator, `~/.config/autostart` on Linux, where an AppImage is registered by its own path
- The entry starts the app with `--at-login`: no window opens then, and waiting reports are noticed as usual. Started any other way the window opens
- The switch shows what the system has, read when the section shows. At each launch an entry that is on is written again for the app that runs, if the program it names is gone (the app was moved). While that program is there it stays, so another copy opened once doesn't take it. An app that runs from a disk image or from where macOS keeps a quarantined app (`/Volumes`, `AppTranslocation`) never takes it
- Known limit: on macOS an entry turned off in System Settings still counts as on, since the plugin only looks for the file. The note under the switch says where macOS lists it
- Shown in the everyday build only: a dev or verify build would leave an entry for a file that goes away

### Which app receives (A9, A10)

The skill keeps its name and its place, so there is one receiver for each agent folder: the last one registered. Nothing registers, replaces or repairs another app's skill but a press on its button; at launch an app only refreshes its own copy, as today.

The mark, `tomarigi-app.json`:

```json
{ "app": "net.mohtech.tomarigi-desktop", "receiver": "hatobumi", "program": "<the app that made this copy>" }
```

- `app` stays Tomarigi's identifier in Hatobumi's too: that is what a Tomarigi from before the split looks at. It then takes Hatobumi's for another build of its own, offers "Replace" and can take the reports back. Its words, "another version of Tomarigi", can't be changed any more
- `receiver` is new. Without it the mark is Tomarigi's
- `program` is new and in copies only (Windows, AppImage: the AppImage file). When that file is gone, the copy is broken, as a link to a removed app is; the build that made it refreshes it at its next launch instead, for then the app was only moved. A copy from before the split has none and shows as registered until it is replaced; one press on "Replace" works all the same

| At the skill's place | State | The row says | Button |
| --- | --- | --- | --- |
| nothing | `missing` | not added | Turn on |
| this build's | `ours` | reports come here | Turn off |
| the other app's | `other-app`, with its name | reports go to Tomarigi (or Hatobumi); pressing brings them here from the next one, and that app's settings take them back | Receive in Hatobumi (or Tomarigi) |
| another build of this app | `other-build`, `other-checkout` | as today | Replace |
| a link or a copy whose app is gone | `broken` | the app that received them is gone, so reports go nowhere | Turn on |
| something else | `foreign` | as today | none |

- The new state is in Tomarigi too: the one change a Tomarigi user can see, and only with Hatobumi installed
- `receiver` is looked at before "a checkout of this repo", so a Tomarigi dev run doesn't take the skill back from Hatobumi at launch
- The next report goes to the new receiver, also from a session that began before: Claude Code and Codex both name the skill by the link's place and not by what it points to (seen in their transcripts), and the command is looked up at each send
- A report already waiting stays: its command runs from the app or the copy it started in, and waits in that app's folder. Replacing a copy that is in use moves it aside, as today
- A folder of Claude Code that only one of the apps watches shows only in that one. Both start with the same standard folders

### What the agent says (A11)

- The command takes the name in its messages, and in the reason Codex shows when it asks to run it outside the sandbox, from `app_of` its own identifier
- The skill's text is made for Hatobumi from the one in `skills/tomarigi-report/` by `scripts/build-skill.ts` when it is built, into a folder git ignores: the name, the folders of `allowed-tools`, the program's name in `send`, and the two sentences about the concierge. It fails when a sentence it replaces isn't there any more, or when "Tomarigi" is left anywhere but in the skill's name and in `TOMARIGI_NO_REPORT`, which stays one switch for both. Tomarigi's own text doesn't change
- The lines to paste name the skill's folder, not an app, so lines pasted for one app work for the other. The title of the Codex hook names the app it was copied from

### The editor extension

One extension serves both apps, as it is. It writes each window's terminals into `~/.tomarigi/vscode/` and answers the address opened; neither names the app that asks. So Hatobumi reads that folder too, the only thing it reads of Tomarigi's, and the extension makes it when Tomarigi was never there. A second extension would make people with both apps install two for one job. Its description names both apps from the next version; its name, Tomarigi, and its ID stay. Hatobumi's settings say that it is named Tomarigi and works with Hatobumi too, so its name surprises nobody.

### Languages (A14)

- `gen-locales.mjs` makes Hatobumi's words from the same table: "Tomarigi" becomes "Hatobumi", but not in `tomarigi-report`. Checked in all 43 languages: the name stands in the same letters in each message that has it, and both names end in "i", so the endings put on it (Turkish, Hungarian, Finnish, Korean and others) hold
- Words that name the concierge, a perch or birds are written anew for Hatobumi. Of the messages its pages use today those are `reportsSettingsAbout`, `reportsAutoOpenNote`, `duplicateRootMessage` and `setupIntro`; `reportListAskedToClose` in Japanese and other languages too, though not in English
- The words written anew are in `scripts/locales-hatobumi.mjs`, only in the languages whose text names those. `tests/hatobumi-border.test.ts` checks, in every language, that no "Tomarigi" is left but where it is meant (the skill, the extension, the other app's row), and that no message its pages use names the concierge, a bird or the perch in English or Japanese

### Updates and the release (A12)

- `updater-json.ts <tag> <out> --app <name>` takes the bundles whose file name starts with that app's `productName` and `_`, and writes that app's file. A bundle that belongs to neither app, or a missing platform of either, stops the release. A Tomarigi from before the split reads only `latest.json`, in which nothing changes
- Both files are signed with the same key, which doesn't tell the apps apart; so the script also checks that each address in a file is of its own app
- `release.yml`: the macOS, Windows and Linux jobs run once for each app (`matrix`), at the same time. Each app has its own fixed names (`Hatobumi-macOS.dmg`, `Hatobumi-Windows-setup.exe`, `Hatobumi-Linux.deb`, `Hatobumi-Linux.AppImage`), and the checks of the bundle and the binary take the app's names. Both apps share one Rust cache, saved by Tomarigi's jobs, since only the app crate differs. The draft is published only with both apps' files on it
- How much longer: next to nothing in time, for a second macOS job beside the first does the same work in the same 8.5 to 19 minutes (docs/release.md "How long the macOS job takes"). In one job after the other it would add 7 to 12: the app crate for both architectures (4m17s to 9m05s), the command (about 1 minute) and the signing and notarizing (about 2). Runner minutes double for the three platforms. 0.36.0, the first with both, took 16 minutes: macOS 9.5 for Tomarigi and 10.5 for Hatobumi, whose job started 5 minutes later

### Permissions in the first minutes

From the code, to be seen on a machine:
- Reading `~/.claude`, `~/.codex` and `~/.agents`, and writing the skill there: folders macOS doesn't guard, so nothing is asked
- Controlling the terminal: asked for each terminal app at the first press that goes to a pane or closes one, never when a report comes
- Starting at login: nothing is asked; macOS tells the user that an item was added
- A report that shows a file from the desktop, documents or downloads folder: the command copies it, so macOS asks for the terminal the agent runs in, as today

### Order of step 2

Each is a commit that works by itself, and Tomarigi's tests and shots stay as they are throughout:
1. `report-core`'s table and `dir_for`, `this_app.rs`, and the command's name from the table
2. The settings file's ties taken away, on both sides
3. The mark with `receiver` and `program`, and the row's new state in Tomarigi
4. `scan_transcript_peers` line by line ("Reading large transcripts")
5. The second build: configuration, capability, `perch_app.rs` moved out, the page that isn't shown with its loop, and the words
6. Noticing a report, the icon and the menu, and opening the app again
7. The report window with nothing waiting (until then opening the app does nothing when no report waits), and the answers: noticing one and its rows, together, since a mark needs a row that clears it
8. The settings with their item in the menu, the first launch, starting at login, and the icons (until then Windows and Linux show Tomarigi's in the taskbar)
9. The skill's text, the bundles, the updates and the release

3 goes out with a Tomarigi release before Hatobumi's first if there is one, so fewer people see "another version of Tomarigi".

### Where each point is met

| Point | Where |
| --- | --- |
| A1 no birds, no AI key | "The files": the test on what Hatobumi's boot reaches, and the capability without the AI commands; "Settings" |
| A2 everything the report window does; what needs more set up is said | the same window and Rust; "The page that isn't shown"; "The editor extension"; the line on panes in "Settings". The page's part is step 3 |
| A3 noticed with no bird window | "Noticing a report or an answer"; "The icon and the menu" |
| A4 the same names | `scanSessions` and `sessionsForReports` unchanged; the folder's name until then, as today |
| A5 the answer to a close request | "Noticing a report or an answer"; the rows in "The report window in Hatobumi" |
| A6 opening with nothing waiting | "The report window in Hatobumi" |
| A7 without the icon | opening the app again; "Settings" in the window and "Quit Hatobumi" in the settings |
| A8 after a restart | "Starting at login" |
| A9 one receiver, seen and changed in both | "Which app receives"; the table's `other-app` |
| A10 the receiver removed | `broken`, for links and, by `program`, for copies |
| A11 the name of the app that receives | "What the agent says"; `InfoPlist.strings` |
| A12 each its own updates | "Updates and the release" |
| A13 Tomarigi's users notice nothing | the table in "Which app this is" (its column is today's); `app` in the mark; the tests and shots after each commit |
| A14 platforms and languages | "Found before designing it" (Linux, Windows); "Languages"; the matrix |
| A15 its own page | step 3; the fixed download names are there from step 2 |
| Screens, first launch | "Settings" |
| Screens, nothing waiting | "The report window in Hatobumi" |
| Screens, the menu | "The icon and the menu", with the two differences |
| To put right: what the folders are for | "Settings", Watched folders |
| To put right: taking an answer away | "The report window in Hatobumi" |
| To put right: one word for a session | "Settings" |
| To put right: the request's last characters, the first window's end | "Settings": its first size, and the request's layout |
| To check: a page never shown | "The page that isn't shown"; Windows and Linux are left to CI and to what doesn't need the page |
| To check: permissions | "Permissions in the first minutes"; on the check machine |
| To check: the extension | "The editor extension" |
| To check: how much longer a release takes | "Updates and the release" |

### To try on the check machine

Without Hatobumi, each only when the machine's user agrees to it: the first brings up macOS's questions, the second needs the screen unlocked afterwards, and the third adds a login item. No decision above waits for them:
1. Tomarigi's shot build under a suffix never used there, so macOS has no permission kept for it: launched, a report sent and opened. Which questions macOS shows before anything is pressed. The questions are only looked at, not answered
2. The probe of a page never shown, for an hour with the screen locked, then after the Mac slept and woke
3. A LaunchAgent made by hand for the probe with `--at-login`: under what name the system lists it, what is said when it is added, and whether the file stays when it is turned off there. Removed after

With Hatobumi's verify build, after commits 6 and 8:
1. A report with the page stopped on purpose: the window opens within about 5 s with the folder's name, without taking the keys
2. With opening by itself off: the mark on a light and a dark menu bar, and the report from the menu
3. Opening the app from Finder while it runs, with and without a report waiting; Quit from the settings
4. An answer to a close request with the window closed: going to the pane, closing it, taking the notice away
5. Beside a Tomarigi from before the split: each takes the skill from the other, both restarted, then the receiving one removed
6. Log out and in with starting at login on: no window, and a report arrives. Turning it on writes the LaunchAgent only: launchd knows it from the next login, so without logging out it has to be loaded with `launchctl bootstrap` first

### To put right after the first release

None changes what the apps do, but for the first, the German texts and the login entry:
- In a narrow case the settings and the report window with no report name a different button for the same row
- What depends on a skill's state and on `is_hatobumi()` is spread over branches: one table of each
- The tests in `reports.rs` go into a file of their own
- `settings_file::SettingsApp` needs a name that says what it holds
- In German the settings file section says both "du" and "Sie": Hatobumi's own texts and those it shares with Tomarigi
- On Windows, starting at login turned on while the app runs as administrator can't be turned off without those rights: the entry is the machine's, auto-launch (0.6.1) passes over the refusal to remove it, and the switch stays on. To do: always write the user's own `Run` key, never the machine's
- The two settings folders' READMEs (`settings-file/`) are copies of each other for the most part

## Not in it

- Two repos, or a version number for each app
- A report from agents other than Claude Code and Codex (as "Reports")
