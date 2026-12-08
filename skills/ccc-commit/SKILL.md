---
name: ccc-commit
description: Draft, parse, lint, and review Conventional Commits 1.0.0 messages using a zero-dependency Node.js rule engine, staged-diff & reference-cohesion checker, context-free independent review, commit.template, and commit-msg Git hook. Use when preparing a git commit, validating commit messages, verifying commit type and atomicity, extracting breaking changes, or installing commit templates and hooks.
---

# CCC Commit (Conventional Commits Linter & Context-Free Review)

Draft atomic [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/) messages, verify them against the rule engine and staged-diff checks (`scripts/cli.mjs lint --staged`), and pass a **context-free independent review** before committing.

## Core Rules

1. **Conventional Commits 1.0.0 compliance:** Use `<type>[optional (<scope>)][optional !]: <description>`, accurate scope, concrete single-intent description, clean typography, and proper exclamation-mark / `BREAKING CHANGE:` markers when external behavior breaks.
2. **Accurate `<type>` classification (especially `style`):**
   - `style` is **strictly code formatting** (whitespace, indentation, semicolons, quotes, auto-formatter runs) with zero visual, layout, color, or logic change.
   - **Never label UI layout, color palette, theme, CSS visual styling, or default-value changes as `style`.** Use `feat` (new visual/theme design), `fix` (broken layout, contrast, or wrong default), or `refactor` (pure CSS restructuring with identical rendered pixels).
   - `docs` covers documentation or comment-only diffs; `test` covers tests only; `chore` covers tooling, config, maintenance, or dependencies (not runtime app logic or dead-code cleanup, which is `refactor`).
3. **Strict atomicity (reference cohesion + same session):**
   - Keep only changes from the **current session** that share a real **code, import, call, or test reference relationship** in the same commit.
   - Split unrelated features, unreferenced files, and independent fixes into separate commits.
   - Keep code commits separate from doc sync commits (`CHANGELOG`, `CODEBASE_STATE.md`, `docs/*`) — land code first, then the `docs:` commit.
4. **Hygiene & breaking-change safety:** Do not stage secrets (`.env`, private keys, hardcoded tokens) or temporary debug residue (`debugger`, `TODO: remove`). Mark removed exports or breaking behavior changes with an exclamation mark after the type/scope and/or a `BREAKING CHANGE:` footer.

## Mandatory Workflow

### 1. Inspect Staged Context & Reference Clusters

Stage only the files belonging to one cohesive unit, then inspect the staged context:

```sh
node <skill-dir>/scripts/cli.mjs context --format text
```

Review the staged file breakdown, reference clusters, visual/CSS change signals, breaking-change hints, and any unrelated unstaged/untracked files. If unrelated or unreferenced clusters are staged together, unstage them (`git reset HEAD <file>` or `git add -p`) before drafting.

### 2. Classify `<type>` & Draft the Message

Match the primary intent against the Priority 11 standard types (see [references/conventional-commits.md](./references/conventional-commits.md) for decision rules, breaking changes, and custom type extensions):

| Type | Primary Intent |
| --- | --- |
| `feat` | New user-facing feature or capability (including new UI/layout/theme design) |
| `fix` | Bug fix (broken -> working, including broken layout/contrast or wrong defaults) |
| `refactor` | Restructuring with no external behavior change (including dead-code cleanup) |
| `style` | Code formatting only (whitespace, indentation, semicolons, quotes — never UI layout or colors) |
| `docs` | Documentation or code comments only |
| `chore` | Tooling, maintenance, dependencies, or config (not runtime app code) |
| `perf` | Performance improvement without behavior change |
| `test` | Adding or updating tests only |
| `build` | Build system or external dependency changes |
| `ci` | CI/CD pipeline configuration |
| `revert` | Revert a previous commit |

- Repositories may also enable built-in extension presets (`security`, `hotfix`, `deps`, `wip`, `dx`, `release`) or custom types in `ccc.toml`.
- Header: `<type>[optional (<scope>)][optional !]: <description>` without a trailing period.
- Non-trivial changes: leave one blank line after the header, then explain mechanisms, constraints, and trade-offs (avoid repeating a raw file list).
- Language and trailers: any natural language is permitted by default, and trailers such as `Co-authored-by:` or `Refs:` are allowed unless `ccc.toml` restricts them.
- Reference template: [assets/gitmessage.txt](./assets/gitmessage.txt).

### 3. Run Static Lint & Staged-Diff Checks

Run the linter against your drafted commit message and current staged diff:

```sh
node <skill-dir>/scripts/cli.mjs lint --staged -m "<commit-message>"
```

Fix every `FAIL` diagnostic (Conventional Commits syntax, `style` used on UI layout/color/CSS/logic, `docs`/`test` touching production code, staged secrets) and inspect `WARN` diagnostics (disconnected file clusters, mixed code + doc syncs, multi-intent `"and"` subject, vague description, debug residue, unmarked breaking-change removals).

### 4. Context-Free Independent Review (replaces self-attestation)

**Do NOT use `cli.mjs audit --attest` to self-approve your own commit.** The author session tends to justify its own grouping and type choice to get exit `0`.

Instead, spawn a fresh, read-only reviewer subagent with **zero conversation history** from the author session and **zero author explanations**. Pass only objective artifacts:

1. Output of `node <skill-dir>/scripts/cli.mjs context --format text` and `git diff --cached`.
2. The drafted commit message.
3. Review criteria: [references/conventional-commits.md](./references/conventional-commits.md) and optionally `node <skill-dir>/scripts/cli.mjs audit --questions-only -m "<commit-message>"`.
4. Any explicit user-stated constraints from this turn as bare facts, without author rationalizations.

Require the reviewer to return `PASS` or `REJECT` with exact fixes across:

- **Format & subject:** Valid Conventional Commits 1.0.0 header, matching scope, concrete single-intent description.
- **`<type>` accuracy:** Matches the actual staged diff (in particular, never `style` for UI layout, colors, themes, CSS visual changes, or default-value edits).
- **Atomicity & separation:** Only mutually referenced changes from the current task are staged together; code commits stay separate from doc syncs (`CHANGELOG`, `CODEBASE_STATE.md`, `docs/*`).
- **Breaking changes & hygiene:** No secrets or debug residue; removed exports or breaking behavior changes carry an exclamation mark after the type/scope and/or `BREAKING CHANGE:`.

If the reviewer returns `REJECT`, revise the commit message or split the staged files and spawn a **new** context-free reviewer until it returns `PASS` before running `git commit`.

### 5. Confirm, Commit & Report

After the reviewer returns `PASS`, confirm with the user before running `git commit`, unless the user explicitly expressed certainty (e.g., `"just commit it"`) or only a few files changed.

Ask through the built-in question tool. When several commits are proposed, batch them as separate questions in one call. Use this format for each question:

```text
Approve this commit?
{{commit message including body}}

Description: {{short description of the change}}
```

Options (exact order): `1. Approve`, `2. Reject and hold the commit`. Never commit without `Approve` when confirmation is required.

Stage by explicit path (never `git add .` or `git add -A`) and cover only this session's files. After committing, report one of:

- Clean: "All files touched in this session have been committed, with no conflicts."
- Conflicts: "All files touched in this session have been committed, but conflicts currently exist.", followed by only the conflicting paths touched in this session.

**Language:** The English text above defines the structure and meaning, not the wording shown to the user. Write the question prompt, the description line, the option labels, and the status report in the language of the user's latest messages, keeping the option order and meaning. The commit message itself follows the repository's language rule, independent of the user's language.

### Other Review and Check Modes

For humans reviewing directly in a terminal, `node <skill-dir>/scripts/cli.mjs audit --interactive -m "<commit-message>"` remains available for interactive `y/n` prompts.

For quick checks in scripts or Git hooks:

```sh
printf '%s\n' "<commit-message>" | node <skill-dir>/scripts/cli.mjs lint -
printf '%s\n' "<commit-message>" | node <skill-dir>/scripts/cli.mjs lint --staged -
printf '%s\n' "<commit-message>" | node <skill-dir>/scripts/cli.mjs parse --format json -
```

## AI-Safe Configuration Rules

Many agent environments restrict AI tools from directly reading or editing config files. Follow these boundaries:

- **Do NOT read or edit `ccc.toml` (or `.ccc.toml`) directly.**
- Let `scripts/cli.mjs lint` / `audit` read the repository's `ccc.toml` internally and rely solely on its diagnostics to revise the commit message or staging set.
- When a rule needs adjustment (for example allowing `PascalCase` scopes, switching `subject-case`, setting a 72-character limit, or tightening `atomic-no-mixed-docs-code` to level `2`), do **not** edit `ccc.toml` silently. Instead:
  1. Tell the human user to run the interactive configurator in their terminal:

     ```sh
     node <skill-dir>/scripts/cli.mjs configure
     ```

  2. Or provide the exact `ccc.toml` snippet for the user to apply manually (reference: [assets/ccc.example.toml](./assets/ccc.example.toml)).

## Repository Setup (Template & Git Hook)

Install `commit.template` and the `commit-msg` Git hook in any Git repository:

- **Cross-platform (Node.js):** `node <skill-dir>/scripts/cli.mjs install --with-hook`
- **POSIX / Git Bash:** `sh <skill-dir>/scripts/setup.sh --with-hook`
- **Windows PowerShell:** `<skill-dir>/scripts/setup.ps1 -WithHook`

## References

- [references/conventional-commits.md](./references/conventional-commits.md) — Grammar, type decision guide, extension table, atomic grouping rules, and breaking-change semantics.
- [references/rules-reference.md](./references/rules-reference.md) — Complete rule reference (`[level, applicable, value]` tuples, casing classifiers, typography checks, and staged-diff semantic rules).
- [references/tools-comparison.md](./references/tools-comparison.md) — Comparison of `commitlint`, `gitlint`, `cocogitto`, and `ccc-commit`.
