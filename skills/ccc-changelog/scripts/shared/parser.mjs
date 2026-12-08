/**
 * Conventional Commits 1.0.0 + Git trailer + breaking-change AST parser.
 * Single source of truth in `shared/parser.mjs` — synced into consuming skills.
 */

export const PARSE_META = Symbol("ccc.parseMeta");

const SCISSORS_LINE_RE = /^# -+ >8 -+$/;
const FOOTER_TOKEN_RE = /^(BREAKING CHANGE|[A-Za-z][A-Za-z0-9-]*)(: | #)(.*)$/;
const EMPTY_BREAKING_FOOTER_RE = /^(BREAKING CHANGE|BREAKING-CHANGE):[ \t]*$/;
const STRICT_ATTACHED_FOOTER_RE =
  /^(BREAKING CHANGE|BREAKING-CHANGE|[A-Za-z]+-[A-Za-z0-9-]+|Refs|Fixes|Closes|Resolves|See)(: | #)(.*)$/;
const BREAKING_TYPO_RE =
  /^(breaking[\s_-]+changes?)([ \t]*:[ \t]*)(.*)$/i;

/**
 * Strip git `#` comments (and scissors diff section), normalize line endings,
 * and trim leading/trailing blank lines while preserving intra-line whitespace.
 * @param {string} raw
 * @returns {string[]}
 */
export function preprocessMessage(raw) {
  const normalized = String(raw ?? "").replace(/\r\n?/g, "\n");
  const rawLines = normalized.split("\n");
  const kept = [];

  for (const line of rawLines) {
    if (SCISSORS_LINE_RE.test(line)) {
      break;
    }
    if (line.startsWith("#")) {
      continue;
    }
    kept.push(line);
  }

  let start = 0;
  while (start < kept.length && kept[start].trim() === "") {
    start += 1;
  }

  let end = kept.length - 1;
  while (end >= start && kept[end].trim() === "") {
    end -= 1;
  }

  return start <= end ? kept.slice(start, end + 1) : [];
}

/**
 * Evaluate whether the commit header matches any configured ignore pattern.
 * @param {string} header
 * @param {string[]} ignorePatterns
 * @returns {{ ignored: boolean, matchedPattern: string | null }}
 */
export function matchIgnorePattern(header, ignorePatterns = []) {
  for (const pattern of ignorePatterns) {
    try {
      const regex = new RegExp(pattern);
      if (regex.test(header)) {
        return { ignored: true, matchedPattern: pattern };
      }
    } catch {
      // Ignore malformed patterns here; config validation can surface them if needed.
    }
  }
  return { ignored: false, matchedPattern: null };
}

/**
 * Parse the commit header into type, scope, hasBang, subject, and syntax diagnostics.
 * @param {string} headerLine
 */
function parseHeader(headerLine) {
  const trimmed = headerLine.trim();
  const syntaxIssues = [];
  let bangSyntaxIssue = null;

  if (!trimmed) {
    return {
      type: null,
      scope: null,
      hasBang: false,
      subject: null,
      syntaxIssues,
      bangSyntaxIssue,
    };
  }

  const colonIdx = trimmed.indexOf(":");
  if (colonIdx === -1) {
    return {
      type: null,
      scope: null,
      hasBang: false,
      subject: null,
      syntaxIssues: ["Header missing ':' separator (expected '<type>[optional (<scope>)][!]: <description>')"],
      bangSyntaxIssue: null,
    };
  }

  const prefixRaw = trimmed.slice(0, colonIdx);
  const afterColon = trimmed.slice(colonIdx + 1);

  let subject = null;
  if (afterColon.length === 0) {
    subject = "";
  } else if (afterColon[0] === " ") {
    subject = afterColon.slice(1);
  } else {
    syntaxIssues.push("Missing space after ':' in header");
    subject = afterColon;
  }

  if (prefixRaw.trim().length === 0) {
    return {
      type: null,
      scope: null,
      hasBang: false,
      subject,
      syntaxIssues,
      bangSyntaxIssue: null,
    };
  }

  let prefix = prefixRaw;
  if (/[ \t]+$/.test(prefix)) {
    syntaxIssues.push("Unexpected whitespace before ':' in header");
    prefix = prefix.trimEnd();
  }

  let hasBang = false;
  if (prefix.endsWith("!")) {
    hasBang = true;
    prefix = prefix.slice(0, -1);
    if (/[ \t]+$/.test(prefix)) {
      bangSyntaxIssue = "Unexpected whitespace before '!' in header (use '<type>!: <description>')";
      prefix = prefix.trimEnd();
    }
  }

  // Detect misplaced '!' before scope, e.g. `feat!(auth): desc`
  const bangBeforeScope = prefix.match(/^([^\s(!]+)!(\([^)]*\)?)$/);
  if (bangBeforeScope) {
    hasBang = true;
    bangSyntaxIssue =
      "Breaking change '!' must appear after scope and immediately before ':' (e.g. 'feat(scope)!: ...')";
    prefix = `${bangBeforeScope[1]}${bangBeforeScope[2]}`;
  }

  const openParen = prefix.indexOf("(");
  let type = null;
  let scope = null;

  if (openParen === -1) {
    if (prefix.includes(")")) {
      syntaxIssues.push("Unexpected ')' without matching '(' in header");
    }
    type = prefix.trim() || null;
  } else {
    const rawType = prefix.slice(0, openParen);
    if (/[ \t]+$/.test(rawType)) {
      syntaxIssues.push("Unexpected whitespace between type and '(' in header");
    }
    type = rawType.trim() || null;

    const closeParen = prefix.lastIndexOf(")");
    if (closeParen === -1 || closeParen < openParen) {
      syntaxIssues.push("Unclosed scope parenthesis '(' in header");
      scope = null;
    } else {
      const trailingAfterParen = prefix.slice(closeParen + 1).trim();
      if (trailingAfterParen.length > 0) {
        syntaxIssues.push(`Unexpected characters '${trailingAfterParen}' after scope in header`);
      }
      const rawScope = prefix.slice(openParen + 1, closeParen);
      if (rawScope.length === 0) {
        syntaxIssues.push("Empty scope '()' in header; omit parentheses when no scope is needed");
        scope = "";
      } else {
        scope = rawScope;
      }
    }
  }

  return {
    type,
    scope,
    hasBang,
    subject,
    syntaxIssues,
    bangSyntaxIssue,
  };
}

/**
 * Try matching a single line as a Conventional Commits / Git trailer start.
 * @param {string} line
 * @param {boolean} strictAttached
 * @returns {{ token: string, separator: ": " | " #", value: string } | null}
 */
function matchFooterStart(line, strictAttached = false) {
  const emptyBreaking = line.match(EMPTY_BREAKING_FOOTER_RE);
  if (emptyBreaking) {
    return {
      token: emptyBreaking[1],
      separator: ": ",
      value: "",
    };
  }

  const re = strictAttached ? STRICT_ATTACHED_FOOTER_RE : FOOTER_TOKEN_RE;
  const match = line.match(re);
  if (!match) {
    return null;
  }

  return {
    token: match[1],
    separator: /** @type {": " | " #"} */ (match[2]),
    value: match[3],
  };
}

/**
 * Parse a slice of lines (starting at 1-based `baseLineNumber`) into ParsedFooter objects.
 * @param {string[]} slice
 * @param {number} baseLineNumber
 */
function parseFooterLines(slice, baseLineNumber) {
  const footers = [];
  let current = null;

  for (let i = 0; i < slice.length; i += 1) {
    const line = slice[i];
    const lineNumber = baseLineNumber + i;

    if (line.trim() === "") {
      if (current) {
        current._rawLines.push(line);
      }
      continue;
    }

    const start = matchFooterStart(line, false);
    if (start) {
      if (current) {
        footers.push(finalizeFooter(current));
      }
      current = {
        token: start.token,
        separator: start.separator,
        valueLines: [start.value],
        _rawLines: [line],
        lineNumber,
      };
    } else if (current) {
      current.valueLines.push(line.replace(/^[ \t]+/, ""));
      current._rawLines.push(line);
    }
  }

  if (current) {
    footers.push(finalizeFooter(current));
  }

  return footers;
}

/**
 * Finalize a footer accumulator into the public ParsedFooter shape.
 */
function finalizeFooter(acc) {
  while (acc._rawLines.length > 1 && acc._rawLines[acc._rawLines.length - 1].trim() === "") {
    acc._rawLines.pop();
  }
  const value = acc.valueLines.join("\n").trim();

  return {
    token: acc.token,
    separator: acc.separator,
    value,
    raw: acc._rawLines.join("\n"),
    lineNumber: acc.lineNumber,
  };
}

/**
 * Split lines after the header into paragraphs with their 0-based start/end indices.
 * @param {string[]} lines
 */
function splitParagraphs(lines) {
  const paragraphs = [];
  let idx = 1;

  while (idx < lines.length) {
    let sawBlank = false;
    while (idx < lines.length && lines[idx].trim() === "") {
      sawBlank = true;
      idx += 1;
    }
    if (idx >= lines.length) break;

    const start = idx;
    while (idx < lines.length && lines[idx].trim() !== "") {
      idx += 1;
    }
    const end = idx - 1;
    paragraphs.push({
      start,
      end,
      lines: lines.slice(start, end + 1),
      precededByBlank: sawBlank,
    });
  }

  return paragraphs;
}

/**
 * Scan non-header lines for near-miss breaking change footers.
 * @param {string[]} lines
 */
function detectBreakingFooterTypos(lines) {
  const issues = [];

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    const m = line.match(BREAKING_TYPO_RE);
    if (!m) continue;

    const rawToken = m[1];
    const sep = m[2];
    const rest = m[3];
    const lineNumber = i + 1;

    if (rawToken === "BREAKING CHANGE" || rawToken === "BREAKING-CHANGE") {
      if (rest.trim().length > 0 && sep === ":") {
        issues.push({
          lineNumber,
          raw: line,
          reason: `Missing space after ':' in '${rawToken}:' footer`,
        });
      }
      continue;
    }

    if (/^breaking[\s_-]+changes$/i.test(rawToken)) {
      issues.push({
        lineNumber,
        raw: line,
        reason: `Invalid breaking change token '${rawToken}:' (use singular 'BREAKING CHANGE:' or 'BREAKING-CHANGE:')`,
      });
    } else if (rawToken.includes("_")) {
      issues.push({
        lineNumber,
        raw: line,
        reason: `Invalid breaking change token '${rawToken}:' (use 'BREAKING CHANGE:' or 'BREAKING-CHANGE:')`,
      });
    } else {
      issues.push({
        lineNumber,
        raw: line,
        reason: `Breaking change token '${rawToken}:' must be uppercase ('BREAKING CHANGE:' or 'BREAKING-CHANGE:')`,
      });
    }
  }

  return issues;
}

/**
 * Parse a raw commit message into a structured ParsedCommit AST.
 * @param {string} raw
 * @returns {object}
 */
export function parseCommit(raw) {
  const lines = preprocessMessage(raw);

  if (lines.length === 0) {
    const emptyCommit = {
      raw: String(raw ?? ""),
      header: "",
      type: null,
      scope: null,
      hasBang: false,
      subject: null,
      body: null,
      footers: [],
      breakingChanges: [],
      isBreaking: false,
      syntaxIssues: [],
      lines: [],
    };
    Object.defineProperty(emptyCommit, PARSE_META, {
      enumerable: false,
      value: {
        bodyStartLine: null,
        bodyEndLine: null,
        footerStartLine: null,
        hasBlankAfterHeader: true,
        hasBlankBeforeFooter: true,
        breakingFooterTypos: [],
        bangSyntaxIssue: null,
      },
    });
    return emptyCommit;
  }

  const header = lines[0];
  const headerInfo = parseHeader(header);
  const paragraphs = splitParagraphs(lines);
  const hasBlankAfterHeader = lines.length <= 1 ? true : lines[1].trim() === "";

  let footerStartIdx = null;
  let hasBlankBeforeFooter = true;
  let bodyEndIdx = lines.length - 1;

  if (paragraphs.length > 0) {
    let firstFooterParaIdx = paragraphs.length;
    for (let p = paragraphs.length - 1; p >= 0; p -= 1) {
      const para = paragraphs[p];
      const firstLineMatch = matchFooterStart(para.lines[0], false);

      if (firstLineMatch) {
        if (p === paragraphs.length - 1) {
          firstFooterParaIdx = p;
        } else {
          const isBreakingPara =
            firstLineMatch.token === "BREAKING CHANGE" || firstLineMatch.token === "BREAKING-CHANGE";
          const allUnindentedAreFooters = para.lines.every(
            (l) => /^[ \t]/.test(l) || matchFooterStart(l, false) !== null,
          );
          if (isBreakingPara || allUnindentedAreFooters) {
            firstFooterParaIdx = p;
          } else {
            break;
          }
        }
      } else {
        break;
      }
    }

    if (firstFooterParaIdx < paragraphs.length) {
      const firstFooterPara = paragraphs[firstFooterParaIdx];
      footerStartIdx = firstFooterPara.start;
      hasBlankBeforeFooter = firstFooterPara.precededByBlank;
      bodyEndIdx = footerStartIdx - 1;
    } else {
      const lastPara = paragraphs[paragraphs.length - 1];
      let tailStart = lastPara.lines.length;

      let k = lastPara.lines.length - 1;
      while (k >= 1) {
        let j = k;
        while (j >= 1 && /^[ \t]+/.test(lastPara.lines[j])) {
          j -= 1;
        }
        if (j >= 1 && matchFooterStart(lastPara.lines[j], true)) {
          tailStart = j;
          k = j - 1;
        } else {
          break;
        }
      }

      if (tailStart < lastPara.lines.length) {
        footerStartIdx = lastPara.start + tailStart;
        hasBlankBeforeFooter = false;
        bodyEndIdx = footerStartIdx - 1;
      }
    }
  }

  let footers = [];
  if (footerStartIdx !== null) {
    footers = parseFooterLines(lines.slice(footerStartIdx), footerStartIdx + 1);
  }

  let bodyStartIdx = 1;
  while (bodyStartIdx <= bodyEndIdx && lines[bodyStartIdx].trim() === "") {
    bodyStartIdx += 1;
  }
  while (bodyEndIdx >= bodyStartIdx && lines[bodyEndIdx].trim() === "") {
    bodyEndIdx -= 1;
  }

  const body =
    bodyStartIdx <= bodyEndIdx ? lines.slice(bodyStartIdx, bodyEndIdx + 1).join("\n") : null;

  const breakingChanges = [];
  if (headerInfo.hasBang) {
    breakingChanges.push({
      source: "header",
      description: (headerInfo.subject ?? "").trim(),
    });
  }
  for (const footer of footers) {
    if (footer.token === "BREAKING CHANGE" || footer.token === "BREAKING-CHANGE") {
      breakingChanges.push({
        source: "footer",
        description: footer.value,
      });
    }
  }

  const breakingFooterTypos = detectBreakingFooterTypos(lines);

  const parsed = {
    raw: String(raw ?? ""),
    header,
    type: headerInfo.type,
    scope: headerInfo.scope,
    hasBang: headerInfo.hasBang,
    subject: headerInfo.subject,
    body,
    footers,
    breakingChanges,
    isBreaking: headerInfo.hasBang || breakingChanges.length > 0,
    syntaxIssues: headerInfo.syntaxIssues,
    lines,
  };

  Object.defineProperty(parsed, PARSE_META, {
    enumerable: false,
    value: {
      bodyStartLine: body !== null ? bodyStartIdx + 1 : null,
      bodyEndLine: body !== null ? bodyEndIdx + 1 : null,
      footerStartLine: footerStartIdx !== null ? footerStartIdx + 1 : null,
      hasBlankAfterHeader,
      hasBlankBeforeFooter,
      breakingFooterTypos,
      bangSyntaxIssue: headerInfo.bangSyntaxIssue,
    },
  });

  return parsed;
}
