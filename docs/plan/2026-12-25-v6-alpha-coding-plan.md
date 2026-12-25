---
lifecycle: merged
superseded_by: ''
archived: '2026-12-25'
last_confirmed: '2026-12-25'
authority_refs:
  - 'docs/spec/2026-12-25-dw-system-v6-alpha-eng-spec.md'
---

# Coding Plan — dw-system 6.0-alpha 范式升级

> 对应规格：`docs/spec/2026-12-25-dw-system-v6-alpha-eng-spec.md`（已于 2026-12-25 经拍板人 weidwonder 过稿定稿）。
> 工作区：`./.worktrees/v6-alpha`（分支 `feat/v6-0-alpha`）。

## 任务清单与需求追溯

| Task | 主题 | 满足 | 主要文件 | 验证命令 |
|---|---|---|---|---|
| Task 1 | `ctx` 新增 `gate` / `gc` 与 `runtime-env.md` 骨架 | FR-004, FR-006, FR-007 | `dw-code-facts/scripts/ctx/src/{gate.js,gc.js,commands.js,cli.js}`, `assets/context-layer/runtime-env.md`, `scripts/ctx/README.md`, `test/ctx-gate-gc.test.mjs`, `test/template-contract.test.mjs` | `node --test test/ctx-*.test.mjs test/template-contract.test.mjs` |
| Task 2 | `install.mjs` 支持 SemVer 预发布与 `--install-hooks` | FR-005, FR-009 | `install.mjs`, `test/installer-migration.test.mjs`, `test/installer-hooks.test.mjs` | `node --test test/installer-*.test.mjs test/install-and-doc-governance.test.mjs test/npm-entrypoint.test.mjs` |
| Task 3 | `dw-workflow` 决策摘要卡、可逆快车道、运行态自闭环与核心质量锁 | FR-001, FR-002, FR-007, FR-008 | `dw-workflow/references/{00-流程总纲.md,路径-lean.md,确认门.md,用户沟通纪律.md,实现纪律.md,步骤-8-10-测试.md,测试资产纪律.md}`, `dw-workflow/assets/templates/{eng-spec.md,lean-change-spec.md}`, `dw-workflow/assets/config-snippets/base.md` | `node --test test/gate-sync.test.mjs test/counter-word.test.mjs test/doc-budgets.test.mjs test/cross-reference.test.mjs test/single-home.test.mjs` |
| Task 4 | `dw-review-gate` 异构跨模型对抗复核、`dw-code-facts` 与 `dw-worktree` 联动 | FR-003, FR-006 | `dw-review-gate/{SKILL.md,references/{评审门禁.md,评审轴.md,子代理模板.md,评审处置.md}}`, `dw-code-facts/{SKILL.md,references/代码事实纪律.md}`, `dw-worktree/references/worktree开发纪律.md` | `node --test test/object-surface.test.mjs test/doc-axis.test.mjs test/cards-mandatory.test.mjs test/cross-reference.test.mjs test/single-home.test.mjs` |
| Task 5 | 6.0 契约机器闸 + 全仓测试 + 真实安装器验证 | FR-001..FR-009 | `test/v6-paradigm-contracts.test.mjs`, `test/AGENTS.md` | `node --test test/*.test.mjs` + `.tmp/v6-alpha/install-check/` 真实安装 |
| Task 6 | 6.0.0-alpha.1 发版件、文档与卡片结算、代码评审门（含异构对抗）与合并 | FR-009, AC-009, AC-010 | `dw-system/VERSION`, `dw-system/migrations/6.0.0-alpha.1.md`, `CHANGELOG.md`, `docs/{REQUIREMENTS.md,index.md}`, `engineering-context/**`, `README*.md`, `INSTALL*.md` | 全量测试 + `ctx lint-cards` + `ctx probe` + 评审门全轴清零 |

## 替换清单核销任务映射

- `install.mjs` 原纯三段式 `readVersionFile` / `cmpVersion` / `collectMigrations` → 在 Task 2 原地替换为 SemVer 2.0 预发布实现（原三段式全部兼容）。
- `确认门.md` 旧长段过稿呈现表述 → 在 Task 3 原地替换为 ≤20 行决策摘要卡与结果验收卡契约。
