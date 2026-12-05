import { describe, expect, it } from "vitest";
import type { FileEntry } from "../types";
import {
  filterValidTransferSources,
  isSameDrive,
  sortAndFilterEntries,
} from "./fileActions";

function makeEntry(overrides: Partial<FileEntry>): FileEntry {
  return {
    name: "file.txt",
    path: "C:\\dir\\file.txt",
    isDir: false,
    isHidden: false,
    isSystem: false,
    size: 100,
    createdMs: 1000,
    modifiedMs: 2000,
    accessedMs: 3000,
    extension: "txt",
    fileType: "Text Document",
    attributes: 0,
    syncStatus: "",
    ...overrides,
  };
}

describe("fileActions pure helpers", () => {
  it("filters by name or fileType and respects foldersFirst + natural numeric sort", () => {
    const items: FileEntry[] = [
      makeEntry({ name: "file10.txt", path: "C:\\file10.txt", size: 50 }),
      makeEntry({ name: "file2.txt", path: "C:\\file2.txt", size: 200 }),
      makeEntry({ name: "Assets", path: "C:\\Assets", isDir: true, extension: "", fileType: "Folder" }),
      makeEntry({ name: "shot.png", path: "C:\\shot.png", extension: "png", fileType: "PNG Image", size: 300 }),
    ];

    expect(
      sortAndFilterEntries(items, "png", "name", "asc", true).map((e) => e.name)
    ).toEqual(["shot.png"]);

    expect(
      sortAndFilterEntries(items, "", "name", "asc", true).map((e) => e.name)
    ).toEqual(["Assets", "file2.txt", "file10.txt", "shot.png"]);

    expect(
      sortAndFilterEntries(items, "", "name", "asc", false).map((e) => e.name)
    ).toEqual(["Assets", "file2.txt", "file10.txt", "shot.png"]);

    expect(
      sortAndFilterEntries(items, "", "size", "desc", false).map((e) => e.name)
    ).toEqual(["shot.png", "file2.txt", "Assets", "file10.txt"]);
  });

  it("sorts syncStatus and attributes with name tie-breaker", () => {
    const items: FileEntry[] = [
      makeEntry({ name: "b.txt", syncStatus: "pinned", attributes: 0x0001 }),
      makeEntry({ name: "a.txt", syncStatus: "pinned", attributes: 0x0002 }),
      makeEntry({ name: "cloud.txt", syncStatus: "cloud", attributes: 0x1000 }),
    ];

    expect(
      sortAndFilterEntries(items, "", "sync_status", "asc", false).map((e) => e.name)
    ).toEqual(["cloud.txt", "a.txt", "b.txt"]);

    expect(
      sortAndFilterEntries(items, "", "attributes", "asc", false).map((e) => e.name)
    ).toEqual(["a.txt", "cloud.txt", "b.txt"]);
  });

  it("detects same drive or UNC share case-insensitively", () => {
    expect(isSameDrive("c:\\foo.txt", "C:\\bar")).toBe(true);
    expect(isSameDrive("c:\\foo.txt", "D:\\bar")).toBe(false);
    expect(isSameDrive("//server/share/a.txt", "\\\\SERVER\\Share\\sub")).toBe(true);
    expect(isSameDrive("\\\\server\\share1\\a.txt", "\\\\server\\share2\\b")).toBe(false);
  });

  it("blocks self, descendant, and move-to-same-parent in filterValidTransferSources", () => {
    const sources = [
      "D:\\Work",
      "D:\\Work\\sub",
      "D:\\Other\\file.txt",
    ];
    expect(filterValidTransferSources(sources, "D:\\Work\\sub\\deep", true)).toEqual([
      "D:\\Other\\file.txt",
    ]);
    expect(filterValidTransferSources(sources, "D:\\Other", true)).toEqual([
      "D:\\Work",
      "D:\\Work\\sub",
    ]);
    expect(filterValidTransferSources(sources, "D:\\Other", false)).toEqual([
      "D:\\Work",
      "D:\\Work\\sub",
      "D:\\Other\\file.txt",
    ]);

    expect(
      filterValidTransferSources(
        ["archive://D:/Work/pack.zip!/docs", "archive://D:/Work/pack.zip!/README.md"],
        "D:\\Extract",
        false
      )
    ).toEqual([
      "archive://D:/Work/pack.zip!/docs",
      "archive://D:/Work/pack.zip!/README.md",
    ]);
  });
});
