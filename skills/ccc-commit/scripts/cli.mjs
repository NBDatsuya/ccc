#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  buildCommitAuditQuestions,
  evaluateCommitAttestation,
  formatCommitAuditChallengeText,
  runInteractiveCommitAudit,
} from "./audit.mjs";
import { getTypeCatalog, loadConfig } from "./shared/config.mjs";
import { runInteractiveConfigure } from "./configure.mjs";
import {
  collectStagedContext,
  formatStagedContextText,
  lintCommitWithDiff,
  mergeLintResults,
} from "./diff-rules.mjs";
import { parseCommit } from "./shared/parser.mjs";
import { formatDiagnosticsText, lintCommit } from "./rules.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SKILL_DIR = path.resolve(__dirname, "..");

const RUNTIME_FILES = ["cli.mjs", "rules.mjs", "diff-rules.mjs", "audit.mjs", "configure.mjs"];
const SHARED_RUNTIME_FILES = ["parser.mjs", "config.mjs"];

function printHelp() {
  console.log(`ccc-commit CLI (zero-dependency Conventional Commits linter & audit gate)

Usage:
  node cli.mjs context [--cwd <dir>] [--format text|json]
  node cli.mjs lint [options] <file | ->
  node cli.mjs lint [options] -m "<commit message>"
  node cli.mjs audit [options] <file | ->
  node cli.mjs audit [options] -m "<commit message>"
  node cli.mjs parse [options] <file | ->
  node cli.mjs configure [--output <path>]
  node cli.mjs install [--with-hook] [--cwd <dir>]

Commands:
  context     Summarize staged diff, file roles, reference clusters, and working-tree scope.
  lint        Lint a commit message file, stdin ('-'), or inline message ('-m').
  audit       Run Conventional Commits lint + staged-diff rules + per-item audit gate:
                - Human TTY (--interactive): interactive y/n prompts
                - AI Agent (non-TTY): outputs questions (exit 3), then verifies --attest '<json>'
  parse       Parse a commit message into a structured AST (JSON by default).
  configure   Interactive configurator that writes ccc.toml (alias: setup).
  install     Configure git commit.template and optionally install commit-msg hook.

Options (lint / audit / parse / context):
  -c, --config <path>      Explicit path to ccc.toml
  -m, --message <text>     Pass commit message inline instead of file or stdin
  -f, --format <fmt>       Output format: text | json
  --staged                 Also run staged-diff & semantic auxiliary rules during 'lint'
  --no-git                 Skip Git staged-diff checks during 'audit' (message checks only)
  --strict                 Treat warnings as errors (lint / audit)
  --interactive            Force interactive TTY y/n audit prompts (audit)
  --questions-only         Print audit questions and exit 0 without requiring --attest (audit)
  --attest <json|@file|->  Submit JSON attestation answers for non-interactive audit
  --cwd <dir>              Working directory for Git and ccc.toml discovery
  -h, --help               Show this help message
`);
}

/**
 * Read entire stdin synchronously as UTF-8.
 * @returns {string}
 */
function readStdinSync() {
  return fs.readFileSync(0, "utf8");
}

/**
 * Load raw commit message from inline `-m`, stdin (`-`), or a file path.
 * @param {{ message: string | null, target: string | null }} input
 * @returns {string}
 */
function readCommitInput({ message, target }) {
  if (message !== null) {
    return message;
  }
  if (!target) {
    throw new Error("Missing commit message target (file path, '-' for stdin, or '-m <text>')");
  }
  if (target === "-") {
    return readStdinSync();
  }
  if (!fs.existsSync(target)) {
    throw new Error(`Commit message file not found: ${target}`);
  }
  return fs.readFileSync(target, "utf8");
}

/**
 * Parse CLI flags shared by `context`, `lint`, `audit`, and `parse`.
 * @param {string[]} args
 * @param {"text" | "json"} defaultFormat
 */
function parseCommonArgs(args, defaultFormat) {
  const opts = {
    configPath: null,
    message: null,
    target: null,
    format: defaultFormat,
    strict: false,
    staged: false,
    noGit: false,
    interactive: false,
    questionsOnly: false,
    attest: null,
    cwd: process.cwd(),
    help: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "-c" || arg === "--config") {
      opts.configPath = args[++i] ?? null;
      if (!opts.configPath) throw new Error(`${arg} requires a file path`);
    } else if (arg === "-m" || arg === "--message") {
      opts.message = args[++i] ?? null;
      if (opts.message === null) throw new Error(`${arg} requires a message string`);
    } else if (arg === "-f" || arg === "--format") {
      opts.format = args[++i] ?? defaultFormat;
      if (opts.format !== "text" && opts.format !== "json") {
        throw new Error(`Invalid format '${opts.format}' (expected 'text' or 'json')`);
      }
    } else if (arg === "--strict") {
      opts.strict = true;
    } else if (arg === "--staged") {
      opts.staged = true;
    } else if (arg === "--no-git") {
      opts.noGit = true;
    } else if (arg === "--interactive") {
      opts.interactive = true;
    } else if (arg === "--questions-only") {
      opts.questionsOnly = true;
    } else if (arg === "--attest") {
      opts.attest = args[++i] ?? null;
      if (opts.attest === null) throw new Error("--attest requires JSON string, @file, or '-'");
    } else if (arg === "--cwd") {
      opts.cwd = args[++i] ?? process.cwd();
    } else if (arg === "-") {
      opts.target = "-";
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      opts.target = arg;
    }
  }

  return opts;
}

/**
 * Load JSON attestation payload from inline JSON, `@file`, or stdin (`-`).
 * @param {string} attestArg
 * @param {string} cwd
 */
function loadAttestationPayload(attestArg, cwd) {
  let raw;
  if (attestArg === "-") {
    raw = readStdinSync();
  } else if (attestArg.startsWith("@")) {
    const filePath = path.resolve(cwd, attestArg.slice(1));
    if (!fs.existsSync(filePath)) {
      throw new Error(`Attestation file not found: ${filePath}`);
    }
    raw = fs.readFileSync(filePath, "utf8");
  } else {
    raw = attestArg;
  }

  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in --attest: ${err.message}`);
  }
}

/**
 * Install commit.template and optionally the commit-msg Git hook into a Git repo.
 * @param {{ withHook?: boolean, cwd?: string }} [options]
 */
export function installGitIntegration(options = {}) {
  const cwd = options.cwd || process.cwd();
  const withHook = Boolean(options.withHook);

  let repoRoot;
  try {
    repoRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    throw new Error("Not inside a Git repository. Run inside a Git repo.");
  }

  const templateSrc = path.join(SKILL_DIR, "assets", "gitmessage.txt");
  if (!fs.existsSync(templateSrc)) {
    throw new Error(`Missing commit template at ${templateSrc}`);
  }

  execFileSync("git", ["-C", repoRoot, "config", "commit.template", templateSrc], {
    stdio: "ignore",
  });
  console.log(`Configured commit.template -> ${templateSrc}`);

  if (withHook) {
    const hooksRel = execFileSync("git", ["-C", repoRoot, "rev-parse", "--git-path", "hooks"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    const hooksDir = path.isAbsolute(hooksRel) ? hooksRel : path.join(repoRoot, hooksRel);
    const runtimeDest = path.join(hooksDir, "ccc-commit");
    const sharedDest = path.join(runtimeDest, "shared");

    fs.mkdirSync(sharedDest, { recursive: true });
    for (const file of RUNTIME_FILES) {
      fs.copyFileSync(path.join(__dirname, file), path.join(runtimeDest, file));
    }
    for (const file of SHARED_RUNTIME_FILES) {
      fs.copyFileSync(path.join(__dirname, "shared", file), path.join(sharedDest, file));
    }

    const hookDest = path.join(hooksDir, "commit-msg");
    // Preserve LF line endings when writing commit-msg hook
    const hookContent = fs.readFileSync(path.join(__dirname, "commit-msg"), "utf8").replace(/\r\n?/g, "\n");
    fs.writeFileSync(hookDest, hookContent, { encoding: "utf8", mode: 0o755 });
    try {
      fs.chmodSync(hookDest, 0o755);
    } catch {
      // Ignore chmod errors on filesystems that do not support POSIX mode bits.
    }

    console.log(`Installed commit-msg hook -> ${hookDest}`);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help") {
    printHelp();
    process.exit(0);
  }

  const command = argv[0];
  const rest = argv.slice(1);

  try {
    if (command === "context") {
      const opts = parseCommonArgs(rest, "json");
      if (opts.help) {
        printHelp();
        process.exit(0);
      }
      const ctx = collectStagedContext({ cwd: opts.cwd });
      if (!ctx) {
        throw new Error("Not inside a Git repository. Run 'context' inside a Git repo.");
      }
      if (opts.format === "json") {
        console.log(JSON.stringify(ctx, null, 2));
      } else {
        console.log(formatStagedContextText(ctx));
      }
      process.exit(0);
    }

    if (command === "lint") {
      const opts = parseCommonArgs(rest, "text");
      if (opts.help) {
        printHelp();
        process.exit(0);
      }
      const config = loadConfig({ cwd: opts.cwd, configPath: opts.configPath });
      const raw = readCommitInput(opts);
      let result = lintCommit(raw, config);
      let stagedContext = null;

      if (opts.staged && !result.ignored) {
        stagedContext = collectStagedContext({ cwd: opts.cwd });
        const diffResult = lintCommitWithDiff(result.parsed, stagedContext, config);
        result = mergeLintResults(result, diffResult);
      }

      const passed = result.valid && (!opts.strict || result.warnings.length === 0);

      if (opts.format === "json") {
        const payload = {
          valid: passed,
          ignored: result.ignored,
          matchedIgnorePattern: result.matchedIgnorePattern,
          configPath: config.configPath,
          errors: result.errors,
          warnings: result.warnings,
          parsed: result.parsed,
          ...(opts.staged ? { stagedCount: stagedContext?.stagedCount ?? 0 } : {}),
        };
        console.log(JSON.stringify(payload, null, 2));
      } else {
        const output = formatDiagnosticsText(result);
        if (passed) {
          console.log(output);
        } else {
          console.error(output);
        }
      }

      process.exit(passed ? 0 : 1);
    }

    if (command === "audit") {
      const opts = parseCommonArgs(rest, "text");
      if (opts.help) {
        printHelp();
        process.exit(0);
      }
      if (opts.target === "-" && opts.attest === "-") {
        throw new Error("Cannot read both commit message and --attest from stdin ('-')");
      }

      const config = loadConfig({ cwd: opts.cwd, configPath: opts.configPath });
      const raw = readCommitInput(opts);
      const baseLint = lintCommit(raw, config);

      if (baseLint.ignored) {
        if (opts.format === "json") {
          console.log(
            JSON.stringify(
              {
                stage: "audit",
                passed: true,
                ignored: true,
                matchedIgnorePattern: baseLint.matchedIgnorePattern,
                questions: [],
              },
              null,
              2,
            ),
          );
        } else {
          console.log(formatDiagnosticsText(baseLint));
        }
        process.exit(0);
      }

      const stagedContext = opts.noGit ? null : collectStagedContext({ cwd: opts.cwd });
      const diffLint = lintCommitWithDiff(baseLint.parsed, stagedContext, config);
      const merged = mergeLintResults(baseLint, diffLint);
      const lintPassed = merged.valid && (!opts.strict || merged.warnings.length === 0);

      if (!lintPassed) {
        if (opts.format === "json") {
          console.log(
            JSON.stringify(
              {
                stage: "lint",
                passed: false,
                configPath: config.configPath,
                errors: merged.errors,
                warnings: merged.warnings,
                parsed: merged.parsed,
              },
              null,
              2,
            ),
          );
        } else {
          console.error(formatDiagnosticsText(merged));
        }
        process.exit(1);
      }

      const questions = buildCommitAuditQuestions(merged.parsed, stagedContext, diffLint);
      if (questions.length === 0) {
        if (opts.format === "json") {
          console.log(
            JSON.stringify(
              { stage: "audit", passed: true, questions: [], warnings: merged.warnings },
              null,
              2,
            ),
          );
        } else {
          console.log("PASS: No commit audit items required.");
        }
        process.exit(0);
      }

      // Path A: Attestation submitted (AI agent phase 2)
      if (opts.attest !== null) {
        const payload = loadAttestationPayload(opts.attest, opts.cwd);
        const evaluation = evaluateCommitAttestation(questions, payload);
        if (opts.format === "json") {
          console.log(
            JSON.stringify(
              {
                stage: "attestation",
                passed: evaluation.passed,
                warnings: merged.warnings,
                verified: evaluation.verified,
                failures: evaluation.failures,
              },
              null,
              2,
            ),
          );
        } else if (evaluation.passed) {
          console.log(`PASS: Static lint and all ${evaluation.total} commit audit item(s) verified.`);
          for (const v of evaluation.verified) {
            console.log(`  [OK] ${v.id}: ${v.evidence}`);
          }
        } else {
          console.error(
            `FAIL: ${evaluation.failures.length} of ${evaluation.total} commit audit item(s) failed:`,
          );
          for (const f of evaluation.failures) {
            console.error(`  [FAIL] ${f.id} (${f.reason}): ${f.message}`);
            console.error(`         action: ${f.action}`);
          }
        }
        process.exit(evaluation.passed ? 0 : 1);
      }

      // Path B: Interactive TTY y/n audit for human users
      if (
        opts.interactive ||
        (process.stdin.isTTY &&
          !opts.questionsOnly &&
          opts.format === "text" &&
          opts.target !== "-")
      ) {
        const evaluation = await runInteractiveCommitAudit(questions);
        if (evaluation.passed) {
          console.log(`PASS: All ${evaluation.total} commit audit item(s) confirmed.`);
          process.exit(0);
        }
        console.error(`FAIL: ${evaluation.failures.length} commit audit item(s) require revision:`);
        for (const f of evaluation.failures) {
          console.error(`  [FAIL] ${f.id}: ${f.message}`);
          console.error(`         action: ${f.action}`);
        }
        process.exit(1);
      }

      // Path C: Non-interactive AI Agent Phase 1 (Challenge)
      if (opts.format === "json") {
        console.log(
          JSON.stringify(
            {
              stage: "challenge",
              status: "AUDIT_REQUIRED",
              warnings: merged.warnings,
              stagedSummary: stagedContext
                ? {
                    stagedCount: stagedContext.stagedCount,
                    clusters: stagedContext.clusters,
                    unstagedCount: stagedContext.unstagedFiles.length,
                    untrackedCount: stagedContext.untrackedFiles.length,
                  }
                : null,
              questions,
            },
            null,
            2,
          ),
        );
      } else {
        if (merged.warnings.length > 0) {
          console.log(formatDiagnosticsText(merged));
          console.log("");
        }
        console.log(formatCommitAuditChallengeText(questions));
      }
      process.exit(opts.questionsOnly ? 0 : 3);
    }

    if (command === "parse") {
      const opts = parseCommonArgs(rest, "json");
      if (opts.help) {
        printHelp();
        process.exit(0);
      }
      const config = loadConfig({ cwd: opts.cwd, configPath: opts.configPath });
      const raw = readCommitInput(opts);
      const parsed = parseCommit(raw);
      const typeCatalog = getTypeCatalog(config);
      const typeMeta = parsed.type ? typeCatalog[parsed.type] || null : null;

      const output = {
        ...parsed,
        changelogSection: typeMeta ? typeMeta.changelog_section : "none",
        semverBump: parsed.isBreaking
          ? "major"
          : typeMeta
            ? typeMeta.semver_bump
            : "none",
      };

      if (opts.format === "json") {
        console.log(JSON.stringify(output, null, 2));
      } else {
        console.log(`type: ${parsed.type ?? "(none)"}`);
        console.log(`scope: ${parsed.scope ?? "(none)"}`);
        console.log(`breaking: ${parsed.isBreaking}`);
        console.log(`subject: ${parsed.subject ?? "(none)"}`);
        console.log(`changelogSection: ${output.changelogSection}`);
        console.log(`semverBump: ${output.semverBump}`);
        if (parsed.breakingChanges.length > 0) {
          console.log("breakingChanges:");
          for (const bc of parsed.breakingChanges) {
            console.log(`  - [${bc.source}] ${bc.description}`);
          }
        }
      }
      process.exit(0);
    }

    if (command === "configure" || command === "setup") {
      let outputPath = "ccc.toml";
      let cwd = process.cwd();
      for (let i = 0; i < rest.length; i += 1) {
        if (rest[i] === "-o" || rest[i] === "--output") {
          outputPath = rest[++i] || "ccc.toml";
        } else if (rest[i] === "--cwd") {
          cwd = rest[++i] || process.cwd();
        } else if (rest[i] === "-h" || rest[i] === "--help") {
          printHelp();
          process.exit(0);
        }
      }
      await runInteractiveConfigure({
        outputPath,
        cwd,
        onInstallGit: (withHook) => installGitIntegration({ withHook, cwd }),
      });
      process.exit(0);
    }

    if (command === "install") {
      let withHook = false;
      let cwd = process.cwd();
      for (let i = 0; i < rest.length; i += 1) {
        if (rest[i] === "--with-hook") {
          withHook = true;
        } else if (rest[i] === "--cwd") {
          cwd = rest[++i] || process.cwd();
        } else if (rest[i] === "-h" || rest[i] === "--help") {
          printHelp();
          process.exit(0);
        } else {
          throw new Error(`Unknown install option: ${rest[i]}`);
        }
      }
      installGitIntegration({ withHook, cwd });
      process.exit(0);
    }

    throw new Error(`Unknown command: ${command}`);
  } catch (err) {
    console.error(`ccc-commit error: ${err.message}`);
    process.exit(2);
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  main();
}
