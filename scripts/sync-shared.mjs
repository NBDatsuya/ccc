#!/usr/bin/env node
/**
 * Syncs repository-root `shared/` modules into every consuming skill's `scripts/shared/` folder
 * so each skill under `skills/` stays 100% self-contained for standalone `npx skills add` installs.
 *
 * Usage:
 *   node scripts/sync-shared.mjs          # copy shared/* into consuming skills
 *   node scripts/sync-shared.mjs --check  # exit 1 if any copy is missing or out of sync (CI check)
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const SHARED_DIR = path.join(REPO_ROOT, "shared");
const CONSUMING_SKILLS = ["ccc-commit", "ccc-changelog"];

const checkOnly = process.argv.includes("--check");

if (!fs.existsSync(SHARED_DIR)) {
  console.error(`sync-shared: missing source directory ${SHARED_DIR}`);
  process.exit(2);
}

const sharedFiles = fs
  .readdirSync(SHARED_DIR)
  .filter((name) => name.endsWith(".mjs"))
  .sort();

let mismatchCount = 0;
let copiedCount = 0;

for (const skill of CONSUMING_SKILLS) {
  const targetDir = path.join(REPO_ROOT, "skills", skill, "scripts", "shared");
  if (!checkOnly) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  for (const file of sharedFiles) {
    const srcPath = path.join(SHARED_DIR, file);
    const dstPath = path.join(targetDir, file);
    const srcContent = fs.readFileSync(srcPath, "utf8").replace(/\r\n?/g, "\n");
    const dstExists = fs.existsSync(dstPath);
    const dstContent = dstExists
      ? fs.readFileSync(dstPath, "utf8").replace(/\r\n?/g, "\n")
      : null;

    if (srcContent !== dstContent) {
      if (checkOnly) {
        console.error(
          `OUT OF SYNC: ${path.relative(REPO_ROOT, dstPath)} ${dstExists ? "differs from" : "is missing relative to"} shared/${file}`,
        );
        mismatchCount += 1;
      } else {
        fs.writeFileSync(dstPath, srcContent, "utf8");
        console.log(`SYNCED: shared/${file} -> skills/${skill}/scripts/shared/${file}`);
        copiedCount += 1;
      }
    }
  }
}

if (checkOnly) {
  if (mismatchCount > 0) {
    console.error(`sync-shared --check failed: ${mismatchCount} file(s) out of sync. Run 'node scripts/sync-shared.mjs'.`);
    process.exit(1);
  }
  console.log(`sync-shared --check passed (${sharedFiles.length} shared file(s) x ${CONSUMING_SKILLS.length} skills in sync).`);
  process.exit(0);
}

if (copiedCount === 0) {
  console.log("sync-shared: all skill copies are already up to date.");
}
