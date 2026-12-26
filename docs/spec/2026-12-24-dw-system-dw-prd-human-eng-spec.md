---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-26'
authority_refs:
  - 'dw-prd-human 技能（dw-system/skills/dw-prd-human/）：面向人类评审与研发团队的 PRD 生成流程、按功能五段式模板、写作与复核纪律，以及零依赖 Markdown 转 Word（.docx）与原型截屏导出工具 scripts/export-docx.mjs'
---

# dw-system_技术 Spec — 新增人读版 PRD 技能（dw-prd-human）与 Word 导出工具

> 本文按 RFC 2119 解释 MUST / MUST NOT / SHOULD / MAY 关键词。
> 本文是工程内部设计，描述 `dw-prd-human` 技能文档集与零第三方依赖导出工具 `export-docx.mjs` 的技术契约、模块边界、降级策略与验收标准。
> **演进注（2026-12-26）**：主体仍现行；`export-docx.mjs` 已新增第 4 个内部模块 `scripts/lib/csv.mjs`（支持 `--csv` / `--csv-only` 导出 UTF-8 BOM CSV）、`InlineRun` 新增 `break: true` 以支持表格 `<br>` → `<w:br/>` 软换行，且第 6 步交付收尾增加询问生成端到端测试用例清单，详以 [2026-12-25-dw-system-e2e-test-cases-eng-spec.md](./2026-12-25-dw-system-e2e-test-cases-eng-spec.md) 为准。

## 0. 阅读导引

- **一句话目的**：在 `dw-system` 中新增第 9 个 skill `dw-prd-human`，专门用于生成适合人类产品、业务、研发与测试团队阅读的按功能五段式 PRD，并提供零第三方 npm 依赖的命令行工具将 Markdown 源稿一键导出为排版规范的 Word（`.docx`）文档（本机具备浏览器或 Mermaid 工具时自动嵌入交互原型截图与流程图，缺失时优雅降级为图文占位框）。
- **端到端场景**：
  1. **从零产出并导出 Word**：产品或开发者唤起 `dw-prd-human` 描述一个要交给人类研发团队实现的功能需求；AI 复用 `dw-prd` 的批量提问、现状取证与 `preview.mjs` 原型能力完成澄清并生成可交互 HTML 原型，按“概述 → 通用规则 → 功能模块五段式 → 验收场景 → 待确认问题与已关闭 → 后续储备 → 版本记录”产出 Markdown 源稿，经用户过稿与人读口径复核后，运行 `export-docx.mjs` 导出带真实原型截图、多状态对比图与流程图的 `.docx` 文件交付评审。
  2. **已有内容转写或评审升版**：用户已有 `dw-prd` 产出的 AI 开发版 PRD 或已有交互原型，或者刚开完需求评审会拿到一串修改结论；唤起 `dw-prd-human` 选择转写模式或迭代升版模式，自动重组为按功能五段式人读稿，同步更新已关闭问题清单、追加版本记录，并通过 `export-docx.mjs --check` 拦截章节编号失效、表号断链、残留占位符等人工改稿常见错误后再导出新版 `.docx`。
  3. **无外部渲染工具的离线降级**：在未安装 Chrome / Edge 或未安装 Mermaid CLI（`mmdc`）的机器上运行 `export-docx.mjs`，工具不报错崩溃，正常生成结构完整、样式规范的 `.docx`，把原型配图与 Mermaid 流程图位置替换为带屏名、状态与原图说明的浅黄色占位卡片，并在命令行输出与 `--json` 摘要里逐条列出降级项与补齐指引。
- **核心流程图**：

```mermaid
flowchart TD
  A["唤起 dw-prd-human"] --> B{"判断入口模式"}
  B -->|从零梳理| C["复用 dw-prd 批量提问与现状取证"]
  B -->|转写已有 PRD 或原型| D["读入既有 PRD 与原型提取业务要素"]
  B -->|评审后迭代升版| E["读入旧版人读 PRD 与评审结论"]
  C --> F["涉及界面时复用 dw-prd preview.mjs 生成或更新原型"]
  D --> F
  E --> F
  F --> G["按五段式模板生成 Markdown 源稿并写入配图指令"]
  G --> H["运行 export-docx.mjs --check 机检占位符与交叉引用"]
  H --> I["用户过稿门与人读口径复核门"]
  I --> J["写入目标路径 Markdown 源稿"]
  J --> K["运行 export-docx.mjs 导出 Word (.docx)"]
  K --> L{"本机存在 Chrome/Edge 与 mmdc？"}
  L -->|均可用| M["自动截取原型指定屏与状态、渲染流程图并嵌入 docx"]
  L -->|部分或全部缺失| N["可用项正常嵌图，缺失项降级为图文占位卡片并报告"]
```

- **决策表**：

| 输入 / 状态 | 条件 | 走向 / 处置 | 结果 |
|---|---|---|---|
| 用户要求产出给人类研发/评审看的 PRD | 无现成 PRD 与原型 | 进入从零梳理模式 | 走分批澄清、原型构建、五段式成稿与 `.docx` 导出 |
| 用户提供已有 `dw-prd` 稿或交互原型 | 需改为人类易读版本 | 进入转写模式 | 提取现有事实与交互，按功能五段式重组并补算例与配图指令 |
| 用户提供旧版人读 PRD 与评审意见 | 需迭代出 V1.x / V2.0 | 进入迭代升版模式 | 同步修订正文、结案问题转入已关闭清单、追加版本记录并重跑校验 |
| 导出 `.docx` 时传 `--no-render` 或本机缺渲染工具 | 无 Chrome/Edge 或无 `mmdc` | 降级为占位卡片 | `.docx` 正常产出，返回码为 0，报告中列明每处降级项 |
| 运行 `export-docx.mjs --check` 发现错误 | 存在占位符、失效章节引用或缺失本地图片 | 返回退出码 1 并逐行报错 | 阻止带错文档流出，提示具体行号与修复动作 |
| 需求产物直接交给 AI Agent 全自动开发 | 下游接 `dw-workflow` 编码 | 不使用 `dw-prd-human`，路由回 `dw-prd` | 保持两个 skill 职责清晰不撞车 |

---

## 1. 范围

- **本仓库做什么**：
  1. 在 `dw-system/skills/dw-prd-human/` 下新建完整技能目录，包含入口 `SKILL.md`、4 份按需加载分册（`references/`）、人读版 PRD 源稿模板（`assets/templates/human-prd.md`），以及零第三方 npm 依赖的 Markdown 校验与 `.docx` 导出工具（`scripts/export-docx.mjs` 与其内部模块 `scripts/lib/`）。
  2. 实现 `export-docx.mjs`：支持 Markdown 结构解析与机检（`--check`）、自动探测本机 Chromium 系浏览器对 `preview.mjs` 原型或独立 HTML 原型按屏与状态干净截屏、自动探测本机 `mmdc` 渲染 Mermaid 流程图、纯 Node.js ESM 生成标准 OOXML `.docx` 文档（完整标题层级、规范多级编号、带表头重复与边框的表格、代码块、引用块、居中图片与多列对比图网格、页眉页脚页码），以及无外部工具时的优雅降级。
  3. 同步接线既有技能与文档：在 `dw-workflow/SKILL.md` 的〈归属表〉与〈到哪一步用哪个 skill〉中登记 `dw-prd-human`；在 `dw-prd/SKILL.md` 的 description 中补充与 `dw-prd-human` 的排除分流说明；更新 `test/cards-mandatory.test.mjs` 的 skill 清单；新增覆盖新技能契约、结构校验、纯 Node `.docx` 打包与解析、降级路径及真实浏览器截屏回归的测试集；同步更新 `AGENTS.md`、`README.md`、`README_zh.md`、`INSTALL.md`、`INSTALL_zh.md`、`docs/REQUIREMENTS.md`、`docs/index.md`、`engineering-context/` 卡片与登记表、`CHANGELOG.md`。
- **不做什么**：
  1. **不改写 `dw-prd` 现有的原型容器与 `preview.mjs` 契约**：原型构建、批注、局域网共享与 `check` 仍完全由 `dw-prd` 权威持有，`dw-prd-human` 只复用与调用，不在 `dw-prd-human` 里另造第二套原型工具。
  2. **不引入任何第三方 npm 运行时依赖**：`export-docx.mjs` 及其全部子模块只使用 Node.js ≥20 内置模块（`node:fs`、`node:path`、`node:zlib`、`node:child_process`、`node:url`、`node:os`、`node:crypto`），不新增 `package.json` 依赖项。
  3. **不把 `dw-prd` 的核心纪律抄写到 `dw-prd-human`**：提问三纪律、盘问模式、现状取证顺序、目标用户卡与原型批注框架一律通过跨 skill 指针引用 `dw-prd`，遵守「一个事实只有一个家」总纲。
  4. **不做飞书在线文档直传或外部 SaaS 集成**：只产出本地 Markdown 源稿与标准 `.docx` 文件（以及可选保留的 PNG 配图目录），用户可直接发给同事或导入飞书文档。
  5. **不强制要求人读版 PRD 写入 `dw-doc-governance` 的 YAML frontmatter 与 `docs/spec/` 固定路径**：默认无 YAML frontmatter，允许按团队习惯命名与落盘（如 `<项目>-需求-<功能>-V1.0.md` 与同名 `.docx`）。
- **依赖的上游 / 被依赖的下游**：
  - 上游能力（本仓内部）：
    - `dw-prd` 的提问、取证、目标用户与 UI 原型纪律（`dw-system/skills/dw-prd/SKILL.md:1-44`、`dw-system/skills/dw-prd/scripts/preview.mjs` [cite: capability-registry.md#原型产出与改稿工具 @2026-12-09]）。
    - `install.mjs` 自动发现机制（`install.mjs#discoverSkills` [cite: cards/dw-system/安装主干.md#目标零改动保证 @2026-12-22]）：只要目录位于 `dw-system/skills/<name>/` 且包含 `SKILL.md`，安装器在项目级与全局安装时均自动复制，无需改安装器代码。
  - 可选运行期外部工具（仅用于导出增强，缺失自动降级）：本机 Chromium 系浏览器（Chrome / Chromium / Microsoft Edge，可经 `--chrome` 或 `CHROME_BIN` 指定）、本机 Mermaid CLI（`mmdc`，可经 `--mmdc` 或 `MMDC_BIN` 指定）。
- **既有系统清单**（穷举不判断）：

| 既有模块 / 机制 | 从哪知道它的（cite 或 `文件:行`） | 本次可能怎么碰到 | 卡片补了吗 |
|---|---|---|---|
| `install.mjs` skill 自动发现与复制 | `cards/dw-system/安装主干.md#目标零改动保证 @2026-12-22`、`install.mjs#copySkills` | 新增 `dw-system/skills/dw-prd-human/` 后自动纳入项目级与全局分发；开发完需在 worktree 临时目录跑 `--source-dir=.` 实装验证 | 已有卡片 |
| `dw-workflow/SKILL.md` 归属表与路由 | `dw-system/skills/dw-workflow/SKILL.md:20-38`、`70-86` | 必须在〈归属表〉和〈到哪一步用哪个 skill〉点名 `dw-prd-human` | 已有卡片（本次刷新 `cards/dw-system/skill文档.md`） |
| `dw-prd/SKILL.md` 入口与 description | `dw-system/skills/dw-prd/SKILL.md:1-15` | 补充与 `dw-prd-human` 的触发排除子句；`dw-prd-human` 跨 skill 指针引用 `dw-prd` 各分册 | 已有卡片 |
| `dw-prd` 原型容器与 `preview.mjs` | `cards/dw-system/原型工具.md#权威实现与对外接口 @2026-12-17` | `dw-prd-human` 复用 `preview.mjs` 建原型；`export-docx.mjs` 读取其生成的 HTML（按 `.device-wrap` / `.device-name` / `.status` / `window.setScreenState` 定位截屏） | 已有卡片 |
| `test/cards-mandatory.test.mjs` | `test/cards-mandatory.test.mjs:98-145` | `SKILLS` 常量枚举所有 skill 名称并核对 `dw-workflow` 点名与 `references/` 双向一致，本次需加入 `dw-prd-human` | 已有卡片 |
| `test/cross-reference.test.mjs` | `cards/dw-system/skill文档.md#交叉引用有效性闸 @2026-12-20`、`test/cross-reference.test.mjs:416-441` | 核对全仓 `` `x.md` §y `` 与 `<skills 根>/…` 指针有效，且跨 skill 引用同行必须点名属主 skill | 已有卡片 |
| `test/single-home.test.mjs` | `cards/dw-system/skill文档.md#规范句单一归属闸 @2026-12-20` | 核对含 MUST / SHOULD 的规范句不在多个 skill 文件逐字重复 | 已有卡片 |
| `test/counter-word.test.mjs` | `cards/dw-system/skill文档.md#计数词机器闸 @2026-12-20` | 核对 `dw-prd-human` 的文档与脚本中不出现被禁计数词 | 已有卡片 |
| `test/doc-budgets.test.mjs` | `cards/dw-system/skill文档.md#规范文本体积上限 @2026-12-20`、`test/doc-budgets.json:10-20` | 核对 `dw-prd-human/SKILL.md` ≤ 12,000 字节、每份 `references/*.md` ≤ 24,000 字节、`AGENTS.md`（扣块）≤ 12,000 字节 | 已有卡片 |
| `test/prototype-overlay-pin.test.mjs` | `test/prototype-overlay-pin.test.mjs:61-99` | 提供已验证的跨平台 Chromium 探测逻辑（macOS / Windows / Linux），`export-docx.mjs` 采用同类探测策略 | 已有卡片 |
| 仓库根说明与需求真相源 | `AGENTS.md:13-16`、`README.md:99-115`、`README_zh.md:9-115`、`INSTALL.md:21`、`INSTALL_zh.md:21`、`docs/REQUIREMENTS.md:5-56`、`docs/index.md:8` | 交付物清单由“八个 skill”更新为“九个 skill”，并补充 `dw-prd-human` 与 `export-docx.mjs` 说明 | 本次新补 `engineering-context/cards/dw-system/人读PRD导出.md` 并更新 `capability-registry.md` 与 `cards/dw-system.md` |

### 1.1 功能需求

| 编号 | 需求 |
|---|---|
| FR-001 | 新增 `dw-system/skills/dw-prd-human/SKILL.md` 入口文件，符合 `skill-principle` frontmatter 与触发质量要求，清楚界定面向人类阅读与研发评审的定位、与 `dw-prd` / `dw-workflow` 的非目标边界、事实归属表、三种入口模式路由、各分册读取条件与核心纪律。 |
| FR-002 | 新增完整的人读版 PRD 源稿模板 `dw-system/skills/dw-prd-human/assets/templates/human-prd.md`，结构包含：文档标题与元信息、第 1 章概述（背景与目标、纳入与不纳入范围、功能清单与文档结构总表、术语表）、第 2 章通用规则（全局业务流程图与原型指引、功能入口与权限、整体布局框架、状态与导航规则、公共业务口径）、第 3~N 章按功能拆分的统一五段式（功能说明、交互说明含配图指令与表列定义、操作规则、业务规则含算例、异常情况三列表）、关键验收场景总表、待确认问题与已关闭问题清单、后续版本储备、版本记录。 |
| FR-003 | 新增人读版 PRD 生成流程分册 `dw-system/skills/dw-prd-human/references/00-人读PRD生成流程.md`，支持三种入口模式（从零澄清成稿、从已有 `dw-prd` 稿或原型转写、评审会后迭代升版），以跨 skill 指针复用 `dw-prd` 的批量提问、现状取证、目标用户与 `preview.mjs` 原型机制，定义脱离 `dw-doc-governance` AI 元数据的默认无 frontmatter 落盘命名与过稿、复核、导出全流程，并配至少 2 个端到端流程案例。 |
| FR-004 | 新增人读版写作与排版纪律分册 `dw-system/skills/dw-prd-human/references/写作与排版纪律.md`，规定自然中文规范词（不强求 RFC 2119）、复杂规则必配具体数字算例、提示语与日志必给精确文案模板、允许适度桥接现有系统菜单与表列位置而不代写程序架构、配图指令语法（`proto`、`proto-grid`、Mermaid 与本地图片）、协作留痕写作规范与章节表号编号一致性要求。 |
| FR-005 | 新增人读版复核与质量清单分册 `dw-system/skills/dw-prd-human/references/人读PRD复核与质量清单.md`，定义成稿前自检清单与面向人读口径的双轴复核门（自洽轴重点核查前后规则矛盾、章节与表号引用错位、原型与正文不一致、算例边界缺失、多版本残留冲突；冲突轴对照既有卡片与源码，在无代码仓库或快速初稿场景下允许显式跳过冲突轴并留痕），附完整子代理 prompt 模板。 |
| FR-006 | 新增导出与配图工具指南 `dw-system/skills/dw-prd-human/references/导出与配图工具.md`，文档化 `export-docx.mjs` 的命令行参数、可选浏览器与 Mermaid 渲染器的跨平台探测与失败驱动安装说明、以及常见失败场景的「症状 → 原因 → 解法」排错表（配图指令语法唯一归属 `references/写作与排版纪律.md`）。 |
| FR-007 | 实现零第三方 npm 依赖的 Markdown 结构解析与机检模块（`scripts/lib/markdown.mjs` 与 `export-docx.mjs --check`），支持解析标题、段落、行内格式（加粗、斜体、行内代码、删除线、高亮、超链接）、多级有序与无序列表、GFM 表格、引用块、代码块、Mermaid 代码块、本地图片及 `proto` / `proto-grid` 指令；机检覆盖占位符残留、章节编号引用有效性、表号引用有效性、未闭合代码围栏、标题层级断层、本地图片存在性及传入 `--prototype` 时原型屏名存在性。 |
| FR-008 | 实现零第三方 npm 依赖的标准 OOXML `.docx` 生成模块（`scripts/lib/docx.mjs`），产出可被 Microsoft Word、WPS、LibreOffice 等正常打开的 `.docx` 压缩包，具备统一中文字体与蓝黑分级标题、规范且每组自动重排的多级编号（杜绝全为 `1. 1. 1.` 错乱）、全宽带底纹且跨页重复表头的表格、表格与图片标题防跨页分离（`keepNext`）、引用与代码样式、等比缩放单图与多列对比图网格、页眉与页码页脚，以及清晰的降级占位卡片。 |
| FR-009 | 实现跨平台无头渲染与降级模块（`scripts/lib/render.mjs`）：当本机存在 Chromium 系浏览器且未禁用渲染时，能够无损读取 `preview.mjs` 原型或独立单文件 HTML，在临时渲染页中隐藏批注工具栏与图钉、隔离目标屏并切换到指定状态（及执行可选点击序列）、自动测量尺寸并截取高分辨率 PNG；当本机存在 `mmdc` 时将 Mermaid 渲染为高分辨率 PNG；任一外部工具缺失、不可执行或渲染超时时，均不中断导出，而是降级为图文占位卡片并在摘要中记录降级原因与建议。 |
| FR-010 | 实现命令行入口 `dw-system/skills/dw-prd-human/scripts/export-docx.mjs`，支持导出 `.docx`、仅机检（`--check`）、自定义输出路径（`-o/--output`）、指定原型（`--prototype`）、保留配图文件（`--assets-dir`）、纯离线禁用渲染（`--no-render`）、指定外部工具路径（`--chrome` / `--mmdc`）、结构化输出（`--json`）与帮助（`-h/--help`），并在全部退出路径（成功、校验失败、异常）清理自建临时目录且原子写入输出文件。 |
| FR-011 | 完成与现有 `dw-system` 体系的接线与文档同步：更新 `dw-workflow/SKILL.md`（归属表与技能加载表）、`dw-prd/SKILL.md`（description 排除子句）、`AGENTS.md`、`README.md`、`README_zh.md`、`INSTALL.md`、`INSTALL_zh.md`、`docs/REQUIREMENTS.md`、`docs/index.md`、`engineering-context/`（登记表、地图卡、域卡）与 `CHANGELOG.md`。 |
| FR-012 | 新增完整测试集与机器闸更新：将 `dw-prd-human` 纳入 `test/cards-mandatory.test.mjs` 的 skill 清单；新增 `test/prd-human-skill.test.mjs`（校验 `dw-prd-human` 技能契约、模板必备章与五段式、与 `dw-prd` 的指针归属、跨 skill 排除分流）与 `test/prd-human-export.test.mjs`（覆盖 Markdown 解析、机检正反例、`docx` ZIP/XML 结构与多级列表编号验证、无外部工具降级、真实浏览器截屏与 `mmdc` 端到端链路、错误路径与安装器打包实测）。 |

---

## 2. 数据模型 / 数据结构

### 2.1 Markdown 中间表示（Block AST）

`lib/markdown.mjs` 将输入的 Markdown 文本解析为有序块节点数组 `blocks`，每个节点带源码起始行号 `line`（1-based，供 `--check` 精确定位错误）：

| 节点 `type` | 关键字段 | 说明 |
|---|---|---|
| `heading` | `level` (1–6), `text`, `runs`, `serial` (`"1"`, `"3.2"` 或 `null`), `line` | 标题节点；`serial` 供章节引用校验 |
| `paragraph` | `text`, `runs`, `isCaption` (`boolean`), `captionKind` (`"table"\|"figure"\|null`), `line` | 普通段落；形如 `表 1-1 …` 或 `图 3-1 …` 自动标记居中标题与 `keepNext` |
| `list` | `ordered` (`boolean`), `items` (`Array<{ depth, text, runs, line }>`), `line` | 连续列表块，按缩进解析嵌套层级（0–2 级）；每个顶层列表分配独立 `numId` |
| `table` | `headers` (`Array<InlineRun[]>`), `alignments` (`Array<"left"\|"center"\|"right">`), `rows` (`Array<Array<InlineRun[]>>`), `line` | 标准 GFM 表格 |
| `blockquote` | `lines` (`Array<InlineRun[]>`), `kind` (`"info"\|"warn"`), `line` | 引用/提示块；首行以 `注意` / `⚠` / `提示` 开头时可用醒目边色 |
| `code` | `lang`, `code`, `line` | 除 `mermaid` 外的普通代码块 |
| `mermaid` | `code`, `caption` (`string`), `line` | ` ```mermaid ` 围栏块 |
| `image` | `alt`, `src`, `line` | 独立行 Markdown 图片 `![alt](src)` |
| `proto` | `screen`, `state`, `caption`, `file`, `width`, `height`, `click`, `line` | 单张原型截图指令 `<!-- proto: ... -->` |
| `proto_grid` | `cols` (2–3), `caption`, `items` (`Array<{ screen, state, label, file, width, height, click }>`), `line` | 多状态对比图网格指令 `<!-- proto-grid: ... -->` |
| `hr` | `line` | 分隔线 |

行内节点 `InlineRun` 为闭集类型：`{ text, bold?, italic?, code?, strike?, highlight?, href? }`。输入文本归一化：统一将 `\r\n` / `\r` 转为 `\n`，去除文件头 UTF-8 BOM（`\uFEFF`）。

### 2.2 原型配图指令格式

- 单图指令（单行 HTML 注释）：
  `<!-- proto: screen="前置检查" state="default" caption="图 3-1 前置检查界面" -->`
  可选属性：`file`（相对 Markdown 源稿路径覆盖 `--prototype`）、`state`（缺省 `"default"`，支持 `default` / `is-default` / `empty` / `state-empty` 等，渲染时自动匹配容器的 `.status.<state>` 或 `.status.state-<state>`）、`width`、`height`、`click`（用 `|` 分隔的 CSS 选择器序列）。
- 多图对比网格指令（多行 HTML 注释）：
  ```markdown
  <!-- proto-grid: cols=2 caption="图 4-1 批量抽样多状态对比"
    screen="批量抽样" state="empty" label="未试算空态"
    screen="批量抽样" state="default" label="试算结果态"
  -->
  ```
  `cols` 允许值 `2` 或 `3`（默认 `2`）；每行子项支持 `screen`、`state`、`label`、`file`、`width`、`height`、`click`。

### 2.3 CLI `--json` 输出结构

- `--check --json`：
  ```json
  {
    "mode": "check",
    "input": "/abs/path/to/prd.md",
    "ok": true,
    "errors": [
      { "code": "placeholder_left", "line": 42, "message": "...", "hint": "..." }
    ],
    "warnings": [
      { "code": "heading_level_jump", "line": 18, "message": "...", "hint": "..." }
    ],
    "stats": { "headings": 28, "tables": 14, "images": 2, "protoShots": 6, "mermaidBlocks": 1 }
  }
  ```
- 导出模式 `--json`：
  ```json
  {
    "mode": "export",
    "input": "/abs/path/to/prd.md",
    "output": "/abs/path/to/prd.docx",
    "ok": true,
    "bytes": 184320,
    "embeddedImages": 7,
    "fallbacks": [
      { "kind": "mermaid", "line": 35, "label": "全局业务流程图", "reason": "mmdc_unavailable", "hint": "..." }
    ],
    "checkErrors": [],
    "checkWarnings": []
  }
  ```

---

## 3. 接口契约

### 3.1 CLI 接口（`dw-system/skills/dw-prd-human/scripts/export-docx.mjs`）

| 参数 / 选项 | 类型与默认值 | 契约说明 |
|---|---|---|
| `<input.md>` | 必需位置参数 | Markdown 源稿路径；缺失或文件不存在时退出码 `2` |
| `-o, --output <path>` | 可选；默认 `<input 同目录同名>.docx` | 导出目标 `.docx` 路径；父目录不存在时自动递归创建 |
| `--prototype <path>` | 可选 | 关联 HTML 原型路径，供未写 `file=` 的 `proto` / `proto-grid` 指令使用 |
| `--assets-dir <dir>` | 可选；默认使用任务内临时目录并在结束时清理 | 显式传入时将渲染生成的 PNG 持久化保存到该目录 |
| `--no-render` | 布尔开关；默认 `false` | 跳过所有外部渲染（不启动浏览器、不调用 `mmdc`），配图指令与 Mermaid 全部降级为占位卡片 |
| `--chrome <path>` | 可选 | 显式指定 Chromium 系浏览器路径（优先级：`--chrome` > `process.env.CHROME_BIN` > 平台候选路径探测） |
| `--mmdc <path>` | 可选 | 显式指定 `mmdc` 路径（优先级：`--mmdc` > `process.env.MMDC_BIN` > PATH 中的 `mmdc` > `~/.local/tools/mermaid-cli/node_modules/.bin/mmdc`） |
| `--check` | 布尔开关；默认 `false` | 仅校验源稿不写 `.docx`；有 error 退出码 `1`，否则退出码 `0` |
| `--json` | 布尔开关；默认 `false` | 标准输出打印单段合法 JSON 摘要，便于脚本与测试消费 |
| `-h, --help` | 布尔开关 | 打印帮助信息并退出码 `0` |

退出码约定：`0` 成功；`1` 校验存在错误或导出执行失败；`2` 参数非法或输入文件不存在。

### 3.2 内部模块导出接口（供单元测试直接导入，不引入冗余抽象）

| 模块 | 导出符号 | 入参与出参 |
|---|---|---|
| `scripts/lib/markdown.mjs` | `parseMarkdown(text)` | `(string) -> { title, blocks, headings, tableCaptions, directiveErrors, unclosedFence }` |
| `scripts/lib/markdown.mjs` | `checkMarkdown(parsed, options)` | `(parsed, { inputDir, prototypePath?, prototypeHtml? }) -> { ok, errors, warnings, stats }` |
| `scripts/lib/markdown.mjs` | `extractPrototypeScreens(html)`、`matchScreenState(states, wanted)` | 从容器原型解析屏目录与状态，并匹配状态类名（`lib/render.mjs` 同步再导出 `extractPrototypeScreens`） |
| `scripts/lib/render.mjs` | `findBrowser(explicitPath?)`、`findMmdc(explicitPath?)`、`needsWinShell(bin, platform?)`、`buildWinCmdLine(bin, args)` | 跨平台探测 Chromium 与 `mmdc`（含 `~/.local/tools/mermaid-cli`），及 Windows `.cmd`/`.bat`/裸命令安全引号命令行构造 |
| `scripts/lib/render.mjs` | `readImageSize(buffer)` | `(Buffer) -> { width, height, ext, mime } \| null`（支持 PNG / JPEG / GIF） |
| `scripts/lib/render.mjs` | `captureProtoShot(spec, options)` | `(spec, options) -> { ok: true, file, buffer, width, height, ext } \| { ok: false, reason, hint }`（同步 `spawnSync`） |
| `scripts/lib/render.mjs` | `renderMermaid(code, options)` | `(code, options) -> { ok: true, file, buffer, width, height, ext } \| { ok: false, reason, hint }`（同步 `spawnSync`） |
| `scripts/lib/docx.mjs` | `crc32(buf)`、`createZip(entries)`、`scaleImageEmu(...)` | CRC32、PKZIP 打包与等比图片尺寸换算 |
| `scripts/lib/docx.mjs` | `buildDocx(model)` | `({ title, blocks, resolvedAssets }) -> Buffer`（标准 `.docx` 字节流） |
| `scripts/export-docx.mjs` | `exportDocx(options)`、`runCli(argv)` | 编程调用入口与 CLI 入口，导入模块本身不产生副作用 |

### 3.3 外部工具错误码（稳定 `lowercase_underscore`）

| 错误码 | 触发场景 |
|---|---|
| `browser_unavailable` | 未找到可运行的 Chrome / Chromium / Edge，或显式 `--chrome` 不可执行 |
| `browser_render_failed` | 无头浏览器启动失败、超时或未产出有效 PNG |
| `prototype_missing` | `proto` 指令未指定 `file` 且命令行未传 `--prototype`，或文件不存在/无法读取 |
| `prototype_screen_not_found` | `preview.mjs` 容器原型中找不到指令指定的 `screen` |
| `prototype_state_not_found` | `preview.mjs` 容器原型目标屏中找不到指令指定的 `state` |
| `mmdc_unavailable` | 未找到可运行的 `mmdc` 命令 |
| `mmdc_render_failed` | `mmdc` 返回非零退出码、超时或未产出有效 PNG |
| `image_missing` | Markdown 本地图片文件不存在、无法读取、为外链 URL 或格式不受支持 |
| `render_disabled` | 调用方显式传入 `--no-render` |

---

## 4. 核心逻辑 / 流程

### 4.1 设计原则核对（YAGNI / KISS / DRY / LoD）

- **模块切分理由**：只拆 3 个职责单一的内部文件（`markdown.mjs` 负责解析与机检、`render.mjs` 负责外部渲染与图片尺寸读取、`docx.mjs` 负责纯内存 OOXML/ZIP 组装），由 `export-docx.mjs` 编排；不建插件注册表、不建虚拟渲染引擎抽象、不引入外部包管理器。
- **单向依赖**：`export-docx.mjs` → `markdown.mjs` / `render.mjs` / `docx.mjs`，三个子模块彼此零循环依赖。
- **跨 skill DRY**：`dw-prd-human` 不复制 `dw-prd` 的提问三纪律、取证顺序、原型容器说明或 `preview.mjs` 命令表，全部以 `dw-prd` 属主指针指向权威节。

### 4.2 原型无损截屏机制（`lib/render.mjs`）

为了同时兼容 `dw-prd` 的 `preview.mjs` 多屏容器原型和类似 `一键生成底稿-原型V7.9.html` 的独立单文件 HTML 原型，截屏按以下确定性流程执行，**绝不修改原始原型文件**：

1. 在本次导出的临时目录中读取原原型 HTML 文本，基于 HTML 内容判定形态：
   - **容器形态**（包含 `.device-wrap` 屏结构）：按 `screen`（精确匹配 `.device-name` 文本，或匹配 1-based 数字序号）定位目标 `.device-wrap`，并核验指定的 `state` 是否存在于该屏的 `.status` 层（找不到时返回 `prototype_state_not_found` 降级而非静默截默认态）。
   - **独立形态**（无 `.device-wrap`）：整页作为渲染目标。
2. 生成临时渲染 HTML（写入临时目录，若原始 HTML 含相对资源则在 `<head>` 顶部写入转义后的 `<base href="file:///原型所在目录/">`）：
   - 在 `</head>` 前注入 `<style id="dw-export-clean">`（在层叠顺序上压过 `anno.css` 与原型自定义样式）：隐藏批注框架与外围导航元素（`header.prototype-meta, .anno-notes-panel, .screen-notes, .device-name, [class^="anno-"], [class*=" anno-"], [data-anno-rt]`），取消画布背景与外边距；容器形态下仅显示目标 `.device-wrap`。
   - 注入 `<script id="dw-export-prep">`（配置 JSON 经 `\u003c` 转义，在 `DOMContentLoaded` 后执行）：
     - 若为容器形态：标记目标 `.device-wrap` 为 `data-export-target="1"`；若指定了非默认 `state`，将命中类名规范化为带 `state-` 前缀形式后调用 `window.setScreenState(screenEl, stateClass)`，随后经 `getComputedStyle` 校验目标 `.status` 层是否实际可见（兼容非内置自定义状态或无 `setScreenState` 场景），若仍隐藏再强制将其余 `.status` 置 `none`、目标层置 `flex`。
     - 若指定了 `click` 序列（如 `#btnEntry|.navitem[data-p='p1']`）：按顺序查找选择器并触发 `.click()`，步间留短延迟（100ms，末步 150ms）以兼容简单 UI 切换。
     - 完成后测量目标容器（容器形态取 `.device`，独立形态取指定宽高或默认 `1440×900`）的渲染矩形，将尺寸写进 `document.title = 'DW_EXPORT_SIZE:' + w + 'x' + h`（宽限 `360–1920`，高限 `240–2400` 防异常撑爆）。
3. 第一步探测实际内容高度（仅容器形态且未显式给 `width`/`height` 时执行 `--dump-dom`，超时 25s），读出 `DW_EXPORT_SIZE:WxH`；第二步执行无头截图：
   `chrome --headless=new --disable-gpu --no-sandbox --hide-scrollbars --force-device-scale-factor=2 --window-size=W,H --virtual-time-budget=2500 --screenshot=<out.png> <fileURL>`（超时 35s）。
4. 读取生成的 PNG 并经 `readImageSize` 核实为合法 PNG 文件头且宽高 > 0；任一步失败返回 `{ ok: false, reason, hint }`，由编排层降级为占位卡片。

### 4.3 纯 Node.js OOXML `.docx` 生成机制（`lib/docx.mjs`）

1. **包文件集**：
   - `[Content_Types].xml`
   - `_rels/.rels`
   - `word/_rels/document.xml.rels`
   - `word/styles.xml`（定义 `Normal`、`DocTitle`、`Heading1`、`Heading2`、`Heading3`、`TableCaption`、`FigureCaption`；引用块与代码块以单格表格加底纹与左边框内联渲染）
   - `word/numbering.xml`（定义无序列表 `abstractNumId=1` 与有序列表 `abstractNumId=2`，为文档中每个顶层有序列表及无序父项下各组嵌套有序子列表分配独立 `<w:num>` 并带 `<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>`，确保多级编号按 `1.` → `(1)` → `a)` 独立递增，松散列表与 2–4 空格缩进均不断裂连号）
   - `word/header1.xml`（右对齐浅灰文档标题）与 `word/footer1.xml`（居中页码 `第 <PAGE> 页 / 共 <NUMPAGES> 页`）
   - `word/document.xml`（正文全部段落、表格、图片、网格、占位卡片与 A4 页面节属性；严格遵守 ECMA-376 `<w:pPr>`、`<w:rPr>` 与 `<w:tblPr>` 子元素顺序且单个 `<w:rPr>` 内至多输出一个 `<w:color>`）
   - `word/media/image1.png ...`（全部嵌入图片二进制）
2. **标题层级映射**：
   - 第一个 `# ` 映射为 `DocTitle` 样式（20pt 粗体，深蓝 `#1D4ED8` 底边分割线）；后续 `# ` 或 `## ` 映射为 `Heading1`（15pt 粗体 `#1D4ED8`，`outlineLvl=0`，`keepNext`）；`### ` 映射为 `Heading2`（12.5pt 粗体 `#2B579A`，`outlineLvl=1`，`keepNext`）；`#### ` 及以下映射为 `Heading3`（11pt 粗体 `#1F2329`，`outlineLvl=2`，`keepNext`）。
3. **表格与图片排版**：
   - 数据表格总宽固定为 A4 可用宽度 `9026 dxa`（1 英寸左右边距），按列内容权重自动分配合理列宽（首列序号列或短标签列不平均撑大，避免中文单字竖排断行）；表头行设置 `<w:tblHeader/>` 与 `#EDF2F7` 底纹；每行设置 `<w:cantSplit/>`；表前 `表 X-Y …` 标题设居中加粗与 `keepNext`。
   - 单张图片按原始宽高比等比缩放，最大宽度 `5303520 EMU`（约 14.7 cm），最大高度 `6600000 EMU`（约 18.3 cm，避免单张超高图溢出一整页），居中排布且不独立钳制单边下限以防宽扁或细长图变形；若带 `caption`，图片段落加 `keepNext`，下方紧跟浅灰小字居中图注。
   - `proto-grid` 按 `cols`（2 或 3）构建无边框等宽网格表格（总宽精确等于 `9026 dxa`），每个单元格内放等比缩放后的子图 + 居中子标签，末行带 `keepNext` 紧连下方总图注。
   - 降级占位卡片渲染为单格带浅黄底纹 `#FFFBEB` 与琥珀左边框 `#D97706` 的提示框，内含醒目标题、目标屏名/状态或 Mermaid 源码摘要以及补齐渲染的提示文案。
4. **PKZIP 归档**：
   - 使用标准 CRC32 + `zlib.deflateRawSync` 写入每个文件（图片已压缩采用 STORE 方法 `0` 避免二次压缩膨胀与提速，XML 采用 DEFLATE 方法 `8`），文件名标记 UTF-8 位（`0x0800`）。

### 4.4 Markdown 机检规则（`lib/markdown.mjs`）

| 规则码 | 级别 | 判据 |
|---|---|---|
| `unclosed_fence` | error | 存在未闭合的代码围栏（` ``` `） |
| `placeholder_left` | error | 非代码块正文中存在未替换的 `{{...}}`、独立词 `TBD` / `TODO` / `FIXME` 或显式空/待填类括号（如 `【】`、`【待补充…】`、`【填写：…】`）；常规中文按钮写法（如 `【保存】`、`【填写原因】`）不误报 |
| `broken_section_ref` | error | 正文出现 `见 X 章`、`见第 X 章`、`见 X.Y`、`见第 X.Y 节`（非代码块内），但文档所有标题中找不到序号为 `X` 或 `X.Y` 的章节 |
| `broken_table_ref` | error | 正文出现 `见表 X-Y`，但文档中找不到对应 `表 X-Y` 标题 |
| `invalid_proto_directive` | error | `proto` 或 `proto-grid` 指令语法损坏、缺少必需定位属性或 `cols` 不在 2–3 范围 |
| `missing_local_image` | error | Markdown 本地图片路径指向的文件不存在 |
| `missing_proto_file` | error | 指令显式写了 `file=` 但对应文件不存在，或命令行传了 `--prototype` 但该文件不存在 |
| `missing_proto_screen` | error | 传入了有效的 `preview.mjs` 容器原型，但指令指定的 `screen` 在原型屏列表中不存在 |
| `missing_proto_state` | error | 传入了有效的 `preview.mjs` 容器原型且屏存在，但指令指定的 `state` 在该屏 `.status` 层中不存在 |
| `prototype_not_specified` | warning | 正文含未写 `file=` 的 `proto` 指令，但调用方未传 `--prototype`（跳过屏名与状态校验） |
| `external_image_url` | warning | Markdown 图片为外链 `http(s)://` URL（导出时不联网下载，将降级为占位卡片） |
| `heading_level_jump` | warning | 标题层级向下跳跃超过 1 级（例如 H2 直接跳到 H4） |

---

## 5. 错误处理 / 降级 / 失败模型

- **外部渲染 tool-optional 降级**：浏览器或 `mmdc` 不可用、渲染超时或单张截图失败时，仅该张配图降级为占位卡片，其余已成功的截图与整份 `.docx` 正常写出（退出码仍为 `0`），同时在 stderr/stdout 摘要与 `--json` 的 `fallbacks[]` 中明确逐条列出。
- **原子写盘**：`.docx` 先写入同目录临时文件 `<output>.tmp-<pid>-<rand>`，写完后再 `rename` 到目标 `<output>`；写盘失败时删除临时文件，目标文件若原本存在则不被写坏。
- **临时目录清理**：未传 `--assets-dir` 时，所有渲染中间 HTML 与 PNG 均写在基于 `mkdtemp` 创建的本次运行临时目录，在 `try ... finally` 中无条件清理。
- **输入错误快速失败**：缺少位置参数、未知选项、输入 Markdown 文件不存在、读文件失败时，不创建任何输出文件，直接打印中文错误与修复提示并按退出码 `2` 或 `1` 退出。

---

## 6. 安全 / 鉴权 / 配置 / 不变量

- **信任边界**：输入 Markdown 与 HTML 原型均视为本地工作区文件。XML 文本写入 `word/document.xml` 等所有 XML 文件前 MUST 统一经过 XML 实体转义（`&`, `<`, `>`, `"`, `'`）并剥离 XML 1.0 非法控制字符（`[\x00-\x08\x0B\x0C\x0E-\x1F]`），防止损坏 `.docx` 或 XML 注入。
- **无凭证与无联网**：`export-docx.mjs` 不读不存任何密钥，不主动发起任何网络请求；无头浏览器启动参数不加载远端资源（原型本身遵循零外链纪律）。
- **安全不变量**：
  - **Invariant 1**：`export-docx.mjs` MUST NOT 修改输入的 Markdown 文件或 HTML 原型文件。
    - 强制机制：只以只读方式读取输入与原型；临时渲染页一律写入临时目录。
    - 违反时：测试通过比对执行前后字节内容与 mtime 判红。
  - **Invariant 2**：`dw-system/skills/dw-prd-human/` 下不得包含任何第三方 npm 依赖声明或测试夹具文件。
    - 强制机制：零 `node_modules` 与无第三方 `import`，测试文件全部放入仓库根 `test/`。
    - 违反时：`test/packaging.test.mjs` 与新建测试判红。
  - **Invariant 3**：`dw-prd-human` 的全部 Markdown 文档必须满足本仓库全部机器闸（`cross-reference`、`single-home`、`counter-word`、`doc-budgets`、`cards-mandatory`）。
    - 强制机制：运行 `node --test test/*.test.mjs` 全绿。
    - 违反时：门禁阻断合并。

---

## 7. 可观测性

- 人类可读输出（默认）：
  - `--check`：逐条打印 `[ERROR]` / `[WARN]` 含行号、规则码、问题描述与修改建议，末尾打印统计汇总行。
  - 导出模式：打印输出路径、文件大小、嵌入图片数量；若存在降级占位，逐条打印行号、配图名、降级原因与修复命令提示。
- 机器可读输出（`--json`）：完整输出 §2.3 定义的 JSON 对象，日志信息不混入 stdout，确保上游脚本可直接 `JSON.parse(stdout)`。

---

## 8. 兼容性 / 迁移

### 8.1 兼容取舍决策（用户拍板，MUST）

本次新增独立 skill `dw-prd-human` 与其自带的 `export-docx.mjs` 工具，并在 `dw-workflow` 路由表与 `dw-prd` description 中补充指向与排除说明，**不改变任何既有可观察行为，无兼容取舍**。

- 2026-12-24｜兼容取舍确认门｜已确认无兼容取舍｜拍板人 `weidwonder`｜纯新增技能与导出工具，无既有可观察行为改变。

### 8.2 替换清单（Replacement Ledger，MUST）

| 被取代物 | 类型 | 取代者 | 处置 | 保留理由 + 到期日 |
|---|---|---|---|---|
| 无（纯新增能力，无被取代的旧逻辑） | — | — | — | — |

### 8.3 数据迁移 / 灰度

- `install.mjs` 自动扫描 `dw-system/skills/*/SKILL.md`，本次升级无需用户手动迁移步骤，因此按 `AGENTS.md` §版本与发布 不新建 `dw-system/migrations/` 迁移指南。
- 合并方式为 `direct`，本次开发不自行修改 `dw-system/VERSION` 或打 tag，仅在 `CHANGELOG.md` 的 `## 未发布` 下追加条目。

---

## 9. AI 契约补充

不适用：本次交付的 `export-docx.mjs` 为纯确定性命令行工具，不包含模型自主调用或运行期 LLM 契约。

---

## 10. 状态机

不适用：`export-docx.mjs` 为无状态单次批处理命令行工具，无跨进程持久状态流转。

---

## 11. 完成定义（Definition of Done）

| 编号 | 验收项 | 满足 |
|---|---|---|
| AC-001 | §0 阅读导引齐全（一句话目的、端到端场景、流程图、决策表） | — |
| AC-002 | `dw-system/skills/dw-prd-human/SKILL.md` 存在，符合 `skill-principle` frontmatter 与触发质量规则，字节数 ≤ 12,000，入口一层直达全部 `references/`、`assets/` 与 `scripts/export-docx.mjs` | FR-001 |
| AC-003 | `dw-system/skills/dw-prd-human/assets/templates/human-prd.md` 包含完整的概述、通用规则、功能五段式、关键验收场景、待确认与已关闭问题、后续版本储备与版本记录骨架，无 YAML frontmatter | FR-002 |
| AC-004 | `references/00-人读PRD生成流程.md`、`references/写作与排版纪律.md`、`references/人读PRD复核与质量清单.md`、`references/导出与配图工具.md` 四份分册齐备，每份 ≤ 24,000 字节，含三种入口模式、算例与文案规范、双轴复核与跳冲突轴规则、案例与异常排错表，且复用 `dw-prd` 处均写成带属主 skill 名的指针 | FR-003, FR-004, FR-005, FR-006 |
| AC-005 | `export-docx.mjs --check` 对合法文档返回退出码 0；对含未闭合围栏、占位符残留、失效章节引用（如 `见 13 章`）、失效表号引用、非法 `proto` 指令、缺失本地图片、不存在原型屏名的样本均返回退出码 1 并精准报出行号与规则码 | FR-007, FR-010 |
| AC-006 | `export-docx.mjs --no-render` 离线导出 `.docx` 返回退出码 0，产出为标准可读 ZIP/OOXML 包（含标题样式、独立重排多级编号、带表头与边框的表格、引用块、代码块、居中图片、网格、页眉页脚与降级占位卡片），XML 特殊字符转义无损坏，且 `python3 -m zipfile -t`（或等效 ZIP 校验）通过 | FR-008, FR-010 |
| AC-007 | 真实端到端渲染链路测试：在本机具备 Chrome/Edge 与 `mmdc` 时，使用 `preview.mjs` 生成真实多屏多状态原型 + 含 `proto`、`proto-grid` 与 Mermaid 流程图的 Markdown 源稿，真实运行 `export-docx.mjs` 导出 `.docx`，验证图片真被截出并嵌入 `word/media/`、原始原型文件字节未变动、自建临时目录已清理；缺少浏览器或 `mmdc` 时用例走降级验证不假红 | FR-008, FR-009, FR-010 |
| AC-008 | 故障与降级路径验证：指定不存在的 `--chrome` / `--mmdc` 路径或不存在的 `screen` 时，导出不崩溃且 `fallbacks[]` 准确记录错误码与修复提示；传入不存在输入文件或非法参数时退出码为 2 且不留残余文件 | FR-009, FR-010 |
| AC-009 | `dw-workflow/SKILL.md`、`dw-prd/SKILL.md`、`AGENTS.md`、`README.md`、`README_zh.md`、`INSTALL.md`、`INSTALL_zh.md`、`docs/REQUIREMENTS.md`、`docs/index.md`、`engineering-context/`（登记表、地图卡、`人读PRD导出.md` 域卡、刷新 `skill文档.md`）与 `CHANGELOG.md`（`## 未发布`）均已同步 | FR-011 |
| AC-010 | `test/cards-mandatory.test.mjs` 已纳入 `dw-prd-human`；新增 `test/prd-human-skill.test.mjs` 与 `test/prd-human-export.test.mjs` 并对每条新闸完成反向自检；全仓 `node --test test/*.test.mjs` 零失败 | FR-012 |
| AC-011 | 在任务 worktree 内执行 `./install.mjs .tmp/dw-prd-human/install-check --source-dir=. --yes --no-companions --no-codegraph --no-ctx-link` 真装一次，验证 `.agents/skills/dw-prd-human/` 完整复制且可脱离仓库直接运行 `export-docx.mjs --help` 与导出 | FR-001, FR-010, FR-011 |
| AC-012 | `ctx lint-cards` 在任务 worktree 内运行通过且零新增违规（`ctx probe` 因本仓 `probe-set.md` 存量模板占位缺口，见 `docs/TODO.md`，预期返回门禁自检通过与 `NO-PROBE`） | FR-011 |
| AC-013 | 本次涉及 P（代码）与 K（skill 文档）对象面，按 `dw-review-gate` 跑完完整评审门（规范轴、忠实轴、残留轴、文档轴、skill 原则轴），P0 与 P1 全部清零，评审报告落盘至 `docs/report/` 并登记进 `docs/index.md` | — |
| AC-014 | §8.1 兼容取舍与 §13 过稿记录均由拍板人 `weidwonder` 确认留痕 | — |

**覆盖自查**：
- FR-001: AC-002, AC-011
- FR-002: AC-003
- FR-003: AC-004
- FR-004: AC-004
- FR-005: AC-004
- FR-006: AC-004
- FR-007: AC-005
- FR-008: AC-006, AC-007
- FR-009: AC-007, AC-008
- FR-010: AC-005, AC-006, AC-007, AC-008, AC-011
- FR-011: AC-009, AC-011, AC-012
- FR-012: AC-010

---

## 12. 待澄清点

无（交付格式、存放位置、去 AI 元数据落盘与复核力度四项业务决策均已由拍板人 `weidwonder` 在 2026-12-24 确认）。

---

## 13. 过稿记录

- 2026-12-24｜spec 过稿门｜已定稿｜拍板人 `weidwonder`｜确认范围、功能需求（FR-001–FR-012）、兼容取舍结论与验收定义（AC-001–AC-014），无修改意见。
