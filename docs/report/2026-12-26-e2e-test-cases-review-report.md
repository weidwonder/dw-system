---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-26'
authority_refs:
  - '无'
---

# PRD 收尾端到端测试用例清单与表格导出 · 代码评审门报告

- **评审基点与范围**：`reviewed-through`（`af300265`）..`686399af`（分支 `feat/e2e-test-cases`，无积压）。
- **对象面与轴集合**：命中 **P 程序代码面 + K skill 文档面** → 推出全部 5 条常规轴 **`{A 规范轴, B 忠实轴, C 残留轴, D 文档轴, S skill 原则轴}`**（零裁剪），并叠加厂商中立的 **异构跨模型只读对抗复核**（Codex `gpt-6.3-astra`，`-s read-only`）。
- **最终结论**：五轴与异构对抗复核全部 **P0=0, P1=0 通过**；全仓 772 项测试、`ctx lint-cards`（12 张卡 0 违规）、`ctx gate`（0 error / 0 warning）与临时目录真装验证全部通过。

## 逐轴汇总与闭环记录

| 轴 / 复核源 | 首轮发现 | 终轮结论 | 主要闭环处置 |
|---|---|---|---|
| **A 规范轴** | P0=0, P1=3, P2=1 | **P0=0, P1=0, P2=0（通过）** | `test/e2e-test-cases-skill.test.mjs` 剥离首行标题验 §一 正文防哑闸、全量改精确切段并动态解析 `## 组稿` 步骤号去除硬编码 `9.`；`lib/csv.mjs` 消除重复 `<br>` 替换与冗余布尔分支。 |
| **B 忠实轴** | P0=0, P1=2, P2=4（R4 增量查出 P1=1） | **P0=0, P1=0, P2=0（通过）** | 补齐 `00-流程总纲.md` Step 10 输入；统一 `cellToPlainText` 与 `parseInline` 保留 `` `<br>` ``、嵌套行内代码与 `\<br>` 字面语义；修复 `mergeTables` 重复列名与异构分组、路径冲突与 `EBUSY/EPERM` 提示；修复 `acquireTargetLock` 过期锁/异常分支必经 `deadline` 超时检查并补全 9d 回归测试。 |
| **C 残留轴** | P0=0, P1=0, P2=2 | **P0=0, P1=0, P2=0（通过）** | 替换清单（无被取代物）核销完成；消除 `lib/csv.mjs` 死分支；同步刷新 `capability-registry.md`、`cards/dw-system.md`、`cards/dw-system/人读PRD导出.md` 与 `cards/dw-system/skill文档.md`。 |
| **D 文档轴** | P0=0, P1=3, P2=2 | **P0=0, P1=0, P2=0（通过）** | 扫 `docs/index.md` 现行区全部 **89 篇**文档：**0 篇既有现行文档失准**。已对 `2026-12-24-dw-system-dw-prd-human-eng-spec.md` 与 `2026-07-06-ai-prd-design.md` 补演进注、对齐本次 spec/plan 正文与伪代码、将 `e2e-test-cases-agent.md` §4 收口为纯指针、刷新 11 篇仍准确现行文档的 `last_confirmed: '2026-12-26'`；`docs/REQUIREMENTS.md` 与 coding plan 归档于准出门完成。 |
| **S skill 原则轴** | P0=4, P1=5, P2=5 | **P0=0, P1=0（通过）** | 修复跨 skill 模板路径 `<skills 根>/dw-prd/assets/templates/e2e-test-cases-*.md`、`步骤-8-10-测试.md` 消除「三件事」与第 4 项条数矛盾、`文档治理.md` 去除过期「七条」计数并补目录表、`导出与配图工具.md` 同步 `--check` 不写 `.csv` 与表头筛选规则；恢复 `00-prd生成流程.md` 第 9 步全部原文命题（23,951 / 24,000 B）；补齐披露时机、双版占位符口径、`authority_refs` 防重与术语统一。 |
| **异构跨模型对抗复核（Codex只读，3 轮）** | R1: P0=3, P1=7, P2=1；R2: P0=2, P1=6, P2=2；R3: P0=1, P1=3, P2=1 | **全部实锤项已修复闭环** | 补齐只读资产保护（源稿、原型、独立/行内/标题本地图片、`--assets-dir` 计划渲染 PNG、双向父子输出路径冲突）；实现跨进程同目录原子排他锁 + 双暂存回滚归属校验 + 失败路径 `cleanupWarnings` 透出；实现 CSV 公式注入防护（保留纯负数与 `-`）与重复列名槽位保真；修复 `splitTableRow` Windows 路径 `` `C:\a|b\` `` 闭合反引号与 `findClosingDelim` 跳过代码区间；补齐单元格级 OOXML 断言、3 条 `commitDualOutputs` 注入回滚用例与 Agent 模板全列反向自检。 |

## 刻意保留项与待用户裁定记录

1. **S-10（P2，不改理由）**：`dw-prd` / `dw-prd-human` 的 `description` 不追加「独立基于已有 PRD 生成测试用例清单」触发语，保持聚焦 PRD 场景、避免与 `dw-workflow` Step 8 测试方案误触发抢路由。
2. **S 轴 2.11 需用户判决项**：`dw-prd/references/端到端测试用例清单.md` §三（面向人版表达纪律）要求不出现类名、函数名、代码路径、内部接口名；若未来用于面向开发者的 CLI/SDK 工具产品，是否需要补充「对外公开 CLI 命令与业务文件路径除外」的豁免说明，已在交付总结中提请拍板人定夺。
3. **复利收口**：已将「`cellToPlainText` 先于 `parseInline` 替换 `<br>`」与「合并 CSV 表按纯列名去重及未防公式注入」沉淀为 `engineering-context/cards/dw-system/人读PRD导出.md` 陷阱项，并固化进 `test/prd-human-export.test.mjs` 与 `test/e2e-test-cases-skill.test.mjs` 机器闸。
