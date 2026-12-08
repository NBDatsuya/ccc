import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { lintChangelog } from "../scripts/rules.mjs";
import { mergeConfig, parseToml } from "../scripts/shared/config.mjs";

function makeConfig(tomlText = "") {
  return mergeConfig(tomlText ? parseToml(tomlText) : {}, null);
}

describe("Keep a Changelog 1.1.0 strict 6-category structure & timestamps", () => {
  it("passes clean timestamped entries in both em-dash and space-separated formats", () => {
    const md = `# Changelog

## [Unreleased]

### Added
- 2026-12-08 05:43 — Support JSON diagnostics via \`--format json\`.
- 2026-12-08 05:10 Allow space-separated timestamps without a dash.

### Changed
- 2026-12-08 05:40 — Removed legacy v1 auth header support; clients must pass \`Authorization: Bearer\`.

### Fixed
- 2026-12-08 05:30 — Stop rejecting valid multi-line footer descriptions when a blank line precedes the trailer.
`;

    const res = lintChangelog(md);
    assert.equal(res.valid, true);
    assert.equal(res.errors.length, 0);
    assert.equal(res.warnings.length, 0);
  });

  it("rejects non-standard category headings and empty sections", () => {
    const md = `## [Unreleased]

### Refactored
- 2026-12-08 05:43 — Reorganize modules.

### Added

### Fixed
- 2026-12-08 05:40 — Resolve crash when reading empty input.
`;
    const res = lintChangelog(md);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.rule === "section-valid-names"));
    assert.ok(res.errors.some((e) => e.rule === "section-no-empty"));
  });

  it("enforces timestamp format and newest-first ordering by default, and allows opting out", () => {
    const md = `## [Unreleased]

### Added
- 2026-12-07 10:00 — Older entry placed first.
- 2026-12-08 00:20 — Newer entry placed second.
- Missing timestamp entry.
`;
    const defaultRes = lintChangelog(md);
    assert.equal(defaultRes.valid, false);
    assert.equal(defaultRes.errors.filter((e) => e.rule === "entry-timestamp-format").length, 2);

    const noTsCfg = makeConfig(`
      [changelog]
      require_timestamps = false
    `);
    const plainMd = `## [Unreleased]

### Added
- Plain entry when timestamps are disabled.
`;
    assert.equal(lintChangelog(plainMd, { config: noTsCfg }).valid, true);
  });
});

describe("User-perspective & anti-leakage rules", () => {
  it("rejects commit-message prefixes, bold leads, and source file paths", () => {
    const md = `## [Unreleased]

### Added
- 2026-12-08 05:43 — feat(cli): add new flag
- 2026-12-08 05:42 — **New Flag:** Add verbose output mode.
- 2026-12-08 05:41 — Update logic inside src/parser/commit.mjs for parsing.
`;
    const res = lintChangelog(md);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.rule === "entry-no-commit-prefix"));
    assert.ok(res.errors.some((e) => e.rule === "entry-no-bold-lead"));
    assert.ok(res.errors.some((e) => e.rule === "entry-no-file-paths"));
  });

  it("allows backticked user-runnable scripts and shell commands while still rejecting source file paths", () => {
    const okMd = `## [Unreleased]

### Added
- 2026-12-08 05:43 — Add \`install-hooks.sh\` and \`./install-hooks.ps1\` for one-command Git hook installation.
- 2026-12-08 05:42 — Run \`sh scripts/setup.sh --with-hook\` to configure commit hooks.
`;
    const okRes = lintChangelog(okMd);
    assert.equal(okRes.valid, true);
    assert.equal(okRes.errors.length, 0);

    const breakingBoldMd = `## [Unreleased]

### Added
- 2026-12-08 05:43 — **Breaking:** Added \`AGENTS.md.example\` and dedicated \`AGENTS.md\` to this repo.

### Changed
- 2026-12-08 05:42 — **Breaking change:** Changed the default request timeout from 5s to 30s.
`;
    const breakingBoldRes = lintChangelog(breakingBoldMd);
    assert.equal(breakingBoldRes.valid, true);
    assert.equal(breakingBoldRes.errors.length, 0);

    const badMd = `## [Unreleased]

### Added
- 2026-12-08 05:43 — Updated \`src/parser/commit.mjs\` to handle multi-line trailers.
`;
    const badRes = lintChangelog(badMd);
    assert.equal(badRes.valid, false);
    assert.ok(badRes.errors.some((e) => e.rule === "entry-no-file-paths"));
  });

  it("warns on developer-internal jargon and vague unmeasured praise (English and Chinese)", () => {
    const md = `## [Unreleased]

### Changed
- 2026-12-08 05:43 — Extracted helper function and refactored internal state handling.
- 2026-12-08 05:42 — Improved UX with various improvements across the dashboard.
- 2026-12-08 05:41 — 重构了内部逻辑并优化了体验。
`;
    const res = lintChangelog(md);
    assert.ok(res.warnings.some((w) => w.rule === "entry-no-internal-jargon"));
    assert.ok(res.warnings.some((w) => w.rule === "entry-no-vague-praise"));
  });
});

describe("Intermediate state & Git net-diff rules", () => {
  it("flags duplicate/overlapping topics across Added and Fixed (intermediate states)", () => {
    const md = `## [Unreleased]

### Added
- 2026-12-08 05:43 — Add PKCE OAuth login flow for desktop clients.

### Fixed
- 2026-12-08 05:42 — Fix PKCE OAuth login flow timeout for desktop clients.
`;
    const res = lintChangelog(md);
    assert.ok(res.warnings.some((w) => w.rule === "entry-no-duplicate-topic"));
  });

  it("flags pseudo-Fixed entries when net diff only adds brand-new files (unreleased feature)", () => {
    const md = `## [Unreleased]

### Added
- 2026-12-08 05:43 — Add CSV export command.

### Fixed
- 2026-12-08 05:42 — Fix quoting bug in CSV export command.
`;
    const gitContext = {
      isGitRepo: true,
      baseRef: "v1.0.0",
      hasPriorRelease: true,
      netFiles: {
        added: ["scripts/csv-export.mjs"],
        modified: [],
        deleted: [],
        renamed: [],
      },
      commits: [],
      nonConventionalCommits: [],
      breakingCommits: [],
      internalCommits: [],
      fixCommits: [],
    };

    const res = lintChangelog(md, { gitContext });
    assert.ok(res.warnings.some((w) => w.rule === "unreleased-feature-fixed"));
  });

  it("fails on Fixed when repository has zero Git history, and warns without hard-failing on tagless repos with commit history", () => {
    const md = `## [Unreleased]

### Fixed
- 2026-12-08 05:42 — Resolve crash when parsing empty config.
`;
    const noHistoryCtx = {
      isGitRepo: true,
      baseRef: null,
      hasPriorRelease: false,
      netFiles: { added: ["src/config.mjs"], modified: [], deleted: [], renamed: [] },
      commits: [],
      nonConventionalCommits: [],
      breakingCommits: [],
      internalCommits: [],
      fixCommits: [],
    };
    const noHistoryRes = lintChangelog(md, { gitContext: noHistoryCtx });
    assert.equal(noHistoryRes.valid, false);
    assert.ok(noHistoryRes.errors.some((e) => e.rule === "unreleased-feature-fixed"));

    const taglessHistoryCtx = {
      ...noHistoryCtx,
      commits: [
        {
          hash: "11111111",
          header: "feat: initial setup",
          type: "feat",
          scope: null,
          subject: "initial setup",
          isConventional: true,
          isBreaking: false,
          breakingChanges: [],
          changelogSection: "Added",
        },
        {
          hash: "22222222",
          header: "fix: handle empty config",
          type: "fix",
          scope: null,
          subject: "handle empty config",
          isConventional: true,
          isBreaking: false,
          breakingChanges: [],
          changelogSection: "Fixed",
        },
      ],
    };
    const taglessRes = lintChangelog(md, { gitContext: taglessHistoryCtx });
    assert.equal(taglessRes.valid, true);
    assert.ok(taglessRes.warnings.some((w) => w.rule === "unreleased-feature-fixed"));
  });

  it("enforces breaking-change-documented against parsed commits with isBreaking === true", () => {
    const gitContext = {
      isGitRepo: true,
      baseRef: "v1.0.0",
      hasPriorRelease: true,
      netFiles: { added: [], modified: ["src/auth.mjs"], deleted: [], renamed: [] },
      commits: [],
      nonConventionalCommits: [],
      breakingCommits: [
        {
          hash: "abc12345",
          header: "feat(auth)!: drop v1 session cookie format",
          type: "feat",
          scope: "auth",
          subject: "drop v1 session cookie format",
          isBreaking: true,
          breakingChanges: [
            { source: "header", description: "drop v1 session cookie format" },
          ],
        },
      ],
      internalCommits: [],
      fixCommits: [],
    };

    const missingMd = `## [Unreleased]

### Added
- 2026-12-08 05:43 — Add new CLI flag for verbose logging.
`;
    const missingRes = lintChangelog(missingMd, { gitContext });
    assert.equal(missingRes.valid, false);
    assert.ok(missingRes.errors.some((e) => e.rule === "breaking-change-documented"));

    const documentedMd = `## [Unreleased]

### Removed
- 2026-12-08 05:43 — Removed the v1 session cookie format; existing users must sign in again.
`;
    const okRes = lintChangelog(documentedMd, { gitContext });
    assert.equal(okRes.valid, true);
  });
});
