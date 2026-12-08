# ccc

[English](../../README.md) | **简体中文**

为 **CCC** 工作流提供的 Agent Skill 和零依赖 Git 工具。CCC 指 **Changelog**(更新日志)、**Codebase**(代码库状态)和 **Commit**(提交)三个步骤。

`ccc` 运行在 Node.js(>= 18)上,只使用内置标准模块。仓库不需要 `node_modules`、Python 或单独的 Rust 程序,就能检查提交信息、对照净差异核查 Keep a Changelog 条目,并检查破坏性变更是否都有记录。

## 为什么使用 ccc

AI 编程助手做完任务后,常常省掉收尾工作:更新日志过期了,项目结构说明和代码对不上,提交信息只有一句含糊的话。单看每一处都不严重,积累起来,提交历史就不再可信。

`ccc` 把收尾工作固定为三步,助手可以照着做,脚本可以逐项检查:

1. **Changelog:** 根据净差异写条目,不照搬提交标题,并按 Keep a Changelog 1.1.0 检查格式。
2. **Codebase:** 更新目录说明、各类登记表和决策记录,但只在结构或公开接口确实变化时才改。
3. **Commit:** 把改动拆成原子提交,并在创建提交之前,按 Conventional Commits 1.0.0 检查每条提交信息。

每项检查都是一条命令行指令,结果不取决于助手读提示词时是否仔细。你也可以把检查清单(`--questions-only`)和原始差异交给一个不了解本次会话的审阅者,避免作者自己给自己打分。

### 为什么要遵守提交规范

提交信息被阅读的次数远多于被写下的次数:代码审查时要看,排查回归时要看,准备发布时也要看。统一格式能让这些事情更省力。

- **历史好读:** `type(scope): description` 形式的标题,不用打开差异就能看出改动的类型和位置。
- **机器可解析:** 工具可以解析类型、范围、`!` 标记和 `BREAKING CHANGE:` 脚注,发布说明和版本号升级(`fix` 对应补丁版本,`feat` 对应次版本,破坏性变更对应主版本)可以直接从历史得出。
- **破坏性变更更不容易漏:** 破坏性变更必须在提交信息里标出,`ccc-changelog` 再检查更新日志是否提到了它。
- **审查和回退更容易:** 一个提交只做一件事,审阅者可以单独判断它,也可以单独回退或二分定位某一项改动,不影响其他改动。
- **代码和文档分开提交:** 代码提交与文档同步各自独立,回退代码时不会连带回退文档。
- **人和助手遵守同一套规则:** 规则可以在 `ccc.toml` 里配置,默认不限制英文,也不禁止 `Co-authored-by:` 脚注。

## 包含的 Skill

`skills/` 下的每个目录都是独立的,可以单独安装,也可以一起安装:

| Skill | 状态 | 用途 |
| --- | --- | --- |
| [`ccc`](../../skills/ccc/SKILL.md) | 可用(总调度) | 按 Changelog -> Codebase -> Commit 的顺序,协调完整的收尾流程 |
| [`ccc-changelog`](../../skills/ccc-changelog/SKILL.md) | 可用 | 按 Keep a Changelog 1.1.0 和 `changelog-principle` 检查更新日志,核对净差异和破坏性变更,提供给不了解会话的审阅者的检查清单(`--questions-only`)以及人工交互式审核 |
| [`ccc-codebase`](../../skills/ccc-codebase/SKILL.md) | 可用(轻量) | 与技术栈无关的检查清单,用于同步结构说明、登记表和决策记录 |
| [`ccc-commit`](../../skills/ccc-commit/SKILL.md) | 可用 | Conventional Commits 1.0.0 解析器、可配置的规则引擎、排版与暂存区差异检查、给不了解会话的审阅者的检查清单(`--questions-only`)、人工交互式审核、`ccc.toml` 配置工具、`commit.template` 和 `commit-msg` 钩子 |

### 共享代码(`shared/` 与 `sync-shared.mjs`)

共享模块(`parser.mjs`、`config.mjs`)只在 [`shared/`](../../shared/) 里编辑。单独安装(`npx skills add <owner>/ccc --skill <name>`)只会复制 `skills/<name>/`,所以修改 `shared/` 之后要运行 `node scripts/sync-shared.mjs`,把更新复制到各个 skill 的 `scripts/shared/` 目录。`node scripts/sync-shared.mjs --check` 可以在 CI 中验证所有副本一致。

## 安装

### 通过 Skills CLI

```bash
# 安装全部 skill
npx skills add <owner>/ccc

# 安装单个 skill
npx skills add <owner>/ccc --skill ccc-changelog
npx skills add <owner>/ccc --skill ccc-codebase
npx skills add <owner>/ccc --skill ccc-commit
```

### 手动安装

把 `skills/` 下的任意目录复制到你的助手的 skill 目录(例如 `.agents/skills/`、`.claude/skills/` 或 `.kilo/skills/`)。

## 命令行用法

所有命令都直接用 Node.js >= 18 运行,不需要 `npm install`。`ccc-codebase` 只是检查清单,没有命令行。

### `ccc-changelog`

```bash
# 起草之前,收集净差异(<最近的标签>..工作区)和破坏性变更
node skills/ccc-changelog/scripts/cli.mjs context --format text

# 运行 Keep a Changelog 和净差异的静态检查
node skills/ccc-changelog/scripts/cli.mjs lint CHANGELOG

# 为不了解会话的审阅者(AI 助手)生成检查清单,或为人工审阅运行交互式 y/n 提问
node skills/ccc-changelog/scripts/cli.mjs audit --questions-only CHANGELOG
node skills/ccc-changelog/scripts/cli.mjs audit --interactive CHANGELOG
```

### `ccc-commit`

```bash
# 查看暂存文件、相互引用的文件组、视觉/CSS 信号和工作区范围
node skills/ccc-commit/scripts/cli.mjs context --format text

# 从标准输入或命令行检查提交信息(加 --staged 会同时检查暂存区差异的规则)
printf '%s\n' "feat(auth): add PKCE token verification" | node skills/ccc-commit/scripts/cli.mjs lint -
node skills/ccc-commit/scripts/cli.mjs lint --staged --format json -m "fix(parser): handle empty scope"

# 为不了解会话的审阅者(AI 助手)生成检查清单,或为人工审阅运行交互式 y/n 提问
node skills/ccc-commit/scripts/cli.mjs audit --questions-only -m "feat(auth): add PKCE token verification"
node skills/ccc-commit/scripts/cli.mjs audit --interactive -m "feat(auth): add PKCE token verification"

# 把提交信息解析成结构化数据(破坏性变更、脚注、对应的更新日志分类)
node skills/ccc-commit/scripts/cli.mjs parse --format json -m "feat(api)!: drop v1 endpoints"

# 面向人的交互式配置工具(生成 ccc.toml)
node skills/ccc-commit/scripts/cli.mjs configure

# 安装 commit.template 和 commit-msg Git 钩子
node skills/ccc-commit/scripts/cli.mjs install --with-hook
```

也提供了适用于 POSIX 和 Windows PowerShell 的安装脚本:

```bash
# POSIX(macOS / Linux / Git Bash)
sh skills/ccc-commit/scripts/setup.sh --with-hook
```

```powershell
# Windows PowerShell
./skills/ccc-commit/scripts/setup.ps1 -WithHook
```

## 配置(`ccc.toml`)

在仓库根目录放一个 `ccc.toml`(或 `.ccc.toml`),可以调整提交和更新日志规则的严重级别、行长度、大小写规则,也可以添加自定义类型。带注释的模板见 [`skills/ccc-commit/assets/ccc.example.toml`](../../skills/ccc-commit/assets/ccc.example.toml)。

主要默认值:

- **11 种内置类型**:`feat`、`fix`、`refactor`、`style`、`docs`、`chore`、`perf`、`test`、`build`、`ci`、`revert`,可以用 `[type_extensions.<name>]` 添加自定义类型。
- **不限制语言,允许脚注:** 默认不要求提交信息必须用英文,也不禁止 `Co-authored-by:`。
- **Keep a Changelog 1.1.0 的 6 个分类:** `Added`、`Changed`、`Deprecated`、`Removed`、`Fixed`、`Security`。条目默认带时间戳(`- YYYY-MM-DD HH:MM — <内容>` 或 `- YYYY-MM-DD HH:MM <内容>`),破坏性变更放在 `Changed` 或 `Removed` 下。
- **AI 助手不直接碰配置:** 助手只通过命令行检查(`cli.mjs lint` / `cli.mjs audit`)与配置交互,不会直接读取或覆盖 `ccc.toml`。

## 测试与验证

```bash
# 验证各 skill 中的 shared/ 副本是否一致
node scripts/sync-shared.mjs --check

# 运行 ccc-changelog 和 ccc-commit 的测试
node --test skills/ccc-changelog/tests/*.test.mjs
node --test skills/ccc-commit/tests/*.test.mjs
```

## 致谢与参考

`ccc` 的规范、规则设计和 skill 结构参考了以下开源项目:

- **[Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/)**:提交信息语法、`!` 与 `BREAKING CHANGE:` / `BREAKING-CHANGE:` 的含义,以及与语义化版本的对应关系。
- **[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/)**:更新日志的结构和 6 个标准分类。
- **[NBDatsuya/changelog-principle](https://github.com/NBDatsuya/changelog-principle)**:根据净差异写更新日志的原则,`ccc-changelog` 以此为基础。
- **[github/awesome-copilot(`conventional-commit`)](https://github.com/github/awesome-copilot)**:以 `SKILL.md` 驱动 Conventional Commits 的工作流结构参考。
- **[conventional-changelog/commitlint](https://github.com/conventional-changelog/commitlint)**:先解析再检查的分层设计,以及 `[level, applicable, value]` 规则元组。
- **[jorisroovers/gitlint](https://github.com/jorisroovers/gitlint)**:提交信息的排版和规范检查(`T1-T3`、`B1-B6`)。
- **[oknozor/cocogitto](https://github.com/oknozor/cocogitto)**:单文件 TOML 配置(`cog.toml` -> `ccc.toml`)、可扩展的提交类型表和破坏性变更提取。

## 许可证

MIT。见 [LICENSE](../../LICENSE)。
