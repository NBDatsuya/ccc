import { execFileSync } from "node:child_process";

import { KEEP_A_CHANGELOG_SECTIONS, parseChangelog } from "./changelog-parser.mjs";
import { createDefaultConfig, getTypeCatalog, mergeConfig } from "./shared/config.mjs";
import { matchIgnorePattern, parseCommit } from "./shared/parser.mjs";

const COMMIT_PREFIX_RE =
  /^(?:feat|fix|refactor|style|docs|chore|perf|test|build|ci|revert|hotfix|wip|security|deps|dx|release)(?:\([^)]*\))?!?\s*:/i;

const ALLOWED_BREAKING_BOLD_LEAD_RE = /^\*\*breaking(?:\s+change)?\s*[:：]?\*\*\s*[:：—-]?/i;

const FILE_PATH_RE =
  /(?:^|[\s(`'"])(?:(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.(?:[cm]?[jt]sx?|vue|svelte|py|go|rs|java|kt|rb|php|css|scss|less|html|json|toml|ya?ml|sh|ps1|md)|[A-Za-z0-9_-]+\.(?:[cm]?[jt]sx?|vue|svelte|py|go|rs|java|kt|rb|php|css|scss|sh|ps1))\b/g;

// Backticked user-runnable scripts or shell commands (e.g. `install-hooks.sh`, `./setup.ps1`, `sh scripts/setup.sh`)
// are reader-facing commands rather than leaked internal source paths.
const BACKTICKED_RUNNABLE_SCRIPT_RE =
  /`(?:\.?\/)?[A-Za-z0-9_.-]+\.(?:sh|ps1|bat|cmd)(?:\s+[^`]*)?`|`(?:sh|bash|pwsh|powershell|node)\s+[^`]+`/gi;

const INTERNAL_JARGON_PATTERNS = [
  { re: /\brefact(?:or|ored|oring)\b/i, label: "refactor" },
  { re: /\bextract(?:ed|ing)?\s+(?:a\s+)?(?:helper|util|utility|composable|module|function)\b/i, label: "helper/module extraction" },
  { re: /\b(?:lint|type|typing|eslint|prettier|tsc)\s+(?:fix|fixes|cleanup|error|errors|warning|warnings)\b/i, label: "lint/type fix" },
  { re: /\bdead\s+code\b/i, label: "dead code removal" },
  { re: /\brename(?:d|ing)?\s+(?:internal|private|variable|helper|function)\b/i, label: "internal rename" },
  { re: /\b(?:boilerplate|scaffolding|code\s+cleanup|clean\s+up\s+code)\b/i, label: "internal cleanup" },
  { re: /\b(?:unit\s+tests?|test\s+fixtures?|test\s+suite)\b/i, label: "test-only change" },
  { re: /(?:代码重构|重构了|抽离辅助函数|抽取公共函数|提取\s*helper|修复类型报错|修复\s*lint|格式化代码|代码整理|删除死代码)/u, label: "internal refactor/cleanup" },
];

const VAGUE_PRAISE_PATTERNS = [
  { re: /\bvarious\s+(?:improvements?|fixes?|updates?|enhancements?|changes?)\b/i, label: "various improvements" },
  { re: /\bmisc(?:ellaneous)?\s+(?:improvements?|fixes?|updates?|changes?)\b/i, label: "misc improvements" },
  { re: /\b(?:improved|better|enhanced|smoother)\s+(?:ux|ui|experience|performance|handling|usability|workflow)\b/i, label: "vague praise without concrete observable change" },
  { re: /\bminor\s+(?:tweaks?|polish|improvements?)\b/i, label: "minor tweaks" },
  { re: /(?:优化了体验|提升了性能|改善了用户体验|若干优化|一些改进|细节优化|体验更流畅)/u, label: "vague praise without concrete observable change" },
];

const RAW_FUNC_CALL_RE = /\b[a-z][a-zA-Z0-9]*[A-Z][a-zA-Z0-9]*\(\)/g;

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "when", "where", "which",
  "have", "has", "had", "were", "was", "are", "not", "but", "now", "use", "using", "used",
  "add", "added", "adds", "fix", "fixed", "fixes", "change", "changed", "changes",
  "update", "updated", "updates", "remove", "removed", "removes", "support", "supports",
  "new", "old", "more", "less", "all", "any", "each", "only", "also", "instead", "without",
  "user", "users", "allow", "allows", "make", "makes", "made",
]);

/**
 * Run a read-only git command safely; returns null on failure.
 * @param {string[]} args
 * @param {string} cwd
 * @returns {string | null}
 */
function runGit(args, cwd) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return null;
  }
}

/**
 * Tokenize English words and CJK bigrams for topic similarity & keyword matching.
 * @param {string} text
 * @returns {Set<string>}
 */
export function extractTopicTokens(text) {
  const clean = String(text ?? "")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ");
  const tokens = new Set();

  // Latin words (>= 3 chars)
  for (const match of clean.matchAll(/[a-z][a-z0-9_-]{2,}/g)) {
    const word = match[0].replace(/^[_-]+|[_-]+$/g, "");
    if (word.length >= 3 && !STOP_WORDS.has(word)) {
      tokens.add(word);
    }
  }

  // CJK character bigrams so Chinese entries match cleanly without a segmenter
  for (const match of clean.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const seg = match[0];
    for (let i = 0; i < seg.length - 1; i += 1) {
      tokens.add(seg.slice(i, i + 2));
    }
  }

  return tokens;
}

/**
 * Compute overlap coefficient |A ∩ B| / min(|A|, |B|) between two token sets.
 * @param {Set<string>} a
 * @param {Set<string>} b
 * @returns {number}
 */
export function topicOverlap(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) {
    if (b.has(token)) shared += 1;
  }
  return shared / Math.min(a.size, b.size);
}

/**
 * Collect structured Git net-diff & commit history context relative to `<baseRef>` (or last tag).
 * @param {{ cwd?: string, baseRef?: string | null, config?: object }} [options]
 */
export function collectGitContext(options = {}) {
  const cwd = options.cwd || process.cwd();
  const config = options.config || mergeConfig({}, null);

  const repoRootRaw = runGit(["rev-parse", "--show-toplevel"], cwd);
  if (!repoRootRaw) {
    return {
      isGitRepo: false,
      baseRef: null,
      hasPriorRelease: false,
      netFiles: { added: [], modified: [], deleted: [], renamed: [] },
      commits: [],
      nonConventionalCommits: [],
      breakingCommits: [],
      internalCommits: [],
      fixCommits: [],
    };
  }

  let baseRef = options.baseRef || null;
  if (!baseRef) {
    const tagOut = runGit(["describe", "--tags", "--abbrev=0"], cwd);
    baseRef = tagOut ? tagOut.trim() : null;
  }

  const hasPriorRelease = Boolean(baseRef);
  const netFiles = { added: [], modified: [], deleted: [], renamed: [] };

  if (baseRef) {
    // Compare last release directly to current working tree for true net diff.
    const diffOut = runGit(["diff", "--name-status", baseRef], cwd) || "";
    for (const line of diffOut.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split("\t");
      const status = parts[0];
      if (status.startsWith("A")) netFiles.added.push(parts[1]);
      else if (status.startsWith("M")) netFiles.modified.push(parts[1]);
      else if (status.startsWith("D")) netFiles.deleted.push(parts[1]);
      else if (status.startsWith("R")) netFiles.renamed.push({ from: parts[1], to: parts[2] });
    }
  } else {
    // No release tag yet: all tracked files in the repo are part of the initial unreleased set.
    const tracked = runGit(["ls-files"], cwd) || "";
    for (const file of tracked.split(/\r?\n/)) {
      if (file.trim()) netFiles.added.push(file.trim());
    }
  }

  // Include untracked non-ignored files as newly added files in net diff.
  const untracked = runGit(["ls-files", "--others", "--exclude-standard"], cwd) || "";
  for (const file of untracked.split(/\r?\n/)) {
    const trimmed = file.trim();
    if (trimmed && !netFiles.added.includes(trimmed)) {
      netFiles.added.push(trimmed);
    }
  }

  // Parse commits in <baseRef>..HEAD (or all commits if no tag yet).
  const rangeArg = baseRef ? `${baseRef}..HEAD` : "HEAD";
  const sepRecord = "\x1e";
  const sepField = "\x1f";
  const logOut = runGit(["log", rangeArg, `--format=%H${sepField}%B${sepRecord}`], cwd) || "";

  const typeCatalog = getTypeCatalog(config);
  const allowedTypes = new Set(Object.keys(typeCatalog));
  const ignorePatterns = config.general?.ignore_patterns || [];

  const commits = [];
  const nonConventionalCommits = [];
  const breakingCommits = [];
  const internalCommits = [];
  const fixCommits = [];

  for (const rec of logOut.split(sepRecord)) {
    const trimmed = rec.trim();
    if (!trimmed) continue;
    const sepIdx = trimmed.indexOf(sepField);
    if (sepIdx === -1) continue;

    const hash = trimmed.slice(0, sepIdx).trim();
    const rawMsg = trimmed.slice(sepIdx + 1).trim();
    const parsed = parseCommit(rawMsg);
    const ignoreCheck = matchIgnorePattern(parsed.header, ignorePatterns);
    if (ignoreCheck.ignored) continue;

    const isConventional =
      Boolean(parsed.type) &&
      allowedTypes.has(parsed.type) &&
      Boolean(parsed.subject && parsed.subject.trim()) &&
      parsed.syntaxIssues.length === 0;

    const typeMeta = parsed.type ? typeCatalog[parsed.type] || null : null;
    const entry = {
      hash: hash.slice(0, 8),
      header: parsed.header,
      type: parsed.type,
      scope: parsed.scope,
      subject: parsed.subject,
      isConventional,
      isBreaking: parsed.isBreaking,
      breakingChanges: parsed.breakingChanges,
      changelogSection: typeMeta ? typeMeta.changelog_section : "none",
    };

    commits.push(entry);

    if (!isConventional) {
      nonConventionalCommits.push(entry);
    }
    if (entry.isBreaking) {
      breakingCommits.push(entry);
    }
    if (isConventional && entry.changelogSection === "none") {
      internalCommits.push(entry);
    }
    if (entry.type === "fix" || entry.type === "hotfix") {
      fixCommits.push(entry);
    }
  }

  return {
    isGitRepo: true,
    baseRef,
    hasPriorRelease,
    netFiles,
    commits,
    nonConventionalCommits,
    breakingCommits,
    internalCommits,
    fixCommits,
  };
}

/**
 * Safely extract a changelog rule tuple `[level, applicable, value]`.
 * @param {object} config
 * @param {string} name
 */
function getChangelogRule(config, name) {
  const tuple = config.changelog?.rules?.[name];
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
 * Strip explicitly allowlisted terms from text before scanning for jargon/file paths.
 * @param {string} text
 * @param {string[]} allowedTerms
 */
function maskAllowedTerms(text, allowedTerms = []) {
  let out = text;
  for (const term of allowedTerms) {
    if (!term) continue;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(escaped, "gi"), " ");
  }
  return out;
}

/**
 * Lint a Keep a Changelog document against changelog-principle rules and optional Git context.
 * @param {string} rawChangelog
 * @param {{ config?: object, gitContext?: object | null }} [options]
 */
export function lintChangelog(rawChangelog, options = {}) {
  const config = options.config || mergeConfig({}, null) || createDefaultConfig();
  const gitContext = options.gitContext || null;
  const parsed = parseChangelog(rawChangelog);
  const errors = [];
  const warnings = [];

  function report(level, rule, message, extra = {}) {
    if (level <= 0) return;
    const diag = { rule, level, message, ...extra };
    if (level >= 2) errors.push(diag);
    else warnings.push(diag);
  }

  if (!parsed.unreleased) {
    report(
      2,
      "unreleased-section-present",
      "Missing '## [Unreleased]' (or '## Unreleased') section in CHANGELOG",
      { line: 1 },
    );
    return { valid: false, errors, warnings, parsed };
  }

  const unreleased = parsed.unreleased;
  const allowedSectionSet = new Set(KEEP_A_CHANGELOG_SECTIONS);
  const allowedTerms = config.changelog?.allowed_terms || [];

  // 1. section-valid-names & 2. section-no-empty
  {
    const validNamesRule = getChangelogRule(config, "section-valid-names");
    const noEmptyRule = getChangelogRule(config, "section-no-empty");

    for (const section of unreleased.sections) {
      if (validNamesRule.level > 0 && !allowedSectionSet.has(section.name)) {
        report(
          validNamesRule.level,
          "section-valid-names",
          `Non-standard section heading '### ${section.name}' under Unreleased`,
          {
            line: section.lineNumber,
            hint: `Use one of the 6 Keep a Changelog 1.1.0 categories: ${KEEP_A_CHANGELOG_SECTIONS.join(", ")}`,
          },
        );
      }

      if (noEmptyRule.level > 0 && section.entries.length === 0) {
        report(
          noEmptyRule.level,
          "section-no-empty",
          `Empty section '### ${section.name}' must be omitted`,
          { line: section.lineNumber },
        );
      }
    }
  }

  const allEntries = unreleased.sections.flatMap((s) => s.entries);

  // Per-entry static checks (rules 3-8)
  const commitPrefixRule = getChangelogRule(config, "entry-no-commit-prefix");
  const boldLeadRule = getChangelogRule(config, "entry-no-bold-lead");
  const filePathRule = getChangelogRule(config, "entry-no-file-paths");
  const jargonRule = getChangelogRule(config, "entry-no-internal-jargon");
  const vagueRule = getChangelogRule(config, "entry-no-vague-praise");
  const tsRule = getChangelogRule(config, "entry-timestamp-format");

  for (const section of unreleased.sections) {
    let prevTimestamp = null;

    for (const entry of section.entries) {
      const masked = maskAllowedTerms(entry.text, allowedTerms);
      const maskedNoUrls = masked.replace(/https?:\/\/\S+/g, " ");

      // 3. entry-no-commit-prefix
      if (commitPrefixRule.level > 0 && COMMIT_PREFIX_RE.test(entry.text)) {
        report(
          commitPrefixRule.level,
          "entry-no-commit-prefix",
          `Entry ${entry.id} starts with commit-message syntax ('type(scope):'); write a plain reader-facing sentence instead`,
          { line: entry.lineNumber, entryId: entry.id },
        );
      }

      // 4. entry-no-bold-lead (allow **Breaking:** / **Breaking change:** per Keep a Changelog)
      if (boldLeadRule.level > 0 && entry.hasBoldLead && !ALLOWED_BREAKING_BOLD_LEAD_RE.test(entry.text)) {
        report(
          boldLeadRule.level,
          "entry-no-bold-lead",
          `Entry ${entry.id} uses a bold lead (**...**); write plain prose under the category heading (except **Breaking:**)`,
          { line: entry.lineNumber, entryId: entry.id },
        );
      }

      // 5. entry-no-file-paths
      if (filePathRule.level > 0) {
        const pathScanText = maskedNoUrls.replace(BACKTICKED_RUNNABLE_SCRIPT_RE, " ");
        FILE_PATH_RE.lastIndex = 0;
        const match = FILE_PATH_RE.exec(pathScanText);
        if (match) {
          report(
            filePathRule.level,
            "entry-no-file-paths",
            `Entry ${entry.id} references source file path '${match[0].trim()}'; describe the user-visible effect instead of listing files`,
            { line: entry.lineNumber, entryId: entry.id },
          );
        }
      }

      // 6. entry-no-internal-jargon
      if (jargonRule.level > 0) {
        let flagged = false;
        for (const item of INTERNAL_JARGON_PATTERNS) {
          if (item.re.test(maskedNoUrls)) {
            report(
              jargonRule.level,
              "entry-no-internal-jargon",
              `Entry ${entry.id} reads like an internal developer detail (${item.label}); state the observable user/caller effect or drop the entry`,
              { line: entry.lineNumber, entryId: entry.id },
            );
            flagged = true;
            break;
          }
        }
        if (!flagged) {
          // Strip inline backticks for raw function-call check unless bare outside backticks
          const outsideBackticks = maskedNoUrls.replace(/`[^`]+`/g, " ");
          RAW_FUNC_CALL_RE.lastIndex = 0;
          const fnMatch = RAW_FUNC_CALL_RE.exec(outsideBackticks);
          if (fnMatch) {
            report(
              jargonRule.level,
              "entry-no-internal-jargon",
              `Entry ${entry.id} names internal function '${fnMatch[0]}'; describe what users observe instead of internal symbols`,
              { line: entry.lineNumber, entryId: entry.id },
            );
          }
        }
      }

      // 7. entry-no-vague-praise
      if (vagueRule.level > 0) {
        for (const item of VAGUE_PRAISE_PATTERNS) {
          if (item.re.test(entry.text)) {
            report(
              vagueRule.level,
              "entry-no-vague-praise",
              `Entry ${entry.id} uses vague phrasing (${item.label}); name the concrete observable change`,
              { line: entry.lineNumber, entryId: entry.id },
            );
            break;
          }
        }
      }

      // 8. entry-timestamp-format (and newest-first ordering when timestamps present)
      if (tsRule.level > 0 && !entry.timestamp) {
        report(
          tsRule.level,
          "entry-timestamp-format",
          `Entry ${entry.id} is missing a 'YYYY-MM-DD HH:MM' timestamp prefix (expected '- YYYY-MM-DD HH:MM — <content>' or '- YYYY-MM-DD HH:MM <content>')`,
          { line: entry.lineNumber, entryId: entry.id },
        );
      }
      if (entry.timestamp && prevTimestamp && entry.timestamp > prevTimestamp) {
        report(
          Math.max(tsRule.level, 1),
          "entry-timestamp-format",
          `Entry ${entry.id} (${entry.timestamp}) is newer than preceding entry (${prevTimestamp}); keep newest entries first within '### ${section.name}'`,
          { line: entry.lineNumber, entryId: entry.id },
        );
      }
      if (entry.timestamp) {
        prevTimestamp = entry.timestamp;
      }
    }
  }

  // 9. entry-no-duplicate-topic (detects A -> B -> C duplicate/intermediate entries)
  const dupRule = getChangelogRule(config, "entry-no-duplicate-topic");
  const entryTokens = new Map();
  for (const entry of allEntries) {
    entryTokens.set(entry.id, extractTopicTokens(entry.text));
  }

  if (dupRule.level > 0 && allEntries.length > 1) {
    for (let i = 0; i < allEntries.length; i += 1) {
      for (let j = i + 1; j < allEntries.length; j += 1) {
        const a = allEntries[i];
        const b = allEntries[j];
        const tokA = entryTokens.get(a.id);
        const tokB = entryTokens.get(b.id);
        if (tokA.size < 2 || tokB.size < 2) continue;

        const overlap = topicOverlap(tokA, tokB);
        if (overlap >= 0.6) {
          const sameSec = a.section === b.section;
          report(
            dupRule.level,
            "entry-no-duplicate-topic",
            sameSec
              ? `Entries ${a.id} and ${b.id} under '${a.section}' appear to describe the same topic; edit the original entry in place instead of appending duplicates`
              : `Entries ${a.id} (${a.section}) and ${b.id} (${b.section}) overlap heavily on the same topic; collapse intermediate states into one final-form entry`,
            { line: b.lineNumber, entryId: b.id },
          );
        }
      }
    }
  }

  // =========================================================================
  // Git-assisted net-diff & Conventional Commits rules (rules 10-13)
  // =========================================================================
  if (gitContext && gitContext.isGitRepo) {
    // 10. commits-strict-conventional
    const strictCcRule = getChangelogRule(config, "commits-strict-conventional");
    if (strictCcRule.level > 0 && gitContext.nonConventionalCommits.length > 0) {
      for (const c of gitContext.nonConventionalCommits) {
        report(
          strictCcRule.level,
          "commits-strict-conventional",
          `Commit ${c.hash} ("${c.header}") does not follow Conventional Commits syntax`,
          { hint: "Fix commit history or verify intent directly from the net diff before releasing" },
        );
      }
    }

    // 11. unreleased-feature-fixed (catches "saw a fix: commit -> wrote Fixed" on unreleased features)
    const pseudoFixedRule = getChangelogRule(config, "unreleased-feature-fixed");
    if (pseudoFixedRule.level > 0) {
      const fixedEntries = allEntries.filter((e) => e.section === "Fixed");
      const addedEntries = allEntries.filter((e) => e.section === "Added");

      const hasNoGitHistory =
        !gitContext.hasPriorRelease && (gitContext.commits?.length ?? 0) === 0;
      const hasTaglessHistory =
        !gitContext.hasPriorRelease && (gitContext.commits?.length ?? 0) > 0;
      const onlyNewFilesInNetDiff =
        gitContext.hasPriorRelease &&
        gitContext.netFiles.modified.length === 0 &&
        gitContext.netFiles.deleted.length === 0 &&
        gitContext.netFiles.renamed.length === 0 &&
        gitContext.netFiles.added.length > 0;

      for (const fixEntry of fixedEntries) {
        if (hasNoGitHistory) {
          report(
            Math.max(pseudoFixedRule.level, 2),
            "unreleased-feature-fixed",
            `Entry ${fixEntry.id} is listed under 'Fixed', but this repository has no prior Git history (nothing was previously released)`,
            {
              line: fixEntry.lineNumber,
              entryId: fixEntry.id,
              hint: "Fold fixes for brand-new unreleased code into 'Added' or drop them — never list them under 'Fixed'",
            },
          );
          continue;
        }

        if (onlyNewFilesInNetDiff) {
          report(
            pseudoFixedRule.level,
            "unreleased-feature-fixed",
            `Entry ${fixEntry.id} is listed under 'Fixed', but net diff against ${gitContext.baseRef} contains only newly added files (no pre-existing released code was modified)`,
            {
              line: fixEntry.lineNumber,
              entryId: fixEntry.id,
              hint: "A bug introduced and fixed inside the same unreleased window must be folded into 'Added' or dropped — never listed under 'Fixed'",
            },
          );
          continue;
        }

        if (hasTaglessHistory) {
          report(
            pseudoFixedRule.level,
            "unreleased-feature-fixed",
            `Entry ${fixEntry.id} is listed under 'Fixed' in a repository with no Git tags; verify against commit history that this bug existed in previously delivered commits rather than newly added work`,
            {
              line: fixEntry.lineNumber,
              entryId: fixEntry.id,
              hint: "Have a context-free reviewer verify from git history whether this fixes previously delivered behavior, or fold it into 'Added'",
            },
          );
          continue;
        }

        const fixToks = entryTokens.get(fixEntry.id);
        for (const addEntry of addedEntries) {
          const addToks = entryTokens.get(addEntry.id);
          if (fixToks.size >= 2 && addToks.size >= 2 && topicOverlap(fixToks, addToks) >= 0.45) {
            report(
              pseudoFixedRule.level,
              "unreleased-feature-fixed",
              `Entry ${fixEntry.id} (Fixed) overlaps with unreleased feature ${addEntry.id} (Added); verify the bug existed before ${gitContext.baseRef} rather than fixing an unreleased feature`,
              {
                line: fixEntry.lineNumber,
                entryId: fixEntry.id,
                hint: "If this fixed a bug in the newly added feature, fold it into the 'Added' entry instead of listing it under 'Fixed'",
              },
            );
            break;
          }
        }
      }
    }

    // 12. entry-not-copied-commit
    const notCopiedRule = getChangelogRule(config, "entry-not-copied-commit");
    if (notCopiedRule.level > 0 && gitContext.internalCommits.length > 0) {
      for (const entry of allEntries) {
        const eToks = entryTokens.get(entry.id);
        if (eToks.size < 2) continue;
        for (const ic of gitContext.internalCommits) {
          const cToks = extractTopicTokens(ic.subject || ic.header);
          if (cToks.size >= 2 && topicOverlap(eToks, cToks) >= 0.75) {
            report(
              notCopiedRule.level,
              "entry-not-copied-commit",
              `Entry ${entry.id} closely mirrors internal ${ic.type} commit ${ic.hash} ("${ic.header}"); drop non-user-facing internal changes`,
              { line: entry.lineNumber, entryId: entry.id },
            );
            break;
          }
        }
      }
    }

    // 13. breaking-change-documented
    const breakingRule = getChangelogRule(config, "breaking-change-documented");
    if (breakingRule.level > 0 && gitContext.breakingCommits.length > 0) {
      const breakingTargetEntries = allEntries.filter(
        (e) => e.section === "Changed" || e.section === "Removed",
      );

      for (const bcCommit of gitContext.breakingCommits) {
        const descriptions = bcCommit.breakingChanges
          .map((b) => b.description)
          .filter(Boolean);
        const bcText = [bcCommit.scope || "", bcCommit.subject || "", ...descriptions].join(" ");
        const bcTokens = extractTopicTokens(bcText);

        const matched = breakingTargetEntries.some((entry) => {
          const eToks = entryTokens.get(entry.id);
          if (bcTokens.size === 0) return true;
          return topicOverlap(bcTokens, eToks) >= 0.25;
        });

        if (!matched) {
          report(
            breakingRule.level,
            "breaking-change-documented",
            `Breaking change from commit ${bcCommit.hash} ("${bcCommit.header}") is not documented under 'Changed' or 'Removed' in Unreleased`,
            {
              line: unreleased.lineNumber,
              hint: `Document the breaking impact ("${descriptions[0] || bcCommit.subject}") under '### Changed' or '### Removed'`,
            },
          );
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    parsed,
  };
}

/**
 * Format changelog lint diagnostics into human-readable text.
 * @param {ReturnType<typeof lintChangelog>} result
 */
export function formatChangelogDiagnosticsText(result) {
  const lines = [];
  for (const err of result.errors) {
    const loc = err.line ? ` (line ${err.line})` : "";
    lines.push(`FAIL [${err.rule}]${loc}: ${err.message}`);
    if (err.hint) lines.push(`  hint: ${err.hint}`);
  }
  for (const warn of result.warnings) {
    const loc = warn.line ? ` (line ${warn.line})` : "";
    lines.push(`WARN [${warn.rule}]${loc}: ${warn.message}`);
    if (warn.hint) lines.push(`  hint: ${warn.hint}`);
  }

  if (lines.length === 0) {
    return "PASS: CHANGELOG passed static and net-diff checks";
  }

  const summary = result.valid
    ? `PASS with ${result.warnings.length} warning(s)`
    : `FAIL: ${result.errors.length} error(s), ${result.warnings.length} warning(s)`;
  lines.push(summary);
  return lines.join("\n");
}
