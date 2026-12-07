# Vendored crates

## mdurl

A copy of [mdurl](https://crates.io/crates/mdurl) 0.3.1 from crates.io with the changes below, used through `[patch.crates-io]` in `src-tauri/Cargo.toml`. markdown-it 0.6.1 and report-core depend on it.

The changes:

- `idna = ">= 0.1.0, < 0.4"` in `Cargo.toml` became `idna = "1"`, because idna before 1.0.0 has RUSTSEC-2024-0421 (GHSA-h97m-ww89-6jmq). idna 1's `domain_to_ascii` and `domain_to_unicode` have the same signatures as 0.3's, so this change needed no change to the code.
- `#![allow(mismatched_lifetime_syntaxes)]` in `src/lib.rs`: as a path dependency its warnings aren't capped as a registry crate's are, and the current rustc warns on two of its signatures on every build.
- `parse_url` in `src/parse.rs` parses as mdurl.js's `parse` does, so the report command finds the very `src` the report window's markdown-it.js gives (docs/design/reports.md "Finding the sources the way the window does"):
  - Where a host part is invalid, what is left of the host is put back before the rest of the URL (`rest = notHost.join('.') + rest`, the left-over part first, `unshift`), not by slicing the input at an offset counted back from its end. That offset skipped what the parse had already taken off between the host and the rest (a port, even a bare `:`; and, as https://github.com/rlidwka/mdurl.rs/issues/3 reports, the whitespace `trim` took off the end), so it fell inside a character and panicked on hosts like `x:😀:::a::?`, and elsewhere gave a URL other than mdurl.js's (`http://[::1/a.png`). report-send is built with `panic = "abort"`, so a report with such a link couldn't be sent.
  - A hostname longer than 255 becomes empty (`hostnameMaxLen`), before an IPv6 host's brackets come off, and an emptied IPv6 host stays empty.
  - Lengths are counted in UTF-16 units, as JS counts a string's: the 255 above, and the `x` put in for each non-ASCII letter before a host part is checked against its 63 (an emoji is two).
  - The input is trimmed of what JS's `trim` takes off (U+FEFF too, U+0085 not), and the part of an invalid host part after its valid start (`hostnamePartStart`'s `(.*)`) stops at `\r`, U+2028 and U+2029 as JS's `.` does.
  - `is_js_trimmed`, the test for what that trim takes off, is public, so report-core's `validate_link` trims the same way rather than with a copy of it.

  `report-core/tests/sources_never_panic.rs` runs hosts made of non-ASCII letters, `:`, `.`, `@` and brackets, and hosts around 255 long, through it; `tests/fixtures/reports/sources.json` has a row for each case above, which the bun test checks against markdown-it.js and report-core's test against the command, except `\r`: markdown reads it as a line break, so it never reaches a URL from a report.

The publish-only files (`.cargo_vcs_info.json`, `.cargo-ok`, `.github`, `.gitignore`) were left out, and `Cargo.toml.orig` is the `Cargo.toml` here. `LICENSE` is the original.

Remove this copy and the `[patch.crates-io]` entry only once a published mdurl (or markdown-it) takes idna 1.0.0 or later and `sources_never_panic.rs` and the `sources.json` table pass on it. report-core's `validate_link` calls `is_js_trimmed`, which only this copy has, so it moves into report-core when the copy goes. The upstream issue above is about the trailing whitespace only; the other cases above aren't reported there.
