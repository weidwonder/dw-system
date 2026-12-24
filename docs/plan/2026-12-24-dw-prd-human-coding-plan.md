---
lifecycle: merged
superseded_by: ''
archived: '2026-12-24'
last_confirmed: '2026-12-24'
authority_refs:
  - 'dw-prd-human 实施计划接口契约：export-docx.mjs、lib/markdown.mjs、lib/render.mjs、lib/docx.mjs 的导出函数签名与测试覆盖顺序'
---

> **已归档（2026-12-24）｜lifecycle: merged**：本实施计划全部任务已执行完毕并经五轴三轮代码评审门通过。与现行文档冲突时**以现行为准**，现行口径见 `docs/spec/2026-12-24-dw-system-dw-prd-human-eng-spec.md` 与 `docs/REQUIREMENTS.md`。

# dw-prd-human Coding Plan

> 按 `docs/spec/2026-12-24-dw-system-dw-prd-human-eng-spec.md`（已过 spec 过稿门）拆成 5 个可独立验证的垂直切片，按序执行、逐批验证并提交。

**Goal:** 在 `dw-system` 中落地第 9 个 skill `dw-prd-human`（按功能五段式人读 PRD 流程、模板、写作与复核纪律）及其零第三方依赖 Markdown 校验与 `.docx`（含原型自动截屏与 Mermaid 渲染及优雅降级）导出工具 `scripts/export-docx.mjs`，完成全仓接线、卡片更新、全量测试与代码评审门。
**Architecture:** 技能文档与模板存放在 `dw-system/skills/dw-prd-human/`，复用 `dw-prd` 的批量提问、取证与 `preview.mjs` 原型能力（零重复展开）；导出 CLI 位于 `dw-system/skills/dw-prd-human/scripts/`，内部按解析机检（`lib/markdown.mjs`）、跨平台渲染与降级（`lib/render.mjs`）、纯 Node OOXML/ZIP 打包（`lib/docx.mjs`）三层单向组合。
**Tech Stack:** Node.js ≥20 ESM（零第三方 npm 依赖）、Markdown、OOXML（`.docx`）、跨平台无头 Chromium（可选增强）与 `mmdc`（可选增强）、`node:test`。
**Worktree:** `/Users/weidwonder/projects/dw-system/.worktrees/dw-prd-human`
**Task Branch:** `feat/dw-prd-human`
**目标主分支:** `main`

---

### Task 1：Markdown 解析与机检模块（`lib/markdown.mjs`）

**Slice:** 打通人读 PRD Markdown 源稿到 AST 解析以及 `--check` 全部静态机检规则（9 类错误与 3 类警告），并跑通独立单元测试。 ｜ **依赖：** 无

**满足:** `FR-007`

**Files:**
- Create: `dw-system/skills/dw-prd-human/scripts/lib/markdown.mjs`
- Test: `test/prd-human-export.test.mjs`（首批解析与机检用例）

**Interfaces:**
- Consumes: 无
- Produces:
  - `parseMarkdown(text) -> { title, blocks, headings, tableCaptions, directiveErrors, unclosedFence }`
  - `checkMarkdown(parsed, { inputDir, prototypePath?, prototypeHtml? }) -> { ok, errors, warnings, stats }`
  - `extractPrototypeScreens(html)`、`matchScreenState(states, wanted)`

- [x] **Step 1**: 实现 `scripts/lib/markdown.mjs`（支持标题序号抽取、行内格式解析、多级/松散列表、GFM 表格、引用块、代码块、Mermaid、本地图片、`proto` / `proto-grid` 指令解析，以及全部静态机检规则）。
- [x] **Step 2**: 编写 `test/prd-human-export.test.mjs` 解析与机检测试（覆盖合法源稿、未闭合围栏、占位符 `{{...}}`/`TBD`/`TODO`/`FIXME` 与显式待填括号并跳过常规中文按钮、失效章节与表号引用、非法 `proto` 指令、缺失本地图片、缺失原型文件/屏名/状态、标题层级跳跃警告）。
- [x] **Step 3**: 运行 `node --test test/prd-human-export.test.mjs` 确认全部通过并提交。

---

### Task 2：跨平台原型截屏 / Mermaid 渲染与纯 Node OOXML `.docx` 生成器（`lib/render.mjs`、`lib/docx.mjs`、`export-docx.mjs`）

**Slice:** 打通从 Markdown 源稿到标准 `.docx` 文件（支持 `--no-render` 离线降级与真实 Chromium/`mmdc` 高清嵌图）的完整 CLI 导出链路，并用真实 `preview.mjs` 原型与 ZIP/XML 校验完成端到端测试。 ｜ **依赖：** Task 1 的 `lib/markdown.mjs`

**满足:** `FR-008, FR-009, FR-010`

**Files:**
- Create: `dw-system/skills/dw-prd-human/scripts/lib/render.mjs`
- Create: `dw-system/skills/dw-prd-human/scripts/lib/docx.mjs`
- Create: `dw-system/skills/dw-prd-human/scripts/export-docx.mjs`
- Modify: `test/prd-human-export.test.mjs`（补充 `.docx` 结构校验、离线降级、错误路径、真实浏览器截屏与 `mmdc` 端到端链路测试）

**Interfaces:**
- Consumes: `parseMarkdown`, `checkMarkdown`, `extractPrototypeScreens`, `matchScreenState`
- Produces:
  - `findBrowser`, `findMmdc`, `needsWinShell`, `readImageSize`, `extractPrototypeScreens`（再导出）, `captureProtoShot`, `renderMermaid`
  - `crc32`, `createZip`, `scaleImageEmu`, `buildDocx`
  - `exportDocx`, `runCli` 以及可执行 CLI `node dw-system/skills/dw-prd-human/scripts/export-docx.mjs`

- [x] **Step 1**: 实现 `scripts/lib/render.mjs`（跨平台 Chromium 探测、无损临时渲染页与批注隐藏、屏隔离与状态切换、`--dump-dom` 尺寸测量 + `--screenshot` 高清 PNG 截取、独立 HTML `click` 支持、`mmdc` 渲染及 Windows `.cmd` shell 适配、PNG/JPEG/GIF 头尺寸读取、优雅降级结构）。
- [x] **Step 2**: 实现 `scripts/lib/docx.mjs`（纯 Node CRC32 + deflate PKZIP 打包、符合 ECMA-376 顺序的 OOXML 样式表、独立重排多级/混合列表编号 `numbering.xml`、页眉页脚页码、全宽自动权重的跨页表头表格、图表标题 `keepNext`、等比缩放单图与 `proto-grid` 网格、降级占位卡片、严格 XML 实体转义与非法控制符剥离）。
- [x] **Step 3**: 实现 `scripts/export-docx.mjs`（CLI 参数解析、`--check`、`--no-render`、`--prototype`、`--assets-dir`、`--chrome`、`--mmdc`、`--json`、原子写盘与临时目录 `finally` 清理）。
- [x] **Step 4**: 扩充 `test/prd-human-export.test.mjs` 覆盖所有契约、真实 `preview.mjs` 多状态像素差异与 `click` 差异、`mmdc` 端到端测试、原原型零改动不变量校验及 ZIP 完整性检查；并在真实 `.tmp/` 中用同事参考原型跑一次导出、目检产出 `.docx` 渲染页图。
- [x] **Step 5**: 运行 `node --test test/prd-human-export.test.mjs` 全绿并提交。

---

### Task 3：`dw-prd-human` 技能文档与人读五段式模板

**Slice:** 交付完整符合 `skill-principle` 与 `dw-prose` 的 `dw-prd-human` 技能文档集（入口 + 4 份按需分册 + 模板），满足体积上限、交叉引用、单一归属与计数词全仓约束。 ｜ **依赖：** Task 2 的 `export-docx.mjs` 真实参数与行为

**满足:** `FR-001, FR-002, FR-003, FR-004, FR-005, FR-006`

**Files:**
- Create: `dw-system/skills/dw-prd-human/SKILL.md`
- Create: `dw-system/skills/dw-prd-human/assets/templates/human-prd.md`
- Create: `dw-system/skills/dw-prd-human/references/00-人读PRD生成流程.md`
- Create: `dw-system/skills/dw-prd-human/references/写作与排版纪律.md`
- Create: `dw-system/skills/dw-prd-human/references/人读PRD复核与质量清单.md`
- Create: `dw-system/skills/dw-prd-human/references/导出与配图工具.md`

**Interfaces:**
- Consumes: `dw-prd` 各权威分册（跨 skill 指针）、`export-docx.mjs` CLI 契约
- Produces: 可独立发现和加载的 `dw-prd-human` skill

- [x] **Step 1**: 按 `skill-principle` Step B2–B4 编写 `SKILL.md` 与 `assets/templates/human-prd.md`。
- [x] **Step 2**: 编写 4 份 `references/*.md`（每份 ≤ 24,000 字节、超 100 行带小节目录、案例与排错表齐全、复用 `dw-prd` 处同行点名属主 skill 且不重复展开规范句）。
- [x] **Step 3**: 按 `skill-principle` Step B5 对 `dw-prd-human` 逐条自审并修完问题，核实字节体积并提交。

---

### Task 4：全仓接线、契约测试与安装器实装验证

**Slice:** 把 `dw-prd-human` 接入 `dw-workflow` / `dw-prd` 路由，补齐技能契约测试与反向自检，完成隔离目录实装验证。 ｜ **依赖：** Task 3 的 `dw-prd-human` 技能目录

**满足:** `FR-011, FR-012`

**Files:**
- Modify: `dw-system/skills/dw-workflow/SKILL.md`
- Modify: `dw-system/skills/dw-prd/SKILL.md`
- Modify: `test/cards-mandatory.test.mjs`
- Create: `test/prd-human-skill.test.mjs`

**Interfaces:**
- Consumes: `dw-system/skills/dw-prd-human/`、`install.mjs`
- Produces: 全仓通过的路由接线与新增技能契约闸

- [x] **Step 1**: 更新 `dw-workflow/SKILL.md`（归属表与到哪一步用哪个 skill）及 `dw-prd/SKILL.md`（description 排除子句）。
- [x] **Step 2**: 更新 `test/cards-mandatory.test.mjs` 加入 `dw-prd-human`；新增 `test/prd-human-skill.test.mjs`（校验 frontmatter、模板必备章节与五段式、四份分册与案例/异常表、与 `dw-prd` 指针归属、无第三方依赖与测试夹具隔离、安装器实装副本独立运行 `export-docx.mjs`），并对新闸执行反向自检（植入坏样本确认判红后撤回转绿）。
- [x] **Step 3**: 运行 `./install.mjs .tmp/dw-prd-human/install-check --source-dir=. --yes --no-companions --no-codegraph --no-ctx-link` 验证真实安装并运行全量测试 `node --test test/*.test.mjs`。
- [x] **Step 4**: 提交。

---

### Task 5：文档、代码事实层卡片与变更日志同步

**Slice:** 刷新仓库说明、需求真相源、索引、代码事实层与 `CHANGELOG.md`，确保 `ctx lint-cards` 零新增违规、`ctx probe` 门禁自检通过与全仓测试全绿，做好进入代码评审门准备。 ｜ **依赖：** Task 4 全量测试通过

**满足:** `FR-011`

**Files:**
- Modify: `AGENTS.md`
- Modify: `README.md`
- Modify: `README_zh.md`
- Modify: `INSTALL.md`
- Modify: `INSTALL_zh.md`
- Modify: `docs/REQUIREMENTS.md`
- Modify: `docs/index.md`
- Modify: `CHANGELOG.md`
- Modify: `engineering-context/capability-registry.md`
- Modify: `engineering-context/cards/dw-system.md`
- Modify: `engineering-context/cards/dw-system/skill文档.md`
- Create: `engineering-context/cards/dw-system/人读PRD导出.md`

- [x] **Step 1**: 同步更新上述文档与卡片（确保 `AGENTS.md` 扣块后 ≤ 12,000 字节、`docs/index.md` 单条 ≤ 360 字节、域卡遵循四固定小节与体积上限）。
- [x] **Step 2**: 运行 `node dw-system/skills/dw-code-facts/scripts/ctx/src/cli.js lint-cards`（零新增违规）、`node dw-system/skills/dw-code-facts/scripts/ctx/src/cli.js probe`（确认门禁自检通过，因本仓 `probe-set.md` 存量占位缺口呈预期 `NO-PROBE`）、`node --test test/*.test.mjs` 确认全绿并提交。

---

### Checkpoint：Task 1–5 之后
- [x] 全仓 `node --test test/*.test.mjs` 全绿
- [x] `ctx lint-cards` 零新增违规通过（`ctx probe` 门禁自检通过、本仓存量占位呈预期 `NO-PROBE`）
- [x] 隔离安装验证与端到端 `.docx` 导出（含真实原型截屏与流程图）验证通过
- [x] 进入 `dw-review-gate` 完整评审门（规范、忠实、残留、文档、skill 原则五轴）

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| 纯 Node 生成的 `.docx` 在 Word / LibreOffice 中出现 XML 校验报错或图片比例错乱 | H | 严格遵循 OOXML Schema，所有文本实体转义并剔除非法控制字符，实跑 `zipfile -t` 与 `soffice --headless --convert-to pdf`（或 `read_file` 视觉渲染）双重验证 |
| 新增 skill 文档触发 `single-home` / `cross-reference` / `counter-word` / `doc-budgets` 任一机器闸 | M | 所有复用 `dw-prd` 的判据用属主指针替代复述，不写受检计数词，每篇控制在体积上限的 60% 以内，完成后立即全量跑 `node --test test/*.test.mjs` |
| 跨平台（Windows/Linux/macOS）路径与无头浏览器探测差异 | M | 统一用 `node:path` 与 `pathToFileURL`，复用 `test/prototype-overlay-pin.test.mjs` 已验证的浏览器候选路径，无浏览器环境稳定降级不报错 |

## 替换清单核销（来自 spec §8.2）

| 被取代物 | 删除任务 | 实测引用数 | 核销 |
|---|---|---|---|
| 无（纯新增能力） | — | — | ✅ 无需删除 |

## 完成与自动合并

- [x] **代码评审门通过**：规范、忠实、残留、文档、skill 原则五轴报告齐全，P0/P1 已清零
- [x] **需求覆盖核销**：`FR-001` 至 `FR-012` 全部由 Task 1–5 覆盖
- [x] 替换清单已核销
- [x] 全量测试、`ctx lint-cards` 零新增违规、安装实测通过
- [x] 任务分支吸收最新 `main` 并重新验证
- [x] worktree 状态干净、全部提交已落盘
- [x] 按 `merge-gate="direct"` 本地非快进合并到 `main`，更新 `reviewed-through` tag，运行合并后验证并按清理判据收尾
