---
lifecycle: merged
superseded_by: ''
archived: '2026-12-26'
last_confirmed: '2026-12-26'
authority_refs:
  - 'dw-prd-human/scripts/lib/csv.mjs 导出签名（cellToPlainText / extractCsvDataset / serializeCsv / exportMarkdownToCsv）与 export-docx.mjs --csv / --csv-only 实施计划'
---

> **[已归并 | 2026-12-26]** 本实施计划全部任务已完成并通过五轴代码评审门与异构对抗复核，现行口径已归并进 [需求真相源](../REQUIREMENTS.md) 与 [技术 spec](../spec/2026-12-25-dw-system-e2e-test-cases-eng-spec.md)。

# PRD 收尾端到端测试用例清单生成与导出 Coding Plan

**Goal:** 为 `dw-prd`、`dw-prd-human` 与 `dw-workflow` 落地纯端到端（不含单元测试）的测试用例清单收尾询问、双版本规范与模板、下游自动消费契约，以及零依赖 UTF-8 BOM CSV 表格导出能力。
**Architecture:** 以 `dw-prd/references/端到端测试用例清单.md` 为唯一规范家、配两份模板（人读版与 Agent 人机双分版）；`dw-prd` 与 `dw-prd-human` 在定稿落盘后按需加载该规范并允许双向切换类型；`dw-prd-human/scripts/lib/csv.mjs` 复用 `lib/markdown.mjs` 并在 `export-docx.mjs` 中提供 `--csv` / `--csv-only` 导出；`dw-workflow` 在需求理解与测试阶段自动消费机测与人测项。
**Tech Stack:** Node.js ≥20 ESM（零第三方依赖）、Markdown、node:test。
**Worktree:** `/Users/weidwonder/projects/dw-system/.worktrees/e2e-test-cases`
**Task Branch:** `feat/e2e-test-cases`
**目标主分支:** `main`

---

### Task 1：新建唯一规范家与两份端到端测试用例清单模板

**Slice:** 落地纯端到端测试用例清单的唯一规范文档、面向人模板与面向 Agent 双分模板。 ｜ **依赖：** 无

**满足:** `FR-001, FR-002`

**Files:**
- Create: `dw-system/skills/dw-prd/references/端到端测试用例清单.md`
- Create: `dw-system/skills/dw-prd/assets/templates/e2e-test-cases-human.md`
- Create: `dw-system/skills/dw-prd/assets/templates/e2e-test-cases-agent.md`

**Interfaces:**
- Consumes: `dw-prd` 原型读取命令与 `dw-prd-human/scripts/export-docx.mjs` 参数契约
- Produces: 规范锚点 `端到端测试用例清单.md`（§一至§六）及两份模板路径

- [x] **Step 1**: 按 `skill-principle` 与 `dw-prose` 写出 `端到端测试用例清单.md`（含目录、端到端红线与禁止单元测试、两类清单差异与默认推荐/切换规则、面向 Agent 人机拆分四类判据与防偷懒护栏、生成自检与落盘导出流程、2 个完整端到端案例），控制单篇体积远低于 24,000 字节。
- [x] **Step 2**: 写出 `e2e-test-cases-human.md`（无 frontmatter、自然中文 9 列表、含占位符与执行记录列）与 `e2e-test-cases-agent.md`（标准 frontmatter 符合 `template-contract`、机测 `E2E-AUTO-###` 与人测 `E2E-MAN-###` 独立分章）。
- [x] **Step 3**: 检查体积与模板字段，commit。

---

### Task 2：完成四个 skill 的流程接线与文档更新

**Slice:** 将端到端测试用例清单的询问触发、按需读取、导出指南、下游消费与命名规范全部接进 `dw-prd`、`dw-prd-human`、`dw-workflow`、`dw-doc-governance`。 ｜ **依赖：** Task 1 的规范分册与模板路径

**满足:** `FR-003, FR-004, FR-005`

**Files:**
- Modify: `dw-system/skills/dw-prd/SKILL.md`
- Modify: `dw-system/skills/dw-prd/references/00-prd生成流程.md`
- Modify: `dw-system/skills/dw-prd-human/SKILL.md`
- Modify: `dw-system/skills/dw-prd-human/references/00-人读PRD生成流程.md`
- Modify: `dw-system/skills/dw-prd-human/references/导出与配图工具.md`
- Modify: `dw-system/skills/dw-workflow/SKILL.md`
- Modify: `dw-system/skills/dw-workflow/references/00-流程总纲.md`
- Modify: `dw-system/skills/dw-workflow/references/步骤-1-7-设计与实现.md`
- Modify: `dw-system/skills/dw-workflow/references/步骤-8-10-测试.md`
- Modify: `dw-system/skills/dw-workflow/references/路径-lean.md`
- Modify: `dw-system/skills/dw-doc-governance/references/文档治理.md`

**Interfaces:**
- Consumes: Task 1 产出的 `端到端测试用例清单.md` 小节锚点及两份模板名
- Produces: 跨 skill 一层直达指针与 `dw-workflow` 消费规则

- [x] **Step 1**: 更新 `dw-prd/SKILL.md` 与 `dw-prd/references/00-prd生成流程.md`（保持组稿 1–9 步号不变，并控制 `00-prd生成流程.md` ≤24,000 字节）。
- [x] **Step 2**: 更新 `dw-prd-human/SKILL.md`、`00-人读PRD生成流程.md` 与 `导出与配图工具.md`。
- [x] **Step 3**: 更新 `dw-workflow` 五处与 `dw-doc-governance/references/文档治理.md` §默认命名。
- [x] **Step 4**: 跑既有机器闸（`cross-reference`、`single-home`、`doc-budgets`、`cards-mandatory`、`prd-review-gate`、`prd-human-skill`、`counter-word`）确认无回归，commit。

---

### Task 3：TDD 实现零依赖 UTF-8 BOM CSV 导出能力并接入 `export-docx.mjs`

**Slice:** 支持将 Markdown 表格（含多章节测试用例表与 `<br>` 单元格换行）零依赖导出为 Excel 直接打开无乱码的 UTF-8 BOM CSV，同时支持 `--csv <path>` 双导与 `--csv-only` 单导。 ｜ **依赖：** 无

**满足:** `FR-006`

**Files:**
- Create: `dw-system/skills/dw-prd-human/scripts/lib/csv.mjs`
- Modify: `dw-system/skills/dw-prd-human/scripts/lib/markdown.mjs`
- Modify: `dw-system/skills/dw-prd-human/scripts/lib/docx.mjs`
- Modify: `dw-system/skills/dw-prd-human/scripts/export-docx.mjs`
- Test: `test/prd-human-export.test.mjs`

**Interfaces:**
- Consumes: `dw-system/skills/dw-prd-human/scripts/lib/markdown.mjs#parseMarkdown` / `#parseInline`
- Produces: `lib/csv.mjs`（`cellToPlainText` / `extractCsvDataset` / `serializeCsv` / `exportMarkdownToCsv`）与 `export-docx.mjs` 的 `--csv` / `--csv-only` 选项

- [x] **Step 1**: 在 `test/prd-human-export.test.mjs` 先写 CSV 导出失败测试（UTF-8 BOM、RFC 4180 引号/逗号/`<br>` 换行转义、多章节用例表合并补「所属分组」、跳过统计/签收小表、面向 Agent 异构双表并集合并、普通无用例表按最大同表头组回退、`--csv` 双导、`--csv-only` 离线单导、无表格退出码 1 且不写出 `.docx` 半成品、`--check` 优先零写盘）。
- [x] **Step 2**: 运行 `node --test test/prd-human-export.test.mjs` 确认新用例失败。
- [x] **Step 3**: 实现 `dw-system/skills/dw-prd-human/scripts/lib/csv.mjs` 并在 `export-docx.mjs` 接入 `--csv` / `--csv-only` 与原子写盘、`--json` 字段及人类可读输出。
- [x] **Step 4**: 重跑 `node --test test/prd-human-export.test.mjs` 确认全部通过，commit。

---

### Task 4：补充端到端测试用例清单技能契约测试（含反向自检）

**Slice:** 用机器闸锁住本次新增规范的结构契约、双技能接线、下游消费与禁用单元测试红线，并验证模板与解析器的往返契约。 ｜ **依赖：** Task 1、Task 2、Task 3

**满足:** `FR-007`

**Files:**
- Create: `test/e2e-test-cases-skill.test.mjs`
- Modify: `test/AGENTS.md`

**Interfaces:**
- Consumes: Task 1–3 全部产物与 `test/skill-files.mjs`
- Produces: `test/e2e-test-cases-skill.test.mjs` 契约测试

- [x] **Step 1**: 编写 `test/e2e-test-cases-skill.test.mjs`：校验唯一规范家必备章节（含端到端/禁单测红线、四类人机拆分判据与防偷懒护栏、2 个案例）、两份模板骨架（人读无 frontmatter 且填值后过 `--check` 与 `--csv-only`；Agent 版带 frontmatter 且人机分章，未填态 `authority_refs` 被 `ctx probe` 判未填）、`dw-prd` 与 `dw-prd-human` 双技能收尾询问与互相切换、`dw-workflow` 与 `dw-doc-governance` 接线、并对核心校验逻辑做反向自检（植入必错样本确认判红）。
- [x] **Step 2**: 更新 `test/AGENTS.md` 登记新闸说明。
- [x] **Step 3**: 跑 `node --test test/e2e-test-cases-skill.test.mjs`，确认绿灯后 commit。

---

### Checkpoint：Task 1–4 之后
- [x] 全部测试通过（`node --test test/*.test.mjs`）
- [x] `ctx gate` 与 `ctx lint-cards` 零新增违规
- [x] 临时目录真装验证（`./install.mjs .tmp/e2e-test-cases/install-check --source-dir=. --yes --no-companions --no-codegraph --no-ctx-link`）并实跑装出的 `export-docx.mjs --csv-only`

---

### Task 5：刷新变更日志、卡片、需求真相源与索引，执行评审门并合入主分支

**Slice:** 同步全部受触碰文档资产，完成多轴代码评审门（A/B/C/D/S + 异构复核），清零 P0/P1 并合并回 `main`。 ｜ **依赖：** Task 1–4 与 Checkpoint

**满足:** `FR-007`

**Files:**
- Modify: `CHANGELOG.md`
- Modify: `engineering-context/cards/dw-system/人读PRD导出.md`
- Modify: `engineering-context/cards/dw-system/skill文档.md`
- Modify: `docs/REQUIREMENTS.md`
- Modify: `docs/index.md`
- Create: `docs/report/2026-12-26-e2e-test-cases-review-report.md`

- [x] **Step 1**: 写入 `CHANGELOG.md` `## 未发布` 条目、更新两张卡片与 `docs/index.md`（登记本次 spec 与 plan）。
- [x] **Step 2**: 运行全量测试、`ctx gate` 与安装验证。
- [x] **Step 3**: 按 `dw-review-gate` 执行完整代码评审门（P + K 面：A 规范 / B 忠实 / C 残留 / D 文档 / S skill 原则 + 异构对抗复核），清零 P0/P1，落盘评审报告与 D 轴结算。
- [x] **Step 4**: 准出归并需求真相源（`docs/REQUIREMENTS.md`）、将本 plan 归档（`lifecycle: merged` + 头注 + 移入 `docs/index-archive.md`）、最终复跑全量测试与 `ctx gate`。
- [x] **Step 5**: 完成与自动合并门：`git merge --no-ff` 回 `main`、移动 `reviewed-through` tag、跑合并后验证并清理 worktree。

## Risks and Mitigations
| Risk | Impact | Mitigation |
|---|---|---|
| `dw-prd/references/00-prd生成流程.md` 当前 23,731 字节，极易突破 24,000 字节上限 | M | 详细规范全部下沉至新分册 `端到端测试用例清单.md`，`00-prd生成流程.md` 仅留一行指针并对同节冗余字词做无损精简，用 `doc-budgets.test.mjs` 实测 |
| 跨 skill 重复写规范句子触发 `single-home.test.mjs` | M | 所有规则只在 `端到端测试用例清单.md` 展开，其余 skill 仅写名字加指针 |
| Windows Excel 打开无 BOM CSV 中文乱码或单元格内 `<br>` 破坏行结构 | H | 统一输出 UTF-8 BOM `\uFEFF` + `\r\n` + RFC 4180 双引号包裹与 `""` 转义，并写单测精确验证字节头与多行转义 |

## 替换清单核销（来自 spec §8.2）

| 被取代物 | 删除任务 | 实测引用数 | 核销 |
|---|---|---|---|
| 无 | — | — | ✅ |

## 完成与自动合并

- [x] **代码评审门通过**：P + K 面全部轴（A/B/C/D/S）报告齐全，P0/P1 已清零
- [x] **需求覆盖核销**：`FR-001`–`FR-007` 全覆盖且无镀金
- [x] 替换清单核销完毕（无被取代物）
- [x] 全量测试、`ctx gate` 与临时目录真装验证全绿
- [x] worktree 干净、已吸收最新 `main`、本地 `--no-ff` 合并并完成合并后验证与收尾
