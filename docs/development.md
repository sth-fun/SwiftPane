[← Back to README](../README.md)

# Development & Contributing

This document covers local setup, automated checks, Release builds, CI/CD pipelines, and contribution guidelines for **SwiftPane**.

---

## Prerequisites (Windows)

- **Node.js** 20+ (CI uses Node 24)
- **Rust** stable MSVC toolchain (`x86_64-pc-windows-msvc` or `aarch64-pc-windows-msvc`) with `rustfmt` and `clippy`
- **Visual Studio Build Tools** (*Desktop development with C++* + Windows 10/11 SDK)
- **Microsoft Edge WebView2 Runtime** (pre-installed on Windows 11; available for Windows 10)

---

## Setup & Local Development

```powershell
# 1. Install dependencies
npm ci

# 2. Launch Tauri in hot-reload dev mode
npm run tauri dev
```

---

## Verification & Testing

Run the complete local CI gate before opening a pull request:

```powershell
# Frontend unit tests (Vitest + React Testing Library)
npm test

# Frontend TypeScript check & Vite bundle
npm run build

# Rust formatting, strict Clippy lints, and unit tests
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked
```

---

## Building Release Binaries

```powershell
# Build standalone portable executable:
# src-tauri/target/release/swift-pane.exe
npm run tauri build -- --no-bundle

# Build NSIS installer + standalone executable:
npm run tauri build
```

Note that [`src-tauri/build.rs`](../src-tauri/build.rs) tracks `icons/icon.ico` and Git commit history (`git rev-list --count HEAD`, or `SWIFTPANE_BUILD_NUMBER`) so PE resources update on icon changes and every binary embeds its build number.

---

## CI & Release Automation

- **Pull Request & Push CI** ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)):
  - `Frontend (Test & Build)` runs `npm test` and `npm run build` on Ubuntu.
  - `Windows (Rust & Release Check)` runs `cargo fmt`, `cargo clippy`, `cargo test`, and (on `main` pushes / manual dispatches) builds `swift-pane.exe` via `npm run tauri build -- --no-bundle`.
- **Tagged Release Pipeline** ([`.github/workflows/release.yml`](../.github/workflows/release.yml)):
  - Pushing a `v*` tag (for example `v0.1.0`) or manually dispatching with a `tag` validates manifest version consistency across `package.json`, `package-lock.json`, `Cargo.toml`, `Cargo.lock`, and `tauri.conf.json` via [`scripts/release-meta.mjs`](../scripts/release-meta.mjs).
  - Resolves `build` as total repository commit count (`git rev-list --count HEAD`) and embeds `SWIFTPANE_BUILD_NUMBER` into both the binary (**Settings → About**) and artifact filenames.
  - Builds portable executables for `amd64` (`windows-latest`) and `arm64` (`windows-11-arm`) named `swift-pane-v<version>-build<N>-windows-<arch>.exe`.
  - Extracts matching notes from [`CHANGELOG.md`](../CHANGELOG.md) via [`scripts/extract-changelog.mjs`](../scripts/extract-changelog.mjs) (falling back automatically to commit history if omitted) and publishes a public GitHub Release directly with SHA-256 checksums.
- **Project Release Skill** ([`.agents/skills/release/SKILL.md`](../.agents/skills/release/SKILL.md)):
  - Automates pre-flight checks, version bumping (`release-meta.mjs bump`), changelog updates, local CI verification, tagging, and watching the GitHub Release pipeline.

---

## Pull Request Guidelines

1. Fork the repository and create a focused topic branch from `main`.
2. Ensure all frontend and Rust checks above pass without warnings or skipped assertions.
3. Add or update unit tests for new behavior (Vitest / RTL on the frontend, `#[test]` modules in Rust).
4. Record user-visible changes under `[Unreleased]` in [`CHANGELOG.md`](../CHANGELOG.md).
5. Keep user-facing documentation in sync across [`README.md`](../README.md) and `docs/`.
