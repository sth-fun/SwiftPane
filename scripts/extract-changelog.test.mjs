import { describe, expect, it } from "vitest";
import { extractChangelogSection } from "./extract-changelog.mjs";

const SAMPLE = [
  "# Changelog",
  "",
  "## [Unreleased]",
  "",
  "## [0.2.0] - 2026-12-01",
  "",
  "### Added",
  "- Upcoming plugin support.",
  "",
  "## [0.1.0] - 2026-11-29",
  "",
  "### Added",
  "- Initial release.",
  "- Fixed CRLF handling.",
  "",
].join("\r\n");

describe("extractChangelogSection", () => {
  it("extracts the requested version with or without leading 'v' across CRLF lines", () => {
    const body = extractChangelogSection(SAMPLE, "v0.1.0");
    expect(body).toBe("### Added\n- Initial release.\n- Fixed CRLF handling.");
    expect(extractChangelogSection(SAMPLE, "0.2.0")).toBe(
      "### Added\n- Upcoming plugin support."
    );
  });

  it("throws when the version is missing or empty unless allowUnreleased has notes", () => {
    expect(() => extractChangelogSection(SAMPLE, "v9.9.9")).toThrow(/9\.9\.9/);
    expect(() => extractChangelogSection(SAMPLE, "Unreleased")).toThrow(
      /Unreleased/
    );

    const withUnreleased = [
      "# Changelog",
      "",
      "## [Unreleased]",
      "",
      "### Fixed",
      "- Draft release fix.",
      "",
      "## [0.1.0] - 2026-11-29",
      "",
      "- Initial release.",
    ].join("\n");

    expect(
      extractChangelogSection(withUnreleased, "v0.1.1", { allowUnreleased: true })
    ).toBe("### Fixed\n- Draft release fix.");
    expect(() => extractChangelogSection(withUnreleased, "v0.1.1")).toThrow(
      /0\.1\.1/
    );
  });
});
