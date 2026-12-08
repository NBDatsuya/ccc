import fs from "node:fs";
import path from "node:path";

/**
 * Shared zero-dependency TOML subset reader, defaults, and type-extension merger.
 * Single source of truth in `shared/config.mjs` — synced into consuming skills.
 */

export const DEFAULT_PRIORITY_TYPE_DEFS = Object.freeze({
  feat: {
    description: "New user-facing feature or capability",
    changelog_section: "Added",
    semver_bump: "minor",
  },
  fix: {
    description: "Bug fix",
    changelog_section: "Fixed",
    semver_bump: "patch",
  },
  refactor: {
    description: "Code restructuring without behavior change",
    changelog_section: "none",
    semver_bump: "none",
  },
  style: {
    description: "Formatting-only changes (no logic or default value change)",
    changelog_section: "none",
    semver_bump: "none",
  },
  docs: {
    description: "Documentation or code comments only",
    changelog_section: "none",
    semver_bump: "none",
  },
  chore: {
    description: "Tooling, maintenance, dependencies, or config",
    changelog_section: "none",
    semver_bump: "none",
  },
  perf: {
    description: "Performance improvement without behavior change",
    changelog_section: "Changed",
    semver_bump: "patch",
  },
  test: {
    description: "Adding or updating tests only",
    changelog_section: "none",
    semver_bump: "none",
  },
  build: {
    description: "Build system or external dependency changes",
    changelog_section: "none",
    semver_bump: "none",
  },
  ci: {
    description: "CI/CD pipeline configuration",
    changelog_section: "none",
    semver_bump: "none",
  },
  revert: {
    description: "Revert a previous commit",
    changelog_section: "Removed",
    semver_bump: "patch",
  },
});

export const DEFAULT_PRIORITY_TYPES = Object.freeze(
  Object.keys(DEFAULT_PRIORITY_TYPE_DEFS),
);

export const BUILTIN_TYPE_EXTENSION_PRESETS = Object.freeze({
  hotfix: {
    description: "Urgent production hotfix",
    changelog_section: "Fixed",
    semver_bump: "patch",
  },
  wip: {
    description: "Work-in-progress checkpoint commit",
    changelog_section: "none",
    semver_bump: "none",
  },
  security: {
    description: "Security vulnerability fix or hardening",
    changelog_section: "Security",
    semver_bump: "patch",
  },
  deps: {
    description: "Dependency upgrade or maintenance",
    changelog_section: "Changed",
    semver_bump: "patch",
  },
  dx: {
    description: "Developer experience improvement",
    changelog_section: "none",
    semver_bump: "none",
  },
  release: {
    description: "Release preparation or version bump",
    changelog_section: "none",
    semver_bump: "none",
  },
});

export const DEFAULT_IGNORE_PATTERNS = Object.freeze([
  "^Merge ",
  "^Revert ",
  "^fixup! ",
  "^squash! ",
]);

/**
 * Default commit lint rule tuples: [level, applicable, value].
 */
export const DEFAULT_RULES = Object.freeze({
  // A. Type & Scope Rules
  "type-enum": [2, "always", null],
  "type-case": [2, "always", "lower-case"],
  "type-empty": [2, "never"],
  "type-min-length": [0, "always", 0],
  "type-max-length": [0, "always", 0],
  "scope-enum": [0, "always", []],
  "scope-case": [2, "always", "lower-case"],
  "scope-empty": [0, "never"],
  "scope-min-length": [0, "always", 0],
  "scope-max-length": [0, "always", 0],

  // B. Header & Subject Rules
  "header-max-length": [2, "always", 100],
  "header-min-length": [0, "always", 10],
  "header-trim": [2, "always"],
  "subject-empty": [2, "never"],
  "subject-case": [1, "never", ["upper-case"]],
  "subject-full-stop": [2, "never", "."],
  "subject-trailing-punctuation": [1, "never", [".", "?", "!", ",", ";"]],
  "subject-max-length": [0, "always", 0],
  "subject-min-length": [0, "always", 0],

  // C. Body & Typography Rules
  "body-leading-blank": [2, "always"],
  "body-max-line-length": [2, "always", 100],
  "body-min-length": [0, "always", 20],
  "body-empty": [0, "never"],
  "body-trailing-whitespace": [2, "never"],
  "body-hard-tab": [2, "never"],
  "body-case": [0, "always", "sentence-case"],

  // D. Footer & Breaking Change Rules
  "footer-leading-blank": [1, "always"],
  "footer-max-line-length": [2, "always", 100],
  "breaking-change-valid-syntax": [2, "always"],
  "breaking-change-require-footer": [0, "always"],

  // E. Custom Regex Rules
  "header-match-pattern": [0, "always", ""],
  "body-match-pattern": [0, "always", ""],

  // F. Semantic, Type-Accuracy & Atomic Staged-Diff Rules (used by `audit` and `lint --staged`)
  "type-style-no-visual-or-logic": [2, "never"],
  "type-docs-only-docs": [2, "always"],
  "type-test-only-tests": [2, "always"],
  "type-chore-no-runtime-code": [1, "never"],
  "type-refactor-no-feature-or-fix": [1, "never"],
  "atomic-no-mixed-docs-code": [1, "never"],
  "atomic-single-intent-subject": [1, "never"],
  "atomic-unrelated-files": [1, "never"],
  "subject-no-vague-description": [1, "never"],
  "diff-no-secrets": [2, "never"],
  "diff-no-debug-residue": [1, "never"],
  "breaking-change-diff-hint": [1, "always"],
});

/**
 * Default changelog lint rule tuples: [level, applicable, value].
 */
export const DEFAULT_CHANGELOG_RULES = Object.freeze({
  "section-valid-names": [2, "always"],
  "section-no-empty": [2, "always"],
  "entry-no-commit-prefix": [2, "never"],
  "entry-no-bold-lead": [2, "never"],
  "entry-no-file-paths": [2, "never"],
  "entry-no-internal-jargon": [1, "never"],
  "entry-no-vague-praise": [1, "never"],
  "entry-timestamp-format": [2, "always"],
  "entry-no-duplicate-topic": [1, "never"],
  "commits-strict-conventional": [1, "always"],
  "unreleased-feature-fixed": [1, "never"],
  "entry-not-copied-commit": [1, "never"],
  "breaking-change-documented": [2, "always"],
});

/**
 * Normalize a rule key so both snake_case (TOML style) and kebab-case work.
 * @param {string} key
 * @returns {string}
 */
export function normalizeRuleName(key) {
  return key.trim().toLowerCase().replace(/_/g, "-");
}

/**
 * Create a deep clone of the default configuration object.
 * @returns {object}
 */
export function createDefaultConfig() {
  const rules = {};
  for (const [k, tuple] of Object.entries(DEFAULT_RULES)) {
    rules[k] = structuredClone(tuple);
  }
  const changelogRules = {};
  for (const [k, tuple] of Object.entries(DEFAULT_CHANGELOG_RULES)) {
    changelogRules[k] = structuredClone(tuple);
  }
  return {
    configPath: null,
    general: {
      ignore_patterns: [...DEFAULT_IGNORE_PATTERNS],
      relaxed_types: false,
    },
    types: {
      priority: [...DEFAULT_PRIORITY_TYPES],
    },
    type_extensions: {},
    rules,
    changelog: {
      file: "CHANGELOG",
      require_timestamps: true,
      strict_conventional_commits: false,
      allowed_terms: [],
      rules: changelogRules,
    },
  };
}

/**
 * Strip inline `#` comments outside quoted strings in a TOML line.
 * @param {string} line
 * @returns {string}
 */
function stripTomlComment(line) {
  let inDouble = false;
  let inSingle = false;
  let escaped = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];

    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      }
      continue;
    }

    if (ch === '"') {
      inDouble = true;
    } else if (ch === "'") {
      inSingle = true;
    } else if (ch === "#") {
      return line.slice(0, i);
    }
  }

  return line;
}

/**
 * Count unmatched bracket/brace depth in a TOML value fragment outside strings.
 * @param {string} text
 * @returns {number}
 */
function bracketDelta(text) {
  let depth = 0;
  let inDouble = false;
  let inSingle = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      }
      continue;
    }

    if (ch === '"') {
      inDouble = true;
    } else if (ch === "'") {
      inSingle = true;
    } else if (ch === "[" || ch === "{") {
      depth += 1;
    } else if (ch === "]" || ch === "}") {
      depth -= 1;
    }
  }

  return depth;
}

/**
 * Parse a dotted TOML header path such as `type_extensions.security` or `changelog.rules`.
 * @param {string} rawHeader
 * @param {number} lineNumber
 * @returns {string[]}
 */
function parseTablePath(rawHeader, lineNumber) {
  const parts = [];
  let i = 0;
  const s = rawHeader.trim();

  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i += 1;
    if (i >= s.length) break;

    if (s[i] === '"' || s[i] === "'") {
      const quote = s[i];
      i += 1;
      let token = "";
      let closed = false;
      while (i < s.length) {
        if (quote === '"' && s[i] === "\\" && i + 1 < s.length) {
          token += s[i + 1];
          i += 2;
          continue;
        }
        if (s[i] === quote) {
          i += 1;
          closed = true;
          break;
        }
        token += s[i];
        i += 1;
      }
      if (!closed) {
        throw new Error(`Invalid TOML table header at line ${lineNumber}: unclosed quote`);
      }
      parts.push(token);
    } else {
      let token = "";
      while (i < s.length && s[i] !== ".") {
        token += s[i];
        i += 1;
      }
      const trimmed = token.trim();
      if (!trimmed) {
        throw new Error(`Invalid TOML table header at line ${lineNumber}: empty segment`);
      }
      parts.push(trimmed);
    }

    while (i < s.length && /\s/.test(s[i])) i += 1;
    if (i < s.length) {
      if (s[i] !== ".") {
        throw new Error(`Invalid TOML table header at line ${lineNumber}: expected '.'`);
      }
      i += 1;
    }
  }

  return parts;
}

/**
 * Parse a TOML key-value line split at the first top-level `=`.
 * @param {string} text
 * @returns {{ key: string, valueStr: string } | null}
 */
function splitKeyValue(text) {
  let inDouble = false;
  let inSingle = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') inDouble = true;
    else if (ch === "'") inSingle = true;
    else if (ch === "=") {
      let rawKey = text.slice(0, i).trim();
      if (
        (rawKey.startsWith('"') && rawKey.endsWith('"')) ||
        (rawKey.startsWith("'") && rawKey.endsWith("'"))
      ) {
        rawKey = rawKey.slice(1, -1);
      }
      return {
        key: rawKey,
        valueStr: text.slice(i + 1).trim(),
      };
    }
  }

  return null;
}

/**
 * Recursive-descent parser for TOML values (strings, booleans, numbers, arrays, inline tables).
 * @param {string} raw
 * @param {number} lineNumber
 * @returns {unknown}
 */
function parseTomlValue(raw, lineNumber) {
  let pos = 0;
  const s = raw.trim();

  function skipWs() {
    while (pos < s.length && /[\s\r\n]/.test(s[pos])) {
      pos += 1;
    }
  }

  function parseBasicString() {
    pos += 1;
    let out = "";
    while (pos < s.length) {
      const ch = s[pos];
      if (ch === "\\") {
        pos += 1;
        if (pos >= s.length) {
          throw new Error(`Invalid TOML escape at line ${lineNumber}`);
        }
        const esc = s[pos];
        if (esc === '"') out += '"';
        else if (esc === "\\") out += "\\";
        else if (esc === "n") out += "\n";
        else if (esc === "r") out += "\r";
        else if (esc === "t") out += "\t";
        else if (esc === "b") out += "\b";
        else if (esc === "f") out += "\f";
        else if (esc === "u" && pos + 4 < s.length) {
          const hex = s.slice(pos + 1, pos + 5);
          out += String.fromCharCode(parseInt(hex, 16));
          pos += 4;
        } else {
          out += esc;
        }
        pos += 1;
        continue;
      }
      if (ch === '"') {
        pos += 1;
        return out;
      }
      out += ch;
      pos += 1;
    }
    throw new Error(`Unterminated string at line ${lineNumber}`);
  }

  function parseLiteralString() {
    pos += 1;
    const start = pos;
    while (pos < s.length && s[pos] !== "'") {
      pos += 1;
    }
    if (pos >= s.length) {
      throw new Error(`Unterminated literal string at line ${lineNumber}`);
    }
    const out = s.slice(start, pos);
    pos += 1;
    return out;
  }

  function parseArray() {
    pos += 1;
    const items = [];
    skipWs();
    while (pos < s.length && s[pos] !== "]") {
      items.push(parseValue());
      skipWs();
      if (pos < s.length && s[pos] === ",") {
        pos += 1;
        skipWs();
      } else if (pos < s.length && s[pos] !== "]") {
        throw new Error(`Expected ',' or ']' in array at line ${lineNumber}`);
      }
    }
    if (pos >= s.length || s[pos] !== "]") {
      throw new Error(`Unterminated array at line ${lineNumber}`);
    }
    pos += 1;
    return items;
  }

  function parseInlineTable() {
    pos += 1;
    const obj = {};
    skipWs();
    while (pos < s.length && s[pos] !== "}") {
      let key;
      if (s[pos] === '"') {
        key = parseBasicString();
      } else if (s[pos] === "'") {
        key = parseLiteralString();
      } else {
        const start = pos;
        while (pos < s.length && /[A-Za-z0-9_-]/.test(s[pos])) pos += 1;
        key = s.slice(start, pos);
      }
      if (!key) {
        throw new Error(`Expected key in inline table at line ${lineNumber}`);
      }
      skipWs();
      if (s[pos] !== "=") {
        throw new Error(`Expected '=' in inline table at line ${lineNumber}`);
      }
      pos += 1;
      skipWs();
      obj[key] = parseValue();
      skipWs();
      if (pos < s.length && s[pos] === ",") {
        pos += 1;
        skipWs();
      } else if (pos < s.length && s[pos] !== "}") {
        throw new Error(`Expected ',' or '}' in inline table at line ${lineNumber}`);
      }
    }
    if (pos >= s.length || s[pos] !== "}") {
      throw new Error(`Unterminated inline table at line ${lineNumber}`);
    }
    pos += 1;
    return obj;
  }

  function parseValue() {
    skipWs();
    if (pos >= s.length) {
      throw new Error(`Unexpected end of value at line ${lineNumber}`);
    }
    const ch = s[pos];
    if (ch === '"') return parseBasicString();
    if (ch === "'") return parseLiteralString();
    if (ch === "[") return parseArray();
    if (ch === "{") return parseInlineTable();

    const start = pos;
    while (pos < s.length && !/[\s,\}\]]/.test(s[pos])) {
      pos += 1;
    }
    const token = s.slice(start, pos);
    if (token === "true") return true;
    if (token === "false") return false;
    if (/^[+-]?\d+(?:_\d+)*(?:\.\d+(?:_\d+)*)?$/.test(token)) {
      return Number(token.replace(/_/g, ""));
    }
    throw new Error(`Unsupported TOML value "${token}" at line ${lineNumber}`);
  }

  const value = parseValue();
  skipWs();
  if (pos < s.length) {
    throw new Error(`Unexpected trailing tokens "${s.slice(pos)}" at line ${lineNumber}`);
  }
  return value;
}

/**
 * Zero-dependency TOML subset parser tailored for ccc.toml.
 * @param {string} content
 * @returns {Record<string, any>}
 */
export function parseToml(content) {
  const root = {};
  let currentTarget = root;
  const lines = content.replace(/\r\n?/g, "\n").split("\n");

  let i = 0;
  while (i < lines.length) {
    const lineNumber = i + 1;
    const stripped = stripTomlComment(lines[i]).trim();
    i += 1;

    if (!stripped) continue;

    if (stripped.startsWith("[") && stripped.endsWith("]") && !stripped.startsWith("[[")) {
      const headerContent = stripped.slice(1, -1);
      const pathParts = parseTablePath(headerContent, lineNumber);
      let cursor = root;
      for (const part of pathParts) {
        if (typeof cursor[part] !== "object" || cursor[part] === null || Array.isArray(cursor[part])) {
          cursor[part] = {};
        }
        cursor = cursor[part];
      }
      currentTarget = cursor;
      continue;
    }

    const kv = splitKeyValue(stripped);
    if (!kv) {
      throw new Error(`Invalid TOML syntax at line ${lineNumber}: "${stripped}"`);
    }

    let valueStr = kv.valueStr;
    let depth = bracketDelta(valueStr);

    while (depth > 0 && i < lines.length) {
      const nextPart = stripTomlComment(lines[i]).trim();
      i += 1;
      if (nextPart) {
        valueStr += `\n${nextPart}`;
        depth += bracketDelta(nextPart);
      }
    }

    if (depth !== 0) {
      throw new Error(`Unbalanced brackets starting at line ${lineNumber}`);
    }

    currentTarget[kv.key] = parseTomlValue(valueStr, lineNumber);
  }

  return root;
}

/**
 * Locate ccc.toml or .ccc.toml by walking upward from cwd (stopping at git root or fs root).
 * @param {string} startDir
 * @returns {string | null}
 */
export function findConfigFile(startDir) {
  let dir = path.resolve(startDir);

  while (true) {
    for (const candidate of ["ccc.toml", ".ccc.toml"]) {
      const full = path.join(dir, candidate);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        return full;
      }
    }

    if (fs.existsSync(path.join(dir, ".git"))) {
      return null;
    }

    const parent = path.dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
}

/**
 * Merge parsed TOML data onto default configuration and compute effective rules/types.
 * @param {Record<string, any>} rawToml
 * @param {string | null} configPath
 * @returns {object}
 */
export function mergeConfig(rawToml = {}, configPath = null) {
  const cfg = createDefaultConfig();
  cfg.configPath = configPath;

  if (rawToml.general && typeof rawToml.general === "object") {
    if (Array.isArray(rawToml.general.ignore_patterns)) {
      cfg.general.ignore_patterns = rawToml.general.ignore_patterns.map(String);
    }
    if (typeof rawToml.general.relaxed_types === "boolean") {
      cfg.general.relaxed_types = rawToml.general.relaxed_types;
    }
  }

  if (rawToml.types && typeof rawToml.types === "object") {
    if (Array.isArray(rawToml.types.priority)) {
      cfg.types.priority = rawToml.types.priority.map(String);
    }
  }

  if (rawToml.type_extensions && typeof rawToml.type_extensions === "object") {
    for (const [name, def] of Object.entries(rawToml.type_extensions)) {
      if (def && typeof def === "object") {
        const preset = BUILTIN_TYPE_EXTENSION_PRESETS[name] || {};
        cfg.type_extensions[name] = {
          enabled: def.enabled !== false,
          description:
            typeof def.description === "string"
              ? def.description
              : preset.description || `Custom type '${name}'`,
          changelog_section:
            typeof def.changelog_section === "string"
              ? def.changelog_section
              : preset.changelog_section || "none",
          semver_bump:
            typeof def.semver_bump === "string"
              ? def.semver_bump
              : preset.semver_bump || "none",
        };
      }
    }
  }

  let userSetTypeEnum = false;
  if (rawToml.rules && typeof rawToml.rules === "object") {
    for (const [rawKey, value] of Object.entries(rawToml.rules)) {
      const ruleName = normalizeRuleName(rawKey);
      if (Array.isArray(value)) {
        cfg.rules[ruleName] = structuredClone(value);
        if (ruleName === "type-enum") {
          userSetTypeEnum = true;
        }
      }
    }
  }

  const enabledExtensions = Object.entries(cfg.type_extensions)
    .filter(([, def]) => def.enabled !== false)
    .map(([name]) => name);

  const effectiveTypes = Array.from(
    new Set([...cfg.types.priority, ...enabledExtensions]),
  );

  if (!userSetTypeEnum) {
    const level = cfg.general.relaxed_types ? 1 : 2;
    cfg.rules["type-enum"] = [level, "always", effectiveTypes];
  } else if (cfg.rules["type-enum"][2] === null || cfg.rules["type-enum"][2] === undefined) {
    cfg.rules["type-enum"][2] = effectiveTypes;
  }

  // Merge [changelog] and [changelog.rules]
  if (rawToml.changelog && typeof rawToml.changelog === "object") {
    const rawCl = rawToml.changelog;
    if (typeof rawCl.file === "string" && rawCl.file.trim()) {
      cfg.changelog.file = rawCl.file.trim();
    }
    if (typeof rawCl.require_timestamps === "boolean") {
      cfg.changelog.require_timestamps = rawCl.require_timestamps;
    }
    if (typeof rawCl.strict_conventional_commits === "boolean") {
      cfg.changelog.strict_conventional_commits = rawCl.strict_conventional_commits;
    }
    if (Array.isArray(rawCl.allowed_terms)) {
      cfg.changelog.allowed_terms = rawCl.allowed_terms.map(String);
    }

    const explicitChangelogRules = new Set();
    if (rawCl.rules && typeof rawCl.rules === "object") {
      for (const [rawKey, value] of Object.entries(rawCl.rules)) {
        const ruleName = normalizeRuleName(rawKey);
        if (Array.isArray(value)) {
          cfg.changelog.rules[ruleName] = structuredClone(value);
          explicitChangelogRules.add(ruleName);
        }
      }
    }

    if (!explicitChangelogRules.has("entry-timestamp-format")) {
      cfg.changelog.rules["entry-timestamp-format"] = [
        cfg.changelog.require_timestamps ? 2 : 0,
        "always",
      ];
    }
    if (
      cfg.changelog.strict_conventional_commits &&
      !explicitChangelogRules.has("commits-strict-conventional")
    ) {
      cfg.changelog.rules["commits-strict-conventional"] = [2, "always"];
    }
  }

  return cfg;
}

/**
 * Load effective configuration from an explicit path, auto-discovered ccc.toml, or defaults.
 * @param {{ cwd?: string, configPath?: string | null }} [options]
 * @returns {object}
 */
export function loadConfig(options = {}) {
  const cwd = options.cwd || process.cwd();
  const explicitPath = options.configPath || null;

  if (explicitPath) {
    const resolved = path.resolve(cwd, explicitPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Config file not found: ${resolved}`);
    }
    const content = fs.readFileSync(resolved, "utf8");
    return mergeConfig(parseToml(content), resolved);
  }

  const discovered = findConfigFile(cwd);
  if (!discovered) {
    return mergeConfig({}, null);
  }

  const content = fs.readFileSync(discovered, "utf8");
  return mergeConfig(parseToml(content), discovered);
}

/**
 * Build the combined metadata catalog for all enabled types (priority + enabled extensions).
 * @param {object} config
 */
export function getTypeCatalog(config) {
  const catalog = {};

  for (const name of config.types.priority) {
    const def = DEFAULT_PRIORITY_TYPE_DEFS[name] || {
      description: `Commit type '${name}'`,
      changelog_section: "none",
      semver_bump: "none",
    };
    catalog[name] = {
      ...def,
      source: "priority",
    };
  }

  for (const [name, def] of Object.entries(config.type_extensions || {})) {
    if (def && def.enabled !== false) {
      catalog[name] = {
        description: def.description,
        changelog_section: def.changelog_section,
        semver_bump: def.semver_bump,
        source: "extension",
      };
    }
  }

  return catalog;
}
