# The app with reports only

A second app built from this repo, for people who want reports from their agents ("Reports") without the birds. Tomarigi keeps its reports as they are.

Status: requirements and basic design; nothing is built.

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

- Naming, opening by itself and going to the pane run in the floating window's page today. Whether a page whose window is never shown keeps running on each platform, or that work moves elsewhere
- Which permissions macOS asks for in the first minutes (reading the agents' folders, controlling the terminal)
- The editor extension that takes the user to a pane is Tomarigi's by name and by its folder: whether one extension serves both apps
- How much longer a release takes with two apps signed and notarized

## Not in it

- Two repos, or a version number for each app
- A report from agents other than Claude Code and Codex (as "Reports")
