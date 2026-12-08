/**
 * Keep a Changelog 1.1.0 Markdown parser.
 * Extracts version headings, category subsections, and individual entries with line numbers.
 */

export const KEEP_A_CHANGELOG_SECTIONS = Object.freeze([
  "Added",
  "Changed",
  "Deprecated",
  "Removed",
  "Fixed",
  "Security",
]);

const VERSION_HEADING_RE = /^##\s+(?:\[([^\]]+)\]|([^\s-]+))(?:\s*-\s*(\d{4}-\d{2}-\d{2}|Unreleased))?\s*$/i;
const SUBSECTION_HEADING_RE = /^###\s+(.+?)\s*$/;
const BULLET_LINE_RE = /^[-*]\s+(.*)$/;
const TIMESTAMP_PREFIX_RE = /^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})(?:\s*(?:—|--|-))?\s+(.*)$/;
const BOLD_LEAD_RE = /^\*\*[^*]+\*\*\s*[:：—-]?/;
const BACKTICK_RE = /`([^`]+)`/g;
const LINK_REF_RE = /^\[[^\]]+\]:\s+\S+/;

/**
 * Extract inline backtick tokens from a changelog entry string.
 * @param {string} text
 * @returns {string[]}
 */
function extractBacktickTokens(text) {
  const tokens = [];
  for (const match of text.matchAll(BACKTICK_RE)) {
    tokens.push(match[1]);
  }
  return tokens;
}

/**
 * Parse a Keep a Changelog Markdown document into a structured AST.
 * @param {string} raw
 * @returns {{
 *   raw: string,
 *   versions: Array<{
 *     heading: string,
 *     isUnreleased: boolean,
 *     date: string | null,
 *     lineNumber: number,
 *     sections: Array<{
 *       name: string,
 *       lineNumber: number,
 *       entries: Array<{
 *         id: string,
 *         section: string,
 *         lineNumber: number,
 *         raw: string,
 *         timestamp: string | null,
 *         text: string,
 *         backtickTokens: string[],
 *         hasBoldLead: boolean,
 *       }>,
 *     }>,
 *   }>,
 *   unreleased: object | null,
 * }}
 */
export function parseChangelog(raw) {
  const normalized = String(raw ?? "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");

  const versions = [];
  let currentVersion = null;
  let currentSection = null;
  let currentEntry = null;
  let unreleasedEntrySeq = 0;

  function flushEntry() {
    if (!currentEntry || !currentSection) return;
    const joined = currentEntry.rawLines.join("\n");
    const flatBody = currentEntry.contentLines.join(" ").replace(/\s+/g, " ").trim();

    let timestamp = null;
    let text = flatBody;
    const tsMatch = flatBody.match(TIMESTAMP_PREFIX_RE);
    if (tsMatch) {
      timestamp = tsMatch[1];
      text = tsMatch[2].trim();
    }

    const id = currentVersion?.isUnreleased
      ? `E${++unreleasedEntrySeq}`
      : `${currentVersion?.heading || "V"}-${currentSection.entries.length + 1}`;

    currentSection.entries.push({
      id,
      section: currentSection.name,
      lineNumber: currentEntry.lineNumber,
      raw: joined,
      timestamp,
      text,
      backtickTokens: extractBacktickTokens(text),
      hasBoldLead: BOLD_LEAD_RE.test(text),
    });

    currentEntry = null;
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNumber = i + 1;

    if (LINK_REF_RE.test(line.trim())) {
      flushEntry();
      continue;
    }

    const versionMatch = line.match(VERSION_HEADING_RE);
    if (versionMatch) {
      flushEntry();
      const label = (versionMatch[1] || versionMatch[2] || "").trim();
      const date = versionMatch[3] || null;
      currentVersion = {
        heading: label,
        isUnreleased: label.toLowerCase() === "unreleased",
        date,
        lineNumber,
        sections: [],
      };
      versions.push(currentVersion);
      currentSection = null;
      continue;
    }

    if (!currentVersion) {
      continue;
    }

    const subMatch = line.match(SUBSECTION_HEADING_RE);
    if (subMatch) {
      flushEntry();
      currentSection = {
        name: subMatch[1].trim(),
        lineNumber,
        entries: [],
      };
      currentVersion.sections.push(currentSection);
      continue;
    }

    if (!currentSection) {
      continue;
    }

    const bulletMatch = line.match(BULLET_LINE_RE);
    if (bulletMatch) {
      flushEntry();
      currentEntry = {
        lineNumber,
        rawLines: [line],
        contentLines: [bulletMatch[1].trim()],
      };
      continue;
    }

    if (currentEntry) {
      if (line.trim() === "") {
        flushEntry();
      } else if (/^[ \t]+/.test(line)) {
        currentEntry.rawLines.push(line);
        currentEntry.contentLines.push(line.trim());
      } else {
        flushEntry();
      }
    }
  }

  flushEntry();

  const unreleased = versions.find((v) => v.isUnreleased) || null;
  return {
    raw: normalized,
    versions,
    unreleased,
  };
}
