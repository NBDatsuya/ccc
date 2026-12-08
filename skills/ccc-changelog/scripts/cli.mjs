#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  buildAuditQuestions,
  evaluateAttestation,
  formatAuditChallengeText,
  runInteractiveAudit,
} from "./audit.mjs";
import { parseChangelog } from "./changelog-parser.mjs";
import {
  collectGitContext,
  formatChangelogDiagnosticsText,
  lintChangelog,
} from "./rules.mjs";
import { loadConfig } from "./shared/config.mjs";

const __filename = fileURLToPath(import.meta.url);

function printHelp() {
  console.log(`ccc-changelog CLI (Keep a Changelog 1.1.0 + changelog-principle linter & audit gate)

Usage:
  node cli.mjs context [--base <ref>] [--cwd <dir>] [--format json|text]
  node cli.mjs lint [options] [file | -]
  node cli.mjs audit [options] [file | -]
  node cli.mjs parse [options] [file | -]

Commands:
  context   Summarize net diff (<base>..working-tree), breaking changes, and parsed commits.
  lint      Run deterministic Keep a Changelog & net-diff lint rules (exit 0 or 1).
  audit     Run lint + per-item audit gate:
              - Human TTY (--interactive): interactive y/n prompts
              - AI Agent (non-TTY): outputs questions (exit 3), then verifies --attest '<json>'
  parse     Parse CHANGELOG into a structured JSON AST.

Options:
  -c, --config <path>      Explicit path to ccc.toml
  -b, --base <ref>         Base Git ref/tag for net-diff checks (default: latest reachable tag)
  --no-git                 Skip Git history/net-diff checks (static changelog lint only)
  -f, --format <fmt>       Output format: text | json
  --strict                 Treat warnings as errors
  --interactive            Force interactive TTY y/n audit prompts
  --questions-only         Print audit questions and exit 0 without requiring --attest
  --attest <json|@file|->  Submit JSON attestation answers for non-interactive audit
  --cwd <dir>              Working directory for Git and ccc.toml discovery
  -h, --help               Show this help message
`);
}

function readStdinSync() {
  return fs.readFileSync(0, "utf8");
}

function parseArgs(args, defaultFormat) {
  const opts = {
    configPath: null,
    baseRef: null,
    noGit: false,
    format: defaultFormat,
    strict: false,
    interactive: false,
    questionsOnly: false,
    attest: null,
    cwd: process.cwd(),
    target: null,
    help: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "-c" || arg === "--config") {
      opts.configPath = args[++i] ?? null;
      if (!opts.configPath) throw new Error(`${arg} requires a file path`);
    } else if (arg === "-b" || arg === "--base") {
      opts.baseRef = args[++i] ?? null;
      if (!opts.baseRef) throw new Error(`${arg} requires a git ref`);
    } else if (arg === "--no-git") {
      opts.noGit = true;
    } else if (arg === "-f" || arg === "--format") {
      opts.format = args[++i] ?? defaultFormat;
      if (opts.format !== "text" && opts.format !== "json") {
        throw new Error(`Invalid format '${opts.format}' (expected 'text' or 'json')`);
      }
    } else if (arg === "--strict") {
      opts.strict = true;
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
 * Resolve changelog content from `-` (stdin), explicit path, or default CHANGELOG / CHANGELOG.md.
 */
function readChangelogInput(opts, config) {
  if (opts.target === "-") {
    return { path: "<stdin>", content: readStdinSync() };
  }

  if (opts.target) {
    const resolved = path.resolve(opts.cwd, opts.target);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Changelog file not found: ${resolved}`);
    }
    return { path: resolved, content: fs.readFileSync(resolved, "utf8") };
  }

  const candidates = [config.changelog?.file || "CHANGELOG", "CHANGELOG", "CHANGELOG.md"];
  for (const name of candidates) {
    const full = path.resolve(opts.cwd, name);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      return { path: full, content: fs.readFileSync(full, "utf8") };
    }
  }

  throw new Error(
    `No CHANGELOG file found in ${opts.cwd} (tried ${Array.from(new Set(candidates)).join(", ")})`,
  );
}

/**
 * Parse --attest payload from inline JSON, `@filepath`, or stdin (`-`).
 */
function loadAttestationPayload(spec, cwd) {
  let raw;
  if (spec === "-") {
    raw = readStdinSync();
  } else if (spec.startsWith("@")) {
    const filePath = path.resolve(cwd, spec.slice(1));
    if (!fs.existsSync(filePath)) {
      throw new Error(`Attestation file not found: ${filePath}`);
    }
    raw = fs.readFileSync(filePath, "utf8");
  } else {
    raw = spec;
  }

  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid --attest JSON: ${err.message}`);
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
      const opts = parseArgs(rest, "json");
      if (opts.help) {
        printHelp();
        process.exit(0);
      }
      const config = loadConfig({ cwd: opts.cwd, configPath: opts.configPath });
      const ctx = collectGitContext({ cwd: opts.cwd, baseRef: opts.baseRef, config });

      if (opts.format === "json") {
        console.log(JSON.stringify(ctx, null, 2));
      } else {
        console.log(`baseRef: ${ctx.baseRef ?? "(initial release — no prior tags)"}`);
        console.log(
          `netFiles: +${ctx.netFiles.added.length} added, ~${ctx.netFiles.modified.length} modified, -${ctx.netFiles.deleted.length} deleted, R${ctx.netFiles.renamed.length} renamed`,
        );
        console.log(`commits in range: ${ctx.commits.length}`);
        console.log(`breaking commits: ${ctx.breakingCommits.length}`);
        for (const bc of ctx.breakingCommits) {
          console.log(`  - ${bc.hash} ${bc.header}`);
        }
        if (ctx.nonConventionalCommits.length > 0) {
          console.log(`non-conventional commits: ${ctx.nonConventionalCommits.length}`);
          for (const nc of ctx.nonConventionalCommits) {
            console.log(`  - ${nc.hash} ${nc.header}`);
          }
        }
      }
      process.exit(0);
    }

    if (command === "parse") {
      const opts = parseArgs(rest, "json");
      if (opts.help) {
        printHelp();
        process.exit(0);
      }
      const config = loadConfig({ cwd: opts.cwd, configPath: opts.configPath });
      const input = readChangelogInput(opts, config);
      const parsed = parseChangelog(input.content);

      if (opts.format === "json") {
        console.log(JSON.stringify(parsed, null, 2));
      } else {
        console.log(`file: ${input.path}`);
        console.log(`versions: ${parsed.versions.length}`);
        if (parsed.unreleased) {
          for (const sec of parsed.unreleased.sections) {
            console.log(`  ### ${sec.name} (${sec.entries.length})`);
            for (const e of sec.entries) {
              console.log(`    - [${e.id}] ${e.text}`);
            }
          }
        }
      }
      process.exit(0);
    }

    if (command === "lint") {
      const opts = parseArgs(rest, "text");
      if (opts.help) {
        printHelp();
        process.exit(0);
      }
      const config = loadConfig({ cwd: opts.cwd, configPath: opts.configPath });
      const input = readChangelogInput(opts, config);
      const gitContext = opts.noGit
        ? null
        : collectGitContext({ cwd: opts.cwd, baseRef: opts.baseRef, config });
      const result = lintChangelog(input.content, { config, gitContext });
      const passed = result.valid && (!opts.strict || result.warnings.length === 0);

      if (opts.format === "json") {
        console.log(
          JSON.stringify(
            {
              valid: passed,
              file: input.path,
              baseRef: gitContext?.baseRef ?? null,
              errors: result.errors,
              warnings: result.warnings,
              unreleased: result.parsed.unreleased,
            },
            null,
            2,
          ),
        );
      } else {
        const text = formatChangelogDiagnosticsText(result);
        if (passed) console.log(text);
        else console.error(text);
      }
      process.exit(passed ? 0 : 1);
    }

    if (command === "audit") {
      const opts = parseArgs(rest, "text");
      if (opts.help) {
        printHelp();
        process.exit(0);
      }
      const config = loadConfig({ cwd: opts.cwd, configPath: opts.configPath });
      const input = readChangelogInput(opts, config);
      const gitContext = opts.noGit
        ? null
        : collectGitContext({ cwd: opts.cwd, baseRef: opts.baseRef, config });
      const lintResult = lintChangelog(input.content, { config, gitContext });
      const lintPassed = lintResult.valid && (!opts.strict || lintResult.warnings.length === 0);

      if (!lintPassed) {
        if (opts.format === "json") {
          console.log(
            JSON.stringify(
              {
                stage: "lint",
                passed: false,
                errors: lintResult.errors,
                warnings: lintResult.warnings,
              },
              null,
              2,
            ),
          );
        } else {
          console.error(formatChangelogDiagnosticsText(lintResult));
        }
        process.exit(1);
      }

      const questions = buildAuditQuestions(lintResult.parsed, gitContext);
      if (questions.length === 0) {
        if (opts.format === "json") {
          console.log(JSON.stringify({ stage: "audit", passed: true, questions: [], warnings: lintResult.warnings }, null, 2));
        } else {
          console.log("PASS: No Unreleased entries require audit.");
        }
        process.exit(0);
      }

      // Path A: Attestation submitted (AI agent phase 2)
      if (opts.attest !== null) {
        const payload = loadAttestationPayload(opts.attest, opts.cwd);
        const evaluation = evaluateAttestation(questions, payload);
        if (opts.format === "json") {
          console.log(
            JSON.stringify(
              {
                stage: "attestation",
                passed: evaluation.passed,
                warnings: lintResult.warnings,
                verified: evaluation.verified,
                failures: evaluation.failures,
              },
              null,
              2,
            ),
          );
        } else if (evaluation.passed) {
          console.log(`PASS: Static lint and all ${evaluation.total} audit item(s) verified.`);
          for (const v of evaluation.verified) {
            console.log(`  [OK] ${v.id}: ${v.evidence}`);
          }
        } else {
          console.error(`FAIL: ${evaluation.failures.length} of ${evaluation.total} audit item(s) failed:`);
          for (const f of evaluation.failures) {
            console.error(`  [FAIL] ${f.id} (${f.reason}): ${f.message}`);
            console.error(`         action: ${f.action}`);
          }
        }
        process.exit(evaluation.passed ? 0 : 1);
      }

      // Path B: Interactive TTY y/n audit for human users
      if (opts.interactive || (process.stdin.isTTY && !opts.questionsOnly && opts.format === "text")) {
        const evaluation = await runInteractiveAudit(questions);
        if (evaluation.passed) {
          console.log(`PASS: All ${evaluation.total} audit item(s) confirmed.`);
          process.exit(0);
        }
        console.error(`FAIL: ${evaluation.failures.length} audit item(s) require revision:`);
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
              warnings: lintResult.warnings,
              questions,
            },
            null,
            2,
          ),
        );
      } else {
        if (lintResult.warnings.length > 0) {
          console.log(formatChangelogDiagnosticsText(lintResult));
          console.log("");
        }
        console.log(formatAuditChallengeText(questions));
      }
      process.exit(opts.questionsOnly ? 0 : 3);
    }

    throw new Error(`Unknown command: ${command}`);
  } catch (err) {
    console.error(`ccc-changelog error: ${err.message}`);
    process.exit(2);
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  main();
}
