# AI / LLM 工作流 Overlay（core）

> 需求含 AI/LLM 功能（模型推理参与功能行为）时，先按基础规范写完 eng-spec 骨架，再把本 overlay 的 AI 契约叠加进同一份 spec 的对应章节（例如"接口契约"里补输出校验，"降级"里补模型不可用兜底），不另起一份 AI spec。AI 契约同样守 `spec写作纪律.md`：不留占位符，阈值、上限、指标写具体数值。

## 何时叠加：判定边界

需要叠加的情形：生成、总结、分类、检索增强问答、排序或推荐、OCR、语音或手写识别、内容审核、固定 prompt 工作流。

- 模型只在确定性软件主导下辅助受限步骤：用本 overlay 即可。
- 命中下列任一即属 **AI Agent 主导场景**，另 MUST 加载 `agentic-principle`（见下节）：模型做开放式多步规划；模型直接调用工具、接口、数据库、脚本或 MCP server；模型未经确定性闸门即创建、修改、删除、发送、审批、排程、购买或变更权限；模型记忆跨会话影响未来决策。

## Agentic 应用：MUST 加载 agentic-principle

命中上面的 AI Agent 主导场景时，`agentic-principle` 与本 overlay 并用，分工如下：

| 关注点 | 归谁 |
|---|---|
| Agent 系统怎么设计：场景选型与编排、Agent 与工具边界、系统提示词、模型档位、并发与注意力预算、多 Agent 信息传递、工具授权分级与审批闸门、注入防护与输出安全检查、在既有 agent 上加能力、步骤级用例与评测、调试模式与切片留存、单环节回放 | `agentic-principle` |
| 每次推理的运行期契约怎么写进 spec：确定性边界、能力契约、版本 pin、输出校验、置信度路由、安全管线、降级、预算准入、eval 门、可观测、数据边界、可审计 | 本 overlay |

安全两边都要做：链路安全（不可信内容在 Agent、工具、子 Agent 之间怎么传播、在哪一层拦、审批闸门怎么落成确定性代码）归 `agentic-principle`；单次推理的安全（这一次调用的输入过滤、输出内容检查、安全失败 fail-closed）归本 overlay。

用它的三处：

1. spec 设计（Step 2 与 Step 4）：先按它定场景分类、Agent 划分与信息传递链路，再回本 overlay 补运行期契约。它产出的设计文档写进 `docs/spec/`（按 `dw-doc-governance`，不用它默认的 `docs/specs/`）。
2. 开发（Step 6 与 Step 7）：系统提示词、工具描述、并发拆分照它的规则写。
3. 代码评审门：增派 agent 架构轴子代理，按它 `SKILL.md` 的评审入口跑全部评估项（见 `dw-review-gate`）。

在既有 agent 上只新增 skill、工具或服务、而场景选型、编排模式与 agent loop 不动时，走它的增量入口，判定与退回条件以它为准。

两个 skill 独立演进，MUST NOT 互相搬运内容，本 overlay 只给指针。它不在场时，MUST NOT 用本 overlay 顶替 agent 架构设计或临时自编一套：告知用户它缺失（重跑安装器，或 `git clone https://github.com/weidwonder/agentic-principle.git`），并在 spec 里把架构选型标为"待补"。

## 硬规则（不可协商，MUST）

任何含 AI 的 spec 都 MUST 显式满足以下四条：

1. **fail-closed**：安全检查失败（包括拦截逻辑自身出错）时 MUST 抑制输出并走兜底，不能把未审的模型输出放出去。
2. **never-lose-work**：失败、低置信或不安全的推理 MUST NOT 破坏或阻断用户正在进行的工作；保留用户输入与当前状态，给出可恢复的错误或兜底。
3. **变更必过 eval 才能上线**：prompt 或模型版本的任何改动都是行为变更，MUST 过 eval 质量门才能发布。模型 ID 与版本 MUST pin，禁用 floating "latest" 别名。
4. **预算是准入控制**：token、成本、限流 MUST 作为请求准入的第一道闸（超预算或功能关闭就早拒），不只是事后报表。

## AI.1 确定性边界（Software-First，写进问题陈述）

- 权限、工作流状态、校验、持久化、提交、审批、计入记录的评分、回滚 MUST 由确定性代码决定。
- 模型只产出输入，任何模型输出 MUST 先过确定性校验才能影响状态。
- spec MUST 用编号列表写清哪些决策 MUST NOT 依赖模型输出（例：`计入记录的评分 MUST NOT 直接取自模型输出；模型只提议，由确定性规则或人确认。`）。
- 问题陈述里加一个 **AI Trust Boundary** 块：模型是建议方，确定性代码决定；调用成功也要先过输出校验才能改状态；模型不可用或低置信时降级到已定兜底，不让用户的工作失败。

## AI.2 AI Capability Contract（每个 PRD Capability Card 一份）

PRD 里每张 AI Capability Card，spec MUST 定义一份按名字或 ID 可追溯回它的能力契约，写清：

- 能力 ID 与名称、触发（什么请求或事件调用它）。
- 输入：每个送往模型的字段、类型与来源，标出 PII 及在边界如何最小化或脱敏。
- 输出契约：要求返回的结构化 schema。
- 自主级别四选一：`suggestion-only`、`assisted-action`、`controlled-automation`、`high-impact-automation`。面向终端用户的行为默认前两档；`high-impact-automation` MUST 命名人工监督闸门。
- 人工控制：谁能覆盖、关闭、复核什么。
- 允许与禁止行为：从 PRD 重述成尽量机器可校验的约束（如 `MUST NOT 含最终答案`，由安全管线强制）。
- 兜底：指向降级路径。
- 风险级别 `low` / `medium` / `high`，对齐 PRD；`high` MUST 把 eval 质量门列为上线阻断项。

能力契约对每个 AI 能力都要填，Agentic 应用也不例外。

## AI 契约清单（叠加到 spec）

每项写到可执行、可验证：

| 契约项 | 要写清什么 |
|---|---|
| 模型与 prompt 版本化 | 模型 ID（pin，禁 latest）、推理参数（temperature、top_p、max_tokens、stop、JSON-mode）；prompt 存哪、怎么版本化（版本串或哈希，随每次推理记录）、怎么回滚、哪些变更必须重跑 eval |
| 推理请求生命周期 | 有序步骤：准入（鉴权、功能开关、预算预检，超预算或关闭则早拒）；入参组装、PII 最小化与输入安全过滤；渲染 pinned prompt；带命名超时调用模型；输出校验；置信度路由；安全过滤；落审计并返回。区分可重试（timeout、429、5xx）与不可重试（校验失败走兜底、鉴权失败直接失败）；写出并发与限流公式、退避公式与最大重试次数；枚举边界：超时、429 与 5xx、输出畸形、安全不过、低置信、部分流、飞行中超预算、模型下线 |
| 输出契约与校验 | 期望结构（JSON schema、字段、枚举、范围、跨字段不变量），优先结构化输出；schema 违规时写清有上限的 re-ask（写明上限）还是立即兜底；自由文本也过确定性内容检查（如 `MUST NOT 含最终答案`、阅读级别、长度）；校验失败的输出 MUST NOT 以有效面目触达用户，一律走兜底 |
| 置信度路由 | 置信度到动作的表（Above、Below、Failure 三档）；置信度来源（模型分、校准代理或"不可用"）；阈值做成可调配置；needs-review 由谁在哪审；无置信度信号时走更保守的分支 |
| 安全管线 | 输入注入与越狱防护（不可信文本 MUST NOT 覆盖系统指令）；逐条命名的输出检查（违禁内容、最终答案泄漏、PII 索取等）；升级路径（含未成年人转可信成人或人工）；安全失败 MUST fail-closed；每个 verdict 给机器可读码（如 `safety_answer_leak`、`safety_injection_detected`） |
| 降级回退 | 已审核的兜底内容与手动或无 AI 路径；never-lose-work 不变量；列出降级触发器：provider 不可用、超时、超预算、输出无效、低置信、安全拦截、开关关闭、离线 |
| 成本与 token 预算 | 单请求限额（最大输入 token 与截断规则、最大输出 token、超时）与用户、租户、全局预算；预算耗尽是确定性准入规则（拒绝、排队或降级）；429 到退避到兜底的映射；token 与成本记账及去重公式 |
| eval 质量门 | 区分确定性一致性（准入、校验、路由、兜底、安全接线、预算，精确测）与统计性一致性（模型质量，跑 eval 集）；eval 集切片（年龄段、课纲、误解案例、注入越狱、有害、隐私泄漏、偏见、多语言）；每个指标的数值上线线；prompt 或模型变更必过 eval；跳过的报 skipped，不算 passed；`high` 风险阻断上线 |
| 可观测性 | 每次推理记录 `capability_id`、`prompt_version`、`model_id` 与参数、`request_id` 或 `trace_id`、输入输出 token 数、`latency_ms`、`confidence`（或 `not_available`）、`safety_verdict`、`outcome`（served、served_fallback、needs_review、suppressed、error）与原因；日志体 PII 脱敏，MUST NOT 记密钥或完整凭证。这些元数据回答不了模型当时看到了什么，所以 spec 另 MUST 写一个可开启的调试模式：开启时留存本次推理的完整 request 与 response，生产默认关闭，写入时脱敏，MUST 定留存期。Agentic 应用的字段、开关粒度与单环节回放按 `agentic-principle` 的 D12；非 Agentic 的 AI 功能至少留存渲染后的实际 prompt 与原始返回，且开启 MUST 不需要改代码 |
| 数据与训练边界 | 哪些数据能进 prompt、能否用于训练（未成年人数据默认 MUST NOT）、脱敏要求、留存期（不接受无限期）、区域与合规路由 |
| 可审计性 | 关键决策可复现（保留 prompt 版本、输出与快照组成的审计元组）；写明存储与留存期；assisted-action 及以上要有操作者可见的审计轨，足以解释为什么这样做 |
