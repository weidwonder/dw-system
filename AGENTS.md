<!-- dw-workflow:hint:start -->
> **本项目采用 dw-workflow 开发流程**：接到开发、改代码或写文档的任务，动手前 MUST 先加载 `dw-workflow` skill 并按它的路由走，MUST NOT 凭印象直接开干。本项目的流程字段与常驻规则在本文的 `dw-workflow` 标记块里。
<!-- dw-workflow:hint:end -->

# AGENTS.md

本文件是在本仓库干活的常驻规则。改 skill 文档的细则在 [dw-system/skills/AGENTS.md](dw-system/skills/AGENTS.md)，每条机器闸守什么在 [test/AGENTS.md](test/AGENTS.md)，实现事实在 `engineering-context/` 的卡片里，来历在 [docs/decisions/](docs/decisions/)。按 RFC 2119 解释规范词。

## 这个仓库是什么

一套 AI 辅助开发方法的**分发包**，不是应用。交付四样东西：

- **九个 skill**（`dw-system/skills/`，Antigravity、Codex、OpenCode、ZCode、WorkBuddy 等通用）：`dw-workflow`（总纲、路由、分流、步骤顺序、确认门）、`dw-prd`（面向 AI 开发的 PRD 与 UI 原型）、`dw-prd-human`（面向人类阅读与研发评审的五段式 PRD 与 Word 导出）、`dw-review-gate`（代码评审门）、`dw-doc-governance`（文档放哪、活多久）、`dw-code-facts`（代码事实层与 `ctx`）、`dw-bug-diagnosis`（红回路）、`dw-worktree`（隔离门与合并门）、`dw-prose`（文字怎么写）。
- **`ctx`**：零依赖 Node CLI，查目标项目的 `engineering-context/`，并提供 `ctx gate` 机械闸与 `ctx gc` 只读熵减体检。源码在 `dw-system/skills/dw-code-facts/scripts/ctx/`。
- **`preview.mjs` 与 `export-docx.mjs`**：`dw-prd` 的原型工具（`dw-system/skills/dw-prd/scripts/`）与 `dw-prd-human` 的 Markdown 机检及 Word 导出工具（`dw-system/skills/dw-prd-human/scripts/`）。
- **`install.mjs`**：把上面几样装进目标项目的 `.agents/skills/`，写标记块，迁移旧版残留，可选 `--install-hooks` 写入受管机械闸钩子；带 `--global` 时改装进本机所选工具的全局 skills 目录（默认 `~/.gemini/config/skills/` 与 `~/.codex/skills/`，可用 `--targets` 扩展），不碰任何项目。

没有 build 步骤、没有 lint 配置、没有 npm 运行时依赖：纯 Node.js ESM（≥20）加 markdown。

`orgin/` 与 `orgin.bak/` 是本地参考资料，已被 `.gitignore` 忽略，MUST NOT 推送，MUST NOT 当成交付的一部分。

## 两条总纲

展开在 `dw-system/skills/dw-workflow/SKILL.md` §两条总纲，本仓库自身同样受它约束：

1. **一个事实只有一个家，别处只放链接。** 归属表在同一份入口里。
2. **规范文本有体积上限，超限先搬走、再压缩、最后才抬上限。** 上限数值在 `test/doc-budgets.json`；抬上限 MUST 经拍板人同意并在该清单的 `note` 里写一句理由。

落到日常：

- 写一条规则前先找它的家。家以外只写名字加指针，指针写成「反引号包住的文件名 + § + 小节名」（例：`确认门.md` §spec 过稿门）——`test/cross-reference.test.mjs` 核对目标真实存在。
- 删除或改名一整份含 MUST / SHOULD 的规范文件（skills 树下的 markdown 与本文件），MUST 在 `docs/report/*规范去向清单.md` 里交代去向，`test/rule-destinations.test.mjs` 核对。文件内部的小节删改不登记，命题保没保住由评审门的 skill 原则轴判。
- 压缩文字按 `dw-prose` 的完整命题规则：每条命题留住，来历搬进 `docs/decisions/`。字数变少本身不算改进。

## 常用命令

```bash
# 全部测试。MUST 写通配符：Node ≥22 下 `node --test test/` 会把目录当模块解析
node --test test/*.test.mjs

# 单个测试文件
node --test test/ctx-cli.test.mjs

# 直接运行 ctx（无需安装）
node dw-system/skills/dw-code-facts/scripts/ctx/src/cli.js <命令>

# 用当前工作区的 skill 装进某个目标项目（开发与测试用）
./install.mjs <目标项目目录> --source-dir=. --dry-run   # 预演，不落盘
./install.mjs <目标项目目录> --source-dir=.

# 从发布源安装。MUST 写 git+https：`github:` 简写走 tarball，Windows 上新版 npm 会 404
npx --yes git+https://github.com/weidwonder/dw-system.git <目标项目目录>

# 装到本机用户级目录，所有项目共用（不接目标目录；可加 --targets=all 等）
npx --yes git+https://github.com/weidwonder/dw-system.git --global
```

## 目录

```
install.mjs / install.cmd   安装器与 Windows 入口
dw-system/
  VERSION                   当前版本；安装器默认按它取同名 tag
  migrations/<版本>.md      升级到该版本的迁移指南，安装器升级时打印
  skills/<skill>/           SKILL.md + references/ + assets/ + scripts/
test/                       机器闸与安装器、ctx、preview、export-docx 的测试；不随 skill 分发
docs/                       本仓库自己的需求真相源、TODO、spec / plan / report、决策记录
engineering-context/        本仓库自己的代码事实层
```

## 改动规则

- **本仓库用自己的流程**。任何落盘前先建 worktree，门前例外见 `dw-worktree` 的 `worktree开发纪律.md` §工作区隔离门。改动范围不含可执行代码文件时 PRD 即 spec，含可执行代码的部分照常写 spec。编码完成过代码评审门。字段见文末标记块。
- **改 skill 文档前 MUST 加载 `skill-principle` 与 `dw-prose`**，并读 `dw-system/skills/AGENTS.md`。
- **新增或改动机器闸前读 `test/AGENTS.md`**。每条新闸 MUST 做反向自检：植入一个它该拦的样本确认判红，撤掉确认转绿。
- **伴生 skill（`agentic-principle`、`skill-principle`）与 `codegraph` 是外部资产**，MUST NOT 把它们的内容搬进本仓库；本仓库只负责安装、接线与点名加载。
- **旧名字**（`ai-dev-system`、`ai-dev-workflow`、`ai-prd`）只许出现在 `install.mjs` 的 `LEGACY` 表、迁移指南、CHANGELOG 既有条目与历史文档里；skills 树里只许一处——`dw-workflow/SKILL.md` 路由表里识别 3.0 之前安装的那一行（`test/installer-legacy-upgrade.test.mjs` 守）。移除这项兼容时删那一行与 `LEGACY` 表即可。
- **历史文档不回改**：`docs/spec`、`docs/plan`、`docs/report` 的存量文档、`dw-system/migrations/` 既有指南、`CHANGELOG.md` 既有条目，记录的是当时的事实。口径失准的按 `dw-doc-governance` 归档，MUST NOT 改写成现在的说法。
- **兼容取舍每次由拍板人定**，AI MUST NOT 默认向后兼容，也 MUST NOT 默认不兼容。
- **跨平台**：安装器与三个 CLI 在 macOS、Linux、Windows 上都要能跑。路径比较前统一成正斜杠；MUST NOT 依赖 shell 特性；符号链接只读链接字符串、不解引用后再删除。
- **零依赖**：`ctx`、`preview.mjs`、`export-docx.mjs`、`install.mjs` MUST NOT 引入第三方 npm 依赖。
- **写方案与写代码守 YAGNI / KISS / DRY / LoD**（`dw-system/skills/dw-workflow/references/实现纪律.md` §设计原则）：没有需求对应的抽象、开关、配置项不写；三个 CLI 与安装器尤其如此。
- **`ctx --help` 的首行是安装器的归属判据**：安装器靠签名串 `Engineering Context CLI` 认 PATH 上那个 `ctx` 是不是本体系的。改首行 MUST 同改 `install.mjs` 的 `CTX.signature`。
- **本仓库的改动大多落在〈禁止积压清单〉里**（流程与门禁判据、标记块字段、CLI 参数）：这类改动 MUST 当场跑完整评审门，MUST NOT 走积压通路。

## 版本与发布

- 版本号在 `dw-system/VERSION`，支持标准 SemVer 2.0（`x.y.z` 与 `x.y.z-<prerelease>`）。有 `不兼容` 条目升主版本，否则有 `新增` / `变更` 升次版本，否则升修订号。
- 每次合并在 `CHANGELOG.md` 的 `## 未发布` 下至少写一条，分类取 `不兼容` / `新增` / `变更` / `修复` / `内部`。
- 需要用户手动动作的版本 MUST 带 `dw-system/migrations/<版本>.md`，≤45 行——安装器会整篇打印。不需要手动动作的版本不建指南。
- `VERSION` MUST NOT 低于 `migrations/` 里最高的那份指南，否则那份指南永远不会被打印。安装器默认按 `v<VERSION>` 取 tag，tag 没推时告警并回退 `main`；`package.json` 的 `files` MUST 带 `dw-system/VERSION`。
- 本仓库合并方式为 `direct`，发版是拍板人的动作：改 `## 未发布` 的标题、打 tag `v<版本>`。AI MUST NOT 自行定版本号或打 tag，除非拍板人在本次任务里明确要求。（`pr` 项目合并即发版，见 `dw-worktree`。）

<!-- dw-workflow:start -->
> **本项目采用 dw-workflow**
> (collaboration="solo" merge-gate="direct" worktree-dir="./.worktrees/")
>
> 本块只放每个会话都要知道的规则与指针，判据在后面点名的 skill 里，到那一步加载该 skill。skill 在项目级或全局的 `<skills 根>/<名>/`（路径见 `dw-code-facts`）。按 RFC 2119 解释规范词。
>
> - **路由**：唤起 `dw-workflow` / `dw-prd` 时按本块字段路由，不再问一次。有没有代码图谱索引由 skill 每次运行探测，不写进本块。
> - **两条总纲**（展开在 `dw-workflow` 入口）：一个事实只有一个家，别处只放链接；规范文本有体积上限，超限先搬走、再压缩、最后才抬上限。
> - **任何文件落盘前 MUST 先建独立 worktree**，多仓每仓一个。目录取 `worktree-dir`，换址时更新它。MUST NOT 改主工作树或 stash / reset 用户改动。临时文件放 `.tmp/`，只自动清本任务，见 `dw-worktree` 的 `worktree开发纪律.md` §临时文件清理判据。
> - **分流**：不改变任何可观察行为的微改免兼容门与过稿门；满足 `路径-lean.md` §可逆快车道（先跑后审） 全部条件（未碰大架构、不改既有行为、完全可逆、有自动验证）的 Lean 改动走可逆快车道（先跑通再交结果验收卡）；其余走标准 Lean 或完整流程（`dw-workflow` 的 `00-流程总纲.md` §Step 0、`路径-lean.md`）。
> - **代码事实与机械闸**（`dw-code-facts`）：`engineering-context/` 登记表有数据时先用 `ctx`（`ctx find-scenes`、`ctx discover`、`ctx get-card`），否则读源码；每条事实附 cite；发现陷阱或跨模块约定时 SHOULD 补卡并随分支提交。提交前跑 `ctx gate` 做机械校验，定期跑 `ctx gc` 做只读熵减体检。`ctx` 找不到用 `node <skills 根>/dw-code-facts/scripts/ctx/src/cli.js <命令>`。
> - **bug、回归、异常行为**：改代码前 MUST 先造出能变红的复现回路（`dw-bug-diagnosis`）。
> - **AI MUST NOT 默认向后兼容**：改变既有可观察行为时，spec 定稿前逐条列出送拍板；被取代的旧函数、文件、配置、开关当场删除，保留项带理由与到期日登记进替换清单（`dw-workflow` 的 `确认门.md`、`dw-review-gate` 的 `替换清单.md`）。
> - **spec 过稿门**（`dw-workflow` 的 `确认门.md`）：完整流程与标准 Lean 动手前、可逆快车道合并前 MUST 过本门，只摆决策摘要卡（快车道为结果验收卡）；拍板人未回复不推进或合并；跳过只认他显式表态且仅限本次。
> - **改动落盘后（含只改 `docs/`）MUST 过代码评审门**（`dw-review-gate`）：判对象面、推评审轴、派子代理（高危代码按需并跑异构对抗复核），P0 / P1 修完。够小的改动 MAY 按该 skill 的规则登记积压；未过门也未登记积压时不合并。
> - **写方案与写代码守 YAGNI / KISS / DRY / LoD**（`dw-workflow` 的 `实现纪律.md` §设计原则）：没有需求对应的抽象、开关、配置项不写。
> - **纯 skill 改动**（范围不含可执行代码文件）：PRD 即 spec，动手前加载 `skill-principle`（`dw-workflow` 的 `纯skill改动.md`）。
> - **文档**（`dw-doc-governance`）：spec 进 `docs/spec/`，plan 进 `docs/plan/`，report 进 `docs/report/`，决策记录进 `docs/decisions/`；新建文档 frontmatter 带 `lifecycle: active` 与 `authority_refs`；`docs/index.md` 只放现行口径。需求真相源只写已实现的现状，还没做的去 `docs/TODO.md`。
> - **写或精简规范文本、注释、卡片、提示词**：按 `dw-prose`，只写现状，来历进决策记录。
> - **每次合并 MUST 在仓库根 `CHANGELOG.md` 的 `## 未发布` 下至少写一条**，在评审门之前写好；分类是闭集 `不兼容` / `新增` / `变更` / `修复` / `内部`，对外不可见的写 `内部`（`dw-code-facts`）。升级上游前先读 `engineering-context/dependencies/` 下它的依赖声明。合并方式为 `direct` 时 AI MUST NOT 替拍板人定版本号或打 tag；为 `pr` 时合并即发版。
> - **合并方式只读本块 `merge-gate`**（`dw-worktree`）：`direct` 是全部门禁通过后本地非快进合并并收尾；`pr` 是过评审门后开 PR，平台放行后才合并，平台未放行时不改用本地直合。合并失败保留 worktree，不强推，不绕过保护分支。
> - **真实数据**固化进项目既有测试目录，没有则 `tests/fixtures/<场景名>/`，凭证进同级 `secrets/` 并 gitignore、脱敏副本入库；未覆盖的重要场景挂账到 `docs/report/测试场景覆盖度.md`；长链路要有断言中间结果的端到端用例（`dw-workflow` 的 `测试资产纪律.md`）。
> - **Agentic 应用**（命中任一即是：模型自主规划、直接调工具、未过确定性闸门就改状态、记忆跨会话影响决策）加载 `agentic-principle`；新建或改动 skill 加载 `skill-principle`。两者是伴生 skill。
> - **与用户只用业务语言**：大架构交用户确认，模块内设计只问业务问题，详细程序设计不要求用户确认（`dw-workflow` 的 `用户沟通纪律.md`）。
> - 本项目没有其他人类协作方：不向不存在的 owner 求证，不开评审会，不因等第三方确认而挂起任务。需要第二意见时派子代理。
> - **兼容取舍与 spec 过稿由你（开发者本人）拍板**：这两处是允许因等你而挂起的流程内点，AI 不代拍；合并方式为 `pr` 时，PR 审批人也是你，AI 把 PR 链接与各轴报告结论交你过目放行，CI 失败修复后重推，不改用本地直合。
<!-- dw-workflow:end -->
