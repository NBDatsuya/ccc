import {
  BUILTIN_TYPE_EXTENSION_PRESETS,
  createDefaultConfig,
  mergeConfig,
} from "./shared/config.mjs";
import { matchIgnorePattern, PARSE_META, parseCommit } from "./shared/parser.mjs";

const URL_RE = /https?:\/\/\S+/i;
const TRAILER_LINE_RE = /^(BREAKING CHANGE|[A-Za-z][A-Za-z0-9-]*)(: | #)/;
const HAS_CASED_LETTER_RE = /\p{Lu}|\p{Ll}/u;

export const SUPPORTED_CASES = Object.freeze([
  "lower-case",
  "upper-case",
  "sentence-case",
  "start-case",
  "pascal-case",
  "camel-case",
  "kebab-case",
  "snake-case",
]);

/**
 * Determine whether a string conforms to a named casing style.
 * Strings without cased letters (e.g. CJK or numbers) return null so callers
 * can skip case checks rather than falsely failing non-Latin text.
 * @param {string} value
 * @param {string} caseName
 * @returns {boolean | null}
 */
export function matchesCase(value, caseName) {
  const str = String(value ?? "").trim();
  if (!str || !HAS_CASED_LETTER_RE.test(str)) {
    return null;
  }

  switch (caseName) {
    case "lower-case":
      return str === str.toLowerCase();

    case "upper-case":
      return str === str.toUpperCase();

    case "pascal-case":
      return (
        /^\p{Lu}[\p{L}\p{N}]*$/u.test(str) &&
        (str.length === 1 || str !== str.toUpperCase())
      );

    case "camel-case":
      return /^\p{Ll}[\p{L}\p{N}]*$/u.test(str);

    case "kebab-case":
      return /^[\p{Ll}\p{N}]+(?:-[\p{Ll}\p{N}]+)*$/u.test(str);

    case "snake-case":
      return /^[\p{Ll}\p{N}]+(?:_[\p{Ll}\p{N}]+)*$/u.test(str);

    case "start-case": {
      const words = str.split(/\s+/).filter(Boolean);
      const letterWords = words.filter((w) => HAS_CASED_LETTER_RE.test(w));
      if (letterWords.length === 0) return null;
      return letterWords.every((w) => /^\p{Lu}/u.test(w));
    }

    case "sentence-case": {
      if (!/^\p{Lu}/u.test(str)) return false;
      if (str.length > 1 && str === str.toUpperCase()) return false;
      const words = str.split(/\s+/).filter(Boolean);
      if (words.length === 1) {
        // Distinguish `Add` (sentence-case) from `UserProfile` (pascal-case).
        const rest = str.slice(1);
        return rest === rest.toLowerCase();
      }
      return true;
    }

    default:
      return null;
  }
}

/**
 * Compute Levenshtein edit distance between two short strings for typo hints.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
    }
  }
  return dp[m][n];
}

/**
 * Find the closest candidate string within edit distance 2.
 * @param {string} input
 * @param {string[]} candidates
 * @returns {string | null}
 */
function findClosest(input, candidates) {
  const lower = input.toLowerCase();
  let best = null;
  let bestDist = 3;

  for (const cand of candidates) {
    const dist = levenshtein(lower, cand.toLowerCase());
    if (dist < bestDist) {
      bestDist = dist;
      best = cand;
    }
  }
  return best;
}

/**
 * Extract tuple `[level, applicable, value]` safely from config.
 * @param {object} config
 * @param {string} name
 * @returns {{ level: number, applicable: "always" | "never", value: any }}
 */
function getRule(config, name) {
  const tuple = config.rules?.[name];
  if (!Array.isArray(tuple) || tuple.length < 2) {
    return { level: 0, applicable: "always", value: undefined };
  }
  return {
    level: Number(tuple[0]) || 0,
    applicable: tuple[1] === "never" ? "never" : "always",
    value: tuple[2],
  };
}

/**
 * Evaluate a case rule against a string for either single case name or list of case names.
 * @param {string} text
 * @param {"always" | "never"} applicable
 * @param {string | string[]} expected
 * @returns {{ pass: boolean, matchedCase: string | null }}
 */
function evaluateCase(text, applicable, expected) {
  const caseList = Array.isArray(expected) ? expected : [expected];
  if (caseList.length === 0) {
    return { pass: true, matchedCase: null };
  }

  let anyApplicable = false;
  let matched = null;

  for (const caseName of caseList) {
    const res = matchesCase(text, caseName);
    if (res === null) continue;
    anyApplicable = true;
    if (res === true) {
      matched = caseName;
      break;
    }
  }

  // Non-cased scripts (e.g. CJK) are not penalized by Latin casing rules.
  if (!anyApplicable) {
    return { pass: true, matchedCase: null };
  }

  if (applicable === "always") {
    return { pass: matched !== null, matchedCase: matched };
  }
  return { pass: matched === null, matchedCase: matched };
}

/**
 * Lint a raw commit message against the configured rule set.
 * @param {string} raw
 * @param {object} [userConfig]
 * @returns {{
 *   valid: boolean,
 *   ignored: boolean,
 *   matchedIgnorePattern: string | null,
 *   errors: Array<{ rule: string, level: number, message: string, line?: number, hint?: string }>,
 *   warnings: Array<{ rule: string, level: number, message: string, line?: number, hint?: string }>,
 *   parsed: object | null,
 * }}
 */
export function lintCommit(raw, userConfig = null) {
  const config = userConfig || mergeConfig({}, null) || createDefaultConfig();
  const parsed = parseCommit(raw);
  const meta = parsed[PARSE_META] || {
    bodyStartLine: null,
    bodyEndLine: null,
    footerStartLine: null,
    hasBlankAfterHeader: true,
    hasBlankBeforeFooter: true,
    breakingFooterTypos: [],
    bangSyntaxIssue: null,
  };

  const errors = [];
  const warnings = [];

  function report(level, rule, message, extra = {}) {
    if (level <= 0) return;
    const diag = { rule, level, message, ...extra };
    if (level >= 2) {
      errors.push(diag);
    } else {
      warnings.push(diag);
    }
  }

  if (!parsed.header || parsed.lines.length === 0) {
    report(2, "message-empty", "Commit message is empty", { line: 1 });
    return {
      valid: false,
      ignored: false,
      matchedIgnorePattern: null,
      errors,
      warnings,
      parsed,
    };
  }

  const ignoreCheck = matchIgnorePattern(
    parsed.header,
    config.general?.ignore_patterns || [],
  );
  if (ignoreCheck.ignored) {
    return {
      valid: true,
      ignored: true,
      matchedIgnorePattern: ignoreCheck.matchedPattern,
      errors: [],
      warnings: [],
      parsed,
    };
  }

  // Low-level header syntax anomalies detected by parser.
  for (const issue of parsed.syntaxIssues) {
    report(2, "header-syntax", issue, { line: 1 });
  }

  // =========================================================================
  // A. Type & Scope Rules
  // =========================================================================

  // 1. type-empty
  {
    const { level, applicable } = getRule(config, "type-empty");
    if (level > 0) {
      const isEmpty = !parsed.type || parsed.type.trim() === "";
      const failed = applicable === "never" ? isEmpty : !isEmpty;
      if (failed) {
        report(
          level,
          "type-empty",
          applicable === "never"
            ? "Commit type must not be empty"
            : "Commit type must be empty",
          { line: 1 },
        );
      }
    }
  }

  // 2. type-enum
  {
    const { level, applicable, value } = getRule(config, "type-enum");
    if (level > 0 && parsed.type && Array.isArray(value) && value.length > 0) {
      const inList = value.includes(parsed.type);
      const failed = applicable === "always" ? !inList : inList;
      if (failed) {
        const lowerType = parsed.type.toLowerCase();
        let hint = `Allowed types: ${value.join(", ")}`;
        if (
          applicable === "always" &&
          Object.prototype.hasOwnProperty.call(BUILTIN_TYPE_EXTENSION_PRESETS, lowerType)
        ) {
          hint = `'${lowerType}' is a built-in extension preset; enable [type_extensions.${lowerType}] in ccc.toml`;
        } else if (applicable === "always") {
          const closest = findClosest(parsed.type, [
            ...value,
            ...Object.keys(BUILTIN_TYPE_EXTENSION_PRESETS),
          ]);
          if (closest && closest !== parsed.type) {
            hint = `Did you mean '${closest}'? Allowed types: ${value.join(", ")}`;
          }
        }
        report(
          level,
          "type-enum",
          applicable === "always"
            ? `Type '${parsed.type}' is not in the allowed type list`
            : `Type '${parsed.type}' is disallowed`,
          { line: 1, hint },
        );
      }
    }
  }

  // 3. type-case
  {
    const { level, applicable, value } = getRule(config, "type-case");
    if (level > 0 && parsed.type && value) {
      const { pass } = evaluateCase(parsed.type, applicable, value);
      if (!pass) {
        const expected = Array.isArray(value) ? value.join(", ") : value;
        report(
          level,
          "type-case",
          applicable === "always"
            ? `Type '${parsed.type}' must be ${expected}`
            : `Type '${parsed.type}' must not be ${expected}`,
          { line: 1 },
        );
      }
    }
  }

  // 4. type-min-length / type-max-length
  {
    const minRule = getRule(config, "type-min-length");
    if (minRule.level > 0 && parsed.type && typeof minRule.value === "number" && minRule.value > 0) {
      const ok = parsed.type.length >= minRule.value;
      if ((minRule.applicable === "always" && !ok) || (minRule.applicable === "never" && ok)) {
        report(
          minRule.level,
          "type-min-length",
          `Type '${parsed.type}' length (${parsed.type.length}) must be >= ${minRule.value}`,
          { line: 1 },
        );
      }
    }

    const maxRule = getRule(config, "type-max-length");
    if (maxRule.level > 0 && parsed.type && typeof maxRule.value === "number" && maxRule.value > 0) {
      const ok = parsed.type.length <= maxRule.value;
      if ((maxRule.applicable === "always" && !ok) || (maxRule.applicable === "never" && ok)) {
        report(
          maxRule.level,
          "type-max-length",
          `Type '${parsed.type}' length (${parsed.type.length}) must be <= ${maxRule.value}`,
          { line: 1 },
        );
      }
    }
  }

  // 5. scope-empty
  {
    const { level, applicable } = getRule(config, "scope-empty");
    if (level > 0) {
      const isEmpty = parsed.scope === null || parsed.scope.trim() === "";
      const failed = applicable === "never" ? isEmpty : !isEmpty;
      if (failed) {
        report(
          level,
          "scope-empty",
          applicable === "never"
            ? "Commit scope must not be empty"
            : "Commit scope must be omitted",
          { line: 1 },
        );
      }
    }
  }

  // 6. scope-enum
  {
    const { level, applicable, value } = getRule(config, "scope-enum");
    if (level > 0 && parsed.scope && Array.isArray(value) && value.length > 0) {
      const inList = value.includes(parsed.scope);
      const failed = applicable === "always" ? !inList : inList;
      if (failed) {
        report(
          level,
          "scope-enum",
          applicable === "always"
            ? `Scope '${parsed.scope}' must be one of: ${value.join(", ")}`
            : `Scope '${parsed.scope}' is disallowed`,
          { line: 1 },
        );
      }
    }
  }

  // 7. scope-case
  {
    const { level, applicable, value } = getRule(config, "scope-case");
    if (level > 0 && parsed.scope && value) {
      const { pass } = evaluateCase(parsed.scope, applicable, value);
      if (!pass) {
        const expected = Array.isArray(value) ? value.join(", ") : value;
        report(
          level,
          "scope-case",
          applicable === "always"
            ? `Scope '${parsed.scope}' must be ${expected}`
            : `Scope '${parsed.scope}' must not be ${expected}`,
          { line: 1 },
        );
      }
    }
  }

  // 8. scope-min-length / scope-max-length
  {
    const minRule = getRule(config, "scope-min-length");
    if (minRule.level > 0 && parsed.scope && typeof minRule.value === "number" && minRule.value > 0) {
      const ok = parsed.scope.length >= minRule.value;
      if ((minRule.applicable === "always" && !ok) || (minRule.applicable === "never" && ok)) {
        report(
          minRule.level,
          "scope-min-length",
          `Scope '${parsed.scope}' length (${parsed.scope.length}) must be >= ${minRule.value}`,
          { line: 1 },
        );
      }
    }

    const maxRule = getRule(config, "scope-max-length");
    if (maxRule.level > 0 && parsed.scope && typeof maxRule.value === "number" && maxRule.value > 0) {
      const ok = parsed.scope.length <= maxRule.value;
      if ((maxRule.applicable === "always" && !ok) || (maxRule.applicable === "never" && ok)) {
        report(
          maxRule.level,
          "scope-max-length",
          `Scope '${parsed.scope}' length (${parsed.scope.length}) must be <= ${maxRule.value}`,
          { line: 1 },
        );
      }
    }
  }

  // =========================================================================
  // B. Header & Subject Rules
  // =========================================================================

  // 9. header-max-length
  {
    const { level, applicable, value } = getRule(config, "header-max-length");
    if (level > 0 && typeof value === "number" && value > 0) {
      const ok = parsed.header.length <= value;
      if ((applicable === "always" && !ok) || (applicable === "never" && ok)) {
        report(
          level,
          "header-max-length",
          `Header must not exceed ${value} characters (current length: ${parsed.header.length})`,
          { line: 1 },
        );
      }
    }
  }

  // 10. header-min-length
  {
    const { level, applicable, value } = getRule(config, "header-min-length");
    if (level > 0 && typeof value === "number" && value > 0) {
      const ok = parsed.header.length >= value;
      if ((applicable === "always" && !ok) || (applicable === "never" && ok)) {
        report(
          level,
          "header-min-length",
          `Header must be at least ${value} characters (current length: ${parsed.header.length})`,
          { line: 1 },
        );
      }
    }
  }

  // 11. header-trim (gitlint T2)
  {
    const { level, applicable } = getRule(config, "header-trim");
    if (level > 0) {
      const isTrimmed = parsed.header === parsed.header.trim();
      const failed = applicable === "always" ? !isTrimmed : isTrimmed;
      if (failed) {
        report(
          level,
          "header-trim",
          "Header must not have leading or trailing whitespace",
          { line: 1 },
        );
      }
    }
  }

  // 12. subject-empty
  {
    const { level, applicable } = getRule(config, "subject-empty");
    if (level > 0) {
      const isEmpty = parsed.subject === null || parsed.subject.trim() === "";
      const failed = applicable === "never" ? isEmpty : !isEmpty;
      if (failed) {
        report(
          level,
          "subject-empty",
          applicable === "never"
            ? "Subject description must not be empty"
            : "Subject description must be empty",
          { line: 1 },
        );
      }
    }
  }

  const trimmedSubject = parsed.subject !== null ? parsed.subject.trim() : "";

  // 13. subject-case
  {
    const { level, applicable, value } = getRule(config, "subject-case");
    if (level > 0 && trimmedSubject && value) {
      const { pass, matchedCase } = evaluateCase(trimmedSubject, applicable, value);
      if (!pass) {
        const expected = Array.isArray(value) ? value.join(", ") : value;
        report(
          level,
          "subject-case",
          applicable === "always"
            ? `Subject must be in ${expected}`
            : `Subject must not be in ${matchedCase || expected}`,
          { line: 1 },
        );
      }
    }
  }

  // 14. subject-full-stop
  {
    const { level, applicable, value } = getRule(config, "subject-full-stop");
    if (level > 0 && trimmedSubject) {
      const stopChar = typeof value === "string" && value.length > 0 ? value : ".";
      const endsWithStop = trimmedSubject.endsWith(stopChar);
      const failed = applicable === "never" ? endsWithStop : !endsWithStop;
      if (failed) {
        report(
          level,
          "subject-full-stop",
          applicable === "never"
            ? `Subject must not end with '${stopChar}'`
            : `Subject must end with '${stopChar}'`,
          { line: 1 },
        );
      }
    }
  }

  // 15. subject-trailing-punctuation (gitlint T3)
  {
    const { level, applicable, value } = getRule(config, "subject-trailing-punctuation");
    if (level > 0 && trimmedSubject && Array.isArray(value) && value.length > 0) {
      const matchedPunct = value.find((ch) => trimmedSubject.endsWith(String(ch)));
      const failed = applicable === "never" ? Boolean(matchedPunct) : !matchedPunct;
      if (failed) {
        report(
          level,
          "subject-trailing-punctuation",
          applicable === "never"
            ? `Subject must not end with trailing punctuation ('${matchedPunct}')`
            : `Subject must end with one of: ${value.join(" ")}`,
          { line: 1 },
        );
      }
    }
  }

  // 16. subject-max-length / subject-min-length
  {
    const maxRule = getRule(config, "subject-max-length");
    if (maxRule.level > 0 && trimmedSubject && typeof maxRule.value === "number" && maxRule.value > 0) {
      const ok = trimmedSubject.length <= maxRule.value;
      if ((maxRule.applicable === "always" && !ok) || (maxRule.applicable === "never" && ok)) {
        report(
          maxRule.level,
          "subject-max-length",
          `Subject length (${trimmedSubject.length}) must be <= ${maxRule.value}`,
          { line: 1 },
        );
      }
    }

    const minRule = getRule(config, "subject-min-length");
    if (minRule.level > 0 && trimmedSubject && typeof minRule.value === "number" && minRule.value > 0) {
      const ok = trimmedSubject.length >= minRule.value;
      if ((minRule.applicable === "always" && !ok) || (minRule.applicable === "never" && ok)) {
        report(
          minRule.level,
          "subject-min-length",
          `Subject length (${trimmedSubject.length}) must be >= ${minRule.value}`,
          { line: 1 },
        );
      }
    }
  }

  // =========================================================================
  // C. Body & Typography Rules
  // =========================================================================

  // 17. body-leading-blank (commitlint & gitlint B4)
  {
    const { level, applicable } = getRule(config, "body-leading-blank");
    if (level > 0 && parsed.body !== null) {
      const failed =
        applicable === "always" ? !meta.hasBlankAfterHeader : meta.hasBlankAfterHeader;
      if (failed) {
        report(
          level,
          "body-leading-blank",
          applicable === "always"
            ? "Body must have a leading blank line after the header"
            : "Body must not have a leading blank line",
          { line: 2 },
        );
      }
    }
  }

  // 18. body-max-line-length (URLs and trailers exempt)
  {
    const { level, applicable, value } = getRule(config, "body-max-line-length");
    if (level > 0 && parsed.body !== null && typeof value === "number" && value > 0) {
      const bodyLines = parsed.body.split("\n");
      const baseLine = meta.bodyStartLine || 3;
      for (let i = 0; i < bodyLines.length; i += 1) {
        const line = bodyLines[i];
        if (URL_RE.test(line) || TRAILER_LINE_RE.test(line)) {
          continue;
        }
        const ok = line.length <= value;
        if ((applicable === "always" && !ok) || (applicable === "never" && ok)) {
          report(
            level,
            "body-max-line-length",
            `Body line ${baseLine + i} exceeds ${value} characters (current length: ${line.length})`,
            { line: baseLine + i },
          );
        }
      }
    }
  }

  // 19. body-min-length (gitlint B5)
  {
    const { level, applicable, value } = getRule(config, "body-min-length");
    if (level > 0 && parsed.body !== null && typeof value === "number" && value > 0) {
      const len = parsed.body.trim().length;
      const ok = len >= value;
      if ((applicable === "always" && !ok) || (applicable === "never" && ok)) {
        report(
          level,
          "body-min-length",
          `Body is too short (${len} chars; minimum is ${value})`,
          { line: meta.bodyStartLine || 3 },
        );
      }
    }
  }

  // 20. body-empty (gitlint B6)
  {
    const { level, applicable } = getRule(config, "body-empty");
    if (level > 0) {
      const isEmpty = parsed.body === null || parsed.body.trim() === "";
      const failed = applicable === "never" ? isEmpty : !isEmpty;
      if (failed) {
        report(
          level,
          "body-empty",
          applicable === "never"
            ? "Commit body must not be empty"
            : "Commit body must be empty",
          { line: 2 },
        );
      }
    }
  }

  // 21. body-trailing-whitespace (gitlint B2)
  {
    const { level, applicable } = getRule(config, "body-trailing-whitespace");
    if (level > 0 && parsed.body !== null) {
      const bodyLines = parsed.body.split("\n");
      const baseLine = meta.bodyStartLine || 3;
      for (let i = 0; i < bodyLines.length; i += 1) {
        const hasTrailing = /[ \t]+$/.test(bodyLines[i]);
        const failed = applicable === "never" ? hasTrailing : !hasTrailing;
        if (failed) {
          report(
            level,
            "body-trailing-whitespace",
            `Body line ${baseLine + i} contains trailing whitespace`,
            { line: baseLine + i },
          );
        }
      }
    }
  }

  // 22. body-hard-tab (gitlint B3)
  {
    const { level, applicable } = getRule(config, "body-hard-tab");
    if (level > 0 && parsed.body !== null) {
      const bodyLines = parsed.body.split("\n");
      const baseLine = meta.bodyStartLine || 3;
      for (let i = 0; i < bodyLines.length; i += 1) {
        const hasTab = bodyLines[i].includes("\t");
        const failed = applicable === "never" ? hasTab : !hasTab;
        if (failed) {
          report(
            level,
            "body-hard-tab",
            `Body line ${baseLine + i} contains a hard tab character (\\t)`,
            { line: baseLine + i },
          );
        }
      }
    }
  }

  // 23. body-case
  {
    const { level, applicable, value } = getRule(config, "body-case");
    if (level > 0 && parsed.body !== null && value) {
      const firstBodyLine = parsed.body
        .split("\n")
        .map((l) => l.trim())
        .find(Boolean);
      if (firstBodyLine) {
        const { pass, matchedCase } = evaluateCase(firstBodyLine, applicable, value);
        if (!pass) {
          const expected = Array.isArray(value) ? value.join(", ") : value;
          report(
            level,
            "body-case",
            applicable === "always"
              ? `Body must start in ${expected}`
              : `Body must not be in ${matchedCase || expected}`,
            { line: meta.bodyStartLine || 3 },
          );
        }
      }
    }
  }

  // =========================================================================
  // D. Footer & Breaking Change Rules
  // =========================================================================

  // 24. footer-leading-blank
  {
    const { level, applicable } = getRule(config, "footer-leading-blank");
    if (level > 0 && parsed.footers.length > 0) {
      const failed =
        applicable === "always" ? !meta.hasBlankBeforeFooter : meta.hasBlankBeforeFooter;
      if (failed) {
        report(
          level,
          "footer-leading-blank",
          applicable === "always"
            ? "Footer section must have a leading blank line"
            : "Footer section must not have a leading blank line",
          { line: meta.footerStartLine || parsed.footers[0].lineNumber },
        );
      }
    }
  }

  // 25. footer-max-line-length (URLs exempt)
  {
    const { level, applicable, value } = getRule(config, "footer-max-line-length");
    if (level > 0 && parsed.footers.length > 0 && typeof value === "number" && value > 0) {
      for (const footer of parsed.footers) {
        const footerLines = footer.raw.split("\n");
        for (let i = 0; i < footerLines.length; i += 1) {
          const line = footerLines[i];
          if (URL_RE.test(line)) continue;
          const ok = line.length <= value;
          if ((applicable === "always" && !ok) || (applicable === "never" && ok)) {
            report(
              level,
              "footer-max-line-length",
              `Footer line ${footer.lineNumber + i} exceeds ${value} characters (current length: ${line.length})`,
              { line: footer.lineNumber + i },
            );
          }
        }
      }
    }
  }

  // 26. breaking-change-valid-syntax
  {
    const { level } = getRule(config, "breaking-change-valid-syntax");
    if (level > 0) {
      if (meta.bangSyntaxIssue) {
        report(level, "breaking-change-valid-syntax", meta.bangSyntaxIssue, { line: 1 });
      }

      for (const footer of parsed.footers) {
        if (footer.token === "BREAKING CHANGE" || footer.token === "BREAKING-CHANGE") {
          if (!footer.value || footer.value.trim() === "") {
            report(
              level,
              "breaking-change-valid-syntax",
              `'${footer.token}:' footer must include a non-empty description`,
              { line: footer.lineNumber },
            );
          }
        }
      }

      for (const typo of meta.breakingFooterTypos || []) {
        report(level, "breaking-change-valid-syntax", typo.reason, {
          line: typo.lineNumber,
        });
      }
    }
  }

  // 27. breaking-change-require-footer
  {
    const { level, applicable } = getRule(config, "breaking-change-require-footer");
    if (level > 0 && parsed.hasBang) {
      const hasBreakingFooter = parsed.footers.some(
        (f) => f.token === "BREAKING CHANGE" || f.token === "BREAKING-CHANGE",
      );
      const failed = applicable === "always" ? !hasBreakingFooter : hasBreakingFooter;
      if (failed) {
        report(
          level,
          "breaking-change-require-footer",
          applicable === "always"
            ? "Breaking change '!' in header must also include a 'BREAKING CHANGE:' footer"
            : "Breaking change '!' in header must not duplicate a 'BREAKING CHANGE:' footer",
          { line: 1 },
        );
      }
    }
  }

  // =========================================================================
  // E. Custom Regex Rules
  // =========================================================================

  // 28. header-match-pattern
  {
    const { level, applicable, value } = getRule(config, "header-match-pattern");
    if (level > 0 && typeof value === "string" && value.length > 0) {
      try {
        const re = new RegExp(value, "u");
        const matched = re.test(parsed.header);
        const failed = applicable === "always" ? !matched : matched;
        if (failed) {
          report(
            level,
            "header-match-pattern",
            applicable === "always"
              ? `Header must match custom pattern /${value}/`
              : `Header must not match custom pattern /${value}/`,
            { line: 1 },
          );
        }
      } catch (err) {
        report(2, "header-match-pattern", `Invalid regex pattern '${value}': ${err.message}`, {
          line: 1,
        });
      }
    }
  }

  // 29. body-match-pattern
  {
    const { level, applicable, value } = getRule(config, "body-match-pattern");
    if (level > 0 && typeof value === "string" && value.length > 0) {
      try {
        const re = new RegExp(value, "u");
        const text = parsed.body ?? "";
        const matched = re.test(text);
        const failed = applicable === "always" ? !matched : matched;
        if (failed) {
          report(
            level,
            "body-match-pattern",
            applicable === "always"
              ? `Body must match custom pattern /${value}/`
              : `Body must not match custom pattern /${value}/`,
            { line: meta.bodyStartLine || 2 },
          );
        }
      } catch (err) {
        report(2, "body-match-pattern", `Invalid regex pattern '${value}': ${err.message}`, {
          line: 2,
        });
      }
    }
  }

  return {
    valid: errors.length === 0,
    ignored: false,
    matchedIgnorePattern: null,
    errors,
    warnings,
    parsed,
  };
}

/**
 * Format lint diagnostics into concise, human-readable text output.
 * @param {ReturnType<typeof lintCommit>} result
 * @returns {string}
 */
export function formatDiagnosticsText(result) {
  if (result.ignored) {
    return `PASS (ignored by pattern: ${result.matchedIgnorePattern})`;
  }

  const lines = [];
  for (const err of result.errors) {
    const loc = err.line ? ` (line ${err.line})` : "";
    lines.push(`FAIL [${err.rule}]${loc}: ${err.message}`);
    if (err.hint) {
      lines.push(`  hint: ${err.hint}`);
    }
  }

  for (const warn of result.warnings) {
    const loc = warn.line ? ` (line ${warn.line})` : "";
    lines.push(`WARN [${warn.rule}]${loc}: ${warn.message}`);
    if (warn.hint) {
      lines.push(`  hint: ${warn.hint}`);
    }
  }

  if (lines.length === 0) {
    return "PASS: commit message is valid";
  }

  const summary = result.valid
    ? `PASS with ${result.warnings.length} warning(s)`
    : `FAIL: ${result.errors.length} error(s), ${result.warnings.length} warning(s)`;
  lines.push(summary);
  return lines.join("\n");
}
