# 业务域卡 — dw-system › 人读PRD导出

## 职责
记录 `dw-prd-human` 自带的零第三方依赖 Markdown 结构机检与 OOXML Word（`.docx`）导出工具 `export-docx.mjs` 的模块分工、渲染降级边界与关键陷阱。

## 权威实现与对外接口

| 能力 / 入口 | 权威实现（cite） | 约束 |
|---|---|---|
| CLI 入口与编排 | `dw-system/skills/dw-prd-human/scripts/export-docx.mjs#exportDocx`、`dw-system/skills/dw-prd-human/scripts/export-docx.mjs#runCli` | 零第三方 npm 依赖；入口直接执行判定通过 `isDirectEntry` 经 `realpathSync` 解析软链，防止软链技能目录下静默不执行；输出 `.docx` 先写同目录临时文件再 `rename` 原子替换，`finally` 清理临时目录。 |
| Markdown 解析与机检 | `dw-system/skills/dw-prd-human/scripts/lib/markdown.mjs#parseMarkdown`、`dw-system/skills/dw-prd-human/scripts/lib/markdown.mjs#checkMarkdown` | 支持标题序号、行内格式、多级列表、GFM 表格、Mermaid、`proto` / `proto-grid` 配图指令；占位符校验专门跳过中文界面按钮写法（如 `【保存】`），只拦截 `{{...}}`、`TBD`/`TODO`/`FIXME` 与显式待填括号；章节与表号引用核对真实标题与表注。 |
| 原型无损截屏与 Mermaid 渲染 | `dw-system/skills/dw-prd-human/scripts/lib/render.mjs#captureProtoShot`、`dw-system/skills/dw-prd-human/scripts/lib/render.mjs#renderMermaid` | 自动探测本机 Chrome/Edge 与 `mmdc`；截屏只在临时副本隐藏批注工具栏并切状态，绝不改写原原型文件；调 `mmdc` 时把探测到的 `browserBin` 写入临时 Puppeteer 配置，免去单独装 Puppeteer 浏览器；缺工具或失败返回结构化降级码，不阻断导出。 |
| 纯 Node OOXML 与 PKZIP 打包 | `dw-system/skills/dw-prd-human/scripts/lib/docx.mjs#buildDocx`、`dw-system/skills/dw-prd-human/scripts/lib/docx.mjs#createZip` | 严格 XML 实体转义并剥离非法控制字符；每个顶层列表分配独立 `numId` 与 `startOverride=1` 避免多级编号错乱；表格带 `tblHeader` 与权重列宽，图片按 2x 截屏比例等比缩放，支持 2/3 列对比网格与降级占位卡片。 |

## 陷阱项

- 用 `path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)` 判定脚本是否直跑 — macOS `/var` 软链或全局技能软链安装下两边路径不等，脚本会退出码 0 且零输出；必须走 `dw-system/skills/dw-prd-human/scripts/export-docx.mjs#isDirectEntry` 的 `realpathSync` 比对。
- 把所有 `【...】` 当占位符报错 — 中文 PRD 常用 `【试算样本量】【保存】` 表示按钮名，全量拦截会造成大面积误报；占位符正则只拦截 `{{...}}`、`TBD`/`TODO`/`FIXME` 与空/待填类括号。
- 直接调用 `mmdc` 不传本机浏览器配置 — 仅装系统 Chrome/Edge 未跑 `puppeteer browsers install` 的机器会报找不到 Chrome；必须在探测到 `browserBin` 时经 `-p <config.json>` 与 `PUPPETEER_EXECUTABLE_PATH` 传入。
- 把测试夹具或第三方依赖放进 `dw-system/skills/dw-prd-human/` — 安装器整目录复制 skill，测试只放仓库根 `test/`。

## 测试入口
`test/prd-human-skill.test.mjs`、`test/prd-human-export.test.mjs`。

## 确认
2026-12-24｜来源：`dw-system/skills/dw-prd-human/scripts/export-docx.mjs` 与 `lib/{markdown,render,docx}.mjs`、`test/prd-human-export.test.mjs`、`test/prd-human-skill.test.mjs`
