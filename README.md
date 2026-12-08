# ccc

**English** | [简体中文](./docs/readme/zh-CN.md)

Agent Skills and zero-dependency Git tooling for the **CCC** workflow: **Changelog**, **Codebase**, and **Commit**.

`ccc` runs on Node.js (>= 18) using built-in standard modules only. Repositories do not need `node_modules`, Python, or a separate Rust binary to lint commit messages, verify Keep a Changelog entries against net diffs, or enforce breaking-change coverage.

## Why ccc

AI coding agents finish a task and then tend to skip the wrap-up: the changelog goes stale, the project map stops matching the code, and the commit message is a vague one-liner. Each gap is small, but they add up and make the history hard to trust.

`ccc` turns the wrap-up into a fixed three-step routine that an agent can follow and a script can check:

1. **Changelog:** write entries from the net diff, not from commit subjects, and lint them against Keep a Changelog 1.1.0.
2. **Codebase:** update the directory map, registries, and decision log, but only when structure or public interfaces actually changed.
3. **Commit:** split the work into atomic commits and check each message against Conventional Commits 1.0.0 before it is created.

Every check is a CLI command, so a result does not depend on how carefully the agent read a prompt. A reviewer that has no knowledge of the session can also be given a checklist (`--questions-only`) and the raw diff, which avoids the author grading its own work.

### Why a commit convention matters

A commit message is read far more often than it is written: during review, when tracing a regression, and when preparing a release. A fixed format makes those tasks cheaper.

- **Readable history:** a `type(scope): description` subject shows what kind of change it is and where it landed, without opening the diff.
- **Machine-readable:** tools can parse the type, scope, `!` marker, and `BREAKING CHANGE:` footer, so release notes and version bumps (`fix` -> patch, `feat` -> minor, breaking -> major) follow from the history.
- **Safer breaking changes:** a breaking change must be marked in the message, and `ccc-changelog` checks that the changelog mentions it.
- **Easier review and rollback:** one intent per commit lets a reviewer judge a change on its own, and lets you revert or bisect a single change without touching the rest.
- **Code and docs stay apart:** code commits and documentation syncs land separately, so a revert of code does not drag documentation along.
- **Consistent across people and agents:** the same rules apply to every contributor. They are configurable in `ccc.toml`, with no English-only restriction by default.

## Skills Included

Each folder under `skills/` is self-contained and can be installed independently or together:

| Skill | Status | Purpose |
| --- | --- | --- |
| [`ccc`](./skills/ccc/SKILL.md) | Ready (Orchestrator) | Coordinates the end-to-end Changelog -> Codebase -> Commit wrap-up workflow |
| [`ccc-changelog`](./skills/ccc-changelog/SKILL.md) | Ready | Keep a Changelog 1.1.0 + `changelog-principle` linter, net-diff & breaking-change checker, and context-free review checklist (`--questions-only`) & human interactive audit |
| [`ccc-codebase`](./skills/ccc-codebase/SKILL.md) | Ready (Lightweight) | Stack-agnostic checklist for syncing architecture maps, registries, and decision logs |
| [`ccc-commit`](./skills/ccc-commit/SKILL.md) | Ready | Conventional Commits 1.0.0 parser, configurable rule engine, typography & staged-diff linter, context-free review checklist (`--questions-only`) & human interactive audit, `ccc.toml` configurator, `commit.template`, and `commit-msg` hook |

### Shared Core Packaging (`shared/` + `sync-shared.mjs`)

Shared modules (`parser.mjs`, `config.mjs`) live in [`shared/`](./shared/) as the single editable source of truth. Because standalone `npx skills add <owner>/ccc --skill <name>` installs copy only `skills/<name>/`, run `node scripts/sync-shared.mjs` after editing `shared/` to copy updates into each consuming skill's `scripts/shared/` folder (`node scripts/sync-shared.mjs --check` verifies all copies match in CI).

## Installation

### Via Skills CLI

```bash
# Install all skills in the suite
npx skills add <owner>/ccc

# Install an individual skill
npx skills add <owner>/ccc --skill ccc-changelog
npx skills add <owner>/ccc --skill ccc-codebase
npx skills add <owner>/ccc --skill ccc-commit
```

### Manual Installation

Copy any directory from `skills/` into your agent's skill directory (for example `.agents/skills/`, `.claude/skills/`, or `.kilo/skills/`).

## CLI Usage

All commands run directly with Node.js >= 18 and zero `npm install`. `ccc-codebase` is a checklist-only skill and has no CLI.

### `ccc-changelog`

```bash
# Gather net-diff context (<last-tag>..working-tree) + breaking changes before drafting
node skills/ccc-changelog/scripts/cli.mjs context --format text

# Run static Keep a Changelog + net-diff lint rules
node skills/ccc-changelog/scripts/cli.mjs lint CHANGELOG

# Generate review checklist for a context-free reviewer (AI agents) or run interactive y/n prompts (humans)
node skills/ccc-changelog/scripts/cli.mjs audit --questions-only CHANGELOG
node skills/ccc-changelog/scripts/cli.mjs audit --interactive CHANGELOG
```

### `ccc-commit`

```bash
# Inspect staged files, reference clusters, visual/CSS signals, and working-tree scope
node skills/ccc-commit/scripts/cli.mjs context --format text

# Lint a commit message from stdin or inline (add --staged to include staged-diff rules)
printf '%s\n' "feat(auth): add PKCE token verification" | node skills/ccc-commit/scripts/cli.mjs lint -
node skills/ccc-commit/scripts/cli.mjs lint --staged --format json -m "fix(parser): handle empty scope"

# Generate review checklist for a context-free reviewer (AI agents) or run interactive y/n prompts (humans)
node skills/ccc-commit/scripts/cli.mjs audit --questions-only -m "feat(auth): add PKCE token verification"
node skills/ccc-commit/scripts/cli.mjs audit --interactive -m "feat(auth): add PKCE token verification"

# Parse a commit into a structured AST (breaking changes, footers, changelog mapping)
node skills/ccc-commit/scripts/cli.mjs parse --format json -m "feat(api)!: drop v1 endpoints"

# Interactive configurator for humans (generates ccc.toml)
node skills/ccc-commit/scripts/cli.mjs configure

# Install commit.template and commit-msg Git hook
node skills/ccc-commit/scripts/cli.mjs install --with-hook
```

Shell installers are also included for POSIX and Windows PowerShell:

```bash
# POSIX (macOS / Linux / Git Bash)
sh skills/ccc-commit/scripts/setup.sh --with-hook
```

```powershell
# Windows PowerShell
./skills/ccc-commit/scripts/setup.ps1 -WithHook
```

## Configuration (`ccc.toml`)

Place `ccc.toml` (or `.ccc.toml`) at your repository root to override commit or changelog rule severities, line lengths, casing rules, or custom types. See [`skills/ccc-commit/assets/ccc.example.toml`](./skills/ccc-commit/assets/ccc.example.toml) for a commented template.

Key defaults:

- **Priority 11 types** (`feat`, `fix`, `refactor`, `style`, `docs`, `chore`, `perf`, `test`, `build`, `ci`, `revert`) plus `[type_extensions.<name>]` for custom types.
- **Language-neutral & trailer-friendly:** No English-only restriction and no `Co-authored-by:` ban by default.
- **Keep a Changelog 1.1.0 strict 6 categories:** `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security`, with timestamped entries (`- YYYY-MM-DD HH:MM — <content>` or `- YYYY-MM-DD HH:MM <content>`) enabled by default and breaking changes placed under `Changed` or `Removed`.
- **AI-safe boundary:** AI agents interact only through CLI diagnostics (`cli.mjs lint` / `cli.mjs audit`) and never read or overwrite `ccc.toml` directly.

## Tests & Verification

```bash
# Verify shared/ is in sync across skills
node scripts/sync-shared.mjs --check

# Run ccc-changelog and ccc-commit test suites
node --test skills/ccc-changelog/tests/*.test.mjs
node --test skills/ccc-commit/tests/*.test.mjs
```

## Credits & References

`ccc` draws its specification, rule design, and skill layout from these open-source projects:

- **[Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/)** — Commit message grammar, `!` and `BREAKING CHANGE:` / `BREAKING-CHANGE:` semantics, and SemVer mapping.
- **[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/)** — Changelog structure and the 6 standard change categories.
- **[NBDatsuya/changelog-principle](https://github.com/NBDatsuya/changelog-principle)** — Net-diff changelog writing principles that `ccc-changelog` builds on.
- **[github/awesome-copilot (`conventional-commit`)](https://github.com/github/awesome-copilot)** — Reference workflow structure for a `SKILL.md`-driven Conventional Commits agent skill.
- **[conventional-changelog/commitlint](https://github.com/conventional-changelog/commitlint)** — Decoupled `parse -> lint` architecture and `[level, applicable, value]` rule tuple model.
- **[jorisroovers/gitlint](https://github.com/jorisroovers/gitlint)** — Commit message typography and hygiene checks (`T1-T3`, `B1-B6`).
- **[oknozor/cocogitto](https://github.com/oknozor/cocogitto)** — Single-file TOML configuration (`cog.toml` -> `ccc.toml`), extensible commit-type tables, and breaking-change extraction.

## License

MIT. See [LICENSE](./LICENSE).
