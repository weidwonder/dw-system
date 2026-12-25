---
name: dw-code-facts
description: "代码事实层 engineering-context 与 ctx CLI：查某个能力的权威实现在哪个仓库哪个接口、跨服务影响面、哪份是废弃的旧实现；每条事实带 cite；登记表有数据时先查卡片，发现陷阱或跨模块约定时补卡；碰了权威面要刷卡；每次合并写 CHANGELOG 条目；升级上游版本前读依赖声明；探测到代码图谱（codegraph）时做结构检索；用 ctx gate 做提交前与钩子确定性机械闸校验、用 ctx gc 做纯只读持续熵减体检、用 runtime-env.md 配置本机或远程运行态测试环境与异构评审命令。写 spec 的既有系统清单、动手改一个没读过的模块、'ctx 命令找不到 / 返回空'、要 clone 外部仓库取证、要设计 registry 或场景蓝图或探针集、要跑机械闸或熵减扫描、要配测试环境时用。文档目录与归档用 dw-doc-governance；bug 复现与假设用 dw-bug-diagnosis。"
---

# dw-code-facts：先查卡片，没有就读源码

本 skill 管目标项目的 `engineering-context/`（能力登记表 registry、事实卡 cards、场景蓝图 scenes、依赖声明 dependencies、探针集 probe-set、运行态环境配置 runtime-env）、查询与体检它的 `ctx` CLI（含 `ctx gate` 机械闸与 `ctx gc` 熵减体检）、仓库根 `CHANGELOG.md` 的写法，以及可选的代码图谱检索。它回答"同一能力有多处实现时信哪个"。`docs/` 下的文档归 `dw-doc-governance`；卡片里的文字怎么写归 `dw-prose`。按 RFC 2119 解释规范词。

## 恒定规则

- `engineering-context/` 必备、没有开关。起步时只有模板占位是正常状态，不告警，也不阻断流程。
- **取事实的顺序**：`engineering-context/capability-registry.md` 有真实数据行时，查权威实现 SHOULD 先用 `ctx`：未限定单仓时先 `ctx find-scenes <关键词>`，再 `ctx discover "<意图>"`，再 `ctx get-card <repo> [域]`。登记表为空或只有模板占位时，直接读源码或用代码图谱。
- 每条据此得到的事实 MUST 附 cite（来自卡片的给 `路径#符号` 与确认时间，现读源码的给 `文件:行`）；无出处的接口与字段视为幻觉。
- 卡片按业务域分：每仓一张地图卡 `cards/<repo>.md`，每个业务域一张域卡 `cards/<repo>/<域>.md`，只写现状、只记判断。外部上游的事实落 `dependencies/<上游名>/<域>.md`（依赖仓事实卡），不放进 `cards/`；`ctx` 同等检索它，输出带 `[依赖]` 前缀。
- **补卡（SHOULD）**：读源码时发现陷阱、跨模块约定，或下次还会有人来查的事实，当场补进卡片并随本次分支提交。不要求每读一个模块都补。
- **确定性机械闸与持续熵减**：提交或评审前跑 `ctx gate` 做机械校验，定期跑 `ctx gc` 做纯只读持续熵减体检，并在清理后按复利收口补卡片陷阱项或项目级机器闸（触发时机见 `references/代码事实纪律.md` §11，完整检查项与参数见 `scripts/ctx/README.md` §ctx gate 与 §ctx gc）。
- MUST 在项目根跑 `ctx`（或 `--dir <项目根>/engineering-context`）；在子目录跑会静默返回空且退出码为 0。

## `ctx` 命令找不到时

CLI 随本 skill 落盘：

```sh
node <本 skill 根目录>/scripts/ctx/src/cli.js <命令>
```

`<本 skill 根目录>` 是本文件所在目录，即注入块里的 `<skills 根>/dw-code-facts/`：项目级安装时是 `.agents/skills/dw-code-facts/`，全局安装时位于所选工具的用户级 skills 目录（默认 `~/.gemini/config/skills/dw-code-facts/`、`~/.codex/skills/dw-code-facts/`，或经 `--targets` 安装的其他工具目录）。各份内容一致，用你加载 skill 的那一侧，不写死其中一份（写死的路径在另一侧或另一种安装方式下是错的）。恢复全局命令：`cd <本 skill 根目录>/scripts/ctx && npm link`。命令清单与输出格式见 `scripts/ctx/README.md`。

## 读取条件

| 什么时候 | 读什么 |
|---|---|
| 第一次在本项目取代码事实 | `references/代码事实纪律.md` §1–§3 |
| `ctx` 返回空、术语对不上 | `references/代码事实纪律.md` §2 |
| 要写一张卡，或改、处置一张既有卡 | `references/代码事实纪律.md` §4；模板 `assets/context-layer/card-map.md` 与 `card-domain.md`；写完跑 `ctx lint-cards` |
| 卡片超过体积上限，或堆了按任务追加的小节 | `references/代码事实纪律.md` §4.2；体检规则见 `scripts/ctx/README.md` §`ctx lint-cards` |
| 要写 cite；要在卡片之外检索源码 | `references/代码事实纪律.md` §5、§6 |
| 卡片不够、要 clone 外部仓库取证 | `references/代码事实纪律.md` §7 |
| 本次改动碰了权威面，要判刷不刷卡；开新任务，要看跨会话增量 | `references/代码事实纪律.md` §8 |
| 手边有 PRD 要写卡；卡片与源码说法冲突 | `references/代码事实纪律.md` §9 |
| 实现阶段写本次的 CHANGELOG 条目 | `references/代码事实纪律.md` §10.1 |
| 要升级某个上游；读到或改到对某个上游的调用 | `references/代码事实纪律.md` §10.2；模板 `assets/context-layer/dependency.md` |
| 读了上游源码，要落一张依赖仓事实卡 | `references/代码事实纪律.md` §4.1；模板 `card-domain.md` 与 `dependency.md` |
| 要配置运行态测试环境（本地或远程）或异构评审命令；要做机械闸校验或定期熵减体检 | `references/代码事实纪律.md` §11；模板 `assets/context-layer/runtime-env.md`；命令细节见 `scripts/ctx/README.md` |
| 要动资产结构：registry 字段、场景蓝图、词汇表、探针集、新鲜度机制 | `references/engineering-context设计.md` |
| 项目根存在 `.codegraph/codegraph.db`，要做结构检索（调用边、符号定位、影响面） | `references/graph.md` |

## 案例

**补卡**：要给订单导出加一列。`ctx discover "订单导出 CSV"` 命中订单服务的〈订单导出〉域卡，取到"导出列定义在 `export/columns.py#EXPORT_COLUMNS`"。`source` 字段没有卡片覆盖，读源码发现它是 `orders.source` 枚举，且另有一份已废弃的 `legacy_source` 字段容易误用——这是陷阱，当场写进该域卡的〈权威实现与对外接口〉与〈陷阱项〉，改写〈确认〉那一行，跑 `ctx lint-cards`，随本分支提交。

**`ctx` 返回空**：在 `services/order/` 下跑 `ctx get-card order` 返回空、退出码 0，因为 `ctx` 默认读 `<cwd>/engineering-context`。回到项目根重跑即可，不据此判定"没有卡片"。
