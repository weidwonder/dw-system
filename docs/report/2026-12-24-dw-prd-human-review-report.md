---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-24'
authority_refs:
  - '无（本报告为 dw-prd-human 技能与零依赖 Word 导出工具分支的代码评审门记录）'
---

# 人读版 PRD 技能与 Word 导出 · 代码评审门报告

- **评审范围**：`dw-system` 任务分支 `feat/dw-prd-human`（基点 `reviewed-through` = `499049ce77e478a779a60aab5b442f14d07b0aa5`，最终复核提交 `6c42acf97c7a7819d928fc86fbe588f8362375dc`）
- **对象面**：`P`（程序代码面：`dw-prd-human/scripts/`）+ `K`（skill 文档面：`dw-prd-human/`、`dw-workflow/SKILL.md`、`dw-prd/SKILL.md`）；协作面 `solo`；代码图谱：无
- **轴集合**：`{A 规范轴, B 忠实轴, C 残留轴, D 文档轴, S skill 原则轴}`（按参照物分三组独立子代理并行执行）
- **积压结算**：本次无积压，当场执行完整评审门
- **最终结论**：**0 P0 / 0 P1 / 0 P2**（五轴三轮全部清零放行）

## 第一轮发现与处置（基线提交 `f4216fb3` → 修复提交 `44b9379f`）

- **A 规范轴（3 P0 / 4 P1 / 2 P2）**：
  - 修复 Windows `.cmd`/`.bat` 执行 `EINVAL`（`needsWinShell`）、跨平台 `pathToFileURL` 模块导入、端到端多状态与 `click` 像素差异及临时目录清理断言；
  - 补全输入读取、临时目录 `finally` 与单图/单原型异常捕获，修正 `<style id="dw-export-clean">` 至 `</head>` 前及 `\u003c` 转义，收紧 `dw-prd` description 与测试目录拦截，补齐 ZIP CRC32/解压长与 CLI `--check` 退出码 1 测试，清理死导入并补 `createZip` 单测。
- **B 忠实轴（1 P0 / 6 P1 / 1 P2）**：
  - 修复 `window.setScreenState` 缺失 `state-` 前缀导致多状态截屏失效的 P0 缺陷；
  - 补齐 `checkMarkdown` 仅传 `prototypeHtml` 校屏与 `missing_proto_state` 规则、`lib/render.mjs` 再导出 `extractPrototypeScreens`、松散/2–4 空格/混合嵌套列表独立 `numId`、ECMA-376 `<w:pPr>`/`<w:rPr>`/`<w:tblPr>` 顺序与单 `<w:color>`、`scaleImageEmu` 等比缩放、业务乘法公式（`发生额*覆盖率*调整系数`）不误转斜体与英文跨行空格，以及 `见第 X.Y 节` 与 `proto-grid` 精确行号。
- **C 残留轴（0 P0 / 1 P1 / 2 P2）**：
  - 修正 `AGENTS.md` 残留「两个 CLI」为「三个 CLI」，清理未用导入，核销替换清单（纯新增，无被取代旧逻辑）与新补域卡 `engineering-context/cards/dw-system/人读PRD导出.md`。
- **D 文档轴（0 P0 / 7 P1 / 3 P2）**：
  - 对齐 spec、coding plan 与源码导出签名、机检规则表、渲染/OOXML 规格及 `ctx probe` 本仓存量 `NO-PROBE` 验收口径；统一 `AGENTS.md`、`README*`、地图卡与 `docs/REQUIREMENTS.md` 为三个 CLI 与各业务域卡，补 `§用户怎么用` 路径；将配图指令语法收口至唯一家 `references/写作与排版纪律.md` §五；勾选 coding plan 进度并刷新受触碰存量 spec 的 `last_confirmed`。
- **S skill 原则轴（4 P0 / 9 P1 / 5 P2）**：
  - 清除写死章/表号、清除公开文档内部项目残留、移除反引号内 `\|` 并修正视口建议、补 Windows PowerShell 拆行 `mmdc.cmd` 安装/卸载指引与 `~/.local/tools/mermaid-cli` 自动探测；收口单一家归属、移除悬空 `collaboration` 读取、补齐 `preview.mjs` 批注闭环与落盘覆写/保留批注规则、收窄禁止跳过豁免出口、统一复核 prompt 绝对路径、收紧 `PLACEHOLDER_RE` 避免误报 `【填写原因】` 按钮并补齐模式二案例。

## 第二轮复核与第三轮定向核销（`44b9379f` → `6c42acf9`）

- **第二轮结果**：B 忠实轴 **0 P0 / 0 P1**（1 P2）、C 残留轴 **本轴无发现**、D 文档轴 **0 P0 / 0 P1**（3 P2）；A 规范轴报 2 P1（Windows `shell: true` 含空格路径拆断及 `DEP0190`；并发测试共享 `os.tmpdir()` 竞态）+ 2 P2，S skill 原则轴报同源 1 P1 + 3 P2。
- **修复与第三轮核销（`6c42acf9`）**：
  - 在 `lib/render.mjs` 新增 `quoteWinCmdArg` 与 `buildWinCmdLine`，Windows `.cmd`/`.bat`/裸命令改走 `cmd.exe /d /s /c` + `windowsVerbatimArguments: true` 并补含空格与末尾反斜杠单测，补齐 5 处临时/产物文件 I/O `try/catch` 与自定义状态回退竖排 `flex` 布局；
  - 在 `test/prd-human-export.test.mjs` 改用测试私有 `isolatedTmp` 注入 `TMPDIR`/`TEMP`/`TMP` 消除并发竞态，并在警示引用块补入 `code`+外链真踩单 `<w:color>` 分支；同步修净案例三章号算术、`dw-prd/SKILL.md` 首段对称边界、`dw-prd-human/SKILL.md` 读取条件与 D 轴全部 3 条 P2。
  - **组 1（A/B/C）与组 3（S）第三轮定向复核结论**：全部 **0 P0 / 0 P1 / 0 P2（本轴无发现）**，五轴全部通过放行。

## 文档生命周期结算结论（来自 D 文档轴）

- 扫了 `docs/index.md` 现行区全部 **85 篇**文档，**0 篇失准、0 篇需转归档**：
  - `docs/REQUIREMENTS.md`、`docs/spec/2026-12-24-dw-system-dw-prd-human-eng-spec.md`、`docs/spec/2026-07-06-ai-prd-design.md`、`docs/spec/2026-11-30-技能体系剪裁-PRD.md`、`docs/spec/2026-12-20-dw-system-多Harness适配与入口收敛-eng-spec.md` 均确认准确并刷新 `last_confirmed: '2026-12-24'`。
  - 实施计划 `docs/plan/2026-12-24-dw-prd-human-coding-plan.md` 随合并结算转 `lifecycle: merged` 并迁入 `docs/index-archive.md`。
- 验证结果：全仓 `node --test test/*.test.mjs` 全绿，`ctx lint-cards`（12 张卡，0 违规），隔离目录 `./install.mjs --source-dir=.` 实装与独立导出通过。
