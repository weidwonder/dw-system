---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-26'
authority_refs:
  - '端到端测试用例清单生成规则与双版本模板（dw-prd/references/端到端测试用例清单.md、e2e-test-cases-agent.md、e2e-test-cases-human.md）'
  - 'dw-prd 与 dw-prd-human 收尾询问生成端到端测试用例清单的交互契约及默认推荐与切换规则'
  - 'dw-workflow 消费端到端测试用例清单的契约（机器自动项纳入端到端测试、人工项汇总交付验收）'
  - 'export-docx.mjs 的 --csv 与 --csv-only 参数、UTF-8 BOM CSV 导出（含重复列名保真、公式注入防护、只读路径冲突拦截与双导事务回滚）及表格 <br> → <w:br/> 软换行契约'
---

# dw-system_技术 Spec — PRD 收尾端到端测试用例清单生成与导出

> 本文按 RFC 2119 解释规范词（MUST / MUST NOT / SHOULD / MAY）。
> 适用仓库：`dw-system`；worktree：`/Users/weidwonder/projects/dw-system/.worktrees/e2e-test-cases`（分支 `feat/e2e-test-cases`）。
> 本文是工程技术规范，兼作本次跨技能文档（K 面）与导出脚本代码（P 面）改造的唯一实施契约。

## 0. 阅读导引

- **一句话目的**：让 `dw-prd` 与 `dw-prd-human` 在 PRD 与原型定稿落盘后主动询问用户是否生成纯端到端（不含单元测试）的测试用例清单，按面向对象提供「面向人（纯人类可读，支持导出 Word 与 Excel 可打开的 CSV）」和「面向 Agent 开发（明确区分机器自动测试与人工测试）」两套方案并允许切换，同时让下游 `dw-workflow` 自动消费该清单。

- **端到端场景**：
  1. **面向人 PRD 收尾生成并导出**：用户使用 `dw-prd-human` 完成人读版 PRD、原型与 `.docx` 导出后，技能在收尾汇报末尾询问是否生成端到端测试用例清单，默认推荐「面向人」版并提供切换到「面向 Agent」版的选项；用户确认生成面向人版并选择同时导出 Word 与 Excel 表格后，技能依据已落盘的 PRD 与原型产出纯自然中文的端到端测试用例清单 Markdown（不含任何单元测试），经 `--check` 机检与用户确认落盘后，调用 `export-docx.mjs` 同时生成 `.docx` 与 UTF-8 BOM `.csv` 文件，Excel 打开无乱码且多行操作步骤保留换行。
  2. **面向 Agent PRD 收尾生成并交接下游**：用户使用 `dw-prd` 完成变更 PRD 与原型落盘后，技能在收尾时询问是否生成端到端测试用例清单，默认推荐「面向 Agent」版并提供切换到「面向人」版的选项；用户确认后，技能按明确的人机拆分判据产出将「机器自动端到端测试」与「人工端到端测试」独立分章的清单，经用户确认落盘到 `docs/spec/YYYY-MM-DD-<name>-e2e-test-cases.md` 并同步更新 `docs/index.md`；随后进入 `dw-workflow` 开发与测试阶段时，机器自动项被直接吸收到端到端测试方案与自动化用例中，人工项在交付验收时逐条列给人类核验而不被伪造为假自动化。
  3. **跨类型切换与拒绝生成**：用户在 `dw-prd` 收尾时选择切换生成「面向人」版，技能按面向人版模板与团队命名落盘并支持调用 `export-docx.mjs` 导出 `.docx`/`.csv`；用户在任一技能收尾时回复不需要生成测试用例清单，流程立即正常结束，不额外落盘也不重复追问。
  4. **异常输入与离线边界**：在没有表格的 Markdown 上调用 `export-docx.mjs --csv-only` 时，CLI 返回退出码 1 并打印清晰的中文原因，不写出空 CSV 文件；调用 `--csv-only` 时不依赖 Chrome 或 `mmdc`，在纯离线环境也能稳定产出 CSV。

- **核心流程图**：

```mermaid
flowchart TD
  A["PRD 与原型定稿落盘（人读版含导出 Word）"] --> B{"收尾询问：是否生成端到端测试用例清单？"}
  B -->|不需要| Z["正常结束，不生成新文件"]
  B -->|选面向人版（dw-prd-human 默认推荐）| C["按 e2e-test-cases-human.md 生成纯人读端到端用例草稿"]
  B -->|选面向 Agent 版（dw-prd 默认推荐）| D["按 e2e-test-cases-agent.md 生成人机双分端到端用例草稿"]
  C --> E["自检（无单元测试/无占位符/--check）并交用户确认"]
  D --> F["自检（无单元测试/人机分类合理/无占位符）并交用户确认"]
  E --> G["按团队命名落盘 .md，按需调 export-docx.mjs 导出 .docx / .csv"]
  F --> H["落盘 docs/spec/YYYY-MM-DD-<name>-e2e-test-cases.md 并更新 docs/index.md"]
  H --> I["下游 dw-workflow 读入：机测项进 E2E 用例，人测项进交付人工验收清单"]
```

- **决策表**：

| 当前技能 | 用户回复 | 生成模板与口径 | 默认落盘与导出 | 下游 `dw-workflow` 衔接 |
|---|---|---|---|---|
| `dw-prd` | 默认确认 / 选面向 Agent | `e2e-test-cases-agent.md`（分机器自动与人工两章） | `docs/spec/YYYY-MM-DD-<name>-e2e-test-cases.md` + 同步 `docs/index.md` | Step 1 / Step 8 / Step 10 与 Lean 第 4/9 步自动读取并区分执行 |
| `dw-prd` | 切换选面向人 | `e2e-test-cases-human.md`（纯人类可读） | 同目录或用户指定路径，可选 `export-docx.mjs` 导 `.docx` / `.csv` | 仅人工执行，不强制接入自动化 |
| `dw-prd-human` | 默认确认 / 选面向人 | `e2e-test-cases-human.md`（纯人类可读） | 与人读 PRD 同目录 `<项目>-端到端测试用例-<功能>-V1.0.md` + 可选 `.docx` / `.csv` | 供人类产品/研发/测试评审与执行 |
| `dw-prd-human` | 切换选面向 Agent | `e2e-test-cases-agent.md`（分机器自动与人工两章） | 有 `docs/` 时建议 `docs/spec/YYYY-MM-DD-<name>-e2e-test-cases.md`，否则用户指定目录 | 可直接作为 `dw-workflow` 输入 |
| 任一技能 | 不需要 | 不生成 | 无新文件 | 不适用 |

## 1. 范围

- **本仓库做什么**：
  1. 在 `dw-prd` 中建立端到端测试用例清单的唯一规范分册（`dw-system/skills/dw-prd/references/端到端测试用例清单.md`）以及两份配套模板（面向 Agent 版 `e2e-test-cases-agent.md`、面向人版 `e2e-test-cases-human.md`），遵循「一个事实只有一个家」与渐进披露原则。
  2. 在 `dw-prd` 与 `dw-prd-human` 的入口与流程末尾接入收尾询问（均默认推荐与自身 PRD 匹配的类型，并显式提供切换到另一类型的选项及放弃选项）。
  3. 在 `dw-workflow`（总纲、Step 1、Step 8、Step 10、Lean 路径）接入对端到端测试用例清单的消费规则，并在 `dw-doc-governance` 补齐默认命名约定。
  4. 为 `dw-prd-human/scripts/export-docx.mjs` 新增零第三方依赖的 Excel 兼容 CSV 导出能力（`lib/csv.mjs`、`--csv <path>`、`--csv-only`），支持将测试用例清单表格（含多章节同结构表合并与单元格内换行）导出为带 UTF-8 BOM 的标准 RFC 4180 CSV 文件。
  5. 新增专门的契约测试与 CSV 导出测试（含反向自检），刷新相关卡片、需求真相源、索引与 `CHANGELOG.md`。

- **不做什么**：
  1. 不引入任何第三方 npm 依赖（如 `exceljs`、`xlsx`）；表格导出采用纯 Node.js 生成带 UTF-8 BOM 的 RFC 4180 `.csv`（Windows/macOS Excel、WPS、Numbers、禅道、飞书多维表格均原生直开无乱码）。
  2. 不在测试用例清单中纳入任何单元测试、接口内部实现测试或代码覆盖率驱动的白盒测试；全部用例严格限定在端到端业务层面。
  3. 不在 PRD 过稿门与复核门之前插入测试用例生成步骤，不改变 `dw-prd` 既有的「用户过稿门 → 复核门 → 落盘确认门」三门顺序与 `dw-prd-human` 既有的六步门禁顺序。
  4. 不新增独立 skill 目录（继续保持九个 skill，由 `dw-prd` 承载统一规范家、`dw-prd-human` 承载导出工具）。
  5. 不自动修改 `dw-system/VERSION` 或打 git tag（发版由拍板人决定）。

- **依赖的上游 / 被依赖的下游**：无外部仓依赖；所有改造均在 `dw-system` 单仓内完成。

- **既有系统清单**：

| 既有模块 / 机制 | 从哪知道它的（cite 或 `文件:行`） | 本次可能怎么碰到 | 卡片补了吗 |
|---|---|---|---|
| `dw-prd` 入口与组稿九步 | `dw-system/skills/dw-prd/SKILL.md:1-44`、`dw-system/skills/dw-prd/references/00-prd生成流程.md:135-156` | 入口〈读取条件〉登记新分册与模板；组稿第 9 步追加收尾询问指针（注意 `00-prd生成流程.md` 当前 23,731 字节，紧贴 24,000 字节预算上限，需确保不超限） | 刷新 `cards/dw-system/skill文档.md` |
| `dw-prd-human` 入口与六步导出流程 | `dw-system/skills/dw-prd-human/SKILL.md:1-69`、`dw-system/skills/dw-prd-human/references/00-人读PRD生成流程.md:69-101` | 入口〈归属表〉〈读取条件〉增加指针；第 6 步末尾追加收尾询问与导出命令指针 | 刷新 `cards/dw-system/人读PRD导出.md` 与 `cards/dw-system/skill文档.md` |
| `export-docx.mjs` 与 `lib/markdown.mjs` | `engineering-context/cards/dw-system/人读PRD导出.md#权威实现与对外接口`、`dw-system/skills/dw-prd-human/scripts/export-docx.mjs:15-135` | 新增 `--csv <path>` 与 `--csv-only` 选项及 `lib/csv.mjs`；复用既有 `parseMarkdown` 与 `checkMarkdown` | 刷新 `cards/dw-system/人读PRD导出.md` |
| `dw-workflow` 总纲、Step 1、Step 8/10、Lean 路径 | `dw-system/skills/dw-workflow/SKILL.md:20-88`、`dw-system/skills/dw-workflow/references/00-流程总纲.md:74-90`、`dw-system/skills/dw-workflow/references/步骤-8-10-测试.md:1-45`、`dw-system/skills/dw-workflow/references/路径-lean.md:7-28` | 在输入清单、Step 1、Step 8、Step 10 与 Lean 第 4/9 步补齐对端到端测试用例清单的读取与人机分流消费契约 | 已有卡片 `cards/dw-system/skill文档.md` |
| `dw-doc-governance` 默认命名 | `engineering-context/cards/dw-system/skill文档.md#文档命名`、`dw-system/skills/dw-doc-governance/references/文档治理.md:122-141` | 增补 `docs/spec/YYYY-MM-DD-<name>-e2e-test-cases.md` 命名范式 | 已有卡片 |
| 机器闸（体积/交叉引用/单一家/计数词/模板契约/PRD复核门/人读技能） | `engineering-context/cards/dw-system/skill文档.md#测试入口`、`test/prd-review-gate.test.mjs:1-230`、`test/prd-human-skill.test.mjs:1-189`、`test/cards-mandatory.test.mjs` | 全部现有机器闸必须保持绿灯；新增面向端到端测试用例清单的技能契约测试与 CSV 导出测试 | 刷新卡片测试入口 |

### 1.1 功能需求

| 编号 | 需求 |
|---|---|
| FR-001 | 在 `dw-prd` 内建立唯一规范家 `dw-system/skills/dw-prd/references/端到端测试用例清单.md`，定义：严格端到端（禁止单元测试）的测试范围红线、收尾询问规则（默认匹配当前 PRD 类型并支持切换到另一类型）、面向人版与面向 Agent 版的编写结构、面向 Agent 版「机器自动端到端测试」与「人工端到端测试」的明确拆分判据与防偷懒护栏、生成自检与确认落盘步骤、以及至少 2 个端到端案例。 |
| FR-002 | 新增两份端到端测试用例清单模板：`dw-system/skills/dw-prd/assets/templates/e2e-test-cases-human.md`（默认无 YAML frontmatter，纯自然中文、按功能分组、含前置准备、面向人可执行步骤、肉眼可核对预期与执行填报列，可直接过 `export-docx.mjs --check` 并导出 `.docx` / `.csv`）与 `dw-system/skills/dw-prd/assets/templates/e2e-test-cases-agent.md`（带标准 `lifecycle: active` / `authority_refs` frontmatter，将「机器自动端到端测试（`E2E-AUTO-###`）」与「人工端到端测试（`E2E-MAN-###`）」拆分为两个独立章节，后者强制注明必须人工测试的原因）。 |
| FR-003 | 更新 `dw-prd/SKILL.md` 与 `dw-prd/references/00-prd生成流程.md`：在〈读取条件〉登记新分册并注明按需加载条件（用户同意生成测试用例清单时才读），列出两份新模板；在组稿第 9 步收尾时主动询问用户是否基于已落盘的 PRD 与原型生成端到端测试用例清单（默认推荐面向 Agent 双分版，同时提供切换面向人版与不需要两个选项），不破坏既有的三门顺序与 `00-prd生成流程.md` 的 24,000 字节体积上限。 |
| FR-004 | 更新 `dw-prd-human/SKILL.md`、`dw-prd-human/references/00-人读PRD生成流程.md` 与 `dw-prd-human/references/导出与配图工具.md`：在〈归属表〉与〈读取条件〉增加指向 `dw-prd` 的 `端到端测试用例清单.md` 的指针；在第 6 步导出 Word 并收尾核验之后主动询问用户是否生成端到端测试用例清单（默认推荐面向人版并支持一键导出 `.docx` 与可选 `.csv`，同时提供切换面向 Agent 版与不需要两个选项）；在导出工具指南记录 `--csv` 与 `--csv-only` 参数契约及排错项。 |
| FR-005 | 更新 `dw-workflow`（`SKILL.md`、`00-流程总纲.md`、`步骤-1-7-设计与实现.md`、`步骤-8-10-测试.md`、`路径-lean.md`）与 `dw-doc-governance`（`文档治理.md`）：登记 `docs/spec/YYYY-MM-DD-<name>-e2e-test-cases.md` 命名规范；规定下游在输入存在该清单时，Step 1 / Lean 第 4 步一并纳入需求理解，Step 8 / Lean 第 9 步将其中「机器自动端到端测试」条目直接映射为端到端自动化用例与追溯项（不静默遗漏），不得将「人工端到端测试」强行伪造为假自动化，并在 Step 10 / 交付汇报时逐条列出人工端到端测试项供人类验证。 |
| FR-006 | 为 `dw-prd-human/scripts/export-docx.mjs` 新增零第三方依赖的表格导出模块 `dw-system/skills/dw-prd-human/scripts/lib/csv.mjs` 及 CLI 选项 `--csv <path>` 与 `--csv-only`：支持将测试用例清单 Markdown 中的用例表抽取并输出为带 UTF-8 BOM 的标准 RFC 4180 `.csv` 文件（多章节用例表自动合并并补「所属分组」列，单元格内 `<br>` 转为真实换行并正确转义引号/逗号，清理行内 Markdown 语法标记，原子写盘不留残文件）；支持单独导出 CSV（不依赖 Chrome/`mmdc`）或在导出 `.docx` 时同步导出 CSV；无任何表格时返回退出码 1 并给出中文报错。 |
| FR-007 | 新增并更新机器测试闸：新增 `test/e2e-test-cases-skill.test.mjs` 守住新分册/模板契约、双技能收尾询问与双选项切换、`dw-workflow` 消费接线、端到端禁止单元测试与人机分章红线（含反向自检），以及 `export-docx.mjs` 的 `--csv` / `--csv-only` 行为、UTF-8 BOM、多表合并、跨平台纯 Node 零依赖与异常退出码测试；确保本仓库全部既有机器闸（`node --test test/*.test.mjs` 与 `ctx gate`）全部绿灯，并在 `CHANGELOG.md`、`docs/REQUIREMENTS.md`、`docs/index.md` 与 `engineering-context/` 卡片同步更新。 |

## 2. 数据模型 / 数据结构

### 2.1 `lib/csv.mjs` 表格抽取与序列化模型

`parseMarkdown(rawMd)` 已产出 `blocks` 数组，其中 `heading` 块带 `{ type: 'heading', level, text, serial, line }`，`table` 块带 `{ type: 'table', headers, rows, rawHeaders, rawRows, line }`（表标题由紧邻前一个 `paragraph` 块且 `captionKind === 'table'` 承载，`extractCsvDataset` 线性扫描追踪 `pendingTableCaption` 绑定）。同时 `parseInline` 支持未转义 `<br>` / `<br/>` / `<br />`（含加粗/斜体/高亮/删除线/链接内部，保留行内代码 `` `<br>` `` 与 `\<br>` 字面语义）产出 `{ text: '', break: true }`，`docx.mjs` 将其渲染为 `<w:r><w:br/></w:r>`。

`extractCsvDataset(parsed)` 从 `parsed.blocks` 线性扫描，维护当前最近的非一级标题（`currentH2`、`currentH3`，组合成 `sectionLabel`：有 H3 取 `H3`，否则取 `H2`，都没有则用表标题或空串），对每个 `table` 块抽取纯文本表头与单元格数组：

```js
// 单个表对象结构
{
  line: Number,
  section: String,      // 所属章节标题文本（已剥离行内 Markdown 符号）
  caption: String,      // 上方绑定的表标题（如有）
  headers: String[],    // 归一化纯文本表头
  rows: String[][],     // 归一化纯文本数据行（保留 <br> 转换后的 \n）
}
```

单元格纯文本归一化规则（`cellToPlainText(rawCell)`）：
1. 归一化 `\r\n?` 后直接交 `parseInline(s)` 解析（含加粗/斜体/高亮/删除线/链接内的 `<br>` 软换行，且保留行内代码 `` `<br>` ``、嵌套行内代码 `` **甲`<br>`乙** `` 与 `\<br>` 转义的字面语义）；
2. 将 `r.break` 节点映射为 `\n`、其余取 `r.text` 拼接，再按 `\n` 逐行去首尾空白并保留真实换行符 `\n`。

表格筛选与合并策略（确定性、无启发式乱猜）：
1. 识别「用例表」：表头任一列归一化去空格后匹配 `/^(?:用例编号|用例\s*id|case\s*id|tc\s*id)$/i` 的表格视为测试用例表。
2. **分支 A（文档含至少 1 张用例表）**：仅收集全部用例表，自动跳过概览统计表、环境准备表与签收表：
   - 若所有用例表表头完全一致：直接合并行；若表数 > 1 且表头中不含「所属分组 / 所属模块 / 所属功能 / 所属章节」列，在首列插入 `所属分组` 列（取每张表的 `section || caption`）。
   - 若用例表存在多种表头（例如面向 Agent 版同时包含「机器自动端到端测试」表与「人工端到端测试」表）：按首次出现顺序求表头并集，并在首列插入 `所属分组` 列（取该表 `section || caption`），按列名对齐填充各行，缺失列填空字符串 `''`。
3. **分支 B（文档不含用例表，但有其他普通 GFM 表格）**：按表头完全一致（`headers.join('\0')`）分组，选取总数据行数最多的那一组表格合并导出（若总行数相同，取先出现的那一组）；同组表数 > 1 且原表不含所属章节列时，在首列插入 `所属章节` 列。
4. **分支 C（文档不含任何表格，或选出表格数据行为 0 且表头为空）**：返回 `{ ok: false, error: '未在 Markdown 中找到可导出的表格' }`。

RFC 4180 + UTF-8 BOM 序列化规则（`serializeCsv(headers, rows)`）：
- 文件头部写入 UTF-8 BOM `\uFEFF`（确保 Windows Microsoft Excel 双击打开中文零乱码）；
- 行结束符采用 `\r\n`（RFC 4180 标准，Excel / WPS / Numbers 全平台兼容）；
- 凡单元格包含 `,`、`"`、`\n` 或 `\r` 时，用双引号包裹，并将内部每个 `"` 转义为 `""`；
- 每行单元格数量严格对齐 `headers.length`（不足补空串）。

### 2.2 两类测试用例清单模板字段契约

1. **`e2e-test-cases-human.md`**（面向人版，无 YAML frontmatter）：
   - 顶层标题 + 元信息引用块（适用读者、关联 PRD、关联原型、测试范围显式声明「仅端到端业务验收，不含单元测试」、更新日期）；
   - `## 1. 测试概览与前置准备`（环境与角色账号、测试数据准备、按功能统计的用例概览表）；
   - `## 2. 端到端测试用例清单`（按功能/业务链路分 `### 2.1 …`、`### 2.2 …`，每节标准 9 列表：`用例编号 | 优先级 | 测试场景 | 前置条件与测试数据 | 操作步骤 | 预期结果 | 实际结果 | 通过状态 | 备注`，用例编号格式 `TC-001`、`TC-002`…）；
   - `## 3. 验收通过标准与签收记录`。
2. **`e2e-test-cases-agent.md`**（面向 Agent 开发版，带 YAML frontmatter）：
   - frontmatter：`lifecycle: active`、`superseded_by: ''`、`archived: ''`、`last_confirmed: 'YYYY-MM-DD'`、`authority_refs`（占位写法符合 `template-contract.test.mjs`，注释内无引号）；
   - `## 1. 测试范围与分工说明`（关联 PRD、关联原型、明确声明「全部为端到端业务测试，不含单元测试」、人机分类统计表）；
   - `## 2. 机器自动端到端测试`（编号 `E2E-AUTO-###`，表列：`用例编号 | 优先级 | 关联需求或场景 | 驱动入口 | 前置条件与测试数据 | 端到端操作步骤 | 中间产物与最终客观断言`）；
   - `## 3. 人工端到端测试`（编号 `E2E-MAN-###`，表列：`用例编号 | 优先级 | 关联需求或场景 | 为何需人工测试 | 前置条件与环境 | 人工操作步骤 | 人工核验要点 | 执行记录`）；
   - `## 4. 下游交接说明`（简短指向 `dw-workflow` 的消费方式）。

## 3. 接口契约

### 3.1 `export-docx.mjs` 新增 CLI 选项

| 选项 | 说明 | 默认值 | 与既有选项关系 |
|---|---|---|---|
| `--csv <path>` | 同步导出表格 CSV 文件到 `<path>`（支持 `--csv=path` 写法） | 空（不导 CSV） | 与默认 `.docx` 导出并行生效；与 `--check` 同时传入时只跑 `--check` 不写文件（保持 `--check` 纯只读语义） |
| `--csv-only` | 仅导出 CSV 文件，跳过 `.docx` 生成与浏览器/`mmdc` 渲染 | `false` | 输出路径优先取 `--csv <path>`，其次取 `-o/--output <path>`，均未传时取与输入文件同目录同名、后缀改 `.csv`；与 `--check` 同时传入时优先执行 `--check` 不写文件 |

`--json` 输出载荷扩展：
- `mode: 'export'`（含 `.docx` 导出，同时传了 `--csv` 时）：原有字段全部保留，额外增加可选字段 `csvOutput: string`、`csvBytes: number`、`csvRows: number`、`csvTables: number`（未传 `--csv` 时省略，保证既有调用方断言完全兼容）。
- `mode: 'csv'`（传了 `--csv-only` 且未传 `--check` 时）：
  ```json
  {
    "mode": "csv",
    "input": "/abs/path/in.md",
    "csvOutput": "/abs/path/out.csv",
    "ok": true,
    "bytes": 1234,
    "csvRows": 12,
    "csvTables": 2,
    "headers": ["所属分组", "用例编号", "..."],
    "checkErrors": [],
    "checkWarnings": []
  }
  ```

### 3.2 `lib/csv.mjs` 模块导出签名

| 导出函数 | 入参 | 返回值 | 调用方 |
|---|---|---|---|
| `cellToPlainText(rawCell)` | `string` | `string`（复用 `parseInline`，将真实 `break` run 转为 `\n`，保留行内代码 `` `<br>` `` 与 `\<br>` 字面语义） | `extractCsvDataset`、单元测试 |
| `extractCsvDataset(parsed)` | `parseMarkdown()` 返回对象 | `{ ok: true, headers: string[], rows: string[][], tableCount: number, mode: 'test_cases' \| 'largest_group' }` 或 `{ ok: false, error: string }`（按「列名+出现序号」保真重复列，仅全部表自带分组列时才省略首列分组） | `export-docx.mjs`、单元测试 |
| `sanitizeFormulaCell(val)` | `string` | `string`（对公式前缀加单引号 `'` 防 CSV 公式注入，保留纯负数与连字符占位） | `serializeCsv`、单元测试 |
| `serializeCsv(headers, rows)` | `string[], string[][]` | `string`（以 `\uFEFF` 开头、`\r\n` 换行、防注入 + RFC 4180 转义） | `export-docx.mjs`、单元测试 |
| `exportMarkdownToCsv(parsed)` | `parseMarkdown()` 返回对象 | `{ ok: true, csv: string, headers: string[], rowCount: number, tableCount: number, mode: string }` 或 `{ ok: false, error: string }` | `export-docx.mjs` |

## 4. 核心逻辑 / 流程

### 4.1 跨 skill 文档落点与单一家架构

| 文件 | 变更性质 | 承担职责 | 体积预算关注 |
|---|---|---|---|
| `dw-system/skills/dw-prd/references/端到端测试用例清单.md` | 新建 | **唯一规范家**：端到端红线（禁单测）、两类清单定位与差异、人测 vs 机测拆分四条判据与防偷懒护栏、收尾询问与选项流转、生成自检与落盘导出流程、2 个端到端案例 | 单篇 ≤24,000 B（目标 ~9,000 B），开头带目录 |
| `dw-system/skills/dw-prd/assets/templates/e2e-test-cases-human.md` | 新建 | 面向人版端到端测试用例清单模板（无 frontmatter） | 模板不计入 references 预算 |
| `dw-system/skills/dw-prd/assets/templates/e2e-test-cases-agent.md` | 新建 | 面向 Agent 版端到端测试用例清单模板（带 frontmatter，人机双分章） | 须过 `template-contract` 兼容检查 |
| `dw-system/skills/dw-prd/SKILL.md` | 修改 | 〈读取条件〉登记 `references/端到端测试用例清单.md`，模板行补两份新模板，路由第 5 步末补一句收尾询问指针 | 当前 9,174 B，上限 12,000 B |
| `dw-system/skills/dw-prd/references/00-prd生成流程.md` | 修改 | §组稿 第 9 步末补一句收尾询问指针（默认推荐 Agent 版、可切人读版），指向 `references/端到端测试用例清单.md`；不改步骤号 1–9，对冗余过渡语做无损精简确保 ≤24,000 B | 当前 23,731 B，上限 24,000 B，务必严控 |
| `dw-system/skills/dw-prd-human/SKILL.md` | 修改 | 〈归属表〉〈读取条件〉增加指向 `dw-prd` 的 `端到端测试用例清单.md`；命令区补一条 `--csv` 示例；description 增补“可选生成端到端测试用例清单并导出表格”同时保 ≤1024 字符 | 当前 7,400 B，上限 12,000 B |
| `dw-system/skills/dw-prd-human/references/00-人读PRD生成流程.md` | 修改 | §四 第 6 步末尾追加收尾询问指针（默认推荐人读版、可切 Agent 版，支持导出 `.docx` 与 `.csv`），指向 `dw-prd` 的 `端到端测试用例清单.md` | 当前 15,536 B，上限 24,000 B |
| `dw-system/skills/dw-prd-human/references/导出与配图工具.md` | 修改 | §一 增补 `--csv` 与 `--csv-only` 契约，§三 增补测试用例双导命令例，§四 补“无表格导出 CSV 报错”排错行 | 当前 7,861 B，上限 24,000 B |
| `dw-system/skills/dw-workflow/SKILL.md` | 修改 | 〈归属表〉`dw-prd` 行补充“与端到端测试用例清单” | 当前 7,906 B，上限 12,000 B |
| `dw-system/skills/dw-workflow/references/00-流程总纲.md` | 修改 | §完整流程步骤索引 表中 Step 1、Step 8、Step 10 输入补充「（+ 端到端测试用例清单，如有）」 | 当前 12,505 B，上限 24,000 B |
| `dw-system/skills/dw-workflow/references/步骤-1-7-设计与实现.md` | 修改 | Step 1 输入与理解补充读取关联端到端测试用例清单（如有） | 当前 15,437 B，上限 24,000 B |
| `dw-system/skills/dw-workflow/references/步骤-8-10-测试.md` | 修改 | Step 8 补充消费面向 Agent 端到端测试用例清单（机测项落进 §8 端到端方案与 §6 追溯矩阵，人测项不伪造为假自动化）；Step 10 准出汇报列出待人工实测清单及状态 | 当前 4,919 B，上限 24,000 B |
| `dw-system/skills/dw-workflow/references/路径-lean.md` | 修改 | §顺序 第 4 步与第 9 步表格补充消费端到端测试用例清单（如有）的简明指针 | 当前 8,749 B，上限 24,000 B |
| `dw-system/skills/dw-doc-governance/references/文档治理.md` | 修改 | §默认命名 增加 `端到端测试用例清单（面向 Agent）：docs/spec/YYYY-MM-DD-<name>-e2e-test-cases.md` | 当前 16,931 B，上限 24,000 B |

### 4.2 `export-docx.mjs` 执行分流逻辑

```text
1. parseArgs(argv) 解析新增选项 --csv / --csv-only（两种传值形式统一拒绝空串，退出码 2）
2. 读入 Markdown 并执行 parseMarkdown + checkMarkdown；收集所有只读输入路径（源稿、原型、独立与行内本地图片）
3. 若 opts.check 为真 -> 直接返回 check 结果（零写盘，无论是否传了 --csv / --csv-only）
4. 路径冲突预检（相等或双向祖先关系）：拒绝输出或 --assets-dir 计划渲染产物与只读输入、主输出之间冲突（退出码 2）
5. 若 opts.csvOnly 为真 ->
   a. 决定 csvPath = opts.csv || opts.output || replaceExt(inputAbs, '.csv')
   b. 调用 exportMarkdownToCsv(parsed)；若 !ok -> 返回 exitCode=1 + error
   c. 原子写盘（同目录临时文件 + renameSync，独立 try/catch 清理），失败返回 exitCode=1
   d. 返回 exitCode=0 + payload(mode='csv', ...)
6. 否则（正常 .docx 导出路径）->
   a. 若 opts.csv 非空，先预检 exportMarkdownToCsv(parsed)（无表格则退出码 1、不写任何文件）
   b. 按原有逻辑渲染配图构建 docxBuffer
   c. 双导时调用 commitDualOutputs：双暂存至同目录临时文件、提交前核验目标文件类型、CSV 提交失败时仅在核验当前 Word 仍属本进程提交时回滚旧 Word；payload 附加 csvOutput / csvBytes / csvRows / csvTables
   d. finally 中安全清理临时目录，异常不掩盖主结果并记录 cleanupWarnings
```

> 关键设计说明（守 YAGNI / KISS / DRY）：
> - 复用现有 `export-docx.mjs` 与 `lib/markdown.mjs` 解析器，不另建第二个独立脚本（避免重复 CLI 参数解析、错误退出码、软链直跑判定与原子写盘逻辑）；
> - 同步导 `.docx` 与 `.csv` 时，优先在写出 `.docx` 前先校验 `exportMarkdownToCsv(parsed)` 是否成功（避免写出 `.docx` 后才发现无表格报错造成半成品，提升原子性！）。

## 5. 错误处理 / 降级 / 失败模型

| 失败分类 | 恢复行为 | 存活性 / 副作用 | 操作员提示 |
|---|---|---|---|
| `--csv` 缺少路径值（含空串）或传了未知参数 | `parseArgs` 返回错误，退出码 2 | 零文件写入 | 打印具体错误与 `--help` 指引 |
| 输出路径与源 Markdown、关联原型、本地图片或另一输出路径冲突 | 写盘前拦截，退出码 2 | 零文件写入，只读资产字节零改动 | 打印「输出路径冲突：…」 |
| 输入 Markdown 文件不存在 | 退出码 2 | 零文件写入 | 打印缺失文件的绝对路径 |
| 源 Markdown 不含任何可导出表格（触发 `--csv` 或 `--csv-only`） | 在任何写盘前拦截，退出码 1 | `.docx` 与 `.csv` 均不写入（避免半成品） | 打印「未在 Markdown 中找到可导出的表格」 |
| 目标路径是已存在目录，或被 Word/Excel 锁定占用（Windows `EBUSY` / `EPERM`） | 独立 `try/catch` 清理临时文件，双导失败回滚旧 `.docx`，退出码 1 | 原文件不被破坏，无临时/备份文件残留 | 打印「写入…失败（路径）：…；请关闭正打开该文件的 Word / Excel / WPS 后重跑」 |
| `--csv-only` 在无 Chrome / 无 `mmdc` 环境运行 | 跳过浏览器与 `mmdc` 探测，直接导出 CSV | 退出码 0，正常产出 CSV | 无降级告警 |

## 6. 安全 / 鉴权 / 配置 / 不变量

- **不变量 1（零第三方依赖与部署内聚）**：`dw-prd-human/scripts/lib/csv.mjs` 仅 import Node 内置模块或同目录 `./markdown.mjs`，不引入任何外部包、不跨出 skill 目录；由 `test/prd-human-skill.test.mjs` 机械守卫。
- **不变量 2（只读输入与原子写盘）**：导出过程绝不修改输入 Markdown 与关联原型 HTML；写入 `.csv` 与 `.docx` 均走同目录随机临时文件 + `renameSync`，失败必清理临时文件。
- **不变量 3（单一家与体积上限）**：`端到端测试用例清单.md` 是唯一规范家；各引用处只放简短指针，全仓通过 `single-home.test.mjs`、`cross-reference.test.mjs`、`counter-word.test.mjs`、`doc-budgets.test.mjs` 与 `cards-mandatory.test.mjs`。
- **不变量 4（端到端范围红线）**：规范与模板明文限定全部用例为端到端业务验证、排除单元测试；面向 Agent 版强制将机器自动测试与人工测试独立分章。

## 7. 可观测性

- 人类可读终端输出：
  - `--csv-only` 模式：`已导出 CSV 表格：<path>（<KB>，共 <N> 条记录，合并 <M> 张表）`
  - `.docx` + `--csv` 双导模式：在原有 `已导出 Word 文档：…` 之后追加一行 `已同步导出 CSV 表格：<path>（<KB>，共 <N> 条记录，合并 <M> 张表）`
- `--json` 结构化输出：分别给出 `mode: 'csv'` 或在 `mode: 'export'` 下附加 `csvOutput` / `csvRows` / `csvTables`。

## 8. 兼容性 / 迁移

### 8.1 兼容取舍决策（用户拍板，MUST）

| 被改变的既有行为 | 谁在依赖它 | 用户决定 | 到期日 | 到期动作 | 确认时间 | 拍板人 |
|---|---|---|---|---|---|---|
| `dw-prd` 组稿第 9 步与 `dw-prd-human` 第 6 步收尾由直接结束改为增加一次「是否生成端到端测试用例清单」询问（提供默认匹配选项、切换选项与不需要选项） | 使用 `dw-prd` / `dw-prd-human` 的开发者与 AI Agent | 不兼容（直接切到新行为，用户回不需要即结束） | — | — | 2026-12-26 | weidwonder |
| `dw-workflow` Step 1 / Step 8 / Step 10 与 Lean 第 4/9 步在存在端到端测试用例清单时自动消费它（不存在时完全沿用原行为） | 使用 `dw-workflow` 落地的项目与 AI Agent | 永久兼容（纯增量，无清单时行为不变） | — | — | 2026-12-26 | weidwonder |
| `export-docx.mjs` 新增可选参数 `--csv <path>` 与 `--csv-only`（不传新参数时既有命令与 `--json` 输出完全不变） | 使用 `export-docx.mjs` 的人工或脚本调用方 | 永久兼容（纯增量，既有参数与输出不变） | — | — | 2026-12-26 | weidwonder |

### 8.2 替换清单（Replacement Ledger，MUST）

本次改动为纯能力新增与流程衔接，无被取代的旧函数、旧文件、旧配置或旧接口。

| 被取代物 | 类型 | 取代者 | 处置 | 保留理由 + 到期日 |
|---|---|---|---|---|
| 无 | — | — | — | — |

### 8.3 数据迁移 / 灰度

无需数据迁移。用户升级 `dw-system` 后即自动生效，不要求手工修改既有项目文件（不需要新增 `dw-system/migrations/` 迁移指南）。

## 9. AI 契约补充

本仓库是 AI 辅助开发方法论分发包，不直接包含运行时 LLM SDK 调用代码；新增的 skill 文档指令遵循 `skill-principle` 与 `dw-prose` 规范，避免过载主路径上下文（核心规范采用按需加载的独立分册）。

## 10. 状态机

不适用：CLI 导出为无状态单次批处理执行，skill 询问为单步用户确认分支，无持久化状态机。

## 11. 完成定义（Definition of Done）

| 编号 | 验收项 | 满足 |
|---|---|---|
| AC-001 | §0 阅读导引齐全（一句话目的、端到端场景、流程图、决策表） | — |
| AC-002 | `dw-prd/references/端到端测试用例清单.md` 落地且包含：目录、严禁单元测试红线、双版本结构与定位、面向 Agent 的人测 vs 机测四类拆分判据与防偷懒护栏、两技能收尾询问与切换流程、生成自检与落盘/导出规范、至少 2 个端到端案例 | FR-001 |
| AC-003 | `e2e-test-cases-human.md`（无 frontmatter、纯人读 9 列表）与 `e2e-test-cases-agent.md`（标准 frontmatter、机测 `E2E-AUTO-###` 与人测 `E2E-MAN-###` 分章）两份模板落地，且人读模板过 `export-docx.mjs --check`（替换为真实值后零错）、Agent 模板未填态符合 `template-contract` 规则 | FR-002 |
| AC-004 | `dw-prd/SKILL.md` 与 `dw-prd/references/00-prd生成流程.md` 完成接线，组稿步骤号 1–9 与三门顺序不变，`00-prd生成流程.md` 字节数 ≤24,000 | FR-003 |
| AC-005 | `dw-prd-human/SKILL.md`、`00-人读PRD生成流程.md` 与 `导出与配图工具.md` 完成归属表、读取条件、收尾询问（默认人读 + 可切 Agent）与 `--csv` / `--csv-only` 文档更新 | FR-004 |
| AC-006 | `dw-workflow`（`SKILL.md`、`00-流程总纲.md`、`步骤-1-7-设计与实现.md`、`步骤-8-10-测试.md`、`路径-lean.md`）与 `dw-doc-governance`（`文档治理.md`）完成命名与消费契约接线 | FR-005 |
| AC-007 | `dw-prd-human/scripts/lib/csv.mjs` 与 `export-docx.mjs` 新增 `--csv <path>` / `--csv-only` 落地，零第三方依赖；实测验证：UTF-8 BOM 头、RFC 4180 引号与 `<br>` 换行转义、多章节用例表自动合并并补「所属分组」列、面向 Agent 双异构表并集合并、无表格时退出码 1 且不写半成品、原子写盘、既有 `.docx` 导出行为零回归 | FR-006 |
| AC-008 | 新增 `test/e2e-test-cases-skill.test.mjs`（含反向自检）与 `test/prd-human-export.test.mjs` 的 CSV 用例；在 worktree 跑通 `node --test test/*.test.mjs`、`node dw-system/skills/dw-code-facts/scripts/ctx/src/cli.js gate` 与 `./install.mjs .tmp/e2e-test-cases/install-check --source-dir=. --yes --no-companions --no-codegraph --no-ctx-link` 真装验证 | FR-007 |
| AC-009 | 兼容取舍（§8.1）与 spec 过稿门（§13）均获拍板人 `weidwonder` 确认并落盘留痕 | — |
| AC-010 | 代码评审门按本次命中对象面（P + K）推出全部适用轴（A 规范、B 忠实、C 残留、D 文档、S skill 原则）并附异构复核（若可用），P0/P1 清零；`CHANGELOG.md`、`docs/REQUIREMENTS.md`、`docs/index.md` 与 `engineering-context/` 卡片同步刷新 | FR-007 |

**覆盖自查**：
- `FR-001`: AC-002, AC-008
- `FR-002`: AC-003, AC-008
- `FR-003`: AC-004, AC-008
- `FR-004`: AC-005, AC-008
- `FR-005`: AC-006, AC-008
- `FR-006`: AC-007, AC-008
- `FR-007`: AC-008, AC-010

## 12. 待澄清点

无。适用技能范围、双选项默认推荐与切换、面向人交付格式（Markdown + Word + 可选 CSV）及收尾落盘后询问时机四项业务决策均已在立项阶段由拍板人确认。

## 13. 过稿记录（MUST）

- 2026-12-26｜已定稿｜拍板人 weidwonder｜确认决策摘要卡与 §8.1 全部推荐兼容取舍，同意按方案开工。
