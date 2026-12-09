---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-09'
authority_refs:
  - 'dw-prd 原型工具 preview.mjs：screens 子命令与 extract 的 --screen 参数'
  - 'preview.mjs 切屏 screenSpans（check / annotations 共用）'
---

# Lean Change Spec（一页）— 原型按屏列目录、按屏取内容

- **Issue / 链接**：N/A（拍板人在会话中提出）
- **Owner**：weidwonder
- **写作进度**：Done
- **Triage 复核**：AI/LLM 行为？否　鉴权/安全/设备？否　跨服务/迁移/不可逆？否　指标/规则/对外承诺？否

## 改什么（现状 → 期望）

现状：agent 想知道一份原型有哪些屏，只能跑 `extract` 把所有屏的结构一次全取出来；屏多的原型输出很长，agent 只关心其中一屏时也得全读。期望：agent 先用一条命令拿到每屏一行的清单，再只取它要的那一屏。

**本次功能需求**：

- FR-001 — 新增 `preview.mjs screens <文件>`：按屏在原型里出现的顺序每屏输出一行，写明序号、屏名、手机屏还是桌面屏、这一屏有哪些状态、这一屏在源文件第几行开始、这一屏上的用户批注有几条（其中几条待处理）、AI 侧说明有几条。原型没有任何屏时明说没有屏。
- FR-002 — `screens` 带 `--json` 时输出同样内容的 JSON 数组，供脚本读取。
- FR-003 — `extract <文件> --screen <序号或屏名>`：只输出这一屏的完整结构，段头写明序号、屏名和源文件行号；不再输出其他屏、标题区和全局说明区；带 `--with-css` 时照旧附上项目主题与自定义样式两区。纯数字一律按序号理解。
- FR-004 — `--screen` 指定的序号超出范围、屏名找不到、或屏名在原型里重名时，命令以参数错误退出（退出码 2），并列出全部屏的序号与屏名，让 agent 改用序号重试。
- FR-005 — 不带 `--screen` 的 `extract` 输出与现在完全一致；`--help` 与 `dw-prd` 里教 agent 读原型的地方写明"屏多时先 `screens` 再 `extract --screen`"。逐屏读完全部屏等同于跑过 `extract`，只读其中几屏不算读过原型。

## 为什么

原型 HTML 大，agent 每次全读白花上下文。先列屏、再按屏读，能把一次读取压到一屏的体量。

## 具体改动点

- `dw-system/skills/dw-prd/scripts/preview.mjs` —— 新增 `cmdScreens`，复用已有的 `screenSpans` 取屏区间；`cmdExtract` 认 `--screen`；`--help` 补两行。
- `preview.mjs#screenSpans` —— 找屏开头与屏的终点都跳过 HTML 注释，终点按 section 深度找配对的结束标签、止于下一屏开头；`cmdCheck` 改用它切屏，`annotations` 取 AI 说明（`collectAiNotes`）本来就用它定屏，屏名改与 `screens` 同一口径（解 HTML 实体、控制字符折成空格、截 120 字）。
- `test/prototype-preview.test.mjs` —— 补本页验收项的用例。
- `dw-system/skills/dw-prd/SKILL.md`、`UI原型纪律.md`、`dw-workflow` 里让下游读原型的几处 —— 若写了"跑 extract 取界面"，补上按屏读的用法。
- `engineering-context/cards/dw-system/原型工具.md`、`docs/REQUIREMENTS.md`、`CHANGELOG.md` —— 登记新命令；原型工具卡超体积上限，按业务域拆出 `engineering-context/cards/dw-system/原型读回与回复.md`（地图卡与 `capability-registry.md` 同步）。

## 影响范围 / 不做什么

- 影响：新增命令与参数，不改原型文件格式。屏里嵌着 `<section>`、注释里写着 `</section>` 或有注释掉的旧屏的原型上，既有的 `check` 与 `annotations` 输出会变，见兼容取舍；其余原型上既有命令输出不变。
- 本次补的卡片：`engineering-context/cards/dw-system/原型读回与回复.md`（从 `原型工具.md` 拆出：下游读原型的入口、取界面与列屏、取批注、对话与回复四行与切屏陷阱项），地图卡 `engineering-context/cards/dw-system.md` 与 `engineering-context/capability-registry.md` 同步。
- **不做**：按状态取一层、按屏取批注（批注仍用 `annotations`）、屏名模糊匹配。
- 既有系统清单：`preview.mjs#screenSpans`（按 `<section class="device-wrap…">` 切屏、`.device-name` 取屏名）；`preview.mjs#cmdExtract`（按分区标记取 TITLE / NOTES / SCREENS）；`preview.mjs#collectAiNotes`（AI 侧 `data-anno` 说明）；`preview.mjs#readAnnoBlock` 与 `threadStatus`（用户批注与待处理状态）；`preview.mjs#screenSkeleton`（状态层 `.screen > .status`、桌面屏 `is-desktop`）。

## 兼容取舍（用户拍板，定稿前必填）

- 屏里嵌着 `<section>`、注释里写着 `</section>` 或有注释掉的旧屏的原型上：`check` 会查出以前漏查的状态层与状态按钮问题（退出码可能从 0 变 1），不再误报缺 `.screen-notes`，注释掉的旧屏不再算一屏；`annotations` 里嵌套之后的 AI 说明所属屏从「本页」变成具体屏名；AI 说明的所属屏名改为解实体、清洗后的文字。经 `serve` / `share` / `import` 写进原型文件的 AI 说明回复快照（`replies[].screen`）也按新口径写入，已有记录不改写 —— 谁在依赖：跑 `check` 判交付、读 `annotations` 输出的 agent 与脚本，以及读原型文件里 `replies[].screen` 的脚本 —— 用户决定：接受 —— 确认于 2026-12-09 —— 拍板人 weidwonder

## 过稿记录

- 2026-12-09｜已定稿｜拍板人 weidwonder｜会话中列出 `screens` 每行内容（序号、屏名、手机/桌面、状态、源文件行、批注数）与 `extract --screen <序号或屏名>`，拍板人回复「可以，快速处理一下」；FR-003 的"纯数字按序号"、FR-004 的出错处理与 `--json` 是 AI 补的细节，随合并汇报交拍板人过目。
- 2026-12-09｜提了意见及落稿情况｜拍板人 weidwonder｜评审门发现切屏修正带来的既有行为变化（`check` 与 `annotations` 在屏内嵌 section 的原型上输出改变，见兼容取舍）与新增的读原型口径（FR-005：逐屏读完全部屏等同于跑过 `extract`），已落稿，待拍板人确认。
- 2026-12-09｜已定稿｜拍板人 weidwonder｜拍板人对兼容取舍（嵌套区块与注释掉旧屏时 `check` / `annotations` 输出改变、回复快照屏名新口径）与 FR-005 新读原型口径回复「接受」。

## 替换清单（本次淘汰了什么）

无。

## 验收标准

- [x] AC-001 一份 3 屏原型（含 1 个桌面屏、1 个多状态屏、1 条用户批注锚在第 2 屏、1 条 AI 说明在第 3 屏）跑 `screens`，输出 3 行，序号、屏名、手机/桌面、状态、起始行、批注数都对 —— 满足：FR-001
- [x] AC-002 同一份跑 `screens --json` 得到可解析的 3 元素数组，字段与上一条一致；空原型输出"没有屏"、JSON 为空数组 —— 满足：FR-001, FR-002
- [x] AC-003 `extract --screen 2` 与 `extract --screen <第 2 屏屏名>` 都只输出第 2 屏的 section，不含其他屏的屏名；起始行号与源文件一致；加 `--with-css` 时多出两个样式区 —— 满足：FR-003
- [x] AC-004 `--screen 0`、`--screen 9`、不存在的屏名、重名屏名都退出码 2，并列出全部屏 —— 满足：FR-004
- [x] AC-005 不带 `--screen` 的 `extract` 既有用例全部照旧通过 —— 满足：FR-005
- [x] AC-006 屏里嵌着 `<section>`、注释里写着 `</section>`、有注释掉的旧屏时，`extract --screen`、`screens`、`check`、`annotations` 都按真实整屏算（不截断、不多出旧屏、AI 说明归到所在屏） —— 满足：FR-003, FR-005
- [x] AC-007 `dw-workflow` 每个读原型的执行点都写出 `preview.mjs screens` 与 `extract <原型文件> --screen` 的调用并要求逐屏读完全部屏，`test/prototype-annotations.test.mjs` 的接线测试守调用 —— 满足：FR-005

## 如何验证

- [x] `node --test test/*.test.mjs`：除座位环境里已知必败的两条 `unreadable：` 用例外全绿。
- [x] **代码评审门**：按 `dw-review-gate` 推轴派子代理评审，P0/P1 修完才算过门。

## 回滚方式

还原 `preview.mjs` 的本次提交即可；原型文件不受影响。
