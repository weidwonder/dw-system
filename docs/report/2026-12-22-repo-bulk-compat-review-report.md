---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-22'
authority_refs:
  - '无（本报告为 repo_bulk 协同适配分支的代码评审门记录）'
---

# repo_bulk 协同适配 · 代码评审门报告

- **评审范围**：`dw-system` 任务分支 `feat/repo-bulk-compat`（基点 `main`）
- **对象面**：P（程序代码面：`install.mjs`、`commands.js`）+ K（skill 文档面：`dw-code-facts`、`dw-workflow`）
- **轴集合**：`{A 规范轴, B 忠实轴, C 残留轴, D 文档轴, S skill 原则轴}`（分三组独立子代理评审）
- **最终结论**：**0 P0 / 0 P1 / 0 P2**（两轮评审 + Windows ESM 导入路径修复后全部清零）

## 第一轮发现与处置

- **A 规范轴**：1 条 P1（`test/change-awareness.test.mjs` FR-003 断言未绑定否定语义）→ 已改为绑定语义正则并反向自检。
- **B 忠实轴**：1 条 P1（`chooseProjectDocsInGit` 缺交互 `[Y/n]` 与非 TTY 无 `--yes` 测试）、1 条 P2（`dependency.md:4` 漏收窄主语）→ 均已修复。
- **C 残留轴**：本轴无发现（§8.2 替换清单 2/2 核销，`安装主干.md` 卡片已刷新）。
- **D 文档轴**：2 条 P1（`2026-08-30` 归档 spec 漏插归档头注；`2026-09-16` 现行 spec 部分失准待括注）、1 条 P2（`2026-09-22` spec 权威面边界括注）及 4 篇仍准确 spec `last_confirmed` 刷新 → 全部落盘。
- **S skill 原则轴**：5 条 P1（补齐 `.bulk/scripts/bulk.mjs` 向上探测与可执行入口、澄清 §10.2 步骤 1–3 替代与 4–5 必做衔接、补齐命令不可用自动降级边界、收窄 `dependency.md:4` 主语、修正 `确认门.md`「自动降级」与留痕落点）、3 条 P2（恢复 `commands.js` `MUST NOT` 模态、`dependency.md` blockquote 空行、统一术语「可选跨仓元信息」）→ 全部修复。

## 第二轮复审与最终核销

- **S skill 原则轴**：0 P0 / 0 P1 / 0 P2（本轴无发现）。
- **D 文档轴**：0 P0 / 0 P1 / 0 P2（本轴无发现）。
- **B 忠实轴 / C 残留轴**：0 P0 / 0 P1 / 0 P2（本轴无发现）。
- **A 规范轴**：发现 1 条新 P1（`test/install-and-doc-governance.test.mjs:621` 动态导入裸绝对路径在 Windows 上会报 `ERR_UNSUPPORTED_ESM_URL_SCHEME`）→ 已改为 `pathToFileURL(installer).href`，全量 `node --test test/*.test.mjs`（723/723）与 `ctx lint-cards`（0 违规）全绿。
