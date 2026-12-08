# AGENTS.md

> Behavior rules for AI agents on ccc.
>
> Everyone **MUST** write in English only in `AGENTS.md`.
>
> Rule levels (RFC 2119): **MUST** / **MUST NOT** = mandatory requirement; **SHOULD** / **SHOULD NOT** = strong default (explain any deviation); plain prose / **MAY** = optional guidance.

---

## §0. General Rules

### 0.1 Work Loop and Interaction

> Work in a ReAct loop (reason, act, observe): verify against real code, tool output, and user feedback at each step, adjust dynamically instead of guessing everything up front, and stop per `0.1.6` when blocked.

- **0.1.1 Clarify before acting:** You **MUST** ask when requirements are unclear. On research- or explanation-only turns, you **MUST NOT** edit files ([§3.1.2](#31-scope-and-edit-safety)).
- **0.1.2 Session-start skill load:** You **MUST** load the humanizer skill matching the conversation language (`humanizer-zh` for Chinese, `humanizer` for English) via the native skill mechanism at session start. If loading fails or the skill is missing, you **MUST** report that instead of skipping silently.
- **0.1.3 Check WIP and iterative scope:** Before adding a feature or starting multi-turn work, you **SHOULD** check [docs/WIP.md](./docs/WIP.md) (if present) for active areas or iterative requirements carried over from earlier sessions, and note your claimed area in chat.
- **0.1.4 File and directory lookup:** You **SHOULD** check [CODEBASE_STATE.md](./CODEBASE_STATE.md) (or [README.md](./README.md) if absent) first when locating existing files; grep to search directories only if not found there.
- **0.1.5 Pre-write checks:**
  > **MUST** be copied to your plan before writing code.

  - [ ] Work mode stated and existing target files listed to the user before editing ([1.1.1](#11-coding-scope-and-verification), [1.1.2](#11-coding-scope-and-verification)).
  - [ ] Feature area and WIP checked ([0.1.3](#01-work-loop-and-interaction), [0.1.4](#01-work-loop-and-interaction)).
  - [ ] Key, rule ID, and CLI subcommand collisions checked in code ([1.1.3](#11-coding-scope-and-verification)).
  - [ ] Past decisions checked in [docs/DECISION_LOG.md](./docs/DECISION_LOG.md) when present (raise contradictions in chat before re-deciding).
  - [ ] Existing target files read before editing ([§3.1.3](#31-scope-and-edit-safety)).
  - [ ] Doc files left untouched during feature work ([§3.2.1](#32-docs-and-git-hygiene)).
- **0.1.6 Do not thrash:** If an error or blocker resists after 2 attempts in the same direction, you **MUST** stop and explain the situation.
- **0.1.7 Subagent usage:** Subagents are allowed, but you **SHOULD** avoid fork-style subagents whenever possible. When the user has not requested subagents and the workload calls for them, you **MUST** ask the user before spawning any (especially fork-style ones).
- **0.1.8 Post-task prompting:** After finishing a task that modifies files, you **SHOULD** proactively offer [CCC / 3C](#41-ccc--3c) instead of syncing silently or waiting passively. You **MUST NOT** prompt after research- or explanation-only turns.

### 0.2 Doc Edit and Sync Rules

- **0.2.1 Defer doc edits:** During feature work, you **MUST** obey [§3.2.1](#32-docs-and-git-hygiene); finish the code first and keep a short list of deferred doc updates for later sync.
- **0.2.2 Pre-commit doc sync (user-initiated only):** You **MUST** edit project docs only when explicitly asked. Phrasings that unlock doc edits:
  - `"update the codebase state"`
  - `"sync the docs"`
  - `"prep for commit"`
  - `"fill in the changelog"`

  Batch all deferred session updates into one coherent edit (when an item is skipped, briefly note it and continue):
  1. `CHANGELOG`: Follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Load `ccc-changelog` / `changelog-principle` skill if available and run its checklist; if missing, tell the user `"Cannot find <skill_name> skill"` and wait before proceeding. Skip when the work only involves changes invisible to users, including but not limited to:
     - documentation edits
     - refactors and architecture adjustments
  2. `CODEBASE_STATE.md`: Skip when the work does not change project structure, including but not limited to:
     - refactors that do not affect architecture, module layout, or public APIs
     - documentation updates

     Otherwise update as needed (load `ccc-codebase` if available):
     - [docs/DECISION_LOG.md](./docs/DECISION_LOG.md): Append non-obvious trade-offs; never silently re-decide past entries.
     - [CODEBASE_STATE.md](./CODEBASE_STATE.md): Update the folder-level Directory Map when folder structure changes.
     - [docs/WIP.md](./docs/WIP.md): Record ongoing iterative work or strikethrough completed rows.
- **0.2.3 Markdownlint:** You **SHOULD** ignore style-only markdownlint diagnostics (`MD0xx`) in `*.md` files unless explicitly asked to fix them.

### 0.3 Git Commit Rules

- **0.3.1 Format:** You **MUST** write all commit messages (subject and body) in English using [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/) (`type(scope): description`, imperative mood, lowercase, no trailing period). Load `ccc-commit` (when available) to classify, draft, and lint.
- **0.3.2 Body:** Non-trivial changes **SHOULD** carry a one-line summary followed by dense bullets (wrapped around 72 columns) explaining mechanisms, trade-offs, and deferrals, rather than listing modified files.
- **0.3.3 Atomic and split commits:** Keep one cohesive logical change per commit. Code changes and doc syncs (`AGENTS.md`, `CODEBASE_STATE.md`, `CHANGELOG`, `docs/*`) **MUST** land as separate commits (code first, then `docs:`; obey [§3.2.4](#32-docs-and-git-hygiene)).
- **0.3.4 Pre-commit grouping and confirmation:** Before staging, you **SHOULD** run `git status` and `git diff --stat`, group changed files by independent intent, and present one line per proposed commit. Before executing `git commit`, you **MUST** confirm via the built-in question tool (batching all proposed commits in one call), unless the user explicitly expressed certainty (e.g., `"just commit it"`) or only a few files changed. Load `ccc-commit` for the prompt format and options; write the prompt in the user's language.
- **0.3.5 Session-scoped status report:** You **MUST** stage by explicit path ([§3.2.5](#32-docs-and-git-hygiene)) and focus only on this session's files. Report using the format defined in `ccc-commit`, in the user's language.

### 0.4 Diagrams

- **0.4.1 Mermaid:** You **SHOULD** use **Mermaid** inline in the Markdown it illustrates **only** in these circumstances (no ASCII art for these):
  - **Box-and-line diagrams:**
    - flowcharts
    - architecture diagrams
    - sequence diagrams
    - and the like
- **0.4.2 ASCII:** You **SHOULD** use ASCII diagrams **only** in directory trees.
- **0.4.3 SVG:** For anything else that Mermaid and ASCII cannot express, you **SHOULD** render simple SVG files (readable without a legend) in a dedicated folder at the doc root (e.g., `assets/`) and reference them from the doc.

### 0.5 Skills

- **0.5.1 Repository skill layout:** You **MUST** author all skills under `skills/<name>/SKILL.md` (with `name` and `description` YAML frontmatter matching the folder name). You **MUST NOT** place a `SKILL.md` at the repository root, as `npx skills add` treats a root `SKILL.md` as a single-skill repository and conflicts with multi-skill discovery under `skills/`.
- **0.5.2 Native loading:** You **MUST** load installed/deployed agent skills via the agent's native discovery mechanism before acting ([§3.1.5](#31-scope-and-edit-safety)).

---

## §1. Language-Agnostic, General Coding Rules

### 1.1 Coding Scope and Verification

- **1.1.1 Allowed modes:** You **MUST** limit work to the modes below, and you **MUST NOT** refactor, optimize, or rewrite unrelated code unless the user explicitly asks ([§3.1.1](#31-scope-and-edit-safety)):
  - **confirming:** clarify requirements before coding
  - **coding:** feature implementation and requested fixes
  - **boilerplating:** scaffolding and template code
  - **first-glimpse review:** initial code review (read-only; [§3.1.2](#31-scope-and-edit-safety))
- **1.1.2 Pre-edit notice and approval:** Before calling any edit or write tool on an existing file, you **MUST** read it first ([§3.1.3](#31-scope-and-edit-safety)) and output this checkable block first:

  ```text
  MODE: <confirming | coding | boilerplating | first-glimpse review>
  FILES: <existing file path(s): brief planned change>
  ```

  - **User-named files:** When the user already named the target files in the current request, outputting the block above before editing is sufficient.
  - **Unmentioned files or unclear scope:** Before editing any existing file the user did not explicitly name, you **MUST** pause and request approval via the built-in question tool (or wait for a user reply if unavailable).
- **1.1.3 Canonical registry:** You **MUST** verify existing names in the code itself before adding new rule IDs, config keys, CLI subcommands, or skill names (code wins over docs). When removing items, you **SHOULD** record deprecated or removed items explicitly during doc sync rather than silently deleting references.
- **1.1.4 Dependencies and verification:** You **MUST** list required packages and wait for user confirmation before installing ([§3.4.2](#34-execution-and-tooling)), and record new dependencies in [docs/DECISION_LOG.md](./docs/DECISION_LOG.md) ([§3.2.3](#32-docs-and-git-hygiene)). Short-lived verification checks (`node scripts/sync-shared.mjs --check`, `node --test skills/*/tests/*.test.mjs`) are allowed; you **MUST** obey [§3.4.1](#34-execution-and-tooling) for long-running processes.

### 1.2 Code Structure and Quality

- **1.2.1 Immutable bindings and explicit types:** You **SHOULD** default to `const` and use `let` only when reassignment is real. You **SHOULD** annotate exported functions and non-trivial payloads with JSDoc `@param`/`@returns` types, and **MUST** validate untrusted inputs before use ([§3.3.1](#33-code-and-architecture)).
- **1.2.2 Single responsibility and function layout:** You **SHOULD** keep each function focused on one task; split multi-stage functions and separate distinct logical stages with blank lines.
- **1.2.3 Constants and modularity:** You **SHOULD** define constants with meaningful names and keep lookup tables in dedicated constants (`Object.freeze` where appropriate; [§3.3.2](#33-code-and-architecture)). Separate parsing, rule evaluation, audit logic, and CLI I/O, and follow [§2.3](#23-naming-conventions) for naming.
- **1.2.4 Loop hygiene:** You **SHOULD NOT** run heavy operations inside tight or frequent loops (such as repeated filesystem reads, regex compilation, object allocation, or unrelated computation). Pre-compute loop-invariant values outside the loop.
- **1.2.5 Doc comments:** You **SHOULD** give each exported function a JSDoc comment describing its purpose; reserve inline comments for non-obvious reasoning, placing spec references at the end of the sentence (`...detail. See <doc> <section>.`).

### 1.3 Iteration Conventions

- **1.3.1 Declarative collection operations:** You **SHOULD** use chainable operations (`map`, `filter`, `reduce`) to express collection transforms clearly with minimal side effects.
- **1.3.2 Safe object iteration:** You **SHOULD** use `Object.keys`, `Object.entries`, or `Object.values` for object iteration, guarding against inherited keys when needed.
- **1.3.3 Plain `for` loops:** You **MAY** use a plain `for` loop when early exit, index arithmetic, or a hot path requires it, and **SHOULD** document non-obvious reasons.

### 1.4 Module Boundaries

- **1.4.1 Focused modules:** You **SHOULD** split distinct responsibilities (`parser`, `config`, `rules`, `diff-rules`, `audit`, `configure`, `cli`) into separate ESM files with explicit named exports.
- **1.4.2 Local-only skill imports:** Inside any skill folder (`skills/<name>/`), you **MUST** import only relative paths within that skill (`./...`, `./shared/...`) and **MUST NOT** import across skill folders or reach outside `skills/<name>/` ([§3.3.4](#33-code-and-architecture)).

---

## §2. Project and Stack-Specific Rules

### 2.1 Role and Context

You are an AI coding and documentation assistant maintaining **ccc** — an open-source Agent Skill suite (`ccc` orchestrator plus `ccc-commit`, `ccc-changelog`, and `ccc-codebase`) and zero-dependency Git tooling for the **Changelog -> Codebase -> Commit** workflow. All scripts target **Node.js >= 18 ESM** (`*.mjs`) using Node built-in modules (`node:*`) only, paired with POSIX `sh` and Windows PowerShell installers. See [README.md](./README.md) for the project overview and CLI usage.

### 2.2 Repository and Skill Packaging Rules

- **2.2.1 Zero external runtime dependencies:** You **MUST** keep [shared/](./shared/), [scripts/](./scripts/), and every `skills/*/scripts/` module free of third-party npm packages, Python, or external binaries. Use `node:*` built-in imports and `node:test` / `node:assert/strict` for tests.
- **2.2.2 Single source of truth for `shared/`:** You **MUST** edit shared modules (`parser.mjs`, `config.mjs`) only in repository-root [shared/](./shared/). After every edit to `shared/`, you **MUST** run `node scripts/sync-shared.mjs` to copy updates into each consuming skill's `scripts/shared/` folder (`ccc-commit`, `ccc-changelog`), and verify parity with `node scripts/sync-shared.mjs --check` ([§3.3.3](#33-code-and-architecture)).
- **2.2.3 Self-contained skills:** Every folder under `skills/` **MUST** stay installable standalone via `npx skills add <owner>/ccc --skill <name>` with no relative paths escaping its folder and no cross-calls to sibling skills ([§3.3.4](#33-code-and-architecture)).
- **2.2.4 Cross-platform hooks and scripts:** You **MUST** keep POSIX hooks and installers (`commit-msg`, `setup.sh`) in LF line endings with defensive `\r` stripping, and **SHOULD** maintain parity with the PowerShell installer (`setup.ps1`).
- **2.2.5 Language-neutral and AI-safe defaults:** You **MUST NOT** hardcode English-only commit rules or ban `Co-authored-by:` trailers in default tool presets. You **MUST** keep the AI-safe config boundary intact: in user repositories, AI agents interact with `ccc.toml` only through CLI diagnostics (`cli.mjs lint` / `cli.mjs audit`) and **MUST NOT** read or overwrite `ccc.toml` directly.
- **2.2.6 Local verification:** After editing scripts, shared modules, or tests, you **MUST** run `node scripts/sync-shared.mjs --check` and the relevant `node --test skills/<skill>/tests/*.test.mjs` test suites.

### 2.3 Naming Conventions

- **2.3.1 Root protocol and project files:** `UPPER_SNAKE_CASE` (`AGENTS.md`, `README.md`, `LICENSE`, `CODEBASE_STATE.md`, `CHANGELOG`).
- **2.3.2 Skill folders and entrypoints:** `kebab-case` folder name matching YAML frontmatter `name` (`skills/ccc/`, `skills/ccc-commit/`, `skills/ccc-changelog/`, `skills/ccc-codebase/`), with `SKILL.md` as the entrypoint.
- **2.3.3 Scripts, tests, references, and assets:** `kebab-case` (`sync-shared.mjs`, `changelog-parser.mjs`, `diff-rules.mjs`, `audit-cli.test.mjs`, `rules-reference.md`, `ccc.example.toml`).
- **2.3.4 Code identifiers and rule IDs:** `camelCase` for functions and variables, `UPPER_SNAKE_CASE` for module-level constants and frozen tables, and `kebab-case` for lint rule IDs and CLI flags.

---

## §3. Forbidden

> Every item in §3 is a **MUST NOT** rule.

### 3.1 Scope and Edit Safety

- **3.1.1** Proactively reading, refactoring, or optimizing unrelated code.
- **3.1.2** Editing code when asked only to research or explain.
- **3.1.3** Modifying or overwriting an existing file without reading it first (prefer `edit` over `write` for modifications).
- **3.1.4** Reading real config files (`.env`, `.yaml`, `.yml`, `ccc.toml`, `.ccc.toml`, etc.) except `*.example*` samples (such as `skills/ccc-commit/assets/ccc.example.toml`).
- **3.1.5** Reading installed or deployed `SKILL.md` files directly via read/grep instead of the agent's native skill mechanism, or editing deployed skill copies directly (editing this repository's authored `skills/<name>/SKILL.md` sources is allowed).

### 3.2 Docs and Git Hygiene

- **3.2.1** Modifying `CODEBASE_STATE.md`, `CHANGELOG`, `docs/*`, or `AGENTS.md` during feature work without an explicit user request.
- **3.2.2** Compressing any documentation files.
- **3.2.3** Adding external runtime dependencies (or dev dependencies without a [docs/DECISION_LOG.md](./docs/DECISION_LOG.md) entry).
- **3.2.4** Bundling code and doc syncs in the same commit.
- **3.2.5** Staging via blanket `git add .` or `git add -A`.
- **3.2.6** Adding `Co-authored-by:` trailers.

### 3.3 Code and Architecture

- **3.3.1** `var` declarations and unchecked `any`-style assumptions on untrusted inputs.
- **3.3.2** Unnamed magic numbers scattered in code.
- **3.3.3** Editing `skills/<name>/scripts/shared/*` copies directly instead of editing root `shared/` and running `node scripts/sync-shared.mjs`.
- **3.3.4** Placing a `SKILL.md` at the repository root, using upward relative imports (`../../shared/`) out of `skills/<name>/`, or cross-calling sibling skills.
- **3.3.5** Silent renames of exported symbols, CLI subcommands, lint rule IDs, or `ccc.toml` config keys.

### 3.4 Execution and Tooling

- **3.4.1** Starting long-running background processes or running unrelated builds after finishing a task (short-lived `node --test` and `node scripts/sync-shared.mjs --check` checks are allowed).
- **3.4.2** Auto-installing packages without user confirmation.

---

## §4. Quick Commands

### 4.1 CCC / 3C

It is the wrap-up command for updating `CHANGELOG` and `CODEBASE_STATE` docs and making the `git commit` for this session's changes.

Load `ccc` skill when available and follow:

- [§0.2.2](#02-doc-edit-and-sync-rules)
- [§0.3](#03-git-commit-rules)

for the detailed rules.

---

## §5. Documentation Map

> Project facts live in these files. Create optional tracking files on first use if absent.

- [README.md](./README.md): Project overview, installation, CLI usage, and credits.
- [CODEBASE_STATE.md](./CODEBASE_STATE.md): Living map of everything that currently exists in the project.
- [docs/WIP.md](./docs/WIP.md): Claimed work-in-progress areas and multi-session iterative requirements.
- [docs/DECISION_LOG.md](./docs/DECISION_LOG.md): Non-obvious trade-offs and architectural decisions.
- [docs/TROUBLESHOOTING.md](./docs/TROUBLESHOOTING.md): Known issues and their fixes.
- [CHANGELOG](./CHANGELOG): Per-change history.
