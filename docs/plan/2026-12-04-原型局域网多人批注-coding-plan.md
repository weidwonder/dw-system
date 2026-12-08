---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-04'
authority_refs:
  - 'preview.mjs 的纯函数接口：scanTags、fingerprint、withFileLock、mergeAnnotations、resolvePerson、allocPrefix、nextSuffixName、nextMark、mapPeopleByName、resolveAnchor、applyAnchors、assertAnnoOnlyChange、writeAnnotations（从 preview.mjs 导出）'
  - 'preview.mjs 的 share / import / wait 子命令与 --host / --ask-ai 参数'
  - '/__anno/status、/__anno/sync、/__anno/ask、/__anno/wait 四个端点与 POST /save 的 410'
  - 'anno.js 的页面侧函数：fingerprint、RETRY 常量、保存状态机、导出函数'
---

# 原型局域网多人批注 Coding Plan

> 需求与设计：`docs/spec/2026-12-04-dw-system-原型局域网多人批注-eng-spec.md`（权威）、同目录 PRD 与 Overview。拍板结论（§8.1 十六条、§8.2 替换清单、§11.1 表一）已定，本 plan 不重开。

**Goal:** 原型在局域网里多人同时批注，批注由本机服务合并写回；写不进时醒目提示并可导出、补写；可导入别人发来的批注；可选"让 AI 调整"；图钉外观反映处理状态并服从浮层遮挡。
**Architecture:** 页面只提交批注数据到 `/__anno/sync`；`preview.mjs` 的服务在跨进程文件锁内合并、定位锚点、写前后置校验后原子写盘；`serve` 与 `share` 共用一个服务函数，差别只在站点表；服务发出的页面里临时换上当前框架并打序号戳。
**Tech Stack:** 纯 Node.js ESM（≥20）、原生浏览器 JS/CSS，零第三方依赖；测试用 `node:test`。
**Worktree:** /Users/weidwonder/projects/dw-system/.worktrees/prd-lan-share
**Task Branch:** feat/prd-lan-share
**目标主分支:** main

---

### Task 1：R11 红回路与图钉层级 1

**Slice:** 先有判红的结构断言（本座位浏览器被系统拒绝，浏览器回路在可运行时才跑），再把图钉层级降到 1、改纪律与三处文档同数。 ｜ **依赖：** 无

**满足:** FR-023

**Files:**
- Create: `test/prototype-overlay-pin.test.mjs`
- Modify: `dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.css`、`dw-system/skills/dw-prd/references/UI原型纪律.md` §8.4、`test/prototype-annotations.test.mjs`（层级用例改写）
- 回路探针：`.tmp/prd-lan-share/r11-probe*.html`、`gen-r11.mjs`

**Interfaces:**
- Produces: 图钉层级 1；纪律写明浮层层级不小于 2、严格小于 890。

- [ ] **Step 1: 写失败测试** — 结构断言（`.anno-pin` 层级小于 2；三处文档上限等于 `.anno-notes-panel` 层级）与浏览器回路（找得到可运行的 Chromium 系浏览器才跑，否则 `t.skip` 写明原因）
- [ ] **Step 2: 跑测试确认失败** — Run: `node --test test/prototype-overlay-pin.test.mjs` Expected: 结构断言 FAIL（现为 880）
- [ ] **Step 3: 改 anno.css 与纪律文档**
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: commit**

---

### Task 2：服务端纯函数与写入锁

**Slice:** 批注数据的合并、署名、定位、校验、加锁写入，全部是可直接 import 的纯函数，`slot` / `reply` / `screen` 接上锁与多值锚点。 ｜ **依赖：** 无

**满足:** FR-005, FR-006, FR-007, FR-008, FR-009, FR-010, FR-026, FR-027, FR-028, FR-029, FR-030, FR-031, FR-032

**Files:**
- Modify: `dw-system/skills/dw-prd/scripts/preview.mjs`（新增上述导出；`cmdSlot`、`cmdReply`、`cmdScreen`、`cmdCheck`、`cmdAnnotations`、`anchorLines`、`appendReply`）
- Create: `test/prototype-sync.test.mjs`

**Interfaces:**
- Produces（均自 `preview.mjs` 导出）：`scanTags(html, from, to)`、`fingerprint(tag)`、`layoutHash(html)`、`contentHash(html)`、`withFileLock(file, fn)`、`mergeAnnotations(disk, incoming, ctx)`、`resolvePerson(people, me)`、`allocPrefix(name, people)`、`nextSuffixName(base, people)`、`nextMark(person, data)`、`mapPeopleByName(target, source)`、`resolveAnchor(html, loc)`、`applyAnchors(...)`、`assertAnnoOnlyChange(old, next)`、`writeAnnotations(file, incoming, ctx)`。形状以 spec §4.3–§4.9、§4.11 为准。

- [ ] **Step 1: 写失败测试**（AC-005、AC-006 纯函数部分、AC-007、AC-016 校验与注入、AC-021、AC-031–AC-034、AC-036 纯函数部分）
- [ ] **Step 2: 跑测试确认失败**
- [ ] **Step 3: 实现，并让 slot / reply / screen 走锁、reply 删重读循环、`--to` 接受标记**
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: commit**

---

### Task 3：服务、share、import、wait

**Slice:** `serve` 与 `share` 共用服务函数，提供四个端点，`/save` 回 410；`import` 与 `wait` 子命令；`--ask-ai` 开关。 ｜ **依赖：** Task 2 的纯函数

**满足:** FR-001, FR-002, FR-003, FR-004, FR-015, FR-017, FR-018, FR-019, FR-020, FR-021, FR-024, FR-033

**Files:**
- Modify: `dw-system/skills/dw-prd/scripts/preview.mjs`（`cmdServe` 改写为共用服务函数、`HELP`、`parseArgs`、`main`；新增 `cmdShare`、`cmdImport`、`cmdWait`；删 `LOOPBACK`、`serializeWrite`、`/health`、旧 `/save` 逻辑）
- Create: `test/prototype-share.test.mjs`
- Modify: `test/prototype-preview.test.mjs`（按表一替换服务侧用例）、`test/fixtures/` 下旧框架原型夹具

**Interfaces:**
- Consumes: Task 2 的导出。
- Produces: 端点形状按 spec §3.1；命令行按 §3.2。

- [ ] **Step 1: 写失败测试**（AC-002/003/004/006 端到端/008/012 服务端/013/014/015/016 HTTP/017/018/023/030/033/035/037）
- [ ] **Step 2: 跑测试确认失败**
- [ ] **Step 3: 实现**
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: commit**

---

### Task 4：页面框架

**Slice:** `anno.js` 改为只提交批注数据；署名输入框与重名询问；保存状态机、退避重试、未保存横幅、滞留批注补写；轮询与"让 AI 调整"按钮；标记、已处理外观、复制 JSON 新格式。 ｜ **依赖：** 协议形状（spec §3.1），不依赖 Task 3 的实现

**满足:** FR-012, FR-013, FR-014, FR-016, FR-019, FR-021, FR-022, FR-027, FR-028, FR-029, FR-030, FR-031

**Files:**
- Modify: `dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js`、`anno.css`
- Modify: `test/prototype-annotations.test.mjs`、`test/prototype-preview.test.mjs`（页面侧用例：自动回写、横幅）、`test/prototype-framework.test.mjs`（如受影响）

**Interfaces:**
- Consumes: spec §3.1 端点形状。
- Produces: 页面 `fingerprint` 与服务端同算法；`RETRY = [2, 4, 8, 16, 32, 60, 60, 60]` 常量。

- [ ] **Step 1: 写失败测试**（AC-010、AC-011、AC-012 页面部分、AC-014、AC-019、AC-030、AC-032 页面部分）
- [ ] **Step 2: 跑测试确认失败**
- [ ] **Step 3: 实现**
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: commit**

---

### Checkpoint：Task 1–4 之后
- [ ] `node --test test/*.test.mjs` 除两条 `unreadable：` 的 ctx 卡片用例外全绿
- [ ] 长链路端到端（AC-023）可用

### Task 5：文档、卡片、CHANGELOG、实现报告

**Slice:** skill 文档、卡片、需求真相源、TODO、决策记录、索引、CHANGELOG 与实现报告落齐，体积闸与交叉引用闸通过。 ｜ **依赖：** Task 1–4

**满足:** FR-025

**Files:**
- Modify: `dw-system/skills/dw-prd/references/原型批注框架.md`、`UI原型纪律.md`、`00-prd生成流程.md`、`dw-system/skills/dw-prd/SKILL.md`、`engineering-context/cards/dw-system/原型工具.md`、`engineering-context/cards/dw-system.md`、`docs/REQUIREMENTS.md`、`docs/TODO.md`、`docs/index.md`、`CHANGELOG.md`
- Create: `docs/decisions/0014-原型批注改为服务端合并写回.md`、`docs/report/2026-12-04-原型局域网多人批注-实现报告.md`

- [ ] **Step 1: 改文档并跑体积闸与交叉引用闸** — Run: `node --test test/*.test.mjs`
- [ ] **Step 2: 人工实测并写报告**
- [ ] **Step 3: commit**

---

## Risks and Mitigations
| Risk | Impact | Mitigation |
|---|---|---|
| 本座位浏览器被系统拒绝，R11 浏览器回路与页面交互跑不起来 | M | 结构断言先判红；切出页面函数在 `vm` 里真跑；浏览器回路 `t.skip` 并在报告写明 |
| `00-prd生成流程.md` 体积余量只有 151 字节 | L | 超限则把预览服务说明整体搬进 `原型批注框架.md`，原处留指针；不抬上限 |
| 页面与服务端指纹算法两份副本漂移 | M | 测试从两侧各取函数对同一批输入比对；卡片陷阱项写明服务端为权威 |
| Task 3 与 Task 4 并行改动测试文件冲突 | L | 按表一的用例名划分归属，各自只提交自己的文件 |

## 替换清单核销（来自 spec §8.2）

实测引用数是在 `dw-system/`、`install.mjs`、`engineering-context/`、`docs/REQUIREMENTS.md`、`docs/TODO.md` 里按旧名字 grep 的命中行数，不含 `test/` 里断言"已删除"的反向用例与旧框架夹具 `test/fixtures/prototype-legacy-framework/`（夹具里保留旧实现是故意的）。

| 被取代物 | 删除任务 | 实测引用数 | 核销 |
|---|---|---|---|
| `cmdServe` 的 `POST /save` 旧分支（现只回 410）、`GET /health`、`serializeWrite`、`LOOPBACK`、单文件路由、`cmdReply` 重读循环 | Task 2、Task 3 | 0（`serializeWrite` / `LOOPBACK` / `If-Match` / `/health` 在 `dw-system/` 与 `install.mjs` 零命中；`preview.mjs` 里无重读循环）；`test/` 另有 3 处反向断言 | ✅ |
| `anno.js` 的 `write`、`serializeWith`、`adoptLatest`、`mergeById`、旧 `retry` 与固定 4 秒重试、`servedOk`、`explainOnce`、`docVersion`、整页 `sendBeacon("save?v=…")`、按 `updatedAt` 的 `load`、旧 `copyJson` | Task 4 | 0（框架目录零命中；`retryTimer` 现在是退避重试的新计时器，同名不同物） | ✅ |
| `anno.css` 的 `z-index: 880`、中性灰已回复；`UI原型纪律.md` §8.4 的"上限是 880" | Task 1、Task 4 | 0（`dw-system/`、`engineering-context/`、`docs/REQUIREMENTS.md` 里 880 作上限的写法零命中） | ✅ |
| 卡片陷阱项与旧描述（`mergeById`、页面算哈希判冲突、版本化写回）、`docs/TODO.md` 第 45 行 | Task 5 | 0（`engineering-context/` 零命中；`docs/TODO.md` 里图钉被遮挡条目已删） | ✅ |
| 现有测试中锁旧协议的用例（表一） | Task 3、Task 4 | 0（`test/prototype-preview.test.mjs`、`prototype-annotations.test.mjs` 里旧协议用例已替换为新协议用例；剩余命中均为"已删除"反向断言） | ✅ |

## 完成与自动合并

- [ ] 代码评审门通过（由主会话在合并前执行；本任务不合并）
- [ ] 需求覆盖核销：FR-001…033（FR-011 已撤销）每条被某个 Task 的 `满足:` 引用
- [ ] 替换清单逐条核销
- [ ] worktree 状态干净，全部改动已提交
