# Commit Tooling Comparison

`ccc-commit` combines architectural patterns from three established commit tools while avoiding external package-manager installs inside end-user repositories.

## Side-by-Side Comparison

| Tool | Runtime | Config Format | Strengths | Trade-offs |
| --- | --- | --- | --- | --- |
| **[commitlint](https://github.com/conventional-changelog/commitlint)** | Node.js + `node_modules` | JS/TS/JSON config | Decoupled `parse -> lint` pipeline; `[level, applicable, value]` rule tuples; broad rule coverage across header, type, scope, subject, body, and footer | Adds `node_modules` packages (typically paired with Husky or Lefthook) to every consumer repo |
| **[gitlint](https://github.com/jorisroovers/gitlint)** | Python | `.gitlint` (INI) | Strong typography and hygiene checks (`T1-T3`, `B1-B6`: trailing whitespace, hard tabs, trailing punctuation, body leading blank, body min length); integrates cleanly with `pre-commit` | Requires Python / `pipx` / `pre-commit` on contributor machines; Conventional Commits needs contrib rules enabled |
| **[cocogitto](https://github.com/oknozor/cocogitto)** (`cog`) | Rust binary | `cog.toml` (TOML) | Single static binary; clean TOML configuration; extensible commit-type table mapping custom types to changelog sections and SemVer bumps | Contributors and CI runners must install the `cog` binary separately |
| **`ccc-commit`** (this skill) | Node.js (>= 18), zero npm deps | `ccc.toml` (TOML) | Zero-install execution inside Agent Skills environments; combines `commitlint` rule tuples, `gitlint` typography checks, `cocogitto`-style TOML type extensions, and an AI-safe CLI boundary | Targets commit authoring, parsing, and linting (release tagging and changelog generation live in separate `ccc` sub-skills) |

## What `ccc-commit` Adopts from Each Tool

- **From `commitlint`:** Separated `preprocess -> ignore -> parse -> evaluate -> report` pipeline and the `[level, applicable, value]` tuple model across all header, type, scope, subject, body, and footer rules.
- **From `gitlint`:** Strict typography checks (`header-trim`, `subject-trailing-punctuation`, `body-leading-blank`, `body-min-length`, `body-empty`, `body-trailing-whitespace`, `body-hard-tab`) and custom regex matchers.
- **From `cocogitto`:** Single-file TOML configuration (`ccc.toml`), extensible `[type_extensions.<name>]` definitions linking commit types to changelog sections and SemVer bumps, and structured breaking-change extraction.

## Why `commitizen` Is Excluded

`commitizen` (`cz-cli` and `commitizen-tools/commitizen`) is intentionally excluded from `ccc`:

- Its core role is an interactive step-by-step commit prompt for human authors rather than a standalone parser/linter.
- Coding agents draft commit messages programmatically from staged diffs and verify them via non-interactive `lint` calls; interactive commit wizards do not fit that loop.
- Human users who want guided setup in `ccc-commit` configure rules once via `cli.mjs configure` and rely on `commit.template` plus the `commit-msg` hook for day-to-day commits.
