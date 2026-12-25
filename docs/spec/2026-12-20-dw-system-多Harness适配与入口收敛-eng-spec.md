---
lifecycle: active
last_confirmed: '2026-12-25'
authority_refs:
  - 'install.mjs#HARNESS_TARGETS 与 userSkillDirs：多 Harness 全局目标表（agy / codex / zcode / opencode / workbuddy）与 --targets 选项'
  - 'install.mjs#main 与 installGlobal：项目级单目录 .agents/skills/、AGENTS.md 主入口 + 已存在 GEMINI.md 同步、移除 --shared 与单工具插件禁用'
  - 'AGENTS.md：仓库根常驻规则唯一入口（原 CLAUDE.md 迁入并删除）'
---

# 技术 Spec — 移除 Claude Code 支持、转向 Antigravity 并扩展多 Harness 适配（v5.0.0）

## 1. 背景与目标

`dw-system` 自 v4.4.0 起采用 `MITNC-1.0` 协议。本次 v5.0.0 彻底移除对 Claude Code 的全部适配与现役文档表述，将首选适配对象切换为 **Antigravity（反重力）** 与 **Codex**，并在安装器中以可扩展目标表支持 **ZCode**、**OpenCode**、**WorkBuddy** 等兼容 Agent Skills / `AGENTS.md` 规范的 AI 编程工具。

### 既有系统清单

- `install.mjs`（安装主干、标记块同步、冲突插件处置、伴生 skill、`ctx` 链接、`codegraph` 接线）
- `dw-system/skills/`（8 个 skill 及其 `references/`、`scripts/`）
- 仓库根入口 `CLAUDE.md` / `AGENTS.md`、`.gitignore`、`README.md`、`README_zh.md`、`INSTALL.md`、`INSTALL_zh.md`、`CHANGELOG.md`、`dw-system/VERSION`、`dw-system/migrations/`
- `docs/REQUIREMENTS.md`、`docs/TODO.md`、`docs/index.md`、`docs/index-archive.md`、`engineering-context/cards/dw-system/*.md`
- `test/*.test.mjs`、`test/doc-budgets.json`、`test/doc-budgets-lib.mjs`

### 不做什么

- MUST NOT 修改 `LICENSE` 中的 `MITNC-1.0` 正文（其中的 `NO CLAUDE` / `Anthropic, PBC` / `Claude` 为法律排除条款，必须完整保留）。
- MUST NOT 回改已归档或既有的历史文档正文（`docs/spec/` 既有文档、`docs/plan/`、`docs/report/` 既有报告、`docs/decisions/`、`dw-system/migrations/` 既有版本指南、`CHANGELOG.md` 已发布历史版本节）；因本次变更整体失准的现行文档按 `dw-doc-governance` 标为 `superseded` 归档，仍为 `active` 的局部受影响文档仅允许按《文档生命周期.md》§2–§3 追加非破坏性接替指针注记或更新指向已归档文档的实施依据链接，不改写历史原文与已勾选 `[x]` 记录。
- 不在未确认工具路径前编造 `dsh` 的硬编码目录；`HARNESS_TARGETS` 保持数据表结构，后续补齐新 harness 只需追加一行。

## 2. 功能需求

- **FR-001（项目级单目录安装）**：项目级安装将全部 skill 与 `dw-system.version` 仅写入 `<目标>/.agents/skills/`，不再创建或写入 `.claude/skills/`；`.gitignore` 标记块仅列 `.agents/skills/<skill>/` 与 `.agents/skills/dw-system.version`。
- **FR-002（入口文件收敛与同步）**：项目级规则入口以 `AGENTS.md` 为主入口；当目标项目已存在 `GEMINI.md`（或仅 `GEMINI.md` 带 `dw-workflow` 标记块）时，幂等同步 `<!-- dw-workflow:start/end -->` 与 `<!-- dw-workflow:hint:start/end -->`（字段冲突时以 `AGENTS.md` 为准）；目标项目不存在 `GEMINI.md` 时 MUST NOT 自动新建 `GEMINI.md`。支持入口为软链接并保留链接本身。
- **FR-003（多 Harness 全局安装与 `--targets`）**：新增可扩展目标表 `HARNESS_TARGETS`：
  - `agy`（Antigravity）：`~/.gemini/config/skills/`（默认启用）
  - `codex`（Codex）：`~/.codex/skills/`（默认启用）
  - `zcode`（ZCode）：`~/.zcode/skills/`
  - `opencode`（OpenCode）：`~/.config/opencode/skills/`
  - `workbuddy`（WorkBuddy）：`~/.workbuddy/skills/`
  新增 `--targets=<逗号分隔列表|all>` 选项：全局安装（`--global`）将 skill 与伴生 skill 装入指定目标目录；项目级安装时 `--targets` 控制伴生 skill 的用户级安装目标。省略 `--targets` 时默认 `agy,codex`。传入未知目标名时报错退出并列出合法目标。
- **FR-004（移除 Claude Code 插件与 `--shared`）**：删除 `CLAUDE_CONFLICTS`、`runClaude`、`findInstalledClaudeConflicts`、`uninstallClaudeConflicts`、`--shared` 参数及对 `.claude/settings.json` / `.claude/settings.local.json` 的读写；保留 Codex 冲突插件处置（`CODEX_CONFLICTS`、`--codex-conflicts`、`--keep`、`--no-plugins`）。
- **FR-005（`ctx` 全局链接与 `codegraph` 接线更新）**：`ctx` 链接源改取项目级 `<目标>/.agents/skills/dw-code-facts/scripts/ctx` 或全局安装首个目标目录；`globalCtxIsOurs()` 覆盖新旧 skill 目录与各全局 harness 目录；`codegraph` 接线提示改写为 Antigravity / Codex 等多工具口径，不含 Claude Code 提示。
- **FR-006（现役 skill、入口、文档与卡片全量去 Claude）**：
  - 将仓库根 `CLAUDE.md` 的常驻规则迁入 `AGENTS.md` 并删除 `CLAUDE.md`，在 `docs/report/2026-12-20-dw-5.0-规范去向清单.md` 登记去向；`test/doc-budgets.json`、`test/rule-destinations.test.mjs`、`test/cross-reference.test.mjs` 同步切到 `AGENTS.md`。
  - 8 个 skill（含 `ctx/README.md`、`preview.mjs`）、`README.md`、`README_zh.md`、`INSTALL.md`、`INSTALL_zh.md`、`docs/REQUIREMENTS.md`、`docs/TODO.md`、`engineering-context/cards/dw-system/*.md` 全部清除 Claude Code / `CLAUDE.md` / `.claude/` 表述，改为 Antigravity（反重力）、Codex 及多 Harness 口径。
- **FR-007（主版本发版 v5.0.0）**：`dw-system/VERSION` 升至 `5.0.0`，新增 `dw-system/migrations/5.0.0.md`（≤45 行，含 `## 需要的动作`），`CHANGELOG.md` 落 `## 5.0.0 — 2026-12-20`（`### 不兼容` 逐项写清旧调用方式 / 新调用方式 / 迁移步骤）。

## 3. 兼容取舍表（2026-12-20 拍板人：weidwonder）

| # | 变更项 | 结论 | 理由与迁移 |
|---|---|---|---|
| 1 | 移除 `.claude/skills/` 与 `~/.claude/skills/` 安装 | 不兼容 | 彻底移除 Claude Code 支持；改由 `.agents/skills/`（项目级）与 `--targets` 对应的全局目录承担 |
| 2 | 移除 `CLAUDE.md` 主入口与读取 | 不兼容 | 统一由 `AGENTS.md` 为主入口、已存在 `GEMINI.md` 同步；旧项目需将原 `CLAUDE.md` 内的自定义规则合并入 `AGENTS.md` |
| 3 | 移除 `--shared` 与 `.claude/settings*.json` 插件禁用 | 不兼容 | Claude Code 插件机制随适配一并移除；Codex 冲突处置保留 |
| 4 | 伴生 skill 默认装入 `~/.gemini/config/skills/` 与 `~/.codex/skills/` | 不兼容 | 替代原 `~/.claude/skills/` + `~/.codex/skills/`，支持 `--targets` 扩展其他 harness |

## 4. 替换清单

| 被取代物 | 处置 | 替代物 / 理由 |
|---|---|---|
| 仓库根 `CLAUDE.md` | 当场删除 | 常驻规则迁入仓库根 `AGENTS.md` |
| `install.mjs#CLAUDE_CONFLICTS`、`runClaude`、`findInstalledClaudeConflicts`、`uninstallClaudeConflicts`、`--shared` | 当场删除 | 彻底移除 Claude Code 适配 |
| `.claude/skills/` 写入与 `.gitignore` 中 `.claude/skills/` 条目 | 当场删除 | 统一写入 `.agents/skills/` |
| `~/.claude/skills/` 全局与伴生目录 | 当场删除 | `HARNESS_TARGETS`（默认 `agy` `~/.gemini/config/skills/` + `codex` `~/.codex/skills/`，可选 `zcode`/`opencode`/`workbuddy`） |
| `.gitignore` 中的 `/.claude/` | 当场删除 | 本仓库不再使用 `.claude/` |
| `docs/spec/2026-09-18-dw-system-全局安装-eng-spec.md`、`docs/spec/2026-09-21-dw-system-入口提示块-eng-spec.md` | 归档（`superseded`） | 被本 spec 取代 |

## 5. 验收标准

- **AC-001**：`node --test test/*.test.mjs` 全量通过（0 失败）。
- **AC-002**：在临时项目目录执行 `./install.mjs <dir> --source-dir=. --yes --no-plugins --no-companions --no-codegraph --no-ctx-link`，仅生成 `.agents/skills/`，不生成 `.claude/` 或 `CLAUDE.md` 或 `GEMINI.md`；当目标已有 `GEMINI.md` 时，两个入口同步写入标记块与顶部提示块。
- **AC-003**：在临时 `HOME` 下执行 `--global` 默认安装到 `agy` + `codex`；传 `--targets=agy,codex,zcode,opencode,workbuddy` 或 `--targets=all` 全部落盘；传未知目标报错退出且零写入；传 `--shared` 报错退出。
- **AC-004**：全仓非历史资产（除 `LICENSE` 的 `MITNC-1.0` 排除条款外）检索 `claude`（不区分大小写）为 0 命中。
- **AC-005**：`dw-system/VERSION` 为 `5.0.0`，`dw-system/migrations/5.0.0.md` 存在且 ≤45 行含 `## 需要的动作`，`CHANGELOG.md` 含 `## 5.0.0 — 2026-12-20` 与完整 `### 不兼容` 条目。

## 6. 过稿记录

- 2026-12-20 拍板人 `weidwonder` 确认：统一以 `AGENTS.md` 为主入口、已存在 `GEMINI.md` 同步、项目级统一 `.agents/skills/`、全局按 `--targets` 支持 `agy,codex,zcode,opencode,workbuddy`；仅清理现役资产、保留 `LICENSE` 与历史文档不回改；不保留 Claude Code 兼容，直接升级 `v5.0.0` 并附迁移指南；随后用 `git-filter-repo` 清洗全史 Claude 贡献者并 force-push。
