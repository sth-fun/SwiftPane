---
name: release
description: >-
  Automates preparing, validating, tagging, and directly publishing SwiftPane
  releases to GitHub without manual draft confirmation. Use whenever the user
  asks to cut, bump, prepare, tag, or publish a SwiftPane release.
---

# SwiftPane Autonomous Release Runbook

Use this project-level skill when cutting a **SwiftPane** release. All version bumps, changelog updates, local CI gates, tagging, and GitHub Release publication run end-to-end without waiting on a Draft approval step.

Always use PowerShell 7 (`pwsh`) on Windows and keep relative paths anchored at the `swift-pane` repository root.

---

## Steps

### 1. Pre-flight Checks
Verify you are on `main`, synced with `origin/main`, and have a clean working tree:

```powershell
git status --short
git branch --show-current
git fetch origin main --tags
git rev-list --left-right --count HEAD...origin/main
```

Stop and resolve uncommitted work or branch divergence before continuing.

### 2. Resolve Target Version & Bump Manifests (If Needed)
Check current manifest versions and existing tags:

```powershell
node scripts/release-meta.mjs verify
git tag --list "v*" --sort=-v:refname
```

- **If releasing the current manifest version** (for example `0.1.0` when tag `v0.1.0` does not yet exist): skip `bump` and keep `X.Y.Z` as is.
- **If bumping** (`patch`, `minor`, `major`, or explicit `X.Y.Z` supplied by the user): update all 5 manifests (`package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`) cleanly in one command:

```powershell
node scripts/release-meta.mjs bump --version <patch|minor|major|X.Y.Z>
```

### 3. Generate / Update `CHANGELOG.md`
Inspect commits since the previous `v*` tag (or full history for the first release):

```powershell
$prevTag = git tag --list "v*" --sort=-v:refname | Select-Object -First 1
if ($prevTag) { git log --no-merges --oneline "$prevTag..HEAD" } else { git log --no-merges --oneline }
```

Update [CHANGELOG.md](../../../CHANGELOG.md):
- Keep an empty `## [Unreleased]` heading at the top and add or update `## [X.Y.Z] - YYYY-MM-DD`.
- **User-facing changes only**: List individual bullets **only** for user-perceivable product features, UI/UX improvements, and notable user-visible bug fixes, written in clear product language (avoid internal code identifiers, refactors, or implementation details).
- **Do not itemize internal/ops work**: Never list refactoring, internal optimizations, CI/CD workflow changes, GitHub templates/assets, dependency bumps, tests, or ops/chore commits as separate bullets.
- **Single catch-all bullet**: Roll all non-user-facing changes (refactors, internal optimizations, ops/CI, dependency bumps, and minor fixes) into a single umbrella bullet:
  `- Performance improvements and bug fixes.` (English matching `CHANGELOG.md`, corresponding to "功能优化和问题修复"; include when such changes exist, or use it as the sole bullet for maintenance-only releases).
- Keep section headings minimal (`### Added`, `### Improved`, `### Fixed` only when populated; omit empty or engineering-heavy sections).
- Verify extraction succeeds:

```powershell
node scripts/extract-changelog.mjs --tag vX.Y.Z
```

*(Even if `CHANGELOG.md` were missing a section, CI falls back to git commit logs so releases never stall on draft errors — still populate `CHANGELOG.md` cleanly for tagged releases.)*

### 4. Run Full Verification Gates
Execute every CI gate locally before committing or tagging:

```powershell
npm test
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked
```

### 5. Commit Prep Changes, Verify Version & Build Number, Tag, and Push
Commit any version bump or `CHANGELOG.md` updates (if `git status --short` is non-empty):

```powershell
git add -- package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json CHANGELOG.md
git commit -m "chore(release): prepare vX.Y.Z"
```

Resolve final build number (`git rev-list --count HEAD` at the exact release commit) and verify tag consistency:

```powershell
node scripts/release-meta.mjs verify --tag vX.Y.Z
```

Create the annotated tag and push both `main` and `vX.Y.Z`:

```powershell
git tag -a vX.Y.Z -m "Release vX.Y.Z"
git push origin main
git push origin vX.Y.Z
```

### 6. Monitor GitHub Actions & Verify Public Release
Wait for [`.github/workflows/release.yml`](../../../.github/workflows/release.yml) to finish and confirm both artifacts are publicly attached:

```powershell
gh run list --workflow release.yml --limit 3
gh run watch <run-id> --exit-status
gh release view vX.Y.Z --json tagName,name,isDraft,url,assets --jq '{tag: .tagName, name: .name, draft: .isDraft, url: .url, assets: [.assets[].name]}'
```

Expected assets for build `#N`:
- `swift-pane-vX.Y.Z-buildN-windows-amd64.exe`
- `swift-pane-vX.Y.Z-buildN-windows-arm64.exe`

---

## Rollback (If a Published Release Has Issues)
Since releases publish directly without Draft staging, pull a broken release and clean its remote tag cleanly via:

```powershell
gh release delete vX.Y.Z -y --cleanup-tag
git tag -d vX.Y.Z
```
