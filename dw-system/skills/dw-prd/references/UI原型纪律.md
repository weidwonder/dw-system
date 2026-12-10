# UI 原型纪律（涉及用户可见界面时）

需求新增、调整或重组用户可见的页面、组件、入口、状态、信息层级或交互路径时，MUST 产出 HTML 原型。只改措辞、错别字或标签文字的纯文案改动不出原型，在 PRD 写清"改动前文案 → 改动后文案"；确认不涉及 UI 时，PRD 的 UI 原型节写"不适用 + 原因"。原型与 PRD 一起作为 `dw-workflow` Step 1 的输入，下游按它落用户可见行为，它是要被工程读的行为契约。`<skills 根>` 的定义见 `00-prd生成流程.md` §批 B → 现状怎么取证。

## 1. 先自查现有样式，查不到再问用户

能自己查到的样式事实不问用户（`00-prd生成流程.md` §提问三纪律）。按序自查，命中即停：

1. 设计 token 与主题变量：`tailwind.config.*`、`theme.*`、`variables.css|scss|less`、`*.tokens.json`、CSS 自定义属性定义处。
2. 组件库依赖：`package.json` 或锁文件里的 UI 库（antd、element、shadcn/ui、MUI、Vant 等），原型照该库的控件形态画。
3. 与本次需求最接近的现有页面源码：抄布局骨架、控件层级、空态与错误呈现。
4. 全局样式入口、`docs/` 下已有的界面截图或设计稿。
5. 卡片里能 cite 的界面事实（多数 UI 事实在前端代码里，以前三步为主）。

全空时向用户要最接近的现有页面链接或截图；也给不出时，在 PRD 用"样式假设"显式列出品牌色、字体、间距、圆角、控件风格，不伪装成既有样式。继承优先级：现有设计 token 与组件库 > 现有真实页面 > 同类页面截图 > 用户明确偏好 > 临时视觉假设。

## 2. 交付 HTML 高保真交互页

- 每份涉及 UI 的 PRD 配一个独立原型文件 `docs/spec/YYYY-MM-DD-<name>-prototype.html`；PRD 只放链接、覆盖范围和关键状态清单。
- 原型在 `00-prd生成流程.md` §组稿 第 2 步生成，过 §组稿 第 6 步的落盘确认门后才写入 `docs/spec/`；批 C 只出 Brief。
- 用户过稿时 MUST 提供可离线打开的预览副本并告知路径（`00-prd生成流程.md` §组稿 第 4 步），预览副本不写进 `docs/`，也不只贴 HTML 源码让用户自己存盘。预览位置与例外见 `dw-worktree` 的 `worktree开发纪律.md` §临时文件，待拍板的预览与引用材料按该文件 §临时文件清理判据 保全。
- 原型是浏览器直接打开的单文件 HTML，能点击、切换关键状态；MUST NOT 引用任何外部资源（CDN、网络字体、远程图片），图片用内联 SVG 或纯 CSS 占位，字体用系统字体栈，因为依赖外链的原型在内网或断网时会白屏。原型文件不用 Markdown 表格、mermaid 或静态文字块替代（PRD 正文的流程图仍用 mermaid）。
- SHOULD 覆盖 1 条核心用户路径与关键状态：默认、加载、空态、错误或无权限、成功反馈；小改动至少覆盖改动前后的可见差异。
- 建原型先创建尚不存在的目标父目录，再用 `init` 建出，之后只用 `screen` 与 `slot` 填插槽（§8.1）；容器的设计系统、图标库、批注框架与批注数据块原样保留。
- 屏幕内只放真实用户会看到的内容；面向 PM 或评审者的解释、设计理由、开放问题放设计说明面板，指向具体元素的说明写成该元素的 `data-anno` 气泡（`原型批注框架.md` §注释的三层归属）。

## 3. 面向用户，而不是面向文档

- 用接近真实业务的数据、角色名称和文案，不出现 Lorem、TODO、占位说明或给 PM 的讲解语；示例数据不含真实的个人或客户信息，原型会随 PRD 进仓库。
- 色彩、字体、间距、圆角、阴影、按钮层级、导航结构、图标风格都要有来源或假设。
- 关键反馈要能演示：点击后状态变化、表单校验、toast / modal / inline error、列表刷新。
- 一屏放不下时改用多个真实用户屏幕或状态切换，不加说明页。

## 4. 短平快范围控制

- 默认轻量原型：2–5 个关键屏幕或状态，不重建设计系统。
- 多屏在 `screens` 插槽里横向并排多个 `.device-wrap`，每屏写真实屏名（结构见 §8.2）；设计说明全篇只有一个。
- 范围很大时先画主旅程和最高风险状态，次要页面进开放问题或后续原型任务。
- 查不到样式来源且用户也给不出时仍可交付临时原型：`theme` 插槽整段留空，不填臆造的品牌色（§8.4），并在 PRD 的 UI 原型节写明"视觉为临时假设，开发前需替换为真实样式依据"。容器本身不含 `【`，交付文件里残留的 `【` 都来自自己写的内容（§6）。

## 4.5 原型被取代时：加横幅，不删文件

原型是现行界面依据。界面被后续需求改掉时：

- MUST 在旧原型 `<body>` 的第一个可见元素位置插入可见横幅：`已被 <新原型文件名> 取代（YYYY-MM-DD）。本页仅存档，不代表现行界面。` 只写 HTML 注释挡不住任何人照旧图实现。这是 `<skills 根>/dw-doc-governance/references/文档生命周期.md` §4 的 HTML 变体，因为 HTML 写不了 frontmatter。
- 把旧原型从 `docs/index.md` 移入 `docs/index-archive.md`，不删除文件，它是界面当初长什么样的唯一证据。
- 横幅沿用容器说明栏的配色，不引外部资源。

## 5. PRD 中的写法

涉及 UI 时，PRD 的"UI 原型"节五项齐全，三类模板同一套项：

| 项 | 内容 |
|---|---|
| 原型文件 | `docs/spec/YYYY-MM-DD-<name>-prototype.html` |
| 覆盖路径 | 原型覆盖的核心用户路径、页面和状态 |
| 样式依据 | 现有设计 token / 组件库 / 现有页面 / 截图 / 临时视觉假设（写清具体来源） |
| 关键状态 | 默认 / 加载 / 空态 / 错误或无权限 / 成功反馈等 |
| 不在用户界面内展示 | 面向 PM 的解释、设计理由、开放问题；指向一整屏的写进该屏的屏注解区，整份原型层面的留在设计说明，指向单个元素的写成该元素的 `data-anno` 悬浮气泡（`原型批注框架.md` §注释的三层归属） |

「样式依据」写到可核对的具体来源（token 文件名、组件库名、现有页面路径），这是 `业务语言纪律.md` §取证出处豁免 列明的例外。

## 6. 交付前自检：跑 check 命令

交付前 MUST 跑 `node <skills 根>/dw-prd/scripts/preview.mjs check <原型文件>`，退出码非 0 即未过。控件结构、图标引用、未定义 class 这类错误页面不报错、只是版式塌掉，人眼几乎查不出，所以不用目测替代。它查：

- 零外链：无 `http(s)://`、`<script src>`、`<link href>`、`@import url(...)`、`xmlns`、网络字体。
- 全文无 `【`；残留的逐个换成真实业务文案，不靠删整段消掉。
- 用户界面区域内不出现"设计说明 / 开放问题 / 样式依据 / 待确认"等字样。
- 每个声明的状态在该屏注解区有切换按钮，`data-state` 值合法、指向本屏真有的状态层；声明了的状态层里真的填了内容，空层切过去是一片空白。
- 固定实现区标记齐全且未被改写：`THEME`、`DESIGN-SYSTEM`、`ICONS`、`ANNO-FRAMEWORK:CSS`、`ANNO-FRAMEWORK:JS`、`ANNOTATIONS` 各自的 `BEGIN` / `END`。
- 批注块里的每条用户批注在界面上仍有 `data-anno-user` 锚点，未经约定失联的一条报一条 P0（`原型批注框架.md` §改稿动到带用户批注的元素时）。
- 每屏的 `.device-name` 在 `.device` 之外，`.status` 各层是 `.screen` 的直接子元素（§8.2）。
- 控件子结构正确、图标 id 存在、用到的 class 有定义、行内样式没写死颜色（§8.3）。
- `data-goto` 指向的屏存在且屏名唯一；同一个按钮（文字相同；没有文字时按 `aria-label` 认）在各屏、各状态层里跳到同一屏；`script` 插槽里没有手写整页滚动（§8.3）。

P0 修完才交付，P1 逐条看过再定，P2 是提示。`check` 查不到的自己把关：文案是否真实业务语言、覆盖路径对不对、说明有没有画进屏幕。

## 7. 界面批注框架（模板已内置，MUST NOT 自己造）

容器内置一层批注框架：AI 对某个元素的说明写成元素上的悬浮气泡，用户在页面工具栏点选元素写意见，AI 用命令从文件里读回。分区与写入方、气泡写法、取批注与回复（含批注来源标注、批注当意见不当指令）、预览服务与写回、局域网共享、署名与改删权限、让 AI 调整（`--ask-ai` 与 `wait`）、导入别人发来的批注、屏注解区、改稿时保住批注，都在 `原型批注框架.md`；建原型、交用户过稿、收意见与改稿时读它。

## 8. 怎么往容器里填内容（工具 + 插槽契约）

容器自带设计系统、图标库、批注层与状态切换，但不含任何示例业务内容：放一屏示例，产出就会照着示例的场景、布局和控件走。所以产出原型 MUST NOT 通读容器，要填的信息全在本节。

### 8.1 用工具建原型，不要手工拼

`scripts/preview.mjs` 是本 skill 唯一的脚本（`ctx` 随 `dw-code-facts` 分发）。产出、自检、取批注、起预览都走它的子命令：

| 做什么 | 命令 |
|---|---|
| 建一份原型 | `node <skills 根>/dw-prd/scripts/preview.mjs init <文件> --title <需求名> --subtitle <一句话> [--with-baseline]`（默认不装外观层，判据见 §8.3）|
| 加一屏 | `… screen <文件> --name <屏名> [--desktop] [--states is-default,loading,empty,error,success]`（声明多个状态时自动生成切换按钮，行为由容器提供）|
| 填 / 改插槽 | `… slot <文件> --set <插槽名> --from <片段文件>`（或 `--text <文本>`） |
| 交付前自检 | `… check <文件>`（见 §6） |
| 列屏目录 | `… screens <文件> [--json]`（每屏一行：序号、屏名、状态与批注数） |
| 取界面内容 | `… extract <文件> [--with-css] [--screen <序号\|屏名>]`（结构、文案、状态层；`--screen` 只取一屏：纯数字按序号，否则按 `screens` 打印的屏名精确匹配；屏多或判不准时先 `screens` 再 `extract --screen`，读到什么程度算读过见 `<skills 根>/dw-workflow/references/00-流程总纲.md` §完整流程步骤索引；批注另用 `annotations`） |
| 取回批注 | `… annotations <文件> [--json]`（见 §7） |
| 回复一条批注 | `… reply <文件> --to <id> (--text <文本> \| --from <文件>)`（见 §7） |
| 起预览服务 | `… serve <文件> [--port <n>] [--ask-ai] [--no-open]`（见 §7；由你后台起、由你停） |
| 共享给同事批注 | `… share <目录> [--host <地址>] [--port <n>] [--ask-ai] [--no-open]`（用法见 `原型批注框架.md`；由你后台起、由你停） |
| 并回别人发来的批注 | `… import <原型> <来源>`（来源是「复制 JSON」的内容或下载的副本） |
| 等「让 AI 调整」的点击 | `… wait <服务地址>`（仅服务加了 `--ask-ai` 时用；取走排队的全部点击即退出，处理完重新运行） |

- 建原型用 `init`，它同时落好标题与副标题。加屏用 `screen`：`.device-wrap` / `.device-name` 的位置、`.app-bar`、状态层类名与切换按钮都由它保证，这些手写最易错且不报错。改稿用 `slot`（`原型批注框架.md` §产出与改稿都走工具）。
- 内容较长时把片段写进任务临时目录再用 `--from` 读入。

下表是插槽的完整清单，`slot --set` 的取值与它一一对应（`title` 同时写 `<title>` 与页头大标题）。片段只写外壳内部的内容，外壳（`<div class="devices">`、`<style id="proto-custom">` 之类）由容器提供；工具检测到重复外壳会剥掉并出声，但不要依赖它：

| 插槽名 | 装什么 |
|---|---|
| `title` | 文档标题（`init --title` 已经填好） |
| `subtitle` | 页头一句话：样式依据 + 覆盖路径 |
| `screens` | 全部界面（结构见 §8.2；用 `screen` 命令加屏后往各状态层里填） |
| `notes` | 设计说明面板（顶部工具栏入口，默认收起）：样式依据 / 覆盖范围 / 开放问题三段 |
| `theme` | 项目真实样式 token 覆盖（§8.4） |
| `custom` | 组件表里没有的控件样式、hover、动画、媒体查询（§8.4） |
| `script` | 本次原型特有的交互演示（与原型同文件，MUST NOT 引外部脚本）。**屏注解区的状态切换按钮 MUST NOT 写进这里**——`screen` 已生成按钮、容器已内置行为，再写一份就是重复绑定（§7）|

插槽之外的任何一行都不改：固定实现区改写一次就会让批注读不回来、样式失效，且没有报错。

### 8.2 界面区的结构

一屏的骨架由 `screen` 命令生成，形如：

```html
<section class="device-wrap">          <!-- 桌面端界面加 is-desktop -->
  <p class="device-name">真实屏幕名</p>  <!-- MUST 在 .device 外：批注按它区分是哪一屏 -->
  <div class="device">
    <div class="app-bar">…顶栏…</div>
    <div class="screen">
      <div class="status is-default">…正常态…</div>
      <div class="status loading">…</div>
      <div class="status empty">…</div>
      <div class="status error">…</div>
      <div class="status success">…</div>
    </div>
  </div>
</section>
```

- 这段就是写进 `screens` 插槽的片段本身，不再包一层 `<div class="devices">`；替换区间由 `SCREENS:BEGIN/END` 标记判定，缩进随意。
- 各 `.status` 层 MUST 是 `.screen` 的直接子元素，容器靠这层关系控制显隐。
- 状态切换按屏进行；某屏没有当前状态的层时回落到默认态，所以各屏只写自己关心的状态。
- 设计说明全篇一个，每屏自己的话写进屏注解区（`原型批注框架.md` §屏注解区）。

### 8.3 可用的 class 与交互 hook

容器分两层装配。结构层恒装配：画布、设备壳、屏、状态层、屏注解区、图标尺寸与 `.fill` / `.scroll-y`，它们是批注框架与 `check` 的锚点。外观层（下表未标「结构层，恒可用」的各行）只在 `init --with-baseline` 时追加。原型的视觉风格 MUST 由本次项目的真实样式来源决定（§1），因为容器自带的控件库会被照着画，而它与项目无关：

- 棕地项目按 §1 继承现有设计，MUST NOT 开基线。
- 绿地项目与用户至少确认品牌色、字体、圆角、控件形态后再画，结果写进 `theme` 与 `custom` 插槽。
- 确实查不到来源、用户也给不出时，才 `--with-baseline` 用中性兜底，并在 PRD 写明"视觉为临时假设，开发前需替换为真实样式依据"。

这张表只管原型怎么画，不构成对项目技术栈或组件库的要求，PRD 里也不因容器写进任何框架名。

| 用途 | class |
|---|---|
| 排版（**结构层，恒可用**）| `.stack` `.stack-sm` `.row` `.row-between` `.grow` `.muted` `.text-sm` `.text-xs` `.font-medium` `.font-semibold` `.truncate` `.mono` |
| 按钮 | `.btn` `.btn-secondary` `.btn-outline` `.btn-ghost` `.btn-destructive` `.btn-link` `.btn-sm` `.btn-lg` `.btn-icon` `.btn-block` |
| 表单 | `.field` `.label` `.input` `.textarea` `.select-wrap` `.select` `.input-group` `.field-hint` `.field-error` `.checkbox` `.switch` |
| 容器 | `.card` `.card-compact` `.card-flush` `.card-header` `.card-title` `.card-description` `.card-content` `.card-footer` |
| 数据 | `.table` `.list` `.list-item` `.kv` `.kv-row` `.avatar` `.avatar-sm` `.separator` |
| 状态 | `.badge` `.badge-secondary` `.badge-outline` `.badge-destructive` `.badge-success` `.badge-warning`；`.alert` `.alert-destructive` `.alert-success` `.alert-warning` `.alert-info` `.alert-title` `.alert-description`；`.empty` `.empty-icon` `.empty-title` `.empty-description`；`.skeleton`；`.progress` `.progress-bar` |
| 导航 | `.tabs-list` `.tabs-trigger` `.nav` `.nav-item` |
| 页面（**结构层，恒可用**）| `.app-bar` `.app-title` `.screen` `.device` `.device-wrap` `.device-name` `.devices` `.fill` `.scroll-y` |
| 浮层 | `.toast`；`.dialog` `.dialog-header` `.dialog-title` `.dialog-body` `.dialog-footer`；`.kbd` |
| 图标（**结构层，恒可用**）| `<svg class="icon"><use href="#i-search"/></svg>`，尺寸用 `.icon-sm` / `.icon-lg` |

图标 id：`i-check` `i-x` `i-plus` `i-minus` `i-search` `i-chevron-right` `i-chevron-down` `i-chevron-left` `i-arrow-right` `i-arrow-left` `i-menu` `i-more` `i-bell` `i-user` `i-users` `i-home` `i-file` `i-inbox` `i-trash` `i-edit` `i-settings` `i-filter` `i-download` `i-upload` `i-eye` `i-lock` `i-star` `i-calendar` `i-clock` `i-info` `i-alert` `i-alert-triangle` `i-check-circle` `i-x-circle` `i-loader` `i-message` `i-sun` `i-moon` `i-external` `i-save` `i-copy`

有子元素结构要求的控件（写错了页面不报错、只是版式塌掉，`check` 会抓）：

| class | 结构 |
|---|---|
| `.kv` | `<dl class="kv"><div class="kv-row"><dt>名</dt><dd>值</dd></div></dl>`，MUST 用 `dt`/`dd` |
| `.alert` | 图标、`.alert-title`、`.alert-description` MUST 都是 `.alert` 的**直接子元素**（它是 grid 布局） |
| `.checkbox` | `<button class="checkbox" aria-checked="false"><svg class="icon"><use href="#i-check"/></svg></button>`，MUST NOT 用原生 `<input type="checkbox">` |
| `.switch` | `<button class="switch" aria-checked="false"></button>` |
| `.tabs-list` | `.tabs-trigger` MUST 在 `.tabs-list` 内，且各带 `aria-selected` |
| `.empty` | `.empty-icon` / `.empty-title` / `.empty-description` 都是 `.empty` 的直接子元素 |
| `.input-group` | `<div class="input-group"><svg class="icon">…</svg><input class="input" /></div>`，图标在前 |
| `.select-wrap` | `<div class="select-wrap"><select class="select">…</select><svg class="icon"><use href="#i-chevron-down"/></svg></div>` |

交互 hook（容器已绑好行为，写上就能点，不自己写脚本重造）：

| 属性 | 加在哪 | 点下去会怎样 |
|---|---|---|
| `data-submit` | 主行动按钮 | 演示"提交 → 处理中 → 成功"，用来体现业务结果 |
| `role="tablist"` + 子元素 `role="tab"` `aria-selected` | 页签容器与各页签 | 点谁谁选中 |
| `aria-checked` | `.switch` / `.checkbox` | 点击切换开关态 |
| `data-goto="<屏名>"`，可同写 `data-goto-state="state-xxx"` | 要去另一屏的元素：任何屏、任何状态层里的，以及脚本运行时插入的 | 跳到那一屏并记一步，可后退回来：分屏下快速滑到该屏，单屏演示下换到该屏；同写的状态一并切上（空串回默认态）；目标就是本屏时不动 |

- 跳屏 MUST 用 `data-goto`，屏名照 `screens` 打印的写，被指向的屏屏名 MUST 唯一；MUST NOT 在 `script` 插槽里手写跳屏脚本：它常只绑上第一个同名按钮，别处点了没反应也不报错。屏内滚动不算跳屏。点击表达不了的跳屏（提交成功后自动进详情）在脚本里调 `window.gotoScreen(屏名, 'state-xxx'?)`（状态写全名），行为同 `data-goto`。
- 表里有的控件直接用，不另写行内样式重造；尺寸类行内样式（`height`、`width`、`grid-template-columns` 等）不在此限。
- 行内样式 MUST NOT 写死颜色，取色用 `var(--primary)` / `var(--border)` / `var(--muted-foreground)` 这类 token，否则换项目主题时不跟着变。
- 图标不写行内宽高。库里没有的图标写内联 `<svg>`（不需要 `xmlns`），MUST NOT 用 `background-image: url("data:image/svg+xml,…")`，其中的 `xmlns="http://…"` 会让零外链自检判红。

### 8.4 项目样式与自定义控件

项目真实样式写进 `theme` 插槽，MUST 只覆盖取值、MUST NOT 改变量名（全部组件靠这些名字取色）：

```css
/* 片段内容——外层 <style id="project-theme"> 由容器提供，MUST NOT 自己再写一层 */
:root { --primary: #1a73e8; --primary-foreground: #ffffff; --radius: 8px; }
```

可覆盖：`--background` `--foreground` `--card` `--card-foreground` `--popover` `--popover-foreground` `--primary` `--primary-foreground` `--secondary` `--secondary-foreground` `--muted` `--muted-foreground` `--accent` `--accent-foreground` `--destructive` `--destructive-foreground` `--border` `--input` `--ring` `--success` `--success-foreground` `--warning` `--warning-foreground` `--radius` `--font-sans` `--font-mono`。

- 查不到样式来源时本插槽整段留空（§4）。
- 容器只有一套中性亮色基线，MUST NOT 假设产品有暗色模式，也不另做暗色屏幕或主题切换装置；产品本身是暗色的，直接在本插槽把 token 覆盖成暗色取值。

控件外观写进 `custom` 插槽（开了基线时只写组件表没有的）。它排在设计系统之后，是真正的 `<style>`，`:hover`、`::before`、`@keyframes`、`@media` 都能用：

```css
/* 同样只写内容，外层 <style id="proto-custom"> 由容器提供 */
.date-range { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; }
.date-range > button:hover { background: var(--accent); border-radius: var(--radius-sm); }
```

- 自定义控件取色同样用 token 变量。
- 类名不与 §8.3 表里的 class 重名，重名会盖掉组件样式而 `check` 看不出。
- SHOULD 用类选择器，不用裸标签选择器：批注框架的图钉是挂进元素内部的 `<button>`，标签选择器会一并命中它。
- 满高布局用 `.fill` 加 `.scroll-y`，MUST NOT 写死 `max-height` 像素：`.device` → `.screen` → 状态层是打通的 flex 链，写死像素会让内容区缩成一条，`check` 也看不出。
- 绝对定位的画布类控件照写：批注框架只把本来是 `static` 的元素提升为 `position: relative`，不改写其他定位。
- 浮层（弹窗、抽屉、下拉菜单这类要盖住别的内容的元素）MUST 显式写 `z-index`，取值不小于 2、严格小于 890：批注图钉在层级 1，没写层级的浮层盖不住图钉，写了不小于 2 的才盖得住。`z-index` 上限是 890，890 起是批注框架的自留层（设计说明面板、屏目录及其旁的按钮、工具栏、批注弹窗与拾取光标），写到 890 及以上会盖住框架自己的界面。非浮层的内容 SHOULD NOT 写层级。

### 8.5 走一遍：一份原型从建到收批注

示例，不是判据。给学生端加「错题重练」，项目已有样式，不开基线；新片段写在任务临时目录：

```
D=.tmp/错题重练; P="$D/原型.html"; S=<skills 根>/dw-prd/scripts/preview.mjs
mkdir -p "$D"
node $S init   "$P" --title "错题重练" --subtitle "沿用 design/tokens.css；覆盖 我的-错题本-重练三屏"
node $S screen "$P" --name "错题本" --states is-default,empty,loading
node $S slot   "$P" --set theme   --from theme.css
node $S slot   "$P" --set screens --from "$D/screens.html"
node $S slot   "$P" --set notes   --text "样式依据：design/tokens.css｜开放问题：每次重练多少题未定"
node $S check  "$P"          # 必须无 P0
node $S serve  "$P" &        # 后台起，用户零操作批注
```

用户看完后 `annotations` 取回：一条挂在"开始重练"按钮上的元素批注、一条"错题本要能按学科筛"的全局反馈、你写的 `question`（每次多少题）已被用户回复"20 题"。三条各 `reply` 一句，待处理数归零；筛选功能属以后想做，进 `docs/TODO.md`。重画那一屏时把按钮上的 `data-anno-user` 锚点抄进新片段再 `slot --set screens`。定稿后先停 serve 再派复核子代理，落盘时整份以预览副本为准（`00-prd生成流程.md` §组稿 第 7 步）。

拍板人把原型交给另一个人修改、让 AI 随点随改时，起服务、发链接、跑 `wait` 与被唤起后的处理见 `原型批注框架.md` §局域网共享 与 §让 AI 调整。
