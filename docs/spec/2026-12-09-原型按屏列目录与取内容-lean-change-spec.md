---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-09'
authority_refs:
  - 'dw-prd 原型工具 preview.mjs：screens 子命令与 extract 的 --screen 参数'
---

# Lean Change Spec（一页）— 原型按屏列目录、按屏取内容

- **Issue / 链接**：N/A（拍板人在会话中提出）
- **Owner**：weidwonder
- **写作进度**：In Progress
- **Triage 复核**：AI/LLM 行为？否　鉴权/安全/设备？否　跨服务/迁移/不可逆？否　指标/规则/对外承诺？否

## 改什么（现状 → 期望）

现状：agent 想知道一份原型有哪些屏，只能跑 `extract` 把所有屏的结构一次全取出来；屏多的原型输出很长，agent 只关心其中一屏时也得全读。期望：agent 先用一条命令拿到每屏一行的清单，再只取它要的那一屏。

**本次功能需求**：

- FR-001 — 新增 `preview.mjs screens <文件>`：按屏在原型里出现的顺序每屏输出一行，写明序号、屏名、手机屏还是桌面屏、这一屏有哪些状态、这一屏在源文件第几行开始、这一屏上的用户批注有几条（其中几条待处理）、AI 侧说明有几条。原型没有任何屏时明说没有屏。
- FR-002 — `screens` 带 `--json` 时输出同样内容的 JSON 数组，供脚本读取。
- FR-003 — `extract <文件> --screen <序号或屏名>`：只输出这一屏的完整结构，段头写明序号、屏名和源文件行号；不再输出其他屏、标题区和全局说明区；带 `--with-css` 时照旧附上项目主题与自定义样式两区。纯数字一律按序号理解。
- FR-004 — `--screen` 指定的序号超出范围、屏名找不到、或屏名在原型里重名时，命令以参数错误退出（退出码 2），并列出全部屏的序号与屏名，让 agent 改用序号重试。
- FR-005 — 不带 `--screen` 的 `extract` 输出与现在完全一致；`--help` 与 `dw-prd` 里教 agent 读原型的地方写明"屏多时先 `screens` 再 `extract --screen`"。

## 为什么

原型 HTML 大，agent 每次全读白花上下文。先列屏、再按屏读，能把一次读取压到一屏的体量。

## 具体改动点

- `dw-system/skills/dw-prd/scripts/preview.mjs` —— 新增 `cmdScreens`，复用已有的 `screenSpans` 取屏区间；`cmdExtract` 认 `--screen`；`--help` 补两行。
- `test/prototype-preview.test.mjs` —— 补本页验收项的用例。
- `dw-system/skills/dw-prd/SKILL.md`、`UI原型纪律.md`、`dw-workflow` 里让下游读原型的几处 —— 若写了"跑 extract 取界面"，补上按屏读的用法。
- `engineering-context/cards/dw-system/原型工具.md`、`docs/REQUIREMENTS.md`、`CHANGELOG.md` —— 登记新命令。

## 影响范围 / 不做什么

- 影响：只新增命令与参数，不改原型文件格式，不改已有命令的输出。
- **不做**：按状态取一层、按屏取批注（批注仍用 `annotations`）、屏名模糊匹配。
- 既有系统清单：`preview.mjs#screenSpans`（按 `<section class="device-wrap…">` 切屏、`.device-name` 取屏名）；`preview.mjs#cmdExtract`（按分区标记取 TITLE / NOTES / SCREENS）；`preview.mjs#collectAiNotes`（AI 侧 `data-anno` 说明）；`preview.mjs#readAnnoBlock` 与 `threadStatus`（用户批注与待处理状态）；`preview.mjs#screenSkeleton`（状态层 `.screen > .status`、桌面屏 `is-desktop`）。

## 兼容取舍（用户拍板，定稿前必填）

- 无既有可观察行为改变：只新增 `screens` 子命令与 `extract --screen` 参数，不带新参数时一切照旧。

## 过稿记录

- 2026-12-09｜已定稿｜拍板人 weidwonder｜会话中列出 `screens` 每行内容（序号、屏名、手机/桌面、状态、源文件行、批注数）与 `extract --screen <序号或屏名>`，拍板人回复「可以，快速处理一下」；FR-003 的"纯数字按序号"、FR-004 的出错处理与 `--json` 是 AI 补的细节，随合并汇报交拍板人过目。

## 替换清单（本次淘汰了什么）

无。

## 验收标准

- [x] AC-001 一份 3 屏原型（含 1 个桌面屏、1 个多状态屏、1 条用户批注锚在第 2 屏、1 条 AI 说明在第 3 屏）跑 `screens`，输出 3 行，序号、屏名、手机/桌面、状态、起始行、批注数都对 —— 满足：FR-001
- [x] AC-002 同一份跑 `screens --json` 得到可解析的 3 元素数组，字段与上一条一致；空原型输出"没有屏"、JSON 为空数组 —— 满足：FR-001, FR-002
- [x] AC-003 `extract --screen 2` 与 `extract --screen <第 2 屏屏名>` 都只输出第 2 屏的 section，不含其他屏的屏名；起始行号与源文件一致；加 `--with-css` 时多出两个样式区 —— 满足：FR-003
- [x] AC-004 `--screen 0`、`--screen 9`、不存在的屏名、重名屏名都退出码 2，并列出全部屏 —— 满足：FR-004
- [x] AC-005 不带 `--screen` 的 `extract` 既有用例全部照旧通过 —— 满足：FR-005

## 如何验证

- [x] `node --test test/*.test.mjs`：除座位环境里已知必败的两条 `unreadable：` 用例外全绿。
- [ ] **代码评审门**：按 `dw-review-gate` 推轴派子代理评审，P0/P1 修完才算过门。

## 回滚方式

还原 `preview.mjs` 的本次提交即可；原型文件不受影响。
