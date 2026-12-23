---
lifecycle: merged
superseded_by: ''
archived: '2026-12-23'
last_confirmed: '2026-12-23'
authority_refs:
  - 'dw-code-facts §10.2 与 dw-workflow 确认门.md 全局 bulk 跨仓触发入口替换方案'
---

> **已归档（2026-12-23）｜lifecycle: merged**：本实施计划全部任务已执行完毕并经三轴代码评审门通过。与现行文档冲突时**以现行为准**，现行口径见 `docs/spec/2026-12-22-dw-system-bulk-global-cli-eng-spec.md` 与 `docs/REQUIREMENTS.md`。

# dw-system 全局 bulk 跨仓触发对齐 Coding Plan

**Goal:** 将 `dw-system` 中 `dw-code-facts` §10.2 与 `dw-workflow` `确认门.md` 的跨仓触发入口升级为向上探测 `.bulk/config.yaml` 并优先调用全局 `bulk`（`~/.bulk/bin/bulk` 兜底），同步测试、文档与 `CHANGELOG.md` 并保持全部机器闸全绿。
**Architecture:** 仅更新规范文本权威处、机器闸断言与现行文档真相源，不触碰 `install.mjs`、`ctx` 与 `dw-system/VERSION`。
**Tech Stack:** Node.js ≥20、`node:test`。
**Worktree:** `/Users/weidwonder/projects/dw-system/.worktrees/bulk-global-cli-compat`
**Task Branch:** `feat/bulk-global-cli-compat`
**目标主分支:** `main`

---

### Task 1：更新 `代码事实纪律.md` §10.2、`确认门.md` §兼容取舍确认门 与 `test/change-awareness.test.mjs`

**Slice:** 切换跨仓工作区探测标识（`.bulk/config.yaml`）与全局 `bulk` 命令调用（附 `~/.bulk/bin/bulk` 兜底），保持自动降级边界与单一家约束。 ｜ **依赖：** 无

**满足:** `FR-001, FR-002, FR-003`

**Files:**
- Modify: `dw-system/skills/dw-code-facts/references/代码事实纪律.md:173-186`
- Modify: `dw-system/skills/dw-workflow/references/确认门.md:10`
- Modify: `test/change-awareness.test.mjs:184-206`

- [x] **Step 1**: 更新 `test/change-awareness.test.mjs`：断言 `代码事实纪律.md` §10.2 与 `确认门.md` 均包含 `.bulk/config.yaml` 探测与 `bulk validate --check-upgrade` / `bulk validate --upstream-impact`（及 `~/.bulk/bin/bulk` 兜底），并断言不再残留 `.bulk/scripts/bulk.mjs`。
- [x] **Step 2**: 更新 `代码事实纪律.md` §10.2 与 `确认门.md` §兼容取舍确认门（注意 `single-home.test.mjs` 不跨文件重复 MUST/SHOULD 句，不超 `doc-budgets.json` 24KB 上限）。
- [x] **Step 3**: 运行 `node --test test/change-awareness.test.mjs test/single-home.test.mjs test/doc-budgets.test.mjs test/cross-reference.test.mjs` 确认 PASS。

---

### Task 2：同步 `docs/REQUIREMENTS.md`、关联 spec 标注、`docs/index.md`、`CHANGELOG.md` 并跑全量测试

**Slice:** 完成文档一致性、生命周期标注与全量机器闸验证。 ｜ **依赖：** Task 1

**满足:** `FR-003`

**Files:**
- Modify: `docs/REQUIREMENTS.md`、`docs/spec/2026-12-22-dw-system-repo-bulk-compat-eng-spec.md`、`docs/index.md`、`CHANGELOG.md`

- [x] **Step 1**: 在 `docs/spec/2026-12-22-dw-system-repo-bulk-compat-eng-spec.md` 加注跨仓触发口径已由 `docs/spec/2026-12-22-dw-system-bulk-global-cli-eng-spec.md` 升级为全局 `bulk` 并刷 `last_confirmed: '2026-12-23'`；同步 `docs/REQUIREMENTS.md` 与 `docs/index.md`（单行 ≤360 字节）。
- [x] **Step 2**: 在 `CHANGELOG.md` `## 未发布` 写入 `### 不兼容`（`dw-code-facts / dw-workflow 跨仓触发入口` —— 旧：`.bulk/scripts/bulk.mjs`；新：`.bulk/config.yaml` + 全局 `bulk`；迁移：安装全局 `bulk` CLI 或按单仓降级继续）。
- [x] **Step 3**: 运行 `node --test test/*.test.mjs` 与 `ctx lint-cards` 确认 100% PASS。

## 替换清单核销

| 被取代物 | 删除任务 | 实测引用数 | 核销 |
|---|---|---|---|
| `代码事实纪律.md` §10.2 与 `确认门.md` 中的 `.bulk/scripts/bulk.mjs` 探测与调用串 | Task 1 | 0 | ✅ |
| `test/change-awareness.test.mjs` 对 `.bulk/scripts/bulk.mjs` 的旧断言 | Task 1 | 0 | ✅ |
