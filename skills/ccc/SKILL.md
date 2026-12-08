---
name: ccc
description: Run the end-to-end CCC pre-commit workflow (Changelog -> Codebase -> Commit) by coordinating ccc-changelog, ccc-codebase, and ccc-commit in order. Use when the user asks to run CCC, 3C, or prepare a full pre-commit sync and commit.
---

# CCC Workflow (Changelog -> Codebase -> Commit)

Coordinate the three-stage pre-commit workflow by invoking the matching sub-skills in sequence. Each stage manages its own rules and scripts; this skill defines execution order and stage boundaries only.

## Current Stage Availability

| Step | Sub-Skill | Status | Scope |
| --- | --- | --- | --- |
| 1 | `ccc-changelog` | Ready | Update `CHANGELOG` from net diff, run static lint, and pass context-free independent review |
| 2 | `ccc-codebase` | Lightweight (checklist) | Sync folder-level architecture maps, registries, and decision log when needed |
| 3 | `ccc-commit` | Ready | Inspect staged context & reference clusters, separate code and doc commits, run staged lint + context-free independent review, and commit |

## Execution Order & Stage Boundaries

1. **Changelog (`ccc-changelog`)**
   - Load `ccc-changelog` and run its workflow:
     - Inspect net diff via `cli.mjs context` rather than copying `git log` subjects.
     - Update `CHANGELOG` under `## [Unreleased]` using strictly the 6 Keep a Changelog categories (placing breaking changes under `Changed` or `Removed`, never putting unreleased-feature bug fixes under `Fixed`).
     - Run `cli.mjs lint CHANGELOG` and have a context-free read-only reviewer subagent verify the draft against the raw diff (do not self-attest via `--attest`).

2. **Codebase State (`ccc-codebase`)**
   - Load `ccc-codebase` and follow its lightweight checklist.
   - Sync folder-level directory maps, registries, decision log entries, and WIP rows only when structure, dependencies, or public interfaces changed; skip on formatting, tiny local refactors, or doc-only turns.

3. **Commit (`ccc-commit`)**
   - Load `ccc-commit` and follow its full workflow:
     - Inspect `cli.mjs context` and `git status` to keep only mutually referenced, current-session changes in each atomic commit and separate code commits from documentation syncs (`CHANGELOG`, `CODEBASE_STATE.md`, `docs/*`). Code commits land first; doc sync commits land as a separate `docs:` commit.
     - Draft Conventional Commits 1.0.0 messages (never classifying UI layout/color/CSS changes as `style`), run `cli.mjs lint --staged`, and pass a context-free read-only reviewer check (do not self-attest via `--attest`) before running `git commit`.
     - Confirm commit messages with the user when project rules require confirmation.

## Scope Constraints

- Operate on files touched in the current session unless the user explicitly asks to include all working-tree changes.
- Do not duplicate sub-skill internals here; delegate details to `ccc-changelog`, `ccc-codebase`, and `ccc-commit`.
- Never read or overwrite `ccc.toml` directly during agent runs; let `ccc-commit` and `ccc-changelog` CLIs read configuration internally.
