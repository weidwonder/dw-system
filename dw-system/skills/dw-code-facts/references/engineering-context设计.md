# Engineering Context 完整设计（资产层）

> 要动 `engineering-context/` 的结构时读（设计 registry 字段、画场景蓝图、维护探针集、判新鲜度机制）。日常取事实、补一张卡片读 `代码事实纪律.md` 即可。
> 目标：让 AI 在具体任务中读到正确代码、避开相似的错误旧代码，并能证明这层上下文一直新鲜。落地形态是项目内 `engineering-context/` 目录（markdown card）加 `ctx` CLI，用 `ctx init` 生成骨架。

## 0. 为什么必须自建这一层

通用 skill kit 解决流程骨架，解决不了"在这堆历史包袱重的仓库里，哪个才是当前线上权威实体"。AI 直接访问全仓会被相似命名、旧实现、重构中间产物、多仓副本误导。这一层告诉 AI 去哪找、哪个权威、哪个是陷阱。一张带来源、带 freshness、被门禁守护的卡片，价值高于十张无法证明新鲜的卡片；看起来权威但已过期的来源比没有来源更危险。

## 1. 四层栈 + 横向防腐

| 层 | 内容 | 核心产物 |
|---|---|---|
| 1 Code Foundations | 让代码对 AI 可解释 | 仓库登记、接口登记（含版本）、废弃/中间产物标记、owner、测试入口 |
| 2 Code Sources of Truth | 让 AI 先访问权威实体 | Capability/API 语义层、调用图、业务场景卡片 |
| 3 Coding Context Skills | 约束 AI 的查询路径 | `ctx` 的 discover/get-card 路由、Bugfix/Test 流程 |
| 4 Validation | 验证上下文正确、修改可接受 | Dogfooding（产品验证）+ Frozen Probe Set（防腐检测）|
| 横向地基 | 防腐与新鲜度 | 资产分层、按权威面触发、code-rooted 生成、衰减告警 |

## 2. 两个核心资产

### 2.1 Capability Registry（`engineering-context/capability-registry.md`）

产品能力到权威代码实体的映射，人工确认。字段见 `assets/context-layer/capability-registry.md` 模板：Capability / 业务含义 / 权威仓库 / 权威接口(含版本) / 废弃或中间产物替代 / 兼容窗口 / owner / 测试入口 / freshness / 理由链。

### 2.2 Codebase Card（地图卡 `cards/<repo>.md` + 域卡 `cards/<repo>/<域>.md`）

三类卡：每仓一张地图卡（职责 + 业务域地图）；每个业务域一张域卡（权威实现与对外接口、陷阱项、确认）；外部上游的每个业务域一张依赖仓事实卡，小节名、模板与体积上限同域卡，落在 `engineering-context/dependencies/<上游名>/<域>.md`，域登记在声明里（§2.5），`ctx` 同等检索、输出带 `[依赖]` 前缀。按业务域而不按任务分卡：按任务追加的卡只会单调变长。卡片只放人工判断，机器能算出来的事实（调用图、最后修改、DB schema）MUST NOT 抄进 card。`cards/` 下只放本仓自己的事实，外部上游的事实放在那里会让读者去改一个不归自己管的仓库。写法在 `代码事实纪律.md` §4，模板 `assets/context-layer/card-map.md` 与 `card-domain.md`，`ctx lint-cards` 体检。

### 2.3 业务场景蓝图（`engineering-context/scenes/<场景>.md`）★ scene 的生产端

card 是单仓视角，scene 蓝图是端到端视角，`ctx find-scenes` 查的就是它。蓝图是生产出来的：以一个业务场景为粒度，从入口线索出发闭合追踪每一条跨服务调用链，产出入口清单、跨服务调用链明细、一页式时序（project.Class 粒度）、核心类方法总览、动态/配置化接口核对，每条标 ✅已确认/⏳待确认/⛔未生效。模板见 `assets/context-layer/scene-blueprint.md`。真相方向同样是代码到蓝图，PRD 仅作 scope。没有蓝图，`代码事实纪律.md` §3 的全景查询就没东西可查，高频跨服务场景应优先补蓝图。

### 2.4 领域词汇表（`engineering-context/glossary.md`，辅助资产）

纯词汇表：术语 / 业务定义 / 同义词与弃用叫法 / 易混淆项，不写实现细节。glossary 管说法一致，card 管事实权威，registry 管能力落点；词汇表条目里出现表名、接口或类名即越界，移去 card。取事实时发现同一实体有多种叫法、已经造成误会，当场补一条。同义词列供 `synonyms.md`（search-semantic 查询扩展）参考。模板见 `assets/context-layer/glossary.md`，`ctx init` 生成骨架，低频人工维护。

### 2.5 依赖声明（`engineering-context/dependencies/<上游名>.md`）

卡片的反向：卡片写"本仓提供什么"，声明写"本仓用了别人什么"。每个被本仓调用的上游一份，不按模块拆（升级时要看的只有"我用了它哪些接口"），记上游与版本、用到的接口名、调用点 `文件:行`、注意事项、确认时间，事实来自本仓源码。它与上游仓库根的 `CHANGELOG.md` 用同一套接口名，升级时两边取交集即得影响面。最小五项之外有一节〈业务域地图〉（业务域 / 一句话 / 事实卡路径），登记本项目为这个上游落的依赖仓事实卡，一张都没有时整节删掉；一个上游只有一个入口文件。声明与事实卡 MUST NOT 互抄。判据与处置顺序在 `代码事实纪律.md` §10（事实卡写法在 §4.1），模板 `assets/context-layer/dependency.md` 与 `card-domain.md`，`ctx init` 建目录。

## 3. 真相方向铁律（最重要）

card 的事实以合入后的源码为准，通过读真实 diff（本次发布 vs 上一基线）派生。PRD/Spec 只用于两件事：约束扫描范围，补充"业务含义"的语境。MUST NOT 从 PRD 生成 card 事实：PRD 描述意图，意图常与已落地事实背离，从 PRD 生卡会把偏差固化进权威层。PRD 意图与代码事实的差异沉淀为人工复核队列。

AI 可以草拟 card、接口说明、能力映射；"哪个接口权威、哪个是中间产物、哪个旧实现不能用、兼容切点在哪" MUST 由人确认。

## 4. 资产分层：只人工维护第一类

| 类型 | 示例 | owner |
|---|---|---|
| 耐用的人工判断（低频、高价值、代码推不出） | 哪个实现是线上事实、废弃意图、中间产物认定、兼容切点、业务含义、"这个相似项是陷阱" | 人，带门禁 |
| 机器可派生的事实（随时刷新，禁止手改） | 调用图、依赖边、who-calls-this、最后修改时间、DB schema | 工具，自动 |

手工维护机器可派生的那一列会主动制造腐化。

## 5. 新鲜度：按"权威面"触发，而非变更大小

最伤的权威或版本变更往往是小提交（一次 3 行的路由切换 V1→V2、一次翻转废弃标记）。

- 不以变更行数为轴：2000 行内部功能不碰接口可以不刷；3 行翻转废弃标记或路由版本 MUST 刷新权威层。
- 触发条件是是否触碰权威面：canonical 接口签名、废弃注解、路由/配置、DB schema、兼容窗口。
- 默认节奏绑发布周期；hotfix 逐例人工研判是否要改上下文层。
- 每条废弃或权威判定挂一条指回其诞生压力的理由链（当初解决的事故、重构或 bug）；理由失效则该判定进入退役复核。

## 6. Validation：两类不同的仪器

| 仪器 | 回答 | 角色 |
|---|---|---|
| Dogfooding | 这套方法能不能跑通 | 产品级验证 |
| Frozen Probe Set | 相比上个周期有没有变差 | 防腐检测器 |

真实项目不能当回归基线：每个项目变量都不同，分不清一次糟糕结果是卡片腐化还是项目本来就难。所以另建一个冻结、可重复、每发布周期重跑的小评测集作衰减告警，种子题来自真实歧义案例（见 `assets/context-layer/probe-set.md`）。

- **门禁自检**：每次跑全量探针前先注入一个必然失败的合成样本，断言门禁抓得到；抓不到则门禁失效、流水线红。
- **棘轮**：暂时容忍的腐化债登记成基线清单（过期实体、未清旧标记、批准的例外，各带日期、责任人、复查时间），清单只许变短：出现清单外新腐化失败，清单内已不再腐化也失败、强制删除该条。
- **探针自防腐**：探针的已知正确答案也会过期。每题用 `authority_refs` 挂到它依赖的权威面，被挂权威面一变更，对应探针置 `needs-reconfirm`、暂不计入通过率，等人重新确认后恢复计分；门禁报告列出 `needs-reconfirm` 题数。

## 7. 当前可用程度（诚实标注）

| 组件 | 状态 | 说明 |
|---|---|---|
| capability-registry / card / scene-blueprint | ✅ 模板 + 指南 | 真实内容由团队按指南填 |
| `ctx` discover/get-card/find-scenes/list-services/init | ✅ 可运行 | 读本地 markdown card，关键词匹配 |
| `ctx search-semantic` | ✅ 可运行（零依赖本地向量）| 字符 bigram 余弦 + 可选 synonyms；结果带 freshness/权威标记，`--as-of` 启用过期降权 |
| `ctx probe` | ✅ 可运行 | 机器可判题型 + 门禁自检 + 棘轮 + 衰减报告；`--json` 退出码供 CI |
| 新鲜度按权威面自动触发接入 CI | ⏳ 文档 | 需另接 CI hook |
