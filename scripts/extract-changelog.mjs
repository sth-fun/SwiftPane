import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

function normalizeTag(rawTag) {
  return String(rawTag ?? "")
    .trim()
    .replace(/^v/i, "");
}

export function extractChangelogSection(
  markdown,
  rawTag,
  options = { allowUnreleased: false }
) {
  const version = normalizeTag(rawTag);
  if (!version) {
    throw new Error("Release tag/version must not be empty.");
  }

  const lines = String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  const sections = new Map();
  let currentKey = null;
  let buffer = [];
  let inFence = false;

  const flush = () => {
    if (currentKey !== null) {
      sections.set(currentKey, buffer.join("\n").trim());
    }
  };

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
    }
    if (!inFence) {
      const heading = line.match(/^##\s+\[([^\]]+)\](?:\s*-\s*.*|\s*)$/);
      if (heading) {
        flush();
        currentKey = heading[1].trim();
        buffer = [];
        continue;
      }
      if (/^##\s+/.test(line)) {
        flush();
        currentKey = null;
        buffer = [];
        continue;
      }
    }
    if (currentKey !== null) {
      buffer.push(line);
    }
  }
  flush();

  for (const [key, body] of sections.entries()) {
    if (normalizeTag(key).toLowerCase() === version.toLowerCase()) {
      if (body) return body;
      break;
    }
  }

  if (options.allowUnreleased) {
    for (const [key, body] of sections.entries()) {
      if (key.toLowerCase() === "unreleased" && body) {
        return body;
      }
    }
  }

  throw new Error(
    `No non-empty CHANGELOG section found for version '${version}'. Update CHANGELOG.md before releasing.`
  );
}

function parseCliArgs(argv) {
  let tag = "";
  let changelogPath = "CHANGELOG.md";
  let outPath = "";
  let allowUnreleased = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--tag" && i + 1 < argv.length) {
      tag = argv[++i];
    } else if (arg === "--changelog" && i + 1 < argv.length) {
      changelogPath = argv[++i];
    } else if (arg === "--out" && i + 1 < argv.length) {
      outPath = argv[++i];
    } else if (arg === "--allow-unreleased") {
      allowUnreleased = true;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  return { tag, changelogPath, outPath, allowUnreleased };
}

function runCli() {
  const { tag, changelogPath, outPath, allowUnreleased } = parseCliArgs(
    process.argv.slice(2)
  );
  const resolvedChangelog = path.resolve(changelogPath);
  const raw = fs.readFileSync(resolvedChangelog, "utf8");
  const section = extractChangelogSection(raw, tag, { allowUnreleased });
  const output = `${section}\n`;
  if (outPath) {
    const resolvedOut = path.resolve(outPath);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, output, "utf8");
  } else {
    process.stdout.write(output);
  }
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
