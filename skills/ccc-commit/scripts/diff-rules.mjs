import { execFileSync } from "node:child_process";
import path from "node:path";

import { createDefaultConfig } from "./shared/config.mjs";

const MAX_DIFF_BYTES = 512 * 1024;
const MAX_INDEX_FILE_BYTES = 256 * 1024;

// Keywords in commit subject/body indicating visual/UI/layout/color/default-value changes
// (which are frequently and mistakenly labeled as `style:`).
const STYLE_VISUAL_OR_LOGIC_MSG_RE =
  /(?:\b(?:layout|color|colour|palette|theme|dark\s*mode|light\s*mode|css|scss|less|tailwind|padding|margin|spacing|font(?:-?size|-?weight)?|icon|button|navbar|header|sidebar|footer|modal|dialog|card|grid|flex|responsive|mobile|alignment|align|center(?:ed|ing)?|border|shadow|radius|gradient|contrast|opacity|animation|transition|hover|ui|ux|visual|appearance|look\s+and\s+feel|default\s+value|default\s+config)\b|(?:布局|配色|颜色|色彩|主题|深色模式|浅色模式|暗黑模式|页面样式|界面样式|视觉|外观|间距|边距|字体|字号|圆角|阴影|对齐|居中|响应式|弹窗|导航栏|按钮样式|卡片样式|背景色|前景色|高亮色|对比度|动画|交互样式|默认值))/iu;

// Explicit formatting-only intent keywords (used to avoid false positives on pure formatting commits).
const FORMATTING_ONLY_MSG_RE =
  /(?:\b(?:prettier|eslint\s+--fix|biome|gofmt|rustfmt|black|clang-format|format(?:ted|ting)?|reformat(?:ted|ting)?|indent(?:ation)?|whitespace|trailing\s+spaces?|semicolons?|line\s+endings?|crlf|lf|quotes)\b|(?:格式化|缩进|空格|分号|引号|换行符|代码格式))/iu;

// Multi-intent subject patterns ("one-intent `and` test").
const MULTI_INTENT_EN_RE =
  /\b(?:and|&|\+)\s+(?:add|adds|added|fix|fixes|fixed|update|updates|updated|remove|removes|removed|delete|refactor|rename|migrate|adjust|change|improve|support|implement|enable|disable|replace|move|clean|extract|optimize|bump|upgrade|introduce)\b/i;

const MULTI_INTENT_ZH_RE =
  /(?:并(?:且)?|以及|同时|顺便|还有)\s*(?:新增|添加|增加|修复|解决|修改|调整|优化|重构|删除|移除|更新|支持|实现|补充|清理|升级|替换|拆分|合并|完善)/u;

// Refactor subject claiming a feature addition or bug fix.
const REFACTOR_FEATURE_OR_FIX_RE =
  /^(?:(?:add|adds|added|implement|introduce|support|fix|fixes|fixed|resolve|patch)\b|(?:新增|添加|实现|修复|解决))/iu;

// Vague non-descriptive subjects.
const VAGUE_SUBJECT_RE =
  /^(?:(?:update|updates|updated|fix|fixed|fixes|change|changes|changed|modify|modified|adjust|adjusted|improve|improved|clean|cleanup|misc|wip|temp|test|stuff|things|minor|small)(?:\s+(?:code|files?|bug|bugs|issue|issues|stuff|things|changes?|tweaks?|updates?|fixes?|improvements?|polish))?|(?:修改|更新|调整|优化|完善|修复|改了点东西|更新代码|修改代码|修改文件|修复问题|修复bug|细节调整|小改动|常规更新|杂项|临时提交))[.!。！\s]*$/iu;

// Sensitive filenames that should never be committed.
const SENSITIVE_FILE_RE =
  /(?:^|\/)(?:\.env(?:\.(?!example$|sample$|template$)[^/]+)?|id_rsa(?:\.pub)?|id_ed25519|[^/]+\.(?:pem|key|p12|pfx|jks))$/i;

// Obvious secrets in added lines.
const SECRET_LINE_PATTERNS = [
  { re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/, label: "private key block" },
  { re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/, label: "GitHub token" },
  { re: /\bAKIA[0-9A-Z]{16}\b/, label: "AWS access key ID" },
  { re: /\bsk-(?:live|proj|ant)-[A-Za-z0-9_-]{20,}\b/, label: "API secret key" },
  {
    re: /\b(?:API_KEY|SECRET_KEY|PRIVATE_KEY|ACCESS_TOKEN|AUTH_TOKEN|DB_PASSWORD)\s*[:=]\s*["'][A-Za-z0-9_\-/.+=]{16,}["']/,
    label: "hardcoded secret/token assignment",
  },
];

// Debug leftovers in added lines (deliberately excludes console.log so CLI tools are not falsely flagged).
const DEBUG_RESIDUE_PATTERNS = [
  { re: /^\s*debugger\s*;?\s*$/, label: "debugger statement" },
  { re: /\b(?:TODO|FIXME|HACK)\s*[:(]?\s*(?:remove|delete|drop|temp|temporary|do\s+not\s+commit|debug)\b/i, label: "temporary debug TODO/FIXME" },
  { re: /\bconsole\.debug\s*\(/, label: "console.debug() call" },
  { re: /\bbreakpoint\s*\(\s*\)/, label: "Python breakpoint() call" },
];

// Visual / CSS / layout / color / theme indicators inside diff lines.
const VISUAL_DIFF_LINE_RE =
  /(?:(?:\b(?:color|background(?:-color|-image)?|display|flex(?:-\w+)?|grid(?:-\w+)?|align-\w+|justify-\w+|padding(?:-\w+)?|margin(?:-\w+)?|gap|width|height|min-width|max-width|border(?:-\w+)?|border-radius|box-shadow|font-(?:size|weight|family)|line-height|opacity|z-index|position)\s*:)|#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch)\s*\(|var\(--[\w-]*(?:color|bg|fg|theme|surface|border|accent|spacing|radius|font)[\w-]*\)|class(?:Name)?\s*=\s*["'][^"']*\b(?:bg|text|border|flex|grid|p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|rounded|shadow|dark|hover|items|justify|w|h)-)/i;

// Deleted export / public API indicators for breaking-change hints.
const REMOVED_EXPORT_RE =
  /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/;

const GENERIC_STEMS = new Set([
  "index",
  "main",
  "app",
  "mod",
  "init",
  "__init__",
  "utils",
  "util",
  "helpers",
  "helper",
  "types",
  "config",
  "constants",
  "styles",
  "style",
  "readme",
  "changelog",
]);

const RESOLVE_EXTENSIONS = [
  "",
  ".mjs",
  ".js",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".vue",
  ".svelte",
  ".css",
  ".scss",
  ".less",
  ".json",
  ".md",
  "/index.mjs",
  "/index.js",
  "/index.ts",
  "/index.tsx",
];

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
      maxBuffer: 4 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return null;
  }
}

/**
 * Classify a repository-relative file path into a coarse role.
 * @param {string} rawPath
 * @returns {{ category: "code" | "doc" | "test" | "style-asset" | "ci" | "build" | "config", isDocSync: boolean, isSensitiveFile: boolean }}
 */
export function classifyFile(rawPath) {
  const p = String(rawPath ?? "").replace(/\\/g, "/").replace(/^\.\//, "");
  const base = path.posix.basename(p);
  const lower = p.toLowerCase();
  const baseLower = base.toLowerCase();

  const isSensitiveFile = SENSITIVE_FILE_RE.test(p);

  const isDocSync =
    baseLower === "changelog" ||
    baseLower === "changelog.md" ||
    baseLower === "codebase_state.md" ||
    baseLower === "agents.md" ||
    baseLower === "claude.md" ||
    baseLower === "readme.md" ||
    /^docs\//i.test(p);

  if (
    /^\.github\/workflows\//i.test(p) ||
    /^\.circleci\//i.test(p) ||
    baseLower === ".gitlab-ci.yml" ||
    baseLower === ".travis.yml" ||
    baseLower === "jenkinsfile" ||
    baseLower === "azure-pipelines.yml"
  ) {
    return { category: "ci", isDocSync: false, isSensitiveFile };
  }

  if (
    /(?:^|\/)(?:__tests__|tests?|specs?|e2e)\//i.test(p) ||
    /\.(?:test|spec|stories)\.[a-z0-9]+$/i.test(base) ||
    /(?:_test\.go|_test\.py|test\.java|tests\.cs)$/i.test(base) ||
    /^test_[^/]+\.py$/i.test(base)
  ) {
    return { category: "test", isDocSync: false, isSensitiveFile };
  }

  if (
    isDocSync ||
    /\.(?:md|mdx|rst|adoc)$/i.test(base) ||
    /^(?:license|readme|changelog|contributing|security|notice)(?:\.[a-z0-9]+)?$/i.test(base)
  ) {
    return { category: "doc", isDocSync, isSensitiveFile };
  }

  if (
    /\.(?:css|scss|sass|less|styl|pcss)$/i.test(base) ||
    /^(?:tailwind|postcss)\.config\.[a-z0-9]+$/i.test(base) ||
    /(?:theme|palette|color-?tokens|design-?tokens)/i.test(baseLower)
  ) {
    return { category: "style-asset", isDocSync: false, isSensitiveFile };
  }

  if (
    /^(?:package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|cargo\.toml|cargo\.lock|go\.mod|go\.sum|pyproject\.toml|poetry\.lock|pom\.xml|makefile|cmakelists\.txt|dockerfile(?:\..+)?|docker-compose(?:\.[^.]+)?\.ya?ml|tsconfig(?:\.[^.]+)?\.json)$/i.test(
      base,
    ) ||
    /^requirements(?:-[a-z0-9_-]+)?\.txt$/i.test(base) ||
    /^build\.gradle(?:\.kts)?$/i.test(base) ||
    /^(?:vite|webpack|rollup|esbuild|tsup|babel|jest|vitest)\.config\.[a-z0-9]+$/i.test(base)
  ) {
    return { category: "build", isDocSync: false, isSensitiveFile };
  }

  if (
    /^(?:\.eslintrc.*|eslint\.config\..*|\.prettierrc.*|prettier\.config\..*|\.editorconfig|\.gitignore|\.gitattributes|\.?ccc\.toml|biome\.json|deno\.json)$/i.test(
      base,
    )
  ) {
    return { category: "config", isDocSync: false, isSensitiveFile };
  }

  // Fallback `.txt` docs (excluding requirements.txt / CMakeLists.txt already handled above)
  if (lower.endsWith(".txt") && /(?:doc|docs|readme|license|notes|guide)/i.test(lower)) {
    return { category: "doc", isDocSync: false, isSensitiveFile };
  }

  return { category: "code", isDocSync: false, isSensitiveFile };
}

/**
 * Parse unified diff text into per-file added and removed line arrays.
 * @param {string} diffText
 * @returns {Map<string, { addedLines: string[], removedLines: string[] }>}
 */
export function parseUnifiedDiffByFile(diffText) {
  const map = new Map();
  if (!diffText) return map;

  let currentFile = null;
  const lines = String(diffText).replace(/\r\n?/g, "\n").split("\n");

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      if (m) {
        const bPath = m[2].replace(/^"|"$/g, "");
        currentFile = bPath;
        if (!map.has(currentFile)) {
          map.set(currentFile, { addedLines: [], removedLines: [] });
        }
      } else {
        currentFile = null;
      }
      continue;
    }

    if (!currentFile) continue;
    if (line.startsWith("+++ ") || line.startsWith("--- ") || line.startsWith("@@ ")) {
      continue;
    }
    if (line.startsWith("+")) {
      map.get(currentFile).addedLines.push(line.slice(1));
    } else if (line.startsWith("-")) {
      map.get(currentFile).removedLines.push(line.slice(1));
    }
  }

  return map;
}

/**
 * Heuristic check: true when added and removed lines differ ONLY in whitespace,
 * quotes, semicolons, or commas (typical auto-formatter output).
 * @param {string[]} addedLines
 * @param {string[]} removedLines
 * @returns {boolean}
 */
export function isFormattingOnlyDiff(addedLines, removedLines) {
  if (addedLines.length === 0 && removedLines.length === 0) return true;
  if (addedLines.length === 0 || removedLines.length === 0) {
    // Purely adding or purely deleting non-empty lines is never formatting-only.
    const nonEmpty = [...addedLines, ...removedLines].filter((l) => l.trim().length > 0);
    return nonEmpty.length === 0;
  }

  const normalize = (lines) =>
    lines
      .join(" ")
      .replace(/[\s'";,]/g, "");

  return normalize(addedLines) === normalize(removedLines);
}

/**
 * Heuristic check: true when every non-empty changed line is a comment line.
 * @param {string[]} addedLines
 * @param {string[]} removedLines
 * @returns {boolean}
 */
export function isCommentsOnlyDiff(addedLines, removedLines) {
  const all = [...addedLines, ...removedLines].filter((l) => l.trim().length > 0);
  if (all.length === 0) return true;
  return all.every((line) => {
    const t = line.trim();
    return (
      t.startsWith("//") ||
      t.startsWith("/*") ||
      t.startsWith("*") ||
      t.startsWith("*/") ||
      t.startsWith("#") ||
      t.startsWith("<!--") ||
      t.startsWith("-->") ||
      t.startsWith('"""') ||
      t.startsWith("'''") ||
      t.startsWith("-- ")
    );
  });
}

/**
 * Extract normalized stem of a file path (strip test/spec/stories/module suffixes and extension).
 * @param {string} filePath
 * @returns {string}
 */
function extractFileStem(filePath) {
  const base = path.posix.basename(filePath).toLowerCase();
  const stripped = base
    .replace(/\.(?:test|spec|stories|module|d)\.[a-z0-9]+$/i, "")
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/(?:_test|-test|-spec|-cli)$/i, "")
    .replace(/^test_/, "");
  return stripped;
}

/**
 * Extract local relative/module references from file content.
 * @param {string} content
 * @returns {string[]}
 */
function extractLocalReferences(content) {
  const refs = new Set();
  if (!content) return [];

  // JS/TS/CSS/HTML relative paths: './foo', '../bar/baz', "./a.mjs"
  for (const m of content.matchAll(/["'`(](\.\.?\/[^"'`\s)#?]+)["'`)]/g)) {
    refs.add(m[1]);
  }

  // CSS @import / @use / @forward with bare or relative paths
  for (const m of content.matchAll(/@(?:import|use|forward)\s+["']([^"']+)["']/g)) {
    refs.add(m[1]);
  }

  // Python relative imports: from .foo import bar / from ..pkg.mod import x
  for (const m of content.matchAll(/^\s*from\s+(\.+[A-Za-z0-9_.]*)\s+import\b/gm)) {
    refs.add(`py:${m[1]}`);
  }

  return Array.from(refs);
}

/**
 * Analyze import/path/stem/mirror reference relationships across staged files
 * and partition them into connected components (clusters).
 *
 * @param {Array<{ path: string, status: string, binary?: boolean }>} stagedFiles
 * @param {{ cwd?: string, fileContents?: Map<string, string> }} [options]
 * @returns {{
 *   clusters: string[][],
 *   edges: Array<{ from: string, to: string, reason: string }>,
 * }}
 */
export function analyzeReferenceClusters(stagedFiles, options = {}) {
  const paths = stagedFiles.map((f) => f.path.replace(/\\/g, "/"));
  if (paths.length <= 1) {
    return {
      clusters: paths.length === 1 ? [[paths[0]]] : [],
      edges: [],
    };
  }

  const pathSet = new Set(paths);
  const adj = new Map(paths.map((p) => [p, new Set()]));
  const edges = [];
  const edgeKeys = new Set();

  function addEdge(a, b, reason) {
    if (a === b || !adj.has(a) || !adj.has(b)) return;
    const key = a < b ? `${a}<->${b}` : `${b}<->${a}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    adj.get(a).add(b);
    adj.get(b).add(a);
    edges.push({ from: a, to: b, reason });
  }

  // Read staged contents (from explicit map in tests or via `git show :<path>`)
  const contentMap = new Map();
  for (const f of stagedFiles) {
    const norm = f.path.replace(/\\/g, "/");
    if (options.fileContents && options.fileContents.has(norm)) {
      contentMap.set(norm, options.fileContents.get(norm));
      continue;
    }
    if (f.status === "D" || f.binary || !options.cwd) continue;
    const raw = runGit(["show", `:${norm}`], options.cwd);
    if (raw !== null && raw.length <= MAX_INDEX_FILE_BYTES) {
      contentMap.set(norm, raw);
    }
  }

  // 1. Direct relative import / link / require references
  for (const srcPath of paths) {
    const content = contentMap.get(srcPath) || "";
    if (!content) continue;
    const srcDir = path.posix.dirname(srcPath);
    const refs = extractLocalReferences(content);

    for (const ref of refs) {
      if (ref.startsWith("py:")) {
        const mod = ref.slice(3);
        const dotMatch = mod.match(/^(\.+)(.*)$/);
        if (dotMatch) {
          const dots = dotMatch[1].length;
          const rest = dotMatch[2].replace(/\./g, "/");
          let baseDir = srcDir;
          for (let d = 1; d < dots; d += 1) {
            baseDir = path.posix.dirname(baseDir);
          }
          const targetBase = rest ? path.posix.normalize(path.posix.join(baseDir, rest)) : baseDir;
          for (const candidate of [`${targetBase}.py`, `${targetBase}/__init__.py`]) {
            if (pathSet.has(candidate)) {
              addEdge(srcPath, candidate, "python-import");
            }
          }
        }
        continue;
      }

      const resolved = path.posix.normalize(path.posix.join(srcDir, ref));
      for (const ext of RESOLVE_EXTENSIONS) {
        const candidate = `${resolved}${ext}`;
        if (pathSet.has(candidate)) {
          addEdge(srcPath, candidate, "import-or-path-ref");
          break;
        }
      }
    }

    // 2. Exact filename reference (e.g. setup.sh referencing audit.mjs, or docs referencing cli.mjs)
    for (const otherPath of paths) {
      if (otherPath === srcPath) continue;
      const otherBase = path.posix.basename(otherPath);
      if (otherBase.length >= 5 && content.includes(otherBase)) {
        addEdge(srcPath, otherPath, "filename-ref");
      }
    }
  }

  // 3. Companion stem pairing (e.g. Button.tsx <-> Button.css <-> Button.test.tsx)
  //    and mirrored shared copies (e.g. shared/config.mjs <-> skills/*/scripts/shared/config.mjs)
  for (let i = 0; i < paths.length; i += 1) {
    for (let j = i + 1; j < paths.length; j += 1) {
      const a = paths[i];
      const b = paths[j];
      const baseA = path.posix.basename(a);
      const baseB = path.posix.basename(b);

      if (baseA === baseB && (/(?:^|\/)shared\//.test(a) || /(?:^|\/)shared\//.test(b))) {
        addEdge(a, b, "shared-sync-copy");
        continue;
      }

      const stemA = extractFileStem(a);
      const stemB = extractFileStem(b);
      if (stemA.length >= 3 && stemA === stemB && !GENERIC_STEMS.has(stemA)) {
        addEdge(a, b, "companion-stem");
      }
    }
  }

  // Connected components via BFS
  const visited = new Set();
  const clusters = [];
  for (const start of paths) {
    if (visited.has(start)) continue;
    const component = [];
    const queue = [start];
    visited.add(start);
    while (queue.length > 0) {
      const cur = queue.shift();
      component.push(cur);
      for (const nxt of adj.get(cur) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    component.sort();
    clusters.push(component);
  }

  clusters.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
  return { clusters, edges };
}

/**
 * Inspect the Git staging area and working tree to build structured context for
 * `ccc-commit context`, `lint --staged`, and `audit`.
 *
 * @param {{ cwd?: string }} [options]
 * @returns {object | null}
 */
export function collectStagedContext(options = {}) {
  const cwd = options.cwd || process.cwd();
  const isRepo = runGit(["rev-parse", "--is-inside-work-tree"], cwd);
  if (!isRepo || isRepo.trim() !== "true") {
    return null;
  }

  const nameStatusRaw = runGit(["diff", "--cached", "--name-status", "-M"], cwd) || "";
  const numstatRaw = runGit(["diff", "--cached", "--numstat"], cwd) || "";
  const diffRawFull = runGit(["diff", "--cached", "--unified=1", "--no-color"], cwd) || "";
  const diffRaw =
    diffRawFull.length > MAX_DIFF_BYTES ? diffRawFull.slice(0, MAX_DIFF_BYTES) : diffRawFull;
  const statusPorcelain = runGit(["status", "--porcelain"], cwd) || "";

  // Parse numstat map
  const numstatMap = new Map();
  for (const line of numstatRaw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const binary = parts[0] === "-" && parts[1] === "-";
    const filePath = parts[parts.length - 1].replace(/\\/g, "/");
    numstatMap.set(filePath, {
      additions: binary ? 0 : Number(parts[0]) || 0,
      deletions: binary ? 0 : Number(parts[1]) || 0,
      binary,
    });
  }

  const diffByFile = parseUnifiedDiffByFile(diffRaw);

  const stagedFiles = [];
  const visualStyleSignals = [];
  const secretSignals = [];
  const debugResidueSignals = [];
  const breakingSignals = [];

  for (const line of nameStatusRaw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    const statusCode = parts[0] || "M";
    const status = statusCode[0];
    const oldPath = status === "R" || status === "C" ? parts[1].replace(/\\/g, "/") : null;
    const filePath = (status === "R" || status === "C" ? parts[2] : parts[1]).replace(/\\/g, "/");

    const role = classifyFile(filePath);
    const stat = numstatMap.get(filePath) || { additions: 0, deletions: 0, binary: false };
    const diff = diffByFile.get(filePath) || { addedLines: [], removedLines: [] };
    const formattingOnly = stat.binary
      ? false
      : isFormattingOnlyDiff(diff.addedLines, diff.removedLines);
    const commentsOnly = stat.binary
      ? false
      : isCommentsOnlyDiff(diff.addedLines, diff.removedLines);

    const hasVisualChange =
      !formattingOnly &&
      (role.category === "style-asset" ||
        diff.addedLines.some((l) => VISUAL_DIFF_LINE_RE.test(l)) ||
        diff.removedLines.some((l) => VISUAL_DIFF_LINE_RE.test(l)));

    if (hasVisualChange) {
      visualStyleSignals.push({
        path: filePath,
        reason:
          role.category === "style-asset"
            ? "non-formatting change in stylesheet/theme file"
            : "visual/CSS/layout/color properties modified in diff",
      });
    }

    // Secrets detection
    if (role.isSensitiveFile && status !== "D") {
      secretSignals.push({ path: filePath, label: "sensitive file (.env / key / certificate)" });
    }
    if (role.category !== "test" && role.category !== "doc") {
      for (const added of diff.addedLines) {
        for (const pat of SECRET_LINE_PATTERNS) {
          if (pat.re.test(added)) {
            secretSignals.push({ path: filePath, label: pat.label });
            break;
          }
        }
        for (const pat of DEBUG_RESIDUE_PATTERNS) {
          if (pat.re.test(added)) {
            debugResidueSignals.push({ path: filePath, label: pat.label });
            break;
          }
        }
      }
    }

    // Breaking-change risk signals (deleted code files or deleted exports without matching re-addition)
    if (status === "D" && role.category === "code") {
      breakingSignals.push({
        path: filePath,
        reason: `deleted source file '${filePath}'`,
      });
    } else if (role.category === "code") {
      const addedJoin = diff.addedLines.join("\n");
      for (const rem of diff.removedLines) {
        const m = rem.match(REMOVED_EXPORT_RE);
        if (m) {
          const sym = m[1];
          const reAdded = new RegExp(`\\bexport\\b[^\\n]*\\b${sym}\\b`).test(addedJoin);
          if (!reAdded) {
            breakingSignals.push({
              path: filePath,
              reason: `removed exported symbol '${sym}' in '${filePath}'`,
            });
          }
        }
      }
    }

    stagedFiles.push({
      path: filePath,
      oldPath,
      status,
      category: role.category,
      isDocSync: role.isDocSync,
      isSensitiveFile: role.isSensitiveFile,
      additions: stat.additions,
      deletions: stat.deletions,
      binary: stat.binary,
      formattingOnly,
      commentsOnly,
      hasVisualChange,
    });
  }

  // Parse unstaged & untracked files from `git status --porcelain`
  const unstagedFiles = [];
  const untrackedFiles = [];
  for (const line of statusPorcelain.split(/\r?\n/)) {
    if (line.length < 4) continue;
    const x = line[0];
    const y = line[1];
    const file = line.slice(3).trim().replace(/^"|"$/g, "");
    if (x === "?" && y === "?") {
      untrackedFiles.push(file);
    } else if (y !== " " && y !== "?") {
      unstagedFiles.push(file);
    }
  }

  const { clusters, edges } = analyzeReferenceClusters(stagedFiles, { cwd });

  const categories = {};
  for (const f of stagedFiles) {
    categories[f.category] = (categories[f.category] || 0) + 1;
  }

  return {
    cwd,
    stagedCount: stagedFiles.length,
    stagedFiles,
    categories,
    clusters,
    edges,
    allFormattingOnly:
      stagedFiles.length > 0 && stagedFiles.every((f) => f.formattingOnly),
    visualStyleSignals,
    secretSignals,
    debugResidueSignals,
    breakingSignals,
    unstagedFiles,
    untrackedFiles,
  };
}

/**
 * Safely extract a `[level, applicable, value]` tuple from config.rules.
 * @param {object} config
 * @param {string} name
 */
function getRule(config, name) {
  const tuple = config?.rules?.[name];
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
 * Evaluate semantic, type-accuracy, and atomic staged-diff rules (Section F)
 * against a parsed commit message and optional Git staged context.
 *
 * @param {object} parsedCommit - ParsedCommit AST (from lintCommit().parsed or parseCommit())
 * @param {object | null} [stagedContext]
 * @param {object | null} [config]
 * @returns {{ valid: boolean, errors: Array<object>, warnings: Array<object> }}
 */
export function lintCommitWithDiff(parsedCommit, stagedContext = null, config = null) {
  const effectiveConfig = config || createDefaultConfig();
  const errors = [];
  const warnings = [];

  function report(level, rule, message, extra = {}) {
    if (level <= 0) return;
    const item = {
      rule,
      severity: level === 2 ? "error" : "warning",
      message,
      ...extra,
    };
    if (level === 2) errors.push(item);
    else warnings.push(item);
  }

  const type = parsedCommit?.type || "";
  const subject = String(parsedCommit?.subject || "").trim();
  const body = String(parsedCommit?.body || "").trim();
  const combinedText = `${subject}\n${body}`.trim();
  const stagedFiles = stagedContext?.stagedFiles || [];
  const hasStaged = stagedFiles.length > 0;

  // F1. type-style-no-visual-or-logic
  // Catches the #1 high-frequency mistake: labeling UI layout, color palette, theme,
  // CSS visual changes, or default-value/logic edits as `style:`.
  {
    const { level } = getRule(effectiveConfig, "type-style-no-visual-or-logic");
    if (level > 0 && type === "style") {
      const msgLooksVisual =
        STYLE_VISUAL_OR_LOGIC_MSG_RE.test(combinedText) &&
        !FORMATTING_ONLY_MSG_RE.test(subject);

      const nonFormattingFiles = hasStaged
        ? stagedFiles.filter((f) => !f.formattingOnly)
        : [];
      const visualSignals = stagedContext?.visualStyleSignals || [];

      if (msgLooksVisual) {
        report(
          level,
          "type-style-no-visual-or-logic",
          "Type 'style' is strictly for code formatting (whitespace, indentation, semicolons, quotes) — NOT UI layout, color/theme, CSS visual styling, or default-value changes",
          {
            line: 1,
            hint: "Use 'feat' for new visual/theme design, 'fix' for broken layout/contrast/defaults, or 'refactor' for pure CSS restructuring with identical rendering",
          },
        );
      } else if (visualSignals.length > 0) {
        const sample = visualSignals
          .slice(0, 3)
          .map((s) => s.path)
          .join(", ");
        report(
          level,
          "type-style-no-visual-or-logic",
          `Type 'style' staged non-formatting visual/CSS changes (${sample}); UI layout and color/theme edits must not use 'style'`,
          {
            line: 1,
            hint: "Reclassify to 'feat', 'fix', or 'refactor' — reserve 'style' strictly for formatting-only diffs",
          },
        );
      } else if (nonFormattingFiles.length > 0) {
        const sample = nonFormattingFiles
          .slice(0, 3)
          .map((f) => f.path)
          .join(", ");
        report(
          level,
          "type-style-no-visual-or-logic",
          `Type 'style' staged non-formatting token/logic changes in ${sample}`,
          {
            line: 1,
            hint: "If runtime logic, values, or UI presentation changed, use 'feat', 'fix', 'refactor', or 'chore' instead of 'style'",
          },
        );
      }
    }
  }

  // F2. type-docs-only-docs
  {
    const { level } = getRule(effectiveConfig, "type-docs-only-docs");
    if (level > 0 && type === "docs" && hasStaged) {
      const nonDocCodeFiles = stagedFiles.filter(
        (f) => f.category !== "doc" && !f.commentsOnly,
      );
      if (nonDocCodeFiles.length > 0) {
        const sample = nonDocCodeFiles
          .slice(0, 3)
          .map((f) => f.path)
          .join(", ");
        report(
          level,
          "type-docs-only-docs",
          `Type 'docs' staged non-documentation changes in ${sample}`,
          {
            line: 1,
            hint: "Keep code changes in a separate commit ('feat'/'fix'/'refactor') before committing 'docs:' updates",
          },
        );
      }
    }
  }

  // F3. type-test-only-tests
  {
    const { level } = getRule(effectiveConfig, "type-test-only-tests");
    if (level > 0 && type === "test" && hasStaged) {
      const prodFiles = stagedFiles.filter(
        (f) => f.category === "code" || f.category === "style-asset",
      );
      if (prodFiles.length > 0) {
        const sample = prodFiles
          .slice(0, 3)
          .map((f) => f.path)
          .join(", ");
        report(
          level,
          "type-test-only-tests",
          `Type 'test' staged production code changes in ${sample}`,
          {
            line: 1,
            hint: "Use 'feat', 'fix', or 'refactor' when modifying production code alongside tests, or split test-only edits into a separate commit",
          },
        );
      }
    }
  }

  // F4. type-chore-no-runtime-code
  {
    const { level } = getRule(effectiveConfig, "type-chore-no-runtime-code");
    if (level > 0 && type === "chore" && hasStaged) {
      const runtimeFiles = stagedFiles.filter(
        (f) => f.category === "code" || f.category === "style-asset",
      );
      if (runtimeFiles.length > 0) {
        const sample = runtimeFiles
          .slice(0, 3)
          .map((f) => f.path)
          .join(", ");
        report(
          level,
          "type-chore-no-runtime-code",
          `Type 'chore' staged runtime application files (${sample}); 'chore' is for tooling, maintenance, and config rather than app code`,
          {
            line: 1,
            hint: "Use 'refactor' for code cleanup/dead code removal, 'fix' for bug fixes, or 'feat' for new behavior",
          },
        );
      }
    }
  }

  // F5. type-refactor-no-feature-or-fix
  {
    const { level } = getRule(effectiveConfig, "type-refactor-no-feature-or-fix");
    if (level > 0 && type === "refactor" && REFACTOR_FEATURE_OR_FIX_RE.test(subject)) {
      report(
        level,
        "type-refactor-no-feature-or-fix",
        `Type 'refactor' subject ("${subject}") starts with a feature/fix verb; 'refactor' must not change external behavior`,
        {
          line: 1,
          hint: "If behavior changed, use 'feat' or 'fix' (or split refactoring from behavior changes); otherwise rephrase to describe the structural change",
        },
      );
    }
  }

  // F6. atomic-no-mixed-docs-code
  {
    const { level } = getRule(effectiveConfig, "atomic-no-mixed-docs-code");
    if (level > 0 && hasStaged) {
      const docSyncFiles = stagedFiles.filter((f) => f.isDocSync);
      const codeFiles = stagedFiles.filter(
        (f) => f.category === "code" || f.category === "style-asset" || f.category === "test",
      );
      if (docSyncFiles.length > 0 && codeFiles.length > 0) {
        const docList = docSyncFiles
          .slice(0, 3)
          .map((f) => f.path)
          .join(", ");
        report(
          level,
          "atomic-no-mixed-docs-code",
          `Staged commit mixes code changes (${codeFiles.length} file(s)) with doc sync files (${docList})`,
          {
            hint: "Commit code changes first, then land CHANGELOG / CODEBASE_STATE / docs/* updates in a separate 'docs:' commit",
          },
        );
      }
    }
  }

  // F7. atomic-single-intent-subject (one-intent "and" test)
  {
    const { level } = getRule(effectiveConfig, "atomic-single-intent-subject");
    if (
      level > 0 &&
      subject &&
      (MULTI_INTENT_EN_RE.test(subject) || MULTI_INTENT_ZH_RE.test(subject))
    ) {
      report(
        level,
        "atomic-single-intent-subject",
        `Subject "${subject}" appears to bundle multiple independent actions (fails the one-intent 'and' test)`,
        {
          line: 1,
          hint: "If removing one half still leaves a complete, working change, split into separate atomic commits",
        },
      );
    }
  }

  // F8. atomic-unrelated-files (reference-graph connectivity across staged files)
  {
    const { level } = getRule(effectiveConfig, "atomic-unrelated-files");
    const clusters = stagedContext?.clusters || [];
    const skipClusterCheck =
      (type === "style" && stagedContext?.allFormattingOnly) ||
      type === "docs" ||
      type === "ci" ||
      type === "build";

    if (level > 0 && hasStaged && clusters.length > 1 && !skipClusterCheck) {
      const formatted = clusters
        .slice(0, 4)
        .map((c, idx) => `#${idx + 1}[${c.slice(0, 3).join(", ")}${c.length > 3 ? ", ..." : ""}]`)
        .join(" | ");
      report(
        level,
        "atomic-unrelated-files",
        `Staged files split into ${clusters.length} disconnected clusters with no detected import/reference link: ${formatted}`,
        {
          hint: "Keep only directly referenced files from the same task in one commit; unstage unrelated files and commit them separately",
        },
      );
    }
  }

  // F9. subject-no-vague-description
  {
    const { level } = getRule(effectiveConfig, "subject-no-vague-description");
    if (level > 0 && subject && VAGUE_SUBJECT_RE.test(subject)) {
      report(
        level,
        "subject-no-vague-description",
        `Subject "${subject}" is too vague to describe what changed`,
        {
          line: 1,
          hint: "Name the concrete module, behavior, or bug fix (e.g. 'fix(auth): reject expired refresh tokens')",
        },
      );
    }
  }

  // F10. diff-no-secrets
  {
    const { level } = getRule(effectiveConfig, "diff-no-secrets");
    if (level > 0 && stagedContext?.secretSignals?.length > 0) {
      for (const sig of stagedContext.secretSignals.slice(0, 5)) {
        report(
          level,
          "diff-no-secrets",
          `Potential secret or sensitive file staged in '${sig.path}' (${sig.label})`,
          {
            hint: "Unstage secrets/credentials immediately and move them to environment variables or ignored local config",
          },
        );
      }
    }
  }

  // F11. diff-no-debug-residue
  {
    const { level } = getRule(effectiveConfig, "diff-no-debug-residue");
    if (level > 0 && stagedContext?.debugResidueSignals?.length > 0) {
      for (const sig of stagedContext.debugResidueSignals.slice(0, 5)) {
        report(
          level,
          "diff-no-debug-residue",
          `Debug residue staged in '${sig.path}' (${sig.label})`,
          {
            hint: "Remove temporary debugging statements or markers before committing",
          },
        );
      }
    }
  }

  // F12. breaking-change-diff-hint
  {
    const { level } = getRule(effectiveConfig, "breaking-change-diff-hint");
    if (
      level > 0 &&
      !parsedCommit?.isBreaking &&
      stagedContext?.breakingSignals?.length > 0
    ) {
      const sample = stagedContext.breakingSignals
        .slice(0, 3)
        .map((s) => s.reason)
        .join("; ");
      report(
        level,
        "breaking-change-diff-hint",
        `Staged diff removes public files or exports without '!' or 'BREAKING CHANGE:' (${sample})`,
        {
          hint: "If external callers are impacted, mark the commit with '!' and/or a 'BREAKING CHANGE:' footer explaining migration",
        },
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Merge base commit-message lint results with staged-diff lint results cleanly.
 * @param {object} baseResult
 * @param {object} diffResult
 */
export function mergeLintResults(baseResult, diffResult) {
  const errors = [...(baseResult?.errors || []), ...(diffResult?.errors || [])];
  const warnings = [...(baseResult?.warnings || []), ...(diffResult?.warnings || [])];
  return {
    ...baseResult,
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Format staged context into concise human-readable text for `cli.mjs context`.
 * @param {ReturnType<typeof collectStagedContext>} ctx
 * @returns {string}
 */
export function formatStagedContextText(ctx) {
  if (!ctx) {
    return "Not inside a Git repository (no staged context available).";
  }

  const lines = [
    `Staged files: ${ctx.stagedCount}`,
    `Working tree: ${ctx.unstagedFiles.length} unstaged, ${ctx.untrackedFiles.length} untracked`,
  ];

  if (ctx.stagedFiles.length > 0) {
    lines.push("");
    lines.push("Staged file breakdown:");
    for (const f of ctx.stagedFiles) {
      const flags = [];
      if (f.formattingOnly) flags.push("formatting-only");
      if (f.hasVisualChange) flags.push("visual/css");
      if (f.isDocSync) flags.push("doc-sync");
      if (f.isSensitiveFile) flags.push("SENSITIVE");
      const flagText = flags.length > 0 ? ` (${flags.join(", ")})` : "";
      lines.push(
        `  [${f.status}] ${f.path} [${f.category}] +${f.additions}/-${f.deletions}${flagText}`,
      );
    }
  }

  if (ctx.clusters.length > 0) {
    lines.push("");
    lines.push(
      `Reference clusters: ${ctx.clusters.length} (${ctx.edges.length} link(s) detected)`,
    );
    ctx.clusters.forEach((cluster, idx) => {
      lines.push(`  Cluster ${idx + 1}: ${cluster.join(", ")}`);
    });
  }

  if (ctx.visualStyleSignals.length > 0) {
    lines.push("");
    lines.push("Visual/CSS change signals (do NOT classify as 'style'):");
    for (const s of ctx.visualStyleSignals) {
      lines.push(`  - ${s.path}: ${s.reason}`);
    }
  }

  if (ctx.breakingSignals.length > 0) {
    lines.push("");
    lines.push("Potential breaking-change signals:");
    for (const s of ctx.breakingSignals) {
      lines.push(`  - ${s.reason}`);
    }
  }

  if (ctx.secretSignals.length > 0) {
    lines.push("");
    lines.push("Secret / sensitive file warnings:");
    for (const s of ctx.secretSignals) {
      lines.push(`  - ${s.path}: ${s.label}`);
    }
  }

  if (ctx.unstagedFiles.length > 0 || ctx.untrackedFiles.length > 0) {
    lines.push("");
    lines.push("Other working-tree files (outside current commit stage):");
    for (const f of ctx.unstagedFiles.slice(0, 10)) {
      lines.push(`  [unstaged] ${f}`);
    }
    for (const f of ctx.untrackedFiles.slice(0, 10)) {
      lines.push(`  [untracked] ${f}`);
    }
  }

  return lines.join("\n");
}
