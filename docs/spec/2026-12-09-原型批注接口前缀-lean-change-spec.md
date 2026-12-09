---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-09'
authority_refs:
  - 'dw-prd 原型批注框架页面找批注接口的方式：接口前缀与 page 参数相对预览根，由服务注入的 anno-base meta 决定'
  - 'preview.mjs serve / share 发出的原型页带批注接口前缀 meta（renderServedPage 的 annoBase 选项与 withAnnoBase）'
  - 'preview.mjs writeAtomic 临时文件名不可预测、以 wx 独占新建；页面导出副本不带 anno-base meta'
---

# Lean Change Spec（一页）— 原型批注接口前缀

- **Issue / 链接**：N/A（agent-portal 经公网 `/pv/<密钥>/` 路径前缀转发预览时，页面写死根路径的批注接口打不到服务）
- **Owner**：weidwonder
- **写作进度**：已过稿，待合并
- **Triage 复核**：AI/LLM 行为？否。鉴权/安全/设备？否——接口与权限不变，只改页面拼接口地址的方式；原子写的临时文件改为不可预测、独占新建，是加固。跨服务/迁移/不可逆？否——dw-system 自身不调用 agent-portal；接口向后兼容，服务不注入 meta 时页面行为不变；agent-portal 是下游使用方。指标/规则/对外承诺？否。

## 改什么（现状 → 期望）

现状：`anno.js` 用根绝对路径找批注接口（`/__anno/status`、`/__anno/sync` 含关闭页面前的 sendBeacon、`/__anno/ask`），`page` 参数取 `location.pathname`。`preview.mjs serve / share` 把原型放在端口根下，这样可以用；别的服务把预览挂在路径前缀下时（agent-portal 的公网预览地址形如 `https://<预览主机>/pv/<密钥>/子目录/页面.html`），根绝对路径绕过了前缀，`page` 也把前缀算进了页面名，批注写不回。
期望：页面按服务注入的 `<meta name="anno-base">` 找接口，`page` 相对预览根；没有这个 meta 时与现状一致。

**本次功能需求**：

- FR-001 —— 页面读 `<meta name="anno-base" content="…">`，值只认 `./` 或若干个 `../`，表示从页面所在目录回到预览根的相对路径；按 `location.pathname` 解析出预览根作接口前缀，接口地址为「前缀 + `__anno/status|sync|ask`」（含 sendBeacon）。读不到 meta、值不合法时前缀为 `/`；向上越过根时停在根；解析结果以 `//` 开头时也取 `/`（接口只许同源）。
- FR-002 —— `page` 为 `"/" +`（页面路径去掉预览根前缀的部分），前缀不算进页面名。浏览器本地存储键（`prd-anno@2:<页面路径>`）仍用完整路径。
- FR-003 —— `renderServedPage(html, onMissing, { annoBase })` 对原型页在 `</head>` 之前写入 `<meta name="anno-base" content="<annoBase>">`：已有就替换；没有就插在 `<head>` 开始标签之后；连 `<head>` 都没有时插在 doctype 之后，没有 doctype 放最前。`annoBase` 缺省 `./`（`serve` 与 `share` 的页面都在预览根）。只写进响应，磁盘文件不变；非原型页原样返回。导出 `withAnnoBase(html, base)` 供其他服务复用，`base` 不合法时抛错。
- FR-004 —— 页面「下载副本」与手动写文件导出的 HTML 不带 `anno-base` meta（它由服务按发出时的路径注入，不属于原型）。
- FR-005 —— 原子写的临时文件名带随机段，并以独占方式新建（同名已存在、含符号链接，即失败）：原型目录可能被别人写（如托管预览时的受限代理），可预测的名字加上跟随符号链接的写入会被抢先放链接、把内容写到目录外。

## 为什么

agent-portal 的 prd 场景把原型经门户 `/pv/<预览密钥>/` 转发到公网，页面需要在任意路径前缀下找到批注接口；agent-portal 的预览服务改为直接调用本仓 `preview.mjs` 的 `writeAnnotations` 写盘，写盘发生在受限代理可写的目录里，所以原子写要防符号链接。

## 具体改动点

- `dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js` —— 新增 `BASE`、`PAGE_REL`、`askUrl()`；`enc()` 用 `PAGE_REL`；`statusUrl` / `syncUrl` / `askUrl` 以 `BASE` 开头；sendBeacon 改用 `syncUrl()`、ask 改用 `askUrl()`；`serialize` 去掉 `anno-base` meta。
- `dw-system/skills/dw-prd/scripts/preview.mjs` —— 新增导出 `withAnnoBase`；`renderServedPage` 多第三个参数 `{ annoBase }`；`writeAtomic` 临时文件名加随机段、`flag: 'wx'`。
- 测试：`test/prototype-annotations.test.mjs`（vm 桩跑接口前缀与 page；三个接口地址；serialize 静态断言）、`test/prototype-share.test.mjs`（share 发出的页面、`withAnnoBase` 与 `renderServedPage`）、`test/prototype-preview.test.mjs`（旧字面量断言改为不带前导斜杠；原子写静态断言）。

## 影响范围 / 不做什么

- 影响：页面拼接口地址的方式与服务发出页面的字节（多一个 meta）；原子写的临时文件名。
- **不做**：不改服务端 `/__anno/*` 路由、请求与响应形状、`ask` / `wait` 语义；不迁移浏览器本地存储键；不改 `file://` 打开时的手动写文件与下载副本路径（除 FR-004）；不让 `serve` / `share` 支持子目录。
- 既有系统清单：
  - 页面接口地址：`dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#sync`、`#probe`（卡片 `engineering-context/cards/dw-system/原型批注同步与共享.md〈写回方式〉`）。
  - 发出的页面：`dw-system/skills/dw-prd/scripts/preview.mjs#renderServedPage`（同卡〈共享与站点表〉；`docs/spec/2026-12-04-dw-system-原型局域网多人批注-eng-spec.md` FR-017）。
  - `page` 参数语义：同 eng-spec §3.1。
  - 原子写：`dw-system/skills/dw-prd/scripts/preview.mjs#writeAtomic`（同卡〈原子写〉）。
  - 下游：agent-portal `scenarios/prd/tools/serve.mjs` 调用 `renderServedPage`、`writeAnnotations` 等导出。
- 本次补的卡片：`engineering-context/cards/dw-system/原型批注同步与共享.md` 的〈共享与站点表〉〈写回方式〉〈原子写〉三行与一条陷阱项（挂在路径前缀下的服务必须注入 `anno-base`；合法值规则两处同改）。

## 兼容取舍

- 服务发出的原型页多一个 `<meta name="anno-base">` —— 谁在依赖：依赖「响应等于磁盘文件」的脚本（4.1.0 已声明响应不等于磁盘文件）—— 用户决定：视为已被 4.1.0「响应不等于磁盘文件」的约定覆盖，不另列不兼容 —— 确认于 2026-12-09 —— 拍板人 weidwonder（原话「全部按照建议，直接合并」）
- 其余（新框架配旧服务前缀退回 `/`、`file://` 不发请求、本地存储键不变、临时文件名不对外）不改变既有可观察行为，无需拍板。

## 过稿记录

- 2026-12-09｜待过稿：拍板人经协调者同意了需求与做法（服务注入 `<meta name="anno-base">`，读不到退回 `/`），本页未经他过目｜拍板人 weidwonder｜实验分支，不合并；合并前请他过目并对上面的兼容取舍表态。
- 2026-12-09｜拍板人原话「全部按照建议，直接合并」，视为本次过稿不另看、兼容取舍全部同意建议｜拍板人 weidwonder。

## 替换清单

| 被取代物 | 类型 | 取代者 | 处置 | 保留理由 + 到期日 |
|---|---|---|---|---|
| `anno.js` 里写死的根路径接口地址：`"/__anno/status?page="`、`"/__anno/sync?page="`（含 sendBeacon 的拼接）、`"/__anno/ask?page="`，以及 `enc()` 对完整 `PAGE` 编码 | 页面代码 | `BASE` + `statusUrl` / `syncUrl` / `askUrl`，`enc()` 用 `PAGE_REL` | 删除 | — |
| `writeAtomic` 的可预测临时文件名与跟随符号链接的写入 | 函数实现 | 随机段 + `flag: 'wx'` | 删除 | — |

## 验收标准

- [x] AC-001 用 vm 桩跑 `anno.js`：`/pv/K/sub/b.html` + `../` 时探测与同步打到 `/pv/K/__anno/…`、`page=%2Fsub%2Fb.html`；根层页 `./`、无 meta、空值、非法值、越根、编码过的路径、`//` 开头的路径各一例；本地存储键仍按完整路径 —— 满足：FR-001、FR-002
- [x] AC-002 三个接口地址都等于「前缀 + `__anno/<端点>?page=` + 相对页面名」（status 另带 `client`）；sendBeacon 用 `syncUrl()` —— 满足：FR-001
- [x] AC-003 `share` 发出的每页带且只带一个 `content="./"` 的 meta，磁盘文件不含它；`withAnnoBase` 插入位置、替换、幂等、`<header>` 不当 `<head>`、没有 `<head>` 时插在 doctype 之后、只看 `</head>` 之前、非法值抛错；`renderServedPage` 可指定前缀，非原型原样 —— 满足：FR-003
- [x] AC-004 `serialize` 去掉 `anno-base` meta（静态断言） —— 满足：FR-004
- [x] AC-005 `writeAtomic` 的临时文件名带随机段、以 `wx` 新建（静态断言）；既有并发写与原子写用例不变 —— 满足：FR-005

## 如何验证

- [x] `node --test test/*.test.mjs`：655 条，649 过；失败的 2 条（`ctx-dependency-cards`、`ctx-domain-cards` 的 unreadable 用例）在 main 上同样失败，与本次无关。
- [x] 代码评审门：对象面 P + K，轴 A/B/C 一组、D 一组；首轮 D 轴 P1 三条（本页模板节与过稿记录、12-04 eng-spec 的 page 定义）已改，A/B/C 无 P0/P1、P2 已处置大半；复核轮两组均无 P0/P1（2026-12-09）。第三轮（本页记拍板结论，范围 `8346bfe..HEAD`，只改 docs/，轴 {D}）无 P0/P1，提出的 3 条存量 P2（12-04 eng-spec 兼容取舍状态、索引行、overview 子文档路线状态）已改；原始报告在 `.tmp/review/round3/D-dw-system.md`。

## 回滚方式

revert 本分支的提交；agent-portal 的预览服务自己注入 meta，dw-system 回滚后只影响经路径前缀转发时的写回。
