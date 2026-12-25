---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-25'
authority_refs:
  - '无（本报告为 dw-system 6.0.0-alpha.1 范式升级分支的代码评审门与异构对抗复核记录）'
---

# dw-system 6.0.0-alpha.1 范式升级 · 代码评审门报告

- **评审范围**：`dw-system` 任务分支 `feat/v6-0-alpha`（基点 `main` = `6aad00fa`，覆盖全部提交至收口前最终状态）
- **对象面**：`P`（程序代码面：`dw-code-facts/scripts/ctx/src/{gate.js,gc.js,audit-common.js,cli.js,commands.js}`、`install.mjs`）+ `K`（skill 文档面：`dw-workflow/`、`dw-review-gate/`、`dw-code-facts/`、`dw-worktree/`）；协作面 `solo`；代码图谱：无
- **轴集合**：`{A 规范轴, B 忠实轴, C 残留轴, D 文档轴, S skill 原则轴}`（按参照物分三组独立子代理并行执行）
- **异构跨模型对抗复核**：已启用（本机只读沙箱 `codex-seat` / `gpt-6.3-astra`，全程 `--sandbox read-only`，与常规五轴并行开展多轮对抗核验与逐条源码收口）
- **积压结算**：本次改动命中〈禁止积压清单〉（流程与门禁判据、标记块片段、CLI 参数），无积压，当场执行完整评审门
- **最终结论**：常规五轴（A/B/C/D/S）全部 **PASS（0 P0 / 0 P1 / 0 P2）**；异构跨模型对抗复核累计检出并闭环全部 P0/P1 代码边界与安全缺陷，全仓 764 项测试 100% 通过

## 常规五轴多轮评审与清零记录

- **S skill 原则轴（一轮 8 P0 / 8 P1 / 3 P2 → 二轮 PASS 0/0/0）**：
  - 修复三处段落误插（`代码事实纪律.md` §11、`实现纪律.md` §运行态自验证闭环、`路径-lean.md` UI 原型取批注段），替换模板与 init stub 中的真实内网 IP 为虚构示例 `https://staging.example.com`，在 `worktree开发纪律.md` §完成与自动合并门 补入「spec 过稿门已通过」核验，统一 `--dir` 在 `cli.js#HELP` 与 `ctx/README.md` 的口径，统一 `确认门.md` 与 `lean-change-spec.md` 的标准 Lean 与可逆快车道时点，在 `base.md` 恢复补卡与 `MUST` 命题（体积 5297/5500 B），收敛 4 处重复清单至 `ctx/README.md` 单一家，补齐 `评审门禁.md` 多行 prompt 经 stdin/临时文件传递契约与 `子代理模板.md` 严重度口径、补齐 `测试资产纪律.md` §6 变异还原步骤并移除 `Solo` 前缀。
- **D 文档轴（一轮 0 P0 / 7 P1 / 4 P2 → 二轮 PASS 0/0/0）**：
  - 同步刷新 `docs/REQUIREMENTS.md` 4 处正文与 `authority_refs`、`INSTALL*.md` 第 5–8 步与 `--global` 互斥清单、`cards/dw-system/{ctx命令行,安装主干,skill文档}.md` 与地图卡 `cards/dw-system.md`、`ctx/README.md` 目录与命令总表、`README*.md` 快速上手表、`AGENTS.md` 与 6.0 spec 数字口径（8 条 `gate` 规则、6 大类 / 7 个 `gc` category 键）。
  - 完成现行区文档生命周期结算（见下节）。
- **A 规范轴 / B 忠实轴 / C 残留轴（一轮 3 P0 / 12 P1 / 7 P2 → 二轮 A 轴 2 P1 → 三轮及增量终审全部 PASS 0/0/0）**：
  - 提取共享模块 `audit-common.js` 消除 `gate.js` 与 `gc.js` DRY 漂移；修复 `gitRaw` 零前导截断、`-z` NUL 解析与中文/重命名双路径校验；修复 `tmp-leak` 放行 `git rm` 合法清理并堵住 `secrets.example/secrets/` 嵌套绕过；修复 `gc.js` 归档索引第 1 列精确匹配与 active 态表头映射/多日期消歧替换清单扫描；`gate.js` 暂存快照改用单次 `git checkout-index --all --force --ignore-skip-worktree-bits` 消除 O(N) 子进程风暴；`relativeInside` 导出做跨平台纯函数单测修复 Linux 大小写敏感问题；`install.mjs` 补全 linked worktree 钩子解析（`--git-common-dir`）与 `test/template-contract.test.mjs` 的 `runtime-env.md` 往返契约；核销 spec §8.2 全部 2 项替换清单并清理多余导出。

## 异构跨模型对抗复核（双模型共识与独有发现）

- **双模型共识（常规轴与 Codex 同时检出）**：
  - Linux 大小写敏感文件系统下 `dir.toUpperCase()` 测试必红（已改用纯函数 `relativeInside` 断言 + 宿主文件系统探测保护）；
  - `test/installer-hooks.test.mjs` 符号链接测试缺真实软链夹具（已补真实文件软链、目录软链与 `.agents` / `dw-system.version` 仓外软链中止断言）。
- **异构模型独有高价值发现（逐条回源码核验并全部修复补测）**：
  - **钩子安全与符号链接穿透防护**：`install.mjs` 改用 `git rev-parse --git-path hooks` 识别 linked worktree 公共 `.git/hooks/` 现役钩子，安装落盘前前置校验 `.agents`、`.agents/skills` 与 `dw-system.version` 防仓外目录/文件软链穿透，受管钩子更新改用 `O_NOFOLLOW` + 独立临时文件完整写入 + `fchmodSync` + `fsyncSync` 失败中止 + `dev/ino` 身份复核原子替换；
  - **SemVer 2.0 严格合规**：`install.mjs` 主次修订与预发布纯数字段统一用 `BigInt` 比较，正则拒绝纯数字段前导零（如 `6.0.0-alpha.02`），补齐升级区间内非法前导零阳性对照测试；
  - **`ctx gate` 边界加固**：区分 `git` / `not-git` / `error` 三态（`PATH` 缺失或无效 `GIT_DIR` 显式阻断），统一以 Git 工作树根运行索引与暂存查询（修复子目录真实 CLI 坐标偏差），补齐暂存删除 `docs/index.md` 孤儿检出、仅删源码触发 `CHANGELOG` 提醒与严格 `^##[ \t]+未发布[ \t]*$` 标题校验；`--hook-stdin` 升级为引号感知、分段隔离的轻量命令分析器，支持多跳悬空/目录软链展开与超深阻断、通配符/POSIX 字符类盲测防护、`env -C` / 条件 `cd` 目录集合、`command -v` 只读查询与 `install -dm` / `--` 选项边界。

## 文档生命周期结算结论（来自 D 文档轴）

- 扫了 `docs/index.md` 现行区全部 **86 篇**文档，重点复核 14 篇与本次权威面交叠的现行 spec 与真相源：**0 篇整篇失准需转归档**；
  - 4 篇部分演进现行 spec（`2026-08-27-ai-dev-workflow-spec过稿门-eng-spec.md`、`2026-10-26-prd自洽轴补边缘与安全顺查-lean-change-spec.md`、`2026-08-16-ctx全局命令安装-lean-change-spec.md`、`2026-09-02-按开发对象面分派评审与设计-eng-spec.md`）均已补充 2026-12-25 演进注、收窄 `authority_refs` 并刷新 `last_confirmed: '2026-12-25'`；
  - 10 篇复核仍准确的现行 spec（含 `2026-10-08-dw-system-执行层补强与体积闸收窄-eng-spec.md` 演进注）均已刷新 `last_confirmed: '2026-12-25'`；
  - 实施计划 `docs/plan/2026-12-25-v6-alpha-coding-plan.md` 随合并结算转 `lifecycle: merged` 并迁入 `docs/index-archive.md`。
- 验证结果：全仓 `node --test test/*.test.mjs` 764/764 全绿，`ctx lint-cards`（12 张卡，0 违规），`ctx gate`（0 error / 0 warning），隔离目录 `.tmp/v6-alpha/install-check/` 真装 `./install.mjs --source-dir=. --install-hooks` 及受管 `pre-commit` 实跑通过。
