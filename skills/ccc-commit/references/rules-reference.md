# Rules Reference (`ccc-commit`)

Every rule follows `commitlint`'s tuple model:

```toml
rule_name = [level, applicable, value]
```

- **`level`**: `0` = off, `1` = warning (exit 0 unless `--strict`), `2` = error (exit 1).
- **`applicable`**: `"always"` or `"never"`.
- **`value`**: optional parameter (string, number, or array depending on the rule).

Under `[rules]` in `ccc.toml`, both `snake_case` (e.g. `header_max_length`) and quoted `kebab-case` (e.g. `"header-max-length"`) are accepted.

## Supported Case Styles

Used by `type-case`, `scope-case`, `subject-case`, and `body-case`:

| Case Name | Example | Notes |
| --- | --- | --- |
| `lower-case` | `add auth`, `api` | All cased letters lowercase |
| `upper-case` | `ADD AUTH`, `API` | All cased letters uppercase |
| `sentence-case` | `Add auth`, `Add OAuth2 support` | Starts with uppercase; not all-caps; single-word `UserProfile` excluded |
| `start-case` | `Add Auth Flow` | Every letter word starts with uppercase |
| `pascal-case` | `UserProfile`, `HttpClient` | Single token, starts uppercase, not all-caps |
| `camel-case` | `userProfile`, `auth` | Single token, starts lowercase, alphanumeric only |
| `kebab-case` | `user-profile`, `api-v2` | Lowercase/digits separated by `-` |
| `snake-case` | `user_profile` | Lowercase/digits separated by `_` |

Strings without cased letters (for example CJK text such as `添加登录功能` or pure digits) automatically pass case checks so non-Latin commit messages are never falsely rejected.

## A. Type & Scope Rules

| Rule | Default Tuple | Description |
| --- | --- | --- |
| `type-enum` | `[2, "always", <priority + extensions>]` | Type must appear in allowed list (drops to level `1` when `general.relaxed_types = true`). Suggests close typos and built-in extension presets. |
| `type-case` | `[2, "always", "lower-case"]` | Casing required for `<type>`. |
| `type-empty` | `[2, "never"]` | Disallow missing commit type. |
| `type-min-length` | `[0, "always", 0]` | Minimum `<type>` character length. |
| `type-max-length` | `[0, "always", 0]` | Maximum `<type>` character length. |
| `scope-enum` | `[0, "always", []]` | Optional project scope whitelist (e.g. `["api", "ui", "cli"]`). |
| `scope-case` | `[2, "always", "lower-case"]` | Casing required when `<scope>` is present. Accepts a single string or array (e.g. `["lower-case", "kebab-case"]`, `"pascal-case"`, `"camel-case"`). |
| `scope-empty` | `[0, "never"]` | Set to `[2, "never"]` to make scopes mandatory on every commit. |
| `scope-min-length` | `[0, "always", 0]` | Minimum `<scope>` character length when present. |
| `scope-max-length` | `[0, "always", 0]` | Maximum `<scope>` character length when present. |

## B. Header & Subject Rules (`commitlint` + `gitlint` T1-T3)

| Rule | Default Tuple | Description |
| --- | --- | --- |
| `header-max-length` | `[2, "always", 100]` | Maximum header character length (commonly set to `72` or `100`). |
| `header-min-length` | `[0, "always", 10]` | Minimum header character length. |
| `header-trim` | `[2, "always"]` | Reject leading or trailing whitespace on the header (`gitlint` T2). |
| `subject-empty` | `[2, "never"]` | Disallow empty subject description after `: `. |
| `subject-case` | `[1, "never", ["upper-case"]]` | Configurable subject casing. Default allows `lower-case`, `sentence-case`, and `PascalCase` while warning on ALL-CAPS. |
| `subject-full-stop` | `[2, "never", "."]` | Disallow ending the subject with `.` (or custom character). |
| `subject-trailing-punctuation` | `[1, "never", [".", "?", "!", ",", ";"]]` | Flag trailing punctuation on the subject (`gitlint` T3). |
| `subject-max-length` | `[0, "always", 0]` | Maximum subject character length. |
| `subject-min-length` | `[0, "always", 0]` | Minimum subject character length. |

## C. Body & Typography Rules (`commitlint` + `gitlint` B1-B6)

| Rule | Default Tuple | Description |
| --- | --- | --- |
| `body-leading-blank` | `[2, "always"]` | Require a blank line between header and body (`gitlint` B4). |
| `body-max-line-length` | `[2, "always", 100]` | Maximum body line length (`gitlint` B1). Lines containing URLs (`http://` / `https://`) or Git trailers are exempt. |
| `body-min-length` | `[0, "always", 20]` | Minimum body length when a body is provided (`gitlint` B5). |
| `body-empty` | `[0, "never"]` | Set to `[2, "never"]` to require a non-empty body (`gitlint` B6). |
| `body-trailing-whitespace` | `[2, "never"]` | Reject trailing spaces or tabs on body lines (`gitlint` B2). |
| `body-hard-tab` | `[2, "never"]` | Reject literal `\t` tab characters in body lines (`gitlint` B3). |
| `body-case` | `[0, "always", "sentence-case"]` | Optional casing check on the first non-empty body line. |

## D. Footer & Breaking Change Rules

| Rule | Default Tuple | Description |
| --- | --- | --- |
| `footer-leading-blank` | `[1, "always"]` | Require a blank line before the footer section. |
| `footer-max-line-length` | `[2, "always", 100]` | Maximum line length for footer lines (lines containing URLs are exempt). |
| `breaking-change-valid-syntax` | `[2, "always"]` | Validates `!` placement, non-empty `BREAKING CHANGE:` / `BREAKING-CHANGE:` descriptions, and catches typos such as `BREAKING CHANGES:` or lowercase `breaking change:`. |
| `breaking-change-require-footer` | `[0, "always"]` | When enabled (`[2, "always"]`), commits using `!` in the header must also include a `BREAKING CHANGE:` or `BREAKING-CHANGE:` footer. |

## E. Custom Regex & Ignore Rules

| Setting / Rule | Default | Description |
| --- | --- | --- |
| `general.ignore_patterns` | `["^Merge ", "^Revert ", "^fixup! ", "^squash! "]` | Commit headers matching any regex bypass all lint checks. |
| `header-match-pattern` | `[0, "always", ""]` | Optional custom regex tested against the header (`always` = must match, `never` = must not match). |
| `body-match-pattern` | `[0, "always", ""]` | Optional custom regex tested against the body. |

## F. Semantic, Type-Accuracy & Atomic Staged-Diff Rules (`audit` / `lint --staged`)

Evaluated automatically by `cli.mjs audit` (and optionally by `cli.mjs lint --staged`). Message-only checks (`type-style-no-visual-or-logic` message check, `type-refactor-no-feature-or-fix`, `atomic-single-intent-subject`, `subject-no-vague-description`) also run when `--no-git` is passed.

| Rule | Default Tuple | Description |
| --- | --- | --- |
| `type-style-no-visual-or-logic` | `[2, "never"]` | Reject `style:` when commit text or staged diff touches UI layout, color/theme palette, CSS visual properties, default values, or non-formatting token changes. Pure formatting diffs (whitespace, indentation, semicolons, quotes) pass. |
| `type-docs-only-docs` | `[2, "always"]` | Reject `docs:` when staged diff modifies non-doc files with non-comment code changes. Comment-only diffs in source files pass. |
| `type-test-only-tests` | `[2, "always"]` | Reject `test:` when staged diff modifies production source or stylesheet files. |
| `type-chore-no-runtime-code` | `[1, "never"]` | Warn when `chore:` stages runtime application code or stylesheets. |
| `type-refactor-no-feature-or-fix` | `[1, "never"]` | Warn when `refactor:` subject starts with a feature/fix verb (`add`, `fix`, `新增`, `修复`). |
| `atomic-no-mixed-docs-code` | `[1, "never"]` | Warn when staged files mix runtime code/tests with doc-sync files (`CHANGELOG`, `CODEBASE_STATE.md`, `docs/*`, `README.md`, `AGENTS.md`). |
| `atomic-single-intent-subject` | `[1, "never"]` | Warn when the commit subject joins multiple independent actions ("and" / "并" / "以及"). |
| `atomic-unrelated-files` | `[1, "never"]` | Warn when staged files split into 2+ disconnected clusters with no detected import, path, filename, shared-sync, or companion-stem reference link. |
| `subject-no-vague-description` | `[1, "never"]` | Warn when the subject is overly vague (`update`, `fix bug`, `misc`, `修改`, `更新代码`). |
| `diff-no-secrets` | `[2, "never"]` | Reject staged sensitive files (`.env`, `.pem`, `.key`) or added lines containing private keys / hardcoded API tokens. |
| `diff-no-debug-residue` | `[1, "never"]` | Warn on staged `debugger` statements, `breakpoint()`, `console.debug()`, or temporary `TODO: remove` markers in non-test files. |
| `breaking-change-diff-hint` | `[1, "always"]` | Warn when staged diff deletes source files or exported symbols without `!` or a `BREAKING CHANGE:` footer. |

## Common Configuration Recipes

### Strict 72-column typography with lowercase subjects

```toml
[rules]
header_max_length = [2, "always", 72]
body_max_line_length = [2, "always", 72]
subject_case = [2, "never", ["sentence-case", "start-case", "pascal-case", "upper-case"]]
subject_trailing_punctuation = [2, "never", [".", "?", "!", ",", ";"]]
footer_leading_blank = [2, "always"]
```

### Allow PascalCase component scopes

```toml
[rules]
scope_case = [2, "always", ["lower-case", "kebab-case", "pascal-case"]]
```

### Require a ticket reference in the body

```toml
[rules]
body_match_pattern = [2, "always", "PROJ-[0-9]+"]
```
