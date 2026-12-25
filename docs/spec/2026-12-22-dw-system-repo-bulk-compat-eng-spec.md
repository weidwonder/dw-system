---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-25'
authority_refs:
  - 'install.mjs：docs/ 与 engineering-context/ 入库决定默认值为 yes（交互回车与非交互 --yes/--dry-run/非 TTY 一致，不再默认写入 .gitignore）'
  - 'dw-code-facts §10.1：0.x 版本含不兼容变更时至少升次版本（不强制跳 1.0.0）'
  - 'dw-code-facts §10.2 与 dependency.md：跨仓可选四字段（作用域 / 仓库地址 / 目标分支 / 允许版本范围）与放宽跨仓定位元信息来源（升级检查触发入口口径已移交 docs/spec/2026-12-22-dw-system-bulk-global-cli-eng-spec.md）'
  - 'dw-workflow 确认门.md §兼容取舍确认门：下游锁定版本与依赖接口纳入兼容清单的业务范围（跨仓触发与降级入口口径已移交 docs/spec/2026-12-22-dw-system-bulk-global-cli-eng-spec.md）'
---

# dw-system_技术 Spec — repo_bulk 协同适配与文档默认入库

> 本文按 RFC 2119 解释 MUST / MUST NOT / SHOULD / MAY 关键词。
> 关联 Overview：`repo_bulk/docs/spec/2026-12-22-repo-bulk-overview.md`；输入 PRD：`repo_bulk/docs/spec/2026-12-22-repo-bulk-PRD.md`。
> 注：本文涉及的 `dw-code-facts` §10.2 与 `dw-workflow` `确认门.md` 跨仓触发入口，已由 [全局 bulk 跨仓触发入口对齐](./2026-12-22-dw-system-bulk-global-cli-eng-spec.md) 升级为向上探测 `.bulk/config.yaml` 并优先调用全局 `bulk`（`~/.bulk/bin/bulk` 兜底）。

## 0. 阅读导引

- **一句话目的**：取消 `dw-system` 安装器默认忽略 `/docs/` 与 `/engineering-context/` 的行为，并向后兼容地扩展依赖声明跨仓元信息、`0.x` SemVer 升位口径与 Spec 兼容门跨仓反查触发入口，使任何装了 `dw-system` 的单仓既能独立运行也能无缝接入 `repo_bulk`。
- **端到端场景**：
  1. 开发者在新项目执行 `install.mjs . --yes`（或交互直接回车），安装器在 `.gitignore` 标记块记录 `# dw-system:project-docs-in-git=yes` 且不写入 `/docs/` 与 `/engineering-context/` 忽略行，项目文档与依赖声明默认入库。
  2. 存量项目此前已选 `--docs-in-git=no` 或块外已有自定义忽略规则，重跑安装器时原样沿用、不破坏用户既往决定。
  3. 接入 `repo_bulk` 的子项目按 `dependency.md` 填写跨仓可选字段（作用域、仓库地址、目标分支、允许版本范围），上游进 Spec 兼容取舍确认门时触发 `repo_bulk` 反查全部受影响下游；独立单仓探测不到 `repo_bulk` 时静默降级为单仓盘点并留痕提示。
- **核心流程图**：
  ```mermaid
  flowchart TD
    A["install.mjs 决定 docs-in-git"] --> B{"显式 --docs-in-git ?"}
    B -- "是" --> C["采用显式值 (yes/no)"]
    B -- "否" --> D{"标记块内已有决定?"}
    D -- "是" --> E["沿用已有决定"]
    D -- "否" --> F{"块外已有用户自写忽略?"}
    F -- "是" --> G["返回 null (不发问不接管)"]
    F -- "否" --> H["默认 yes (交互 [Y/n] 回车=yes; 非交互=yes)"]
  ```
- **决策表**：

| 输入 / 状态 | 条件 | 走向 / 处置 | 结果 |
|---|---|---|---|
| `install.mjs` 无 `--docs-in-git` | 首次安装（非交互或交互直接回车） | 默认取 `yes` | 块内写 `project-docs-in-git=yes`，不忽略 `/docs/` 与 `/engineering-context/` |
| `install.mjs --docs-in-git=no` | 显式要求忽略 | 取 `no` | 块内写 `project-docs-in-git=no` 及两条忽略行 |
| `install.mjs` 重装 | 块内已记 `project-docs-in-git=no` | 沿用 `no` | 保持既有决定不变 |
| 依赖声明文件 | 未填 `作用域` / `目标分支` | 默认 `外部` / 上游主分支 | 独立单仓 100% 向后兼容 |
| Spec 兼容确认门 | 存在 `repo_bulk` / 无 `repo_bulk` | 反查全量下游 / 降级单仓盘点并留痕 | 不阻断独立单仓 |

## 1. 范围

- **本仓库做什么**：
  1. 修改 `install.mjs` 默认 `project-docs-in-git` 为 `yes`（交互提示改为 `[Y/n]`，非交互同步改为 `yes`），更新帮助文本、`INSTALL.md`、`INSTALL_zh.md`、`README.md`、`README_zh.md`、`docs/REQUIREMENTS.md`、`engineering-context/cards/dw-system/安装主干.md` 与 `test/install-and-doc-governance.test.mjs`。
  2. 更新 `dw-system/skills/dw-code-facts/references/代码事实纪律.md` §10.1（补充 `0.x` 含 `不兼容` 至少升次版本，不强制跳 `1.0.0`）与 §10.2（增补跨仓可选四字段、放宽跨仓定位元信息不限于本仓源码、补充在 `repo_bulk` 下的可选程序化升级检查触发与单仓降级）。
  3. 同步更新 `dw-system/skills/dw-code-facts/assets/context-layer/dependency.md` 与 `dw-system/skills/dw-code-facts/scripts/ctx/src/commands.js` 的 `DEPENDENCIES_README_STUB`，并保持与既有五项及解析器往返测试 100% 兼容。
  4. 更新 `dw-system/skills/dw-workflow/references/确认门.md` §兼容取舍确认门 第 1 步，增加可选 `repo_bulk` 跨仓下游反查触发入口与独立单仓降级说明。
  5. 归档被取代的 `docs/spec/2026-08-30-安装器询问docs与工程上下文入库-lean-change-spec.md`（`lifecycle: superseded`），更新 `docs/index.md`、`docs/index-archive.md` 与 `CHANGELOG.md` `## 未发布`。
- **不做什么**：
  1. 不改动 `ctx` 的目录扫描结构（`engineering-context/dependencies/` 单目录与子目录事实卡不变）、不改动 `lint-cards` 基线规则。
  2. 不改动 `dw-system/VERSION`、不打 `v*` tag、不推送远端（`merge-gate="direct"`）。
  3. 不在任何两份 skill 文件间复制同一句 MUST/SHOULD（严格通过 `test/single-home.test.mjs`），不突破 `test/doc-budgets.json` 体积上限。
- **既有系统清单**：
  - `install.mjs:153,343,388-391,468-469,905-918,1764,1937`（`[cite: cards/dw-system/安装主干.md#权威实现与对外接口 @2026-12-20]`）— 修改默认值为 `yes`，同步刷卡。
  - `dw-code-facts/references/代码事实纪律.md:127-174`（`[cite: cards/dw-system/skill文档.md#权威实现与对外接口 @2026-12-20]`）— 扩展 §10.1 与 §10.2。
  - `dw-code-facts/assets/context-layer/dependency.md:1-28` & `ctx/src/commands.js:466-498` — 同步更新跨仓可选字段提示，守 `change-awareness.test.mjs` 与 `template-contract.test.mjs`。
  - `dw-workflow/references/确认门.md:5-25` — 增补 `repo_bulk` 跨仓下游反查触发。
  - `docs/spec/2026-08-30-安装器询问docs与工程上下文入库-lean-change-spec.md` — 旧默认值 `no` 的现行 spec，本次置为 `superseded`。

### 1.1 功能需求

| 编号 | 需求 |
|---|---|
| FR-001 | `install.mjs` 的 `chooseProjectDocsInGit` MUST 将交互默认（直接回车）与非交互默认（`--yes` / `--dry-run` / `!process.stdin.isTTY`）统一设为 `yes`：默认不向 `.gitignore` 写入 `/docs/` 与 `/engineering-context/`，仅记录 `# dw-system:project-docs-in-git=yes` |
| FR-002 | `install.mjs` MUST 保留 `--docs-in-git=no` 显式忽略路径、块内既有决定的重装沿用、块外用户自写忽略规则的不接管语义及非法取值的硬失败校验 |
| FR-003 | `dw-code-facts/references/代码事实纪律.md` §10.1 MUST 明确 SemVer 升位规则：`1.x+` 含 `不兼容` 升主版本，`0.x` 含 `不兼容` 至少升次版本（不强制跳 `1.0.0`），其余升位规则与 `direct` 模式禁令保持不变 |
| FR-004 | `dw-code-facts/references/代码事实纪律.md` §10.2、`dependency.md` 与 `commands.js` `DEPENDENCIES_README_STUB` MUST 保留最小五项向后兼容，增补可选跨仓四项（`作用域` 默认 `外部`、`仓库地址` 禁明文凭据、`目标分支` 默认上游主分支、`允许版本范围`：`1.x+` 默认同主版本、`0.x` 默认同次版本），放宽跨仓定位元信息不限于本仓源码，并补充 `repo_bulk` 存在时的可选程序化升级检查入口与无 `repo_bulk` 单仓降级 |
| FR-005 | `dw-workflow/references/确认门.md` §兼容取舍确认门 MUST 补充：当处于 `repo_bulk` 工作区时，在列清单阶段通过 `repo_bulk` 反查全部作用域内受影响下游（锁定版本与依赖接口）纳入清单；探测不到 `repo_bulk` 时优雅降级为单仓盘点并留痕提示 |
| FR-006 | `dw-system` 的文档（`INSTALL*.md`、`README*.md`、`docs/REQUIREMENTS.md`、`docs/index.md`、`docs/index-archive.md`）、卡片（`安装主干.md`）、`CHANGELOG.md` `## 未发布` 与全量机器闸测试 MUST 保持同步且 100% 通过 |

## 2. 数据模型 / 数据结构

- `.gitignore` 标记块内记号不变：`# dw-system:project-docs-in-git=yes|no`；仅当值为 `no` 时追加 `/docs/` 与 `/engineering-context/`。
- `engineering-context/dependencies/<上游名>.md` 可选跨仓列表行格式（全部可选，缺省向后兼容）：
  - `- 作用域：作用域内`（或 `外部`，缺省 `外部`）
  - `- 仓库地址：<无明文凭据 Git URL>`
  - `- 目标分支：<分支名>`（缺省上游主分支）
  - `- 允许版本范围：<SemVer 范围>`（缺省 `1.x+` 同主版本、`0.x` 同次版本）

## 3. 接口契约

| 接口 | 入参 | 出参 | 调用方 | 版本 |
|---|---|---|---|---|
| `install.mjs --docs-in-git=<yes\|no>` | 可选 `yes` / `no`，默认 `yes` | 更新 `.gitignore` 标记块（默认仅写记号不忽略两目录） | 开发者 / CI | 5.x 未发布 |
| `chooseProjectDocsInGit(opt, gitignoreRaw)` | CLI 选项与原 `.gitignore` 文本 | `'yes'` \| `'no'` \| `null` | `install.mjs#main` | 内部 |

## 4. 核心逻辑 / 流程

1. **`install.mjs#chooseProjectDocsInGit`**（满足 FR-001, FR-002）：
   - `if (opt.docsInGit) return opt.docsInGit;`
   - `const recorded = readProjectDocsDecision(gitignoreRaw); if (recorded) return recorded;`
   - `if (projectDocsIgnoredOutsideBlock(gitignoreRaw)) return null;`
   - `if (opt.yes || opt.dryRun || !process.stdin.isTTY) return 'yes';`
   - 交互提示改用 `[Y/n]`：`return answer === 'n' || answer === 'no' ? 'no' : 'yes';`
2. **Skill 规范文本更新**（满足 FR-003, FR-004, FR-005）：
   - 遵守 `dw-prose` 完整命题规则与 `dw-system/skills/AGENTS.md`（不破坏 `change-awareness.test.mjs` 锚点、`single-home.test.mjs` 不跨文件重复 MUST/SHOULD 句、`doc-budgets.json` 单篇 ≤24KB）。
   - `dependency.md` 模板中新增跨仓可选字段使用【】占位，确保 `template-contract.test.mjs` 与 `ctx` 解析不产生假日期或脏数据。

## 5. 错误处理 / 降级 / 失败模型

- `--docs-in-git` 非 `yes`/`no`：硬失败退出码 1，目标目录零改动。
- 独立单仓无 `repo_bulk`：Spec 兼容取舍确认门与上游升级流程自动按既有单仓规则运行并留痕提示，无报错、无额外子代理。

## 6. 安全 / 鉴权 / 配置 / 不变量

```
Invariant 1: install.mjs 交互与非交互路径 MUST 使用同一默认值 yes
- 强制机制：chooseProjectDocsInGit 非交互返回 'yes'，交互除显式 'n'/'no' 外均返回 'yes'，由 test/install-and-doc-governance.test.mjs 断言验证
- 违反时：测试失败阻断合并

Invariant 2: 跨仓依赖声明中的仓库地址 MUST NOT 包含明文账号/Token
- 强制机制：代码事实纪律.md §10.2 显式禁令 + repo_bulk 校验器硬拒绝
- 违反时：repo_bulk add/validate 拒绝报错

Invariant 3: 全量 dw-system 机器闸（体积、单一家、交叉引用、模板往返、变更感知、文档索引）MUST 100% 通过
- 强制机制：合并前跑 node --test test/*.test.mjs 与 ctx lint-cards
- 违反时：阻断合并
```

## 7. 可观测性

安装器计划与执行日志清晰输出 `docs/ 与 engineering-context/ 不忽略，随仓库提交（默认，改主意用 --docs-in-git=no 重跑）` 或对应已选状态；`dw-system` 测试套件输出每项机器闸实测余量。

## 8. 兼容性 / 迁移

### 8.1 兼容取舍决策（用户拍板，MUST）

| 被改变的既有行为 | 谁在依赖它 | 用户决定 | 到期日 | 到期动作 | 确认时间 | 拍板人 |
|---|---|---|---|---|---|---|
| `install.mjs` 首次安装未传 `--docs-in-git` 时默认忽略 `/docs/` 与 `/engineering-context/`（原默认 `no`） | 使用 `dw-system` 安装器初始化新项目的开发者与 CI | **不兼容**（默认改为 `yes`，不再默认写进 `.gitignore`；已记录过 `no` 的存量项目重装保持沿用，想忽略可传 `--docs-in-git=no`） | — | — | 2026-12-22 | weidwonder |
| `dw-code-facts` §10.2 依赖声明内容必须全部从本仓源码读出 | 使用 `dependency.md` 的单仓与跨仓项目 | **永久兼容**（原有五项仍须从本仓源码读出，仅新增的可选跨仓定位元信息放宽来源） | — | — | 2026-12-22 | weidwonder |

### 8.2 替换清单（Replacement Ledger，MUST）

| 被取代物 | 类型 | 取代者 | 处置 | 保留理由 + 到期日 |
|---|---|---|---|---|
| `install.mjs#chooseProjectDocsInGit` 默认返回值 `'no'` 及 `[y/N]` 交互默认 | 行为分支与文案 | 默认返回值 `'yes'` 及 `[Y/n]` 交互默认 | 删除 | — |
| `docs/spec/2026-08-30-安装器询问docs与工程上下文入库-lean-change-spec.md` 现行 `active` 口径 | 现行 spec 生命周期 | 本文 `2026-12-22-dw-system-repo-bulk-compat-eng-spec.md` | 归档（`superseded` 移入 `index-archive.md`） | — |

### 8.3 数据迁移 / 灰度

已安装过旧版且 `.gitignore` 标记块内已记 `# dw-system:project-docs-in-git=no` 的存量项目重跑安装器仍沿用 `no`；如需改为入库，执行 `--docs-in-git=yes` 重跑一次即可。

## 11. 完成定义（Definition of Done）

| 编号 | 验收项 | 满足 |
|---|---|---|
| AC-001 | §0 阅读导引齐全 | — |
| AC-002 | `install.mjs` 非交互（`--yes`）与交互默认均写入 `# dw-system:project-docs-in-git=yes` 且不忽略 `/docs/` 与 `/engineering-context/` | FR-001 |
| AC-003 | `--docs-in-git=no`、既有块内 `no` 重装沿用、块外已有忽略不接管、非法取值报错均通过单测 | FR-002 |
| AC-004 | `代码事实纪律.md` §10.1 包含 `0.x` 含 `不兼容` 至少升次版本（不强制跳 `1.0.0`）规则且通过 `change-awareness.test.mjs` | FR-003 |
| AC-005 | `代码事实纪律.md` §10.2、`dependency.md`、`commands.js` stub 完整同步跨仓可选四字段、来源放宽与 `repo_bulk` 升级检查入口，且通过 `template-contract.test.mjs` 与 `change-awareness.test.mjs` | FR-004 |
| AC-006 | `确认门.md` §兼容取舍确认门 包含 `repo_bulk` 下游反查触发及无 `repo_bulk` 单仓降级说明 | FR-005 |
| AC-007 | 全量 `node --test test/*.test.mjs`（含 `doc-budgets`、`single-home`、`cross-reference`、`doc-index`、`rule-destinations`）与 `ctx lint-cards` 全绿；`INSTALL*.md`、`README*.md`、`docs/REQUIREMENTS.md`、卡片、`CHANGELOG.md` `## 未发布` 均已更新，旧 spec 已归档 | FR-006 |
| AC-008 | §8.2 替换清单核销完毕，代码评审门（A/B/C/D/S 五轴）P0/P1 清零 | — |

**覆盖自查**：FR-001: AC-002；FR-002: AC-003；FR-003: AC-004；FR-004: AC-005；FR-005: AC-006；FR-006: AC-007。

## 12. 待澄清点

无。

## 13. 过稿记录（MUST）

- 2026-12-22 ｜ 拍板人显式跳过本次（PRD 落盘确认门已拍板取消安装器默认忽略及全部 6 组决议，并下达全流程自主执行指令「启动吧。直到完成」） ｜ 拍板人 weidwonder ｜ 零额外未决业务取舍，按既定决议直接进入实现与多轴评审
