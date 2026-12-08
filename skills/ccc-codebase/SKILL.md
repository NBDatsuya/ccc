---
name: ccc-codebase
description: Lightweight checklist for synchronizing codebase architecture maps, registries, decision logs, and WIP tracking before committing.
---

# CCC Codebase (Lightweight State Sync)

> Intentionally lightweight: no parser, linter, or fixed schema, because directory layouts and state documents vary across tech stacks.

## When to Run vs Skip

- **Run** when the session added or reorganized top-level folders, changed public interfaces/routes/services/stores/types, swapped dependencies, or introduced a non-obvious architectural trade-off.
- **Skip** when the session only touched formatting, internal refactors, localized bug fixes, or documentation-only edits.

## Sync Checklist

1. **Respect the project's chosen doc paths** — look for whatever state docs the repo uses (`CODEBASE_STATE.md`, `DECISION_LOG.md`, `docs/WIP.md`, `ARCHITECTURE.md`, etc.) rather than inventing new files unasked.
2. **Keep directory maps at folder level** — update folder structure when modules move or new directories appear; never enumerate every individual file.
3. **Update registries without silent deletes** — add new public routes/components/services/stores/types; when removing one, strike through the row (`~~...~~`) instead of deleting it silently.
4. **Append non-obvious decisions** — record dependency swaps, tooling choices, and trade-offs in the decision log; never silently rewrite past decisions.
5. **Code wins over docs** — if a state doc disagrees with the codebase, verify against the code and update the doc to match.
6. **Update WIP tracking** — if the session completed a tracked multi-turn work item, strike through its row in the WIP file.

## Execution Order in `ccc`

- **Runs second** in the `ccc` workflow (`ccc-changelog` -> `ccc-codebase` -> `ccc-commit`).
- Passes modified state docs to `ccc-commit` so they are committed in a dedicated `docs:` commit separate from code commits.
