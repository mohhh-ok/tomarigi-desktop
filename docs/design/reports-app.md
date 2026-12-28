# The app with reports only

A second app built from this repo, for people who want reports from their agents ("Reports") without the birds. Tomarigi keeps its reports as they are.

Status: requirements, basic design, and the detailed design of the first step ("Detailed design of the border"); step 1 of "Order of the work" is built, the rest is not.

Decided by the user (2026-12-29):
- Its name is Hatobumi (鳩 + 文, a letter a pigeon carries; "the reports app" below), chosen over Hatobue, Fumibako, Tomarigi Reports, Buncho, Tsubamebin, Karigane and Torifumi. Looked up the same day: no GitHub repository, npm package or App Store app (Japan) of that name, and hatobumi.com and hatobumi.app not registered. Trademarks: only a web search, which found none; J-PlatPat is still to be looked up before the release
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
- The × on an answer says that it takes the notice away, not that it closes the session
- One word for a session throughout (the first launch says 会話, the other window セッション)
- The request to try doesn't wrap its last two characters, and the first window's end isn't cut off at the default size

## Order of the work

1. The narrow border of "Basic design", inside Tomarigi alone. Nothing a user sees changes
2. The reports app as a second build: identifier, icon, data folder, window and menu, settings, updates, release
3. Its introduction page and Tomarigi's link to it, once there is an app to take pictures of
4. The trademark search, before the first release

## To check before the detailed design

- Naming, opening by itself and going to the pane run in the floating window's page today. Whether a page whose window is never shown keeps running on each platform, or that work moves elsewhere: answered as far as documents go in "Whether a page whose window is never shown keeps running"; what is left is to be tried on machines
- Which permissions macOS asks for in the first minutes (reading the agents' folders, controlling the terminal)
- The editor extension that takes the user to a pane is Tomarigi's by name and by its folder: whether one extension serves both apps
- How much longer a release takes with two apps signed and notarized

## Detailed design of the border

Claude's own decisions; may be changed. Only step 1 of "Order of the work": Tomarigi alone, nothing a user sees changes. "The report code" below is every file named for reports (`report-*`, `reports`, `use-report*`, `open-reports`, `mock-reports`, `mock-secrets`, `mock-attachments`) or close requests (`close-requests`, `use-close-requests`), and `settings/report-settings.tsx`, but not `report-lines.tsx` nor `use-report-host.ts`, which are Tomarigi's side (below); in Rust `report_*`, `reports`, `close_requests` and `secret_write*`.

### Checked before designing the border

- The page: 52 files (`report-lines.tsx` counted) import 24 files outside the report code, and through them reach 87. All of the reach into the birds comes through a few: the bird's type and what is looked up by its id (`session-types`, `sessions`, `session-of-view`, `session-liveness`, `session-store`, `session-wake`, `codex-rollout`, `watched-deciders`), `voice`, `terminal-focus` (its result's type), `settings-store` (the setting for opening by itself, and the watched folders' type), `agents` (two names) and `settings-file-settings` (one word). The other files imported (words, clipboard, phrases, window events, following a list of the app's) know nothing of birds
- The report window's own page needs no bird already: it gets each report's name and `reach` with the list, and asks for going to the pane by an event. What uses the birds is `useReports` and `useCloseRequests`, both run by `App.tsx`, and `report-lines.tsx`, the concierge's lines
- Rust: the report code uses `focus` (going, closing, the permission to control the terminal), `liveness` and `session_db` (whether a session's process runs), and small shared modules. Those three read processes, terminals and the agents' files, not birds. The ties to the floating window are `window::current_mode()` (asked only to know whether the app runs in the background with no Dock icon, so the app in front is remembered), `window`'s helpers for a native window, the label `main` in `reports_go_to_session`, and the check `TOMARIGI_GO_PROBE`, which switches the floating window's mode

### Whether a page whose window is never shown keeps running

It can't be relied on for a poll by a timer. Events are safer, and what a user would miss must not depend on the page.

| | What is known | From |
| --- | --- | --- |
| macOS, measured | The floating window's page, 2 s after being hidden, answered an event in 1 to 4 ms in both window modes. Hidden for long, or never shown, wasn't measured | docs/design/reports.md "Going to the session's pane (R22)", Tests |
| macOS, documented | A web view "that's not in a window" is suspended unless the policy is `none` (macOS 14 and later; `backgroundThrottling: "disabled"` in Tauri). Apple doesn't say whether a hidden window counts. A WebKit fault let `none` suspend all the same; fixed in its sources in March 2024, in which macOS isn't said | Apple's `WKPreferences.InactiveSchedulingPolicy`, WebKit bug 270609, `tauri-utils` |
| macOS, reported | One user of Tauri: a window hidden to the tray was suspended until the policy was `none`; timers then still ran only about every 2 s | tauri issue 5250 |
| Windows | Chrome runs a hidden page's timers once a second, and once a minute after 5 minutes hidden (chained timers, a silent page). Whether WebView2 does the same isn't said; of a view that isn't visible it says that some tasks run less often. Tauri has no setting for it there | Chrome 88's article on timer throttling, WebView2's `IsVisible`, `tauri-utils` |
| Linux | Nothing found, for or against | |

What follows:
- The work stays in a page and isn't moved to Rust: a report's name, and whether a session works, come from the scan of the transcripts (`sessions.ts` and what it uses), all in TypeScript. Moving it means a second copy of its rules, or rewriting Tomarigi's scan
- The hooks don't care which page runs them, nor what sets off the next poll: both come through the border. So step 2 can run them in a page of the reports app that is never shown, with the policy `none` on macOS and the poll set off by an event from the app's own loop (Rust's thread) in place of `setInterval`
- In step 2, noticing a report mustn't wait for that page: Rust opens the window, or marks the icon, when the page hasn't answered within the wait there is today (`AUTO_OPEN_WAIT_FOR_SESSIONS_MS`, 5 s), named by the folder until the page names it. Not in step 1, since it changes how Tomarigi opens a report
- To be tried on machines before step 2's own detailed design, with a page never shown and left for over 10 minutes: whether an event is answered, and how often a timer fires, on macOS 14 or later and before it, on Windows, and on Linux (X11 and Wayland)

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
- One tie of the page is left, the same as Rust's `settings_file` → `window`: `settings-file-fields.ts`, the table `kv.ts` reads for every setting, imports the concierge's look, the window mode and the readout voice for their fields. The test names these three imports and doesn't follow them. They go with the reports app's settings (step 2)
- Rust: every `crate::` module the report code names is report code or on a list of shared modules, and the shared ones name no others either, with `settings_file` → `window` as the one exception, written with its reason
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

## Not in it

- Two repos, or a version number for each app
- A report from agents other than Claude Code and Codex (as "Reports")
