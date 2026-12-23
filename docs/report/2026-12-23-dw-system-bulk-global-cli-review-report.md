---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-23'
authority_refs:
  - '无（本报告为全局 bulk 跨仓触发入口对齐分支的代码评审门记录）'
---

# 全局 bulk 跨仓触发对齐 · 代码评审门报告

- **评审范围**：`dw-system` 任务分支 `feat/bulk-global-cli-compat`（基点 `main`）
- **对象面**：K（skill 文档面：`dw-code-facts`、`dw-workflow`）+ 配套测试（`test/change-awareness.test.mjs`，不单独构成 P 面）+ `docs/`
- **轴集合**：`{A 规范轴（含哑闸核查）, D 文档轴, S skill 原则轴}`（三组独立子代理）
- **最终结论**：**0 P0 / 0 P1 / 0 P2**（两轮评审全部清零）

## 第一轮发现与处置

- **A 规范轴**：2 条 P1（裸命令前缀左边界正则防子串碰撞、降级条件与不阻断方向正则）、1 条 P2（跨 `skillCorpus` 拦截 `bulk.mjs` 残留）→ 全部修复。
- **D 文档轴**：3 条 P1（`2026-09-16` spec 指针刷新、`2026-12-22-repo-bulk-compat` 收窄 `authority_refs` 消重、`CHANGELOG.md` 未发布节内口径自洽）、2 条 P2（新 spec 行号与 `last_confirmed`、`docs/index.md` 修订指针）→ 全部修复。
- **S skill 原则轴**：2 条 P1（补齐 Windows `%USERPROFILE%\.bulk\bin\bulk.cmd` 兜底、拆分两类降级留痕口径）、1 条 P2（区分校验阻断非零退出码与执行异常报错）→ 全部修复。

## 第二轮复审结果

- **A / D / S 三轴**：均为 **0 P0 / 0 P1 / 0 P2（本轴无发现）**；全量测试 723/723 通过、`ctx lint-cards` 0 违规。
