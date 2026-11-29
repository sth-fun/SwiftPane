import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;

export function normalizeVersion(raw) {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/^v/i, "");
  if (!SEMVER_RE.test(cleaned)) {
    throw new Error(`Invalid semantic version '${raw}'. Expected X.Y.Z (e.g. 0.1.0).`);
  }
  return cleaned;
}

export function bumpSemver(current, kindOrVersion) {
  const curNormalized = normalizeVersion(current);
  const spec = String(kindOrVersion ?? "").trim();
  if (!spec) {
    throw new Error("Target version or bump kind (patch|minor|major) is required.");
  }

  const lower = spec.toLowerCase();
  if (lower === "patch" || lower === "minor" || lower === "major") {
    const [, majStr, minStr, patStr] = curNormalized.match(SEMVER_RE);
    let maj = Number(majStr);
    let min = Number(minStr);
    let pat = Number(patStr);
    if (lower === "major") {
      maj += 1;
      min = 0;
      pat = 0;
    } else if (lower === "minor") {
      min += 1;
      pat = 0;
    } else {
      pat += 1;
    }
    return `${maj}.${min}.${pat}`;
  }

  return normalizeVersion(spec);
}

export function formatAssetPrefix(version, buildNumber) {
  const v = normalizeVersion(version);
  const b = String(buildNumber ?? "").trim();
  if (!/^\d+$/.test(b)) {
    throw new Error(`Invalid build number '${buildNumber}'. Expected non-negative integer.`);
  }
  return `swift-pane-v${v}-build${b}`;
}

function readUtf8(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing required manifest file: ${filePath}`);
  }
  return fs.readFileSync(filePath, "utf8");
}

function extractCargoPackageVersion(cargoTomlText, filePath) {
  const pkgMatch = cargoTomlText.match(/^\[package\]\r?\n([\s\S]*?)(?=^\[|$(?![\r\n]))/m);
  if (!pkgMatch) {
    throw new Error(`Missing [package] section in ${filePath}`);
  }
  const verMatch = pkgMatch[1].match(/^version\s*=\s*"([^"]+)"/m);
  if (!verMatch) {
    throw new Error(`Missing [package].version in ${filePath}`);
  }
  return verMatch[1];
}

function extractCargoLockVersion(cargoLockText, filePath) {
  const match = cargoLockText.match(
    /(\[\[package\]\]\r?\nname\s*=\s*"swift-pane"\r?\nversion\s*=\s*")([^"]+)(")/
  );
  if (!match) {
    throw new Error(`Missing swift-pane package version entry in ${filePath}`);
  }
  return match[2];
}

export function readManifestVersions(repoRoot) {
  const pkgPath = path.join(repoRoot, "package.json");
  const pkgLockPath = path.join(repoRoot, "package-lock.json");
  const cargoTomlPath = path.join(repoRoot, "src-tauri", "Cargo.toml");
  const cargoLockPath = path.join(repoRoot, "src-tauri", "Cargo.lock");
  const tauriConfPath = path.join(repoRoot, "src-tauri", "tauri.conf.json");

  const pkg = JSON.parse(readUtf8(pkgPath));
  const pkgLock = JSON.parse(readUtf8(pkgLockPath));
  const cargoToml = extractCargoPackageVersion(readUtf8(cargoTomlPath), cargoTomlPath);
  const cargoLock = extractCargoLockVersion(readUtf8(cargoLockPath), cargoLockPath);
  const tauriConf = JSON.parse(readUtf8(tauriConfPath));

  return {
    "package.json": String(pkg.version ?? ""),
    "package-lock.json (top)": String(pkgLock.version ?? ""),
    "package-lock.json (root pkg)": String(pkgLock.packages?.[""]?.version ?? ""),
    "src-tauri/Cargo.toml": cargoToml,
    "src-tauri/Cargo.lock": cargoLock,
    "src-tauri/tauri.conf.json": String(tauriConf.version ?? ""),
  };
}

export function assertConsistentVersions(versions, expectedTag = "") {
  const entries = Object.entries(versions);
  if (entries.length === 0) {
    throw new Error("No manifest versions found.");
  }

  const normalized = entries.map(([file, raw]) => [file, normalizeVersion(raw)]);
  const expected = expectedTag ? normalizeVersion(expectedTag) : normalized[0][1];
  const mismatches = normalized.filter(([, v]) => v !== expected);

  if (mismatches.length > 0) {
    const details = normalized.map(([file, v]) => `  - ${file}: ${v}`).join("\n");
    throw new Error(
      `Version mismatch detected (expected ${expected}):\n${details}`
    );
  }

  return expected;
}

function replaceOnce(text, pattern, replacer, label) {
  let replaced = false;
  const next = text.replace(pattern, (...args) => {
    replaced = true;
    return typeof replacer === "function" ? replacer(...args) : replacer;
  });
  if (!replaced) {
    throw new Error(`Could not locate version field in ${label}`);
  }
  return next;
}

function replaceVersionField(text, pattern, nextVersion, label) {
  return replaceOnce(
    text,
    pattern,
    (_match, prefix, suffix) => `${prefix}${nextVersion}${suffix}`,
    label
  );
}

export function applyVersionBump(repoRoot, targetVersion) {
  const nextVersion = normalizeVersion(targetVersion);

  const pkgPath = path.join(repoRoot, "package.json");
  const pkgLockPath = path.join(repoRoot, "package-lock.json");
  const cargoTomlPath = path.join(repoRoot, "src-tauri", "Cargo.toml");
  const cargoLockPath = path.join(repoRoot, "src-tauri", "Cargo.lock");
  const tauriConfPath = path.join(repoRoot, "src-tauri", "tauri.conf.json");

  const nextPkg = replaceVersionField(
    readUtf8(pkgPath),
    /^(  "version"\s*:\s*")[^"]+(")/m,
    nextVersion,
    "package.json"
  );
  fs.writeFileSync(pkgPath, nextPkg, "utf8");

  let pkgLockText = readUtf8(pkgLockPath);
  pkgLockText = replaceVersionField(
    pkgLockText,
    /^(  "version"\s*:\s*")[^"]+(")/m,
    nextVersion,
    "package-lock.json (top)"
  );
  pkgLockText = replaceVersionField(
    pkgLockText,
    /("packages"\s*:\s*\{\r?\n    ""\s*:\s*\{[\s\S]*?\r?\n      "version"\s*:\s*")[^"]+(")/,
    nextVersion,
    "package-lock.json (packages[''])"
  );
  fs.writeFileSync(pkgLockPath, pkgLockText, "utf8");

  const cargoTomlText = replaceVersionField(
    readUtf8(cargoTomlPath),
    /(^\[package\]\r?\n[\s\S]*?^version\s*=\s*")[^"]+(")/m,
    nextVersion,
    "src-tauri/Cargo.toml"
  );
  fs.writeFileSync(cargoTomlPath, cargoTomlText, "utf8");

  const cargoLockText = replaceVersionField(
    readUtf8(cargoLockPath),
    /(\[\[package\]\]\r?\nname\s*=\s*"swift-pane"\r?\nversion\s*=\s*")[^"]+(")/,
    nextVersion,
    "src-tauri/Cargo.lock"
  );
  fs.writeFileSync(cargoLockPath, cargoLockText, "utf8");

  const tauriConfText = replaceVersionField(
    readUtf8(tauriConfPath),
    /^(  "version"\s*:\s*")[^"]+(")/m,
    nextVersion,
    "src-tauri/tauri.conf.json"
  );
  fs.writeFileSync(tauriConfPath, tauriConfText, "utf8");

  return assertConsistentVersions(readManifestVersions(repoRoot), nextVersion);
}

export function getGitBuildNumber(repoRoot) {
  const raw = execFileSync("git", ["rev-list", "--count", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();
  if (!/^\d+$/.test(raw) || Number(raw) <= 0) {
    throw new Error(`Unexpected git commit count '${raw}'. Ensure git history is available.`);
  }
  return raw;
}

function parseCliArgs(argv) {
  const [command, ...rest] = argv;
  const opts = {
    command: command ?? "",
    tag: "",
    build: "",
    version: "",
    repo: ".",
    githubOutput: "",
  };

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--tag" && i + 1 < rest.length) {
      opts.tag = rest[++i];
    } else if (arg === "--build" && i + 1 < rest.length) {
      opts.build = rest[++i];
    } else if (arg === "--version" && i + 1 < rest.length) {
      opts.version = rest[++i];
    } else if (arg === "--repo" && i + 1 < rest.length) {
      opts.repo = rest[++i];
    } else if (arg === "--github-output" && i + 1 < rest.length) {
      opts.githubOutput = rest[++i];
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return opts;
}

function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  const repoRoot = path.resolve(opts.repo);

  if (opts.command === "verify") {
    const versions = readManifestVersions(repoRoot);
    const version = assertConsistentVersions(versions, opts.tag);
    const buildCandidate = (opts.build || process.env.SWIFTPANE_BUILD_NUMBER || "").trim();
    const buildNumber = buildCandidate || getGitBuildNumber(repoRoot);
    const tag = `v${version}`;
    const assetPrefix = formatAssetPrefix(version, buildNumber);

    const payload = {
      version,
      tag,
      build_number: buildNumber,
      asset_prefix: assetPrefix,
    };

    if (opts.githubOutput) {
      const lines = [
        `version=${payload.version}`,
        `tag=${payload.tag}`,
        `build_number=${payload.build_number}`,
        `asset_prefix=${payload.asset_prefix}`,
      ].join("\n") + "\n";
      fs.appendFileSync(opts.githubOutput, lines, "utf8");
    }

    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }

  if (opts.command === "bump") {
    const versions = readManifestVersions(repoRoot);
    const previous = assertConsistentVersions(versions);
    const next = bumpSemver(previous, opts.version);
    const updated = applyVersionBump(repoRoot, next);
    process.stdout.write(
      `${JSON.stringify({ previous, version: updated, tag: `v${updated}` }, null, 2)}\n`
    );
    return;
  }

  throw new Error(
    `Unknown command '${opts.command}'. Usage: release-meta.mjs <verify|bump> [options]`
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  try {
    runCli();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${msg}\n`);
    process.exit(1);
  }
}
