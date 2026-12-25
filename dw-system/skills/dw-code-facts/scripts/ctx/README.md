# ctx — Engineering Context CLI

> **本文小节**：[安装 / 运行](#安装--运行) · [命令](#命令) · [跨平台说明](#跨平台说明) · [测试](#测试) · [CI / 脚本用法（--json）](#ci--脚本用法--json) · [card 格式约定（供解析）](#card-格式约定供解析) · [ctx init --minimal — 三行 registry 起步](#ctx-init---minimal--三行-registry-起步) · [ctx search-semantic "<query>" — 语义兜底检索](#ctx-search-semantic-query--语义兜底检索) · [ctx probe — Frozen Probe Set 防腐门禁](#ctx-probe--frozen-probe-set-防腐门禁) · [ctx gate — 确定性机械闸](#ctx-gate--确定性机械闸) · [ctx gc — 纯只读持续熵减体检](#ctx-gc--纯只读持续熵减体检)

查代码事实的 CLI，**替代 MCP**：Antigravity、Codex、OpenCode、ZCode、WorkBuddy 等都能通过 shell 调用。Node.js ≥20，**零运行时依赖**，跨平台。读本地 `engineering-context/`（markdown card + capability-registry），每条事实附 cite。

**卡片层是必备资产**：装了本体系的项目一律维护 `engineering-context/`，没有"启不启用"的开关。`ctx init` 只建骨架，内容按任务**渐进补齐**——登记表有数据时先查卡片，没有就读源码；读到陷阱、跨模块约定或下次还会有人查的事实时补进卡片（判据见 `../../references/代码事实纪律.md` §4）。**registry 只有 `【】` 占位行、`ctx list-services` 为空是正常起步态**：这时直接读源码或用代码图谱，不告警，也不据此判定这层不要了。

## 安装 / 运行

安装器（`install.mjs`）在装完 skill 后会自动执行下面的 `npm link`，所以通常直接 `ctx <命令>` 就能用。
链接失败（全局目录无写权限、npm 全局 bin 不在 PATH、PATH 上已有**别人的**同名 `ctx` 命令）时安装器只警告不中断——
**此时 ctx 依然可用**，用下面的直接运行方式即可，功能完全相同。

```bash
# 直接运行（无需安装依赖，任何时候都可用；ctx 命令找不到时用它兜底）
node <skill 根目录>/scripts/ctx/src/cli.js <命令>

# 全局链接为 ctx 命令（安装器已自动做过；失败或想重做时手动执行）
cd <skill 根目录>/scripts/ctx && npm link      # 之后可直接 `ctx <命令>`

# 撤销全局链接
npm rm -g ctx
```

`<skill 根目录>` = `dw-code-facts` 的 `SKILL.md` 所在目录。项目级安装时位于 `.agents/skills/dw-code-facts/`，全局安装（`--global`）时位于 `--targets` 所选工具的用户级 skills 目录（默认 `~/.gemini/config/skills/dw-code-facts/` 与 `~/.codex/skills/dw-code-facts/`，详见 `dw-code-facts/SKILL.md` §`ctx` 命令找不到时）——用当前加载的那一份，**别写死其中一份**。

> **全局 `ctx` 指向最后一次安装的那份副本**（某个项目里的 `.agents/skills/`，或全局安装时首个目标目录里的那份；`npm link` 只有一个全局 bin）。这不影响使用：`ctx` 按**运行目录**去找 `engineering-context/`，所以一份命令服务所有项目。但它确实意味着多项目并存时，你敲的可能是别的项目里那份 ctx 的**代码**——版本差异导致行为可疑时，用上面的直接运行方式跑本项目这一份来对照。

**版本口径**：`package.json` 的 `version` 不是 ctx 自己的版本号。ctx **随 skill 一起分发、不单独发布 npm 包**，它的版本就是分发包版本（`dw-system/VERSION`）；`package.json` 只为 `npm link` 提供 `name` 与 `bin` 两个字段而存在，这两个字段 MUST NOT 改（`install.mjs` 依赖它们）。要判断手上这份 ctx 有多新，看 skill 目录旁的 `dw-system.version` stamp，不要看 `package.json`。

## 命令

| 命令 | 作用 | 状态 |
|---|---|---|
| `ctx init [--dir <目标>]` | 生成 `engineering-context/` 骨架（registry + cards/ + dependencies/README + scenes/README + probe-set + glossary + runtime-env + README + `.gitignore`） | ✅ |
| `ctx init --minimal [--dir <目标>]` | 只生成 `capability-registry.md` + `.gitignore`（三列即可起步；**初始化的推荐路径是完整 `ctx init`**） | ✅ 见下 |
| `ctx discover "<意图>"` | 意图 → 应加载的 card 清单（按命中分排序）+ out-of-scope 提示 | ✅ |
| `ctx get-card <repo> [域]` | 取某仓地图卡；给了域先读域卡 `cards/<repo>/<域>.md`，没有才读地图卡里同名的 `## 段落` | ✅ |
| `ctx find-scenes <关键词...>` | 匹配 `scenes/*.md` 业务场景 | ✅ |
| `ctx list-services` | 列出已登记服务（只列地图卡，域卡挂在它名下）及其能力 | ✅ |
| `ctx search-semantic "<q>"` | discover 未命中时的语义兜底（本地向量相似） | ✅ 见下 |
| `ctx lint-cards` | 卡片体检：固定小节、体积、带日期的小节名、cite、域名近似重复、registry 指针、陷阱项噪音 | ✅ 见下 |
| `ctx probe` | 跑 Frozen Probe Set 防腐门禁（自检 + 棘轮 + 衰减） | ✅ 见下 |
| `ctx gate` | 确定性机械闸（全工作区 / `--staged` / `--hook-stdin` 薄钩子），存在 error 退出 1 | ✅ 见下 |
| `ctx gc` | 纯只读持续熵减体检，按严重度输出 Top N 重构候选清单（恒退出 0） | ✅ 见下 |

公共选项：`--dir <ctx目录>`（默认 `<cwd>/engineering-context`）；`--json` 输出 JSON。

> `--dir` **只改 `engineering-context` 的位置，不改项目根**。`ctx probe` 的零上下文交接题型读的是项目自身文件（README / docs/index.md / 架构节列出的模块路径 / `.codegraph/`），项目根一律取 **`ctx` 的运行目录（cwd）**。所以要在别的项目上跑门禁，得进那个项目再跑，而不是只把 `--dir` 指过去。
> 例外：`ctx init` 的 `--dir` 指的是**目标项目目录**（在它下面生成 `engineering-context/`），不是 ctx 目录；`ctx gate` 与 `ctx gc` 传入 `--dir` 时同时将其父目录作为项目根。

## 跨平台说明

- 全程用 `node:path`（`path.join` / `path.resolve`），不硬编码 `/`。
- 无 bash-only 语法；所有逻辑在 Node 内完成。
- Windows：`npm link` / 安装时 npm 会依据 `package.json` 的 `bin` 生成 `ctx.cmd` shim，可直接调用。
- Windows 换项目重装时 `npm link` 会报 `EEXIST`：全局命令目录（`%APPDATA%\npm`）里还留着上次安装写下的 `ctx`，而那里的 shim 是普通文件不是符号链接，npm 判不出是不是自己写的就拒绝覆盖（unix 侧直接替换自己的符号链接，撞不出这条）。安装器会先确认那个文件是不是本体系留下的，确认了才 `npm link --force` 覆盖；判不出归属时不覆盖，按它打印的路径自行删除（或先跑 `npm rm -g ctx`）再重跑安装器即可。
- 读写统一 UTF-8。测试用 `os.tmpdir()`，不假设 `/tmp`。
- `--test` 用 Node 内置 `node:test`，无需第三方测试库。

## 测试

测试与 fixtures **不随 skill 分发**，住在本体系仓库根的 `test/`（`test/ctx-*.test.mjs` + `test/fixtures/ctx-engineering-context/`）。已安装到目标项目的这份副本里没有它们，这是刻意的——它们对使用方无用。

```bash
# 在 dw-system 仓库里
node --test test/ctx-*.test.mjs     # ctx 全部用例（cards 解析 + 全部命令，含 semantic / probe）
node --test test/*.test.mjs         # 连同安装器测试一起跑
```

## CI / 脚本用法（`--json`）

所有查询命令加 `--json` 输出结构化 JSON，可直接喂 `jq` 或 CI：

```bash
# 取某接口段落的权威事实 + cite
node src/cli.js get-card sample-service 对外接口 --dir <ctx目录> --json | jq -r '.cite'

# discover 命中的权威服务名（供流水线做影响面校验）
node src/cli.js discover "作业辅导 对话" --dir <ctx目录> --json | jq -r '.cards[0].service'

# 断言某能力已登记（未登记则 CI 失败）
node src/cli.js list-services --dir <ctx目录> --json \
  | jq -e '[.services[].capabilities[]] | index("背单词记录")' >/dev/null \
  || { echo "能力未登记，请补 capability-registry"; exit 1; }

# 空结果的原因（目录写错了 / 还没建 registry / 只有占位行）：读 diagnosis，别只看空数组
node src/cli.js list-services --dir <ctx目录> --json | jq -r '.diagnosis, .hint'
```

**`--json` 里的 `diagnosis` / `hint`**：`discover` / `list-services` / `find-scenes` / `get-card` 结果为空时，人读输出会说清是哪种原因，**`--json` 同样带这两个字段**——不带的话「`--dir` 打错字」「registry 表头写错」「只有 `【】` 占位行」在 CI 里一律长成 `[]`，与"这个项目的卡片层还在起步态"无法区分，于是脚本（和 agent）判定卡片层不可用，退回裸 grep。

| 命令 | `--json` 顶层结构 | `diagnosis` 取值 |
|---|---|---|
| `discover` | `{ cards, capabilities, outOfScope, diagnosis, hint }` | `ok` / 下面那组 registry 诊断码 |
| `list-services` | `{ services, unreadableCards, diagnosis, hint }` | 同上 |
| `find-scenes` | `{ scenes, diagnosis, hint }` | `ok` / `no-dir` / `no-scenes-dir` / `no-match` |
| `get-card` | `{ service, content, cite, diagnosis, missing?, available? }` | `ok` / `section-not-found` |

registry 诊断码：`no-dir`（`engineering-context` 目录本身不存在——**先怀疑 `--dir` 或运行目录**，不是"这个项目没有卡片层"）/ `no-file` / `unreadable` / `no-header` / `no-separator` / `placeholder-only` / `no-row`。

**段落不存在时 `get-card` 不发 cite 且退出 1**（`cite: null` + `diagnosis: "section-not-found"` + `available` 列出可用段落）。理由：体系铁律是"每条来自 card 的事实必须附 cite，无 cite 视为幻觉"——那么一条指向不存在锚点的 cite 比没有 cite 更糟，它给幻觉发通行证。

`ctx probe --json` 输出衰减报告（`verdict` / `passRate` / `passRateDelta` / `skipped` / `results[]`），**`GREEN` 与 `AMBER` 退出 0，其余（`RED` / `GATE-BROKEN` / `NO-PROBE`）退出 1**。成因见 §判级表。CI 直接接收 JSON 输出，不必写报告文件。

```bash
# 将 CTX_DIR 设为项目的 engineering-context 目录，用退出码判定门禁是否通过。
node src/cli.js probe --dir "$CTX_DIR" --json || exit 1
```

> 用退出码，别只用 `jq -e '.verdict=="GREEN" or .verdict=="AMBER"'`：那样写等于把判级规则在 CI 里抄第二遍，新增 verdict（如 `NO-PROBE`）时两边会漂移。
> 管道直连 `| jq` 是安全的：`cli.js` 用 `process.exitCode` 收尾而不是 `process.exit()`，stdout 会被完整 flush，实测数百 KB 的 `get-card --json` 经管道与重定向到文件字节数相同。

## card 格式约定（供解析）

- 地图卡放 `engineering-context/cards/<repo>.md`，文件名即 service 名；域卡放 `engineering-context/cards/<repo>/<域>.md`，目录名即 service 名、文件名即域名。**依赖仓事实卡**（外部上游的事实）放 `engineering-context/dependencies/<上游名>/<域>.md`，目录名即上游名、文件名即域名，小节名与体积上限与域卡完全相同。`discover`、`search-semantic`、`probe` 读这三类，`list-services` 只列地图卡（上游不是本项目的服务）。`dependencies/<上游名>.md` 是**依赖声明**不是卡：它不进检索，只由 `get-card` 取，名下有哪几张事实卡写在它的〈业务域地图〉节里。`dependencies/README.md` 不参与解析。
- 每张卡带 `origin`（`product` / `dependency`），由三个读取函数按它读的具名目录**显式赋值**；`--json` 的 `discover.cards[]` 与 `searchSemantic.results[]` 透传它，人读输出给依赖仓的卡片加 `[依赖]` 前缀（含 out-of-scope 行）。调用方 MUST 读这个字段区分来源，MUST NOT 按路径子串或名字关键词猜。
- 段落用 `## 标题`。`get-card <名> <域>` 的查找顺序固定为 `cards/<名>/<域>.md` → `dependencies/<名>/<域>.md` → 地图卡同名 `## ` 小节 → 依赖声明同名 `## ` 小节，**产品仓在前**；四处皆无时不发 cite、退出 1，`available` 里依赖侧条目标 `[依赖]`。`get-card <名>` 不给域时有地图卡返回地图卡（另有同名依赖声明则提示一行并给 `alsoDependency`），没有产品卡则返回依赖声明全文，它的确认日期取「确认时间」行。
- 最近确认日期取〈确认〉小节里的第一个日期；没有该小节时取〈Freshness / Provenance〉小节，再没有取全文第一个日期。
- `capability-registry.md` 用 markdown 表格；正文单元格避免裸 `|`（不处理转义）。
- **哪些行会被当作废弃声明**（选行判据，与下面的消歧判据不是一回事）：行里出现
  `废弃` / `中间产物` / `不可用` / `deprecated`，或 `已下线` / `已弃用` / `已移除`
  （`已` 可换成 `现已` / `即将`）。**裸的「下线」「移除」「停用」不选行**——
  "移除了字段校验""已停用于灰度"是描述改动的普通措辞，选进来会把权威接口误判成废弃。
  `停用` 只在下一条的消歧里用得上。整节标题命中 `陷阱` / `废弃` / `中间产物` / `deprecat` 时，该节**整节**都是废弃声明，不再逐行选。
- **废弃行怎么写**（`deprecated-trap` 判据）：一行里同时出现被废弃项与替代物是推荐写法，解析器按下列顺序区分——
  ① **表格行按列序，但只在废弃语境里**：废弃段内的表格、或 registry 的「废弃/中间产物替代」列，
  第一列是被废弃的那个（`| 废弃项 | 改用 | 原因 |`）。**「对外接口」表不适用**——那张表的
  第一列是**权威**接口、备注列才提被替代者，套列序会让权威与废弃双向反转。
  普通段落的表格行只判**主语列**（第一个非空单元格）里的实体，备注列里提到的其它接口
  由它自己那一行去判；
  ② 行内**只有一个**反引号实体：它就是被废弃的那个，措辞与位置不影响结论；
  ③ 有两个以上实体时，看废弃词（废弃/中间产物/不可用/停用/下线/弃用/移除/deprecated）与指向词
  （改用/请用/请调用/改为/换成/替换为/替代/取代/迁移到/统一走/见/新接口/权威实现是/→/use/instead/replaced by/…）——
  **实体离谁近就归谁**；只有指向词时，指向词之后的实体是替代物（`X（replaced by Y）`），
  指向词在所有实体之后时紧挨它的那个是替代物（`X 已被 Y 取代`）。
  **判据不依赖指向词表命中**：漏在表外的措辞会退回"离废弃词最近的那个才是被废弃的"，
  MUST NOT 出现"整行都判废弃"——那会让替代物被判废弃，进而让门禁自检的必错样本通过、判自己 GATE-BROKEN。
- **表头必须紧跟一行分隔行**（`|---|---|`）才会被认作表头。每格 ≥1 个 `-` 即可，`|-|-|`、`|:-:|` 都算。
  没有分隔行 → 整张表被忽略（`ctx list-services` 会明说是分隔行的问题，不会误报成表头写错）。
- registry **按表头名取列，不按列序**（`src/cards.js` 的 `REGISTRY_FIELDS`，先到先得）：

  | 字段 | 认得的表头写法 |
  |---|---|
  | `capability` | `Capability` / 含`能力` |
  | `businessMeaning` | 含`业务含义` / `含义` |
  | `canonicalRepo` | 含`权威仓库` / `仓库` / `repo` |
  | `canonicalApi` | 含`权威实现` / `权威接口` / `实现` / `接口` |
  | `deprecated` | 含`陷阱` / `废弃` / `中间产物` |
  | `compatWindow` / `owner` / `testEntry` / `freshness` / `reason` | 含`兼容` / `owner`·`负责人` / `测试` / `freshness`·`新鲜`·`最近确认` / `理由` |

  认不出的列直接忽略，缺席的列留空，**都不报错**。**最小合法 schema 只有 `Capability` / `权威实现` / `陷阱项（废弃或中间产物）` 三列**，完整模板十列，两种形态都必须能解析——所以顺序无所谓，加列减列也不会错位。
- 表头首列认 `Capability` **与中文的「能力」**（复用 capability 列自己的别名表）；文件里**所有**表头首列命中的表都会被解析并合并——完整模板里三列最小表与十列完整表并存，填哪张都算。
- registry 行的 **`Capability` 列含 `【】` 即视为模板占位，整行跳过，不算已登记能力**——一份没填过的 registry 因此是**正常起步态**（`ctx list-services` 为空，`implementation-usable` 的 registry 叠加项不成立），不是"这个项目没有卡片层"。
- `probe-set.md` 同样按表头名取列：探针表的表头首列是 `#`、次列含 `类型`/`type`，其余列按名匹配（`输入`/`input`、`期望`/`expected`、`severity`/`严重`、`weight`/`权重`、`status`/`状态`、`authority`/`refs`/`权威`）；标题含`基线`/`baseline`/`棘轮`/`ratchet` 的小节（`#` 到 `######` 任意层级）里**独立成行**的编号即棘轮基线编号。认这些前缀：列表符 `- * +`、有序号 `1.` `1)`、任务框 `[ ]` `[x]`、强调 `**12**` `_12_`、反引号 `` `12` ``、可选 `#`，以及表格首列 `| 12 |`。
  **行内散落的数字（日期、issue 号）不算**，所以基线段可以放心写复核记录（`> 2026-08-16 复核：暂时容忍 #1，见 issue 4321。`）。
  代价是"编号夹在句子里"的写法（`- 探针 #3：容忍到 2026-09`）也不算——这种行会被单独警告（`⚠️ 基线段有 N 行像编号却没被解析`），**不会**静默丢掉变成假 RED。
- 确认日期用作 cite 的确认时间（取法见本节开头）；**抽不到日期就标 `未声明新鲜度`**，绝不按新鲜处理（`search-semantic --as-of` 下同样降权标 stale）。

## `ctx init --minimal` — 三行 registry 起步

```bash
node src/cli.js init --minimal --dir <项目根>     # 落 engineering-context/capability-registry.md + .gitignore
```

`.gitignore` 一起生成，内容是忽略 `.index/`（`ctx probe` 的通过率历史，机器状态，不入库）。除这两个文件外 `--minimal` 不落任何东西——`cards/`、`scenes/`、`probe-set.md`、`glossary.md` 正是它要省掉的。

**什么时候用**：**初始化一律跑完整 `ctx init`**（`<skills 根>/dw-workflow/references/init-初始化.md` 第 5b 步）——`cards/` 目录必须从第一天就在，否则第一次补卡的 agent 还要先决定目录放哪。`--minimal` 保留给"手工在既有项目上先落一份 registry"这类场景：先把出过问题的能力写成三行，其余文件之后跑一次不带 `--minimal` 的 `ctx init` 补齐。

**最小合法 schema**（完整字段说明见 `../../assets/context-layer/capability-registry.md`）：

| Capability | 权威实现 | 陷阱项（废弃或中间产物） |
|---|---|---|
| 登录 | `src/auth/login.ts::login()` | `src/auth/legacy_login.ts`（旧实现，勿改） |

- 三列 MUST，其余列 MAY 缺席；缺列 `discover` 跳过而非报错。
- `discover` 对 registry 命中**单独出结果**（`capabilities` 字段），一张 card 都没有也能用；命中行的陷阱项列进 `outOfScope`。
- 无 `freshness` 列时，`cite` 写 `@未声明新鲜度`，人读输出附一行「⚠ 未声明新鲜度：…用前 MUST 回源码确认」。
- 需要 cards / scenes / probe-set 时再跑一次不带 `--minimal` 的 `ctx init` 补齐（已存在的文件不会被覆盖）。

---

## `ctx search-semantic "<query>"` — 语义兜底检索

**定位**：`discover` 用精确子串命中；本命令是 **discover 未命中时的兜底**，抓近义/形近说法。

**实现**（零依赖、离线）：对每张 card 的 `## 段落` 分块，用**字符 bigram 余弦相似度**给 query 排序；可选 `engineering-context/synonyms.md`（每行 `- 词: 近义1, 近义2`）做查询扩展。**非神经 embedding**——这是零依赖后端；未来可把打分器换成 embedding 索引，只要保持"结果带 freshness + 权威标记"的契约不变。

```bash
node src/cli.js search-semantic "背单词 进度" --top 3
node src/cli.js search-semantic "背单词" --as-of 2026-07-20 --stale-days 90   # 启用 freshness 降权
```

**防腐红线（已落地）**：
- 每个结果带 `freshness` 与 `cite`；给 `--as-of` 时，超过 `--stale-days`（默认 90）未确认的块标 `stale` 并把 score ×0.5。
- 每个结果带**权威指针** `authority`（`canonical` / `deprecated`）——命中"废弃/中间产物"段落会标 `deprecated`，避免把废弃项当权威。
- 输出固定附提醒：**语义检索不是第一入口**，权威 registry + `discover` 优先。

**局限**：字符 n-gram 对完全换词（无 synonyms 登记）的同义仍弱；需要更强召回时接 embedding 后端。

## `ctx lint-cards` — 卡片体检

| 用法 | 行为 | 退出码 |
|---|---|---|
| `ctx lint-cards` | 跑全部规则，与基线比对；打印新增违规与"已修掉、可从基线移除"的条目 | 无新增 0；有新增 1 |
| `ctx lint-cards --init-baseline` | 基线文件不存在时写出当前全部违规，并列出按业务域拆分的建议（还没拆成域卡的单文件卡里，固定小节之外的 `## ` 小节各搬成一张域卡）；已存在则拒绝 | 0；已存在 2 |
| `ctx lint-cards --prune-baseline` | 从基线移除已不再出现的条目；不会添加 | 0 |
| `ctx lint-cards --json` | 同第一行，机器可读（`violations` / `fresh` / `fixed`） | 同第一行 |

没有 `cards/` 目录或目录为空、registry 也没有违规：打印"没有卡片可检"，退出 0；registry 有违规（指针指向不存在的卡、单格超限）时照常列出并按新增违规判退出码。基线文件在、但不是合法 JSON 或缺 `violations` 数组：点名文件、退出 2，MUST NOT 当成空基线继续，也不改写它。读不出的卡片文件记一条 `unreadable|<路径>|` 违规，其余规则不检它；扫描面是 `cards/` 与 `dependencies/` 两棵树各下探一层（依赖声明与事实卡都算），路径以 `engineering-context/` 为根。

| 规则 | 判据 |
|---|---|
| `sections` | 域卡**与依赖仓事实卡**的 `## ` 小节 MUST 含 职责 / 权威实现与对外接口 / 陷阱项 / 确认，此外只许 测试入口 / 日志与排障 / 端侧补充。地图卡 MUST 含 职责 / 业务域地图，此外只许 对外入口总览 / 跨域陷阱 / 上下游 / 测试入口 / 日志与排障 / 确认。有域卡目录而没有同名地图卡、有 `dependencies/<上游名>/` 下的事实卡而没有同名 `dependencies/<上游名>.md`（标识 `sections\|dependencies/<上游名>\|缺依赖声明`）也判本规则；依赖声明文件**本身**不受本规则约束 |
| `budget` | 地图卡 ≤ 8,000 字节；域卡 ≤ 16,000；依赖仓事实卡与域卡同一个数值；registry 任一单元格 ≤ 300 |
| `dated-heading` | 任一 `##` / `###` 标题含 `YYYY-MM-DD` 形态的日期 |
| `cite` | 反引号内形如 `路径#符号` 或 `路径:行` 的 cite：文件 MUST 存在，`#符号` MUST 在该文件里检索得到，`:行` MUST 不超过文件行数。路径按"项目根 → 地图卡〈职责〉里 `> 根目录：<路径>` 声明的目录"解析；声明 `> 根目录：外部` 的仓库跳过本规则；**依赖仓事实卡整卡跳过**（源码不在本项目里，按所在目录即豁免，不必声明），两者是同一条实现分支。含 `【】` 的占位行与代码围栏不检 |
| `domain-dup` | 同一仓库（或同一上游）内两个域名去空白与标点后相等，或一个是另一个的前缀且较短者 ≥4 个字符。域名取域卡 / 事实卡文件名；还没拆成域卡的单文件卡，取它固定小节之外的 `## ` 小节名。跨仓库、跨上游不比较 |
| `registry-pointer` | registry 里出现的 `cards/….md` 指针 MUST 指向存在的文件。本规则不扩到 `dependencies/`：registry 回答"本项目的能力由谁权威实现"，不该指向依赖仓事实卡 |
| `trap-noise` | 〈陷阱项〉里出现"非废弃""仍在维护""持续维护"（`>` 引用块不检） |

违规的稳定标识是 `<规则>|<相对路径>|<键>`。基线 `engineering-context/cards-lint-baseline.json` 入库，形如 `{ "version": 1, "violations": [...] }`，数组按字典序排序。它只经 `--init-baseline` 从无到有、经 `--prune-baseline` 变短；没有命令能往既有基线里加条目。

## `ctx probe` — Frozen Probe Set 防腐门禁

**定位**：真实项目每次都变，不能当回归基线；用冻结、可打分、每发布周期重跑的题集检测 context 层**衰减**。题集见 `engineering-context/probe-set.md`（`ctx init` 生成模板）。

**A 类题型 — context 层（读 `cards/` 与 `capability-registry.md`）**：
- `capability-mapping`：输入=能力名，期望=`权威仓库 :: 权威实现`；门禁按 registry 求解比对。该能力被登记了多条互相矛盾的权威实现时直接判 FAIL（`actual` 里列出冲突项），先收敛 registry。
  registry 是**三列最小 schema**（没有"权威仓库"列）时，期望串**只写权威实现**——仓库维度不存在、无从比对，门禁只判权威实现。此时写成 `repo :: api` 会恒失败，把一道好题变成永久红点并污染棘轮基线。
- `deprecated-trap`：输入=接口/实体，期望=`deprecated`；门禁须从 cards/registry 判其废弃，被当 canonical 即失败。

**B 类题型 — 零上下文交接（读项目自身文件，`eng-spec §3.6` 四项可达性检查）**：

这四项**不依赖 context 层**，一张 card 都没有的项目照样能跑。类型名支持中英双写（表格"类型"列写哪个都行）。

| 类型名 | 中文题名 | 输入 | 期望 | 通过标准 |
|---|---|---|---|---|
| `requirement-reachable` | 需求真相源可达 | `docs/REQUIREMENTS.md` 主文档或 `README.md#需求`（`路径` 或 `路径#锚点`）；子模块只需从主文档可达，不单独填题 | `≤2 跳` | 从入口文档沿 markdown 链接 BFS ≤N 跳到达 |
| `architecture-reachable` | 架构真相源可达 | 同上，指向架构真相源 | `≤2 跳` | 同上 |
| `implementation-usable` | 实现真相源可用 | 架构节 `README.md#架构与边界` | `usable` | 模块路径无条件校验 + 探测到的每一位都要成立，见下 |
| `rationale-traceable` | 设计理由可追 | 索引路径（默认 `docs/index.md`）| `全部非空` | 索引**现行区**各 spec 的 frontmatter `authority_refs` 均非空 |
| `authority-unique` | 权威面唯一 | 索引路径（默认 `docs/index.md`）| 留空 | 索引**现行区**里任意两份 `lifecycle` 为 `active`（或没写）的文档，`authority_refs` 没有相同条目。比对前去反引号与引号、连续空白折成一个；`无` 不参与。失败串成对列出文件 |

- **入口文档**：仓库根的 `README*.md` 与 `docs/index.md`。两者皆无 → `NO-ENTRY-DOC`，判 FAIL。
- **跳数**：入口文档本身算 0 跳，入口里的链接算 1 跳。期望串里的数字即上限（不写按 `≤2`）。
- **锚点**：目标带 `#锚点` 时，锚点必须对应文中一个标题（中文小节名与 github slug 都认），否则 `ANCHOR-MISSING`。
- **`implementation-usable` 的三项是「叠加」不是「互斥」**（后两项是运行时探测结果，不是配置；可同时成立）：
  - **架构节里列出的模块路径均存在**——这一项**无条件校验**，探测到什么都要过。三行 registry 不该让实现层门禁永久变绿。
  - 代码图谱（`.codegraph/codegraph.db` 存在）→ 文件非空即索引可查询；registry 有真实数据行（`ctx list-services` 非空）→ 已登记服务/能力非空。探测到的每一项都要成立（报告里这两项的标签串是 `src/probe.js` 的固定输出，见下方失败原因表）。
  - **什么算"模块路径"**：反引号代码片段或相对链接，且满足下列任一——**含目录分隔 `/`**；以白名单扩展名结尾；或是白名单里的裸文件名 / 点开头配置文件（`Makefile`、`Dockerfile`、`.env.example`、`.gitignore` 之类）。**两份白名单的完整清单以 `src/probe.js` 的 `PATH_EXT` 与 `BARE_PATH_NAME` 为准，此处 MUST NOT 抄第二遍**（抄了必然漂移）。
  - 判据 MUST 是白名单而非"点号后 1–8 位字母数字"——架构小节里用反引号写 `path.join`、`os.tmpdir`、`process.env` 极其常见，启发式会把它们当成带扩展名的路径，把一道好题变成永久红点。反过来，白名单**漏掉**真实路径同样危险：架构节列了三条不存在的 `go.mod`/`Makefile`，门禁却报"全部存在"——恒绿的门禁比没有门禁更糟。
- **`authority_refs` 非空的判据**：至少一条实义条目；空值、含 `【】` 的模板占位、`TBD` / `待填` 均视为未填。
- **`rationale-traceable` 只认 `spec/` 目录下的 `.md`**：本体系的文档目录是固定约定（spec → `docs/spec/`、plan → `docs/plan/`、report → `docs/report/`），判据据此锁定路径含 `spec/` 段的 markdown，避免把索引里的账本、ADR、原型一起拖进来判。spec 放在别处的项目要么把它们移进 `spec/` 目录，要么把探针输入指向真正列 spec 的那份索引。
- **"归档"标题下链到的文档不参与判定**，且排除范围按**标题层级**计算：`## 归档` 之下的 `### 2026 Q1` 仍在归档区内，只有遇到同级或更高级标题才解除。按季度/年份给归档区分子标题是常见写法，按"任意标题就重置"会让归档文档又被算进来。
- **零条目不算通过**：架构节一个模块路径都抽不到、索引现行区一篇 spec 都没链到 —— 一律 FAIL，"没有题目所以全绿"正是假门禁。

失败原因串（进 `actual` 列 / `--json` 的 `results[].actual`）：

| 串 | 含义 |
|---|---|
| `NO-ENTRY-DOC` | 仓库根没有 `README*.md`，也没有 `docs/index.md` |
| `BAD-TARGET` | 探针没写真相源路径 |
| `MISSING:<路径>` | 真相源（或索引）文件不存在 |
| `ANCHOR-MISSING:<路径>#<锚点>` | 文件在，但锚点对不上任何标题 |
| `UNREACHABLE(>N 跳)：<路径>` | 文件在，但从入口 N 跳内到不了 |
| `NO-SPEC-LINK:<索引> 现行区没有链到任何 spec` | 索引现行区为空 |
| `NO-DOC-LINK:<索引> 现行区没有链到任何 .md` | `authority-unique` 题型：索引现行区一份文档都没链到（零条目不算通过） |
| `authority_refs 未填：<路径列表>` | 现行区某些 spec 的该字段为空/占位 |
| `模块路径：缺失 <路径列表>` | 架构节列出的模块路径有的不存在 |
| `模块路径：架构节未列出任何模块路径（<路径#小节>）` | 架构节一个模块路径都抽不到（零条目不算通过） |
| `模块路径：探针未指定架构节` / `模块路径：架构真相源缺失 <路径>` / `模块路径：架构节缺失 <路径>#<锚点>` | 探针输入写得不对，或它指的文件/小节不存在 |
| `代码图谱：.codegraph/codegraph.db 为空，索引不可查询` | 有索引文件但零字节 |

> **项目根 = cwd**：B 类题型按 `ctx probe` 的运行目录当项目根，`--dir` 只改 `engineering-context` 的位置。

```bash
node src/cli.js probe --dir <ctx目录>          # 人读报告
node src/cli.js probe --dir <ctx目录> --json    # CI 读；退出码见下表
```

### 判级表（`verdict` × 成因 × 退出码）

| verdict | 什么情况 | 退出码 |
|---|---|---|
| `GREEN` | **零失败**，且基线无冗余、通过率 ≥ 地板 | 0 |
| `AMBER` | 失败**全部落在基线内**（棘轮容忍），且通过率 ≥ 地板 | 0 |
| `RED` | 命中下列任一：① 出现**基线外的新增失败**；② 任何 `severity=blocking` 的探针失败（**零容忍，基线不豁免**）；③ 加权通过率 **< 地板 0.9**；④ 基线里有**已不再失败**的编号（棘轮只许变短，冗余基线本身就是失准） | 1 |
| `GATE-BROKEN` | 自检没能证明门禁有效，拒绝出具结论。三种成因：① 植入的必错样本竟被判通过（门禁形同虚设）；② **context 层为空**（无 registry 也无 cards）且题集里没有交接题型，无从植入；③ **构造不出自检样本**——registry 没有带权威实现的条目，cards 的废弃段里也没有可判为废弃的实体 | 1 |
| `NO-PROBE` | 一道**未暂停**的探针都没跑（题集为空 / 全是 `【…】` 占位行 / 全被 `needs-reconfirm` 暂停）。"没有题目所以全绿"正是假门禁，因此判不通过 | 1 |

> **自检先于 NO-PROBE 判定**：自检不过就直接 `GATE-BROKEN` 返回，一道真实探针都不跑。所以 `ctx init` 之后立刻 `ctx probe`（题集全是 `【…】` 占位、context 层为空）得到的是 `GATE-BROKEN` 而不是 `NO-PROBE`——两者退出码相同，但修复动作不同：前者先填 registry/cards，后者先填题。
>
> `NO-PROBE` 的判据是 **active（未暂停）** 探针数，不是 scored：题集全是 `blocking` 且全通过时门禁是有效的，判 `GREEN`——只是没有计分题，此时 `passRate` 为 `null`，人读模式打印 `—（本轮无计分题，仅 blocking）`。

不计分的两种状态：`status` 为 `needs-reconfirm`（挂的权威面变了，等人重新确认）或 `quarantined` 的探针**暂不计入通过率**，但会在报告里显式列出题数——静默排除等于偷偷降低门槛。

**四条铁律**：
1. **门禁自检**（防"永远全绿"的假门禁）：真跑前植入必错样本（谎报权威映射 / 把 canonical 接口谎称 deprecated / **把 card 废弃段里的一条实体谎称 canonical** / 指向不存在的真相源 / 架构节列不出模块路径），断言门禁判它们 FAIL；抓不到 → `GATE-BROKEN`，退出 1。card 那条样本只靠 cards 就能成立——没有它，**只有 cards、没有 registry 的项目会永远 `GATE-BROKEN`**，而 `deprecated-trap` 明明只读 cards 就能作答。交接题型的样本不依赖 cards/registry，所以 卡片还没补起来的项目也有真门禁。题集里**没有**交接题型且 context 层为空时判据不变，仍是 `GATE-BROKEN`，不放水。
2. **双向棘轮**：`## 基线（棘轮）` 段登记容忍的失败编号。**新增**（基线外）失败 → `RED`；失败全落基线内 → `AMBER`（告警不拦）；基线里某个编号**已不再失败** → 同样 `RED`，必须把它从基线删掉。基线只许变短——留着已修好的编号，下次它再坏就没人发现了。
   基线段的编号**只认独立成行的条目**（`- 12` / `* #12` / `12`）。这样在基线段写 `> 2026-08-16 复核：暂时容忍 #1，见 issue 4321。` 这类记录才不会把 `2026`/`08`/`16`/`4321` 也当成基线编号——那会让棘轮报一堆"基线 #2026 已不再失败"的假 RED。
3. **地板**：加权通过率低于 `0.9` 直接 `RED`，与棘轮独立判定。基线能容忍"哪几道题坏了"，但不容忍"坏了一大半"。
4. **衰减报告**：读/写 `.index/probe-history.json`，`--json` 给出 `passRate`、`passRateDelta`（较上周期）与 `skipped`（被跳过的占位行题号）。

**运行节奏**：只在 CI 发布 / 里程碑节点，**不进 coding agent 每轮 loop**。

## `ctx gate` — 确定性机械闸

把可机械判定的开发纪律下沉为毫秒级离线校验（可单跑，或通过安装器 `--install-hooks` 挂到 Git `.githooks/pre-commit` 与 Harness `.agents/hooks.json`）：

```bash
ctx gate                               # 全工作区检查（存在 error 退出 1）
ctx gate --staged                      # 仅检暂存区（供 Git pre-commit 调用；卡片体检读索引快照）
ctx gate --strict                      # warning 也以退出码 1 阻断
ctx gate --hook-stdin                  # 读标准输入 JSON，拦截违规写盘并输出 allow/block JSON
ctx gate --file-budget 1500 --json     # 自定义单文件行数警戒阈值并输出 JSON
```

- **8 条规则**：
  - `error` 级（存在即退出 1）：`worktree-gate`（主工作树主分支禁直改，未跟踪 `.tmp/` 除外）、`holdout-guard`（未设 `DW_ALLOW_HOLDOUT_EDIT=1` 禁修改/删除/移动 `tests/holdout/`）、`tmp-leak`（`.tmp/` 或 `**/secrets/` 不得留在 Git 索引或暂存区，`secrets.example/` 放行）、`cards-lint`（复用 `lint-cards` 新增违规与基线损坏校验）。
  - `warning` 级（加 `--strict` 才退出 1）：`changelog-check`（缺 `## 未发布` 或 `--staged` 含源码改动未更新 `CHANGELOG.md`）、`entry-hygiene`（入口文件硬编码本机绝对路径）、`doc-index`（`docs/spec|plan|report` 中 `lifecycle: active` 文档未在 `docs/index.md` 登记）、`file-budget`（单源码文件超阈值；工作区模式扫 `src/`、`packages/`、`apps/` 下的非测试源码文件，`--staged` 模式检本次暂存的非测试源码文件）。
- **`--hook-stdin` 薄钩子契约**：仅执行 `worktree-gate` 与 `holdout-guard`；从标准输入读取 JSON（兼容 `{ tool_name, tool_input: { path|file_path|TargetFile|command } }` 或 `{ path }`），只读工具直接放行；拦截时输出 `{"decision":"block","reason":"..."}` 并退出 1，放行时输出 `{"decision":"allow"}` 并退出 0；空输入或非法 JSON 安全降级放行（退出 0，stderr 输出简短诊断）。

## `ctx gc` — 纯只读持续熵减体检

纯只读扫描仓库慢性熵增，绝不改写仓库任何文件，恒以退出码 0 返回（用法错误退出 2），按 `high > medium > low` 输出前 N 项微型重构候选清单：

```bash
ctx gc                                 # 输出 Top 15 熵减候选清单
ctx gc --top 10 --file-budget 800 --stale-days 60 --as-of 2026-12-25 --json
```

扫描 6 大类信号（JSON `category` 共 7 个键；源码扫描范围为 `src/`、`packages/`、`apps/` 下的非测试源码文件）：同仓重复核心函数定义（`duplicate-fn`）、超大单体源码文件（`oversized-file`）、卡片体检违规（`cards-health`）与空壳 `probe-set.md`（`probe-empty`）、`active` 文档替换清单中过期或缺失到期日的保留项（`expired-ledger`）、文档索引与生命周期漂移（`doc-drift`）、入口文件硬编码路径与并存旧 `CLAUDE.md`（`entry-hygiene`）。

> 完整理念见 `../../references/engineering-context设计.md`；日常"有卡先查卡、没卡读源码、发现陷阱补卡"的纪律见 `../../references/代码事实纪律.md`。
