# Changelog Principle & Keep a Changelog 1.1.0 Reference

Based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/) and `changelog-principle`.

## The One Rule

Every changelog entry answers: **what will a user or caller notice that differs from the last release?**
If the answer is "nothing", write no entry.

## Keep a Changelog 1.1.0 Categories (Strictly 6)

| Category | Use When |
| --- | --- |
| `Added` | Net-new user-facing feature, command, flag, API, or capability |
| `Changed` | Modification to behavior that **already existed in the previous release** (including breaking behavior changes) |
| `Deprecated` | Existing capability marked for future removal |
| `Removed` | Previously released capability removed (including breaking removals) |
| `Fixed` | Bug fix for a defect that **existed in the previous release** |
| `Security` | Vulnerability fix or security hardening |

### Default Entry Format

```markdown
- 2026-12-08 05:43 — Add `--format json` output for automated CI checks.
- 2026-12-08 05:43 Add `--format json` output for automated CI checks.
```

Both `- YYYY-MM-DD HH:MM — <content>` and `- YYYY-MM-DD HH:MM <content>` are accepted; keep newest entries first within each category.

### Breaking Changes in Keep a Changelog

- Put breaking behavior changes under `### Changed` (or `### Added` for initial pre-release restructures), and removed capabilities under `### Removed`.
- A `**Breaking:**` / `**Breaking change:**` bold prefix is permitted per Keep a Changelog; state the observable impact and migration step clearly:
  - Good: `- 2026-12-08 05:43 — **Breaking:** Removed the legacy v1 auth endpoint; clients must switch to /v2/auth.`
  - Good: `- 2026-12-08 05:43 — Changed the default request timeout from 5s to 30s.`

## What to Drop vs Keep

| Drop (write no entry) | Keep (write an entry) |
| --- | --- |
| Internal refactors, helper extraction, renames, file moves | Observable behavior change for users or API callers |
| Type fixes, lint fixes, formatting, comment edits | New or removed command, flag, route, script, or setting |
| Build or dev-server internals | Changed default value or limit |
| Docs, decision logs, state-tracking files | Deprecations, removals, and breaking changes (always list) |
| Polish or tweaks on an **unreleased** feature (fold into `Added`) | Bug fix on something **already released** |
| A bug introduced and fixed inside the same unreleased window | Net-new user-visible capability |

## Common Agent Failure Modes (and How Linter + Context-Free Review Catch Them)

| Failure Mode | Caught By | Fix |
| --- | --- | --- |
| Saw a `fix:` commit and blindly added `### Fixed` for an unreleased feature (or in a repo with no prior history) | `unreleased-feature-fixed` + context-free reviewer | Fold the fix into the parent `### Added` entry or delete it |
| Wrote from developer viewpoint (`refactor(ui): extract helper in src/foo.ts`) or included doc moves / refactors | `entry-no-commit-prefix`, `entry-no-file-paths`, `entry-no-internal-jargon` + context-free reviewer | Describe the user-visible effect in plain prose or drop it |
| Stripped concrete commands or runnable script names (e.g. `` `install-hooks.sh` ``) into vague wording just to dodge lint | Context-free reviewer | Keep concrete user-runnable commands/scripts in backticks so readers know what to run |
| Logged A -> B -> C tweaks as separate `Added` + `Changed` + `Fixed` bullets | `entry-no-duplicate-topic` + context-free reviewer | Collapse to one final-state entry and edit existing `Unreleased` lines in place |
| Wrote empty praise (`Improved UX and various improvements`) | `entry-no-vague-praise` + context-free reviewer | Name the concrete observable change or delete the line |
| Forgot to document a `!` / `BREAKING CHANGE:` commit | `breaking-change-documented` | Add the breaking impact under `### Changed` or `### Removed` |
