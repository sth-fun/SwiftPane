import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyVersionBump,
  assertConsistentVersions,
  bumpSemver,
  formatAssetPrefix,
  normalizeVersion,
  readManifestVersions,
} from "./release-meta.mjs";

const tempDirs = [];

function createMockRepo(version = "0.1.0") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "swiftpane-rel-"));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, "src-tauri"), { recursive: true });

  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "swift-pane", version }, null, 2) + "\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(dir, "package-lock.json"),
    JSON.stringify(
      {
        name: "swift-pane",
        version,
        lockfileVersion: 3,
        packages: {
          "": {
            name: "swift-pane",
            version,
          },
          "node_modules/example": {
            version: "9.9.9",
          },
        },
      },
      null,
      2
    ) + "\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(dir, "src-tauri", "Cargo.toml"),
    `[package]\r\nname = "swift-pane"\r\nversion = "${version}"\r\nedition = "2021"\r\n`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(dir, "src-tauri", "Cargo.lock"),
    `[[package]]\r\nname = "other"\r\nversion = "1.2.3"\r\n\r\n[[package]]\r\nname = "swift-pane"\r\nversion = "${version}"\r\n`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(dir, "src-tauri", "tauri.conf.json"),
    JSON.stringify({ productName: "SwiftPane", version }, null, 2) + "\n",
    "utf8"
  );
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("release-meta helpers", () => {
  it("normalizes and bumps semver versions across patch, minor, major, and explicit tags", () => {
    expect(normalizeVersion("v0.1.0")).toBe("0.1.0");
    expect(bumpSemver("0.1.0", "patch")).toBe("0.1.1");
    expect(bumpSemver("0.1.5", "minor")).toBe("0.2.0");
    expect(bumpSemver("0.9.3", "major")).toBe("1.0.0");
    expect(bumpSemver("0.1.0", "v0.3.0")).toBe("0.3.0");
    expect(() => bumpSemver("0.1.0", "invalid")).toThrow(/Invalid semantic version/);
  });

  it("formats portable asset prefixes with version and build number", () => {
    expect(formatAssetPrefix("0.1.0", "52")).toBe("swift-pane-v0.1.0-build52");
    expect(formatAssetPrefix("v1.2.3", 108)).toBe("swift-pane-v1.2.3-build108");
    expect(() => formatAssetPrefix("0.1.0", "abc")).toThrow(/Invalid build number/);
  });

  it("validates manifest consistency and rejects mismatched versions or tags", () => {
    const repo = createMockRepo("0.1.0");
    const versions = readManifestVersions(repo);
    expect(assertConsistentVersions(versions)).toBe("0.1.0");
    expect(assertConsistentVersions(versions, "v0.1.0")).toBe("0.1.0");

    expect(() => assertConsistentVersions(versions, "v0.2.0")).toThrow(/expected 0\.2\.0/);

    const skewed = { ...versions, "src-tauri/Cargo.toml": "0.1.1" };
    expect(() => assertConsistentVersions(skewed)).toThrow(/src-tauri\/Cargo\.toml/);
  });

  it("bumps all 5 manifest files consistently without touching third-party lock entries", () => {
    const repo = createMockRepo("0.1.0");
    const updated = applyVersionBump(repo, "0.2.0");
    expect(updated).toBe("0.2.0");

    const versions = readManifestVersions(repo);
    expect(assertConsistentVersions(versions, "v0.2.0")).toBe("0.2.0");

    const lock = JSON.parse(fs.readFileSync(path.join(repo, "package-lock.json"), "utf8"));
    expect(lock.packages["node_modules/example"].version).toBe("9.9.9");

    const cargoLock = fs.readFileSync(path.join(repo, "src-tauri", "Cargo.lock"), "utf8");
    expect(cargoLock).toContain('name = "other"\r\nversion = "1.2.3"');
  });
});
