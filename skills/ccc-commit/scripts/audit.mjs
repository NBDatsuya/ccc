import process from "node:process";
import readline from "node:readline/promises";

/**
 * Two-phase Per-Item Audit Gate for ccc-commit (mirrors ccc-changelog's audit gate):
 * - Interactive TTY (humans): prompts y/n + short rationale per check in terminal.
 * - Non-interactive shell (AI agents): outputs targeted audit questions (exit 3)
 *   and verifies structured per-item attestations (`--attest`) with concrete evidence,
 *   rejecting blind rubber-stamping, invalid `style` UI/layout/color excuses, and
 *   convenience-bundling excuses that ignore reference cohesion.
 */

const RUBBER_STAMP_EVIDENCE_RE =
  /^(?:yes|y|ok|okay|done|confirmed|pass|passed|true|checked|good|lgtm|是的|好的|确认|已确认|通过|没问题|对的)[.!。！\s]*$/i;

const NEGATION_RE =
  /(?:\b(?:no|not|without|never|none|zero|free\s+of|neither|nor)\b|(?:没有|未涉及|未改动|未修改|不含|不包含|不是|并非|非|无|并未|不改变))/iu;

const STYLE_VISUAL_CLAIM_RE =
  /(?:\b(?:css|scss|less|tailwind|layout|color|colour|palette|theme|dark\s*mode|ui|ux|visual|styling|padding|margin|spacing|font|appearance)\b|(?:页面样式|界面样式|布局|配色|颜色|色彩|主题|视觉|外观|间距|边距|字体|圆角|背景色|样式调整|样式修改))/iu;

const CONVENIENCE_BUNDLING_EXCUSE_RE =
  /(?:\b(?:easier|convenient|convenience)\s+to\s+(?:commit|keep|put|bundle)\b|\b(?:did|edited|changed|modified)\s+(?:them\s+)?together\b|\bsame\s+(?:pr|branch|turn|conversation)\s+(?:so|therefore)\b|\bjust\s+bundled\b|(?:顺手(?:一起)?改|顺便(?:一起)?改|方便一起提交|一起提交(?:更)?方便|一起提交省事|省得拆|懒得分开|同一个(?:会话|需求|分支)里?顺便))/iu;

/**
 * Truncate text cleanly for question display.
 * @param {string} text
 * @param {number} [maxLen]
 */
function snippet(text, maxLen = 80) {
  const s = String(text ?? "").trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 3)}...` : s;
}

/**
 * Format a concise file list preview for question display.
 * @param {string[]} files
 * @param {number} [maxItems]
 */
function formatFileSample(files, maxItems = 4) {
  if (!files || files.length === 0) return "staged changes";
  const shown = files.slice(0, maxItems).join(", ");
  return files.length > maxItems ? `${shown}, +${files.length - maxItems} more` : shown;
}

/**
 * Check whether any affirmative (non-negated) clause in `text` matches `pattern`.
 * Prevents false positives when valid evidence explicitly negates a pitfall
 * (e.g. "Only prettier indentation; no layout or color changes").
 * @param {string} text
 * @param {RegExp} pattern
 * @returns {boolean}
 */
function hasAffirmativeClause(text, pattern) {
  const clauses = String(text ?? "")
    .split(/[,.;!?，。；！？\n]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    if (pattern.test(clause) && !NEGATION_RE.test(clause)) {
      return true;
    }
  }
  return false;
}

/**
 * Generate targeted per-commit verification questions from parsed commit AST,
 * staged Git context, and diff-lint findings.
 *
 * @param {object} parsedCommit
 * @param {object | null} [stagedContext]
 * @param {object | null} [diffLintResult]
 * @returns {Array<{
 *   id: string,
 *   category: "conventional-commits" | "type-accuracy" | "atomic-cohesion" | "session-scope" | "breaking-change",
 *   commitType: string | null,
 *   question: string,
 *   ifNo: string,
 * }>}
 */
export function buildCommitAuditQuestions(
  parsedCommit,
  stagedContext = null,
  diffLintResult = null,
) {
  if (!parsedCommit || !parsedCommit.header) return [];

  const header = snippet(parsedCommit.header, 90);
  const type = parsedCommit.type || "(unknown)";
  const scope = parsedCommit.scope || null;
  const stagedFiles = stagedContext?.stagedFiles || [];
  const filePaths = stagedFiles.map((f) => f.path);
  const fileSummary =
    filePaths.length > 0
      ? `${filePaths.length} staged file(s): ${formatFileSample(filePaths)}`
      : "staged diff";

  const questions = [];

  // 1. Conventional Commits & header/scope clarity check
  const scopeClause = scope
    ? `scope '${scope}' accurately matches the modified area, `
    : "";
  questions.push({
    id: "conventional-format",
    category: "conventional-commits",
    commitType: type,
    question: `Commit "${header}" — Does this follow Conventional Commits 1.0.0 (${scopeClause}concrete single-intent subject describing what changed, and proper body/footer structure)?`,
    ifNo: "Revise the commit header/scope/body so it strictly conforms to Conventional Commits 1.0.0 and clearly states the single change.",
  });

  // 2. Type accuracy check (tailored to high-frequency misclassifications, especially `style`)
  if (type === "style") {
    questions.push({
      id: "type-accuracy",
      category: "type-accuracy",
      commitType: "style",
      question: `Type [style] on ${fileSummary} — Confirm EVERY staged change is strictly code formatting (whitespace, indentation, semicolons, quotes) and NOT UI layout, color/theme palette, CSS visual adjustments, default values, or runtime logic.`,
      ifNo: "Change <type> from 'style' to 'feat' (new visual/UI/theme capability), 'fix' (broken layout/contrast/wrong default), or 'refactor' (pure CSS restructure with identical rendered output).",
    });
  } else if (type === "refactor") {
    questions.push({
      id: "type-accuracy",
      category: "type-accuracy",
      commitType: "refactor",
      question: `Type [refactor] on ${fileSummary} — Confirm external/observable behavior is completely unchanged (not adding new features or fixing bugs).`,
      ifNo: "Reclassify to 'feat' or 'fix' if behavior changed, or split refactoring and behavior changes into separate commits.",
    });
  } else if (type === "chore") {
    questions.push({
      id: "type-accuracy",
      category: "type-accuracy",
      commitType: "chore",
      question: `Type [chore] on ${fileSummary} — Confirm changes cover only tooling, config, maintenance, or dependencies (not runtime application logic or dead-code removal).`,
      ifNo: "Use 'refactor' for code cleanup/dead code, 'fix'/'feat' for runtime logic, 'build' for build system, or 'ci' for CI pipelines.",
    });
  } else {
    questions.push({
      id: "type-accuracy",
      category: "type-accuracy",
      commitType: type,
      question: `Type [${type}] on ${fileSummary} — Does '${type}' accurately match the primary intent of the actual diff (e.g. 'feat' = new capability, 'fix' = broken -> working, 'refactor' = no behavior change, 'style' = formatting only, never UI layout/colors)?`,
      ifNo: "Change <type> to match the primary intent of the staged diff, or split mixed intents into separate commits.",
    });
  }

  // 3. Atomic & reference-cohesion check (explicitly surfaces disconnected clusters when detected)
  const clusters = stagedContext?.clusters || [];
  const warningRules = new Set((diffLintResult?.warnings || []).map((w) => w.rule));
  const hasMixedDocsCode = warningRules.has("atomic-no-mixed-docs-code");

  let atomicContextNote = fileSummary;
  if (clusters.length > 1) {
    const clusterDesc = clusters
      .slice(0, 4)
      .map((c, idx) => `Cluster ${idx + 1}: [${formatFileSample(c, 3)}]`)
      .join(" vs ");
    atomicContextNote = `${filePaths.length} staged files across ${clusters.length} disconnected clusters (${clusterDesc})`;
  }
  if (hasMixedDocsCode) {
    atomicContextNote += "; mixes code and doc-sync files";
  }

  questions.push({
    id: "atomic-reference-cohesion",
    category: "atomic-cohesion",
    commitType: type,
    question: `Atomicity (${atomicContextNote}) — Do all staged changes belong to ONE atomic intent linked by real code/import/call/test references, with unrelated features, unreferenced files, and doc syncs split into separate commits?`,
    ifNo: "Unstage unrelated or unreferenced files ('git reset HEAD <file>' or 'git add -p') and commit each cohesive, mutually referenced unit separately (code commits before 'docs:' sync commits).",
  });

  // 4. Session-scope cleanliness check
  const unstagedCount = stagedContext?.unstagedFiles?.length ?? 0;
  const untrackedCount = stagedContext?.untrackedFiles?.length ?? 0;
  const treeNote = stagedContext
    ? `${filePaths.length} staged, ${unstagedCount} unstaged, ${untrackedCount} untracked`
    : "working tree not inspected (--no-git)";

  questions.push({
    id: "session-scope-clean",
    category: "session-scope",
    commitType: type,
    question: `Session scope (${treeNote}) — Were ALL staged changes intentionally made for the current session's task (no unrelated pre-existing working-tree edits or leftover debug/temp files swept in)?`,
    ifNo: "Unstage any files outside this session's scope before committing so unrelated local changes are not bundled.",
  });

  // 5. Conditional breaking-change impact check
  const breakingSignals = stagedContext?.breakingSignals || [];
  if (parsedCommit.isBreaking || breakingSignals.length > 0) {
    const reason = parsedCommit.isBreaking
      ? "commit declares a breaking change ('!' / 'BREAKING CHANGE:')"
      : `diff removes files/exports (${breakingSignals
          .slice(0, 2)
          .map((s) => s.reason)
          .join("; ")})`;
    questions.push({
      id: "breaking-change-impact",
      category: "breaking-change",
      commitType: type,
      question: `Breaking change (${reason}) — Is breaking compatibility accurately marked ('!' and/or 'BREAKING CHANGE:' footer with migration guidance) or verified non-breaking for external callers?`,
      ifNo: "Add '!' and/or a 'BREAKING CHANGE: <impact and migration>' footer if external callers break, or verify why public behavior remains compatible.",
    });
  }

  return questions;
}

/**
 * Normalize an attestation payload into a Map<id, { pass: boolean | null, evidence: string }>.
 * Supports both `{ answers: [{ id, pass, evidence }] }` and `{ [id]: { pass, evidence } }`.
 * @param {unknown} raw
 */
function normalizeAttestationMap(raw) {
  const map = new Map();
  if (!raw || typeof raw !== "object") return map;

  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw.answers)
      ? raw.answers
      : Object.entries(raw).map(([id, val]) => ({
          id,
          ...(val && typeof val === "object" ? val : { pass: val }),
        }));

  for (const item of list) {
    if (!item || typeof item !== "object" || typeof item.id !== "string") continue;
    let pass = null;
    if (typeof item.pass === "boolean") {
      pass = item.pass;
    } else if (typeof item.answer === "boolean") {
      pass = item.answer;
    } else if (typeof item.answer === "string") {
      const low = item.answer.trim().toLowerCase();
      if (low === "y" || low === "yes" || low === "true") pass = true;
      if (low === "n" || low === "no" || low === "false") pass = false;
    }
    const evidence = typeof item.evidence === "string" ? item.evidence.trim() : "";
    map.set(item.id, { pass, evidence });
  }

  return map;
}

/**
 * Evaluate submitted attestation answers against generated commit audit questions.
 * @param {ReturnType<typeof buildCommitAuditQuestions>} questions
 * @param {unknown} rawAttestation
 */
export function evaluateCommitAttestation(questions, rawAttestation) {
  const answerMap = normalizeAttestationMap(rawAttestation);
  const failures = [];
  const verified = [];

  for (const q of questions) {
    const ans = answerMap.get(q.id);
    if (!ans || ans.pass === null) {
      failures.push({
        id: q.id,
        reason: "missing-answer",
        message: `Missing yes/no attestation for '${q.id}'`,
        action: `Answer '${q.id}' with { "id": "${q.id}", "pass": true|false, "evidence": "<concrete justification>" }`,
      });
      continue;
    }

    if (ans.pass === false) {
      failures.push({
        id: q.id,
        reason: "failed-check",
        message: `Audit check '${q.id}' answered NO`,
        action: q.ifNo,
        evidence: ans.evidence || null,
      });
      continue;
    }

    // pass === true -> validate evidence quality
    if (!ans.evidence || ans.evidence.length < 6 || RUBBER_STAMP_EVIDENCE_RE.test(ans.evidence)) {
      failures.push({
        id: q.id,
        reason: "insufficient-evidence",
        message: `Audit check '${q.id}' answered YES without concrete evidence ("${ans.evidence}")`,
        action:
          "Provide one concise sentence citing the concrete diff behavior, type rationale, or file reference relationship (not a bare 'yes'/'ok').",
      });
      continue;
    }

    // Anti-excuse #1: Reject classifying UI layout / color / CSS visual changes as `style`
    if (
      q.category === "type-accuracy" &&
      q.commitType === "style" &&
      hasAffirmativeClause(ans.evidence, STYLE_VISUAL_CLAIM_RE)
    ) {
      failures.push({
        id: q.id,
        reason: "invalid-style-excuse",
        message: `Audit check '${q.id}' justified type 'style' using UI/layout/color/CSS changes ("${ans.evidence}")`,
        action: q.ifNo,
      });
      continue;
    }

    // Anti-excuse #2: Reject convenience-bundling excuses on atomicity
    if (
      q.category === "atomic-cohesion" &&
      hasAffirmativeClause(ans.evidence, CONVENIENCE_BUNDLING_EXCUSE_RE)
    ) {
      failures.push({
        id: q.id,
        reason: "invalid-bundling-excuse",
        message: `Audit check '${q.id}' cited convenience/co-editing instead of real code/reference cohesion ("${ans.evidence}")`,
        action: q.ifNo,
      });
      continue;
    }

    verified.push({
      id: q.id,
      pass: true,
      evidence: ans.evidence,
    });
  }

  return {
    passed: failures.length === 0,
    total: questions.length,
    verified,
    failures,
  };
}

/**
 * Format commit audit questions + `--attest` template for non-interactive AI agent runs.
 * @param {ReturnType<typeof buildCommitAuditQuestions>} questions
 */
export function formatCommitAuditChallengeText(questions) {
  const lines = [
    `AUDIT REQUIRED: ${questions.length} verification item(s) must be confirmed before committing.`,
    "",
  ];

  questions.forEach((q, idx) => {
    lines.push(`${idx + 1}. [${q.id}] ${q.question}`);
    lines.push(`   If NO -> ${q.ifNo}`);
  });

  const template = questions.map((q) => ({
    id: q.id,
    pass: true,
    evidence: "<one concise sentence citing the concrete diff, type rationale, or file reference link>",
  }));

  lines.push("");
  lines.push("Re-run with --attest '<JSON>' answering every item above, e.g.:");
  lines.push(JSON.stringify({ answers: template }, null, 2));
  return lines.join("\n");
}

/**
 * Run interactive TTY y/n audit for human users in a terminal.
 * @param {ReturnType<typeof buildCommitAuditQuestions>} questions
 */
export async function runInteractiveCommitAudit(questions) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const answers = [];
  try {
    console.log(`ccc-commit interactive audit (${questions.length} item(s)):\n`);
    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i];
      console.log(`[${i + 1}/${questions.length}] ${q.question}`);
      const yn = (await rl.question("  Confirm? [y/n]: ")).trim().toLowerCase();
      const pass = yn === "y" || yn === "yes";
      let evidence = "";
      if (pass) {
        evidence = (await rl.question("  Brief evidence (one short note): ")).trim();
      } else {
        console.log(`  -> Action needed: ${q.ifNo}`);
      }
      answers.push({ id: q.id, pass, evidence });
      console.log("");
    }
  } finally {
    rl.close();
  }

  return evaluateCommitAttestation(questions, { answers });
}
