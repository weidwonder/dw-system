---
name: dw-prd
description: "AI 协助产出面向 AI 全自动开发的 PRD。当用户要写/生成 PRD、把需求或想法整理成产品需求文档、做需求立项、把脑子里的功能变更落成可评审的 PRD，或提到'帮我写个 PRD / 生成需求文档 / 把这个需求写成 PRD / 需求文档怎么写 / 梳理需求 / 把需求写清楚'，或用英文说 write a PRD、draft a PRD、product requirements document、requirements doc 时使用。产出专门给人类研发团队阅读、按功能五段式排版并导出 Word（.docx）的人读版 PRD 时改用 dw-prd-human；已有 PRD 且要做技术设计 / Overview / spec / 写代码时不要用本 skill，用 dw-workflow（改 PRD 本身仍用本 skill）。采用批量提问（非一问一答）分批澄清目标/非目标/现状/边界/验收，按变更PRD·轻量Issue·整品PRD 三类模板成稿；涉及用户可见 UI 新增/调整时，必须参考现有 UI 样式并产出独立 HTML 高保真交互原型；定稿落盘后主动询问是否生成纯端到端测试用例清单（默认面向 Agent 区分机器自动与人工测试，可切换面向人版）。产物可直接作为 dw-workflow Step 1 的输入。"
---

# dw-prd

把一段零散需求或一个 Issue 批量澄清后写成结构完备、非目标够硬、验收可判定的 PRD。北极星形状是 brownfield 变更 PRD（`assets/templates/change-prd.md`）。`dw-workflow` 从"已有 PRD"起步，本 skill 负责产出那份面向 AI 开发的 PRD；技术方案、Overview、spec 与代码归 `dw-workflow`，面向人类研发评审与 Word 导出的人读版 PRD 归 `dw-prd-human`，业务口径由用户拍板，本 skill 只给推荐。按 RFC 2119 解释规范词。

## 读取条件

| 什么时候 | 读什么 |
|---|---|
| 每次调用（路由第 2 步） | `references/00-prd生成流程.md`：分流、提问三纪律、4 批提问（A 立项 / B 现状边界 / C 细节 / D 准出）、现状取证、盘问模式、组稿与三道门 |
| 每次调用，按协作面二选一 | `references/collab/solo.md`（无其他人类协作方）或 `references/collab/team.md`（有业务方与评审会） |
| 起草与成稿前 | `references/prd写作纪律.md`（非目标、边界、验收、真相方向、无占位符）、`references/业务语言纪律.md` |
| 组批提问 | `assets/question-bank.md` |
| 批 A 写目标用户卡（变更与整品）、批 C 写 UI Prototype Brief、组稿生成原型 | `references/目标用户与场景扮演.md`：目标用户卡、产品价值类型、领域假设、目标用户的一天、扮演目标用户 |
| 涉及用户可见 UI | `references/UI原型纪律.md`：样式自查、交付形态、自检、插槽契约 |
| 建原型、交过稿、收批注、改稿 | `references/原型批注框架.md` |
| 组稿第 3 步 | `references/prd质量清单.md` |
| 组稿第 5 步复核门 | `references/prd复核纪律.md` |
| 收尾询问后用户同意生成端到端测试用例清单 | `references/端到端测试用例清单.md`：纯端到端红线、面向人/Agent 双版本规范、人机拆分判据、落盘与导出 |

模板在 `assets/templates/`：change-prd（主）/ lite-issue-prd / product-prd / requirements-module / todo / ui-prototype.html / e2e-test-cases-agent / e2e-test-cases-human；`ui-prototype-framework/` 是容器固定实现区的源文件。`scripts/preview.mjs` 是原型工具（init / screen / screens / slot / extract / check / annotations / reply / serve / share / import / wait），跑法 `node <skills 根>/dw-prd/scripts/preview.mjs <子命令>`；`ctx` 随 `dw-code-facts` 分发。

## 路由逻辑（每次调用先做这个）

1. 读项目根 `AGENTS.md`（优先）或 `GEMINI.md`（如存在）里 `<!-- dw-workflow:start -->` … `<!-- dw-workflow:end -->` 标记块的 `collaboration`：取值 solo 或 team 就照用；取值非法时按 solo 出稿，并一句话告知可去 `dw-workflow` 侧修正，不中止；没有这个名字的块时按 solo 出稿，在收尾汇报里一句话说明。本 skill 只读配置，不写标记块、不问用户怎么配、不推动配置迁移，也不从别的名字的块推断协作面——写配置是 `dw-workflow` 与安装器的事，它们写文件才能保证只提示一次。上面两句告知同一次对话里各说一次。
2. 加载生成流程与协作面分册（见读取条件）。现状取证不看协作面与项目大小：`engineering-context/` 登记表有数据时先查卡片，否则读源码，定义在 `00-prd生成流程.md` §批 B → 现状怎么取证。本 skill 只探测项目根有没有 `.codegraph/codegraph.db`，它只决定读源码时怎么定位。
3. 分流选模板（`00-prd生成流程.md` §分流）：单点改动且 Triage 判定问题全否用 lite-issue-prd；brownfield 变更或新功能用 change-prd（默认）；整品用 product-prd，作为唯一真相源落 `docs/` 根，拆子模块用 requirements-module，尚未实现的内容进 todo。同时初判 UI：需求会新增或调整用户可见页面、组件、入口、状态、信息层级或交互路径时加载 `UI原型纪律.md`，把样式依据并入批 B 一起问；拿不准先按涉及 UI 处理，批 A 回复后再否定；纯文案改动豁免。
4. 按 4 批提问推进：一次抛一批，用户答完起草该批章节，每批过退出条件才进下一批；不过的点只追问一次，仍闭不上转「开放问题」。批 A 的一句话结论、做完的标志、非目标，以及变更与整品的目标用户卡与产品价值类型，不转开放问题，转盘问模式。缺口判据取 `question-bank.md` §追问触发 与各批退出条件的并集；§追问触发 的条目带 `[A]` `[B]` `[C]` `[D]` `[组稿]` 标签，另有 `[组稿·复核后]` 子类，在复核门跑完后才勾验。退出条件按 `prd质量清单.md` §完备性 的三类模板矩阵判适用。需求高度模糊时先走盘问模式。
5. 组稿与三道门（`00-prd生成流程.md` §组稿）：拼装 PRD，涉及 UI 时用 `preview.mjs` 生成原型预览副本 → 跑质量清单 → **用户过稿门**：交 PRD 与原型请用户读、逐条处理意见直到定稿，定稿前 MUST NOT 派复核子代理 → **复核门**：加载 `prd复核纪律.md`，派子代理跑自洽轴与冲突轴，P0/P1 每条走三个出口之一 → **落盘确认门**：回述关键取舍、非目标、验收口径、复核交上来的待拍板条目，以及用户定稿后稿子被改了什么，确认后才写文件；复核零发现时退化为一句话告知 → 写入 `docs/spec/`，项目有 `docs/index.md` 时更新索引 → 提示可接 `dw-workflow`，PRD 与原型一并作为 Step 1 输入，并主动询问是否基于定稿内容生成纯端到端测试用例清单（默认推荐面向 Agent 人机双分版，可切换面向人版；同意后读 `references/端到端测试用例清单.md`）。

## 关键纪律（每次都遵守）

- **批量提问，事实自己查**：每批一次抛全，有依赖时分层；能从材料或代码查到的事实不问，只把决策抛给用户；每问尽量附推荐答案，完全无依据时写"无推荐"，用户未回复不算确认。
- **非目标必须硬**：没有非目标的 PRD 不成稿。非目标写当前边界；这次不做、以后想做的写进 `docs/TODO.md` 的〈想做的功能〉（模板 `assets/templates/todo.md`），MUST NOT 塞进非目标，否则"还没做"会被记成"故意不做"并随本 PRD 归档消失。够格判据见 `<skills 根>/dw-doc-governance/references/文档治理.md` §TODO 出口。
- **边界显式、验收可判定、无占位符**：brownfield 写"不改的线上逻辑"；验收不写"提升体验"，用 RFC 2119；交付前 `【】` 清零。
- **真相方向**：现状以代码为准，卡片命中带 cite，现读源码带 `文件:行` 并照抄标注原文；不把意图写成现状；不从 PRD 生成 card 事实（`<skills 根>/dw-code-facts/references/代码事实纪律.md` §9）；补不补卡由 `dw-workflow` 取事实时按 `代码事实纪律.md` §4 判。
- **三道门顺序固定**：用户过稿门 → 复核门 → 落盘确认门。过稿门收用户意图，复核门由子代理查 PRD 自身与现有系统（不由主会话顶替，不因协作面裁剪），落盘确认门处理复核交上来的待拍板冲突；三门互不顶替，定稿与确认的判据在 `00-prd生成流程.md` §组稿 第 4 步与第 6 步。PRD 与原型未经落盘确认门不写进 `docs/`。
- **站在目标用户的位置设计**：变更与整品 PRD 在批 A 定目标用户卡与产品价值类型，领域判断列成假设交用户确认，原型扮演目标用户来画（`目标用户与场景扮演.md`）；复核门同时判业务价值与做不做得出来（`prd复核纪律.md`）。
- **全程只用业务语言**：对话、问题和成稿不要求用户理解程序实现（`业务语言纪律.md`）。
- **UI 变更出 HTML 高保真交互原型**：先自查项目的设计 token、组件库与同类页面，查不到才向用户要材料；单文件、零外链、可离线打开；面向 PM 的解释不画进用户界面（`UI原型纪律.md`）。
- **原型批注框架**：原型 MUST 由 `preview.mjs` 的 `init` / `screen` / `slot` 建出并只填具名插槽（`UI原型纪律.md` §8.1）；元素说明写成 `data-anno` 气泡；用户意见经页面工具栏写进批注块。取批注用 `preview.mjs annotations <原型文件>`，它一次给出用户元素批注、全局反馈、AI 说明与用户回复；处理完用 `preview.mjs reply` 回复。工具整体跑不起来时才直读 `ANNOTATIONS:BEGIN … END` 那一段（`原型批注框架.md`）。
