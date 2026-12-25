# 安装 dw-system

[English](./INSTALL.md) | **中文** · 返回 [README](./README_zh.md)

本页讲安装器会对你的机器和项目做什么。安装命令与常用选项见 [README › 安装选项](./README_zh.md#安装选项)；全部选项运行 `npx --yes git+https://github.com/weidwonder/dw-system.git --help` 查看。

**前置条件**：Node.js 20+、npm 与 Git；Antigravity（反重力）、Codex、OpenCode、ZCode、WorkBuddy 等任一兼容工具。

---

## 项目级安装

在目标项目根目录运行：

```bash
npx --yes git+https://github.com/weidwonder/dw-system.git .
```

安装器先从 GitHub 下载 `--repo` 仓库的 `--ref` 版本，校验其中至少有一个合法 skill；下载或校验失败时不修改目标项目，并以非零退出码结束（默认取哪个版本、对应 tag 不存在时怎么办，见 [README › 安装选项](./README_zh.md#安装选项)）。交互安装时随后问 Codex 冲突技能怎么处理（每次都问，传了 `--no-plugins`、`--keep=superpowers@openai-api-curated` 或 `--codex-conflicts=` 时不问）、以及 `docs/` 与 `engineering-context/` 要不要提交进 git（只在首次问，见第 2 步），再打印计划，请你确认后才改动任何东西。`--yes` 一律取默认值、跳过这些提问。确认之后按顺序：

1. **复制 skill。** 该版本的全部 skill——九个 `dw-*` skill，`ctx` CLI 随 `dw-code-facts`、原型工具随 `dw-prd`、人读 PRD Word 导出工具随 `dw-prd-human`——连同版本戳复制到 `<项目>/.agents/skills/`（Antigravity、Codex、OpenCode、ZCode、WorkBuddy 共用的项目级目录）。从 3.0 之前的安装升级时，先删除旧名字的 skill 目录与版本戳，并把旧标记块改写成新名字，你配置过的字段逐字带入。跨过需要手动动作的版本升级时，打印这些版本的迁移指南。
2. **更新 `.gitignore`。** 追加一个幂等标记块，忽略 `.agents/skills/` 下已安装的 skill 目录、版本戳和本地 codegraph 索引 `.codegraph/`。`docs/` 与 `engineering-context/` 要不要提交进 git，就是打印计划之前那一问：
   - 默认（直接回车）是**提交**：一个字节都不动这两个目录。
   - 选**不提交**则把两个目录一并写进这个标记块。
   - 答案以注释行记在标记块里，重装直接沿用、不再询问。
   - `--yes` 与非交互终端（CI、无人值守的 npx）取同一个默认值"提交"。
   - `.gitignore` 里已经有你自己写的这两个目录的忽略规则时，既不发问，也不接管这些规则。
   - `--docs-in-git=yes|no` 优先于以上全部，也是事后改主意的入口。
3. **处理冲突的 Codex skill。** 默认在项目的 `AGENTS.md` 写入 `dw-system:codex-conflicts` 约束块，阻止它在本项目自动触发。打印计划之前那一问可以改选通过 Codex CLI 全局卸载（自动化场景用 `--codex-conflicts=uninstall`）。选了它时，安装器在打印计划之前先读取 Codex 插件清单，Codex CLI 不可用或读取失败就此中止；卸载本身在你确认之后、第 1 步之前执行，卸载失败同样中止。两种情况下目标项目都保持原样。
4. **同步入口文件——只在 `AGENTS.md` 或已存在的 `GEMINI.md` 已有 `dw-workflow` 标记块时执行。** 以 `AGENTS.md` 为主入口（两处并存且不一致时以 `AGENTS.md` 为准）；项目根原本就存在 `GEMINI.md` 时一并同步，并在**原本就存在**的入口文件最顶部写入幂等提示块（"动手前先加载 `dw-workflow`"）。项目根没有 `GEMINI.md` 时绝不主动创建。还没有标记块时这一步什么都不写，标记块由首次在项目里唤起 skill 时写入。
5. **安装伴生 skill。** `agentic-principle` 与 `skill-principle` 装进 `--targets` 指定的用户级目录（默认 `~/.gemini/config/skills/` 与 `~/.codex/skills/`），所有项目共用一份。每次运行都比对远端版本，本地更旧才更新。本地是符号链接或 git 工作区时只报告、不覆盖。拉取失败降级为警告。用 `--no-companions` 跳过；用 `--companion-repo=<name>=<url>` 把某个伴生 skill 指向别的仓库。
6. **把 `ctx` 链接成全局命令。** 在 `<项目>/.agents/skills/dw-code-facts/scripts/ctx` 下执行 `npm link`，再实际运行 `ctx --help` 验证。链接失败——没有写权限、npm 全局 bin 不在 PATH、PATH 上已有别人的 `ctx`——只降级为警告，并打印兜底调用方式 `node <skill>/scripts/ctx/src/cli.js <命令>`。别人的 `ctx` 绝不覆盖。Windows 上换项目重装时，全局命令目录里还留着上次那份 `ctx`，`npm link` 会报 `EEXIST`；安装器先判断那个文件是不是本体系的，是就用 `npm link --force` 覆盖，判不出归属就什么都不动，只打印该文件路径与删除方式。用 `--no-ctx-link` 跳过。
7. **保持 [codegraph](https://github.com/colbymchenry/codegraph) 最新并给项目建索引。** 缺失时执行 `npm install -g @colbymchenry/codegraph`，过期时执行 `codegraph upgrade`；随后接线到你的 agent（默认只接本项目；`--codegraph-location=global` 接所有项目），`.codegraph/` 不存在时用 `codegraph init` 建索引。Codex 没有项目级 MCP 配置，项目级接线跳过 Codex 并打印手动的全局命令。这一段任何失败都只降级为警告；用 `--no-codegraph` 整段跳过。
8. **可选受管确定性钩子（`--install-hooks`）。** 仅项目级安装显式传入 `--install-hooks` 时生效（与 `--global` 互斥）：幂等写入受管 `.githooks/pre-commit`（调用 `ctx gate --staged`）与 `.agents/hooks.json`（调用 `ctx gate --hook-stdin`），并在本地 `core.hooksPath` 未设置时设为 `.githooks`；已有用户自写钩子或自定义 `core.hooksPath` 时绝不覆盖。

第 5–8 步在项目文件写完之后执行：第 5–7 步失败不会撤销已完成的 skill 安装，第 8 步遇未受管钩子或自定义 `core.hooksPath` 时跳过且绝不覆盖。

---

## 全局安装

```bash
# 默认目标：Antigravity（~/.gemini/config/skills/）+ Codex（~/.codex/skills/）
npx --yes git+https://github.com/weidwonder/dw-system.git --global

# 按需指定工具，或一次装入全部已支持工具
npx --yes git+https://github.com/weidwonder/dw-system.git --global --targets=agy,codex,zcode,opencode,workbuddy
npx --yes git+https://github.com/weidwonder/dw-system.git --global --targets=all

# 预演
npx --yes git+https://github.com/weidwonder/dw-system.git --global --dry-run
```

`--targets` 支持的标识：

| 标识 | 工具 | 用户级 skills 目录 | `--global` 默认启用 |
|---|---|---|---|
| `agy` | Antigravity（反重力） | `~/.gemini/config/skills/` | 是 |
| `codex` | Codex | `~/.codex/skills/` | 是 |
| `zcode` | ZCode | `~/.zcode/skills/` | 可选 |
| `opencode` | OpenCode | `~/.config/opencode/skills/` | 可选 |
| `workbuddy` | WorkBuddy | `~/.workbuddy/skills/` | 可选 |

不接目标目录，不碰任何项目文件：`AGENTS.md`（及已存在的 `GEMINI.md`）的标记块留到你第一次在某个项目里唤起 skill 时再写。

- 冲突插件改为**从本机卸载**（Codex `superpowers`）。`--keep=superpowers` 保留，`--no-plugins` 跳过这一步；`codex` 不在 PATH 时打印手动命令。
- 全局 `ctx` 命令链接到首个选定目标目录下的副本。codegraph 全局接线，但不建任何索引——要建索引就在项目根运行 `codegraph init`。
- 只对项目有意义的参数一律报错：目标目录、`--docs-in-git`、`--codex-conflicts`、`--codegraph-location=local`、`--install-hooks`。
- 已经装在项目里的副本保持原样。两份并存时由对应工具决定加载哪一份，所以只留一份。

要全机共用就用 `--global`，不要手工拷贝 skill 目录：手工拷贝不写版本戳，以后升级看不到迁移指南，也跳过了冲突插件处理与 `ctx` 链接。

---

## 从本地克隆安装

用于维护本仓库或排查问题：

```bash
# 已经克隆了本仓库时：
node /path/to/dw-system/install.mjs .

# Windows 也可以用包装脚本：
#   \path\to\dw-system\install.cmd .

# 仅用于开发、测试本仓库尚未发布的改动：
node /path/to/dw-system/install.mjs . --source-dir=/path/to/dw-system
```

---

## 冲突插件

| 插件 | 为什么与本流程冲突 |
|---|---|
| Codex `superpowers@openai-api-curated` | 默认在本项目 `AGENTS.md` 写自动触发约束；显式选择时可通过 Codex CLI 全局卸载 |

**为什么项目级约束就够**：默认在项目的 `AGENTS.md` 写约束块，而不改动 `~/.codex/config.toml`，只影响当前项目。全局卸载需要 Codex CLI，并影响当前用户的所有项目。

---

## 装完之后

- **重启** Antigravity / Codex 等工具：`AGENTS.md` 与 skill 的改动在下一个会话生效，不是当前会话。
- **首次在项目里唤起** skill 会做一次初始化，问什么见 [README › 快速上手](./README_zh.md#快速上手)。要不要维护代码事实层**不问**（它是必备的，在任务 worktree 里直接建骨架）；项目有没有代码图谱索引**也不问**（每次运行探测得出）。
- **多工具共用**：项目级 skill 统一位于 `<项目>/.agents/skills/`，入口统一在 `AGENTS.md`（项目已有 `GEMINI.md` 时一并同步）。`ctx` 是普通 shell 命令，各工具用法完全一致。
- **文档目录**：spec 写进 `docs/spec/`，plan 写进 `docs/plan/`，report 写进 `docs/report/`——不建工具命名的目录，不把交付物散放在项目根。

---

## 撤销插件处理

- **Codex 约束**：删掉 `AGENTS.md` 里的 `dw-system:codex-conflicts` 标记块。
- **保留某一个插件**：带 `--keep=<插件>` 重跑安装，它会保留该插件，并撤销此前为它写的约束块。
