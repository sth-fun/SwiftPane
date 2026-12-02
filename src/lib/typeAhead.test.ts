import { describe, expect, it } from "vitest";
import {
  extractTypeAheadChar,
  findTypeAheadMatch,
  matchesTypeAhead,
  normalizeTypeAheadText,
  resolveNextTypeAhead,
} from "./typeAhead";
import type { FileEntry } from "../types";

function makeEntry(name: string, isDir = false): FileEntry {
  return {
    name,
    path: `D:\\Work\\${name}`,
    isDir,
    isHidden: false,
    isSystem: false,
    size: isDir ? 0 : 128,
    createdMs: 1_700_000_000_000,
    modifiedMs: 1_700_000_000_000,
    accessedMs: 1_700_000_000_000,
    extension: isDir ? "" : name.split(".").pop() ?? "",
    fileType: isDir ? "Folder" : "File",
    attributes: 0,
    syncStatus: "",
  };
}

describe("typeAhead matching engine", () => {
  it("normalizes NFKC width variants, case, and Katakana to Hiragana", () => {
    expect(normalizeTypeAheadText("ＡＢＣ１２３")).toBe("abc123");
    expect(normalizeTypeAheadText("サクラ.txt")).toBe("さくら.txt");
    expect(normalizeTypeAheadText("Documents")).toBe("documents");
  });

  it("matches ASCII, full-width NFKC, and direct non-Latin prefixes", () => {
    expect(matchesTypeAhead("Documents", "doc")).toBe(true);
    expect(matchesTypeAhead("Documents", "DOC")).toBe(true);
    expect(matchesTypeAhead("ＡＢＣレポート", "abc")).toBe(true);
    expect(matchesTypeAhead("ABC report", "ＡＢＣ")).toBe(true);
    expect(matchesTypeAhead("下载", "下")).toBe(true);
    expect(matchesTypeAhead("Documents", "zz")).toBe(false);
    expect(matchesTypeAhead("Documents", "")).toBe(false);
  });

  it("matches Simplified Chinese by initials, full pinyin, mixed prefixes, and u/v variants", () => {
    expect(matchesTypeAhead("下载", "x")).toBe(true);
    expect(matchesTypeAhead("下载", "xz")).toBe(true);
    expect(matchesTypeAhead("下载", "xiaz")).toBe(true);
    expect(matchesTypeAhead("下载", "xiazai")).toBe(true);
    expect(matchesTypeAhead("2026项目文档.docx", "2026xm")).toBe(true);
    expect(matchesTypeAhead("2026项目文档.docx", "2026xiangmu")).toBe(true);
    expect(matchesTypeAhead("绿色环保", "lv")).toBe(true);
    expect(matchesTypeAhead("绿色环保", "lu")).toBe(true);
    expect(matchesTypeAhead("女生头像", "nv")).toBe(true);
    expect(matchesTypeAhead("女生头像", "nu")).toBe(true);
  });

  it("matches Traditional Chinese and polyphones accurately", () => {
    expect(matchesTypeAhead("下載", "xz")).toBe(true);
    expect(matchesTypeAhead("下載", "xiaz")).toBe(true);
    expect(matchesTypeAhead("檔案管理", "dagl")).toBe(true);
    expect(matchesTypeAhead("重慶", "cq")).toBe(true);
    expect(matchesTypeAhead("重慶", "zq")).toBe(true);
    expect(matchesTypeAhead("重庆", "chongq")).toBe(true);
    expect(matchesTypeAhead("重庆", "zhongq")).toBe(true);
    expect(matchesTypeAhead("银行流水.csv", "yh")).toBe(true);
    expect(matchesTypeAhead("银行流水.csv", "yx")).toBe(true);
  });

  it("matches Japanese Hiragana and Katakana directly and via progressive Romaji", () => {
    expect(matchesTypeAhead("さくら.png", "サクラ")).toBe(true);
    expect(matchesTypeAhead("サクラ.png", "さくら")).toBe(true);
    for (const prefix of ["s", "sa", "sak", "sakura"]) {
      expect(matchesTypeAhead("さくら.png", prefix)).toBe(true);
      expect(matchesTypeAhead("サクラ.png", prefix)).toBe(true);
    }
    expect(matchesTypeAhead("ちょっと.txt", "chotto")).toBe(true);
    expect(matchesTypeAhead("ちょっと.txt", "tyotto")).toBe(true);
    expect(matchesTypeAhead("ダウンロード", "daun")).toBe(true);
    expect(matchesTypeAhead("ダウンロード", "daunro-do")).toBe(true);
  });

  it("prioritizes double-letter matches like CJK xx before cycling single-letter matches", () => {
    const entries = [
      makeEntry("项目计划.md"),
      makeEntry("学习笔记.md"),
      makeEntry("下载", true),
    ];

    const first = resolveNextTypeAhead(entries, "", "x", null);
    expect(first.query).toBe("x");
    expect(first.match?.name).toBe("项目计划.md");

    const second = resolveNextTypeAhead(
      entries,
      first.query,
      "x",
      first.match?.path ?? null
    );
    expect(second.query).toBe("xx");
    expect(second.match?.name).toBe("学习笔记.md");
  });

  it("cycles across matching items on repeated same-char presses when double-char has no match", () => {
    const entries = [
      makeEntry("alpha.txt"),
      makeEntry("archive.zip"),
      makeEntry("文档.docx"),
      makeEntry("beta.txt"),
    ];

    const step1 = resolveNextTypeAhead(entries, "", "a", null);
    expect(step1.query).toBe("a");
    expect(step1.match?.name).toBe("alpha.txt");

    const step2 = resolveNextTypeAhead(
      entries,
      step1.query,
      "a",
      step1.match?.path ?? null
    );
    expect(step2.query).toBe("a");
    expect(step2.match?.name).toBe("archive.zip");

    const step3 = resolveNextTypeAhead(
      entries,
      step2.query,
      "a",
      step2.match?.path ?? null
    );
    expect(step3.query).toBe("a");
    expect(step3.match?.name).toBe("alpha.txt");
  });

  it("wraps around in findTypeAheadMatch and reports unmatched mixed queries cleanly", () => {
    const entries = [makeEntry("alpha.txt"), makeEntry("beta.txt"), makeEntry("archive.txt")];
    const hit = findTypeAheadMatch(entries, "a", "D:\\Work\\archive.txt", true);
    expect(hit?.name).toBe("alpha.txt");

    const miss = resolveNextTypeAhead(entries, "a", "z", "D:\\Work\\alpha.txt");
    expect(miss).toEqual({ query: "az", match: null });
  });

  it("extracts printable characters and handles Windows WebView2 Process IME fallback", () => {
    expect(
      extractTypeAheadChar(
        { key: "a", code: "KeyA", ctrlKey: false, altKey: false, metaKey: false },
        false
      )
    ).toBe("a");
    expect(
      extractTypeAheadChar(
        { key: "a", code: "KeyA", ctrlKey: true, altKey: false, metaKey: false },
        false
      )
    ).toBeNull();
    expect(
      extractTypeAheadChar(
        { key: " ", code: "Space", ctrlKey: false, altKey: false, metaKey: false },
        false
      )
    ).toBeNull();
    expect(
      extractTypeAheadChar(
        { key: " ", code: "Space", ctrlKey: false, altKey: false, metaKey: false },
        true
      )
    ).toBe(" ");

    expect(
      extractTypeAheadChar(
        { key: "Process", code: "KeyX", ctrlKey: false, altKey: false, metaKey: false },
        false
      )
    ).toBe("x");
    expect(
      extractTypeAheadChar(
        { key: "Process", code: "Digit5", ctrlKey: false, altKey: false, metaKey: false },
        false
      )
    ).toBe("5");
    expect(
      extractTypeAheadChar(
        {
          key: "Process",
          code: "Digit5",
          ctrlKey: false,
          altKey: false,
          metaKey: false,
          shiftKey: true,
        },
        false
      )
    ).toBeNull();
    expect(
      extractTypeAheadChar(
        { key: "Process", code: "Numpad2", ctrlKey: false, altKey: false, metaKey: false },
        false
      )
    ).toBe("2");
    expect(
      extractTypeAheadChar(
        { key: "Process", code: "Space", ctrlKey: false, altKey: false, metaKey: false },
        true
      )
    ).toBe(" ");
    expect(
      extractTypeAheadChar(
        { key: "Process", code: "ShiftLeft", ctrlKey: false, altKey: false, metaKey: false },
        false
      )
    ).toBeNull();
  });
});
