---
name: dw-worktree
description: "管理开发任务的工作区隔离、分支纪律与临时文件，门禁通过后自动合并并清理。要建独立 git worktree、找临时文件位置、清理任务产物、合并回主分支、处置合并失败或推断合并方式时用。不管评审怎么做（用 dw-review-gate），也不管流程走哪条路径（用 dw-workflow）。"
---

# dw-worktree：工作区隔离门与完成合并门

本 skill 管两道门与它们之间的分支纪律：**工作区隔离门**（落盘前）与**完成与自动合并门**（合并前）。流程顺序与 Triage 归 `dw-workflow`；评审门归 `dw-review-gate`；文档结算的判据归 `dw-doc-governance`。本纪律对所有项目强制执行，不因协作面、Lean 流程、单人项目、小改动或紧急修复而裁剪。按 RFC 2119 解释规范词。

## 工作区隔离门要点

- **必须建 worktree**。任何文件落盘前 MUST 过隔离门并**全程使用独立 worktree**，门前例外见 `worktree开发纪律.md` §工作区隔离门。
- **目录取自标记块 `worktree-dir`**：未声明默认仓库根 `./.worktrees/`。每次创建前重新读，MUST NOT 沿用上次会话记住的路径。
- **过不了就中止**：主工作树不干净、不是 Git 仓库或建不出 worktree 时，MUST 中止并用业务语言说明，MUST NOT 替用户 stash、reset、checkout 或删除未知文件，MUST NOT 降级为直接改当前目录。什么算不干净、哪些门前临时文件可排除，见 `worktree开发纪律.md` §工作区隔离门 第 2 步。
- **进门之后**先结清初始化挂账（标记块、冲突处置、缺 registry 跑 `ctx init`），再开始本次任务。

## 读取条件（到点才读、只读那一节；MUST NOT 预读，MUST NOT 凭记忆代替）

| 什么时候 | 读什么 |
|---|---|
| 要动手建 worktree | `references/worktree开发纪律.md` §工作区隔离门（六步动作细则与多仓规则）|
| 要写临时文件、草稿或预览副本，或要派子代理或子会话 | `worktree开发纪律.md` §临时文件 |
| 任务进行中：分段提交、主分支有新提交 | 同篇 §开发期间 |
| 评审门 P0/P1 清零或已登记积压、要合并回主分支 | 同篇 §完成与自动合并门（准出项、`direct` / `pr` 各做什么、`pr` 下合并即发布、多仓顺序）|
| 合并后要验证并清理 | `worktree开发纪律.md` §收尾步骤 |
| 标记块缺 `merge-gate` | 同篇 §完成与自动合并门 的"字段缺失时的判据"——唯一权威定义，现状优先于协作面推断 |
| 测试失败、合并冲突、权限不足、门禁未过，或拍板人明确放弃任务 | `worktree开发纪律.md` §失败与阻塞 |

## 案例

主工作树干净，标记块的 `worktree-dir` 为 `./.worktrees/`，项目采用本地合并，任务是给导出文件多加一列。本例主分支叫 `main`，用 `git worktree add ./.worktrees/csv-source -b feat/csv-source main` 创建工作区，在其中完成文档、代码、测试与提交。评审通过且变更日志、文档结算齐备后，在主工作树用 `git merge --no-ff feat/csv-source` 合并，按 `worktree开发纪律.md` §收尾步骤 处理。若合并时冲突，按 `worktree开发纪律.md` §失败与阻塞 保留现场，说明哪项能力尚未交付。

合并并验证成功后，停止本任务的预览服务，再对照本任务的操作记录核对 worktree 里会被删除的文件：`.tmp/preview.html` 是本任务创建、发给过拍板人的；`.tmp/debug.log` 是本任务创建、既没交付也没告知过路径的，且当前文件与创建记录相符。按 `worktree开发纪律.md` §收尾步骤 核对迁移目标 `.tmp/csv-source/preview.html`：解析后在待移除的 worktree 之外、在主工作树里被 Git 忽略、没有同名文件。核对通过后迁出预览，删除调试日志，再在主工作树执行不带 `--force` 的 `git worktree remove ./.worktrees/csv-source`，成功后删分支。完成报告列出预览的新路径，问拍板人是否保留；等他回复不耽误移除 worktree，因为预览已经迁出。
