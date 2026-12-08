import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { buildAuditQuestions, evaluateAttestation } from "../scripts/audit.mjs";
import { parseChangelog } from "../scripts/changelog-parser.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, "..", "scripts", "cli.mjs");

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: "utf8",
    ...options,
  });
}

describe("audit gate unit logic (buildAuditQuestions & evaluateAttestation)", () => {
  it("generates targeted Fixed-baseline, Changed-baseline, user-perspective, and net-diff questions", () => {
    const ast = parseChangelog(`## [Unreleased]

### Added
- Add CSV export command.

### Changed
- Default request timeout changed from 5s to 30s.

### Fixed
- Prevent crash when loading an empty config file.
`);

    const questions = buildAuditQuestions(ast, { baseRef: "v1.0.0" });
    const ids = questions.map((q) => q.id);

    assert.ok(ids.includes("fixed-released-E3"));
    assert.ok(ids.includes("changed-released-E2"));
    assert.ok(ids.includes("user-perspective-E1"));
    assert.ok(ids.includes("user-perspective-E2"));
    assert.ok(ids.includes("user-perspective-E3"));
    assert.ok(ids.includes("net-diff-no-intermediate"));
  });

  it("uses accurate no-tag baseline wording when repository has no prior release tags", () => {
    const ast = parseChangelog(`## [Unreleased]

### Added
- Add CLI tool.

### Changed
- Update default config path.
`);

    const noHistoryQs = buildAuditQuestions(ast, {
      baseRef: null,
      hasPriorRelease: false,
      commits: [],
    });
    const changedNoHistory = noHistoryQs.find((q) => q.id === "changed-released-E2");
    assert.ok(changedNoHistory);
    assert.match(changedNoHistory.question, /no prior Git history/);

    const taglessQs = buildAuditQuestions(ast, {
      baseRef: null,
      hasPriorRelease: false,
      commits: [{ hash: "abc12345" }],
    });
    const changedTagless = taglessQs.find((q) => q.id === "changed-released-E2");
    assert.ok(changedTagless);
    assert.match(changedTagless.question, /no Git tags/);
  });

  it("rejects bare rubber-stamping and circular 'because there was a fix commit' excuses", () => {
    const ast = parseChangelog(`## [Unreleased]

### Fixed
- Prevent crash when config file is empty.
`);
    const questions = buildAuditQuestions(ast, { baseRef: "v1.0.0" });

    // Bare "ok" evidence rejected
    const rubberStamp = evaluateAttestation(questions, {
      answers: questions.map((q) => ({ id: q.id, pass: true, evidence: "ok" })),
    });
    assert.equal(rubberStamp.passed, false);
    assert.ok(rubberStamp.failures.some((f) => f.reason === "insufficient-evidence"));

    // Circular "saw a fix commit" excuse rejected specifically on Fixed question
    const circular = evaluateAttestation(questions, {
      answers: [
        {
          id: "fixed-released-E1",
          pass: true,
          evidence: "Listed under Fixed because there was a fix commit in git log.",
        },
        {
          id: "user-perspective-E1",
          pass: true,
          evidence: "Users saw an unhandled crash when running with an empty config file.",
        },
        {
          id: "net-diff-no-intermediate",
          pass: true,
          evidence: "Checked git diff v1.0.0..HEAD; only one final-state change exists.",
        },
      ],
    });
    assert.equal(circular.passed, false);
    assert.ok(
      circular.failures.some(
        (f) => f.id === "fixed-released-E1" && f.reason === "circular-commit-excuse",
      ),
    );
  });

  it("fails with concrete rewrite action when any item is answered NO", () => {
    const ast = parseChangelog(`## [Unreleased]

### Fixed
- Fix formatting bug in new CSV exporter.
`);
    const questions = buildAuditQuestions(ast, { baseRef: "v1.0.0" });

    const res = evaluateAttestation(questions, {
      answers: [
        {
          id: "fixed-released-E1",
          pass: false,
          evidence: "CSV exporter was introduced after v1.0.0.",
        },
        {
          id: "user-perspective-E1",
          pass: true,
          evidence: "Users notice quoted CSV cells.",
        },
        {
          id: "net-diff-no-intermediate",
          pass: true,
          evidence: "Only one entry.",
        },
      ],
    });
    assert.equal(res.passed, false);
    assert.equal(res.failures.length, 1);
    assert.equal(res.failures[0].reason, "failed-check");
    assert.match(res.failures[0].action, /fold it into its parent '### Added'/);
  });
});

describe("ccc-changelog CLI end-to-end with real Git repo", () => {
  it("runs context, lint, and two-phase Challenge -> Attestation audit cleanly", () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "ccc-changelog-e2e-"));
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    };

    try {
      execFileSync("git", ["init"], { cwd: tmpRepo, env: gitEnv, stdio: "ignore" });
      fs.writeFileSync(path.join(tmpRepo, "app.mjs"), "export const v = 1;\n", "utf8");
      execFileSync("git", ["add", "app.mjs"], { cwd: tmpRepo, env: gitEnv, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "feat: initial release"], {
        cwd: tmpRepo,
        env: gitEnv,
        stdio: "ignore",
      });
      execFileSync("git", ["tag", "v1.0.0"], { cwd: tmpRepo, env: gitEnv, stdio: "ignore" });

      // Post-v1.0.0 commits: one breaking change + one fix on already-released app.mjs
      fs.writeFileSync(path.join(tmpRepo, "app.mjs"), "export const v = 2;\n", "utf8");
      execFileSync("git", ["add", "app.mjs"], { cwd: tmpRepo, env: gitEnv, stdio: "ignore" });
      execFileSync(
        "git",
        ["commit", "-m", "feat(api)!: change default output format to JSON\n\nBREAKING CHANGE: Plain text is no longer default."],
        { cwd: tmpRepo, env: gitEnv, stdio: "ignore" },
      );

      // 1. context command reports v1.0.0 baseRef and breaking commit
      const ctxRes = runCli(["context", "--cwd", tmpRepo, "--format", "json"]);
      assert.equal(ctxRes.status, 0, ctxRes.stderr);
      const ctx = JSON.parse(ctxRes.stdout);
      assert.equal(ctx.baseRef, "v1.0.0");
      assert.equal(ctx.breakingCommits.length, 1);

      // 2. Write a CHANGELOG that properly documents the breaking change under Changed
      const changelogPath = path.join(tmpRepo, "CHANGELOG");
      fs.writeFileSync(
        changelogPath,
        `# Changelog

## [Unreleased]

### Changed
- 2026-12-08 05:43 — Changed default output format from plain text to JSON; pass \`--format text\` to restore the previous output.
`,
        "utf8",
      );

      // 3. Phase 1 audit without --attest exits 3 (AUDIT_REQUIRED) and emits JSON questions
      const challengeRes = runCli([
        "audit",
        "--cwd",
        tmpRepo,
        "--format",
        "json",
        changelogPath,
      ]);
      assert.equal(challengeRes.status, 3, challengeRes.stderr);
      const challenge = JSON.parse(challengeRes.stdout);
      assert.equal(challenge.status, "AUDIT_REQUIRED");
      assert.ok(challenge.questions.length >= 2);

      // 4. Phase 2 audit with concrete attestation exits 0
      const attestation = {
        answers: challenge.questions.map((q) => ({
          id: q.id,
          pass: true,
          evidence:
            q.category === "net-diff"
              ? "Verified against git diff v1.0.0; only the final output-format change is recorded."
              : "CLI callers directly observe JSON instead of plain text by default compared to v1.0.0.",
        })),
      };

      const passRes = runCli([
        "audit",
        "--cwd",
        tmpRepo,
        "--attest",
        JSON.stringify(attestation),
        changelogPath,
      ]);
      assert.equal(passRes.status, 0, passRes.stderr);
      assert.match(passRes.stdout, /PASS: Static lint and all/);
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });
});
