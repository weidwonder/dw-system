---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-26'
authority_refs:
  - 'dw-workflow 6.0 决策摘要卡过稿口径与可逆快车道（先跑后审）分流规则'
  - 'dw-review-gate 异构跨模型对抗复核机制（厂商中立、不裁剪既有轴）'
  - 'ctx gate 零依赖确定性机械闸与 ctx gc 持续熵减体检命令契约'
  - 'engineering-context/runtime-env.md 运行态测试环境声明与运行态自闭环校验规则'
  - '核心模块定向属性测试、变异测试与 tests/holdout 只读盲测保护契约'
  - 'install.mjs 与 VERSION 的 SemVer 2.0 预发布版本支持及可选 --install-hooks 安装契约'
---

# dw-system 技术 Spec — 6.0-alpha 范式升级

> 本规格定义 dw-system 6.0-alpha 的完整工程契约，涵盖流程瘦身与结果过稿、跨模型对抗评审、确定性机械闸与熵减体检、本地与远程运行态自闭环、核心模块深度质量验证，以及 SemVer 预发布版本支持。

## 0. 阅读导引

- **一句话目的**：把 dw-system 从重文档串行规程升级为“轻过稿 + 确定性机械闸 + 异构对抗评审 + 运行态自闭环 + 持续熵减”的新一代 AI 工程范式，并发布 6.0-alpha。
- **端到端场景**：
  1. **中小可逆需求**：开发者提出不改对外契约、完全可逆的小功能。AI 过隔离门建 worktree，直接走 Lean 可逆快车道完成编码、跑通 `ctx gate` 与自动验证、过评审门，最后用一张 ≤20 行结果验收卡交拍板人一次性确认合并，免去编码前挂起审大段 spec。
  2. **高风险核心改动**：开发者改动状态机或权限模块。AI 按完整流程产出技术 spec，但在过稿门只向拍板人展示 ≤20 行决策摘要卡；实现阶段先做定向属性/变异验证与运行态自闭环（按 `runtime-env.md` 连接本机或远程测试环境）；评审门并跑常规轴子代理与异构跨模型对抗评审员，逐条核验后清零 P0/P1。
  3. **日常机械防护与定期熵减**：安装器通过 `--install-hooks` 为目标项目挂接 `.githooks/pre-commit` 与 Harness 薄钩子调用 `ctx gate`，在改写主工作树、篡改 `tests/holdout/`、提交 `.tmp/` 或硬编码本机路径时毫秒级拦停；平时随时运行 `ctx gc` 扫描重复核心函数、超大文件、失准卡片、空壳探针集与过期替换清单，输出 Top N 微型重构清单。
  4. **升级至 6.0-alpha**：安装器正确识别 SemVer 预发布版本号（如 `6.0.0-alpha.1`），从 `5.1.0` 升级时高亮打印 ≤45 行迁移指南并写入版本戳。
- **核心流程图**：
  ```mermaid
  flowchart TD
    A[路由与隔离门: 建 worktree] --> B[Step 0 Triage 分流]
    B -->|微改| C[直接实现 + ctx gate + 验证 + 评审/积压]
    B -->|Lean 可逆快车道| D[精简 spec + 实现 + 运行态/核心验证 + ctx gate + 评审门]
    D --> E[合并前: ≤20行结果验收卡交拍板人定稿]
    B -->|标准 Lean / 完整流程| F[写 spec + 编码前: ≤20行决策摘要卡过稿]
    F --> G[实现 + 运行态自闭环 + 定向PBT/变异 + ctx gate]
    G --> H[代码评审门: 常规轴并集 + 异构跨模型对抗复核]
    E --> I[完成与自动合并门]
    H --> I
    C --> I
  ```
- **决策表**：
  | 场景 / 条件 | 判定 | 走向 | 结果 |
  |---|---|---|---|
  | Triage 全否 + 不改既有行为 + 完全可逆 + 有自动验证回路 | 命中可逆快车道 | 免编码前挂起，先跑通验证与评审门，合并前用结果验收卡过稿 | 两轮打扰缩为一轮，未获确认仍不合并 |
  | 改变既有可观察行为，或不可逆，或 Triage 任一为是 | 标准 Lean / 完整流程 | 编码前过兼容取舍门 + ≤20 行决策摘要卡过稿门 | 拍板人只看重点、零信息墙 |
  | 命中 P 面且属完整流程或核心高危逻辑，本机有异构只读 CLI | 启用跨模型对抗复核 | 并行派发常规轴 + 1 名异构对抗评审员，汇总核验真伪 | 打破单模型盲区，降级不阻断 |
  | `ctx gate` 检出主分支直改 / 擅改 `tests/holdout/` / 跟踪 `.tmp` 或 `secrets` | error 级违规 | 退出码 1 并逐条指明违规路径与修法 | 机械拦截，无需靠 LLM 自觉 |
  | `engineering-context/runtime-env.md` 已填真实环境且改动涉 UI/运行态 | 启用运行态自闭环 | 同步/启动到指定本机或远程环境，走主路径查日志/控制台并自修 | 消除人工充当 QA 传话筒 |

## 1. 范围

- **本仓库做什么**：
  1. 升级 `dw-workflow` 规范与模板：引入 ≤20 行决策摘要卡、Lean 可逆快车道（先跑后审）、运行态自验证闭环规则、核心模块定向 PBT/变异测试与 `tests/holdout/` 盲测规范。
  2. 升级 `dw-review-gate` 规范与模板：新增厂商中立的异构跨模型对抗复核机制，并强化“机械问题/GC 发现二次出现转机器闸或卡片陷阱”的复利收口规则。
  3. 扩展 `ctx` CLI（零第三方依赖）：新增 `ctx gate`（确定性机械闸，支持 `--staged` / `--strict` / `--hook-stdin` / `--json`）与 `ctx gc`（纯只读熵减体检，支持 `--top` / `--file-budget` / `--stale-days` / `--json`）；在 `ctx init` 完整骨架新增 `engineering-context/runtime-env.md`（`--minimal` 行为不变）。
  4. 升级 `install.mjs`：支持 SemVer 2.0 预发布版本号解析/比较/迁移区间筛选；新增可选 `--install-hooks` 为目标项目安装受管 `.githooks/pre-commit` 与 Antigravity `.agents/hooks.json` 薄适配（不覆写用户自写钩子）。
  5. 新增对应机器闸测试并做反向自检，同步更新 `docs/REQUIREMENTS.md`、`docs/index.md`、`engineering-context/` 卡片、`README*.md`、`INSTALL*.md`、`CHANGELOG.md`、`dw-system/VERSION` 与 `dw-system/migrations/` 迁移指南。
- **不做什么**：
  1. 不新增第 10 个 skill 目录（现有 9 个 skill 职责边界保持稳定，遵守 `test/cards-mandatory.test.mjs` 的 skill 集合契约）。
  2. 不引入任何第三方 npm 运行时或开发依赖（保持纯 Node.js ≥20 ESM 零依赖）。
  3. 不在 `dw-review-gate` 或任何规范中写死具体厂商或模型名称（遵守 `test/object-surface.test.mjs`）。
  4. 不对历史归档文档、既有迁移指南和 `CHANGELOG.md` 既有条目回改措辞。
  5. 不自动向目标项目强行覆盖已有的 `.githooks/` 或 `core.hooksPath`，也不把 PBT / 变异测试强加到普通 CRUD/文案改动。
- **既有系统清单**：

| 既有模块 / 机制 | 从哪知道它的（cite 或 `文件:行`） | 本次可能怎么碰到 | 卡片补了吗 |
|---|---|---|---|
| `dw-workflow` 流程总纲、Lean 路径、确认门、实现/测试/沟通纪律与模板 | `engineering-context/cards/dw-system/skill文档.md`；`dw-system/skills/dw-workflow/references/00-流程总纲.md:1-135`、`确认门.md:1-66`、`路径-lean.md:1-61`、`测试资产纪律.md:1-109`、`实现纪律.md:1-33` | 升级过稿门为决策摘要卡、新增可逆快车道、接入运行态自闭环与核心模块深度验证 | 已有卡片，准出时刷新 |
| `dw-workflow` 标记块注入片段 | `dw-system/skills/dw-workflow/assets/config-snippets/base.md:1-25` | 精简并补充 `ctx gate` 与快车道/摘要卡指针，严守 `test/doc-budgets.json` 5500 字节上限 | 已有卡片 |
| `dw-review-gate` 评审门禁、评审轴、子代理模板、评审处置 | `dw-system/skills/dw-review-gate/references/评审门禁.md:1-86`、`评审轴.md:1-18`、`子代理模板.md:1-125`、`评审处置.md` | 新增异构跨模型对抗复核机制与复利收口条款，不改三类对象面闭集 | 已有卡片，准出时刷新 |
| `ctx` CLI 路由与骨架初始化 | `engineering-context/cards/dw-system/ctx命令行.md`；`dw-system/skills/dw-code-facts/scripts/ctx/src/cli.js:1-409`、`commands.js:1-526` | 新增 `gate` / `gc` 子命令路由；`initScaffold` 完整骨架增 `runtime-env.md`（不改 `--minimal` 与 `--help` 首行签名） | 已有卡片，准出时刷新 `ctx体检与门禁.md` 与 `ctx命令行.md` |
| `ctx` 卡片体检与防腐门禁 | `engineering-context/cards/dw-system/ctx体检与门禁.md`；`dw-system/skills/dw-code-facts/scripts/ctx/src/lint.js`、`probe.js` | `gate.js` 与 `gc.js` 复用 `compareWithBaseline` 与 `loadProbes` 能力，不重复写解析器 | 已有卡片，准出时刷新 |
| `install.mjs` 版本解析、迁移收集与目标写入 | `engineering-context/cards/dw-system/安装主干.md`；`install.mjs:731-761` | 升级 `readVersionFile`/`cmpVersion`/`collectMigrations` 支持 SemVer 预发布；新增 `--install-hooks` 受管钩子写入 | 已有卡片，准出时刷新 |
| 机器闸与测试套件 | `test/AGENTS.md`；`test/installer-migration.test.mjs`、`gate-sync.test.mjs`、`counter-word.test.mjs`、`object-surface.test.mjs`、`single-home.test.mjs`、`doc-budgets.test.mjs`、`template-contract.test.mjs` | 升级 `installer-migration.test.mjs` 支持 SemVer 预发布；新增 `ctx-gate-gc.test.mjs`、`installer-hooks.test.mjs` 与 `v6-paradigm-contracts.test.mjs` | 不补（测试非产品能力） |

### 1.1 功能需求

| 编号 | 需求 |
|---|---|
| FR-001 | `dw-workflow` 过稿门与模板 MUST 规定向拍板人摆出的确认材料为 **≤20 行决策摘要卡**（固定含改前→改后、明确不做、风险与兼容取舍、核心验收场景四块），详细技术设计与可执行规约保留在 spec 正文或代码骨架中，不再强迫拍板人阅读长文。 |
| FR-002 | `dw-workflow` Lean 路径 MUST 区分「标准 Lean」与「可逆快车道（先跑后审）」：满足 Triage 判定问题全否、不改变既有可观察行为（兼容取舍为空）、完全可逆且存在自动验证回路时，免编码前挂起，直接在独立 worktree 完成实现、自动验证、`ctx gate` 与评审门，合并前以 ≤20 行结果验收卡经拍板人定稿并留痕后自动合并；任一条件不满足则走标准 Lean。 |
| FR-003 | `dw-review-gate` MUST 在不改动三类对象面闭集、不裁剪既有轴、不写死厂商型号的前提下，新增**异构跨模型对抗复核**机制：命中 P 面且属完整流程、高风险核心逻辑或拍板人要求时，SHOULD 并行派发 1 名异构只读对抗评审员（通过 `runtime-env.md`、环境变量 `DW_CROSS_REVIEW_CMD` 或本机可用异构只读 CLI 发现），主会话去重并逐条核验源码后处置；无可用异构运行器时显式标注并降级不阻断。 |
| FR-004 | `ctx` CLI MUST 新增零依赖子命令 `ctx gate [--staged] [--strict] [--hook-stdin] [--file-budget N] [--json] [--dir <ctx目录>]`，以确定性方式检查主分支工作树直改、`tests/holdout/` 未授权修改、`.tmp/` 与 `**/secrets/` 被 Git 跟踪/暂存、`CHANGELOG.md` 结构、入口文件硬编码本机绝对路径、`lint-cards` 新增违规、孤儿 `active` 文档及超大源码文件警戒；存在 error 级违规退出 1，支持 `--hook-stdin` 作为 Harness `PreToolUse` 薄钩子直接拦截违规写盘。 |
| FR-005 | `install.mjs` MUST 新增可选参数 `--install-hooks`（与 `--global` 互斥），用于在目标项目幂等安装受管 `.githooks/pre-commit`（调用 `ctx gate --staged`，缺全局 `ctx` 时回退本仓 skill 脚本）与 `.agents/hooks.json`（调用 `ctx gate --hook-stdin`）；目标文件已有用户自写内容且不含 `dw-system` 标记时 MUST 拒绝覆写并提示手动接入，`--dry-run` 零落盘。 |
| FR-006 | `ctx` CLI MUST 新增纯只读熵减体检命令 `ctx gc [--top N] [--file-budget N] [--stale-days N] [--json] [--dir <ctx目录>]`，扫描并按严重度排序输出 6 类熵增信号（重复核心函数定义、超大源码文件、卡片违规与 `NO-PROBE` 空壳探针集、过期或无到期日的替换清单保留项、文档索引与生命周期漂移、入口文件硬编码路径与残留双入口），始终只读退出 0；同步在规范中落地复利收口原则（同类问题二次出现或 GC 发现的漂移补卡片陷阱或机器闸）。 |
| FR-007 | `dw-code-facts` MUST 提供 `assets/context-layer/runtime-env.md` 模板并随 `ctx init` 完整骨架生成（`--minimal` 行为不变，全占位态视为未配置不阻断），声明本地或远程测试环境（访问地址、部署/同步命令、CDP/浏览器观测入口、服务端日志查询命令、凭据路径与安全边界）；`dw-workflow` MUST 在实现与测试阶段接入「运行态自验证闭环」规则。 |
| FR-008 | `dw-workflow` `测试资产纪律.md` 与 `步骤-8-10-测试.md` MUST 新增核心模块深度验证规范：对金融/金额计算、权限与签名校验、解析器、状态机与调度算法类改动，SHOULD 定向补充属性测试（PBT）或轻量变异验证；支持 `tests/holdout/` 只读盲测目录存放高价值验收用例，编码期禁改（由 `ctx gate` 机械拦截，仅拍板人授权设 `DW_ALLOW_HOLDOUT_EDIT=1` 放行）。 |
| FR-009 | `install.mjs` 与 `test/installer-migration.test.mjs` MUST 升级支持 SemVer 2.0 预发布版本（`x.y.z` 与 `x.y.z-<prerelease>`，严格按 SemVer 2.0 优先级比较与迁移筛选），并在完成全部门禁后按拍板人确认的 6.0 alpha 版本号更新 `dw-system/VERSION`、配套 ≤45 行迁移指南与 `CHANGELOG.md`。 |

## 2. 数据模型 / 数据结构

### 2.1 `ctx gate` JSON 输出契约
```ts
interface GateFinding {
  rule: 'worktree-gate' | 'holdout-guard' | 'tmp-leak' | 'changelog-check' | 'entry-hygiene' | 'cards-lint' | 'doc-index' | 'file-budget';
  severity: 'error' | 'warning';
  target: string;        // 相对仓库根的正斜杠路径或分支名
  message: string;       // 含违反的规则与修复动作
}
interface GateReport {
  ok: boolean;           // errorCount === 0 && (!strict || warningCount === 0)
  mode: 'repo' | 'staged' | 'hook-stdin';
  branch: string | null;
  errorCount: number;
  warningCount: number;
  findings: GateFinding[];
}
```
- `--hook-stdin` 模式解析标准输入 JSON（兼容 `{ tool_name, tool_input: { path|file_path|TargetFile|command } }` 或 `{ path }` 等常见 Harness 负载）：拦截时 stdout 输出 `{"decision":"block","reason":"..."}` 并退出 1，放行时输出 `{"decision":"allow"}` 并退出 0。非 JSON 或空输入时安全退化为允许（不阻断未知格式，stderr 给出简短诊断）。

### 2.2 `ctx gc` JSON 输出契约
> 覆盖 6 大类慢性熵增信号，JSON 中 `category` 细分为 7 个枚举键（卡片健康拆为 `cards-health` 与 `probe-empty`）。
```ts
interface GcItem {
  category: 'duplicate-fn' | 'oversized-file' | 'cards-health' | 'probe-empty' | 'expired-ledger' | 'doc-drift' | 'entry-hygiene';
  severity: 'high' | 'medium' | 'low';
  target: string;
  summary: string;
  suggestion: string;
}
interface GcReport {
  projectRoot: string;
  scannedAt: string;     // YYYY-MM-DD
  summary: Record<GcItem['category'], number>;
  totalItems: number;
  items: GcItem[];       // 按 severity (high > medium > low) 排序并按 --top 截断
}
```

### 2.3 SemVer 2.0 预发布版本模型（`install.mjs`）
- 合法版本正则：`^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$`（拒绝纯数字段前导零）
- 比较规则（`cmpVersion(a, b)`）：
  1. 先依次用 `BigInt` 比较 `major`、`minor`、`patch` 整数（避免超 `Number.MAX_SAFE_INTEGER` 失真）；
  2. 主次补丁相同时：无预发布段 > 有预发布段（如 `6.0.0 > 6.0.0-alpha.1`）；
  3. 均有预发布段时：按 `.` 逐段比较，纯数字段按数值比、含字母段按 ASCII 字典序比、纯数字段优先级低于非数字段、前面全相等时短者小于长者。

## 3. 接口契约

| 接口 | 入参 | 出参 | 调用方 | 版本 |
|---|---|---|---|---|
| `ctx gate` | `[--staged] [--strict] [--hook-stdin] [--file-budget N] [--json] [--dir <ctx目录>]` | 人读清单或 `GateReport` JSON；exit 0/1/2 | 开发者、Git pre-commit、Harness Hooks、AI Agent | 6.0 |
| `ctx gc` | `[--top N] [--file-budget N] [--stale-days N] [--json] [--dir <ctx目录>]` | 人读 Top N 清单或 `GcReport` JSON；exit 0/2 | 开发者、定期巡检 Agent | 6.0 |
| `ctx init` | `[--minimal] [--dir <目标目录>]` | 完整骨架新增 `runtime-env.md`；`--minimal` 保持仅 2 个文件 | 初始化流程、开发者 | 6.0 |
| `install.mjs` | 新增 `--install-hooks`（与 `--global` 互斥） | 受管写入 `.githooks/pre-commit` 与 `.agents/hooks.json`；已有未受管文件不覆盖 | 开发者、CI | 6.0 |

## 4. 核心逻辑 / 流程

1. **`ctx/src/gate.js`**：
   - `resolveProjectRoot(ctxDir)` 取 `ctxDir` 的父目录（若无 `--dir` 则取 `process.cwd()`），全部路径比较前统一转正斜杠。
   - **Git 状态读取**：调用 `git rev-parse --is-inside-work-tree`；非 Git 目录时跳过依赖 Git 的规则（`worktree-gate`、`holdout-guard`、`tmp-leak`）并在 report 中记 `branch: null`，不崩溃；在 Git 目录中读取当前分支、`git status --porcelain`（或 `--staged` 时 `git diff --cached --name-only`）与 `git ls-files`。
   - **`worktree-gate` 判定**：仅当当前分支为 `main` / `master`（且不是 `git rev-parse --git-common-dir` 显示的独立 linked worktree，或者处于主工作树且在默认主分支上）并且改动列表含 `.tmp/` 之外的路径时，记 `error`。
   - **`holdout-guard` 判定**：若改动路径匹配 `(?:^|/)tests?/holdout/` 且 `process.env.DW_ALLOW_HOLDOUT_EDIT !== '1'`，记 `error`（`--hook-stdin` 模式下同样检查目标文件路径，匹配即 `block`）。
   - **`tmp-leak` 判定**：`git ls-files` 或 `--staged` 列表中命中 `(?:^|/)\.tmp/` 或 `(?:^|/)secrets/`（不含 `secrets.example/`），记 `error`。
   - **`cards-lint` 复用**：若 `ctxDir` 存在且含卡片，直接调用 `compareWithBaseline(ctxDir)`；仅新增违规（`fresh.length > 0`）记 `error`（基线损坏记 `error`），不重复写卡片解析器。
   - **`doc-index` / `file-budget` / `entry-hygiene` / `changelog-check`**：均在 300ms 级别内完成，其中 `entry-hygiene` 排除代码围栏与文档说明示例行（避免误伤 `dw-system` 自身说明文档里的 `D:/...` 示例，或仅检测入口文件中的真实路径引用）；`doc-index` 检测 `docs/spec|plan|report` 中 `lifecycle: active` 但未出现在 `docs/index.md` 或 `docs/index-archive.md` 的孤儿文档。
2. **`ctx/src/gc.js`**：
   - 遍历 `src/`、`packages/`、`apps/` 等源码目录（排除 `node_modules` / `.git` / `.worktrees` / `target` / `dist` / `out` / `.tmp` 及测试文件），按正斜杠路径记录同名顶级函数定义（JS/TS `function foo(`、Rust `fn foo(`、Python `def foo(`，过滤长度 `< 6` 及常见通用名 `main`/`setup`/`render`/`init`/`parse`/`format` 等高噪词）与超 `fileBudget` 文件。
   - 复用 `compareWithBaseline(ctxDir)` 与 `loadProbes(ctxDir)` 检查卡片健康度与 `NO-PROBE` 空壳（`probes.length === 0` 且 `probe-set.md` 存在）。
   - 扫描 `docs/spec/` 与 `docs/plan/` 中的 `## ... 替换清单` 表格：仅筛选处置/理由列明确标「保留」且到期日 `<= today` 或缺到期日的条目，跳过已核销/已删除/模板占位行。
   - 扫描 `docs/spec|plan|report` 的 frontmatter，识别孤儿 `active`、`active` 却在 `index-archive.md`、以及 `last_confirmed` 超 `--stale-days` 天未复核的文档。
   - 汇总全部项，按 `high > medium > low` 排序并截断至 `--top`（默认 15）。
3. **`install.mjs` 钩子安装与 SemVer 预发布升级**：
   - `parseVersion(v)` 与 `cmpVersion(a, b)` 替换原纯数字三段式比较；`collectMigrations` 正则同步升级为 `^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?\.md$`。
   - `--install-hooks`：
     - 受管标记：`# dw-system:hook:managed`（shell hook）与 `"managedBy": "dw-system"`（`.agents/hooks.json`）。
     - 写入 `.githooks/pre-commit`（`chmod 0o755`，跨平台兼容 POSIX shell，优先调用本项目或 linked worktree 对应主工作树的 `node .agents/skills/dw-code-facts/scripts/ctx/src/cli.js gate --staged`，不可用时回退全局 `ctx gate --staged`）与 `.agents/hooks.json`（跨平台 Node 命令解析本地或主工作树 `cli.js` 并调用 `gate --hook-stdin`，不可用时回退全局 `ctx`）。
     - 若文件已存在且不含受管标记（含空文件、符号链接、目录），MUST NOT 覆写，改为打印告警与手动接入命令。
     - 安装 `.githooks/pre-commit` 后，仅当本次确实写入受管 `pre-commit`、目标正是 Git 工作树根、未配置生效的全局/本地 `core.hooksPath` 且默认 `.git/hooks/` 不存在非 `.sample` 现役钩子时才设 `git config --local core.hooksPath .githooks`；否则绝不覆盖，只打印接入指引。
4. **跨文档约束守恒**：
   - 不触碰 `ctx --help` 首行签名串 `ctx — Engineering Context CLI`。
   - 严守 `test/doc-budgets.json`（`base.md` ≤ 5500B，各 `SKILL.md` ≤ 12000B，单篇分册 ≤ 24000B）。
   - 严守 `test/single-home.test.mjs`（规范句零未登记逐字重复）、`test/cross-reference.test.mjs`（全部 `` `x.md` §y `` 锚点存在）、`test/counter-word.test.mjs`（计数词只在权威家）、`test/gate-sync.test.mjs`（五道贯穿门同步在场）、`test/object-surface.test.mjs`（无具体厂商型号、三类面闭集、轴集合不裁剪）。

## 5. 错误处理 / 降级 / 失败模型

| 失败分类 | 恢复行为 | 重启后存活性 | 操作员干预点 |
|---|---|---|---|
| 非 Git 目录运行 `ctx gate` / `ctx gc` | 跳过 Git 类规则，继续执行文件/文档/卡片规则，不抛栈 | 纯只读无状态 | 无 |
| `ctx gate --hook-stdin` 收到无法解析的非 JSON 输入 | 降级输出 allow 并在 stderr 提示格式异常，不卡死宿主工具 | 无状态 | 检查宿主 hook 配置 |
| 异构跨模型对抗评审运行器不存在/超时/限流 | 显式标注未执行原因并降级为常规轴评审，不自动重试、不阻断合入 | 无状态 | 按需配置 `DW_CROSS_REVIEW_CMD` 或 `runtime-env.md` |
| `install.mjs --install-hooks` 遇到用户自写 `.githooks/pre-commit` 或自定义 `core.hooksPath` | 拒绝覆盖，保留原文件并输出手动接入两行命令 | 原文件完好无损 | 手工合并钩子 |
| `runtime-env.md` 未填写或远程环境不可达 | 未填占位态直接跳过；已填但环境不可达时标明失败原因并停下汇报，不伪造通过 | 无状态 | 修复测试环境或确认跳过运行态验证 |

## 6. 安全 / 鉴权 / 配置 / 不变量

- **信任边界**：`ctx gate`、`ctx gc`、`install.mjs` 均处理本地仓库文件，严禁拼接不可信路径到 shell 字符串（一律使用 `spawnSync`/`execFileSync` 参数数组）；`runtime-env.md` 严禁写入明文密码/Token，只允许环境变量名或 gitignored `secrets/` 路径。
- **不变量**：
  ```
  Invariant 1: `ctx gc` 永远是纯只读命令，绝不修改、删除或新建目标仓库中的任何文件。
  - 强制机制：gc.js 仅使用 fs.readFileSync / readdirSync / existsSync / statSync 及只读 git 子命令。
  - 违反时：测试套件直接断言运行前后目录快照逐字节一致。

  Invariant 2: `install.mjs --install-hooks` 绝不静默覆盖用户已有的非受管 hook 文件或自定义 core.hooksPath。
  - 强制机制：写入前检查受管标记，未命中即跳过并打印告警；--dry-run 严禁任何写操作。
  - 违反时：installer-hooks.test.mjs 判红。

  Invariant 3: `tests/holdout/` 在未显式授权（DW_ALLOW_HOLDOUT_EDIT=1）时，任何修改均被 `ctx gate` 判 error（退出 1）或 `--hook-stdin` 阻断。
  - 强制机制：gate.js 的 holdout-guard 规则。
  - 违反时：ctx-gate-gc.test.mjs 判红。

  Invariant 4: 可逆快车道（先跑后审）绝不绕过拍板人确认直接合并——只是把过稿时点移到合并前的结果验收卡。
  - 强制机制：00-流程总纲.md、路径-lean.md、确认门.md 与 v6-paradigm-contracts.test.mjs 双向锁死。
  - 违反时：机器闸判红。
  ```

## 7. 可观测性

- `ctx gate` 与 `ctx gc` 均提供清晰中文人读输出与 `--json` 结构化输出，收尾严格使用 `process.exitCode`（禁止 `process.exit()` 防止管道截断）。
- 异构跨模型对抗评审的启用状态（启用了哪个运行器 / 为何降级跳过）与双模型共识/独有发现须写入评审报告。

## 8. 兼容性 / 迁移

### 8.1 兼容取舍决策（待拍板人确认）

| 被改变的既有行为 | 谁在依赖它 | 候选与推荐 | 到期日 | 到期动作 | 确认时间 | 拍板人 |
|---|---|---|---|---|---|---|
| `dw-system/VERSION`、`install.mjs` 与 `installer-migration.test.mjs` 原仅接受 `x.y.z` 三段数字 | 安装器升级比较、迁移指南与发版脚本 | 兼容扩展为标准 SemVer 2.0 预发布 `x.y.z[-prerelease]`，本版定为 `6.0.0-alpha.1`（原 `x.y.z` 全部继续合法） | — | — | 2026-12-25 | weidwonder |
| Lean 路径原无条件要求编码前挂起过 `spec 过稿门` | 使用 `dw-workflow` 走 Lean 的开发者与 AI | 不兼容（6.0 主版本演进）：满足 4 项可逆条件的中小改动默认走可逆快车道（编码前免挂起，合并前以 ≤20 行结果验收卡一次过稿）；有兼容变化或不可逆时照旧事前过门 | — | — | 2026-12-25 | weidwonder |
| `ctx init` 完整骨架新增 `engineering-context/runtime-env.md` | 首次初始化目标项目与测试 | 向后兼容新增：仅文件不存在时生成，全占位态不阻断，`--minimal` 保持只生成 2 个文件不变 | — | — | 2026-12-25 | weidwonder |
| `install.mjs` 新增 `--install-hooks` 安装受管 Git/Harness 钩子 | 执行安装命令的目标项目 | 默认不开启（显式 `--install-hooks` 启用），不覆盖用户自写 hooks 或自定义 `core.hooksPath` | — | — | 2026-12-25 | weidwonder |

### 8.2 替换清单（Replacement Ledger）

| 被取代物 | 类型 | 取代者 | 处置 | 保留理由 + 到期日 |
|---|---|---|---|---|
| `install.mjs` 中仅支持三段纯数字的 `readVersionFile` / `cmpVersion` / `collectMigrations` 版本正则 | 函数/逻辑 | 支持 SemVer 2.0 预发布版本的解析与比较函数 | 删除（原地替换） | — |
| `确认门.md` 中“直接把大段 spec 节甩给拍板人”的旧过稿呈现表述 | 规范条款 | ≤20 行决策摘要卡 + 可逆快车道结果验收卡 | 删除（原地替换） | — |

### 8.3 数据迁移 / 灰度

- 为本次 6.0 alpha 版本新增 ≤45 行的迁移指南 `dw-system/migrations/<版本号>.md`，说明 6.0 引入的新行为（决策摘要卡、可逆快车道、`ctx gate`/`ctx gc`、可选 `--install-hooks`、`runtime-env.md`）及无需强制手工迁移的说明（含“需要的动作”节）。

## 11. 完成定义（Definition of Done）

| 编号 | 验收项 | 满足 |
|---|---|---|
| AC-001 | `确认门.md`、`eng-spec.md`、`lean-change-spec.md`、`用户沟通纪律.md` 落地 ≤20 行决策摘要卡固定四块契约，并有机器闸锁定 | FR-001 |
| AC-002 | `00-流程总纲.md`、`路径-lean.md`、`确认门.md`、`base.md` 落地可逆快车道 4 项判定条件与“合并前结果验收卡定稿、未确认不合并”护栏，且 `gate-sync.test.mjs` / `counter-word.test.mjs` / `doc-budgets.test.mjs` 全绿 | FR-002 |
| AC-003 | `dw-review-gate` 落地异构跨模型对抗复核（触发条件、厂商中立发现、只读约束、降级不阻断、主会话核验），且 `object-surface.test.mjs` 全绿 | FR-003 |
| AC-004 | `ctx gate` 在 `test/ctx-gate-gc.test.mjs` 覆盖全部 8 条规则、`--staged`、`--strict`、`--hook-stdin`（含拦截与放行及畸形输入降级）、`--json` 与退出码 0/1/2，并做反向自检 | FR-004 |
| AC-005 | `install.mjs --install-hooks` 在 `test/installer-hooks.test.mjs` 覆盖新建受管钩子、二次运行幂等、不覆盖用户自写钩子、不覆写自定义 `core.hooksPath`、`--dry-run` 零落盘及与 `--global` 互斥 | FR-005 |
| AC-006 | `ctx gc` 在 `test/ctx-gate-gc.test.mjs` 覆盖 6 类熵增扫描、`--top` 排序截断、`--json`、纯只读不变量（运行前后目录零变化），并同步复利收口规范 | FR-006 |
| AC-007 | `assets/context-layer/runtime-env.md` 随 `ctx init` 生成且 `--minimal` 不变；模板直接喂给解析器无误报；`实现纪律.md` 与 `步骤-8-10-测试.md` 接入运行态自闭环规则 | FR-007 |
| AC-008 | `测试资产纪律.md` §6 与 `步骤-8-10-测试.md` 落地核心模块定向 PBT/变异测试与 `tests/holdout/` 只读盲测规则，且与 `ctx gate` 的 `holdout-guard` 联动 | FR-008 |
| AC-009 | `install.mjs` 与 `test/installer-migration.test.mjs` 通过 SemVer 2.0 预发布版本排序/升级/降级/迁移打印全量用例；`VERSION`、`migrations/<版本>.md`（≤45 行）、`CHANGELOG.md`、`docs/REQUIREMENTS.md`、`docs/index.md`、`README*.md`、`INSTALL*.md` 与卡片全部同步 | FR-009 |
| AC-010 | 全仓 `node --test test/*.test.mjs` 100% 全绿；在 `.tmp/v6-alpha/install-check/` 真实执行 `./install.mjs <目录> --source-dir=. --install-hooks --yes --no-companions --no-codegraph --no-ctx-link` 验证通过；代码评审门（含异构跨模型对抗复核）P0/P1 清零 | FR-001–FR-009 |

覆盖自查：`FR-001: AC-001, AC-010`；`FR-002: AC-002, AC-010`；`FR-003: AC-003, AC-010`；`FR-004: AC-004, AC-010`；`FR-005: AC-005, AC-010`；`FR-006: AC-006, AC-010`；`FR-007: AC-007, AC-010`；`FR-008: AC-008, AC-010`；`FR-009: AC-009, AC-010`。

## 12. 待澄清点

无。全部 4 项兼容取舍与版本号（`6.0.0-alpha.1`）已由拍板人确认。

## 13. 过稿记录

- 2026-12-25｜已定稿｜拍板人 weidwonder｜大架构确认门、兼容取舍确认门（4 项全部按推荐采纳，版本号定为 `6.0.0-alpha.1`）与 spec 过稿门同批通过，拍板人回复“全部同意”。
