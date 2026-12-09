---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-09'
authority_refs:
  - 'dw-prd 原型批注框架页面找批注接口的方式：接口前缀与 page 参数相对预览根，由服务注入的 anno-base meta 决定'
  - 'preview.mjs serve / share 发出的原型页带批注接口前缀 meta（renderServedPage 的 annoBase 选项与 withAnnoBase）'
---

# Lean Change Spec（一页）— 原型批注接口前缀

- **Issue / 链接**：N/A（agent-portal 经公网 `/pv/<密钥>/` 路径前缀转发预览时，页面写死根路径的批注接口打不到服务）
- **Owner**：weidwonder
- **写作进度**：Done
- **Triage 复核**：AI/LLM 行为？否。鉴权/安全/设备？否——接口与权限不变，只改页面拼接口地址的方式。跨服务/迁移/不可逆？跨仓：agent-portal 的 prd 场景预览服务依赖本改动；无数据迁移。指标/规则/对外承诺？否。
- **流程形态**：改动小、接口不变，用本页一页说明，同时充当改动清单与兼容取舍记录。

## 背景

`anno.js` 用根绝对路径找批注接口：`/__anno/status`、`/__anno/sync`（含关闭页面前的 sendBeacon）、`/__anno/ask`，`page` 参数取 `location.pathname`。`preview.mjs serve / share` 把原型放在端口根下，这样可以用。别的服务把预览挂在路径前缀下时（agent-portal 的公网预览地址形如 `https://<预览主机>/pv/<密钥>/子目录/页面.html`），根绝对路径绕过了前缀，`page` 也把前缀算进了页面名，批注写不回。

## 要达到的效果

- **FR-001 页面按服务给的前缀找接口。** 页面读 `<meta name="anno-base" content="…">`，值只认 `./` 或若干个 `../`，表示从页面所在目录回到预览根的相对路径；按 `location.pathname` 解析出预览根路径作接口前缀，接口地址为「前缀 + `__anno/status|sync|ask`」。读不到 meta、值不合法时前缀为 `/`，与改动前一致；向上越过根时停在根。
- **FR-002 page 参数相对预览根。** `page` 为 `"/" +`（页面路径去掉预览根前缀的部分），前缀不算进页面名；页面路径不在预览根下时用完整路径。浏览器本地存储键（`prd-anno@2:<页面路径>`）仍用完整路径，不迁移。
- **FR-003 preview.mjs 注入 meta。** `renderServedPage(html, onMissing, { annoBase })` 对原型页在 `</head>` 之前写入 `<meta name="anno-base" content="<annoBase>">`：已有就替换、没有就插在 `<head>` 开始标签之后、连 `<head>` 都没有就放在最前；`annoBase` 缺省 `./`（`serve` 与 `share` 的页面都在预览根）。注入只写进响应，磁盘文件不变；非原型页原样返回。导出 `withAnnoBase(html, base)` 供其他服务复用，`base` 不是 `./` 或若干个 `../` 时抛错。

## 验收

| 编号 | 场景 | 覆盖 FR |
|---|---|---|
| AC-001 | 用 vm 桩跑 `anno.js`：`/pv/K/sub/b.html` + `../` 时探测与同步打到 `/pv/K/__anno/…`、`page=%2Fsub%2Fb.html`；`./` 根层页、无 meta、空值、非法值、越根各一例，后四者前缀为 `/`；本地存储键仍按完整路径 | FR-001, FR-002 |
| AC-002 | `share` 发出的每页带且只带一个 `content="./"` 的 meta，磁盘文件不含它；`withAnnoBase` 插入位置、替换、幂等、`<header>` 不当 `<head>`、只看 `</head>` 之前、非法值抛错；`renderServedPage` 可指定前缀，非原型原样 | FR-003 |

测试：`test/prototype-annotations.test.mjs`〈接口前缀〉、`test/prototype-share.test.mjs`〈share：每页带当前框架与序号戳…〉与〈批注接口前缀：withAnnoBase…〉。

## 兼容取舍

| # | 取舍 | 结论 |
|---|---|---|
| 1 | 新 `anno.js` 配旧服务（不注入 meta） | 前缀退回 `/`，行为与改动前一致 |
| 2 | 旧 `anno.js`（文件里内嵌、`file://` 打开）配新服务 | 经 `serve` / `share` 打开时服务换上当前框架，不受影响；`file://` 不发请求 |
| 3 | 注入 meta 改变了服务响应的字节 | 已有的「响应不等于磁盘文件」约定（4.1.0）覆盖，不另列不兼容 |
| 4 | 本地存储键是否改成相对路径 | 不改：改了会让经 `serve` / `share` 暂存的批注认不回 |

## 过稿

改动不触及用户可见行为与权限，按微改处理；拍板人 weidwonder 在 2026-12-09 的跨仓任务（agent-portal 公网预览）里要求本改动。合并前请他过目。
