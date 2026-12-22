---
lifecycle: merged
superseded_by: ''
archived: '2026-12-22'
last_confirmed: '2026-12-22'
authority_refs:
  - 'install.mjs#chooseProjectDocsInGit 默认值改为 yes'
  - 'dw-code-facts §10.1 / §10.2 与 dependency.md / commands.js stub 跨仓扩展'
  - 'dw-workflow 确认门.md §兼容取舍确认门 repo_bulk 跨仓下游反查触发'
---

> **已归档（2026-12-22）｜lifecycle: merged**：本实施计划全部任务已执行完毕并经五轴代码评审门通过。与现行文档冲突时**以现行为准**，现行口径见 `docs/spec/2026-12-22-dw-system-repo-bulk-compat-eng-spec.md` 与 `docs/REQUIREMENTS.md`。

# dw-system repo_bulk 协同适配 Coding Plan

**Goal:** 取消 `dw-system/install.mjs` 默认忽略 `/docs/` 与 `/engineering-context/`，并向后兼容地扩展 `dw-code-facts` 依赖声明/SemVer 规则与 `dw-workflow` 兼容取舍确认门 `repo_bulk` 触发入口，保持全部机器闸全绿。
**Architecture:** 以最小增量直接修改权威文件（`install.mjs`、`代码事实纪律.md`、`dependency.md`、`commands.js`、`确认门.md`），严守 `single-home` 与 `doc-budgets` 约束，同步更新文档、卡片、`CHANGELOG.md` 与单测。
**Tech Stack:** Node.js ≥20 ESM（零第三方依赖）、`node:test`。
**Worktree:** `/Users/weidwonder/projects/dw-system/.worktrees/repo-bulk-compat`
**Task Branch:** `feat/repo-bulk-compat`
**目标主分支:** `main`

---

### Task 1：修改 `install.mjs` 默认 `docs-in-git=yes` 并更新测试与说明文档

**Slice:** 安装器首次安装（交互回车与非交互 `--yes`/`--dry-run`/非 TTY）默认不忽略 `/docs/` 与 `/engineering-context/`，同时保留 `--docs-in-git=no`、既有记录沿用与块外规则不接管。 ｜ **依赖：** 无

**满足:** `FR-001, FR-002`

**Files:**
- Modify: `install.mjs:343-346,386-392,905-918,1796-1804,1935-1941`
- Modify: `INSTALL_zh.md:21-29`, `INSTALL.md:21-29`, `README_zh.md:175`, `README.md:175`
- Modify: `test/install-and-doc-governance.test.mjs:536-607`

**Interfaces:**
- Consumes: `install.mjs#readProjectDocsDecision`, `install.mjs#projectDocsIgnoredOutsideBlock`
- Produces: `install.mjs#chooseProjectDocsInGit(opt, gitignoreRaw)` 默认返回 `'yes'`

- [x] **Step 1**: 在 `test/install-and-doc-governance.test.mjs` 将 `quietTarget`（`--yes` 默认值）断言更新为 `project-docs-in-git=yes` 且不含 `/docs/` 与 `/engineering-context/` 忽略行，确认 `--docs-in-git=no` 与重装沿用 `no` 仍完整覆盖。
- [x] **Step 2**: 运行 `node --test test/install-and-doc-governance.test.mjs` 确认新断言先判红（FAIL）。
- [x] **Step 3**: 更新 `install.mjs`：
  - `chooseProjectDocsInGit`: 非交互默认返回 `'yes'`；交互提示改为 `y) 提交进 git（默认，协作者与跨仓工具共享文档与代码事实）` / `n) 不提交，写进 .gitignore 只留在本机`、`请选择 [Y/n]`，仅 `answer === 'n' || answer === 'no'` 返回 `'no'`，其余返回 `'yes'`。
  - 更新 `helpText()`、计划输出与落盘提示文案、`INSTALL_zh.md`、`INSTALL.md`、`README_zh.md`、`README.md`。
- [x] **Step 4**: 运行 `node --test test/install-and-doc-governance.test.mjs test/installer-legacy-upgrade.test.mjs test/install-global.test.mjs` 确认全部 PASS。

---

### Task 2：更新 `dw-code-facts` §10.1 / §10.2、`dependency.md`、`commands.js` stub 与 `dw-workflow` `确认门.md`

**Slice:** 补全 `0.x` 含不兼容至少升次版本规则、依赖声明可选跨仓四字段与来源放宽、`repo_bulk` 上下游触发入口及无 `repo_bulk` 优雅降级。 ｜ **依赖：** 无

**满足:** `FR-003, FR-004, FR-005`

**Files:**
- Modify: `dw-system/skills/dw-code-facts/references/代码事实纪律.md:127-174`
- Modify: `dw-system/skills/dw-code-facts/assets/context-layer/dependency.md:1-28`
- Modify: `dw-system/skills/dw-code-facts/scripts/ctx/src/commands.js:466-498`
- Modify: `dw-system/skills/dw-workflow/references/确认门.md:5-25`
- Modify: `test/change-awareness.test.mjs`

**Interfaces:**
- Consumes: `dw-code-facts/assets/context-layer/dependency.md` 既有五项契约
- Produces: 可选跨仓四字段规范与 `repo_bulk` 触发入口（保持独立单仓 100% 向后兼容）

- [x] **Step 1**: 在 `test/change-awareness.test.mjs` 补充测试用例验证：① §10.1 包含 `0.x` 含 `不兼容` 至少升次版本且不强制跳 `1.0.0`；② §10.2、模板与 `DEPENDENCIES_README_STUB` 包含跨仓可选字段说明（`作用域`、`仓库地址`、`目标分支`、`允许版本范围`）且保留既有五项与示例；③ `确认门.md` §兼容取舍确认门 包含 `repo_bulk` 反查与无 `repo_bulk` 单仓降级说明。
- [x] **Step 2**: 更新 `代码事实纪律.md` §10.1 与 §10.2、`dependency.md`、`commands.js` `DEPENDENCIES_README_STUB` 与 `确认门.md`（严格遵守 `dw-prose`、不跨文件重复 MUST/SHOULD 句、模板用【】占位不引入真实日期、控制文件字节远低于 `doc-budgets.json` 24KB 上限）。
- [x] **Step 3**: 运行 `node --test test/change-awareness.test.mjs test/template-contract.test.mjs test/single-home.test.mjs test/doc-budgets.test.mjs test/cross-reference.test.mjs` 确认全部 PASS。

---

### Task 3：更新文档真相源、卡片、索引归档、`CHANGELOG.md` 并跑全量机器闸

**Slice:** 完成 `dw-system` 文档归档与真相源同步、卡片刷新与全量验证。 ｜ **依赖：** Task 1, Task 2

**满足:** `FR-006`

**Files:**
- Modify: `docs/spec/2026-08-30-安装器询问docs与工程上下文入库-lean-change-spec.md`（置 `lifecycle: superseded`, `superseded_by: 'docs/spec/2026-12-22-dw-system-repo-bulk-compat-eng-spec.md'`, `archived: '2026-12-22'`）
- Modify: `docs/REQUIREMENTS.md`、`docs/index.md`、`docs/index-archive.md`
- Modify: `engineering-context/cards/dw-system/安装主干.md`
- Modify: `CHANGELOG.md`（`## 未发布` 下写 `### 不兼容` 与 `### 变更` 条目；MUST NOT 改 `dw-system/VERSION` 或打 tag）

- [x] **Step 1**: 归档旧 `2026-08-30` spec 并更新 `docs/index.md`（单条行长 ≤360 字节）与 `docs/index-archive.md`，同步登记新 eng-spec 与 coding plan。
- [x] **Step 2**: 更新 `docs/REQUIREMENTS.md` 安装器默认入库与变更感知段落、刷新 `engineering-context/cards/dw-system/安装主干.md`、写入 `CHANGELOG.md` `## 未发布`。
- [x] **Step 3**: 运行全量测试与卡片体检与安装验证：
  - `node --test test/*.test.mjs`
  - `node dw-system/skills/dw-code-facts/scripts/ctx/src/cli.js lint-cards`
  - `node dw-system/skills/dw-code-facts/scripts/ctx/src/cli.js probe`
  - 创建 `.tmp/repo-bulk-compat/install-check/`，跑 `node ./install.mjs .tmp/repo-bulk-compat/install-check --source-dir=. --yes --no-companions --no-codegraph --no-ctx-link`，核实生成的 `.gitignore` 含 `# dw-system:project-docs-in-git=yes` 且不忽略 `/docs/` 与 `/engineering-context/`，随后清理 `.tmp/repo-bulk-compat/`。

---

### Checkpoint：Task 1–3 之后
- [x] 全部 `node --test test/*.test.mjs` 100% PASS
- [x] `ctx lint-cards` 与 `ctx probe` 0 新增违规
- [x] 真安装演练验证通过且 `.tmp/` 已清理

## 替换清单核销

| 被取代物 | 删除任务 | 实测引用数 | 核销 |
|---|---|---|---|
| `install.mjs#chooseProjectDocsInGit` 默认 `'no'` 分支与 `[y/N]` 提示 | Task 1 | 0 | ✅ |
| `docs/spec/2026-08-30-安装器询问docs与工程上下文入库-lean-change-spec.md` `active` 状态 | Task 3 | 0（已移入 `index-archive.md`） | ✅ |

## 完成与自动合并
- [ ] 代码评审门（A/B/C/D/S 五轴）P0/P1 清零
- [ ] 需求覆盖核销（FR-001..FR-006 全覆盖）
- [ ] 替换清单全部核销
- [ ] worktree 干净并先于 `repo_bulk` 合并至 `main`，合并后复跑全量测试并更新 `reviewed-through` tag
