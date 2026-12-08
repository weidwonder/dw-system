---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-08'
authority_refs:
  - '原型预览服务与局域网共享的职责分界：页面只提交批注数据，原型文件只由服务端与命令行改写'
  - '批注写入协议 /__anno/ 前缀下四个端点的集成契约与批注数据 prd-annotations@2'
  - '页面批注框架与原型工具之间的锚点契约：data-anno-pos 序号戳、data-anno-user 多值锚点'
---

# dw-system_00_Overview_原型局域网多人批注

> 顶层架构，介于 PRD `docs/spec/2026-12-04-原型局域网多人批注-PRD.md` 与技术 spec `docs/spec/2026-12-04-dw-system-原型局域网多人批注-eng-spec.md` 之间：圈定改哪些模块、边界在哪，不展开实现。按 RFC 2119 解释规范词。下文 cite 一律是仓库相对路径加符号，确认时间都是 2026-12-04。

## 0. 用户确认摘要（业务语言）

- 业务目标：多人在局域网里评审同一套原型时，每个人写的批注都自动进到原型文件里，AI 能读到；写不进去时页面立刻醒目提示并给出导出办法；批注完可以在页面上直接请 AI 开始改；AI 处理过的批注一眼可辨；原型里的弹窗、抽屉盖住某个元素时，那个元素的批注图钉也被盖住。
- 参与角色：原型作者（本机上让 AI 起服务、改原型的人，在本机用 `127.0.0.1` 打开页面时可以修改、删除所有人的批注）；评审同事（在自己电脑的浏览器里打开共享链接批注的人，只能修改、删除自己的批注）；AI 会话（读批注、改原型、逐条回复）。所有写批注的人都要先署名：页面工具栏常驻名字输入框，不填就写不了；身份是"浏览器编号加名字"，重名时问"是你本人吗"，是则认领为同一人，不是则自动改成"张三A"；图钉上显示"名字首字加此人自己的序号"，例如"张1"。
- 主流程变化：作者让 AI 用新增的"共享"方式把一个目录里的原型开放到局域网，同事打开链接批注，批注自动写回原型文件。页面不再把整份网页发回服务，只提交批注本身，由服务把批注合并进文件，所以几个人同时批注、作者同时改原型，谁也覆盖不了谁。本机预览也改用同一种提交方式，用法不变。"让 AI 调整"按钮默认不显示，只有起服务时加 `--ask-ai` 才出现，典型场景是拍板人把产品交给另一个人修改。
- 职责边界：页面只负责收集批注与提示状态；原型文件只由本机上的工具改写，工具只改批注数据和元素上的批注锚点，原型的其余内容一个字节都不动。AI 侧的读批注、回复、改稿命令不变。
- 业务影响：已经生成的旧原型不用重新生成，经本机预览或共享打开时自动用上新版批注功能，文件本身不改。原型里浮层的层级写法要求改变：浮层要显式写层级（不低于 2），图钉才会被它盖住。
- 主要风险与兜底：写不进文件时页面立刻出现横幅并给出复制、下载按钮，自动重试有间隔、有上限；浏览器里滞留的批注在能写入时自动补写；别人发来的批注可以用导入命令并回原型。局域网写入只改批注部分，带别的改动或指向别的文件一律拒绝。
- 明确不做：不加口令（认领别人的名字即可改他的批注，此风险已接受）；不跨网址合并浏览器里的批注（同一原型从两个不同地址打开，浏览器把它们当成两个站点，彼此读不到对方存下的批注；横幅提醒换地址前先复制或下载，由导入兜底，共享建议固定端口）；不做互联网访问；不做实时协同编辑同一条批注；不改直接双击打开原型时的保存方式。
- 确认状态：已确认（2026-12-04，拍板人 weidwonder；过稿时新增署名、权限、`--ask-ai` 开关与补写兜底，已落进本文与技术 spec）。

## 1. 术语表

| 术语 | 含义 |
|---|---|
| 原型页 | 由 `preview.mjs init` 建出的单文件 HTML，含 `SCREENS` 与 `ANNOTATIONS` 两个分区标记 |
| 批注块 | 原型页 `ANNOTATIONS` 区里的 `<script type="application/json" id="anno-data">`，存全部用户批注、全局反馈、对说明的回复与 AI 回复 |
| 锚点属性 | 界面元素上把批注和元素绑在一起的属性：用户元素批注用 `data-anno-user`，AI 说明被回复后用 `data-anno-id` |
| 本机预览 | 现有的 `preview.mjs serve <原型文件>`，只监听本机地址，服务一个原型页 |
| 共享 | 本次新增的 `preview.mjs share <目录>`，服务一个目录里的原型页与一个目录页，监听地址由使用者指定 |
| 同步 | 页面把自己手里的批注数据提交给服务，服务合并进文件后把合并结果返回页面；一次请求既推又拉 |
| 序号戳 | 服务在发给浏览器的页面里给界面区每个开始标签临时加上的 `data-anno-pos` 属性，值是该标签的序号与指纹；只在响应里，不写进文件 |
| 未挂上锚点 | 一条元素批注已经写进批注块，但服务定位不到它所指的元素，因而没在任何元素上写锚点属性 |
| 等待命令 | 本次新增的 `preview.mjs wait <服务地址>`，服务加了 `--ask-ai` 时 AI 用宿主的后台命令运行它；"让 AI 调整"的点击先进服务的队列（每页一条、不过期），等待命令一次取走所有排队页面，打印每页与点击人后结束 |
| 批注人名单 | 批注块里新增的 `people`：每人一个内部编号、当前名字、标记前缀、名下的浏览器编号与下一条序号 |
| 标记 | 元素批注与全局反馈上的署名标记，等于此人的前缀加此人自己的序号（"张1"），写进文件后不变 |
| 本机来源 | 请求的对方地址是回环地址；只有本机来源可以修改、删除别人的批注 |

## 2. 问题陈述

见 PRD §背景。技术上的根因有三条：页面把整份网页 POST 回 `/save` 覆盖原文件，只能单人使用，且服务只认回环地址（dw-system/skills/dw-prd/scripts/preview.mjs#cmdServe）；页面判断自己"由 http 打开"就假定对面能写，静态服务回 501 后每 4 秒重试、没有上限、没有醒目提示（dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#retry、dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#SERVED）；批注编号由各个页面自己发（dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#nextId），多人同时写必然撞号。

## 3. 目标 / 非目标

- 目标：PRD R1–R11 全部落地；本机预览与共享共用同一套写入协议、合并规则与安全校验。
- 非目标：不改 `init` / `screen` / `extract` 的行为；不改 `slot` 的放行契约（只给它加写入锁并认多值锚点）；不改 `file://` 打开时的手动保存与下载副本；不做口令、用户体系与 https；不做递归目录共享；不提供"把旧原型框架写进文件"的升级命令。

## 4. 系统边界（输入/输出）

- 流进来：浏览器发来的批注数据（JSON）、"让 AI 调整"点击、等待命令的长轮询、导入命令读入的 JSON 或 HTML 副本、作者与 AI 在本机运行的 `slot` / `reply` 等命令。
- 流出去：原型文件里的批注块与锚点属性；发给浏览器的页面（换上当前框架、带序号戳）；状态查询结果；等待命令打印的点击信息；`annotations` 输出里的来源字段。

## 5. 架构分层

```mermaid
flowchart LR
  subgraph 浏览器
    F[页面批注框架 anno.js / anno.css]
  end
  subgraph 本机 preview.mjs
    H[HTTP 服务：serve 与 share 共用]
    M[合并与锚点：纯函数]
    L[写入锁 + 原子写 + 后置校验]
    C[命令行：annotations / reply / slot / check / import / wait]
  end
  D[(原型文件)]
  F -- 状态查询 / 同步 / 让 AI 调整 --> H
  H -- 页面：换框架 + 序号戳 --> F
  H --> M --> L --> D
  C --> M
  C --> L
  C -- wait 长轮询 --> H
```

## 5.5 既有系统清单（穷举不判断）

| 既有模块 / 机制 | 从哪知道它的（cite） | 本次可能怎么碰到 | 卡片补了吗 |
|---|---|---|---|
| 预览服务（单文件、回环、Host 校验、`sec-fetch-site` / Origin 校验、`GET /health`、`GET /` 带 `x-proto-version`、`POST /save` 整页覆盖、409 回整份最新 HTML、进程内写入串行） | dw-system/skills/dw-prd/scripts/preview.mjs#cmdServe、dw-system/skills/dw-prd/scripts/preview.mjs#LOOPBACK、dw-system/skills/dw-prd/scripts/preview.mjs#MAX_BODY | 改造成 serve 与 share 共用的服务；`/save` 与 `/health` 被取代 | 已有卡片 `engineering-context/cards/dw-system/原型工具.md`，本次实现时刷新 |
| 原子写（同目录唯一临时文件 + rename，不加锁） | dw-system/skills/dw-prd/scripts/preview.mjs#writeAtomic | 沿用；外面再包一层跨进程写入锁 | 同上 |
| 批注块定位与读写（限定在 `ANNOTATIONS` 区间内；写入时转义 `</`） | dw-system/skills/dw-prd/scripts/preview.mjs#annoBlockRange、dw-system/skills/dw-prd/scripts/preview.mjs#readAnnoBlock、dw-system/skills/dw-prd/scripts/preview.mjs#replaceAnnoBlock | 合并后用它写回 | 同上 |
| 分区标记区间 | dw-system/skills/dw-prd/scripts/preview.mjs#markRange | 换框架、找 `SCREENS` 区都用它 | 同上 |
| 框架装配表与装配函数 | dw-system/skills/dw-prd/scripts/preview.mjs#FRAMEWORK、dw-system/skills/dw-prd/scripts/preview.mjs#composeTemplate | 服务在响应里换 `ANNO-FRAMEWORK:CSS` / `ANNO-FRAMEWORK:JS` 两区，复用装配表 | 同上 |
| 改稿保全（丢锚点拒绝写入、放行、批注块等值校验、说明 id 续接） | dw-system/skills/dw-prd/scripts/preview.mjs#cmdSlot、dw-system/skills/dw-prd/scripts/preview.mjs#reattachNoteIds | 加写入锁；锚点计数认多值 `data-anno-user` | 同上 |
| AI 回复（写前重读、变了重算一次，提示旧原型页面看不到回复） | dw-system/skills/dw-prd/scripts/preview.mjs#cmdReply、dw-system/skills/dw-prd/scripts/preview.mjs#appendReply、dw-system/skills/dw-prd/scripts/preview.mjs#nextId | 改用写入锁；提示文案随换框架改变 | 同上 |
| 取批注（四类、对话、状态、`--json` 的 `schema`） | dw-system/skills/dw-prd/scripts/preview.mjs#cmdAnnotations、dw-system/skills/dw-prd/scripts/preview.mjs#threadStatus | 输出来源、未挂上锚点 | 同上 |
| 自检的孤儿批注 P0 | dw-system/skills/dw-prd/scripts/preview.mjs#cmdCheck | 认多值锚点；未挂上锚点的条目给出专门提示 | 同上 |
| 子命令表与参数解析 | dw-system/skills/dw-prd/scripts/preview.mjs#HELP、dw-system/skills/dw-prd/scripts/preview.mjs#main、dw-system/skills/dw-prd/scripts/preview.mjs#parseArgs | 新增 `share` / `import` / `wait` 与 `--host` | 同上 |
| 页面写回（http 下 POST 整页到相对路径 `save`、`If-Match` 版本、409 时页面侧合并 `mergeById` 后刷新、`beforeunload` 发 `sendBeacon`） | dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#write、dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#adoptLatest、dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#autosave | 整体被同步协议取代 | 同上 |
| 页面重试（失败后每 4 秒一次、无上限） | dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#retry | 改为递增间隔、有上限、停后横幅提示 | 同上 |
| 页面本地存储（键 `prd-anno:<路径>`，存整份批注，按更新时间与文件比新旧） | dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#load、dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#persist、dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#KEY | 换成新键与"有未写回"标记；旧键作为滞留批注读入 | 同上 |
| 页面发号（`u` / `g` / `me` / `r` / `a` 前缀，各页自己算最大号加一） | dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#nextId、dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#nextAnnoId | 服务模式下改由服务发号 | 同上 |
| 新建元素批注时在元素上写 `data-anno-user`、记 `path` | dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#newNote、dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#pathOf | 改为记序号戳定位信息，锚点由服务写 | 同上 |
| 首次批注弹说明"批注要存进文件" | dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#explainOnce | 被"未保存"横幅取代 | 同上 |
| 复制 JSON（只有 `file` / `global` / `items`） | dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#copyJson | 补全回复、来源、删除记录与 schema | 同上 |
| 整页序列化（剥运行时节点与属性） | dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#serialize | 仍用于下载副本与 `file://` 保存；补剥序号戳 | 同上 |
| 图钉渲染、已回复图钉中性灰 | dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.js#render、dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.css#.anno-pin--answered | R10 换外观；AI 说明图钉也按回复状态换外观 | 同上 |
| 图钉层级 880、框架自留层 890 / 900 / 1000 / 1100 | dw-system/skills/dw-prd/assets/templates/ui-prototype-framework/anno.css#.anno-pin | R11 改为 1；纪律里的层级上限改写 | 同上 |
| 纪律里的自定义 `z-index` 上限 880，三处同数由测试比对 | `dw-system/skills/dw-prd/references/UI原型纪律.md` §8.4 项目样式与自定义控件、`test/prototype-annotations.test.mjs`#zIndexOf | 规则改写，测试跟着改 | 同上 |
| 交原型时的服务说明 | `dw-system/skills/dw-prd/references/原型批注框架.md` §批注要写回文件才读得到（交原型时 MUST 说的一句话）、`dw-system/skills/dw-prd/references/00-prd生成流程.md` §组稿 | 补共享、横幅、让 AI 调整、导入；后者只剩 151 字节余量 | 不补 |
| 技术欠账：图钉在层叠上下文里被遮挡；框架升级后旧原型无法应用修复 | `docs/TODO.md` 第 45、49 行 | 前者随 R11 口径失效删除；后者改写为"只有 `file://` 打开时仍是旧框架" | 不补 |
| 现有测试：起真进程、用 `node:http` 手动设 Host、从容器源码切函数真跑 | `test/prototype-preview.test.mjs`#startServer、`test/prototype-preview.test.mjs`#rawGet、`test/prototype-annotations.test.mjs`#liveFn | 新测试照这个模式写；锁旧协议的用例被替换 | 不补 |

## 6. Project Map（改造点清单）

| 仓库/模块 | 改造分类 | 改动范围 | owner |
|---|---|---|---|
| `preview.mjs` HTTP 服务 | 修改 | 单文件服务改为站点表驱动，serve 与 share 共用；新增 `/__anno/` 四个端点；GET 页面时换框架、打序号戳；Host / Origin 校验适配指定地址；`/save` 回 410、`/health` 删除 | weidwonder |
| `preview.mjs` 合并与锚点 | 新增 | 批注合并纯函数、标签扫描器与指纹、锚点写入、后置校验 | weidwonder |
| `preview.mjs` 写入锁 | 新增 | 跨进程文件锁，所有改写原型的命令与服务共用 | weidwonder |
| `preview.mjs` 命令行 | 新增 + 修改 | 新增 `share` / `import` / `wait`；`annotations` 输出来源与未挂上锚点；`check` / `slot` 认多值锚点；`reply` / `slot` / `screen` 走写入锁 | weidwonder |
| `anno.js` | 修改 | 写回改为状态探测 + 同步；未保存横幅；退避重试；滞留批注补写；来源与称呼；让 AI 调整按钮与"原型已更新"提示；复制 JSON 补全；AI 说明图钉按回复状态换外观 | weidwonder |
| `anno.css` | 修改 | 已处理外观；图钉层级改 1；横幅与按钮样式（私有 `anno-` 类，不新增层级） | weidwonder |
| `dw-prd` 文档 | 修改 | `原型批注框架.md` 增共享、让 AI 调整、导入、未保存横幅；`UI原型纪律.md` §8.4 层级规则与 §8.1 命令表；`00-prd生成流程.md` 只改指针 | weidwonder |
| 卡片、需求真相源、TODO、CHANGELOG、决策记录 | 修改 | 见技术 spec §8.4 | weidwonder |
| `test/` | 新增 + 修改 | 见技术 spec §11.1 | weidwonder |

> **不变的服务边界**：`init`、`screen` 的产物；`extract`；`slot` 的放行契约；`reply` 的 `--to` 取值；`check` 的其余检查；安装器；`ctx`。

## 7. 模块边界表

| 模块 | Owns | 不 Owns | 上游入口 | 下游输出 |
|---|---|---|---|---|
| 页面批注框架 | 收集批注、记来源与定位信息、提示保存状态、未保存时的导出、按钮交互 | 发号、写锚点、判断能否写（以服务回答为准）、AI 回复与 `released` | 用户操作；状态查询与同步的响应 | 同步请求、让 AI 调整请求、复制的 JSON、下载的副本 |
| HTTP 服务 | 站点表、路径解析、Host / Origin 校验、换框架与打戳、等待登记、来源地址取值 | 合并规则本身（调纯函数） | 浏览器请求、等待命令 | 页面响应、同步结果、点击通知 |
| 合并与锚点 | 记录身份、字段取舍、删除记录、发号、锚点定位与写入、后置校验 | 网络与文件 I/O | 磁盘批注、提交的批注、原型 HTML | 新的原型 HTML 与发号映射 |
| 写入锁与原子写 | 同一原型文件同一时刻只有一个改写者；中途崩溃不留半份文件 | 改什么 | 所有改写原型的命令与服务 | 磁盘文件 |
| 命令行 | AI 与作者的读写入口 | 浏览器侧行为 | AI 会话 | 终端输出、原型文件 |

## 8. 已定决策

| 决策名 | 方向 | 影响组件 |
|---|---|---|
| D1 共享形态（拍板：weidwonder，2026-12-04） | `share <目录>` 一次共享一个目录；监听地址显式指定，默认本机；目录里有使用者自己的 `index.html` 就只读用它，否则自动生成列表；不加口令 | HTTP 服务、命令行 |
| D2 本机预览同协议（拍板：weidwonder，2026-12-04） | serve 也只提交批注数据，用法与看到的效果不变 | HTTP 服务、页面框架 |
| D3 署名（拍板：weidwonder，2026-12-04，取代"称呼可跳过"） | 署名必填；身份 = 浏览器编号 + 名字，批注块里维护批注人名单；重名问"是你本人吗"，是则认领、否则加后缀字母；标记 = 名字前缀 + 此人序号，写文件时分配、不变；对方地址由服务端从连接取 | 页面框架、合并、`annotations`、`reply`、`import` |
| D4 旧原型（拍板：weidwonder，2026-12-04） | 服务在响应里临时换上当前框架，原型文件不改 | HTTP 服务 |
| D5 导入（拍板：weidwonder，2026-12-04） | 命令行 `import`，按条合并 | 命令行、合并 |
| D6 写入协议 | 页面只提交批注数据；服务按记录身份合并后只改批注块与锚点属性，写前做"去掉这两类改动后新旧逐字节相同"的校验 | HTTP 服务、合并 |
| D7 记录身份 | 每条记录带全局唯一编号 `uid`；显示编号（`u3` 等）一律由写文件的一方分配；删除留删除记录 | 数据结构、合并、页面 |
| D8 锚点定位 | 服务在响应里给界面区开始标签打序号戳，页面回传；版面没变按序号定位，变了按指纹唯一匹配，都不成立就标未挂上锚点，不猜 | HTTP 服务、合并、页面 |
| D9 写入串行 | 跨进程文件锁，服务与所有改写原型的命令共用 | 写入锁 |
| D10 让 AI 调整（拍板：weidwonder，2026-12-04） | 默认关闭，`serve` / `share` 加 `--ask-ai` 才开启；开启时按钮恒可点，点击进服务的队列（每页一条、不过期），等待命令一次取走全部排队页面（拍板：weidwonder，2026-12-08）；等待只认本机调用；关闭时 `ask` 与 `wait` 两个端点一并回 404 | HTTP 服务、命令行、页面 |
| D11 图钉层级（拍板：weidwonder，2026-12-04） | 图钉层级降为 1，浮层显式写不低于 2 的层级即可盖住图钉 | `anno.css`、纪律 |
| D12 改删权限（拍板：weidwonder，2026-12-04） | 本机来源可改删所有人的批注；局域网来源只能改删自己的；越权改删被忽略并在响应里列出，同一请求的其余部分照常写入 | 合并、页面 |
| D13 补写兜底（拍板：weidwonder，2026-12-04） | 自动补写只在同地址同端口成立；横幅写明"换地址打开前，先点复制 JSON 或下载副本"；共享与 AI 纪律建议显式 `--port` | 页面、命令行、纪律 |

## 9. 通信契约（冻结到集成粒度）

- 端点前缀 `/__anno/`：`GET /__anno/status?page=<页面路径>`、`POST /__anno/sync?page=<页面路径>`、`POST /__anno/ask?page=<页面路径>`、`GET /__anno/wait`（只认本机）。请求与响应形状见技术 spec §3。
- 页面响应头：`x-proto-version`（磁盘文件内容哈希，沿用）；界面区去掉锚点属性后的版面哈希由状态端点的 `layout` 提供。
- 页面里的序号戳：`data-anno-pos="<序号>:<指纹>"`，只出现在响应里。
- 批注数据 schema `prd-annotations@2`：在 @1 之上，每条记录加 `uid`、`from`（指向批注人名单）、`editedAt`，元素批注与全局反馈加 `mark`，元素批注可带 `unanchored`，顶层加 `people` 与 `deleted`。@1 的文件照读，第一次写入时补齐。
- 命令行开关 `--ask-ai`（`serve` 与 `share`）；`reply --to` 接受标记。
- 锚点属性 `data-anno-user` 可含多个以空格分隔的编号。

## 10. 时序图

```mermaid
sequenceDiagram
  participant B as 同事的浏览器
  participant S as preview.mjs share
  participant F as 原型文件
  participant W as wait 命令（AI 后台）
  B->>S: GET /a.html
  S->>F: 读
  S-->>B: 换上当前框架、带序号戳的页面
  B->>S: GET /__anno/status?page=/a.html
  S-->>B: 可写、版本、版面哈希
  B->>S: POST /__anno/sync（批注数据 + 定位信息）
  S->>F: 加锁，读，合并，写锚点，校验，原子写，解锁
  S-->>B: 合并结果、发号映射、未挂上锚点清单
  W->>S: GET /__anno/wait（长轮询）
  B->>S: POST /__anno/ask
  S-->>W: 哪一页、谁点的、原型文件路径
  Note over W: 命令结束，AI 被唤起，跑 annotations、改稿、reply
  B->>S: GET /__anno/status（轮询）
  S-->>B: 版本变了
  B->>S: POST /__anno/sync（拉取 AI 回复）
  Note over B: 界面内容变了时显示"原型已更新，点此刷新"
```

## 11. 失败 / 降级模型

- 静态服务或直接双击打开：状态查询拿不到服务回答，页面判为"不能写回"，第一条批注后出现横幅，不发任何写入请求；按递增间隔复查最多 8 次，停后横幅写明已停止并给手动重试。
- 服务可写但某次同步失败：批注留在浏览器本地并标"有未写回"，按同一退避重试；刷新或重新打开页面时先补写。
- 锚点定位不到：批注照写，标未挂上锚点，页面与 `annotations`、`check` 都能看到。
- 后置校验不过：拒绝写入，文件不变，服务打印原因；页面按失败处理。
- 写入锁拿不到（另一条命令占着超过 3 秒）：按失败处理并重试；锁文件存在超过 10 秒视为残留，清掉再取。

## 12. 端到端不变量

1. 原型文件只由本机上的 `preview.mjs` 改写；经网络进来的请求只能改批注块与锚点属性。
2. 每次写入前，去掉批注块与锚点属性之后的新旧文件逐字节相同，否则不写。
3. 锚点属性的值只由服务生成（`u` / `a` 加数字），页面提交的任何字符串都不会进入批注块以外的位置。
4. 同一原型文件同一时刻只有一个改写者。
5. 已删除的记录不会被任何后来的同步或导入恢复；AI 写的回复与 `released` 不会被页面同步丢掉或伪造。
6. 页面不能写回时，第一条批注之后用户一定看得到横幅与导出按钮。
7. 每条用户批注都有署名，署名与标记只由写文件的一方生成；局域网来源只能修改、删除署名为自己的记录。

## 13. 子文档路线

| 子 spec | 覆盖 | 状态 |
|---|---|---|
| `docs/spec/2026-12-04-dw-system-原型局域网多人批注-eng-spec.md` | 全部 R1–R11 | 待过稿 |
| `docs/plan/2026-12-04-原型局域网多人批注-coding-plan.md` | 拆任务 | spec 过稿后写 |

## 14. 定稿核查小表

**A. 既有系统对照**

| 既有系统/机制 | ①会经过/触发它？ | ②会被它挡在门外？ | ③需额外存/恢复数据？ | 结论 |
|---|---|---|---|---|
| 回环 Host 校验 | 会 | 会：共享时同事的请求 Host 是局域网地址 | 不会 | 补正文：允许的 Host 集合按监听地址计算（spec §4.1） |
| Origin / `sec-fetch-site` 校验 | 会 | 会：Origin 是局域网地址 | 不会 | 补正文：Origin 主机必须等于请求 Host（spec §6） |
| `/save` 的 `If-Match` 版本校验 | 不再经过 | — | 不会 | 被同步协议取代，进替换清单 |
| 进程内写入串行 | 会 | 不会 | 不会 | 不够：`slot` / `reply` 是别的进程。补跨进程锁（spec §4.7） |
| `slot` 丢锚点拒绝写入 | 会：作者改稿时 | 会：多值锚点 `u1 u2` 被当成一个编号 | 不会 | 补正文：锚点计数按空格拆分（spec §4.14） |
| `slot` 批注块等值校验 | 会 | 不会：持锁后读到的就是最新批注块 | 不会 | 不变 |
| `reply` 写前重读 | 会 | 不会 | 不会 | 改用写入锁，重读循环删除 |
| `check` 孤儿批注 P0 | 会：未挂上锚点的条目 | 会 | 不会 | 保留 P0，提示改为专门文案（spec §4.14） |
| `reply` 的"旧原型页面看不到回复"提示 | 会 | 不会 | 不会 | 文案改为"直接双击打开看不到，经 serve 或 share 打开看得到" |
| 页面本地存储旧键 | 会：升级后第一次打开 | 不会 | 会：旧键里可能有滞留批注 | 补正文：作为滞留批注补写，成功后清除（spec §4.8） |
| 浏览器同源隔离 | 会 | 会：不同地址或端口读不到彼此存下的批注 | 会 | 立开放问题 OQ1；文档写明换用同一地址端口启动共享 |
| 安装器 | 不会 | 不会 | 不会 | 不相关：`preview.mjs` 随 skill 目录分发，无新增文件 |
| 测试锁旧协议的用例 | 会 | 会 | 不会 | 补正文：替换清单列出被替换的用例（spec §8.2、§11.1） |

**B. PRD 逐节覆盖矩阵**

| PRD 节 | ①覆盖 | ②隐患与谁保证 | 处置 |
|---|---|---|---|
| R1 | Project Map 前两行、D1 | 监听全接口时任何人可写：只能写批注、且只在显式开启时 | 补正文（spec §4.1、§6） |
| R2 | D6、D7、D9 | "写入只涉及批注部分"：后置校验在服务端保证 | 补正文 |
| R3 | D3 | 地址与署名可被页面伪造：地址从连接取，署名由服务按名单生成；认领他人名字可冒用其身份，已接受 | 补正文（spec §4.9） |
| R4 | §11 | "不能无限次重试"：页面退避上限；静态服务上不发写入请求 | 补正文（spec §4.8） |
| R5 | §11、D13 | "只要以后能写了就自动补写"：受同源限制 | 已拍板：同地址同端口口径加导出兜底 |
| R6 | D5 | "同一条只留一份"：靠 `uid`；旧格式靠推导出的旧编号 | 补正文（spec §2.3） |
| R7 | §12 | "不能写原型以外的文件"：路径解析 + 实路径校验 | 补正文（spec §6） |
| R8 | D4 | 旧原型没有分区标记时换不了框架 | 写进失败模型：原样发出，终端提示 |
| R9 | D10 | "通知正在等待的 AI"：局域网上的人不能冒充等待者；没开开关时不能被唤醒 | 补正文：等待只认本机；开关关闭时端点 404 |
| R10 | D11 旁 | 已处理外观与说明回复同口径 | 补正文（spec §4.12） |
| R11 | D11 | 改层级会让旧缺陷（图钉被兄弟元素盖住）回来 | 补正文：取 1 而不是 auto（spec §4.13） |
| 验收 | spec §11 | "原有测试全部通过"与 R2 冲突：锁旧协议的用例必然要换 | 立 OQ2 |

## 15. 开放问题

原先的三项已由拍板人 weidwonder 于 2026-12-04 定下：

| # | 决策问题 | 结论 |
|---|---|---|
| OQ1 | 自动补写受浏览器同源限制，只在同地址同端口成立，接受吗？ | 接受；横幅写明"换地址打开前，先点复制 JSON 或下载副本"，共享与 AI 纪律建议显式 `--port`（D13） |
| OQ2 | 锁旧协议的约十条现有测试替换成守同一不变式的新测试？ | 同意（技术 spec §11.1 表一） |
| OQ3 | 称呼只在共享时问？ | 被"署名必填、任何打开方式都要填"取代（D3） |

过稿后剩余的风险与小问题见技术 spec §12。

## 16. 引用

事实出处见 §5.5 的 cite 列；均为 2026-12-04 现读源码确认。
