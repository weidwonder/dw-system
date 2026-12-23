---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-22'
authority_refs:
  - 'dw-code-facts §10.2 与 dw-workflow 确认门.md §兼容取舍确认门：跨仓触发统一改为向上探测 .bulk/config.yaml 并优先调用全局 bulk 命令（~/.bulk/bin/bulk 兜底），未安装或报错自动降级单仓流程'
---

# dw-system_技术 Spec — 全局 bulk 跨仓触发入口对齐

> 本文按 RFC 2119 解释 MUST / MUST NOT / SHOULD / MAY 关键词。
> 关联 Overview：`repo_bulk/docs/spec/2026-12-22-bulk-global-cli-overview.md`。

## 0. 阅读导引

- **一句话目的**：将 `dw-system` 的跨仓触发入口从原工作区内嵌脚本路径（`node <工作区根>/.bulk/scripts/bulk.mjs`）升级为向上探测 `.bulk/config.yaml` 并优先调用全局 `bulk` 命令（`~/.bulk/bin/bulk` 兜底），与 `repo_bulk` 全局安装架构保持一致。
- **端到端场景**：
  1. 在由 `bulk create` 创建的无脚本副本项目集内，上游进入 Spec 兼容取舍确认门时，探测到祖先目录存在 `.bulk/config.yaml`，直接调用 `bulk validate --upstream-impact <当前实体>` 拿到全量下游影响面。
  2. 下游升级上游版本时，探测到工作区后优先调用 `bulk validate --check-upgrade <当前实体> --upstream <上游>` 替代第 1–3 步手工检索，随后继续完成第 4–5 步；若未装全局 `bulk` 或命令报错，自动降级执行完整单仓 1–5 步。
- **核心流程图**：
  ```mermaid
  flowchart TD
    A["触发跨仓检查 (兼容门 / 上游升级)"] --> B{"祖先目录含 .bulk/config.yaml?"}
    B -- "否" --> E["自动降级单仓流程并留痕"]
    B -- "是" --> C{"全局 bulk (或 ~/.bulk/bin/bulk) 可用?"}
    C -- "否 / 执行报错" --> E
    C -- "是" --> D["执行 bulk validate (--upstream-impact / --check-upgrade)<br/>正常返回的下游或阻断结论 MUST NOT 忽略"]
  ```
- **决策表**：

| 输入 / 状态 | 条件 | 走向 / 处置 | 结果 |
|---|---|---|---|
| 处于 `bulk create` 新建工作区 | 存在 `.bulk/config.yaml` 且全局 `bulk` 可用 | 调用 `bulk validate ...` | 获取全量下游或升级比对结论 |
| `PATH` 暂未配 `~/.bulk/bin` | `~/.bulk/bin/bulk` 存在 | 用 `~/.bulk/bin/bulk validate ...` 兜底 | 正常执行 |
| 独立单仓或未装全局 `bulk` | 无 `.bulk/config.yaml` 或命令不可用 | 自动降级单仓流程并说明原因 | 不报错、不阻断 |

## 1. 范围

- **本仓库做什么**：
  1. 更新 `dw-system/skills/dw-code-facts/references/代码事实纪律.md` §10.2 的工作区探测口径（`.bulk/config.yaml`）与可执行命令（`bulk validate --check-upgrade <当前实体> --upstream <上游>`，附 `~/.bulk/bin/bulk` 兜底）。
  2. 更新 `dw-system/skills/dw-workflow/references/确认门.md` §兼容取舍确认门 第 1 步的探测口径（`.bulk/config.yaml`）与可执行命令（`bulk validate --upstream-impact <当前实体>`，附 `~/.bulk/bin/bulk` 兜底）。
  3. 同步更新 `test/change-awareness.test.mjs`、`docs/REQUIREMENTS.md`、`docs/spec/2026-12-22-dw-system-repo-bulk-compat-eng-spec.md`（部分更正指向本文）、`docs/index.md` 与 `CHANGELOG.md` `## 未发布`。
- **不做什么**：
  - 不改动 `install.mjs`、`ctx` CLI、`dw-system/VERSION` 或任何其他 skill 文件；不突破 `doc-budgets.json` 与 `single-home.test.mjs`。
- **既有系统清单**：
  - `dw-system/skills/dw-code-facts/references/代码事实纪律.md:173-186` — 更新探测标识与 `bulk` 调用命令。
  - `dw-system/skills/dw-workflow/references/确认门.md:10` — 更新探测标识与 `bulk` 调用命令。
  - `test/change-awareness.test.mjs:184-198` — 同步断言口径。

### 1.1 功能需求

| 编号 | 需求 |
|---|---|
| FR-001 | `代码事实纪律.md` §10.2 MUST 将 `repo_bulk` 探测判据改为向上探测含 `.bulk/config.yaml` 的祖先目录，将升级检查命令改为全局 `bulk validate --check-upgrade <当前实体> --upstream <上游>`（`PATH` 未配置时兜底 `~/.bulk/bin/bulk`），保持步骤 1–3 替代、4–5 必做及自动降级边界不变 |
| FR-002 | `确认门.md` §兼容取舍确认门 MUST 将 `repo_bulk` 探测判据改为向上探测含 `.bulk/config.yaml` 的祖先目录，将下游反查命令改为全局 `bulk validate --upstream-impact <当前实体>`（`~/.bulk/bin/bulk` 兜底），保持自动降级、第 3 步落点留痕与空清单免留痕口径不变 |
| FR-003 | `test/change-awareness.test.mjs`、`docs/REQUIREMENTS.md`、关联现行 spec、`docs/index.md` 与 `CHANGELOG.md` `## 未发布` MUST 同步更新，且全量 `node --test test/*.test.mjs`（含 `single-home`、`doc-budgets`、`cross-reference`、`doc-index`）与 `ctx lint-cards` 100% 通过 |

## 2–7. 数据 / 契约 / 逻辑 / 安全

纯规范文本与机器闸测试同步，无运行时持久状态变化；严守 `dw-prose` 命题保真与 `single-home.test.mjs` 不跨文件重复 MUST/SHOULD 句。

## 8. 兼容性 / 迁移

### 8.1 兼容取舍决策（用户拍板，MUST）

| 被改变的既有行为 | 谁在依赖它 | 用户决定 | 到期日 | 到期动作 | 确认时间 | 拍板人 |
|---|---|---|---|---|---|---|
| `dw-system` 跨仓触发默认探测 `.bulk/scripts/bulk.mjs` 并经 `node` 执行工作区内嵌脚本 | 接入 `repo_bulk` 的子项目与 Agent | **不兼容**（统一改为探测 `.bulk/config.yaml` 并调用全局 `bulk` 命令，未安装全局 `bulk` 时自动降级单仓流程） | — | — | 2026-12-22 | weidwonder |

### 8.2 替换清单（Replacement Ledger，MUST）

| 被取代物 | 类型 | 取代者 | 处置 | 保留理由 + 到期日 |
|---|---|---|---|---|
| `代码事实纪律.md` §10.2 与 `确认门.md` 中的 `.bulk/scripts/bulk.mjs` 探测与调用串 | 规范文本命令 | `.bulk/config.yaml` 探测 + 全局 `bulk`（`~/.bulk/bin/bulk` 兜底） | 替换删除 | — |
| `test/change-awareness.test.mjs` 对 `.bulk/scripts/bulk.mjs` 的旧断言 | 测试断言 | 对 `.bulk/config.yaml` 与全局 `bulk validate` 的新断言 | 替换 | — |

## 11. 完成定义（Definition of Done）

| 编号 | 验收项 | 满足 |
|---|---|---|
| AC-001 | `代码事实纪律.md` §10.2 与 `确认门.md` 已更新为 `.bulk/config.yaml` 探测 + 全局 `bulk`（`~/.bulk/bin/bulk` 兜底），原降级与衔接命题无丢失 | FR-001, FR-002 |
| AC-002 | `test/change-awareness.test.mjs` 同步更新并拦截旧 `.bulk/scripts/bulk.mjs` 残留 | FR-003 |
| AC-003 | `docs/REQUIREMENTS.md`、关联 spec 标注、`docs/index.md`、`CHANGELOG.md` `## 未发布`（含 `不兼容` 条目）同步更新；全量 `node --test test/*.test.mjs` 与 `ctx lint-cards` 全绿；代码评审门（D/S/A 轴）P0/P1 清零 | FR-003 |

**覆盖自查**：FR-001: AC-001；FR-002: AC-001；FR-003: AC-002, AC-003。

## 12. 待澄清点

无。

## 13. 过稿记录（MUST）

- 2026-12-23 ｜ 已定稿 ｜ 拍板人 weidwonder ｜ 认可范围、功能需求、不兼容取舍与验收口径，无意见
