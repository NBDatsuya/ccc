import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { matchIgnorePattern, parseCommit, preprocessMessage } from "../scripts/shared/parser.mjs";

describe("preprocessMessage", () => {
  it("strips git comment lines, scissors diff, and normalizes CRLF", () => {
    const raw = [
      "# Please enter the commit message",
      "feat(auth): add login\r",
      "\r",
      "Body line one.\r",
      "# comment in middle",
      "# ------------------------ >8 ------------------------",
      "diff --git a/foo.js b/foo.js",
      "+console.log('ignored');",
    ].join("\n");

    const lines = preprocessMessage(raw);
    assert.deepEqual(lines, ["feat(auth): add login", "", "Body line one."]);
  });

  it("preserves trailing spaces on content lines for typography checks", () => {
    const lines = preprocessMessage("feat: add feature  \n\nBody line   \n");
    assert.deepEqual(lines, ["feat: add feature  ", "", "Body line   "]);
  });
});

describe("matchIgnorePattern", () => {
  it("matches default Git auto-generated commit headers", () => {
    const patterns = ["^Merge ", "^Revert ", "^fixup! ", "^squash! "];
    assert.equal(matchIgnorePattern("Merge branch 'main' into feat", patterns).ignored, true);
    assert.equal(matchIgnorePattern('Revert "feat: add login"', patterns).ignored, true);
    assert.equal(matchIgnorePattern("fixup! feat: add login", patterns).ignored, true);
    assert.equal(matchIgnorePattern("squash! fix: handle null", patterns).ignored, true);
    assert.equal(matchIgnorePattern("feat: normal commit", patterns).ignored, false);
  });
});

describe("parseCommit", () => {
  it("parses header with type, scope, and subject", () => {
    const ast = parseCommit("feat(auth): add PKCE token verification");
    assert.equal(ast.type, "feat");
    assert.equal(ast.scope, "auth");
    assert.equal(ast.hasBang, false);
    assert.equal(ast.subject, "add PKCE token verification");
    assert.equal(ast.body, null);
    assert.deepEqual(ast.footers, []);
    assert.equal(ast.isBreaking, false);
    assert.deepEqual(ast.breakingChanges, []);
    assert.deepEqual(ast.syntaxIssues, []);
  });

  it("parses header breaking change indicator '!' with and without scope", () => {
    const a = parseCommit("feat!: drop Node 16 support");
    assert.equal(a.type, "feat");
    assert.equal(a.scope, null);
    assert.equal(a.hasBang, true);
    assert.equal(a.isBreaking, true);
    assert.deepEqual(a.breakingChanges, [
      { source: "header", description: "drop Node 16 support" },
    ]);

    const b = parseCommit("fix(api)!: change error payload schema");
    assert.equal(b.type, "fix");
    assert.equal(b.scope, "api");
    assert.equal(b.hasBang, true);
    assert.equal(b.isBreaking, true);
    assert.deepEqual(b.breakingChanges, [
      { source: "header", description: "change error payload schema" },
    ]);
  });

  it("parses body and multi-line footers including BREAKING CHANGE, BREAKING-CHANGE, # trailers, and Co-authored-by", () => {
    const msg = [
      "feat(api): replace session cookie format",
      "",
      "Switch session tokens to signed JWT payloads so stateless edge",
      "workers can verify sessions without hitting the database.",
      "",
      "BREAKING CHANGE: Existing v1 session cookies are rejected.",
      "  All users must re-authenticate after upgrade.",
      "BREAKING-CHANGE: Removed legacy /v1/session endpoint.",
      "Refs #412",
      "Co-authored-by: Alice <alice@example.com>",
    ].join("\n");

    const ast = parseCommit(msg);
    assert.equal(ast.type, "feat");
    assert.equal(ast.scope, "api");
    assert.equal(ast.hasBang, false);
    assert.equal(ast.isBreaking, true);
    assert.equal(
      ast.body,
      "Switch session tokens to signed JWT payloads so stateless edge\nworkers can verify sessions without hitting the database.",
    );

    assert.equal(ast.footers.length, 4);
    assert.equal(ast.footers[0].token, "BREAKING CHANGE");
    assert.equal(ast.footers[0].separator, ": ");
    assert.equal(
      ast.footers[0].value,
      "Existing v1 session cookies are rejected.\nAll users must re-authenticate after upgrade.",
    );
    assert.equal(ast.footers[1].token, "BREAKING-CHANGE");
    assert.equal(ast.footers[2].token, "Refs");
    assert.equal(ast.footers[2].separator, " #");
    assert.equal(ast.footers[2].value, "412");
    assert.equal(ast.footers[3].token, "Co-authored-by");
    assert.equal(ast.footers[3].value, "Alice <alice@example.com>");

    assert.equal(ast.breakingChanges.length, 2);
    assert.equal(ast.breakingChanges[0].source, "footer");
    assert.match(ast.breakingChanges[0].description, /re-authenticate/);
  });

  it("detects common header syntax anomalies explicitly", () => {
    const unclosed = parseCommit("feat(auth: add login");
    assert.ok(unclosed.syntaxIssues.some((s) => /Unclosed scope/i.test(s)));

    const emptyScope = parseCommit("feat(): add login");
    assert.ok(emptyScope.syntaxIssues.some((s) => /Empty scope/i.test(s)));

    const spaceBeforeColon = parseCommit("feat : add login");
    assert.ok(spaceBeforeColon.syntaxIssues.some((s) => /before ':'/i.test(s)));

    const missingSpaceAfterColon = parseCommit("feat:add login");
    assert.ok(missingSpaceAfterColon.syntaxIssues.some((s) => /Missing space after ':'/i.test(s)));
    assert.equal(missingSpaceAfterColon.type, "feat");
    assert.equal(missingSpaceAfterColon.subject, "add login");
  });

  it("handles Unicode and CJK commit messages cleanly", () => {
    const ast = parseCommit("feat(登录): 支持扫码登录与令牌刷新");
    assert.equal(ast.type, "feat");
    assert.equal(ast.scope, "登录");
    assert.equal(ast.subject, "支持扫码登录与令牌刷新");
    assert.deepEqual(ast.syntaxIssues, []);
  });
});
