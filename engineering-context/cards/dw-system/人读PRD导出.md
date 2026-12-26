# 业务域卡 — dw-system › 人读PRD导出

## 职责
记录 `dw-prd-human` 自带的零第三方依赖 Markdown 结构机检、OOXML Word（`.docx`）与 Excel 兼容 CSV（`.csv`）导出工具 `export-docx.mjs` 的模块分工、渲染降级边界与关键陷阱。

## 权威实现与对外接口

| 能力 / 入口 | 权威实现（cite） | 约束 |
|---|---|---|
| CLI 入口与编排 | `dw-system/skills/dw-prd-human/scripts/export-docx.mjs#exportDocx`、`dw-system/skills/dw-prd-human/scripts/export-docx.mjs#runCli` | 零第三方 npm 依赖；入口直跑判定经 `isDirectEntry` `realpathSync` 解软链；支持 `--csv <path>` 双导与 `--csv-only` 离线单导（`--check` 优先零写盘）；写盘前经 `canonicalPathKey` 拒绝覆盖只读输入/原型/本地图片与双导同路径冲突；双导先双暂存再提交，CSV 提交失败回滚旧 Word，`EBUSY`/`EPERM` 附关闭软件提示，临时清理独立 `try/catch` 不掩盖原错。 |
| Markdown 解析与机检 | `dw-system/skills/dw-prd-human/scripts/lib/markdown.mjs#parseMarkdown`、`dw-system/skills/dw-prd-human/scripts/lib/markdown.mjs#checkMarkdown` | 支持标题序号、行内格式（保护乘法公式，经 `pushFormattedRuns` 支持格式内 `<br>` 软换行并保留行内代码 `` `<br>` `` 与 `\<br>` 字面语义）、松散与 2–4 空格多级列表、GFM 表格、Mermaid、`proto` / `proto-grid` 配图指令；占位符校验跳过常规中文界面按钮（如 `【保存】`、`【填写原因】`）；核对章节、表号、本地图片与容器原型屏名及状态（`missing_proto_state`）。 |
| 原型无损截屏与 Mermaid 渲染 | `dw-system/skills/dw-prd-human/scripts/lib/render.mjs#captureProtoShot`、`dw-system/skills/dw-prd-human/scripts/lib/render.mjs#renderMermaid`、`dw-system/skills/dw-prd-human/scripts/lib/render.mjs#buildWinCmdLine` | 自动探测本机 Chrome/Edge 与 `mmdc`（含 `~/.local/tools/mermaid-cli`）；Windows 下对 `.cmd`/`.bat`/裸命令经 `cmd.exe /d /s /c` + `buildWinCmdLine` 引号转义避免 `EINVAL` 与空格拆断；截屏在 `</head>` 前注入清理样式并规范化 `state-` 前缀调用 `window.setScreenState`，绝不改写原原型；调 `mmdc` 注入 `browserBin` 跳过 Puppeteer 独立浏览器下载；缺工具、状态缺失或失败返回降级码。 |
| 纯 Node OOXML 与 PKZIP 打包 | `dw-system/skills/dw-prd-human/scripts/lib/docx.mjs#buildDocx`、`dw-system/skills/dw-prd-human/scripts/lib/docx.mjs#createZip`、`dw-system/skills/dw-prd-human/scripts/lib/docx.mjs#scaleImageEmu` | 严格遵守 ECMA-376 `<w:pPr>`/`<w:rPr>`/`<w:tblPr>` 子元素顺序且单 `<w:color>`；表格内 `<br>` 渲染为 `<w:br/>`；每个顶层及无序父项下嵌套有序列表分配独立 `numId` 与 `startOverride=1` 避免连号；表格带 `tblHeader` 与权重列宽，图片按原始纵横比等比缩放，支持 2/3 列对比网格与浅黄降级占位卡片。 |
| UTF-8 BOM CSV 表格导出 | `dw-system/skills/dw-prd-human/scripts/lib/csv.mjs#extractCsvDataset`、`dw-system/skills/dw-prd-human/scripts/lib/csv.mjs#sanitizeFormulaCell`、`dw-system/skills/dw-prd-human/scripts/lib/csv.mjs#serializeCsv`、`dw-system/skills/dw-prd-human/scripts/lib/csv.mjs#exportMarkdownToCsv` | 统一复用 `parseInline` 的 `break` 节点转 `\n`；优先筛选含「用例编号/用例ID/Case ID/TC ID」的用例表，无用例表回退最大同表头组；按「列名+表内出现序号」对齐保真重复列；仅所有表均自带分组列时省略首列分组；输出 `\uFEFF` UTF-8 BOM + `\r\n` + 公式注入防护（保留纯负数与 `-`）+ RFC 4180 转义；无表格返回失败。 |

## 陷阱项

- 用 `path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)` 判定脚本是否直跑 — macOS `/var` 软链或全局技能软链安装下两边路径不等，脚本会退出码 0 且零输出；必须走 `dw-system/skills/dw-prd-human/scripts/export-docx.mjs#isDirectEntry` 的 `realpathSync` 比对。
- 把容器原型 `.status` 的裸类名（如 `empty`）直接传给 `window.setScreenState` — `structure.css` 要求 `.screen` 挂 `state-empty` 前缀，不加前缀会静默截出默认态；必须在注入脚本中补 `state-` 前缀并用 `getComputedStyle` 兜底切换为 `flex`。
- 在 Windows 上直接 `spawnSync('mmdc.cmd', ...)` 不经 `cmd.exe` 或裸开 `shell: true` — Node ≥20.12 直启 `.cmd` 恒抛 `EINVAL`，裸开 `shell: true` 则会把带空格的用户名/临时路径拆断并触发 `DEP0190`；必须经 `dw-system/skills/dw-prd-human/scripts/lib/render.mjs#needsWinShell` 与 `#buildWinCmdLine` 走 `cmd.exe /d /s /c` 配合 `windowsVerbatimArguments: true`，对 `.exe` 保持 `shell: false`。
- 把所有 `【...】` 或 `【填写...】` 当占位符报错 — 中文 PRD 常用 `【保存】`、`【填写原因】` 表示界面按钮，全量拦截会误报；占位符正则只拦截 `{{...}}`、`TBD`/`TODO`/`FIXME` 与空/显式待填类括号（如 `【待补充…】`、`【填写：…】`）。
- 直接调用 `mmdc` 不传本机浏览器配置 — 仅装系统 Chrome/Edge 未跑 `puppeteer browsers install` 的机器会报找不到 Chrome；必须在探测到 `browserBin` 时经 `-p <config.json>` 与 `PUPPETEER_EXECUTABLE_PATH` 传入。
- 把测试夹具或第三方依赖放进 `dw-system/skills/dw-prd-human/` — 安装器整目录复制 skill，测试只放仓库根 `test/`。
- 在 `cellToPlainText` 中先于 `parseInline` 全局替换 `<br>` — 会撕裂反引号行内代码 `` `<br>` `` 与跨行加粗 `**甲<br>乙**`；必须统一交 `dw-system/skills/dw-prd-human/scripts/lib/markdown.mjs#parseInline` 解析再由 `r.break` 转 `\n`。
- 合并 CSV 表时仅按列名字符串去重或未防公式注入 — 单表重复列名会静默丢弃后者数据，`=1+1` 等单元格会在 Excel 中触发公式执行；必须按「列名+出现序号」对齐并走 `dw-system/skills/dw-prd-human/scripts/lib/csv.mjs#sanitizeFormulaCell` 转义。

## 测试入口
`test/prd-human-skill.test.mjs`、`test/prd-human-export.test.mjs`、`test/e2e-test-cases-skill.test.mjs`。

## 确认
2026-12-26｜来源：`dw-system/skills/dw-prd-human/scripts/export-docx.mjs` 与 `lib/{markdown,render,docx,csv}.mjs`、`test/prd-human-export.test.mjs`、`test/e2e-test-cases-skill.test.mjs`
