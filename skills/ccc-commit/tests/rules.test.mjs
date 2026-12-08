import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DEFAULT_PRIORITY_TYPES, mergeConfig, parseToml } from "../scripts/shared/config.mjs";
import { lintCommit, matchesCase } from "../scripts/rules.mjs";

function makeConfig(tomlText = "") {
  return mergeConfig(tomlText ? parseToml(tomlText) : {}, null);
}

describe("matchesCase", () => {
  it("classifies all supported Latin case formats accurately", () => {
    assert.equal(matchesCase("add feature", "lower-case"), true);
    assert.equal(matchesCase("Add feature", "lower-case"), false);

    assert.equal(matchesCase("ADD FEATURE", "upper-case"), true);
    assert.equal(matchesCase("Add feature", "upper-case"), false);

    assert.equal(matchesCase("Add feature", "sentence-case"), true);
    assert.equal(matchesCase("Add OAuth2 support", "sentence-case"), true);
    assert.equal(matchesCase("add feature", "sentence-case"), false);
    assert.equal(matchesCase("UserProfile", "sentence-case"), false);

    assert.equal(matchesCase("Add User Login", "start-case"), true);
    assert.equal(matchesCase("Add user login", "start-case"), false);

    assert.equal(matchesCase("UserProfile", "pascal-case"), true);
    assert.equal(matchesCase("userProfile", "pascal-case"), false);
    assert.equal(matchesCase("USERPROFILE", "pascal-case"), false);

    assert.equal(matchesCase("userProfile", "camel-case"), true);
    assert.equal(matchesCase("auth", "camel-case"), true);
    assert.equal(matchesCase("UserProfile", "camel-case"), false);
    assert.equal(matchesCase("user-profile", "camel-case"), false);

    assert.equal(matchesCase("user-profile", "kebab-case"), true);
    assert.equal(matchesCase("api-v2", "kebab-case"), true);
    assert.equal(matchesCase("UserProfile", "kebab-case"), false);
  });

  it("returns null for non-cased scripts (CJK, numbers) so they are not falsely rejected", () => {
    assert.equal(matchesCase("添加登录功能", "upper-case"), null);
    assert.equal(matchesCase("添加登录功能", "lower-case"), null);
    assert.equal(matchesCase("12345", "lower-case"), null);
  });
});

describe("Priority 11 types, type extensions, and relaxed mode", () => {
  it("accepts all Priority 11 standard types by default", () => {
    for (const type of DEFAULT_PRIORITY_TYPES) {
      const res = lintCommit(`${type}: valid commit description`);
      assert.equal(res.valid, true, `Expected type '${type}' to pass`);
      assert.equal(res.errors.length, 0);
    }
  });

  it("rejects unknown types in strict mode and hints built-in presets", () => {
    const res = lintCommit("security: patch session fixation");
    assert.equal(res.valid, false);
    const err = res.errors.find((e) => e.rule === "type-enum");
    assert.ok(err);
    assert.match(err.hint, /type_extensions\.security/);
  });

  it("accepts custom and preset types declared under [type_extensions.*]", () => {
    const cfg = makeConfig(`
      [type_extensions.security]
      description = "Security hardening"
      changelog_section = "Security"
      semver_bump = "patch"

      [type_extensions.content]
      description = "Story text updates"
      changelog_section = "Changed"
      semver_bump = "none"
    `);

    assert.equal(lintCommit("security(auth): rotate signing key", cfg).valid, true);
    assert.equal(lintCommit("content(ch1): revise intro dialog", cfg).valid, true);
  });

  it("downgrades unknown types to warnings when general.relaxed_types = true", () => {
    const cfg = makeConfig(`
      [general]
      relaxed_types = true
    `);

    const res = lintCommit("hotfix: patch billing crash", cfg);
    assert.equal(res.valid, true);
    assert.equal(res.errors.length, 0);
    assert.ok(res.warnings.some((w) => w.rule === "type-enum"));
  });
});

describe("No hardcoded English-only or anti-Co-authored-by restrictions", () => {
  it("allows CJK commit messages and Co-authored-by trailers by default", () => {
    const msg = [
      "feat(认证): 添加 OAuth2 登录流程",
      "",
      "支持 PKCE 校验流程并补充单元测试。",
      "",
      "Co-authored-by: Bob <bob@example.com>",
    ].join("\n");

    const res = lintCommit(msg);
    assert.equal(res.valid, true);
    assert.equal(res.errors.length, 0);
    assert.equal(res.warnings.length, 0);
  });
});

describe("Case configurability (subject-case, scope-case, type-case)", () => {
  it("allows lower-case, sentence-case, and PascalCase subjects by default, warning on UPPER-CASE", () => {
    assert.equal(lintCommit("feat: add user profile").warnings.length, 0);
    assert.equal(lintCommit("feat: Add user profile").warnings.length, 0);
    assert.equal(lintCommit("feat: UserProfile").warnings.length, 0);

    const upper = lintCommit("feat: ADD USER PROFILE");
    assert.equal(upper.valid, true);
    assert.ok(upper.warnings.some((w) => w.rule === "subject-case"));
  });

  it("supports configuring strict lowercase, sentence-case, pascal-case, camel-case, and kebab-case", () => {
    const strictLower = makeConfig(`
      [rules]
      subject_case = [2, "never", ["sentence-case", "start-case", "pascal-case", "upper-case"]]
    `);
    assert.equal(lintCommit("feat: add login", strictLower).valid, true);
    assert.equal(lintCommit("feat: Add login", strictLower).valid, false);
    assert.equal(lintCommit("feat: UserProfile", strictLower).valid, false);

    const sentenceCfg = makeConfig(`
      [rules]
      subject_case = [2, "always", "sentence-case"]
    `);
    assert.equal(lintCommit("feat: Add login", sentenceCfg).valid, true);
    assert.equal(lintCommit("feat: add login", sentenceCfg).valid, false);

    const pascalScope = makeConfig(`
      [rules]
      scope_case = [2, "always", "pascal-case"]
    `);
    assert.equal(lintCommit("feat(UserProfile): add avatar", pascalScope).valid, true);
    assert.equal(lintCommit("feat(user-profile): add avatar", pascalScope).valid, false);

    const camelScope = makeConfig(`
      [rules]
      scope_case = [2, "always", "camel-case"]
    `);
    assert.equal(lintCommit("feat(userProfile): add avatar", camelScope).valid, true);
    assert.equal(lintCommit("feat(UserProfile): add avatar", camelScope).valid, false);

    const kebabScope = makeConfig(`
      [rules]
      scope_case = [2, "always", "kebab-case"]
    `);
    assert.equal(lintCommit("feat(user-profile): add avatar", kebabScope).valid, true);
    assert.equal(lintCommit("feat(userProfile): add avatar", kebabScope).valid, false);
  });

  it("enforces type-case, type-empty, scope-enum, scope-empty, and length rules", () => {
    assert.equal(
      lintCommit("FEAT: uppercase type").errors.some((e) => e.rule === "type-case"),
      true,
    );
    assert.equal(
      lintCommit(": missing type").errors.some((e) => e.rule === "type-empty"),
      true,
    );

    const scopeCfg = makeConfig(`
      [rules]
      scope_empty = [2, "never"]
      scope_enum = [2, "always", ["api", "ui"]]
      scope_min_length = [2, "always", 2]
      scope_max_length = [2, "always", 5]
      type_min_length = [2, "always", 3]
      type_max_length = [2, "always", 8]
      header_min_length = [2, "always", 15]
      subject_min_length = [2, "always", 5]
      subject_max_length = [2, "always", 30]
    `);

    assert.equal(lintCommit("feat(api): add endpoint", scopeCfg).valid, true);
    assert.equal(
      lintCommit("feat: missing scope", scopeCfg).errors.some((e) => e.rule === "scope-empty"),
      true,
    );
    assert.equal(
      lintCommit("feat(cli): wrong scope", scopeCfg).errors.some((e) => e.rule === "scope-enum"),
      true,
    );
    assert.equal(
      lintCommit("ci(api): too short type", scopeCfg).errors.some((e) => e.rule === "type-min-length"),
      true,
    );
    assert.equal(
      lintCommit("feat(api): hi", scopeCfg).errors.some((e) => e.rule === "subject-min-length"),
      true,
    );
  });
});

describe("gitlint-style typography and body rules", () => {
  it("flags header-trim, header-max-length, subject-full-stop, and subject-trailing-punctuation", () => {
    assert.equal(
      lintCommit("feat: trailing space ").errors.some((e) => e.rule === "header-trim"),
      true,
    );
    assert.equal(
      lintCommit("feat: trailing period.").errors.some((e) => e.rule === "subject-full-stop"),
      true,
    );
    assert.equal(
      lintCommit("feat: why not?").warnings.some((w) => w.rule === "subject-trailing-punctuation"),
      true,
    );

    const len72 = makeConfig(`
      [rules]
      header_max_length = [2, "always", 72]
    `);
    const longHeader = `feat(core): ${"a".repeat(70)}`;
    assert.equal(
      lintCommit(longHeader, len72).errors.some((e) => e.rule === "header-max-length"),
      true,
    );
  });

  it("checks body-leading-blank, body-trailing-whitespace, body-hard-tab, body-max-line-length, body-min-length, body-empty, and body-case", () => {
    assert.equal(
      lintCommit("feat: add feature\nBody without blank line").errors.some(
        (e) => e.rule === "body-leading-blank",
      ),
      true,
    );

    assert.equal(
      lintCommit("feat: add feature\n\nBody with trailing spaces   ").errors.some(
        (e) => e.rule === "body-trailing-whitespace",
      ),
      true,
    );

    assert.equal(
      lintCommit("feat: add feature\n\n\tIndented with hard tab").errors.some(
        (e) => e.rule === "body-hard-tab",
      ),
      true,
    );

    // URL line in body is exempt from body-max-line-length
    const urlBody = `feat: add docs\n\nSee https://example.com/${"x".repeat(120)}`;
    assert.equal(lintCommit(urlBody).valid, true);

    const longBody = `feat: add docs\n\n${"word ".repeat(30).trim()}`;
    assert.equal(
      lintCommit(longBody).errors.some((e) => e.rule === "body-max-line-length"),
      true,
    );

    const strictBodyCfg = makeConfig(`
      [rules]
      body_empty = [2, "never"]
      body_min_length = [2, "always", 20]
      body_case = [2, "always", "sentence-case"]
    `);
    assert.equal(
      lintCommit("feat: header only", strictBodyCfg).errors.some((e) => e.rule === "body-empty"),
      true,
    );
    assert.equal(
      lintCommit("feat: short body\n\nToo short", strictBodyCfg).errors.some(
        (e) => e.rule === "body-min-length",
      ),
      true,
    );
    assert.equal(
      lintCommit("feat: lower body\n\nthis starts with lowercase letters here.", strictBodyCfg).errors.some(
        (e) => e.rule === "body-case",
      ),
      true,
    );
    assert.equal(
      lintCommit("feat: good body\n\nThis body starts in sentence case and has enough detail.", strictBodyCfg)
        .valid,
      true,
    );
  });
});

describe("Footer and breaking change rules", () => {
  it("warns on missing blank line before footer and checks footer-max-line-length", () => {
    const missingBlank = "feat: add cache\n\nExplain caching.\nRefs: #123";
    assert.equal(
      lintCommit(missingBlank).warnings.some((w) => w.rule === "footer-leading-blank"),
      true,
    );

    const longFooter = `feat: add cache\n\nRefs: ${"a".repeat(110)}`;
    assert.equal(
      lintCommit(longFooter).errors.some((e) => e.rule === "footer-max-line-length"),
      true,
    );

    const urlFooter = `feat: add cache\n\nSee: https://example.com/${"a".repeat(110)}`;
    assert.equal(lintCommit(urlFooter).valid, true);
  });

  it("validates breaking change syntax and catches near-miss typos", () => {
    assert.equal(lintCommit("feat!: drop v1").valid, true);
    assert.equal(lintCommit("fix(api)!: change status code").valid, true);
    assert.equal(lintCommit("feat: drop v1\n\nBREAKING CHANGE: v1 removed").valid, true);
    assert.equal(lintCommit("feat: drop v1\n\nBREAKING-CHANGE: v1 removed").valid, true);

    // Space before '!'
    assert.equal(
      lintCommit("feat !: drop v1").errors.some((e) => e.rule === "breaking-change-valid-syntax"),
      true,
    );
    // '!' before scope
    assert.equal(
      lintCommit("feat!(api): drop v1").errors.some((e) => e.rule === "breaking-change-valid-syntax"),
      true,
    );
    // Empty breaking change description
    assert.equal(
      lintCommit("feat: drop v1\n\nBREAKING CHANGE:").errors.some(
        (e) => e.rule === "breaking-change-valid-syntax",
      ),
      true,
    );
    // Plural typo
    assert.equal(
      lintCommit("feat: drop v1\n\nBREAKING CHANGES: v1 removed").errors.some(
        (e) => e.rule === "breaking-change-valid-syntax",
      ),
      true,
    );
    // Lowercase typo
    assert.equal(
      lintCommit("feat: drop v1\n\nbreaking change: v1 removed").errors.some(
        (e) => e.rule === "breaking-change-valid-syntax",
      ),
      true,
    );
  });

  it("enforces breaking-change-require-footer when enabled", () => {
    const cfg = makeConfig(`
      [rules]
      breaking_change_require_footer = [2, "always"]
    `);

    assert.equal(
      lintCommit("feat!: drop v1", cfg).errors.some((e) => e.rule === "breaking-change-require-footer"),
      true,
    );
    assert.equal(
      lintCommit("feat!: drop v1\n\nBREAKING CHANGE: Removed v1 endpoints.", cfg).valid,
      true,
    );
  });
});

describe("Custom regex and ignore rules", () => {
  it("enforces header-match-pattern and body-match-pattern", () => {
    const cfg = makeConfig(`
      [rules]
      header_match_pattern = [2, "always", "\\\\[JIRA-[0-9]+\\\\]"]
      body_match_pattern = [2, "never", "TODO"]
    `);

    assert.equal(lintCommit("feat: add auth [JIRA-42]\n\nAll done.", cfg).valid, true);
    assert.equal(
      lintCommit("feat: add auth", cfg).errors.some((e) => e.rule === "header-match-pattern"),
      true,
    );
    assert.equal(
      lintCommit("feat: add auth [JIRA-42]\n\nTODO finish later", cfg).errors.some(
        (e) => e.rule === "body-match-pattern",
      ),
      true,
    );
  });

  it("bypasses linting for Merge/Revert/fixup!/squash! commits", () => {
    const res = lintCommit("Merge pull request #99 from org/feature");
    assert.equal(res.valid, true);
    assert.equal(res.ignored, true);
  });
});
