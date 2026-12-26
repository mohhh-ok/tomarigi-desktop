# Shared tables for reports

Read by both the bun tests and the Rust tests, so the report command (Rust, `src-tauri/report-send`) and the report window (markdown-it.js) give the same results (docs/design/reports.md "Tests that keep the command and the window giving the same results").

- `sources.json`: Markdown → each image's `src`. Its `srcs` are what the window's markdown-it gives (`tests/report-media.test.ts`); `src-tauri/report-core/tests/shared_tables.rs` checks the command gives the same. A new row: write `name` and `markdown`, take `srcs` from `mediaSources(reportMarkdown(), markdown)`, and run both tests
- `classify.json`: a `src` → where the file comes from, on Unix and on Windows (Rust)
- `secrets.json`: Markdown → its `:secret[…]` fields in order, `malformed` when the braces can't be read (both)
- `asks.json`: Markdown → whether it has a button, an answer field or a secret field for the user, which a report sent with `--closable` may not (both)
- `secret-values.json`: a made-up secret → how it is `written` after `KEY=` and which readers would read it differently, or why it is `refused` (both; `differs` is the page's alone)
- `env-files.json`: a file → what saving `n w` as `KEY` does to it (`act`, `after`, whether `sh` misreads the line whatever the value), or `why` not and on which line (Rust)
- `sniff.json`: a file's first bytes (`hex`, then `text`) → its kind, MIME type and extension, or `null` (Rust)
