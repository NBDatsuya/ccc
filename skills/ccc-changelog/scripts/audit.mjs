import process from "node:process";
import readline from "node:readline/promises";

/**
 * Two-phase Per-Item Audit Gate for ccc-changelog:
 * - Interactive TTY (humans): prompts y/n + short rationale per item in terminal.
 * - Non-interactive shell (AI agents): outputs targeted audit questions (exit 3)
 *   and verifies structured per-item attestations (`--attest`) with required evidence,
 *   rejecting blind rubber-stamping or circular "because there was a fix commit" excuses.
 */

const RUBBER_STAMP_EVIDENCE_RE =
  /^(?:yes|y|ok|okay|done|confirmed|pass|passed|true|checked|good|lgtm|是的|好的|确认|已确认|通过|没问题|对的)[.!。！\s]*$/i;

const CIRCULAR_FIX_COMMIT_EXCUSE_RE =
  /(?:\b(?:fix|bugfix)\s+commit\b|\bgit\s+log\b|\bcommit\s+(?:message|subject|prefix|history)\b|saw\s+a\s+fix|because\s+of\s+(?:the\s+)?fix:|因为.*fix.*提交|看到.*fix|提交记录里.*fix|按\s*commit\s*类型)/i;

/**
 * Truncate an entry text cleanly for question display.
 * @param {string} text
 * @param {number} [maxLen]
 */
function snippet(text, maxLen = 80) {
  const s = String(text ?? "").trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 3)}...` : s;
}

/**
 * Generate targeted per-item verification questions from parsed Unreleased entries and Git context.
 * @param {object} parsedChangelog
 * @param {object | null} [gitContext]
 * @returns {Array<{
 *   id: string,
 *   category: "fixed-vs-added" | "changed-vs-added" | "user-perspective" | "net-diff",
 *   entryId: string | null,
 *   section: string | null,
 *   question: string,
 *   ifNo: string,
 * }>}
 */
export function buildAuditQuestions(parsedChangelog, gitContext = null) {
  const unreleased = parsedChangelog?.unreleased;
  if (!unreleased) return [];

  const allEntries = unreleased.sections.flatMap((s) => s.entries);
  if (allEntries.length === 0) return [];

  const hasPriorRelease = gitContext ? Boolean(gitContext.hasPriorRelease) : true;
  const baseLabel = gitContext?.baseRef
    ? gitContext.baseRef
    : hasPriorRelease
      ? "the last released version"
      : (gitContext?.commits?.length ?? 0) === 0
        ? "an initial repository with no prior Git history"
        : "previously delivered commits (note: this repo has no Git tags)";
  const hasAdded = allEntries.some((e) => e.section === "Added");
  const questions = [];

  for (const entry of allEntries) {
    // 1. Fixed vs Added gate: specifically catches agents blindly writing Fixed for unreleased feature bugs
    if (entry.section === "Fixed") {
      questions.push({
        id: `fixed-released-${entry.id}`,
        category: "fixed-vs-added",
        entryId: entry.id,
        section: "Fixed",
        question: `Entry ${entry.id} [Fixed]: "${snippet(entry.text)}" — Was this bug already reproducible in ${baseLabel} (not introduced and fixed inside this unreleased window)?`,
        ifNo: `Remove ${entry.id} from '### Fixed' and fold it into its parent '### Added' entry (or delete it if the bug never shipped).`,
      });
    }

    // 2. Changed vs Added gate: catches unreleased feature polish leaking into Changed
    if (entry.section === "Changed" && hasAdded) {
      questions.push({
        id: `changed-released-${entry.id}`,
        category: "changed-vs-added",
        entryId: entry.id,
        section: "Changed",
        question: `Entry ${entry.id} [Changed]: "${snippet(entry.text)}" — Does this alter behavior that was already shipped in ${baseLabel} (rather than polishing/reworking an unreleased 'Added' feature)?`,
        ifNo: `Merge ${entry.id} into the corresponding '### Added' entry in its final form instead of keeping a separate '### Changed' line.`,
      });
    }

    // 3. User-perspective gate for every entry
    questions.push({
      id: `user-perspective-${entry.id}`,
      category: "user-perspective",
      entryId: entry.id,
      section: entry.section,
      question: `Entry ${entry.id} [${entry.section}]: "${snippet(entry.text)}" — Is this written from the end-user / caller viewpoint describing an observable effect (not internal code structure or developer steps)?`,
      ifNo: `Rewrite ${entry.id} to lead with the observable effect for users/callers, or drop it if users cannot notice the change.`,
    });
  }

  // 4. Global net-diff & no-intermediate-state gate
  questions.push({
    id: "net-diff-no-intermediate",
    category: "net-diff",
    entryId: null,
    section: null,
    question:
      "Overall Unreleased section: Have all intermediate A -> B -> C states been collapsed to the final net result, with any reworked Unreleased entries edited in place rather than appended as duplicates?",
    ifNo: "Collapse transitional states into one final-result entry per change and edit existing Unreleased entries in place.",
  });

  return questions;
}

/**
 * Normalize raw attestation input into a Map<id, { pass: boolean | null, evidence: string }>.
 * Supports:
 *   - Array: [{ id, pass, evidence }]
 *   - Object with answers array: { answers: [{ id, pass, evidence }] }
 *   - Map object: { "<id>": { pass, evidence } }
 * @param {unknown} rawAttestation
 */
function normalizeAttestationMap(rawAttestation) {
  const map = new Map();
  let items = [];

  if (Array.isArray(rawAttestation)) {
    items = rawAttestation;
  } else if (rawAttestation && typeof rawAttestation === "object") {
    if (Array.isArray(rawAttestation.answers)) {
      items = rawAttestation.answers;
    } else {
      for (const [id, val] of Object.entries(rawAttestation)) {
        if (val && typeof val === "object") {
          items.push({ id, ...val });
        } else {
          items.push({ id, pass: val, evidence: "" });
        }
      }
    }
  }

  for (const item of items) {
    if (!item || typeof item.id !== "string") continue;
    let pass = null;
    if (typeof item.pass === "boolean") {
      pass = item.pass;
    } else if (typeof item.answer === "boolean") {
      pass = item.answer;
    } else if (typeof item.pass === "string" || typeof item.answer === "string") {
      const rawVal = String(item.pass ?? item.answer).trim().toLowerCase();
      if (rawVal === "y" || rawVal === "yes" || rawVal === "true") pass = true;
      else if (rawVal === "n" || rawVal === "no" || rawVal === "false") pass = false;
    }

    const evidence = typeof item.evidence === "string" ? item.evidence.trim() : "";
    map.set(item.id, { pass, evidence });
  }

  return map;
}

/**
 * Evaluate a submitted attestation against the generated audit questions.
 * @param {ReturnType<typeof buildAuditQuestions>} questions
 * @param {unknown} rawAttestation
 */
export function evaluateAttestation(questions, rawAttestation) {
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
        action: "Provide one concise sentence citing the concrete observable user effect or released baseline behavior (not a bare 'yes'/'ok').",
      });
      continue;
    }

    if (
      (q.category === "fixed-vs-added" || q.category === "changed-vs-added") &&
      CIRCULAR_FIX_COMMIT_EXCUSE_RE.test(ans.evidence)
    ) {
      failures.push({
        id: q.id,
        reason: "circular-commit-excuse",
        message: `Audit check '${q.id}' cited commit history/type ("${ans.evidence}") instead of verifying whether the behavior existed in the previous release`,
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
 * Format audit questions + attestation template for non-interactive AI agent runs.
 * @param {ReturnType<typeof buildAuditQuestions>} questions
 */
export function formatAuditChallengeText(questions) {
  const lines = [
    `AUDIT REQUIRED: ${questions.length} verification item(s) must be confirmed before finalizing CHANGELOG.`,
    "",
  ];

  questions.forEach((q, idx) => {
    lines.push(`${idx + 1}. [${q.id}] ${q.question}`);
    lines.push(`   If NO -> ${q.ifNo}`);
  });

  const template = questions.map((q) => ({
    id: q.id,
    pass: true,
    evidence: "<one concise sentence citing the observable user effect or released behavior>",
  }));

  lines.push("");
  lines.push("Re-run with --attest '<JSON>' answering every item above, e.g.:");
  lines.push(JSON.stringify({ answers: template }, null, 2));
  return lines.join("\n");
}

/**
 * Run interactive TTY y/n audit for human users in a terminal.
 * @param {ReturnType<typeof buildAuditQuestions>} questions
 */
export async function runInteractiveAudit(questions) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const answers = [];
  try {
    console.log(`ccc-changelog interactive audit (${questions.length} item(s)):\n`);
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

  return evaluateAttestation(questions, { answers });
}
