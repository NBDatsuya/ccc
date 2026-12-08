import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { KEEP_A_CHANGELOG_SECTIONS, parseChangelog } from "../scripts/changelog-parser.mjs";

describe("parseChangelog", () => {
  it("exposes strictly the 6 Keep a Changelog 1.1.0 categories", () => {
    assert.deepEqual(KEEP_A_CHANGELOG_SECTIONS, [
      "Added",
      "Changed",
      "Deprecated",
      "Removed",
      "Fixed",
      "Security",
    ]);
  });

  it("parses both em-dash and space-separated timestamps, multi-line entries, and backtick tokens", () => {
    const md = `# Changelog

## [Unreleased]

### Added
- 2026-12-08 00:15 — Add \`--format json\` output to the CLI linter
  for automated CI checks.
- 2026-12-08 00:10 Support space-separated timestamp entries.
- Plain entry without timestamp.

### Fixed
- 2026-12-07 22:00 — Prevent empty stdin from throwing an unhandled error.

## [1.0.0] - 2026-12-01

### Added
- Initial release.

[Unreleased]: https://example.com/compare/v1.0.0...HEAD
`;

    const ast = parseChangelog(md);
    assert.equal(ast.versions.length, 2);
    assert.ok(ast.unreleased);
    assert.equal(ast.unreleased.heading, "Unreleased");
    assert.equal(ast.unreleased.sections.length, 2);

    const added = ast.unreleased.sections[0];
    assert.equal(added.name, "Added");
    assert.equal(added.entries.length, 3);
    assert.equal(added.entries[0].id, "E1");
    assert.equal(added.entries[0].timestamp, "2026-12-08 00:15");
    assert.match(added.entries[0].text, /for automated CI checks\./);
    assert.deepEqual(added.entries[0].backtickTokens, ["--format json"]);

    assert.equal(added.entries[1].id, "E2");
    assert.equal(added.entries[1].timestamp, "2026-12-08 00:10");
    assert.equal(added.entries[1].text, "Support space-separated timestamp entries.");

    assert.equal(added.entries[2].id, "E3");
    assert.equal(added.entries[2].timestamp, null);

    const fixed = ast.unreleased.sections[1];
    assert.equal(fixed.entries[0].id, "E4");
    assert.equal(fixed.entries[0].timestamp, "2026-12-07 22:00");
  });

  it("detects bold leads and non-standard section headings", () => {
    const md = `## [Unreleased]

### Misc
- 2026-12-08 00:15 — **Summary:** Drop v1 endpoint.
`;
    const ast = parseChangelog(md);
    assert.equal(ast.unreleased.sections[0].name, "Misc");
    assert.equal(ast.unreleased.sections[0].entries[0].hasBoldLead, true);
  });
});
