# Vendored crates

## mdurl

A copy of [mdurl](https://crates.io/crates/mdurl) 0.3.1 as published on crates.io, used through `[patch.crates-io]` in `src-tauri/Cargo.toml`. markdown-it 0.6.1 and report-core depend on it.

The changes:

- `idna = ">= 0.1.0, < 0.4"` in `Cargo.toml` became `idna = "1"`, because idna before 1.0.0 has RUSTSEC-2024-0421 (GHSA-h97m-ww89-6jmq). idna 1's `domain_to_ascii` and `domain_to_unicode` have the same signatures as 0.3's, so the code is as published.
- `#![allow(mismatched_lifetime_syntaxes)]` in `src/lib.rs`: as a path dependency its warnings aren't capped as a registry crate's are, and the current rustc warns on two of its signatures on every build.

The publish-only files (`.cargo_vcs_info.json`, `.cargo-ok`, `.github`, `.gitignore`) were left out, and `Cargo.toml.orig` is the `Cargo.toml` here. `LICENSE` is the original.

Remove this copy and the `[patch.crates-io]` entry once mdurl (or markdown-it) on crates.io accepts idna 1.0.0 or later.
