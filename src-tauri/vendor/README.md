# Vendored crates

## mdurl

A copy of [mdurl](https://crates.io/crates/mdurl) 0.3.1 as published on crates.io, used through `[patch.crates-io]` in `src-tauri/Cargo.toml`. markdown-it 0.6.1 and report-core depend on it.

The changes:

- `idna = ">= 0.1.0, < 0.4"` in `Cargo.toml` became `idna = "1"`, because idna before 1.0.0 has RUSTSEC-2024-0421 (GHSA-h97m-ww89-6jmq). idna 1's `domain_to_ascii` and `domain_to_unicode` have the same signatures as 0.3's, so the code is as published.
- `#![allow(mismatched_lifetime_syntaxes)]` in `src/lib.rs`: as a path dependency its warnings aren't capped as a registry crate's are, and the current rustc warns on two of its signatures on every build.
- `parse_url` in `src/parse.rs`, where a host part is invalid: what is left of the host is put back before the rest of the URL as mdurl.js does (`rest = notHost.join('.') + rest`, the left-over part first, `unshift`), not by slicing the input at an offset counted back from its end. That offset skipped what the parse had already taken off between the host and the rest (a port, even a bare `:`; and, as the upstream issue below reports, the whitespace `trim` took off the end), so it fell inside a character and panicked on hosts like `x:😀:::a::?`, and elsewhere gave a URL other than mdurl.js's (`http://[::1/a.png`). report-send is built with `panic = "abort"`, so a report with such a link couldn't be sent. Upstream: https://github.com/rlidwka/mdurl.rs/issues/3 (the trailing-whitespace case, open with no fix as of 2026-12). `report-core/tests/sources_never_panic.rs` runs hosts made of non-ASCII letters, `:`, `.`, `@` and brackets through it.

The publish-only files (`.cargo_vcs_info.json`, `.cargo-ok`, `.github`, `.gitignore`) were left out, and `Cargo.toml.orig` is the `Cargo.toml` here. `LICENSE` is the original.

Remove this copy and the `[patch.crates-io]` entry once mdurl (or markdown-it) on crates.io accepts idna 1.0.0 or later and has the `parse_url` fix above.
