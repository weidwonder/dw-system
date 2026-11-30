<!-- dw-workflow:start -->
> **本项目采用 dw-workflow**
> (collaboration="solo" merge-gate="direct" worktree-dir="./.worktrees/")
>
> 本块只放每个会话都要知道的规则与指针，判据在后面点名的 skill 里，到那一步加载该 skill。skill 在项目级或全局的 `<skills 根>/<名>/`（路径见 `dw-code-facts`）。按 RFC 2119 解释规范词。
>
> - **路由**：唤起 `dw-workflow` / `dw-prd` 时按本块字段路由，不再问一次。有没有代码图谱索引由 skill 每次运行探测，不写进本块。
> - **两条总纲**（展开在 `dw-workflow` 入口）：一个事实只有一个家，别处只放链接；规范文本有体积上限，超限先搬走、再压缩、最后才抬上限。
> - **任何文件落盘前 MUST 先建独立 worktree**，多仓每仓一个。目录取 `worktree-dir`，换址时更新它。MUST NOT 改主工作树或 stash / reset 用户改动。临时文件放 `.tmp/`，只自动清本任务，见 `dw-worktree` 的 `worktree开发纪律.md` §临时文件清理判据。
> - **分流**：不改变任何可观察行为的微改（错别字、措辞、注释、格式、规则命题不变的文档内部重组）免兼容取舍确认门与 spec 过稿门，其余改动按 Triage 走 Lean 或完整流程（`dw-workflow` 的 `00-流程总纲.md` §微改）。
> - **代码事实**（`dw-code-facts`）：`engineering-context/` 登记表有数据时先用 `ctx`（`ctx find-scenes <关键词>`、`ctx discover "<意图>"`、`ctx get-card <repo> [域]`），否则读源码；每条关键事实附 cite（`路径#符号` + 确认时间）。发现陷阱或跨模块约定时 SHOULD 补卡并随本次分支提交。`ctx` 命令找不到时用 `node <skills 根>/dw-code-facts/scripts/ctx/src/cli.js <命令>`。
> - **bug、回归、异常行为**：改代码前 MUST 先造出能变红的复现回路（`dw-bug-diagnosis`）。
> - **AI MUST NOT 默认向后兼容**：改变既有可观察行为时，spec 定稿前逐条列出送拍板；被取代的旧函数、文件、配置、开关当场删除，保留项带理由与到期日登记进替换清单（`dw-workflow` 的 `确认门.md`、`dw-review-gate` 的 `替换清单.md`）。
> - **spec 定稿后、动手实现前 MUST 过 spec 过稿门**（`dw-workflow` 的 `确认门.md`）：只请拍板人看业务可判定的部分；他没回复不推进；跳过只认他自己说"这次不用看"，且只对本次有效。
> - **改动落盘后（含只改 `docs/`）MUST 过代码评审门**（`dw-review-gate`）：判对象面、推评审轴、派子代理，P0 / P1 修完。够小的改动 MAY 按该 skill 的规则登记积压；未过门也未登记积压时不合并。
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
