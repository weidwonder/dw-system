# 初始化：把协作面写入 AGENTS.md（及已存在的 GEMINI.md）

> 首次在某项目唤起 skill、两个入口文件都找不到标记块时执行。只问用户一个问题（协作面），再请他拍板一条合并方式建议，之后固化进标记块。代码事实层 `engineering-context/` 是必备资产，按第 5b 步直接建骨架，不问用户。项目有没有代码图谱由 `SKILL.md` §路由 每次运行时探测，不写进标记块，否则项目一长大这项配置就过期。按 RFC 2119 解释规范词。

## 流程

> 第 1–4 步只读文件、只与用户对话，MUST NOT 落盘。第 5、5a、5b 步的写入与冲突处置 MUST 在过完工作区隔离门、进入 worktree 之后执行（`dw-worktree` 的 `worktree开发纪律.md` §工作区隔离门）：在门前写入口文件会弄脏主工作树，首次唤起就被自己的隔离门拦下；写在主工作树的标记块也不会出现在随后检出的 worktree 里，下次唤起又得重新初始化。写在 worktree 内，配置与冲突处置随任务分支提交、可评审、可回退。
>
> 用户只要求"初始化 / 配一下这个体系"、没有别的任务时，初始化本身就是本次任务，同样建任务分支与 worktree、走完合并门。

1. **检测**：读项目根的 `AGENTS.md`（若项目根已有 `GEMINI.md` 也一并读），查找标记块：
   ```
   <!-- dw-workflow:start -->
   ... collaboration="solo|team" merge-gate="direct|pr" worktree-dir="./.worktrees/" ...
   <!-- dw-workflow:end -->
   ```
   - 任一入口的块内有 `collaboration`：不是初始化。读出字段走路由，按 §幂等规则 收敛入口（必要时同步到另一入口，不主动新建 `GEMINI.md`），不再询问。
   - 入口路由表判为「3.0 之前版本写的块」：也不是初始化，按路由表那一行处置。
   - 两个入口都没有块：继续第 2 步。

2. **冲突扫描**：按 `环境冲突扫描.md` §扫描范围 自动扫描，产出冲突清单（可能为空），不问用户。

3. **探测**（自动完成，不问用户）：

   | 探测什么 | 怎么看 | 用途 |
   |---|---|---|
   | 代码图谱 | `.codegraph/codegraph.db` 是否存在 | 只决定要不要加载 `dw-code-facts` 的 `graph.md`；不写进标记块 |
   | 代码事实层是否已初始化 | `engineering-context/capability-registry.md` 是否存在 | 只决定第 5b 步要不要建骨架 |
   | `merge-gate` 建议值 | 有 git 远端且有 `.github/workflows/` 或等价 CI 配置时建议 `pr`，否则 `direct` | 第 4 步交用户拍板，并说明 `pr` 是每次合并即发布、`direct` 由用户自己发版。字段已缺失时的非交互兜底另见 `dw-worktree` 的 `worktree开发纪律.md` §完成与自动合并门 |
   | 三层真相源缺口 | 按 `dw-doc-governance` 的 `文档治理.md` §三层真相源 看需求、架构、实现是否各有其一，能否从 README 或 `docs/index.md` 两跳以内到达 | 第 6 步报告，不阻断 |

4. **询问**：一次抛全，不一问一答。

   > 1. **这个项目除你之外，还有其他人一起开发吗？**
   >    - 没有，只有我（我 + AI 也算"只有我"）
   >    - 有其他人（同事 / 外包 / 开源协作者）
   > 2. **做完之后怎么并回主干？** 建议「<按第 3 步探测给出的那一项>」，理由一句话（如"检测到远端仓库和 CI 配置，建议走 PR"）：
   >    - **本地直接合并**：门禁全过后在你本机把任务分支合进主分支。
   >    - **推 PR 走平台**：推分支开 PR，评审与 CI 通过后由平台合并。

   两问都用业务语言问，MUST NOT 把 `solo` / `team` / `direct` / `pr` 这些字段值抛给用户认。冲突清单非空时，把逐项的移除、修改或保留建议与这两问同一批抛出。用户答复即决断已定，但删改文件的处置与注入一样等进入 worktree 之后执行；用户级文件也与项目级同批处置，否则初始化一旦中止会留下改了一半的用户配置。

   不问这些：要不要建 `engineering-context`（必备资产，第 5b 步直接建）；有没有代码图谱（第 3 步探测得出）；`worktree-dir`（有默认值，用户主动要求换位置才改）；代码规模或行数（不是任何判据）。

5. **注入**（幂等，在 worktree 内执行）：把 `assets/config-snippets/base.md` 的块内内容与 `assets/config-snippets/collab-<collaboration>.md` 的块内内容按序拼接，用一个标记块包裹，写进 worktree 内项目根的 `AGENTS.md`（Antigravity、Codex、OpenCode、ZCode 等通用入口）；若项目根已存在 `GEMINI.md`（Antigravity 规则入口），一并同步写入，不存在则不主动新建 `GEMINI.md`。属性行填实际值，MUST NOT 留 `solo|team` 这类占位：

   | 字段 | 写什么 |
   |---|---|
   | `collaboration` | 第 4 步问题 1 的答复：`solo` / `team` |
   | `merge-gate` | 第 4 步问题 2 用户拍板的值：`direct` / `pr` |
   | `worktree-dir` | 默认 `./.worktrees/`；用户指定过就写用户给的路径 |

   文件不存在则创建；文件存在而其中没有标记块，就在末尾追加，不动其他内容；已有标记块按 §幂等规则 替换块内内容。写之前先按 §入口是软链接时 判断写入对象。

5a. **写顶部提示块**（与第 5 步同一次落盘）：把 `assets/config-snippets/hint.md` 的块内内容用 `<!-- dw-workflow:hint:start -->` / `<!-- dw-workflow:hint:end -->` 包住，写进入口文件最前面，原内容整体下移、一字不改。它只告诉下一个零上下文 agent 动手前先加载 `dw-workflow`，规则不在提示块里展开。片段读不到时本次不写提示块、不自拟正文，流程继续。

   写进哪些入口，看第 5 步落盘之前项目根的状态：`AGENTS.md` 与 `GEMINI.md` 都在就都写；只有其中一个在就只写它；两个都不在只写 `AGENTS.md`。落盘前仅有 `GEMINI.md` 时，被第 5 步新创建的 `AGENTS.md` 只带标记块；不为写提示块而创建第二个入口文件。两个入口解析到同一实体文件时只写一次。安装器维护已有标记块的项目时用 `install.mjs` 里同一套判据，两边 MUST NOT 各写一套。

5b. **建代码事实层骨架**（幂等，在 worktree 内执行）：第 3 步查到项目根下没有 `engineering-context/capability-registry.md` 时，在 worktree 内的项目根跑：

   ```bash
   ctx init
   ```

   `ctx` 命令不可用时改用 `node <skills 根>/dw-code-facts/scripts/ctx/src/cli.js init`。已存在的文件一律不覆盖，骨架随本次任务分支提交。

   - **MUST NOT 跑 `--minimal`**：卡片目录要从第一天就在，否则第一次补卡的 agent 还要先决定目录放哪，同一个项目会长出两种放法。
   - **MUST NOT 在这一步通读项目代码去填内容**：骨架里只有模板占位、没有真实数据行，这是正常起步状态。卡片在后续干活过程中按 `dw-code-facts` 的规则渐进补齐；没有具体任务当靶子，一次性铺满的卡片做不准，还会把初始化拖成大工程。
   - `capability-registry.md` 已存在时跳过整步，不覆盖，也不因它只有占位行就重建。

6. **报告三层真相源缺口**（报告，不阻断）：一句话说清缺哪层、补它的最小形态是什么（最小形态表见 `dw-doc-governance` 的 `文档治理.md` §三层真相源），然后继续流程；无缺口时一句话带过。MUST NOT 替用户创建 `REQUIREMENTS.md`、`ARCHITECTURE.md`、`docs/index.md` 或 `docs/TODO.md`（TODO 第一次有够格条目时才建，见 `文档治理.md` §TODO 出口），也 MUST NOT 把补齐真相源设成开始开发的前置条件——旧项目补齐需要时间，卡住只会让用户绕开整个流程。

## 幂等规则（重要）

- 只更新标记块内的内容，不重复追加：标记块已存在就替换块内、保留块外一切；不存在才追加新块。
- **两个入口收敛**（与 `install.mjs` 同一套判据，两边 MUST NOT 各写一套）：① 仅有 `AGENTS.md`、无 `GEMINI.md` 时只维护 `AGENTS.md`，MUST NOT 新建 `GEMINI.md`；② 仅有 `GEMINI.md` 带标记块、无 `AGENTS.md` 时新建 `AGENTS.md` 并同步；③ 两者并存时仅一方有块则同步到另一方，两边字段不一致时以 `AGENTS.md` 为准同步到 `GEMINI.md`。同步会改掉另一入口已有的显式 `collaboration` 或 `merge-gate` 值时，MUST 告诉用户被覆盖的是什么，否则他明确配过的设置被静默改掉而不自知：

  > 另外，`GEMINI.md` 里原本写着「<原值的业务语言说法>」，已按 `AGENTS.md` 的声明统一成上面这两项。如果原来那个才是对的，现在说一声，我改回去。

- **顶部提示块**：`<!-- dw-workflow:hint:start -->` 与 `<!-- dw-workflow:hint:end -->` 在一份入口文件里各只出现一次；已存在就原位替换块内正文，不存在才插到文件最前面，落点按 §流程 第 5a 步。提示块与标记块是两个独立的块，提示块不放进标记块里。
- **一份入口里只有一对标记**：`<!-- dw-workflow:start -->` 与 `<!-- dw-workflow:end -->` 各只出现一次。块内又出现一对（通常是把 `collab-*.md` 连标记一起抄了进来）即视为块已损坏，MUST 按 `base.md` 块内内容加 `collab-<collaboration>.md` 块内内容重建整块，字段值沿用能从损坏块读到的部分，读不到的按第 4 步重新确认。只删掉多出来的标记行不够：嵌套发生时，块尾的协作正文可能已在上一次写入时被截断。
- **值非法不猜**：`collaboration` 不是 `solo` / `team`、`merge-gate` 不是 `direct` / `pr` 时，报错中止并列出合法值，不替用户挑。
- 标记用 HTML 注释，不影响 markdown 渲染，机器可以精确定位。

## 入口是软链接时

不少项目让 Antigravity 与 Codex 等工具共用一份指导文件：把 `GEMINI.md` 软链接到 `AGENTS.md`，或反过来，或两者都链到仓库外的共用文件。这是用户的刻意配置，任何写入都 MUST 保留链接。

写之前对两个入口各判断一次是不是链接（`ls -l`、`readlink`、PowerShell 的 `Get-Item … | Select-Object LinkType,Target` 或 harness 的文件工具）：

- 不是链接：按 §幂等规则 直接写。
- 是链接：逐层解析到实体文件，把实体文件当写入对象照常判断替换还是追加。链接本身不删、不改、不换成普通文件，不用先删再建或整文件覆盖的写法。
- 两个入口解析到同一实体文件：只写一次，两个入口都有标记块的要求天然满足。
- 断链（目标或目标所在目录不存在）：停下来问用户，不新建实体文件顶掉链接——这通常说明用户的共用文件被移走了。

## 切换协作面

用户显式要求切换时（如"现在有其他人一起接手了""以后只有我一个人维护"）：

- 把标记块的 `collaboration` 改成新值，块内的协作段换成另一份 `collab-<collaboration>.md` 的块内内容；`base.md` 那段与其余字段不动。只取两行标记之间的正文：两个 `collab-*.md` 各带一对完整标记，整份照抄会在标记块内嵌套一对，此后按首个 start 与首个 end 替换的写入会在嵌套的 end 处截断，静默丢掉协作段。
- 不顺手改 `merge-gate`：合并方式是独立字段，用户没说就不动，确有必要时单独问一句。
- 代码事实层不受切换影响。
