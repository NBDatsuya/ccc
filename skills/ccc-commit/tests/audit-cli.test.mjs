import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildCommitAuditQuestions,
  evaluateCommitAttestation,
} from "../scripts/audit.mjs";
import {
  analyzeReferenceClusters,
  isCommentsOnlyDiff,
  isFormattingOnlyDiff,
  lintCommitWithDiff,
} from "../scripts/diff-rules.mjs";
import { parseCommit } from "../scripts/shared/parser.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, "..", "scripts", "cli.mjs");

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: "utf8",
    ...options,
  });
}

describe("diff-rules helpers (formatting, comments, reference clustering)", () => {
  it("distinguishes pure formatting diffs from visual or value changes", () => {
    assert.equal(
      isFormattingOnlyDiff(
        ['  const label = "hello";'],
        ["const label = 'hello'"],
      ),
      true,
    );
    assert.equal(
      isFormattingOnlyDiff(["  color: #1f2937;"], ["  color: #ffffff;"]),
      false,
    );
    assert.equal(
      isFormattingOnlyDiff(["const timeout = 10000;"], ["const timeout = 5000;"]),
      false,
    );
  });

  it("identifies comment-only code diffs cleanly", () => {
    assert.equal(
      isCommentsOnlyDiff(
        ["// Explain parser edge case", "* @param {string} raw"],
        ["// Old comment"],
      ),
      true,
    );
    assert.equal(
      isCommentsOnlyDiff(["// comment", "const x = 2;"], ["const x = 1;"]),
      false,
    );
  });

  it("groups mutually referenced files into one cluster and separates unreferenced modules", () => {
    const connected = analyzeReferenceClusters(
      [
        { path: "src/cli.mjs", status: "M" },
        { path: "src/audit.mjs", status: "A" },
        { path: "tests/audit.test.mjs", status: "A" },
      ],
      {
        fileContents: new Map([
          ["src/cli.mjs", 'import { run } from "./audit.mjs";\n'],
          ["src/audit.mjs", "export function run() {}\n"],
          ["tests/audit.test.mjs", 'import { run } from "../src/audit.mjs";\n'],
        ]),
      },
    );
    assert.equal(connected.clusters.length, 1);
    assert.ok(connected.edges.length >= 2);

    const disconnected = analyzeReferenceClusters(
      [
        { path: "src/auth/login.mjs", status: "M" },
        { path: "src/billing/invoice.mjs", status: "M" },
      ],
      {
        fileContents: new Map([
          ["src/auth/login.mjs", "export function login() {}\n"],
          ["src/billing/invoice.mjs", "export function bill() {}\n"],
        ]),
      },
    );
    assert.equal(disconnected.clusters.length, 2);
    assert.equal(disconnected.edges.length, 0);

    const mirrored = analyzeReferenceClusters(
      [
        { path: "shared/config.mjs", status: "M" },
        { path: "skills/ccc-commit/scripts/shared/config.mjs", status: "M" },
      ],
      { fileContents: new Map() },
    );
    assert.equal(mirrored.clusters.length, 1);
  });
});

describe("lintCommitWithDiff semantic & staged-diff rules", () => {
  it("blocks classifying UI layout and color palette adjustments as 'style' (Chinese and English)", () => {
    const zh = lintCommitWithDiff(
      parseCommit("style(home): 调整首页布局和配色方案"),
      null,
    );
    assert.equal(zh.valid, false);
    assert.ok(zh.errors.some((e) => e.rule === "type-style-no-visual-or-logic"));

    const en = lintCommitWithDiff(
      parseCommit("style(ui): adjust button color palette and card padding"),
      null,
    );
    assert.equal(en.valid, false);
    assert.ok(en.errors.some((e) => e.rule === "type-style-no-visual-or-logic"));
  });

  it("blocks 'style' when staged diff has visual/CSS or non-formatting changes, but allows pure formatting", () => {
    const badDiffCtx = {
      stagedFiles: [
        {
          path: "src/theme.css",
          status: "M",
          category: "style-asset",
          isDocSync: false,
          formattingOnly: false,
          commentsOnly: false,
          hasVisualChange: true,
        },
      ],
      clusters: [["src/theme.css"]],
      allFormattingOnly: false,
      visualStyleSignals: [{ path: "src/theme.css", reason: "non-formatting change in stylesheet/theme file" }],
      secretSignals: [],
      debugResidueSignals: [],
      breakingSignals: [],
    };
    const bad = lintCommitWithDiff(parseCommit("style: update theme tokens"), badDiffCtx);
    assert.equal(bad.valid, false);
    assert.ok(bad.errors.some((e) => e.rule === "type-style-no-visual-or-logic"));

    const pureFormatCtx = {
      stagedFiles: [
        {
          path: "src/parser.mjs",
          status: "M",
          category: "code",
          isDocSync: false,
          formattingOnly: true,
          commentsOnly: false,
          hasVisualChange: false,
        },
      ],
      clusters: [["src/parser.mjs"]],
      allFormattingOnly: true,
      visualStyleSignals: [],
      secretSignals: [],
      debugResidueSignals: [],
      breakingSignals: [],
    };
    const ok = lintCommitWithDiff(parseCommit("style: format parser with prettier"), pureFormatCtx);
    assert.equal(ok.valid, true);
    assert.equal(ok.errors.length, 0);
    assert.equal(ok.warnings.length, 0);
  });

  it("enforces type accuracy for docs, test, chore, and refactor", () => {
    const codeFile = {
      path: "src/app.mjs",
      status: "M",
      category: "code",
      isDocSync: false,
      formattingOnly: false,
      commentsOnly: false,
      hasVisualChange: false,
    };
    const commentOnlyFile = { ...codeFile, commentsOnly: true };

    const badDocs = lintCommitWithDiff(parseCommit("docs: document app behavior"), {
      stagedFiles: [codeFile],
      clusters: [["src/app.mjs"]],
    });
    assert.equal(badDocs.valid, false);
    assert.ok(badDocs.errors.some((e) => e.rule === "type-docs-only-docs"));

    const okDocs = lintCommitWithDiff(parseCommit("docs: add JSDoc comments to app"), {
      stagedFiles: [commentOnlyFile],
      clusters: [["src/app.mjs"]],
    });
    assert.equal(okDocs.valid, true);

    const badTest = lintCommitWithDiff(parseCommit("test: cover login edge cases"), {
      stagedFiles: [codeFile],
      clusters: [["src/app.mjs"]],
    });
    assert.equal(badTest.valid, false);
    assert.ok(badTest.errors.some((e) => e.rule === "type-test-only-tests"));

    const warnChore = lintCommitWithDiff(parseCommit("chore: clean up unused logic"), {
      stagedFiles: [codeFile],
      clusters: [["src/app.mjs"]],
    });
    assert.ok(warnChore.warnings.some((w) => w.rule === "type-chore-no-runtime-code"));

    const warnRefactor = lintCommitWithDiff(
      parseCommit("refactor(api): add pagination support"),
      null,
    );
    assert.ok(warnRefactor.warnings.some((w) => w.rule === "type-refactor-no-feature-or-fix"));
  });

  it("flags atomicity, vague subjects, secrets, debug residue, and unmarked breaking removals", () => {
    const mixedCtx = {
      stagedFiles: [
        {
          path: "src/auth/login.mjs",
          status: "M",
          category: "code",
          isDocSync: false,
          formattingOnly: false,
          commentsOnly: false,
          hasVisualChange: false,
        },
        {
          path: "src/billing/invoice.mjs",
          status: "M",
          category: "code",
          isDocSync: false,
          formattingOnly: false,
          commentsOnly: false,
          hasVisualChange: false,
        },
        {
          path: "CHANGELOG",
          status: "M",
          category: "doc",
          isDocSync: true,
          formattingOnly: false,
          commentsOnly: false,
          hasVisualChange: false,
        },
      ],
      clusters: [["src/auth/login.mjs"], ["src/billing/invoice.mjs"], ["CHANGELOG"]],
      allFormattingOnly: false,
      visualStyleSignals: [],
      secretSignals: [{ path: ".env", label: "sensitive file (.env / key / certificate)" }],
      debugResidueSignals: [{ path: "src/auth/login.mjs", label: "debugger statement" }],
      breakingSignals: [{ path: "src/auth/login.mjs", reason: "removed exported symbol 'legacyLogin'" }],
    };

    const res = lintCommitWithDiff(
      parseCommit("feat: add login and fix invoice calculation"),
      mixedCtx,
    );
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.rule === "diff-no-secrets"));
    assert.ok(res.warnings.some((w) => w.rule === "atomic-no-mixed-docs-code"));
    assert.ok(res.warnings.some((w) => w.rule === "atomic-single-intent-subject"));
    assert.ok(res.warnings.some((w) => w.rule === "atomic-unrelated-files"));
    assert.ok(res.warnings.some((w) => w.rule === "diff-no-debug-residue"));
    assert.ok(res.warnings.some((w) => w.rule === "breaking-change-diff-hint"));

    const zhMulti = lintCommitWithDiff(parseCommit("feat: 新增导出并修复崩溃"), null);
    assert.ok(zhMulti.warnings.some((w) => w.rule === "atomic-single-intent-subject"));

    const vague = lintCommitWithDiff(parseCommit("fix: 修改代码"), null);
    assert.ok(vague.warnings.some((w) => w.rule === "subject-no-vague-description"));
  });
});

describe("commit audit gate (buildCommitAuditQuestions & evaluateCommitAttestation)", () => {
  it("generates targeted questions and rejects rubber-stamping, style visual excuses, and convenience bundling", () => {
    const parsedStyle = parseCommit("style: reformat parser indentation");
    const questions = buildCommitAuditQuestions(parsedStyle, {
      stagedFiles: [{ path: "src/parser.mjs" }, { path: "src/billing.mjs" }],
      clusters: [["src/parser.mjs"], ["src/billing.mjs"]],
      unstagedFiles: [],
      untrackedFiles: [],
      breakingSignals: [],
    });

    const ids = questions.map((q) => q.id);
    assert.ok(ids.includes("conventional-format"));
    assert.ok(ids.includes("type-accuracy"));
    assert.ok(ids.includes("atomic-reference-cohesion"));
    assert.ok(ids.includes("session-scope-clean"));

    // 1. Bare rubber stamp rejected
    const rubber = evaluateCommitAttestation(questions, {
      answers: questions.map((q) => ({ id: q.id, pass: true, evidence: "ok" })),
    });
    assert.equal(rubber.passed, false);
    assert.ok(rubber.failures.every((f) => f.reason === "insufficient-evidence"));

    // 2. Affirmative UI/layout/color excuse for `style` + convenience bundling excuse rejected
    const badExcuses = evaluateCommitAttestation(questions, {
      answers: [
        {
          id: "conventional-format",
          pass: true,
          evidence: "Header uses standard type and concise subject.",
        },
        {
          id: "type-accuracy",
          pass: true,
          evidence: "调整了页面布局和配色方案，属于样式修改所以用 style。",
        },
        {
          id: "atomic-reference-cohesion",
          pass: true,
          evidence: "这两个文件顺手一起改了，方便一起提交。",
        },
        {
          id: "session-scope-clean",
          pass: true,
          evidence: "All staged files were edited during this task.",
        },
      ],
    });
    assert.equal(badExcuses.passed, false);
    assert.ok(
      badExcuses.failures.some(
        (f) => f.id === "type-accuracy" && f.reason === "invalid-style-excuse",
      ),
    );
    assert.ok(
      badExcuses.failures.some(
        (f) => f.id === "atomic-reference-cohesion" && f.reason === "invalid-bundling-excuse",
      ),
    );

    // 3. Valid negated confirmation on `style` passes cleanly
    const valid = evaluateCommitAttestation(questions, {
      answers: [
        {
          id: "conventional-format",
          pass: true,
          evidence: "Follows Conventional Commits 1.0.0 with clear single-intent header.",
        },
        {
          id: "type-accuracy",
          pass: true,
          evidence: "仅使用 prettier 调整缩进和分号，未涉及页面布局、配色或逻辑改动。",
        },
        {
          id: "atomic-reference-cohesion",
          pass: true,
          evidence: "Both files belong to the same automated formatter sweep with identical rules.",
        },
        {
          id: "session-scope-clean",
          pass: true,
          evidence: "Checked git status; only files formatted in this session are staged.",
        },
      ],
    });
    assert.equal(valid.passed, true);
  });

  it("includes breaking-change-impact when commit is breaking or diff removes exports, and returns actionable advice on NO", () => {
    const parsed = parseCommit("feat(api)!: drop legacy token header");
    const questions = buildCommitAuditQuestions(parsed, {
      stagedFiles: [{ path: "src/api.mjs" }],
      clusters: [["src/api.mjs"]],
      unstagedFiles: [],
      untrackedFiles: [],
      breakingSignals: [],
    });
    assert.ok(questions.some((q) => q.id === "breaking-change-impact"));

    const failed = evaluateCommitAttestation(questions, {
      answers: questions.map((q) => ({
        id: q.id,
        pass: q.id !== "atomic-reference-cohesion",
        evidence:
          q.id === "atomic-reference-cohesion"
            ? "Unrelated billing file was also staged."
            : "Verified directly against git diff --cached.",
      })),
    });
    assert.equal(failed.passed, false);
    assert.equal(failed.failures.length, 1);
    assert.equal(failed.failures[0].reason, "failed-check");
    assert.match(failed.failures[0].action, /Unstage unrelated or unreferenced files/);
  });
});

describe("ccc-commit CLI context, lint --staged, and two-phase audit E2E", () => {
  it("runs context, blocks style misuse on CSS edits, warns on disconnected clusters, and completes Challenge -> Attestation", () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "ccc-commit-audit-e2e-"));
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    };

    try {
      execFileSync("git", ["init"], { cwd: tmpRepo, env: gitEnv, stdio: "ignore" });
      fs.mkdirSync(path.join(tmpRepo, "src", "auth"), { recursive: true });
      fs.mkdirSync(path.join(tmpRepo, "src", "ui"), { recursive: true });
      fs.writeFileSync(path.join(tmpRepo, "src", "ui", "theme.css"), ".btn { color: #000; }\n");
      execFileSync("git", ["add", "."], { cwd: tmpRepo, env: gitEnv, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "chore: init"], {
        cwd: tmpRepo,
        env: gitEnv,
        stdio: "ignore",
      });

      // Stage a CSS color & layout change
      fs.writeFileSync(
        path.join(tmpRepo, "src", "ui", "theme.css"),
        ".btn { color: #1d4ed8; padding: 12px 16px; display: flex; }\n",
      );
      execFileSync("git", ["add", "src/ui/theme.css"], { cwd: tmpRepo, env: gitEnv, stdio: "ignore" });

      // 1. context detects visual/CSS change signal
      const ctxRes = runCli(["context", "--cwd", tmpRepo, "--format", "json"]);
      assert.equal(ctxRes.status, 0, ctxRes.stderr);
      const ctx = JSON.parse(ctxRes.stdout);
      assert.equal(ctx.stagedCount, 1);
      assert.equal(ctx.visualStyleSignals.length, 1);

      // 2. audit blocks misclassifying CSS layout/color change as `style:` (exit 1)
      const styleBlocked = runCli([
        "audit",
        "--cwd",
        tmpRepo,
        "-m",
        "style(ui): update button theme",
      ]);
      assert.equal(styleBlocked.status, 1);
      assert.match(styleBlocked.stderr, /FAIL \[type-style-no-visual-or-logic\]/);

      // 3. lint --staged also catches it
      const lintStaged = runCli([
        "lint",
        "--staged",
        "--cwd",
        tmpRepo,
        "-m",
        "style(ui): update button theme",
      ]);
      assert.equal(lintStaged.status, 1);
      assert.match(lintStaged.stderr, /type-style-no-visual-or-logic/);

      // 4. Now stage a cohesive feature (helper + consumer that imports it) and unstage theme.css
      execFileSync("git", ["reset", "HEAD", "src/ui/theme.css"], {
        cwd: tmpRepo,
        env: gitEnv,
        stdio: "ignore",
      });
      fs.writeFileSync(
        path.join(tmpRepo, "src", "auth", "token.mjs"),
        "export function verifyToken(t) { return Boolean(t); }\n",
      );
      fs.writeFileSync(
        path.join(tmpRepo, "src", "auth", "session.mjs"),
        'import { verifyToken } from "./token.mjs";\nexport function startSession(t) { return verifyToken(t); }\n',
      );
      execFileSync("git", ["add", "src/auth/token.mjs", "src/auth/session.mjs"], {
        cwd: tmpRepo,
        env: gitEnv,
        stdio: "ignore",
      });

      const ctxCohesive = JSON.parse(
        runCli(["context", "--cwd", tmpRepo, "--format", "json"]).stdout,
      );
      assert.equal(ctxCohesive.stagedCount, 2);
      assert.equal(ctxCohesive.clusters.length, 1);
      assert.equal(ctxCohesive.unstagedFiles.length, 1);

      // 5. Phase 1 audit without --attest exits 3 (AUDIT_REQUIRED)
      const challengeRes = runCli([
        "audit",
        "--cwd",
        tmpRepo,
        "--format",
        "json",
        "-m",
        "feat(auth): verify session tokens on startup",
      ]);
      assert.equal(challengeRes.status, 3, challengeRes.stderr);
      const challenge = JSON.parse(challengeRes.stdout);
      assert.equal(challenge.status, "AUDIT_REQUIRED");
      assert.equal(challenge.warnings.length, 0);
      assert.equal(challenge.questions.length, 4);

      // 6. Phase 2 audit with concrete attestation exits 0
      const attestation = {
        answers: [
          {
            id: "conventional-format",
            pass: true,
            evidence: "Header uses feat(auth) with concrete single-intent description.",
          },
          {
            id: "type-accuracy",
            pass: true,
            evidence: "Adds new token verification capability to auth session startup.",
          },
          {
            id: "atomic-reference-cohesion",
            pass: true,
            evidence: "src/auth/session.mjs directly imports verifyToken from src/auth/token.mjs.",
          },
          {
            id: "session-scope-clean",
            pass: true,
            evidence: "Only auth files from this task are staged; unrelated theme.css remains unstaged.",
          },
        ],
      };

      const passRes = runCli([
        "audit",
        "--cwd",
        tmpRepo,
        "--attest",
        JSON.stringify(attestation),
        "-m",
        "feat(auth): verify session tokens on startup",
      ]);
      assert.equal(passRes.status, 0, passRes.stderr);
      assert.match(passRes.stdout, /PASS: Static lint and all 4 commit audit item\(s\) verified/);
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });
});
