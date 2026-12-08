import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { mergeConfig, parseToml } from "../scripts/shared/config.mjs";
import { buildConfigBlueprint, renderTomlConfig } from "../scripts/configure.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = path.resolve(__dirname, "..");
const CLI_PATH = path.join(SKILL_DIR, "scripts", "cli.mjs");
const EXAMPLE_TOML_PATH = path.join(SKILL_DIR, "assets", "ccc.example.toml");
const HOOK_PATH = path.join(SKILL_DIR, "scripts", "commit-msg");

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: "utf8",
    ...options,
  });
}

describe("ccc.example.toml & configure generator", () => {
  it("parses assets/ccc.example.toml cleanly with zero errors", () => {
    const text = fs.readFileSync(EXAMPLE_TOML_PATH, "utf8");
    const parsed = parseToml(text);
    const merged = mergeConfig(parsed, EXAMPLE_TOML_PATH);

    assert.equal(merged.general.relaxed_types, false);
    assert.equal(merged.types.priority.length, 11);
    assert.deepEqual(merged.rules["header-max-length"], [2, "always", 100]);
    assert.deepEqual(merged.rules["subject-case"], [1, "never", ["upper-case"]]);
  });

  it("generates valid ccc.toml via configure blueprint across presets and custom types", () => {
    const blueprint = buildConfigBlueprint({
      preset: "strict-typography",
      subjectCase: "sentence-case",
      lineLength: 72,
      enabledPresets: ["security", "hotfix"],
      customTypes: [
        {
          name: "content",
          description: "Game content assets",
          changelog_section: "Changed",
          semver_bump: "none",
        },
      ],
      requireBreakingFooter: true,
    });

    const toml = renderTomlConfig(blueprint);
    const merged = mergeConfig(parseToml(toml), "ccc.toml");

    assert.deepEqual(merged.rules["header-max-length"], [2, "always", 72]);
    assert.deepEqual(merged.rules["body-max-line-length"], [2, "always", 72]);
    assert.deepEqual(merged.rules["subject-case"], [2, "always", "sentence-case"]);
    assert.deepEqual(merged.rules["breaking-change-require-footer"], [2, "always"]);
    assert.ok(merged.rules["type-enum"][2].includes("security"));
    assert.ok(merged.rules["type-enum"][2].includes("hotfix"));
    assert.ok(merged.rules["type-enum"][2].includes("content"));
  });
});

describe("cli.mjs end-to-end", () => {
  it("lints valid and invalid messages via stdin and exits 0 / 1", () => {
    const ok = runCli(["lint", "-"], {
      input: "feat(cli): add json output mode\n",
    });
    assert.equal(ok.status, 0);
    assert.match(ok.stdout, /PASS/);

    const bad = runCli(["lint", "-"], {
      input: "invalid: bad commit.\n",
    });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /FAIL \[type-enum\]/);
    assert.match(bad.stderr, /FAIL \[subject-full-stop\]/);
  });

  it("emits structured JSON output for lint --format json", () => {
    const res = runCli(["lint", "--format", "json", "-m", "feat: trailing dot."]);
    assert.equal(res.status, 1);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.valid, false);
    assert.ok(payload.errors.some((e) => e.rule === "subject-full-stop"));
    assert.equal(payload.parsed.type, "feat");
  });

  it("emits AST with breakingChanges and changelog metadata for parse --format json", () => {
    const msg = [
      "feat(api)!: drop v1 auth endpoints",
      "",
      "BREAKING CHANGE: Clients must migrate to /v2/auth.",
    ].join("\n");

    const res = runCli(["parse", "--format", "json", "-"], { input: msg });
    assert.equal(res.status, 0);
    const payload = JSON.parse(res.stdout);

    assert.equal(payload.type, "feat");
    assert.equal(payload.scope, "api");
    assert.equal(payload.isBreaking, true);
    assert.equal(payload.changelogSection, "Added");
    assert.equal(payload.semverBump, "major");
    assert.equal(payload.breakingChanges.length, 2);
  });

  it("auto-discovers ccc.toml in cwd and applies rule overrides + type extensions", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ccc-cli-cfg-"));
    try {
      fs.writeFileSync(
        path.join(tmpDir, "ccc.toml"),
        `
[type_extensions.security]
description = "Security fix"
changelog_section = "Security"
semver_bump = "patch"

[rules]
header_max_length = [2, "always", 40]
`,
        "utf8",
      );

      const ok = runCli(["lint", "--cwd", tmpDir, "-m", "security: patch xss"]);
      assert.equal(ok.status, 0);

      const parsedRes = runCli(["parse", "--cwd", tmpDir, "-m", "security: patch xss"]);
      assert.equal(parsedRes.status, 0);
      const parsed = JSON.parse(parsedRes.stdout);
      assert.equal(parsed.changelogSection, "Security");
      assert.equal(parsed.semverBump, "patch");

      const tooLong = runCli([
        "lint",
        "--cwd",
        tmpDir,
        "-m",
        "security: this header clearly exceeds forty chars",
      ]);
      assert.equal(tooLong.status, 1);
      assert.match(tooLong.stderr, /header-max-length/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("uses LF line endings for commit-msg hook and installs template + hook cleanly", () => {
    const hookRaw = fs.readFileSync(HOOK_PATH, "utf8");
    assert.equal(hookRaw.includes("\r"), false, "commit-msg must use LF line endings");

    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "ccc-cli-repo-"));
    try {
      execFileSync("git", ["init"], { cwd: tmpRepo, stdio: "ignore" });
      const res = runCli(["install", "--with-hook", "--cwd", tmpRepo]);
      assert.equal(res.status, 0, res.stderr);

      const configuredTemplate = execFileSync("git", ["config", "--get", "commit.template"], {
        cwd: tmpRepo,
        encoding: "utf8",
      }).trim();
      assert.ok(configuredTemplate.endsWith("gitmessage.txt"));

      const installedHook = path.join(tmpRepo, ".git", "hooks", "commit-msg");
      const installedCli = path.join(tmpRepo, ".git", "hooks", "ccc-commit", "cli.mjs");
      assert.equal(fs.existsSync(installedHook), true);
      assert.equal(fs.existsSync(installedCli), true);
      assert.equal(fs.readFileSync(installedHook, "utf8").includes("\r"), false);

      // Verify the installed commit-msg hook rejects invalid messages and accepts valid ones.
      const gitEnv = {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      };

      const badCommit = spawnSync(
        "git",
        ["commit", "--allow-empty", "-m", "bad: invalid type."],
        { cwd: tmpRepo, encoding: "utf8", env: gitEnv },
      );
      assert.notEqual(badCommit.status, 0, "Expected commit-msg hook to block invalid commit");
      assert.match(badCommit.stderr, /FAIL \[type-enum\]/);

      const goodCommit = spawnSync(
        "git",
        ["commit", "--allow-empty", "-m", "feat(hook): verify commit-msg hook execution"],
        { cwd: tmpRepo, encoding: "utf8", env: gitEnv },
      );
      assert.equal(goodCommit.status, 0, goodCommit.stderr);
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });
});
