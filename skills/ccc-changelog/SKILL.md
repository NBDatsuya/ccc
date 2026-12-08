---
name: ccc-changelog
description: Draft, lint, and verify Keep a Changelog 1.1.0 entries from net diffs using changelog-principle rules, breaking-change coverage checks, and a context-free independent review. Use when updating CHANGELOG, checking changelog quality, or preparing release notes.
---

# CCC Changelog (Keep a Changelog + `changelog-principle` Linter & Context-Free Review)

Write reader-facing [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) entries from the **net diff against the last release**, run deterministic format checks (`scripts/cli.mjs lint`), and have a **context-free reviewer** verify semantic accuracy against the raw diff.

## Core Rules (`changelog-principle`)

1. **User/caller viewpoint only:** Every entry answers *"what will a user or API caller notice that differs from the last release?"* If the answer is nothing (refactors, helper extraction, lint/type fixes, formatting, docs/decision logs, file moves, test-only edits), write no entry.
2. **Collapse intermediate states:** If something went A -> B -> C before release, write only the final result C. If a later edit reworks an existing `Unreleased` entry, edit that entry in place instead of appending a second line.
3. **Never mechanically map `fix:` commits to `Fixed`:** A bug introduced and fixed inside the same unreleased window never shipped to users. Fold it into the feature's `Added` entry (or drop it). `### Fixed` is strictly for bugs that existed in previously delivered behavior (either a prior tag, or earlier delivered commits in a tagless repo).
4. **Strict 6 Keep a Changelog categories:** Use only `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, and `Security`. Omit empty headings. Document breaking changes in plain prose under `### Changed` or `### Removed`, stating the observable impact and migration requirement clearly.
5. **Default entry format & concrete prose:** Use `- YYYY-MM-DD HH:MM — <content>` (or `- YYYY-MM-DD HH:MM <content>`), newest first within each category. Lead with the observable effect in one or two direct sentences. Keep concrete user-runnable commands, flags, and executable script names in backticks (for example `` `install-hooks.sh` ``); do not strip them into vague wording just to dodge a linter check. Omit `type(scope):` prefixes, non-breaking bold label leads (`**Breaking:**` / `**Breaking change:**` are permitted per Keep a Changelog), internal source file lists, internal function names, and empty praise ("improved UX", "various improvements").

See [references/changelog-principle.md](./references/changelog-principle.md) for the full keep/drop table and examples.

## Mandatory Workflow

### 1. Gather Net-Diff Context (do not draft from `git log` subjects)

```sh
node <skill-dir>/scripts/cli.mjs context --format text
```

Inspect the actual net diff (`git diff <baseRef>` or recent commits if the repo has no tags), newly added vs modified files, and any breaking changes flagged by `context`. Never paraphrase commit subjects line by line.

### 2. Draft or Edit `CHANGELOG` Under `## [Unreleased]`

- Place each net-new observable change under the exact matching Keep a Changelog category (`Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security`), newest first.
- Fold polish and bug fixes on unreleased features into their `Added` entry.
- Place breaking changes under `Changed` or `Removed` in plain sentences.
- Avoid mass-rewriting unrelated pre-existing history. Minor edits to legacy TODO items are fine to surface to the user; if pre-existing lines trigger lint errors, flag them instead of silently rewriting history outside your session scope.

### 3. Run Static Lint Checks

```sh
node <skill-dir>/scripts/cli.mjs lint CHANGELOG
```

Fix every genuine `FAIL` diagnostic (invalid section heading, commit prefix, bold lead, leaked internal source paths, `Fixed` in a repo with zero Git history, undocumented breaking change) and inspect `WARN` diagnostics (pseudo-`Fixed`, duplicate topic, internal jargon, vague praise). Never water down a concrete entry into vague phrasing just to silence a check.

### 4. Context-Free Independent Review (replaces self-attestation)

**Do NOT use `cli.mjs audit --attest` to self-approve your own draft.** The author session has an incentive to rationalize its own wording to get exit `0`.

Instead, spawn a fresh, read-only reviewer subagent with **zero conversation history** from the author session and **zero author explanations or rationalizations**. Pass only objective artifacts:

1. Raw Git state and diff: output of `cli.mjs context --format text`, `git diff` (against `<baseRef>` or recent commits), and whether the repo has Git tags or prior commit history.
2. The drafted `CHANGELOG` (and `git diff CHANGELOG`).
3. Review criteria: [references/changelog-principle.md](./references/changelog-principle.md) and optionally `node <skill-dir>/scripts/cli.mjs audit --questions-only CHANGELOG`.
4. Any explicit user-stated constraints from this turn as bare facts (for example *"this repo ships directly from `main` without tags"*), with no author commentary.

Require the reviewer to return `PASS` or `REJECT` with exact offending lines and concrete fixes after checking:

- **Release baseline:** No `Fixed` in a repo with no prior history. In repos with prior commits (with or without tags), verify from the diff and history that every `Fixed`, `Changed`, or `Removed` entry targets previously delivered behavior rather than an unreleased addition.
- **Drop list:** No doc reorganizations, file moves, internal refactors, or decision logs leaked into entries.
- **Net result:** No intermediate A -> B -> C states or duplicate lines.
- **Reader usefulness:** Concrete commands, flags, and effects are intact (not stripped into vague prose to pass lint).
- **History scope:** No unauthorized large-scale rewrites of unrelated pre-existing entries.

If the reviewer returns `REJECT`, fix `CHANGELOG` and spawn a **new** context-free reviewer (do not argue with or resume the rejected reviewer) until it returns `PASS`. Only escalate to the user with a concise 1–2 sentence question when a genuine ambiguity cannot be resolved from Git history alone.

For humans reviewing directly in a terminal, `node <skill-dir>/scripts/cli.mjs audit --interactive CHANGELOG` remains available for interactive `y/n` prompts.

## AI-Safe Configuration Rules

- **Do NOT read or edit `ccc.toml` directly.**
- Let `scripts/cli.mjs` read `[changelog]` settings from `ccc.toml` internally and rely on its diagnostics.
- If the repository needs to adjust changelog rules (for example setting `require_timestamps = false`, adding `allowed_terms`, or enabling `strict_conventional_commits = true`), provide the `[changelog]` snippet for the user to apply themselves.
