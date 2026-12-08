# Conventional Commits Reference

Based on [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).

## Grammar

```text
<type>[optional (<scope>)][optional !]: <description>

[optional body]

[optional footer(s)]
```

### Header Syntax Rules

- `<type>` is a noun describing the primary intent of the change.
- `(<scope>)` is optional context wrapped in parentheses immediately after `<type>` (no space between type and `(`, no empty `()`).
- `!` is optional and indicates a breaking change. When present, it must appear after any scope and immediately before `:` (e.g. `feat!: ...` or `feat(api)!: ...`, never `feat !: ...` or `feat!(api): ...`).
- `: ` (colon followed by a single space) separates the prefix from `<description>`.

## Priority 11 Standard Types

Match the primary intent of the commit against the table below in order:

| Type | Primary Intent | Default Changelog Section | Default SemVer Bump |
| --- | --- | --- | --- |
| `feat` | New user-facing feature or capability | `Added` | `minor` |
| `fix` | Bug fix (broken -> working) | `Fixed` | `patch` |
| `refactor` | Code restructuring without behavior change | `Changed` | `none` |
| `style` | Formatting-only changes (no logic or default value change) | `none` | `none` |
| `docs` | Documentation or code comments only | `none` | `none` |
| `chore` | Tooling, maintenance, dependencies, or config | `none` | `none` |
| `perf` | Performance improvement without behavior change | `Changed` | `patch` |
| `test` | Adding or updating tests only | `none` | `none` |
| `build` | Build system or external dependency changes | `none` | `none` |
| `ci` | CI/CD pipeline configuration | `none` | `none` |
| `revert` | Revert a previous commit | `Removed` | `patch` |

### Common Classification Mistakes

- **UI layout, color palette, theme, and CSS visual changes are NOT `style`.** In Conventional Commits, `style` means source-code formatting only (whitespace, indentation, semicolons, quotes, auto-formatters) that does not affect compiled or rendered output. Changing page layout, spacing, fonts, colors, dark mode, or Tailwind/CSS rules changes what users see: use `feat` for a new visual design or theme capability, `fix` for broken layout/alignment/contrast, or `refactor` for pure CSS restructuring with identical rendered pixels.
- **Changing a default value is not `style`.** Changing `timeout = 5000` to `timeout = 10000` alters runtime behavior. Use `fix` if correcting a wrong default, or `feat` if introducing a new behavior.
- **Removing dead code is `refactor`, not `chore`.** `chore` covers tooling, CI helpers, and repository maintenance rather than runtime application logic.
- **Atomic commits require reference cohesion and session scope.** Keep only files from the current session that have a direct import, call, config, or test reference relationship in one commit. Unrelated features, unreferenced modules, and documentation syncs (`CHANGELOG`, `CODEBASE_STATE.md`, `docs/*`) belong in separate commits.
- **Apply the one-intent "and" test.** If a commit subject connects two actions with "and" / "并" and removing one half still leaves a complete, working change, split them before staging.

## Type Extension Table (`ccc.toml`)

`ccc-commit` does not lock repositories into a closed enum. Projects can enable built-in optional presets or add custom types in `ccc.toml`:

Built-in presets (disabled by default):

| Preset Type | Description | Default Changelog Section | Default SemVer Bump |
| --- | --- | --- | --- |
| `security` | Security vulnerability fix or hardening | `Security` | `patch` |
| `hotfix` | Urgent production hotfix | `Fixed` | `patch` |
| `deps` | Dependency upgrade or maintenance | `Changed` | `patch` |
| `wip` | Work-in-progress checkpoint commit | `none` | `none` |
| `dx` | Developer experience improvement | `none` | `none` |
| `release` | Release preparation or version bump | `none` | `none` |

Example custom type entry in `ccc.toml`:

```toml
[type_extensions.content]
description = "Story text or game corpus updates"
changelog_section = "Changed"
semver_bump = "none"
```

When `general.relaxed_types = true`, unknown types emit a warning instead of an error while still suggesting close matches or built-in presets.

## Breaking Changes

Breaking changes trigger a **major** SemVer bump and are extracted into `ParsedCommit.breakingChanges[]` for `ccc-changelog`.

Two valid forms (can be combined):

1. **Header `!` indicator:**
   ```text
   feat(auth)!: drop legacy session cookie format
   ```
2. **Footer trailer (`BREAKING CHANGE:` or `BREAKING-CHANGE:`):**
   ```text
   feat(auth): replace session cookie format

   Switch session tokens to signed JWT payloads.

   BREAKING CHANGE: Existing v1 session cookies are rejected after upgrade.
   Users must sign in again.
   ```

Validation details enforced by `breaking-change-valid-syntax`:

- Token casing must be uppercase (`BREAKING CHANGE:` or `BREAKING-CHANGE:`). Lowercase `breaking change:` and plural `BREAKING CHANGES:` are flagged.
- The description after `BREAKING CHANGE:` must be non-empty.
- Teams that want a mandatory explanation whenever `!` is used can enable `breaking_change_require_footer = [2, "always"]` in `ccc.toml`.

## Footers & Git Trailers

- Footers follow the Git trailer format: `<token>: <value>` or `<token> #<value>`, separated from the header or body by at least one blank line.
- Word tokens use `-` instead of spaces (e.g. `Refs`, `Signed-off-by`, `Co-authored-by`, `Acked-by`, `BREAKING-CHANGE`), with the single spec exception `BREAKING CHANGE`.
- Multi-line footer values continue on subsequent lines until the next trailer token.
- `Co-authored-by:` is valid by default and is never rejected unless a repository explicitly adds a custom regex rule.
