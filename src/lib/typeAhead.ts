import { pinyin } from "pinyin-pro";
import type { FileEntry } from "../types";

export const TYPE_AHEAD_TIMEOUT_MS = 900;

const MAX_TOKENIZE_CHARS = 48;
const MAX_CACHE_ENTRIES = 2000;
const HANZI_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const HIRAGANA_RE = /[\u3041-\u3096]/;
const HAS_CJK_OR_KANA_RE = /[\u3400-\u9FFF\uF900-\uFAFF\u3041-\u3096]/;
const ASCII_LETTERS_RE = /^[a-z]+$/;
const CONSONANT_START_RE = /^[bcdfghjklmnpqrstvwxyz]/;

interface TypeAheadToken {
  readonly readings: readonly string[];
  readonly allowInitial: boolean;
}

const KANA_ROMAJI_DIGRAMS: Readonly<Record<string, readonly string[]>> = {
  きゃ: ["kya"],
  きゅ: ["kyu"],
  きょ: ["kyo"],
  しゃ: ["sha", "sya"],
  しゅ: ["shu", "syu"],
  しょ: ["sho", "syo"],
  しぇ: ["she", "sye"],
  ちゃ: ["cha", "tya", "cya"],
  ちゅ: ["chu", "tyu", "cyu"],
  ちょ: ["cho", "tyo", "cyo"],
  ちぇ: ["che", "tye"],
  にゃ: ["nya"],
  にゅ: ["nyu"],
  にょ: ["nyo"],
  ひゃ: ["hya"],
  ひゅ: ["hyu"],
  ひょ: ["hyo"],
  みゃ: ["mya"],
  みゅ: ["myu"],
  みょ: ["myo"],
  りゃ: ["rya"],
  りゅ: ["ryu"],
  りょ: ["ryo"],
  ぎゃ: ["gya"],
  ぎゅ: ["gyu"],
  ぎょ: ["gyo"],
  じゃ: ["ja", "zya", "jya"],
  じゅ: ["ju", "zyu", "jyu"],
  じょ: ["jo", "zyo", "jyo"],
  じぇ: ["je", "zye", "jye"],
  びゃ: ["bya"],
  びゅ: ["byu"],
  びょ: ["byo"],
  ぴゃ: ["pya"],
  ぴゅ: ["pyu"],
  ぴょ: ["pyo"],
  ふぁ: ["fa"],
  ふぃ: ["fi"],
  ふぇ: ["fe"],
  ふぉ: ["fo"],
  ふゅ: ["fyu"],
  てぃ: ["ti"],
  でぃ: ["di"],
  とぅ: ["tu"],
  どぅ: ["du"],
  うぃ: ["wi"],
  うぇ: ["we"],
  うぉ: ["wo"],
  ゔぁ: ["va"],
  ゔぃ: ["vi"],
  ゔぇ: ["ve"],
  ゔぉ: ["vo"],
};

const KANA_ROMAJI_MONOS: Readonly<Record<string, readonly string[]>> = {
  あ: ["a"],
  い: ["i"],
  う: ["u"],
  え: ["e"],
  お: ["o"],
  ぁ: ["xa", "la", "a"],
  ぃ: ["xi", "li", "i"],
  ぅ: ["xu", "lu", "u"],
  ぇ: ["xe", "le", "e"],
  ぉ: ["xo", "lo", "o"],
  か: ["ka", "ca"],
  き: ["ki"],
  く: ["ku", "cu"],
  け: ["ke"],
  こ: ["ko", "co"],
  が: ["ga"],
  ぎ: ["gi"],
  ぐ: ["gu"],
  げ: ["ge"],
  ご: ["go"],
  さ: ["sa"],
  し: ["shi", "si", "ci"],
  す: ["su"],
  せ: ["se", "ce"],
  そ: ["so"],
  ざ: ["za"],
  じ: ["ji", "zi"],
  ず: ["zu"],
  ぜ: ["ze"],
  ぞ: ["zo"],
  た: ["ta"],
  ち: ["chi", "ti"],
  つ: ["tsu", "tu"],
  て: ["te"],
  と: ["to"],
  だ: ["da"],
  ぢ: ["di", "ji", "zi"],
  づ: ["du", "zu"],
  で: ["de"],
  ど: ["do"],
  な: ["na"],
  に: ["ni"],
  ぬ: ["nu"],
  ね: ["ne"],
  の: ["no"],
  は: ["ha"],
  ひ: ["hi"],
  ふ: ["fu", "hu"],
  へ: ["he"],
  ほ: ["ho"],
  ば: ["ba"],
  び: ["bi"],
  ぶ: ["bu"],
  べ: ["be"],
  ぼ: ["bo"],
  ぱ: ["pa"],
  ぴ: ["pi"],
  ぷ: ["pu"],
  ぺ: ["pe"],
  ぽ: ["po"],
  ま: ["ma"],
  み: ["mi"],
  む: ["mu"],
  め: ["me"],
  も: ["mo"],
  や: ["ya"],
  ゆ: ["yu"],
  よ: ["yo"],
  ゃ: ["xya", "lya"],
  ゅ: ["xyu", "lyu"],
  ょ: ["xyo", "lyo"],
  ら: ["ra"],
  り: ["ri"],
  る: ["ru"],
  れ: ["re"],
  ろ: ["ro"],
  わ: ["wa"],
  を: ["wo", "o"],
  ん: ["n", "nn"],
  ゔ: ["vu"],
};

const tokenCache = new Map<string, readonly TypeAheadToken[]>();

/**
 * Normalize text with NFKC, lowercase, and Katakana-to-Hiragana folding so
 * full-width ASCII and Japanese Kana variants match uniformly.
 */
export function normalizeTypeAheadText(input: string): string {
  const folded = input.normalize("NFKC").toLowerCase();
  let out = "";
  for (let i = 0; i < folded.length; i++) {
    const code = folded.charCodeAt(i);
    if (code >= 0x30a1 && code <= 0x30f6) {
      out += String.fromCharCode(code - 0x60);
    } else {
      out += folded[i];
    }
  }
  return out;
}

function getHanziReadings(ch: string): { readings: string[]; allowInitial: boolean } {
  const raw = pinyin(ch, {
    toneType: "none",
    multiple: true,
    type: "array",
    v: true,
  });
  const unique: string[] = [];
  const pushUnique = (val: string) => {
    if (val && !unique.includes(val)) unique.push(val);
  };
  for (const item of raw) {
    const lower = item.toLowerCase();
    if (!ASCII_LETTERS_RE.test(lower)) continue;
    pushUnique(lower);
    if (lower.includes("v")) {
      pushUnique(lower.replaceAll("v", "u"));
    }
  }
  if (unique.length === 0) {
    return { readings: [ch], allowInitial: false };
  }
  return { readings: unique, allowInitial: true };
}

function tokenizeForTypeAhead(normName: string): readonly TypeAheadToken[] {
  const key = normName.slice(0, MAX_TOKENIZE_CHARS);
  const cached = tokenCache.get(key);
  if (cached) return cached;

  const tokens: TypeAheadToken[] = [];
  for (let i = 0; i < key.length; ) {
    const ch = key[i];
    if (HANZI_RE.test(ch)) {
      const { readings, allowInitial } = getHanziReadings(ch);
      tokens.push({ readings, allowInitial });
      i += 1;
      continue;
    }

    if (HIRAGANA_RE.test(ch)) {
      if (ch === "っ" && i + 1 < key.length) {
        const nextDigram = key.slice(i + 1, i + 3);
        const digramReadings = KANA_ROMAJI_DIGRAMS[nextDigram];
        const monoReadings = KANA_ROMAJI_MONOS[key[i + 1]];
        const nextReadings = digramReadings ?? monoReadings;
        const step = digramReadings ? 2 : monoReadings ? 1 : 0;
        if (nextReadings && step > 0) {
          const doubled = nextReadings
            .filter((r) => CONSONANT_START_RE.test(r))
            .map((r) => `${r[0]}${r}`);
          if (doubled.length > 0) {
            tokens.push({ readings: doubled, allowInitial: false });
            i += 1 + step;
            continue;
          }
        }
        tokens.push({ readings: ["xtu", "ltu", "tsu"], allowInitial: false });
        i += 1;
        continue;
      }

      const digram = key.slice(i, i + 2);
      const digramReadings = KANA_ROMAJI_DIGRAMS[digram];
      if (digramReadings) {
        tokens.push({ readings: digramReadings, allowInitial: false });
        i += 2;
        continue;
      }

      const monoReadings = KANA_ROMAJI_MONOS[ch];
      if (monoReadings) {
        tokens.push({ readings: monoReadings, allowInitial: false });
        i += 1;
        continue;
      }
    }

    if (ch === "ー") {
      tokens.push({ readings: ["-", "ー"], allowInitial: false });
      i += 1;
      continue;
    }

    tokens.push({ readings: [ch], allowInitial: false });
    i += 1;
  }

  if (tokenCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = tokenCache.keys().next().value;
    if (oldest !== undefined) tokenCache.delete(oldest);
  }
  tokenCache.set(key, tokens);
  return tokens;
}

/**
 * Returns whether `entryName` prefix-matches `query` directly (NFKC/case/kana-folded)
 * or via Chinese Pinyin (Simplified, Traditional, polyphones, initials) or Japanese Romaji.
 */
export function matchesTypeAhead(entryName: string, query: string): boolean {
  const normQuery = normalizeTypeAheadText(query);
  if (!normQuery) return false;
  const normName = normalizeTypeAheadText(entryName);
  if (!normName) return false;

  if (normName.startsWith(normQuery)) return true;
  if (!HAS_CJK_OR_KANA_RE.test(normName)) return false;

  const tokens = tokenizeForTypeAhead(normName);
  const visited = new Set<number>();

  const matchFrom = (tokenIdx: number, queryIdx: number): boolean => {
    if (queryIdx >= normQuery.length) return true;
    if (tokenIdx >= tokens.length) return false;

    const stateKey = tokenIdx * 1024 + queryIdx;
    if (visited.has(stateKey)) return false;
    visited.add(stateKey);

    const rem = normQuery.slice(queryIdx);
    const token = tokens[tokenIdx];

    for (const reading of token.readings) {
      if (rem.startsWith(reading) && matchFrom(tokenIdx + 1, queryIdx + reading.length)) {
        return true;
      }
      if (reading.startsWith(rem)) {
        return true;
      }
      if (token.allowInitial && rem[0] === reading[0] && matchFrom(tokenIdx + 1, queryIdx + 1)) {
        return true;
      }
    }
    return false;
  };

  return matchFrom(0, 0);
}

/**
 * Finds the next matching entry in display order starting at or immediately after
 * `currentFocusedPath`, wrapping around the list end.
 */
export function findTypeAheadMatch(
  entries: readonly FileEntry[],
  query: string,
  currentFocusedPath: string | null,
  startAfterCurrent: boolean
): FileEntry | null {
  if (entries.length === 0 || !query) return null;
  const curIdx = currentFocusedPath
    ? entries.findIndex((entry) => entry.path === currentFocusedPath)
    : -1;
  const start =
    startAfterCurrent && curIdx >= 0
      ? (curIdx + 1) % entries.length
      : curIdx >= 0
      ? curIdx
      : 0;

  for (let i = 0; i < entries.length; i++) {
    const candidate = entries[(start + i) % entries.length];
    if (matchesTypeAhead(candidate.name, query)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Resolves the next type-ahead query and match on character input.
 * Multi-character matches (e.g. CJK double-initial `xx` -> `学习`) take priority
 * over single-character cycling (`d` -> `d` -> next `d*` entry).
 */
export function resolveNextTypeAhead(
  entries: readonly FileEntry[],
  currentQuery: string,
  incomingChar: string,
  currentFocusedPath: string | null
): { query: string; match: FileEntry | null } {
  if (!currentQuery) {
    return {
      query: incomingChar,
      match: findTypeAheadMatch(entries, incomingChar, currentFocusedPath, false),
    };
  }

  const appended = currentQuery + incomingChar;
  const appendedMatch = findTypeAheadMatch(entries, appended, currentFocusedPath, false);
  if (appendedMatch) {
    return { query: appended, match: appendedMatch };
  }

  const normIncoming = normalizeTypeAheadText(incomingChar);
  const normAppendedChars = Array.from(normalizeTypeAheadText(appended));
  if (
    normIncoming.length === 1 &&
    normAppendedChars.length > 1 &&
    normAppendedChars.every((ch) => ch === normIncoming)
  ) {
    const cycleMatch = findTypeAheadMatch(entries, incomingChar, currentFocusedPath, true);
    if (cycleMatch) {
      return { query: incomingChar, match: cycleMatch };
    }
  }

  return { query: appended, match: null };
}

/**
 * Extracts a printable character from a `keydown` event, including a physical
 * `e.code` fallback when Windows WebView2 delivers `e.key === "Process"` under
 * an active Chinese/Japanese IME on non-input elements.
 */
export function extractTypeAheadChar(
  e: {
    key: string;
    code: string;
    ctrlKey: boolean;
    altKey: boolean;
    metaKey: boolean;
    shiftKey?: boolean;
  },
  allowSpace: boolean
): string | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  if (e.key === " ") return allowSpace ? " " : null;
  if (e.key.length === 1) return e.key;

  if (e.key === "Process") {
    const keyMatch = /^Key([A-Z])$/.exec(e.code);
    if (keyMatch) return keyMatch[1].toLowerCase();

    if (!e.shiftKey) {
      const digitMatch = /^Digit([0-9])$/.exec(e.code);
      if (digitMatch) return digitMatch[1];
    }

    const numpadMatch = /^Numpad([0-9])$/.exec(e.code);
    if (numpadMatch) return numpadMatch[1];

    if (allowSpace && e.code === "Space") return " ";
  }

  return null;
}
