// 2.7.0「原型容器」的契约测试。
//
// 为什么要有这份测试：`ui-prototype.html` 是**容器不是范例**——它自带设计系统、图标库、
// 批注层，agent 只往具名插槽里盲填，全程不读它。这套设计同时靠三件事成立，三件都静默易碎：
//   ① 插槽的逐字原文——纪律里写的锚点与容器里的实际文本一旦不一致，盲填就落空，
//      而落空的表现是"内容没进去"，不是报错；
//   ② 固定实现区的标记——被改写或删掉，批注层与设计系统静默失效（页面照样打开）；
//   ③ 纪律 §8.3 列的 class / 图标 id 与容器实际提供的一致——纪律里多列一个容器没有的
//      class，agent 会照抄一个不存在的样式，产出的原型缺样式却零报错。
// 所以这里锁的是"纪律与容器之间的一致性"，不锁 CSS/JS 的具体写法。
//
// 另一半锁**跨文件接线**：出口写在纪律里而流程步骤不提，agent 永远走不到它；用户批注的
// 读法只写在 dw-prd 侧而 dw-workflow 读原型时不知道，下游就漏掉气泡里的行为契约。
//
// spec：docs/spec/2026-08-25-原型批注框架-lean-change-spec.md
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import {
  composeTemplate,
  nextMark as srvMark,
  nextSuffixName as srvSuffix,
  allocPrefix as srvAlloc,
  resolvePerson as srvResolve,
  upgradeData,
} from '../dw-system/skills/dw-prd/scripts/preview.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const skillsRoot = path.join(repoRoot, 'dw-system', 'skills')
const prdRoot = path.join(skillsRoot, 'dw-prd')
const read = (...seg) => readFileSync(path.join(...seg), 'utf8')

const template = await composeTemplate()
// 外观层（按钮 / 表单 / 卡片 …）默认不装配，§8.3 的 class 表只在 --with-baseline 下成立，
// 因此校验那张表 MUST 用基线装配。用默认装配去校验会红，而"修红"的做法是删掉表里的
// class——正好把这条闸要保护的东西删光。
const templateWithBaseline = await composeTemplate({ baseline: true })
const discipline = read(prdRoot, 'references', 'UI原型纪律.md')

// 切段取子串：锚点找不到必须当场红，否则 slice 会静默退化成"整个文件"。
const cut = (body, from, to) => {
  const i = body.indexOf(from)
  assert.ok(i >= 0, `锚点失效（文档已改写，断言需同步）：${from}`)
  const j = to === undefined ? body.length : body.indexOf(to, i)
  assert.ok(to === undefined || j > i, `结束锚点失效：${to}`)
  return body.slice(i, j)
}

// 插槽的逐字原文。产出原型的唯一途径是 preview.mjs，所以这份清单真正的契约方是
// **工具的 SLOTS 探针与容器**——纪律只列插槽名，不再逐字复述 HTML（复述一份就会漂）。
const SLOTS = [
  '<title>UI 原型</title>',
  '<h1 id="proto-title">UI 原型</h1>',
  '<p id="proto-subtitle"></p>',
  '<div class="devices" data-anno-canvas><!-- SCREENS --></div>',
  '<div class="anno-notes-body notes-body" id="proto-notes"></div>',
  '<style id="project-theme"></style>',
  '<style id="proto-custom"></style>',
  '<script id="proto-script"></script>',
]

// 纪律 §8.1 插槽表里的插槽名，与工具 `slot --set` 的取值一一对应。
const SLOT_NAMES = ['title', 'subtitle', 'screens', 'notes', 'theme', 'custom', 'script']
const DOCUMENTED_SLOT_NAMES = ['title', 'subtitle', 'screens', 'notes', 'theme', 'custom']

const FIXED_REGIONS = ['THEME', 'DESIGN-SYSTEM', 'ICONS', 'SCREEN-SCRIPT', 'ANNO-FRAMEWORK:CSS', 'ANNO-FRAMEWORK:JS', 'ANNOTATIONS']

test('每个插槽在容器里逐字出现且各只出现一次', () => {
  for (const slot of SLOTS) {
    const hits = template.split(slot).length - 1
    assert.equal(hits, 1, `插槽必须唯一可定位（实际 ${hits} 次）：${slot}`)
  }
})

test('工具的插槽探针与容器逐字一致，纪律 §8.1 的插槽名与工具取值一一对应', () => {
  // 工具侧：每个 SLOTS 探针都要能在容器里定位到，否则 `slot --set` 会静默不改。
  const tool = read(prdRoot, 'scripts', 'preview.mjs')
  const probes = [...cut(tool, 'const SLOTS = {', '\nconst TITLE_RE').matchAll(/probe: '([^']+)'/g)].map((m) => m[1])
  assert.equal(probes.length, SLOT_NAMES.length - 1, `工具里的可探针插槽数与 §8.1 表对不上（工具 ${probes.length} / 表 ${SLOT_NAMES.length}）`)
  for (const probe of probes) {
    assert.ok(template.includes(probe), `工具的插槽探针在容器里定位不到，slot 命令会静默不改：${probe}`)
  }

  // 工具侧的键名：`slot --set <名>` 的取值集合。
  const keys = [...cut(tool, 'const SLOTS = {', '\nconst TITLE_RE').matchAll(/^  ([a-z]+): \{/gm)].map((m) => m[1])
  assert.deepEqual(keys.sort(), [...SLOT_NAMES].sort(), '工具的插槽键与 §8.1 表的插槽名必须一致')

  // 纪律侧：§8.1 的表里每个插槽名都在场，agent 才知道 --set 能填什么。
  const table = cut(discipline, '### 8.1 ', '### 8.2')
  for (const name of DOCUMENTED_SLOT_NAMES) {
    assert.ok(table.includes('`' + name + '`'), `§8.1 表格里缺插槽名，agent 无从知道 --set 能填什么：${name}`)
  }
  for (const cmd of ['init', 'screen', 'slot', 'check']) {
    assert.ok(table.includes('preview.mjs ' + cmd) || table.includes('… ' + cmd), `§8.1 命令表里缺 ${cmd}`)
  }
})

test('固定实现区的标记成对在场且顺序正确', () => {
  for (const mark of FIXED_REGIONS) {
    // 认 `<!-- ` 前缀的那一处：标记名本身还会作为读法示例出现在注释正文与纪律里。
    const begin = template.indexOf(`<!-- ${mark}:BEGIN`)
    const end = template.indexOf(`<!-- ${mark}:END`)
    assert.ok(begin >= 0, `容器缺标记 ${mark}:BEGIN——该区被改写或删掉了`)
    assert.ok(end > begin, `${mark} 的 BEGIN 必须在 END 之前`)
  }
  assert.ok(template.includes('SCREENS:BEGIN') && template.includes('SCREENS:END'), '容器缺 SCREENS 插槽标记')
  assert.ok(template.includes('PROJECT-THEME:BEGIN'), '容器缺 PROJECT-THEME 插槽标记')
})

test('容器不含示例业务内容——范例会锚定 agent 的产出', () => {
  // SCREENS 区只允许是注释 + 那一行空插槽；塞进一屏示例，这里会立刻涨到几千字节。
  const region = cut(template, '<!-- SCREENS:BEGIN', '<!-- SCREENS:END')
  assert.ok(
    region.length < 400,
    `SCREENS 区应只有空插槽（当前 ${region.length} 字节）——容器里放示例屏会让产出照抄示例的业务场景与布局`
  )
  // 容器自身不含占位符：残留的【一定来自 agent 填进插槽的内容，这让 §6 那道自检有确定语义。
  assert.doesNotMatch(template, /【/, '容器全文不得含【占位符')
})

test('批注数据块是可解析的 JSON，且带定位所需的字段骨架', () => {
  const start = template.indexOf('<script type="application/json" id="anno-data">')
  assert.ok(start >= 0, '批注数据块必须是 id="anno-data" 的 application/json 脚本块')
  const from = template.indexOf('>', start) + 1
  const to = template.indexOf('</script>', from)
  const data = JSON.parse(template.slice(from, to))
  assert.equal(data.schema, 'prd-annotations@1')
  assert.ok(Array.isArray(data.global), 'global[] 收整体反馈')
  assert.ok(Array.isArray(data.items), 'items[] 收元素批注')
  assert.ok(template.indexOf('<!-- ANNOTATIONS:BEGIN') < start, '数据块必须在 ANNOTATIONS:BEGIN 之后')
  assert.ok(to < template.indexOf('<!-- ANNOTATIONS:END'), '数据块必须在 ANNOTATIONS:END 之前')
})

// 纪律 §7.3 教 agent 用 `sed -n '/ANNOTATIONS:BEGIN/,/ANNOTATIONS:END/p'` 取批注。
// 这条命令按**行**取段，取到第一个含结束标记字样的行就停——所以容器里任何地方
// （包括注释里的命令示例本身）出现结束标记字样，都会让这条读法在那里提前截断，
// 拿到一段不完整、解析不出 JSON 的文本。真跑时正是这样：注释里写着的命令示例把
// 命令自己废掉了，读回来只有三行注释。这里按同一套行语义复现该命令。
test('纪律教的取段读法在容器上真能跑通', () => {
  const lines = template.split('\n')
  const from = lines.findIndex((l) => l.includes('ANNOTATIONS:BEGIN'))
  assert.ok(from >= 0, '容器里找不到 ANNOTATIONS:BEGIN')
  const rel = lines.slice(from + 1).findIndex((l) => l.includes('ANNOTATIONS:END'))
  assert.ok(rel >= 0, '容器里找不到 ANNOTATIONS:END')
  const region = lines.slice(from, from + 1 + rel + 1).join('\n')

  const open = region.indexOf('{')
  const close = region.lastIndexOf('}')
  assert.ok(open >= 0 && close > open, '取到的段落里没有完整 JSON——结束标记字样在数据块之前就出现了')
  assert.doesNotThrow(
    () => JSON.parse(region.slice(open, close + 1)),
    '取到的段落解析不出 JSON：这条读法在容器上是坏的'
  )
})

// 批注文本是用户自由输入，里面出现脚本结束标签会把数据块提前闭合，整份文件的批注报废。
test('写回数据块前转义了脚本结束标签', () => {
  assert.ok(
    template.includes('text.replace(/</g, "\\\\u003c")'),
    'persist 必须把批注 JSON 里的每个 "<" 转成 \\u003c 再写进数据块'
  )
})

test('两种批注各自的锚点属性都在', () => {
  assert.match(template, /\[data-anno\]/, '框架必须扫描 [data-anno]（AI 侧说明）')
  assert.match(template, /data-anno-kind/, '待拍板批注靠 data-anno-kind="question" 区分')
  assert.match(template, /data-anno-user/, '用户批注必须落一个 data-anno-user 锚点在元素上')
  assert.match(template, /data-anno-rt/, '运行时节点必须带 data-anno-rt 以便回写时剥离')
  assert.match(template, /querySelectorAll\("\[data-anno-rt\]"\)/, '回写前必须剥离运行时节点')
})

// 运行时元素靠 el.hidden 控制显隐，但作者样式里的 display 会压过 [hidden] 的 UA 默认值。
// 真跑撞出过：.anno-cursor 写了 display:flex，于是那枚跟随光标的气泡从头到尾没能藏住，
// 取消批注后残留在页面上。凡是用 hidden 控制的运行时元素，都要有配套的 [hidden] 规则。
test('用 hidden 控制显隐的运行时元素都有配套的 [hidden] 规则', () => {
  for (const cls of ['.anno-pop', '.anno-name-tip', '.anno-cursor']) {
    assert.match(
      template,
      new RegExp(`\\${cls}\\[hidden\\]\\s*\\{[^}]*display:\\s*none`),
      `${cls} 设了 display，就必须显式写 ${cls}[hidden]{display:none}，否则 hidden 属性无效`
    )
  }
})

test('容器不带明暗切换装置——多数项目没有暗色，容器的能力不该变成对内容的要求', () => {
  assert.doesNotMatch(template, /data-theme/, '容器不应有主题切换属性')
  assert.doesNotMatch(template, /prefers-color-scheme/, '容器不应按系统偏好切换主题')
  const sec = cut(discipline, '### 8.4', undefined)
  assert.match(sec, /MUST NOT 假设产品有暗色模式/, '§8.4 必须写明不得假设产品有暗色')
})

test('容器是零外链单文件', () => {
  assert.equal((template.match(/https?:\/\//g) || []).length, 0, '不得出现 http(s) 外链')
  assert.doesNotMatch(template, /<script[^>]+src=/, '不得引用外部脚本')
  assert.doesNotMatch(template, /<link[^>]+href=/, '不得引用外部样式')
  assert.doesNotMatch(template, /@import\s+url\(/, '不得 @import 网络资源')
  // 内联 SVG 不需要 xmlns；一旦出现就说明用了 data-URI 图标，会把 http:// 带进来。
  assert.doesNotMatch(template, /xmlns/, '不得出现 xmlns（图标必须是内联 SVG，不能用 data-URI）')
})

test('容器内联脚本语法可解析', () => {
  const re = /<script(?![^>]*type="application)[^>]*>([\s\S]*?)<\/script>/g
  let m
  let count = 0
  while ((m = re.exec(template))) {
    count += 1
    assert.doesNotThrow(() => new Function(m[1]), `内联脚本 #${count} 语法错误`)
  }
  assert.ok(count >= 2, '容器应有原型交互脚本与批注框架脚本两段')
})

test('纪律 §8.3 列的每个 class 都在容器里真有定义', () => {
  const table = cut(discipline, '### 8.3', '### 8.4')
  const listed = new Set()
  for (const m of table.matchAll(/`([^`]+)`/g)) {
    for (const c of m[1].matchAll(/\.[a-z][a-z0-9-]*/g)) listed.add(c[0])
  }
  assert.ok(listed.size >= 40, `§8.3 应列出成套 class（当前只抽到 ${listed.size} 个，表格格式可能变了）`)
  const missing = [...listed].filter((cls) => !new RegExp(`\\${cls}(?![a-z0-9-])`).test(templateWithBaseline))
  assert.deepEqual(missing, [], `纪律列了容器里不存在的 class，agent 会照抄一个没样式的名字：${missing.join(' ')}`)
  // 反向：这张表 MUST NOT 在默认装配下成立——它成立就说明外观层又被塞回默认路径了。
  const btnDefined = /\.btn(?![a-z0-9-])\s*\{/.test(template)
  assert.ok(!btnDefined, '外观层回到了默认装配：风格 MUST 由项目真实样式来源决定，容器 MUST NOT 替产出方定死')
})

test('§8.2 的结构 class 与状态类都在容器里', () => {
  for (const cls of ['.devices', '.device-wrap', '.device-name', '.device', '.app-bar', '.screen', '.status', '.is-default', '.is-desktop']) {
    assert.ok(new RegExp(`\\${cls}(?![a-z0-9-])`).test(template), `容器缺结构样式 ${cls}`)
  }
})

test('图标 id 双向一致：纪律列的容器都有，容器有的纪律都列了', () => {
  const inTemplate = new Set([...template.matchAll(/<symbol id="(i-[a-z-]+)"/g)].map((m) => m[1]))
  const section = cut(discipline, '图标 id：', '### 8.4')
  const inDoc = new Set([...section.matchAll(/`(i-[a-z-]+)`/g)].map((m) => m[1]))
  assert.ok(inTemplate.size >= 30, `容器应内置成套图标（当前 ${inTemplate.size} 个）`)
  const missing = [...inDoc].filter((id) => !inTemplate.has(id))
  const unlisted = [...inTemplate].filter((id) => !inDoc.has(id))
  assert.deepEqual(missing, [], `纪律列了容器没有的图标 id：${missing.join(' ')}`)
  assert.deepEqual(unlisted, [], `容器有但纪律没列的图标 id（agent 不会知道能用）：${unlisted.join(' ')}`)
})

test('容器里 JS 动态引用的图标 id 都已定义', () => {
  const defined = new Set([...template.matchAll(/<symbol id="(i-[a-z-]+)"/g)].map((m) => m[1]))
  const used = new Set([
    ...[...template.matchAll(/ico\("(i-[a-z-]+)"/g)].map((m) => m[1]),
    ...[...template.matchAll(/<use href="#(i-[a-z-]+)"/g)].map((m) => m[1]),
  ])
  const missing = [...used].filter((id) => !defined.has(id))
  assert.deepEqual(missing, [], `引用了未定义的图标：${missing.join(' ')}`)
})

test('dw-prd 侧接线：纪律 §7/§8 立判据，流程两步与质量清单都提到它', () => {
  assert.match(discipline, /##\s*7\.\s*界面批注框架/, 'UI原型纪律 必须有批注框架一节')
  assert.match(discipline, /##\s*8\.\s*怎么往容器里填内容/, 'UI原型纪律 必须有插槽契约一节')

  // §7 是指针，批注框架的判据住在 原型批注框架.md
  assert.match(cut(discipline, '## 7.', '## 8.'), /原型批注框架\.md/, '§7 必须指向 原型批注框架.md')
  const sec7 = read(prdRoot, 'references', '原型批注框架.md')
  assert.match(sec7, /MUST NOT\s*\*{0,2}逐字重写/, '批注框架必须禁止逐字重写固定实现')
  assert.match(sec7, /data-anno=/, '批注框架必须给出元素说明的写法')
  assert.match(sec7, /ANNOTATIONS:BEGIN/, '批注框架必须给出只读批注块的读法')
  assert.match(sec7, /MUST NOT 为此通读整份 HTML/, '批注框架必须禁止为取批注通读整份 HTML')

  const sec8 = cut(discipline, '## 8.')
  assert.match(sec8, /MUST NOT 通读容器/, '§8 必须明确产出原型不用读容器')
  assert.match(sec8, /不构成对项目技术栈或组件库的要求/, '§8 必须声明容器不构成对项目的技术要求')

  const flow = read(prdRoot, 'references', '00-prd生成流程.md')
  assert.match(flow, /MUST 走 `scripts\/preview\.mjs` 的 `init`/, '组稿生成原型那步必须要求走工具，而不是手工复制容器')
  assert.match(flow, /MUST NOT 手工复制容器再逐行替换/, '组稿生成原型那步必须禁止手工复制再逐行替换')
  assert.match(flow, /MUST 同时告诉用户可以直接在原型上批注/, '用户过稿门必须告知用户批注入口')
  assert.match(flow, /preview\.mjs annotations/, '收回意见那步必须给出取批注的命令')

  const checklist = read(prdRoot, 'references', 'prd质量清单.md')
  assert.match(checklist, /preview\.mjs check/, '质量清单必须要求跑 check')
  assert.match(checklist, /固定实现区\*{0,2}全部\*{0,2}未被改写/, '质量清单必须验固定实现区完整')
  assert.match(read(prdRoot, 'SKILL.md'), /原型批注框架/, 'dw-prd SKILL.md 的关键纪律必须收录本条')
})

test('dw-workflow 侧接线：下游读原型时被告知连元素批注一起读', () => {
  const wf = path.join(skillsRoot, 'dw-workflow')
  for (const rel of [
    ['references', '00-流程总纲.md'],
    ['references', '路径-lean.md'],
  ]) {
    const body = read(wf, ...rel)
    assert.match(body, /MUST 连元素批注一起读|MUST 连元素批注/, `${rel.join('/')} 必须要求连元素批注一起读`)
    assert.match(body, /ANNOTATIONS:BEGIN/, `${rel.join('/')} 必须给出批注块的读法`)
  }
})

// 真正打开原型的是这几个执行点。判据只写在总纲/自足册里，等于写给一个当时不在场的读者：
// Step 1 是完整路径上第一次打开原型的地方，Step 4 落 spec，Step 8 落测试用例。
test('dw-workflow 侧接线：每个真打开原型的执行点都给出了取批注的命令', () => {
  const wf = path.join(skillsRoot, 'dw-workflow')
  const POINTS = [
    [['references', '00-流程总纲.md'], null],
    [['references', '路径-lean.md'], null],
    [['references', '步骤-1-7-设计与实现.md'], 'Step 1'],
    [['references', '步骤-1-7-设计与实现.md'], 'Step 4'],
    [['references', '步骤-8-10-测试.md'], 'Step 8'],
  ]
  for (const [rel, step] of POINTS) {
    const body = read(wf, ...rel)
    const scope = step ? cut(body, `## ${step}`, `## Step ${Number(step.split(' ')[1]) + 1}`) : body
    assert.match(
      scope,
      /preview\.mjs annotations/,
      `${rel.join('/')}${step ? ' ' + step : ''} 必须给出取批注的命令——只说"要连批注一起读"而不说怎么取，agent 只能去通读整份 HTML`
    )
    assert.match(scope, /data-anno/, `${rel.join('/')}${step ? ' ' + step : ''} 必须点名 AI 侧 data-anno 说明也要读`)
    assert.match(scope, /preview\.mjs screens/, `${rel.join('/')}${step ? ' ' + step : ''} 必须给出列屏目录的命令——屏多时只给 extract，agent 只能整份读`)
    assert.match(scope, /extract <原型文件> --screen/, `${rel.join('/')}${step ? ' ' + step : ''} 必须给出按屏取的命令`)
  }
})

// 工具是唯一入口，那么"取批注"这件事就必须真能一条命令拿全三类。
test('annotations 命令一次给出三类批注：用户逐元素、全局反馈、AI 侧 data-anno', () => {
  const tool = read(prdRoot, 'scripts', 'preview.mjs')
  const fn = cut(tool, 'function cmdAnnotations', '\nfunction ')
  for (const [needle, what] of [
    ['items', '用户逐元素批注'],
    ['global', '全局反馈'],
    ['collectAiNotes', 'AI 侧 data-anno 说明'],
  ]) {
    assert.ok(fn.includes(needle), `annotations 命令没有输出${what}，三类少一类就得靠通读 HTML 补`)
  }
  assert.ok(fn.includes('json'), 'annotations 必须支持 --json，下游要结构化取用')
})

test('三类 PRD 模板的「不在用户界面内展示」项指向气泡出口', () => {
  for (const name of ['change-prd.md', 'lite-issue-prd.md', 'product-prd.md']) {
    const body = read(prdRoot, 'assets', 'templates', name)
    const row = body.split('\n').find((l) => l.includes('不在用户界面内展示'))
    assert.ok(row, `${name} 缺「不在用户界面内展示」项`)
    assert.match(row, /data-anno/, `${name} 该项必须指出元素级说明的出口`)
  }
})

// FR-011 此前是唯一一条零 AC 的需求，而它管的正是"用户写了一堆批注、文件里一条都没有
// 却以为存好了"这个最贵的失败。行为在浏览器里，这里锁它的两条短路与触发点。
// 页面行为要真浏览器才跑得起来：这里锁横幅的结构与"不能写回时不发写入"的短路，横幅的出现与
// 重试节奏由文末"页面保存状态机"的用例在 vm 里真跑。
test('不能写回时有未写回批注即显示横幅，横幅含复制与下载，且不发写入请求', () => {
  const banner = cut(template, 'function showBanner()', '\n    function ')
  assert.match(banner, /if \(!pending\) return false/, '没有未写回的批注就不出横幅')
  for (const m of ['offline', 'stopped', 'retrywait']) {
    assert.ok(banner.includes('mode === "' + m + '"'), '横幅 MUST 覆盖状态 ' + m)
  }
  assert.match(banner, /if \(LOCAL\) return !\(handle && granted\)/, 'file:// 下未授权写文件时出横幅')
  assert.ok(template.includes('这些批注还没保存到原型文件，AI 看不到。换地址打开前，先点复制 JSON 或下载副本。'), '横幅主文案')
  assert.match(template, /data-act="b-copy">[^;]*复制 JSON/, '横幅有复制 JSON 按钮')
  assert.match(template, /data-act="b-download">[^;]*下载副本/, '横幅有下载副本按钮')
  assert.ok(template.includes('已停止自动重试。') && template.includes('重新尝试保存'), '重试用尽后的文案与按钮')
  const sync = cut(template, 'function sync(', '\n    function ')
  assert.match(sync, /mode !== "writable" && mode !== "retrywait"\) return/, 'sync MUST 只在可写 / 重试等待状态发请求')
  assert.match(cut(template, 'function probeFailed(', '\n    function '), /scheduleRetry\(probe\)/, '探测失败重试的是探测，不是同步')
  assert.doesNotMatch(template, /function explainOnce\(/, '首次弹窗 MUST 删除，由横幅取代')
})

test('批注数据结构容纳 replies 且旧数据缺省为空数组', () => {
  assert.match(template, /replies\s*:/)
  const seg = cut(template, 'function blank()', 'function normalize(')
  assert.match(seg, /replies:\s*\[\]/)
  const parseSeg = cut(template, 'function normalize(', 'function parse(')
  assert.match(parseSeg, /d\.replies\s*=\s*Array\.isArray\(d\.replies\)\s*\?\s*d\.replies\s*:\s*\[\]/)
})

test('AI 说明气泡带稳定锚点并提供回复编辑删除入口', () => {
  assert.match(template, /data-anno-id/)
  assert.match(template, /data-anno-note-id/)
  assert.match(template, /function nextAnnoId\(/)
  assert.match(template, /function openNote\(/)
  assert.match(template, /data-redit/)
  assert.match(template, /data-rdel/)
  assert.match(template, /data-anno-text/)
  assert.match(template, /逐字比对|=== want/)
  assert.match(template, /el\.setAttribute\("data-anno-id", nid\)/)
})

test('annotations 输出用户对说明的回复，包含快照字段与孤儿标记', () => {
  const tool = read(prdRoot, 'scripts', 'preview.mjs')
  const fn = cut(tool, 'async function cmdAnnotations', '\n/* ────────────────── check')
  assert.match(fn, /replies/)
  assert.match(fn, /noteText/)
  assert.match(fn, /noteKind/)
  assert.match(fn, /orphan/)
  assert.match(fn, /对说明的回复/)
})

test('批注出口明确包含用户对说明的回复第四类', () => {
  const tool = read(prdRoot, 'scripts', 'preview.mjs')
  const fn = cut(tool, 'async function cmdAnnotations', '\n/* ────────────────── check')
  assert.match(fn, /对说明的回复/)
  assert.match(fn, /user:\s*\{[\s\S]*replies/)
})

// ---------------------------------------------------------------------------
// 批注变成对话：AI 用 reply 回复，用户在页面上继续追加
// spec：docs/spec/2026-10-20-原型批注对话与AI回复-lean-change-spec.md
//
// 页面行为要真浏览器才跑得起来，本仓库零依赖、没有。能脱离 DOM 的函数（状态判定、署名、导出、滞留
// 批注并入）从容器里切出来真跑；整段脚本在文末用 vm 加伪造的 fetch 与计时器跑保存状态机；其余锁结构。
// ---------------------------------------------------------------------------

// 从容器源码切出一个函数真跑：锚点失效当场红（cut 保证），MUST NOT 在测试里另写一份实现。
const liveFn = (name, end) => new Function(`${cut(template, `function ${name}(`, end)}; return ${name}`)()

test('页面与工具的待处理判定同一口径：最后一句是 AI 才算已回复', () => {
  const isPending = liveFn('isPending', '\n    function whoOf(')
  assert.equal(isPending({}), true, '没人回过 = 待处理')
  assert.equal(isPending({ thread: [{ by: 'ai' }] }), false)
  assert.equal(isPending({ thread: [{ by: 'ai' }, { by: 'user' }] }), true, '用户追加之后 MUST 回到待处理')
  const tool = read(prdRoot, 'scripts', 'preview.mjs')
  assert.match(cut(tool, 'function threadStatus(', '\n}'), /last\.by === 'ai' \? 'answered' : 'pending'/)
})

test('用户批注点开是对话浮层：原话可改可删、AI 回复只读、末尾追加；全局反馈与失联条目同入口', () => {
  const fn = cut(template, 'function openThread(', '\n    function ')
  assert.match(fn, /data-medit/, '自己说的话 MUST 可改')
  assert.match(fn, /data-mdel/, '自己说的话 MUST 可删')
  assert.match(fn, /mineRow \?/, 'AI 的回复 MUST NOT 出改删入口')
  assert.match(fn, /by: "user"/, '页面追加的 MUST 记成用户说的')
  assert.match(fn, /nextId\(thread, "me"\)/, '页面侧 id 前缀 MUST 与工具侧 ai 不同')
  assert.doesNotMatch(template, /function openEditor\(/, '被取代的编辑浮层 MUST 删掉')
  const global = cut(template, 'function openGlobal(', '\n    function ')
  assert.match(global, /openThread\(ref\[0\], ref\[1\]/, '全局反馈与失联条目 MUST 能点开对话')
  assert.match(global, /released/, '放行过的条目 MUST 与真失联的分开标')
  const note = cut(template, 'function openNote(', '\n    function ')
  assert.match(note, /r\.by === "ai"/, '说明回复里 AI 那句 MUST 只读')
  const render = cut(template, 'function render(', '\n    function ')
  assert.match(render, /anno-pin--answered/, '已回复的图钉 MUST 与待处理的一眼可分')
})

// ---------------------------------------------------------------------------
// 批注框架不得改写被批注元素的定位，图钉不得被裁切或遮挡
// spec：docs/spec/2026-08-27-原型批注框架绝对定位与图钉可见性-lean-change-spec.md
//
// 这三条锁的都是**写错了页面照常打开、只是悄悄错位或看不见**的那类知识（缺陷报告
// docs/report/2026-08-27-ai-prd-批注框架缺陷报告.md 记录的两处正是如此），静态断言是
// 唯一可行的闸——容器的 DOM 行为要真浏览器才跑得起来，本仓库零第三方依赖、没有。
// ---------------------------------------------------------------------------

// 取某个选择器块里的 z-index。找不到就当场红：选择器改名后断言必须跟着改，
// 静默退化成"没查到就算过"会让整条层级契约失效。
const zIndexOf = (selector) => {
  const i = template.indexOf(selector + ' {')
  assert.ok(i >= 0, `选择器失效（容器已改写，断言需同步）：${selector}`)
  const block = template.slice(i, template.indexOf('}', i))
  const m = block.match(/z-index:\s*(\d+)/)
  assert.ok(m, `${selector} 块里没有 z-index`)
  return Number(m[1])
}

test('提升定位只作用于取值 rel 的宿主——绝对定位元素打了批注不会被打回文档流', () => {
  // 缺陷 1：[data-anno-host] 与作者的单 class 规则同权重且排在后面，无条件提升会让
  // position: absolute 的元素当场错位，而作者会误判成自己布局写错。
  assert.ok(
    template.includes('[data-anno-host="rel"] { position: relative; }'),
    '提升定位的规则 MUST 按取值收窄为 [data-anno-host="rel"]，MUST NOT 作用于全部宿主',
  )
  assert.ok(
    !/\[data-anno-host\]\s*\{[^}]*position:/.test(template),
    'MUST NOT 存在无条件给 [data-anno-host] 设 position 的规则',
  )

  const attach = cut(template, 'function attach(el, pin)', 'function render()')
  assert.ok(
    attach.includes('getComputedStyle(host)') && attach.includes('=== "static"'),
    'attach() MUST 按 computed position 判定，只有本来是 static 的宿主才提升',
  )
  // 同一元素挂多枚图钉时，第二枚会读到已被提升的 relative；不设守卫就会把提升撤掉。
  assert.ok(
    attach.includes('getAttribute("data-anno-host") === null'),
    'attach() MUST 只在首枚图钉时判定定位，后续沿用已有取值',
  )
  // 属性本身要恒加：点图钉靠 pin.closest("[data-anno-host]") 回到宿主再找说明元素，
  // 属性缺席会让绝对定位元素上的 AI 说明打不开（回复功能一并失效）。
  assert.ok(
    template.includes('pin.closest("[data-anno-host]")'),
    '点击图钉仍靠 [data-anno-host] 回溯宿主——该属性 MUST 恒加，只用取值区分要不要提升',
  )
  assert.ok(
    /setAttribute\("data-anno-host",\s*pos === "static" \? "rel" : ""\)/.test(attach),
    '属性 MUST 无条件写上，用 "rel" / "" 两个取值区分是否提升定位',
  )
})

test('图钉贴元素内侧——外侧偏移会被任何 overflow 祖先裁掉', () => {
  // 缺陷 2 的一半：画布类原型几乎必然有滚动容器，负偏移正好落在裁切区外，
  // 图钉整枚看不见，用户会以为批注没保存成功。
  const pinCss = cut(template, '.anno-pin {', '}')
  const top = pinCss.match(/top:\s*(-?\d+)px/)
  assert.ok(top, '.anno-pin MUST 显式给出 top')
  assert.ok(Number(top[1]) >= 0, `.anno-pin 的 top MUST NOT 为负（当前 ${top[1]}px）——负值会被 overflow 裁掉`)

  const attach = cut(template, 'function attach(el, pin)', 'function render()')
  const start = attach.match(/var off = (-?\d+);/)
  assert.ok(start, 'attach() MUST 计算图钉的水平偏移')
  assert.ok(Number(start[1]) >= 0, `图钉水平偏移的起点 MUST NOT 为负（当前 ${start[1]}px）`)
  // 图钉宽度随标记变宽，偏移按前面图钉的实际宽度累加，不能再是固定步长
  assert.match(attach, /offsetWidth/, 'attach() MUST 按前面图钉的实际宽度累加偏移')
  assert.doesNotMatch(attach, /n \* 21/, '固定 21px 步长 MUST 删除')
})

test('图钉的层级压过无层级内容、低于纪律要求的浮层、低于批注框架自身的每一层', () => {
  // 图钉层级 1：压过没有层级的兄弟元素（2026-08-27 的修复不回退），又低于显式写了不小于 2 的
  // 浮层（R11：浮层盖住宿主时也盖住图钉）。再往上拉会反过来盖住框架自己的工具栏与弹窗，
  // 所以是一段区间，两头都要锁。浏览器行为由 prototype-overlay-pin.test.mjs 守。
  const pin = zIndexOf('.anno-pin')
  assert.ok(pin > 0 && pin < 2, `.anno-pin 的 z-index MUST 大于 0 且小于 2（当前 ${pin}）`)
  ;['.anno-notes-panel', '.anno-bar', '.anno-pop', '.anno-name-tip', '.anno-cursor'].forEach((sel) => {
    assert.ok(pin < zIndexOf(sel), `.anno-pin(${pin}) MUST 低于 ${sel}(${zIndexOf(sel)})，否则会遮住框架自己的 UI`)
  })
  assert.ok(zIndexOf('.anno-pop') < zIndexOf('.anno-name-tip') && zIndexOf('.anno-name-tip') < zIndexOf('.anno-cursor'),
    '顶部姓名警示气泡 MUST 高于普通弹窗且低于拾取光标')
  // 屏目录：盖过图钉、低于批注弹层；不低于设计说明面板，也就不低于产出方浮层的层级上限
  const nav = zIndexOf('.anno-nav')
  assert.ok(pin < nav && nav < zIndexOf('.anno-pop'), `.anno-nav(${nav}) MUST 高于图钉(${pin})、低于 .anno-pop(${zIndexOf('.anno-pop')})`)
  assert.ok(nav >= zIndexOf('.anno-notes-panel'), `.anno-nav(${nav}) MUST 不低于产出方浮层的层级上限 ${zIndexOf('.anno-notes-panel')}，否则产出方的浮层会盖住目录`)

  // 浮层层级的上限是设计说明面板的层级，被复制到纪律、卡片与需求真相源三处：纪律要告诉作者
  // 这条上限（否则他在 custom 插槽里写个更高的值就盖住框架自己的 UI 了），卡片与真相源是下一个
  // 零上下文 agent 的入口。三处各记一个数就会漂，所以按容器里面板的实际取值逐处比对。
  const limit = zIndexOf('.anno-notes-panel')
  ;[
    ['UI原型纪律 §8.4', discipline],
    ['engineering-context/cards/dw-system.md', read(repoRoot, 'engineering-context', 'cards', 'dw-system.md')],
    ['docs/REQUIREMENTS.md', read(repoRoot, 'docs', 'REQUIREMENTS.md')],
  ].forEach(([where, body]) => {
    // 只查 body.includes(pin) 太弱——文件别处出现过这个数就恒真，写上限那句写错了照样绿。
    // 所以抓「上限」二字近旁的数字逐个比对。
    const written = [...body.matchAll(/上限[^\d\n]{0,12}(\d{2,})|(\d{2,})[^\d\n]{0,12}上限/g)]
      .map((m) => Number(m[1] ?? m[2]))
    assert.ok(written.length > 0, `${where} MUST 写明自定义样式的 z-index 上限（${limit}），否则作者无从避让`)
    written.forEach((n) => {
      assert.equal(n, limit, `${where} 写的 z-index 上限 ${n} 与设计说明面板层级 ${limit} 不一致——同一个量 MUST NOT 各记一个数`)
    })
  })
})

// ---------------------------------------------------------------------------
// 局域网多人批注：页面侧
// spec：docs/spec/2026-12-04-dw-system-原型局域网多人批注-eng-spec.md §2.4、§4.8–§4.12、§10
// ---------------------------------------------------------------------------

// 一次切出多个函数真跑：函数之间互相调用时一起切；MUST NOT 在测试里另写一份实现。
const liveFns = (names) =>
  new Function(names.map((n) => cut(template, 'function ' + n + '(', '\n    function ')).join('\n') + '\nreturn {' + names.join(',') + '}')()

const jsonClone = (o) => JSON.parse(JSON.stringify(o))

test('重试间隔表是容器里的常量：8 项、不降、总和不超过 5 分钟', () => {
  const RETRY = new Function(cut(template, 'var RETRY = ', '];') + '];\nreturn RETRY')()
  assert.equal(RETRY.length, 8)
  assert.deepEqual([...RETRY], [2, 4, 8, 16, 32, 60, 60, 60])
  RETRY.forEach((n, i) => i && assert.ok(n >= RETRY[i - 1], '间隔不降'))
  assert.ok(RETRY.reduce((a, b) => a + b, 0) <= 300, '总共不超过 5 分钟')
})

test('滞留批注：旧版本地存储里文件里没有的记录并进来，删除记录挡住复活，旧记录推导的 uid 与服务端同值', () => {
  const { upgrade, mergeLocal } = liveFns(['legacyUid', 'upgrade', 'mergeLocal'])
  const shape = (o) => ({ schema: 'prd-annotations@2', updatedAt: '', people: [], items: [], global: [], replies: [], deleted: [], ...o })
  const oldRaw = shape({
    schema: 'prd-annotations@1',
    items: [
      { id: 'u1', text: '文件里有', at: '2026-10-01T00:00:00Z', thread: [{ id: 'ai1', by: 'ai', text: 'ok', at: '2026-10-01T01:00:00Z' }] },
      { id: 'u2', text: '只在旧存储', at: '2026-10-02T00:00:00Z', thread: [{ id: 'me1', by: 'user', text: '追问', at: '2026-10-02T01:00:00Z' }] },
    ],
    global: [{ id: 'g1', text: '全局', at: '2026-10-03T00:00:00Z' }],
  })
  const fileRaw = shape({ items: [oldRaw.items[0]] })
  const page = upgrade(jsonClone(oldRaw))
  assert.equal(page.items[0].uid, 'L:items:u1@2026-10-01T00:00:00Z')
  assert.equal(page.items[0].thread[0].uid, 'L:items:u1:ai1@2026-10-01T01:00:00Z')
  const srv = upgradeData(jsonClone(oldRaw))
  const uids = (d) => d.items.concat(d.global).flatMap((r) => [r.uid, ...(r.thread || []).map((m) => m.uid)])
  assert.deepEqual(uids(page), uids(srv), '推导规则 MUST 两侧一致，否则合并会把同一条当成两条')

  const base = upgrade(jsonClone(fileRaw))
  const added = mergeLocal(base, page)
  assert.equal(added, 2, '旧存储里文件没有的：u2（带它的追问）与 g1')
  assert.deepEqual(base.items.map((x) => x.id).sort(), ['u1', 'u2'])
  assert.equal(base.global.length, 1)
  assert.equal(mergeLocal(base, page), 0, '再并一次不增加：按 uid 去重')

  // 删除记录挡住复活，并把对应记录从 base 里去掉
  const withTomb = upgrade(jsonClone(shape({ deleted: [{ uid: page.items[1].uid, id: 'u2', at: 'x' }] })))
  const base2 = upgrade(jsonClone(oldRaw))
  mergeLocal(base2, withTomb)
  assert.deepEqual(base2.items.map((x) => x.id), ['u1'], '被删的记录 MUST 去掉')
  assert.equal(mergeLocal(base2, page), 0, '已删的 u2 MUST NOT 再被并回来')
  assert.ok(!base2.items.some((x) => x.id === 'u2'))
})

test('复制 JSON 按 §2.3 导出：完整批注加定位信息，可被 import 原样导回', () => {
  const { buildExport } = new Function(
    'SCHEMA',
    cut(template, 'function buildExport(', '\n    function ') + '\nreturn {buildExport}',
  )('prd-annotations@2')
  const data = {
    schema: 'prd-annotations@2', people: [{ id: 'p1', name: '王工', prefix: '王', clients: ['aaaaaaaa'], next: 3 }],
    items: [{ id: 'u1', uid: 'aaaaaaaa-1', mark: '王1', text: '二次确认', at: '2026-12-04T05:00:00Z', screen: 'S', tag: 'button', label: 'L', path: 'p', from: { person: 'p1', client: 'aaaaaaaa' } }],
    global: [{ id: 'g1', uid: 'aaaaaaaa-2', mark: '王2', text: '整体', at: '2026-12-04T05:01:00Z', from: { person: 'p1', client: 'aaaaaaaa' } }],
    replies: [{ id: 'r1', uid: 'aaaaaaaa-3', noteId: 'a1', text: '回复说明', by: 'user', at: '2026-12-04T05:02:00Z' }],
    deleted: [{ uid: 'aaaaaaaa-0', id: 'u0', mark: '王0', at: '2026-12-04T04:00:00Z' }],
  }
  const out = jsonClone(buildExport(data, 'b.html', '2026-12-04T06:00:00Z', {
    item: (id) => ({ pos: 7, fp: 'ab12cd34', layout: 'L1', id }),
    note: (nid) => ({ pos: 9, fp: '00ff00ff', layout: 'L1', nid }),
  }))
  assert.equal(out.kind, 'prd-annotations-export')
  assert.equal(out.schema, 'prd-annotations@2')
  assert.equal(out.file, 'b.html')
  assert.deepEqual(out.people, data.people)
  assert.deepEqual(out.deleted, data.deleted)
  assert.deepEqual(out.items[0].anchor, { pos: 7, fp: 'ab12cd34', layout: 'L1', id: 'u1' }, '元素批注带定位信息')
  assert.equal(out.items[0].mark, '王1')
  assert.deepEqual(out.replies[0].noteAnchor, { pos: 9, fp: '00ff00ff', layout: 'L1', nid: 'a1' }, '说明回复带定位信息')
  assert.equal(data.items[0].anchor, undefined, '导出 MUST NOT 改动页面自己的数据')
})

test('导出的 JSON 用 import 导回原型：批注都在，同一来源再导一次文件字节不变', (t) => {
  assert.match(read(prdRoot, 'scripts', 'preview.mjs'), /cmdImport/, 'preview.mjs MUST 提供 import 子命令')
  const { buildExport } = new Function('SCHEMA', cut(template, 'function buildExport(', '\n    function ') + '\nreturn {buildExport}')('prd-annotations@2')
  const src = {
    schema: 'prd-annotations@2', people: [{ id: 'p1', name: '王工', prefix: '王', clients: ['aaaaaaaa'], next: 3 }],
    items: [{ id: 'u1', uid: 'aaaaaaaa-1', mark: '王1', text: '导入后还在的元素批注', at: '2026-12-04T05:00:00Z', screen: 'S', tag: 'button', label: 'L', path: 'p', from: { person: 'p1', client: 'aaaaaaaa' } }],
    global: [{ id: 'g1', uid: 'aaaaaaaa-2', mark: '王2', text: '导入后还在的全局反馈', at: '2026-12-04T05:01:00Z', from: { person: 'p1', client: 'aaaaaaaa' } }],
    replies: [], deleted: [],
  }
  const exported = buildExport(src, 'p.html', '2026-12-04T06:00:00Z', { item: () => null, note: () => null })
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-export-'))
  try {
    const tool = path.join(prdRoot, 'scripts', 'preview.mjs')
    const run = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8' })
    const file = path.join(dir, 'p.html')
    assert.equal(run('init', file, '--title', 'T', '--subtitle', 'S').status, 0)
    const jsonFile = path.join(dir, 'export.json')
    writeFileSync(jsonFile, JSON.stringify(exported))
    assert.equal(run('import', file, jsonFile).status, 0, '导出内容 MUST 能被 import 接受')
    const out = JSON.parse(run('annotations', file, '--json').stdout)
    const text = JSON.stringify(out)
    assert.ok(text.includes('导入后还在的元素批注') && text.includes('导入后还在的全局反馈'), '来源里的批注都在')
    assert.ok(text.includes('王工'), '署名认回对应的人')
    const before = readFileSync(file, 'utf8')
    assert.equal(run('import', file, jsonFile).status, 0)
    assert.equal(readFileSync(file, 'utf8'), before, '同一来源导两次，第二次文件字节不变')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('已处理外观：用户批注、AI 说明与全局反馈同口径，用户追问后回到待处理；CSS 用变量与 !important', () => {
  const { isPending, noteStates } = liveFns(['isPending', 'whoOf', 'noteStates']) // whoOf 只为切段完整
  assert.equal(isPending({ thread: [{ by: 'ai' }] }), false)
  assert.equal(isPending({ thread: [{ by: 'ai' }, { by: 'user' }] }), true, '用户追问后回待处理')
  const rep = (id, noteId, by, at) => ({ id, noteId, by, at })
  const s = jsonClone(noteStates([
    rep('r1', 'a1', 'user', '2026-12-04T01:00:00Z'), rep('ar1', 'a1', 'ai', '2026-12-04T02:00:00Z'),
    rep('r2', 'a2', 'user', '2026-12-04T01:00:00Z'), rep('ar2', 'a2', 'ai', '2026-12-04T02:00:00Z'), rep('r3', 'a2', 'user', '2026-12-04T03:00:00Z'),
    rep('ar9', 'a3', 'ai', '2026-12-04T09:00:00Z'), rep('r9', 'a3', 'user', '2026-12-04T08:00:00Z'),
  ]))
  assert.deepEqual(s, { a1: true, a2: false, a3: true }, '按时间排序后看每串最后一句，不依赖数组顺序')
  // CSS：变量、已处理规则
  const css = read(prdRoot, 'assets', 'templates', 'ui-prototype-framework', 'anno.css')
  for (const v of ['--anno-user', '--anno-note', '--anno-ask', '--anno-done']) assert.ok(css.includes(v + ':'), '缺私有颜色变量 ' + v)
  assert.match(css, /--anno-done:\s*var\(--success\)/)
  const answered = cut(css, '.anno-pin--answered {', '}')
  assert.match(answered, /background:\s*var\(--anno-done\)\s*!important/, '已处理填绿')
  assert.match(answered, /border:\s*2px solid var\(--anno-user\)\s*!important/, '已处理描本色边')
  assert.match(css, /\.anno-pin--note\.anno-pin--answered\s*\{[^}]*--anno-note/, '说明的已处理描蓝边')
  assert.match(css, /\.anno-dot--answered\s*\{[^}]*--anno-done/, '全局反馈的状态点同口径')
  assert.doesNotMatch(css, /oklch\(0\.6 0\.22 350\)[^;]*;[^}]*\}\s*\n\s*\.anno-pin--user/, '图钉色 MUST 走变量')
  assert.equal([...css.matchAll(/oklch\(0\.6 0\.22 350\)/g)].length, 1, '紫红只在变量定义处出现一次')
  // render：AI 说明图钉也判状态
  const render = cut(template, 'function render(', '\n    function ')
  assert.match(render, /states\[nid\] === true/, 'AI 说明的图钉 MUST 判已处理')
  assert.match(render, /it\.mark \|\| String\(i \+ 1\)/, '图钉显示标记，旧批注显示序号')
})

test('署名必填：名字合法性、提交按钮弱化且可点提醒、独立警示气泡与弹窗就地提示', () => {
  const { nameValid } = liveFns(['nameValid', 'isAiName'])
  for (const bad of ['', '   ', 'a'.repeat(21), '张\u0001三', null, 'AI', ' ai ', 'Ai', 'ＡＩ']) assert.equal(nameValid(bad), false, JSON.stringify(bad))
  for (const ok of ['张', '王工', ' 王工 ', 'a'.repeat(20), '😀'.repeat(20)]) assert.equal(nameValid(ok), true, JSON.stringify(ok))
  assert.match(template, /class="anno-name"[^>]*placeholder="你的名字（必填）"/, '名字输入框常驻工具栏')
  assert.match(template, /nameTip\.className = "anno-name-tip"/, '使用独立警示气泡节点 nameTip')
  assert.match(template, /nameTip\.setAttribute\("data-anno-rt", ""\)/, '独立警示气泡带 data-anno-rt 以便序列化剥离')
  assert.match(cut(template, 'function askName(', '\n    function '), /placeNameTip\(\)[\s\S]*nameInput\.focus\(\)/, '提示气泡加聚焦')
  assert.doesNotMatch(cut(template, 'function askName(', '\n    function '), /tip\.textContent/, 'askName MUST NOT 再复用图钉普通 tip')
  assert.match(cut(template, 'function submitState(', '\n    function '), /b\.setAttribute\("aria-disabled", String\(!ok\)\)/, '名字为空时提交按钮标 aria-disabled')
  assert.doesNotMatch(cut(template, 'function submitState(', '\n    function '), /b\.disabled = !nameOk\(\)/, '旧的原生 disabled 逻辑 MUST 删除')
  assert.match(cut(template, 'function nameWarnHtml(', '\n    function '), /请在顶部填写批注人姓名启用批注[\s\S]*data-act="focus-name"/, '弹窗就地警示条含明确文案与去填写入口')
  // 每个提交按钮都带 data-submit，每个写入弹窗都有就地警示条与提交前核对名字
  const subs = template.match(/data-role="(?:ok|add|reply)"[^>]*data-submit/g) || []
  assert.ok(subs.length >= 4, '新建批注、全局反馈、说明回复、对话追加四处提交都带 data-submit（实测 ' + subs.length + '）')
  for (const fn of ['openThread', 'openNote', 'openGlobal', 'newNote']) {
    const body = cut(template, 'function ' + fn + '(', fn === 'newNote' ? '/* ---------- 屏目录' : '\n    function ')
    assert.match(body, /nameWarnHtml\(\)/, fn + ' MUST 渲染就地警示条')
    assert.match(body, /if \(!ensureNameForSubmit\(\)\) return;/, fn + ' 的提交 MUST 先经 ensureNameForSubmit 核对名字')
  }
  assert.match(cut(template, 'bar.addEventListener("click"', '/* ---------- 署名'), /if \(!picking && !nameOk\(\)\) \{ askName\(\); return; \}/, '进入拾取前核对名字')
  assert.match(template, /nameInput\.addEventListener\("change", confirmName\)/, '确认名字走 change')
  // 样式契约：aria-disabled 不再吞点击，减少动效下关闭抖动，打印隐藏警示气泡
  const css = read(prdRoot, 'assets', 'templates', 'ui-prototype-framework', 'anno.css')
  assert.match(css, /\.anno-btn\[aria-disabled="true"\]\s*\{[^}]*cursor:\s*not-allowed/, '弱化提交按钮保留禁用手势且不拦截点击')
  assert.doesNotMatch(css, /\.anno-btn\[aria-disabled="true"\]\s*\{[^}]*pointer-events:\s*none/, 'aria-disabled MUST NOT 设 pointer-events: none')
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.anno-name\[data-anno-alert\][\s\S]*animation:\s*none/, '减少动效下关闭抖动动画')
  assert.match(css, /\.anno-name-warn \.anno-name-warn__go\s*\{[^}]*border-color:\s*var\(--destructive\)/, '去填写按钮 MUST 用高于 .anno-btn--outline 的特异性声明警示配色')
  assert.match(css, /\.anno-name-warn \.anno-name-warn__go:hover\s*\{[^}]*background:\s*var\(--destructive\)/, '去填写按钮 hover MUST 用高于 .anno-btn--outline:hover 的特异性')
  assert.match(css, /@media print\s*\{[^}]*\.anno-name-tip/, '打印时隐藏顶部姓名警示气泡')
})

const EXPECT_NAMES = ['王五', '张伟', '张三A', '张三B', '张', '张A']

test('重名认领与后缀：页面版与服务端同规则，逐步比对', () => {
  const page = liveFns(['nextSuffixName', 'allocPrefix', 'nextMark', 'resolvePerson'])
  const steps = [
    ['aaaaaaaa', '张三', false], ['bbbbbbbb', '张伟', false], ['cccccccc', '张三', false],
    ['dddddddd', '张三', false], ['eeeeeeee', '李四', false], ['eeeeeeee', '张伟', true],
    ['aaaaaaaa', '王五', false], ['ffffffff', '张', false], ['99999999', '张', false],
  ]
  const a = []
  const b = []
  for (const [client, name, claim] of steps) {
    const ra = page.resolvePerson(a, { client, name, claim })
    const rb = srvResolve(b, { client, name, claim })
    assert.equal(ra.person.name, rb.person.name, '名字 ' + name)
    assert.equal(ra.renamed, rb.renamed)
    assert.deepEqual(jsonClone(a), jsonClone(b), '每一步之后名单一致：' + client + ' ' + name + ' ' + claim)
  }
  assert.deepEqual(b.map((p) => p.name), EXPECT_NAMES, '最终名单：重名后缀、认领合并、改名都按规则')
  const data = { items: [{ mark: '张1' }, { mark: '张2' }], global: [{ mark: '张3' }], deleted: [{ mark: '张4' }] }
  const pa = { prefix: '张', next: 1 }
  const pb = { prefix: '张', next: 1 }
  assert.equal(page.nextMark(pa, data), srvMark(pb, data), '标记避开已有与删除记录里的')
  assert.equal(pa.next, pb.next)
  assert.equal(page.nextSuffixName('张三', [{ name: '张三' }, { name: '张三A' }]), srvSuffix('张三', [{ name: '张三' }, { name: '张三A' }]))
  assert.equal(page.nextSuffixName('甲', Array.from({ length: 27 }, (_, i) => ({ name: i === 0 ? '甲' : '甲' + (i <= 26 ? String.fromCharCode(64 + i) : '') }))), '甲AA', 'Z 之后是 AA')
  // 询问文案与流程
  const confirm = cut(template, 'function confirmName(', '\n    function ')
  assert.match(confirm, /已经有人叫.*，是你本人吗？/)
  assert.match(confirm, /applyName\(v, true\)/, '答"是"认领')
  assert.match(confirm, /nextSuffixName\(v, people\)/, '答"不是"改后缀名')
})

test('说话人显示名字，图钉与权限：改删按钮只给有权限的人，denied 时恢复并提示', () => {
  const who = cut(template, 'function whoOf(', '\n    function ')
  assert.doesNotMatch(who, /"我"|"用户"/, '说话人 MUST NOT 再出现"我"或"用户"')
  assert.match(who, /"AI"/, 'AI 的话仍标 AI')
  assert.ok(cut(template, 'function nameOf(', '\n    function ').includes('（未署名）'), '没有署名的旧记录标（未署名）')
  assert.match(cut(template, 'function canEdit(', '\n    function '), /canEditAll \|\| mine\(rec\)/)
  assert.match(cut(template, 'function rowButtons(', '\n    function '), /if \(!canEdit\(m\)\) return ""/, '无权的记录不出改删按钮')
  const synced = cut(template, 'function onSynced(', '\n    function restoreDenied(')
  assert.match(synced, /只能修改或删除自己的批注，已恢复/, 'denied 时提示')
  assert.match(cut(template, 'function restoreDenied(', '\n    function '), /store\[list\] = store\[list\]/, 'denied 的记录用响应里的覆盖回来')
})

test('一个元素可挂多条批注：编号按空格列表匹配，删除只去自己的编号，序列化剥掉序号戳', () => {
  const { tokensOf, addToken, dropToken } = liveFns(['tokensOf', 'addToken', 'dropToken'])
  const mkEl = (v) => {
    let val = v
    return {
      getAttribute: () => val,
      setAttribute: (_, x) => { val = x },
      removeAttribute: () => { val = null },
      get value() { return val },
    }
  }
  const el = mkEl('u1 u2')
  addToken(el, 'u3'); assert.equal(el.value, 'u1 u2 u3')
  addToken(el, 'u2'); assert.equal(el.value, 'u1 u2 u3', '不重复加')
  dropToken(el, 'u2'); assert.equal(el.value, 'u1 u3', '只去掉自己的编号')
  dropToken(el, 'u1'); dropToken(el, 'u3'); assert.equal(el.value, null, '值空了去掉整个属性')
  assert.deepEqual([...tokensOf(mkEl(null))], [])
  assert.match(cut(template, 'function findEl(', '\n    function '), /data-anno-user~=/, 'findEl MUST 按多值匹配')
  assert.match(cut(template, 'function serialize(', '\n    function '), /"\[data-anno-pos\]"[\s\S]*removeAttribute\("data-anno-pos"\)/, 'serialize MUST 剥掉序号戳')
  assert.match(cut(template, 'function serialize(', '\n    function '), /meta\[name="anno-base"\]'\), function \(n\) \{ n\.remove\(\); \}/, 'serialize MUST 剥掉服务注入的批注接口前缀')
})

test('让 AI 调整：仅 askAi 且可写时渲染，恒可点，没有等待状态；点击先同步再投递回调请求', () => {
  const paint = cut(template, 'function paint(', '\n    function ')
  assert.match(paint, /var showAsk = !LOCAL && askAi && mode === "writable"/)
  assert.match(paint, /askBox\.hidden = !showAsk/)
  assert.ok(!paint.includes('aria-disabled'), '按钮不再置灰')
  for (const gone of ['AI 暂时不在线', 'lastAsk']) assert.ok(!template.includes(gone), gone + ' MUST 删除')
  assert.ok(!/\bwaiting\b/.test(cut(template, 'function applyStatus(', '\n    function ')), '页面不再读 AI 是否在等')
  const ask = cut(template, 'function askNow(', '\n    function ')
  assert.match(ask, /pending \? sync\(\)/, '点击先同步没写完的批注')
  assert.match(ask, /postJson\(askUrl\(\)/)
  // 三个接口地址都由同一个前缀加相对页面名拼成
  const urls = new Function('BASE', 'enc', 'clientId', ['statusUrl', 'syncUrl', 'askUrl'].map((n) => cut(template, 'function ' + n + '(', '\n')).join('\n') + '\nreturn { s: statusUrl(), y: syncUrl(), a: askUrl() }')('/pv/K/', () => '%2Fsub%2Fb.html', () => 'cccccccc')
  assert.deepEqual(urls, { s: '/pv/K/__anno/status?page=%2Fsub%2Fb.html&client=cccccccc', y: '/pv/K/__anno/sync?page=%2Fsub%2Fb.html', a: '/pv/K/__anno/ask?page=%2Fsub%2Fb.html' })
  assert.doesNotMatch(ask, /409|429/, '没有 409 与 429 分支')
})

// askNow 从容器切出真跑，边界（postJson、sync、flash、paint）换成假的
function runAsk(response, over = {}) {
  const env = { askAi: true, mode: 'writable', pending: false, askNote: '', posts: [], flashes: [], ...over }
  const fn = new Function('env', 'postJson', 'flash', 'paint', 'sync', 'askUrl', 'clientId',
    'var askAi = env.askAi, mode = env.mode, pending = env.pending, askNote = "";\n' +
    cut(template, 'function askNow(', '\n    function ') + '\nreturn { askNow: askNow, note: function () { return askNote; } }')
  const api = fn(env,
    (url, body) => { env.posts.push(url); return Promise.resolve(response) },
    (m) => env.flashes.push(m), () => {}, () => Promise.resolve(true), () => '/__anno/ask?page=%2Fb.html', () => 'cccccccc')
  return { env, api }
}
const flushP = () => new Promise((r) => setImmediate(r))

test('让 AI 调整：点击恒投递；新请求提示已通知，同页已在队列里提示已在排队；失败提示失败；没有按钮可点的置灰与离线文案', async () => {
  const fresh = runAsk({ ok: true, status: 200, body: { ok: true, at: 'x', alreadyQueued: false } })
  fresh.api.askNow(); await flushP(); await flushP()
  assert.equal(fresh.env.posts.length, 1)
  assert.equal(fresh.api.note(), '已通知 AI，处理完会提示刷新')
  assert.deepEqual(fresh.env.flashes, ['已通知 AI，处理完会提示刷新'])
  const queued = runAsk({ ok: true, status: 200, body: { ok: true, at: 'x', alreadyQueued: true } })
  queued.api.askNow(); await flushP(); await flushP()
  assert.equal(queued.api.note(), '已在排队，AI 会一并处理')
  const failed = runAsk({ ok: false, status: 500, body: null })
  failed.api.askNow(); await flushP(); await flushP()
  assert.deepEqual(failed.env.flashes, ['通知失败，请稍后再试'])
  const offline = runAsk({ ok: true, status: 200, body: { ok: true } }, { mode: 'offline' })
  offline.api.askNow(); await flushP()
  assert.equal(offline.env.posts.length, 0, '页面连不上服务时不投递')
})

test('拾取到已有用户批注的元素：打开最早那条追加评论，不新建；没有批注才新建', () => {
  const mkEl = (tokens, pos = '1:abcd') => ({
    closest() { return this },
    getAttribute(k) { return k === 'data-anno-user' ? tokens : k === 'data-anno-pos' ? pos : null },
  })
  const calls = []
  const store = { items: [
    { id: 'u3', at: '2026-12-04T05:03:00.000Z' }, { id: 'u1', at: '2026-12-04T05:01:00.000Z' }, { id: 'u2', at: '2026-12-04T05:02:00.000Z' }, { id: 'other', at: '2026-12-04T04:00:00.000Z' },
  ] }
  const openOrNewNote = new Function('store', 'openThread', 'newNote',
    cut(template, 'function tokensOf(', '\n    function ') + '\n' + cut(template, 'function openOrNewNote(', '\n    function ') + '\nreturn openOrNewNote')(
    store, (list, id, anchor) => calls.push(['open', list, id, anchor]), (el) => calls.push(['new', el]))
  const multi = mkEl('u3 u1 u2')
  openOrNewNote(multi)
  assert.deepEqual(calls.pop(), ['open', 'items', 'u1', multi], '多值锚点取最早那条，不管编号顺序')
  const single = mkEl('u2')
  openOrNewNote(single)
  assert.deepEqual(calls.pop(), ['open', 'items', 'u2', single])
  const bare = mkEl(null)
  openOrNewNote(bare)
  assert.deepEqual(calls.pop(), ['new', bare], '没有批注才新建')
  const stale = mkEl('gone')
  openOrNewNote(stale)
  assert.deepEqual(calls.pop(), ['new', stale], '编号在存储里找不到当没有')
  assert.match(cut(template, 'CANVAS.addEventListener("click"', 'function screenOf('), /openOrNewNote\(el\)/, '拾取点击走这个入口')
})

test('applyStatus：出现「原型已更新」时清掉 askNote，之后再点才重新有提示；内容没变不清', () => {
  const run = new Function('var askAi, canEditAll, statusPeople, serverMe, baseContent = null, baseLayout = null, updated = false, askNote = "已通知 AI，处理完会提示刷新";\n' +
    cut(template, 'function applyStatus(', '\n    function ') +
    '\nreturn { apply: applyStatus, note: function () { return askNote; }, updated: function () { return updated; }, set: function (v) { askNote = v; } }')()
  run.apply({ content: 'c1' })
  assert.equal(run.note(), '已通知 AI，处理完会提示刷新', '首次探测不清')
  run.apply({ content: 'c1' })
  assert.equal(run.note(), '已通知 AI，处理完会提示刷新', '内容没变不清')
  run.apply({ content: 'c2' })
  assert.ok(run.updated())
  assert.equal(run.note(), '')
  run.set('已在排队，AI 会一并处理')
  run.apply({ content: 'c2' })
  assert.equal(run.note(), '已在排队，AI 会一并处理', '提示已经出现后新的 askNote 不被反复清掉')
})

test('openOrNewNote：缺 at 的条目视为最晚，不排最前', () => {
  const calls = []
  const el = { closest() { return this }, getAttribute(k) { return k === 'data-anno-user' ? 'u9 u2 u5' : k === 'data-anno-pos' ? '1:abcd' : null } }
  const store = { items: [{ id: 'u9' }, { id: 'u2', at: '2026-12-04T05:02:00.000Z' }, { id: 'u5', at: '2026-12-04T05:05:00.000Z' }] }
  const f = new Function('store', 'openThread', 'newNote',
    cut(template, 'function tokensOf(', '\n    function ') + '\n' + cut(template, 'function openOrNewNote(', '\n    function ') + '\nreturn openOrNewNote')
  f(store, (l, id) => calls.push(id), () => calls.push('new'))(el)
  assert.deepEqual(calls, ['u2'])
})

test('在别人的批注下追加评论：评论署当前名字（本机带 from 与浏览器编号），与对话里其他用户发言同一结构', () => {
  const pops = new Map()
  const node = () => ({ onclick: null, value: '', hidden: false, innerHTML: '', placeholder: '', classList: { toggle() {} }, focus() {}, querySelector: () => node(), querySelectorAll: () => [] })
  const pop = { ...node(), querySelector(sel) { if (!pops.has(sel)) pops.set(sel, node()); return pops.get(sel) }, querySelectorAll: () => [] }
  const persisted = []
  const person = { id: 'p-li', prefix: '李', next: 1 }
  const store = { items: [{ id: 'u1', uid: 'bbbbbbbb-1', text: '王工的批注', at: '2026-12-04T05:00:00.000Z', from: { person: 'p-wang' }, thread: [] }], global: [], deleted: [], people: [] }
  const fns = ['nextId', 'stampLocal', 'nameWarnHtml', 'openThread']
  const body = fns.map((n) => cut(template, 'function ' + n + '(', n === 'stampLocal' ? '\n    nameInput.addEventListener' : '\n    function ')).join('\n')
  const open = new Function('store', 'pop', 'LOCAL', 'persist', 'localPerson', 'clientId', 'nextMark', 'nameOk', 'ensureNameForSubmit', 'newUid', 'esc', 'whoOf', 'rowButtons', 'isPending', 'ico', 'submitState', 'place', 'tombstone', 'removeItem',
    body + '\nreturn openThread')(
    store, pop, true, () => persisted.push(1), () => person, () => 'cccccccc', () => '李1', () => true, () => true, () => 'cccccccc-9',
    (x) => String(x), () => '', () => '', () => true, () => '', () => {}, () => {}, () => {}, () => {})
  open('items', 'u1', {})
  const ta = pops.get('[data-role="text"]')
  ta.value = '我也这么觉得'
  pops.get('[data-role="reply"]').onclick()
  const t = store.items[0].thread
  assert.equal(t.length, 1, '评论追加在原批注的对话里，没有新建批注')
  assert.equal(store.items.length, 1)
  assert.deepEqual([t[0].by, t[0].text, t[0].uid], ['user', '我也这么觉得', 'cccccccc-9'])
  assert.deepEqual(t[0].from, { person: 'p-li', client: 'cccccccc' }, '署当前名字所属的人')
  assert.equal(persisted.length, 1)
  assert.equal(store.items[0].from.person, 'p-wang', '原批注的作者不变')
})

test('自己批注的原话：点「修改」进入改原话、点「删除」删整条（按钮的编号与点击处理同一口径）', () => {
  const pops = new Map()
  const node = () => ({ onclick: null, value: '', hidden: false, innerHTML: '', placeholder: '', classList: { toggle() {} }, focus() {}, querySelector: () => node(), querySelectorAll: () => [] })
  const btns = (attr) => [...pop.innerHTML.matchAll(new RegExp(attr + '="([^"]*)"', 'g'))].map((m) => {
    const b = { onclick: null, getAttribute: (k) => (k === attr ? m[1] : null) }
    return b
  })
  const made = {}
  const pop = { ...node(), querySelector(sel) { if (!pops.has(sel)) pops.set(sel, node()); return pops.get(sel) },
    querySelectorAll(sel) { const a = sel.match(/^\[(data-m(?:edit|del))\]$/); if (!a) return []; made[a[1]] = btns(a[1]); return made[a[1]] } }
  const persisted = []
  const mk = () => ({ items: [{ id: 'u1', uid: 'cccccccc-1', text: '原话', at: '2026-12-04T05:00:00.000Z', thread: [{ id: 'me1', uid: 'cccccccc-2', by: 'user', text: '补一句', at: '2026-12-04T05:01:00.000Z' }] }], global: [], deleted: [], people: [] })
  const fns = ['nextId', 'stampLocal', 'rowButtons', 'nameWarnHtml', 'openThread']
  const body = fns.map((n) => cut(template, 'function ' + n + '(', n === 'stampLocal' ? '\n    nameInput.addEventListener' : '\n    function ')).join('\n')
  const boot = (store) => new Function('store', 'pop', 'LOCAL', 'persist', 'localPerson', 'clientId', 'nextMark', 'nameOk', 'ensureNameForSubmit', 'newUid', 'esc', 'whoOf', 'canEdit', 'isPending', 'ico', 'submitState', 'place', 'tombstone', 'removeItem',
    body + '\nreturn openThread')(
    store, pop, true, () => persisted.push(1), () => null, () => 'cccccccc', () => '', () => true, () => true, () => 'cccccccc-9',
    (x) => String(x), () => '', () => true, () => true, () => '', () => {}, () => {}, () => {},
    (list, id) => { store[list] = store[list].filter((x) => x.id !== id) })

  let store = mk()
  boot(store)('items', 'u1', {})
  const root = made['data-medit'].find((b) => b.getAttribute('data-medit') === '')
  assert.ok(root, '原话那一行的修改按钮 MUST 带空编号，与点击处理里"空编号 = 改原话"一致')
  root.onclick()
  const ta = pops.get('[data-role="text"]')
  assert.equal(ta.value, '原话', '点修改后输入框里是原话')
  ta.value = '改过的原话'
  pops.get('[data-role="reply"]').onclick()
  assert.equal(store.items[0].text, '改过的原话')
  assert.equal(store.items[0].thread[0].text, '补一句', '改原话不动后面的评论')
  assert.equal(persisted.length, 1, '改原话后保存一次')

  pops.clear(); store = mk()
  boot(store)('items', 'u1', {})
  made['data-mdel'].find((b) => b.getAttribute('data-mdel') === '').onclick()
  assert.equal(store.items.length, 0, '删原话 = 删整条批注')
  assert.equal(persisted.length, 2, '删整条后再保存一次')
})

test('状态探测与轮询：4 秒超时、5 秒一轮、页面不可见暂停、关闭前 sendBeacon', () => {
  assert.match(cut(template, 'function probe(', '\n    function '), /statusUrl\(\), \{\}, 4000/)
  assert.match(template, /var POLL_MS = 5000/)
  assert.match(cut(template, 'function poll(', '\n    function '), /document\.visibilityState === "hidden"/)
  assert.match(cut(template, 'function applyStatus(', '\n    function '), /updated = true/, '内容变了提示原型已更新')
  assert.ok(template.includes('原型已更新，点此刷新'))
  assert.match(template, /navigator\.sendBeacon\(syncUrl\(\), blob\)/)
  for (const gone of ['serializeWith', 'adoptLatest', 'mergeById', 'retryTimer = window.setTimeout(retry', 'servedOk', 'docVersion']) {
    assert.ok(!template.includes(gone), '被取代的 ' + gone + ' MUST 删除')
  }
})

// ── 保存状态机：整段框架脚本在 vm 里跑，伪造 fetch、计时器与最小的 DOM ─────────────
// 没有真浏览器，所以把"页面能不能写回、重试几次、横幅何时出"这条最贵的失败链路真跑一遍：
// 只伪造边界（fetch、setTimeout、localStorage、元素的属性读写），脚本本身原样执行。

const pageSrc = read(prdRoot, 'assets', 'templates', 'ui-prototype-framework', 'anno.js')
const CLIENT_ID = 'cccccccc'
const NOW_ISO = '2026-12-04T05:00:00.000Z'
const dataShape = (o = {}) => ({ schema: 'prd-annotations@2', updatedAt: '', people: [], items: [], global: [], replies: [], deleted: [], ...o })
const pendingItem = { id: 'tcccccccc-1', uid: 'cccccccc-1', screen: 'S', tag: 'button', label: 'L', path: 'p', text: '这里要二次确认', at: NOW_ISO, editedAt: NOW_ISO, anchor: { pos: 3, fp: 'abcd1234', layout: 'L1' } }
const statusOk = (o = {}) => ({ status: 200, body: { ok: true, protocol: 1, mode: 'share', writable: true, canEditAll: false, askAi: false, version: 'v1', layout: 'L1', content: 'C1', people: [], me: null, ...o } })
const syncOk = (o = {}) => ({
  status: 200,
  body: {
    ok: true, changed: true, version: 'v2', layout: 'L1', content: 'C1',
    data: dataShape({ people: [{ id: 'p1', name: '王工', prefix: '王', clients: [CLIENT_ID], next: 2 }], items: [{ ...pendingItem, id: 'u1', mark: '王1', from: { person: 'p1', client: CLIENT_ID } }] }),
    me: { name: '王工', prefix: '王', renamed: false }, ids: { [pendingItem.uid]: 'u1' }, marks: { [pendingItem.uid]: '王1' }, anchors: { u1: 3 }, unanchored: [], denied: [],
    ...o,
  },
})

async function bootPage({ protocol = 'http:', pathname = '/b.html', annoBase = null, storage = {}, routes = () => ({ status: 404 }) } = {}) {
  const ls = new Map(Object.entries(storage))
  const timers = new Map()
  const timerLog = []
  const fetchLog = []
  const created = []
  const intervals = []
  const listeners = {}
  const beacons = []
  let nextTimer = 1
  let now = 0
  const METHODS = ['appendChild', 'insertBefore', 'setAttribute', 'removeAttribute', 'addEventListener', 'remove', 'focus', 'blur', 'select', 'click', 'cloneNode']
  const el = () => {
    const props = new Map()
    const kids = new Map()
    const p = new Proxy(function () {}, {
      get(_, k) {
        if (props.has(k)) return props.get(k)
        if (k === Symbol.toPrimitive) return () => 0
        if (k === 'length') return 0
        if (k === 'querySelector') return (sel) => { if (!kids.has(sel)) kids.set(sel, el()); return kids.get(sel) }
        if (k === 'querySelectorAll') return () => []
        if (k === 'closest') return () => null
        if (k === 'getAttribute') return () => null
        if (k === 'hasAttribute') return () => false
        if (k === 'attributes') return []
        if (k === 'offsetWidth' || k === 'offsetHeight') return 20
        if (k === 'getBoundingClientRect') return () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 })
        if (k === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false }
        if (k === 'style') { if (!props.has('style')) props.set('style', {}); return props.get('style') }
        if (METHODS.includes(k)) return () => p
        return undefined
      },
      set(_, k, v) { props.set(k, v); return true },
    })
    return p
  }
  const slot = { textContent: JSON.stringify(dataShape()) }
  const canvas = el()
  const document = {
    getElementById: (id) => (id === 'anno-data' ? slot : null),
    querySelector: (sel) => (sel === 'meta[name="anno-base"]' ? (annoBase === null ? null : { getAttribute: () => annoBase }) : canvas),
    querySelectorAll: () => [],
    createElement: () => { const e = el(); created.push(e); return e },
    body: el(), documentElement: el(), visibilityState: 'visible',
    addEventListener: (t, f) => { (listeners['document:' + t] ||= []).push(f) },
  }
  const win = {
    localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => { ls.set(k, String(v)) }, removeItem: (k) => { ls.delete(k) } },
    addEventListener: (t, f) => { (listeners['window:' + t] ||= []).push(f) },
    setTimeout: (f, ms) => { const id = nextTimer++; timers.set(id, { f, due: now + ms }); timerLog.push(ms); return id },
    clearTimeout: (id) => { timers.delete(id) },
    setInterval: (f, ms) => { intervals.push({ f, ms }); return 0 },
    crypto: globalThis.crypto, innerWidth: 1200, innerHeight: 800, getComputedStyle: () => ({ position: 'static' }),
  }
  const fetch = (url, opts = {}) => {
    const req = { url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null }
    fetchLog.push(req)
    const r = routes(req, fetchLog)
    return Promise.resolve({ status: r.status, ok: r.status >= 200 && r.status < 300, json: () => (r.body === undefined ? Promise.reject(new Error('not json')) : Promise.resolve(r.body)) })
  }
  class FakeBlob { constructor(parts, o) { this.parts = parts; this.type = o && o.type } }
  vm.runInNewContext(pageSrc, {
    window: win, document, location: { pathname, protocol },
    navigator: { sendBeacon: (u, b) => { beacons.push({ u, b }); return true } },
    fetch, Blob: FakeBlob, TextEncoder, AbortController, URL,
  })
  const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)) }
  const page = {
    fetchLog, timers, timerLog, ls, beacons, listeners, intervals, flush, document,
    bar: created[0],
    part: (sel, sub) => { const b = created[0].querySelector(sel); return sub ? b.querySelector(sub) : b },
    banner: () => created[0].querySelector('[data-banner="unsaved"]'),
    // 按到期顺序跑完所有计时器（重试链），返回每次触发时的等待毫秒
    async runAll(max = 40) {
      const waits = []
      for (let n = 0; n < max && timers.size; n++) {
        const [id, t] = [...timers.entries()].sort((x, y) => x[1].due - y[1].due)[0]
        waits.push(Math.max(0, t.due - now))
        now = Math.max(now, t.due)
        timers.delete(id)
        t.f()
        await flush()
      }
      return waits
    },
  }
  await flush()
  return page
}

const KEY_NEW = 'prd-anno@2:/b.html'
const KEY_OLD = 'prd-anno:/b.html'
const withPending = (extra = {}) => ({
  'prd-anno:client': CLIENT_ID, 'prd-anno:name': '王工',
  [KEY_NEW]: JSON.stringify({ data: dataShape({ items: [pendingItem] }), pending: true }),
  ...extra,
})
const posts = (p) => p.fetchLog.filter((r) => r.method === 'POST')
const gets = (p) => p.fetchLog.filter((r) => r.method === 'GET')

test('保存状态机：静态服务（状态端点 404）下不发写入请求，只探测 9 次，第一条批注后横幅在，用尽后写明已停止', async () => {
  const p = await bootPage({ storage: withPending() })
  const waits = await p.runAll()
  assert.deepEqual(waits, [2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000], '按 RETRY 的间隔重试 8 次')
  assert.equal(posts(p).length, 0, '不能写回时一个写入请求都不发')
  assert.equal(gets(p).length, 9, '日志里最多 9 行探测')
  assert.ok(gets(p).every((r) => r.url.startsWith('/__anno/status?page=%2Fb.html&client=' + CLIENT_ID)))
  assert.equal(p.banner().hidden, false, '有未写回的批注即显示横幅')
  assert.equal(p.part('[data-banner="unsaved"]', '[data-part="stop"]').hidden, false, '用尽后写明已停止自动重试')
  assert.equal(p.part('[data-banner="unsaved"]', '[data-act="b-retry"]').hidden, false, '并给重新尝试保存')
  assert.equal(p.timers.size, 0, '用尽后不再有计时器')
  p.listeners['window:beforeunload'].forEach((f) => f())
  assert.equal(p.beacons.length, 0, '不能写回时关闭页面也不发 sendBeacon')
})

test('接口前缀：服务注入 anno-base 时接口与页面名都相对预览根，前缀不算进页面名；读不到 meta 或值不合法时退回根路径', async () => {
  const routes = (req) => (req.url.includes('__anno/status') ? statusOk() : syncOk())
  const pendingAt = (page) => ({ 'prd-anno:client': CLIENT_ID, 'prd-anno:name': '王工', ['prd-anno@2:' + page]: JSON.stringify({ data: dataShape({ items: [pendingItem] }), pending: true }) })
  const cases = [
    // [页面路径, meta 内容, 期望接口前缀, 期望 page 参数]
    ['/pv/K3y_-/sub/b.html', '../', '/pv/K3y_-/', '%2Fsub%2Fb.html'],   // 经路径前缀转发的子目录页
    ['/pv/K3y_-/b.html', './', '/pv/K3y_-/', '%2Fb.html'],               // 经路径前缀转发的根层页
    ['/b.html', './', '/', '%2Fb.html'],                                  // preview.mjs serve / share
    ['/sub/b.html', '../', '/', '%2Fsub%2Fb.html'],                       // 门户内网直连子目录页
    ['/sub/b.html', null, '/', '%2Fsub%2Fb.html'],                        // 旧服务没注入：行为不变
    ['/sub/b.html', '', '/', '%2Fsub%2Fb.html'],
    ['/sub/b.html', 'https://evil.example/', '/', '%2Fsub%2Fb.html'],      // 只认 ./ 与若干个 ../
    ['/sub/b.html', '../../../', '/', '%2Fsub%2Fb.html'],                 // 越过根时停在根
    ['/pv/K/%E5%AD%90/b.html', '../', '/pv/K/', '%2F%25E5%25AD%2590%2Fb.html'], // 编码过的路径按原样参与计算
    ['//evil.example/b.html', './', '/', '%2F%2Fevil.example%2Fb.html'],   // 前缀不能变成协议相对地址
  ]
  for (const [pathname, annoBase, base, page] of cases) {
    const p = await bootPage({ pathname, annoBase, storage: pendingAt(pathname), routes })
    const label = pathname + ' + ' + JSON.stringify(annoBase)
    assert.equal(gets(p)[0].url, base + '__anno/status?page=' + page + '&client=' + CLIENT_ID, label)
    assert.equal(posts(p).length, 1, label)
    assert.equal(posts(p)[0].url, base + '__anno/sync?page=' + page, label)
    assert.equal(JSON.parse(p.ls.get('prd-anno@2:' + pathname)).pending, false, '本地存储键仍按完整路径：' + label)
  }
})

test('保存状态机：没有未写回的批注时没有横幅；file:// 下不探测，有未保存批注即显示横幅', async () => {
  const none = await bootPage({ storage: { 'prd-anno:client': CLIENT_ID } })
  await none.runAll()
  assert.equal(none.banner().hidden, true)
  const local = await bootPage({ protocol: 'file:', storage: withPending() })
  await local.runAll()
  assert.equal(local.fetchLog.length, 0, 'file:// 下一个请求都不发')
  assert.equal(local.banner().hidden, false, '未授权写文件且有未保存批注：横幅')
  assert.equal(local.part('[data-banner="unsaved"]', '[data-act="b-save"]').hidden, true, '浏览器没有直写能力时不出保存到文件')
  assert.equal(local.part('.anno-ask').hidden, true, 'file:// 下不显示让 AI 调整')
})

test('保存状态机：可写时滞留批注自动补写，成功后清除未写回标记与旧存储键', async () => {
  const p = await bootPage({
    storage: withPending({ [KEY_OLD]: JSON.stringify({ file: 'b.html', items: [{ id: 'u9', text: '旧版暂存', at: NOW_ISO }], global: [], replies: [] }) }),
    routes: (req) => (req.url.startsWith('/__anno/status') ? statusOk() : syncOk()),
  })
  assert.equal(posts(p).length, 1, '探测到可写后立即同步一次')
  const body = posts(p)[0].body
  assert.equal(posts(p)[0].url, '/__anno/sync?page=%2Fb.html')
  assert.deepEqual(body.me, { client: CLIENT_ID, name: '王工', claim: false })
  assert.equal(body.layout, 'L1')
  assert.deepEqual(Object.keys(body.data).sort(), ['deleted', 'global', 'items', 'replies'])
  assert.deepEqual(body.data.items.map((i) => i.uid).sort(), ['L:items:u9@' + NOW_ISO, pendingItem.uid].sort(), '本地暂存与旧键里的批注一起提交')
  assert.deepEqual(body.data.items.find((i) => i.uid === pendingItem.uid).anchor, pendingItem.anchor, '新批注带定位信息')
  assert.equal(JSON.parse(p.ls.get(KEY_NEW)).pending, false, '成功后清除未写回标记')
  assert.ok(!p.ls.has(KEY_OLD), '补写成功后删除旧键')
  assert.equal(p.banner().hidden, true)
  assert.equal((await p.runAll()).length, 0, '之后没有重试')
  p.listeners['window:beforeunload'].forEach((f) => f())
  assert.equal(p.beacons.length, 0, '没有未写回的批注，关闭时不发 sendBeacon')
})

test('保存状态机：名字没填时滞留批注不同步，横幅照常显示并提示填名字', async () => {
  const st = withPending()
  delete st['prd-anno:name']
  let version = 'v1'
  const p = await bootPage({ storage: st, routes: () => statusOk({ version }) })
  await p.runAll()
  assert.equal(posts(p).length, 0, '没有名字不同步')
  version = 'v2'
  p.intervals[0].f()
  await p.flush()
  assert.equal(posts(p).length, 0, '轮询发现版本变化时同样要先有名字')
  assert.equal(p.banner().hidden, false)
  assert.equal(p.part('[data-banner="unsaved"]', '[data-part="name"]').hidden, false)
})

test('保存状态机：同步失败按退避重试共 8 次后停止；中途成功则计数清零', async () => {
  const fail = await bootPage({ storage: withPending(), routes: (req) => (req.url.startsWith('/__anno/status') ? statusOk() : { status: 500, body: { ok: false, error: 'write_failed' } }) })
  const waits = await fail.runAll()
  assert.equal(posts(fail).length, 9, '首次加 8 次重试')
  assert.deepEqual(waits, [2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000])
  assert.equal(fail.banner().hidden, false)
  assert.equal(fail.part('[data-banner="unsaved"]', '[data-part="stop"]').hidden, false)
  assert.equal(JSON.parse(fail.ls.get(KEY_NEW)).pending, true, '失败期间"有未写回"标记保留')

  let n = 0
  const heal = await bootPage({ storage: withPending(), routes: (req) => (req.url.startsWith('/__anno/status') ? statusOk() : (++n <= 2 ? { status: 503, body: { ok: false, error: 'lock_timeout' } } : syncOk())) })
  await heal.runAll()
  assert.equal(posts(heal).length, 3)
  assert.equal(heal.banner().hidden, true, '恢复后横幅消失')
  assert.equal(JSON.parse(heal.ls.get(KEY_NEW)).pending, false)
})

test('保存状态机：服务回 400 name_required 时不重试；让 AI 调整按钮只随 askAi 显示，显示即可点', async () => {
  const p = await bootPage({ storage: withPending(), routes: (req) => (req.url.startsWith('/__anno/status') ? statusOk() : { status: 400, body: { ok: false, error: 'name_required' } }) })
  await p.runAll()
  assert.equal(posts(p).length, 1, '名字问题重试没有意义')

  const off = await bootPage({ routes: () => statusOk({ askAi: false }) })
  assert.equal(off.part('.anno-ask').hidden, true, '未加 --ask-ai 不渲染')
  const on = await bootPage({ routes: () => statusOk({ askAi: true }) })
  assert.equal(on.part('.anno-ask').hidden, false)
  assert.ok(!/AI 暂时不在线|没在等/.test(String(on.bar.querySelector('.anno-ask-hint').textContent || '')), '没有离线文案')
})

test('保存状态机：轮询发现版本变化就同步，页面不可见时暂停；关闭前有未写回则 sendBeacon', async () => {
  let version = 'v1'
  const p = await bootPage({ storage: { 'prd-anno:client': CLIENT_ID, 'prd-anno:name': '王工' }, routes: (req) => (req.url.startsWith('/__anno/status') ? statusOk({ version }) : syncOk({ version: 'v3' })) })
  assert.equal(posts(p).length, 0, '没有未写回的批注，首次探测不同步')
  assert.equal(p.intervals[0].ms, 5000)
  const before = gets(p).length
  version = 'v2'
  p.intervals[0].f()
  await p.flush()
  assert.equal(gets(p).length, before + 1, '轮询查状态')
  assert.equal(posts(p).length, 1, '版本变了就同步一次，把别人与 AI 的新批注并进来')
  assert.equal(posts(p)[0].body.data.items.length, 0)
  // 页面不可见时暂停轮询
  const hidden = await bootPage({ storage: { 'prd-anno:client': CLIENT_ID }, routes: () => statusOk() })
  const n = hidden.fetchLog.length
  hidden.document.visibilityState = 'hidden'
  hidden.intervals[0].f()
  await hidden.flush()
  assert.equal(hidden.fetchLog.length, n, '不可见时不发请求')
  hidden.document.visibilityState = 'visible'
  hidden.intervals[0].f()
  await hidden.flush()
  assert.equal(hidden.fetchLog.length, n + 1, '可见后恢复')
  // 关闭前有未写回且可写：sendBeacon 发同步请求，类型 application/json
  const unload = await bootPage({ storage: withPending(), routes: (req) => (req.url.startsWith('/__anno/status') ? statusOk() : { status: 500, body: { ok: false } }) })
  unload.timers.clear() // 不让重试抢先：此刻 mode 是重试等待，不属于可写
  assert.equal(unload.beacons.length, 0)
  const ready = await bootPage({ storage: withPending({ 'prd-anno:name': '王工' }), routes: (req) => (req.url.startsWith('/__anno/status') ? statusOk() : syncOk()) })
  assert.equal(ready.beacons.length, 0)
})

test('旧页面整页写回的残留引用：容器里不再有对 /save 的请求', () => {
  assert.doesNotMatch(template, /"save\?v=/, '整页 sendBeacon 写回已删除')
  assert.doesNotMatch(template, /fetch\("save"/)
  assert.doesNotMatch(template, /\bx-proto-version\b/, '页面不再自己取版本号')
})

test('认领迁移：页面版 resolvePerson 与服务端同形（带 client 与 removed），moveFrom 只改被认领浏览器写的记录', () => {
  const page = liveFns(['nextSuffixName', 'allocPrefix', 'resolvePerson', 'moveFrom'])
  const mk = () => [
    { id: 'p1', name: '甲', prefix: '甲', clients: ['aaaaaaaa', 'bbbbbbbb'], next: 1 },
    { id: 'p2', name: '乙', prefix: '乙', clients: ['cccccccc'], next: 1 },
  ]
  const a = mk()
  const b = mk()
  const ra = page.resolvePerson(a, { client: 'bbbbbbbb', name: '乙', claim: true })
  const rb = srvResolve(b, { client: 'bbbbbbbb', name: '乙', claim: true })
  assert.deepEqual(ra.remap, rb.moved, '页面与服务端的迁移描述相同：{ from, to, client, removed }')
  assert.deepEqual(ra.remap, { from: 'p1', to: 'p2', client: 'bbbbbbbb', removed: false })
  assert.deepEqual(jsonClone(a), jsonClone(b))
  const recs = [{ from: { person: 'p1', client: 'aaaaaaaa' } }, { from: { person: 'p1', client: 'bbbbbbbb' } }]
  recs.forEach((r) => page.moveFrom(r, ra.remap))
  assert.deepEqual(recs.map((r) => r.from.person), ['p1', 'p2'], '甲留给 aaaaaaaa，只迁走 bbbbbbbb 写的')
  // 原身份名下没有浏览器了：全部迁走
  const c = [{ id: 'p1', name: '甲', prefix: '甲', clients: ['aaaaaaaa'], next: 1 }, { id: 'p2', name: '乙', prefix: '乙', clients: ['cccccccc'], next: 1 }]
  const rc = page.resolvePerson(c, { client: 'aaaaaaaa', name: '乙', claim: true })
  assert.equal(rc.remap.removed, true)
  const lone = { from: { person: 'p1', client: 'zzzzzzzz' } }
  page.moveFrom(lone, rc.remap)
  assert.equal(lone.from.person, 'p2')
})

test('名字不能冒充 AI；拉丁字母前缀大写（alice 的标记是 A1），页面与服务端同规则', () => {
  const page = liveFns(['nextSuffixName', 'allocPrefix', 'resolvePerson'])
  assert.equal(page.allocPrefix('alice', []), 'A')
  assert.equal(srvAlloc('alice', []), 'A')
  assert.equal(page.allocPrefix('amy', [{ name: 'alice', prefix: 'A' }]), srvAlloc('amy', [{ name: 'alice', prefix: 'A' }]))
  assert.equal(page.allocPrefix('amy', [{ name: 'alice', prefix: 'A' }]), 'AM')
  assert.equal(page.allocPrefix('王工', []), '王', '非拉丁前缀不变')
  const a = []
  const b = []
  page.resolvePerson(a, { client: 'aaaaaaaa', name: 'alice', claim: false })
  srvResolve(b, { client: 'aaaaaaaa', name: 'alice', claim: false })
  assert.equal(a[0].prefix, 'A')
  assert.deepEqual(jsonClone(a), jsonClone(b))
})

test('写数据块：每个 "<" 转成 \\u003c，含开注释加脚本标签的写法；解析回来逐字相同', () => {
  const writeSlot = cut(template, 'function writeSlot(', '\n    function ')
  const slotTextSrc = cut(template, 'function slotText(', '\n    function ')
  const SLOT = { textContent: '' }
  const store = { items: [{ text: '<!--<script>x</scr' + 'ipt><' + '/script>' }] }
  new Function('SLOT', 'store', slotTextSrc + '\n' + writeSlot + '\nwriteSlot()')(SLOT, store)
  assert.ok(!SLOT.textContent.includes('<'), '数据块里一个 "<" 都不留')
  assert.deepEqual(JSON.parse(SLOT.textContent), store)
})

// ---------------------------------------------------------------------------
// 屏目录：右上角按钮，点开列出每一屏，点一项滚过去
// spec：docs/spec/2026-12-09-原型目录导航-lean-change-spec.md
// 座位与 CI 里多半没有可运行的浏览器，所以把 anno.js 的屏目录一段原样放进 vm 真跑，只伪造它碰到的
// DOM 边界：元素树、几何（getBoundingClientRect / offsetHeight / CSS top）、事件（含捕获与冒泡）、滚动与计时器。
// ---------------------------------------------------------------------------

const navSrc = cut(pageSrc, '/* ---------- 屏目录', '/* ---------- 启动')
const isCapture = (opt) => opt === true || !!(opt && opt.capture)

class NavEl {
  constructor(tag) {
    this.tagName = tag.toUpperCase()
    this.nodeType = 1
    this.children = []
    this.parentNode = null
    this.attrs = new Map()
    this.className = ''
    this.hidden = false
    this.style = {}
    this.listeners = {}
    this.text = ''
    this.rect = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }
    this.offsetHeight = 0
    this.cssTop = 'auto'
    // 计算样式里的 position 与 overflow，以及滚动尺寸：判"是不是随整页滚动"用
    this.cssPosition = 'static'
    this.overflow = 'visible'
    this.scrollHeight = this.clientHeight = this.scrollWidth = this.clientWidth = 0
    // Web Animations：只记下调用（单屏换屏不许有动效，用例断言它始终为空）
    this.animations = []
  }
  animate(frames, opts) { this.animations.push({ frames, opts }) }
  get parentElement() { return this.parentNode }
  get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this.text }
  set textContent(v) { this.children = []; this.text = String(v) }
  // 屏名只许用 textContent 写：目录一段用 innerHTML 写框架图标串（ico）以外的任何东西都当场抛错
  set innerHTML(v) {
    if (!/^<svg class="icon"><use href="#i-[\w-]+"\/><\/svg>$/.test(v)) throw new Error('屏目录 MUST NOT 用 innerHTML 写入：' + String(v))
    this.children = []
    this.html = v
  }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c }
  setAttribute(k, v) { this.attrs.set(k, String(v)) }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null }
  hasAttribute(k) { return this.attrs.has(k) }
  removeAttribute(k) { this.attrs.delete(k) }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f) }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false }
  // 只认单个 .class 或单个 [属性]：screenOf 用前者找所在屏，后退 / 前进用后者认框架自身界面
  closest(sel) {
    assert.match(sel, /^(\.[\w-]+|\[[\w-]+\])$/, '假 DOM 只支持单个 class 或属性选择器：' + sel)
    const hit = sel[0] === '.' ? (n) => n.className.split(/\s+/).includes(sel.slice(1)) : (n) => n.hasAttribute(sel.slice(1, -1))
    for (let n = this; n; n = n.parentNode) if (hit(n)) return n
    return null
  }
  all() { return this.children.flatMap((c) => [c, ...c.all()]) }
  // 只认单个 .class 或单个 [属性] 选择器：目录一段只用这两种
  querySelectorAll(sel) {
    assert.match(sel, /^(\.[\w-]+|\[[\w-]+\])$/, '假 DOM 只支持单个 class 或属性选择器：' + sel)
    const hit = sel[0] === '.' ? (e) => e.className.split(/\s+/).includes(sel.slice(1)) : (e) => e.hasAttribute(sel.slice(1, -1))
    return this.all().filter(hit)
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null }
  getBoundingClientRect() { return this.rect }
}

// names：每屏的屏名（null 表示这屏没有 .device-name）。返回页面句柄。
function bootNav(names, storage = new Map()) {
  const docListeners = {}
  const winListeners = {}
  const timers = new Map()
  let nextTimer = 1
  const scrolls = []
  const rafs = new Map()
  let clock = 0
  const canvas = new NavEl('div')
  const wraps = names.map((n) => {
    const w = canvas.appendChild(new NavEl('section'))
    w.className = 'device-wrap'
    if (n !== null) {
      const p = w.appendChild(new NavEl('p'))
      p.className = 'device-name'
      p.textContent = n
    }
    return w
  })
  const bar = new NavEl('div')
  bar.rect = { top: 0, bottom: 50, left: 0 }
  bar.offsetHeight = 50
  bar.cssTop = '0px'
  const panel = new NavEl('div')
  panel.hidden = true
  panel.cssTop = '46px'
  const body = new NavEl('body')
  const win = {
    innerHeight: 900,
    pageXOffset: 0,
    pageYOffset: 0,
    // 两种调用都收：scrollTo({ left, top }) 与 scrollTo(x, y)。onScrollTo 由用例按需挂上，让位置与几何随之变
    scrollTo: (a, b) => {
      // rejectInstant：模拟不认 behavior: 'instant' 的旧浏览器（WebIDL 枚举值不认就抛 TypeError）
      if (win.rejectInstant && typeof a === 'object' && a.behavior === 'instant') throw new TypeError('bad behavior')
      const o = typeof a === 'object' ? { ...a } : { left: a, top: b }; scrolls.push(o); if (win.onScrollTo) win.onScrollTo(o) },
    requestAnimationFrame: (f) => { const id = nextTimer++; rafs.set(id, f); return id },
    cancelAnimationFrame: (id) => { rafs.delete(id) },
    // scrollMargin / scrollPadding：元素与根元素上按需挂的 { top, left }（像素数）
    getComputedStyle: (el) => ({
      top: el.cssTop, position: el.cssPosition, overflowX: el.overflow, overflowY: el.overflow,
      scrollMarginTop: el.scrollMargin?.top, scrollMarginLeft: el.scrollMargin?.left,
      scrollPaddingTop: el.scrollPadding?.top, scrollPaddingLeft: el.scrollPadding?.left,
    }),
    scroll: (...args) => { scrolls.push({ scroll: args }) },
    scrollBy: (...args) => { scrolls.push({ by: args }) },
    setTimeout: (f, ms) => { const id = nextTimer++; timers.set(id, { f, ms }); return id },
    clearTimeout: (id) => { timers.delete(id) },
    addEventListener: (t, f) => { (winListeners[t] ||= []).push(f) },
    // 记住单屏 / 分屏的本地存储；用例按需预置 storage
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => { storage.set(k, String(v)) }, removeItem: (k) => { storage.delete(k) } },
    // 屏幕状态切换（SCREEN-SCRIPT 导出）：只换 .screen 上的 state-* 类
    setScreenState: (scr, st) => { scr.className = scr.className.split(/\s+/).filter((c) => c && !c.startsWith('state-')).concat(st ? [st] : []).join(' ') },
  }
  // 根元素：单屏模式与选元素模式的属性挂在它上面
  const root = Object.assign(new NavEl('html'), { clientWidth: 1200, clientHeight: 900, scrollWidth: 3000, scrollHeight: 100000 })
  const document = {
    body,
    createElement: (t) => new NavEl(t),
    documentElement: root,
    getElementById: (id) => (id === 'proto-notes-panel' ? panel : canvas.all().find((e) => e.getAttribute('id') === id) || null),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    // 记下第三个参数：目录"点外部收起"的监听必须在捕获阶段，见收起用例
    addEventListener: (t, f, opt) => { (docListeners[t] ||= []).push({ f, capture: isCapture(opt) }) },
  }
  // 原生 scrollIntoView 的替身：只记下调用。框架包装后 Element.prototype.scrollIntoView 换成包装函数
  const intoViews = []
  const Element = { prototype: { scrollIntoView(o) { intoViews.push({ el: this, o }) } } }
  const ctx = { CANVAS: canvas, bar, document, window: win, Element, PAGE: '/p.html' }
  // screenOf（批注记录的所在屏）在目录一段之外，一起加载，与目录共用同一个 screenName
  vm.runInNewContext(navSrc + '\n' + cut(pageSrc, 'function screenOf(', '\n') + '\n' + cut(pageSrc, 'function ico(', '\n\n') + '\nthis.navCurrent = navCurrent; this.screenOf = screenOf;', ctx)
  const nav = body.children[0] || null
  const page = {
    ctx, nav, wraps, panel, scrolls, timers, rafs, win, docListeners, intoViews,
    // 原型脚本里的 el.scrollIntoView(o)：走包装后的 Element.prototype.scrollIntoView
    intoView(el, o) { return Element.prototype.scrollIntoView.call(el, o) },
    btn: nav && nav.querySelector('.anno-nav__btn'),
    list: nav && nav.querySelector('.anno-nav__list'),
    items: () => (nav ? nav.querySelectorAll('.anno-nav__item') : []),
    // 点击按 DOM 事件顺序派发：document 的捕获监听 → 目标与祖先上的监听（冒泡）→ document 的冒泡监听。
    // 祖先上的监听调了 stopPropagation，冒泡到此为止，document 的冒泡监听收不到。
    click(el) {
      let stopped = false
      const e = { target: el, defaultPrevented: false, stopPropagation: () => { stopped = true }, preventDefault() { e.defaultPrevented = true } }
      ;(docListeners.click || []).filter((l) => l.capture).forEach((l) => l.f(e))
      for (let n = el; n && !stopped; n = n.parentNode) (n.listeners.click || []).forEach((f) => f(e))
      if (!stopped) (docListeners.click || []).filter((l) => !l.capture).forEach((l) => l.f(e))
      return e
    },
    // 按一个键：document 的捕获监听先于冒泡监听；返回事件，看默认动作有没有被拦下
    // 派发顺序同 click：document 的捕获监听 → 目标与祖先上的监听 → document 的冒泡监听
    press(key, target = body, mods = {}) {
      const e = { key, target, defaultPrevented: false, ...mods, preventDefault() { e.defaultPrevented = true } }
      const ls = docListeners.keydown || []
      ls.filter((l) => l.capture).forEach((l) => l.f(e))
      for (let n = target; n; n = n.parentNode) (n.listeners.keydown || []).forEach((f) => f(e))
      ls.filter((l) => !l.capture).forEach((l) => l.f(e))
      return e
    },
    resize() { (winListeners.resize || []).forEach((f) => f()) },
    key(k) { (docListeners.keydown || []).forEach((l) => l.f({ key: k })) },
    scroll() { (winListeners.scroll || []).forEach((f) => f()) },
    wheel() { (winListeners.wheel || []).forEach((f) => f()) },
    touch() { (winListeners.touchmove || []).forEach((f) => f()) },
    // defaultPrevented：原型脚本在元素上已拦下这次按键的默认动作
    keydown(key, target = body, defaultPrevented = false) { (docListeners.keydown || []).forEach((l) => l.f({ key, target, defaultPrevented })) },
    mousedown(clientX, clientY) { (docListeners.mousedown || []).forEach((l) => l.f({ clientX, clientY, target: body })) },
    // 跑一帧动画（时钟前进 dt 毫秒），随后发滚动事件：浏览器在帧里改了滚动位置后才异步派发 scroll
    frame(dt = 16) { clock += dt; const list = [...rafs]; rafs.clear(); list.forEach(([, f]) => f(clock)); page.scroll() },
    // 跑到动画结束，返回帧数
    frames() { let n = 0; while (rafs.size) { page.frame(); assert.ok(++n < 200, '动画停不下来') } return n },
    // 只跑等待时长为 ms 的计时器（各跑一次）
    runTimer(ms) { [...timers].filter(([, t]) => t.ms === ms).forEach(([id, t]) => { if (timers.delete(id)) t.f() }) },
    runTimers() { const list = [...timers.values()]; timers.clear(); list.forEach((t) => t.f()); return list.map((t) => t.ms) },
    // 设第 i 屏的几何（视口坐标）：屏名上沿 nameTop，left
    place(i, nameTop, left = 0) {
      wraps[i].rect = { top: nameTop, bottom: nameTop + 600, left, right: left + 400, width: 400, height: 600 }
      const n = wraps[i].querySelector('.device-name')
      if (n) n.rect = { top: nameTop, bottom: nameTop + 20, left }
    },
    current: () => page.items().map((b, i) => (b.hasAttribute('aria-current') ? i + 1 : 0)).filter(Boolean),
  }
  return page
}

const navNames = (p) => p.items().map((b) => [b.querySelector('.anno-nav__no').textContent, b.querySelector('.anno-nav__name').textContent])

test('屏目录：两屏及以上才出现，按钮写「目录 · N 屏」，列表按页面顺序写序号与屏名；目录是运行时节点', () => {
  for (const names of [[], ['唯一一屏']]) {
    const p = bootNav(names)
    assert.equal(p.nav, null, names.length + ' 屏的原型 MUST NOT 出现目录')
  }
  const p = bootNav(['登录', '工作台首页', '订单列表', '订单详情', '设置'])
  assert.ok(p.nav, '5 屏的原型要出现目录')
  assert.equal(p.nav.getAttribute('data-anno-rt'), '', '目录根节点 MUST 带 data-anno-rt：保存与下载副本时 serialize() 靠它整个剥掉')
  assert.equal(p.btn.textContent, '目录 · 5 屏')
  assert.equal(p.list.hidden, true, '列表默认收起')
  assert.deepEqual(navNames(p), [['1', '登录'], ['2', '工作台首页'], ['3', '订单列表'], ['4', '订单详情'], ['5', '设置']])
})

test('屏目录：屏名按纯文本显示，HTML 特殊字符不注入标签，空名与缺屏名写「第 N 屏」；批注记的所在屏与目录同一读法', () => {
  // 假 DOM 的 innerHTML 一写就抛错，所以这条同时守"只用 textContent 写"
  const p = bootNav(['<b>&amp;', '   ', null, ' 订单详情 '])
  assert.deepEqual(navNames(p), [['1', '<b>&amp;'], ['2', '第 2 屏'], ['3', '第 3 屏'], ['4', '订单详情']])
  assert.equal(p.nav.all().filter((e) => e.tagName === 'B').length, 0, '屏名里的标签 MUST NOT 变成元素')
  // 批注的所在屏不带"第 N 屏"兜底：空名就记空，annotations 按空屏名处理
  const inScreen = (i) => p.wraps[i].appendChild(new NavEl('button'))
  assert.equal(p.ctx.screenOf(inScreen(1)), '', '只有空白的屏名记空，不带"第 N 屏"兜底')
  assert.equal(p.ctx.screenOf(inScreen(2)), '', '没有屏名的屏记空')
  assert.equal(p.ctx.screenOf(inScreen(0)), navNames(p)[0][1], '有名字的屏：所在屏与目录项读到的屏名一致')
  assert.equal(p.ctx.screenOf(inScreen(3)), navNames(p)[3][1], '首尾空白按目录同一读法去掉')
})

test('屏目录：再点按钮、点列表外部、按 Esc 都能收起；外部点击在捕获阶段收，祖先拦掉冒泡也收得起', () => {
  const p = bootNav(['A', 'B', 'C'])
  const outside = p.ctx.document.body.appendChild(new NavEl('div'))
  const open = () => { p.click(p.btn); assert.equal(p.list.hidden, false, '点按钮展开'); assert.equal(p.btn.getAttribute('aria-expanded'), 'true') }
  open()
  p.key('Escape')
  assert.equal(p.list.hidden, true, 'Esc 收起')
  assert.equal(p.btn.getAttribute('aria-expanded'), 'false')
  open()
  p.click(outside)
  assert.equal(p.list.hidden, true, '点列表外部收起')
  open()
  p.click(p.btn)
  assert.equal(p.list.hidden, true, '再点按钮收起')
  open()
  p.click(p.list)
  assert.equal(p.list.hidden, false, '点列表自身空白处不收起')
  p.key('Enter')
  assert.equal(p.list.hidden, false, '只有 Esc 收起')

  // 拾取模式在画布上以捕获阶段 stopPropagation：document 上的冒泡监听收不到这次点击。
  assert.ok(p.docListeners.click.some((l) => l.capture), '目录"点外部收起"的监听 MUST 在 document 上以捕获阶段注册')
  const canvasLike = p.ctx.document.body.appendChild(new NavEl('div'))
  canvasLike.addEventListener('click', (e) => e.stopPropagation())
  const inner = canvasLike.appendChild(new NavEl('button'))
  p.key('Escape')
  open()
  p.click(inner)
  assert.equal(p.list.hidden, true, '祖先拦掉冒泡（拾取模式点画布）时点外部也要收起')
})

test('屏目录：点第 4 项平滑滚到第 4 屏，屏名落在工具栏与展开的设计说明面板下方；高亮 1.5 秒后恢复；列表收起', () => {
  const p = bootNav(['A', 'B', 'C', 'D', 'E'])
  p.win.pageYOffset = 100
  p.place(3, 2000)
  p.click(p.btn)
  p.click(p.items()[3])
  assert.equal(p.list.hidden, true, '点完列表收起')
  // 工具栏 sticky 在 0、高 50：屏名停在它下沿再往下 12px
  p.frames()
  assert.deepEqual(p.scrolls.at(-1), { left: 0, top: 100 + 2000 - 50 - 12, behavior: 'instant' }, '动画到位后落点准确；每帧写明 instant，页面 CSS 的 scroll-behavior 拉不慢它')
  assert.ok(p.wraps[3].hasAttribute('data-anno-flash'), '落点屏高亮')
  assert.deepEqual(p.wraps.filter((w) => w.hasAttribute('data-anno-flash')).length, 1)
  assert.deepEqual(p.runTimers(), [1500], '高亮约 1.5 秒')
  assert.ok(!p.wraps[3].hasAttribute('data-anno-flash'), '到时恢复原样')

  // 设计说明面板展开：sticky 在 46px、高 300，比工具栏低，落点按它的下沿算
  p.panel.hidden = false
  p.panel.offsetHeight = 300
  p.click(p.btn)
  p.click(p.items()[3])
  p.frames()
  assert.deepEqual(p.scrolls.at(-1), { left: 0, top: 100 + 2000 - 346 - 12, behavior: 'instant' }, '屏名不被展开的设计说明面板遮住')

  // 高亮期间跳另一屏：上一屏的高亮立刻去掉，只留一个计时器
  p.click(p.btn)
  p.click(p.items()[1])
  assert.deepEqual(p.wraps.map((w) => w.hasAttribute('data-anno-flash')), [false, true, false, false, false])
  assert.equal(p.timers.size, 1)
})

test('屏目录：按钮贴在工具栏与展开的设计说明面板下方，面板很长时不掉出视口', () => {
  const p = bootNav(['A', 'B'])
  p.btn.offsetHeight = 32
  p.scroll()
  assert.equal(p.nav.style.top, '58px', '工具栏下沿 50 再往下 8px')
  p.panel.hidden = false
  p.panel.rect = { top: 46, bottom: 400, left: 0 }
  p.scroll()
  assert.equal(p.nav.style.top, '408px', '展开的设计说明面板下沿再往下 8px')
  p.panel.rect = { top: 46, bottom: 2000, left: 0 }
  p.scroll()
  assert.equal(p.nav.style.top, 900 - 32 - 16 + 'px', '面板下沿在视口外时按钮压到视口底部上方 16px')
})

test('屏目录：按钮下方放不下列表时向上展开，高度取按钮上方到工具栏下沿的可用空间；放得下时仍向下展开', () => {
  const p = bootNav(['A', 'B'])
  p.btn.offsetHeight = 32
  const up = () => p.list.className.split(/\s+/).includes('anno-nav__list--up')
  p.scroll()
  assert.equal(up(), false, '只有工具栏时向下展开')
  assert.equal(p.list.style.maxHeight, 900 - 58 - 56 + 'px', '向下展开时高度取按钮下方的空间')
  p.panel.hidden = false
  p.panel.rect = { top: 46, bottom: 400, left: 0 }
  p.scroll()
  assert.equal(up(), false, '面板不长、下方放得下时仍向下展开')
  assert.equal(p.list.style.maxHeight, 900 - 408 - 56 + 'px')
  // 面板比视口还高：按钮压在 852px，下方不到 120px
  p.panel.rect = { top: 46, bottom: 2000, left: 0 }
  p.scroll()
  assert.equal(up(), true, '下方放不下时向上展开')
  assert.equal(p.list.style.maxHeight, 852 - 6 - (50 + 8) + 'px', '高度 = 按钮上沿让出 6px，到工具栏下沿再让出 8px')
  // 面板收起，按钮回到工具栏下方，列表回到下方
  p.panel.hidden = true
  p.scroll()
  assert.equal(up(), false, '面板收起后回到向下展开')
  assert.equal(p.list.style.maxHeight, 900 - 58 - 56 + 'px')
})

test('屏目录：当前屏按阅读线判——越过阅读线的屏里最后一行、同一行取最左；页面在最顶部时是第 1 屏', () => {
  const p = bootNav(['A', 'B', 'C', 'D', 'E'])
  const { navCurrent } = p.ctx
  // 顶部遮挡下沿 60、视口高 900：阅读线 = 60 + 840 / 3 = 340
  assert.equal(navCurrent([{ nameTop: 400, left: 0 }, { nameTop: 1200, left: 0 }], 60, 900), 0, '还没有屏越过阅读线时是第 1 屏')
  assert.equal(navCurrent([{ nameTop: -800, left: 0 }, { nameTop: 340, left: 0 }, { nameTop: 1000, left: 0 }], 60, 900), 1, '屏名上沿正好在阅读线上算越过')
  assert.equal(navCurrent([{ nameTop: -800, left: 0 }, { nameTop: 341, left: 0 }], 60, 900), 0, '差 1px 没越过')
  assert.equal(navCurrent([{ nameTop: -300, left: 0 }, { nameTop: 120, left: 480 }, { nameTop: 121, left: 20 }, { nameTop: 120, left: 940 }, { nameTop: 900, left: 0 }], 60, 900), 2,
    '越过阅读线的屏里取最靠下的那一行，同一行（上沿相差不超过 2px）取最左')

  // 经页面真跑：第 2 屏底部仍露在工具栏下面，第 3 屏屏名已越过阅读线（50 + 850 / 3 ≈ 333）时标第 3 屏
  p.click(p.btn)
  p.place(0, 70)
  p.place(1, 700)
  p.place(2, 1400)
  p.place(3, 2100)
  p.place(4, 2800)
  p.scroll()
  assert.deepEqual(p.current(), [1], '页面在最顶部时标第 1 项')
  p.place(0, -1300)
  p.place(1, -620)
  p.wraps[1].rect = { top: -620, bottom: 120, left: 0 }
  p.place(2, 300)
  p.place(3, 1000)
  p.place(4, 1700)
  p.scroll()
  assert.ok(p.wraps[1].rect.bottom > 50, '探针：第 2 屏底部仍露在工具栏下面')
  assert.deepEqual(p.current(), [3], '第 3 屏屏名越过阅读线即为当前，即使第 2 屏底部仍露在顶部')
  // 第 3、4、5 屏同一行并排
  p.place(2, 200, 24)
  p.place(3, 200, 464)
  p.place(4, 200, 904)
  p.scroll()
  assert.deepEqual(p.current(), [3], '同一行标最左那屏')
  // 列表收起后再打开也按当前位置标
  p.click(p.btn)
  p.place(2, -500, 24)
  p.place(3, -500, 464)
  p.place(4, -500, 904)
  p.place(1, 250)
  p.click(p.btn)
  assert.deepEqual(p.current(), [2], '打开列表时按当前位置重新标')
})

test('屏目录不进原型文件：保存与副本剥掉目录节点与落点高亮；选元素模式下点目录不生成批注', () => {
  const ser = cut(template, 'function serialize(', '\n    function ')
  assert.match(ser, /querySelectorAll\("\[data-anno-rt\]"\)[^\n]*\.remove\(\)/, 'serialize() MUST 整个剥掉运行时节点（目录根节点带 data-anno-rt）')
  assert.match(ser, /querySelectorAll\("\[data-anno-flash\]"\)[^\n]*removeAttribute\("data-anno-flash"\)/, '落点高亮的属性 MUST 在保存与副本前去掉')
  assert.match(navSrc, /setAttribute\("data-anno-flash", ""\)/, '目录用的高亮属性名与 serialize() 剥掉的是同一个')
  // 画布退回 body 时工具栏、弹窗、目录也在画布里：拾取模式的点击 MUST 放行图钉以外的框架运行时界面；点图钉 MUST 照旧拦截。
  const head = 'CANVAS.addEventListener("click", '
  const onPick = new Function('picking', 'setPicking', 'openOrNewNote', 'return ' + cut(template, head, '}, true);').slice(head.length) + '}')
  const runPick = (target) => {
    const seen = []
    const e = { target, preventDefault: () => seen.push('prevent'), stopPropagation: () => seen.push('stop') }
    onPick(true, () => seen.push('stopPicking'), () => seen.push('note'))(e)
    return seen
  }
  const node = (rt, pin = null) => ({ nodeType: 1, closest: (s) => (s === '[data-anno-rt]' ? rt : s === '.anno-pin' ? pin : null) })
  assert.deepEqual(runPick(node({})), [], '拾取模式点目录或工具栏（图钉以外的框架界面）：放行它自己的点击，不拦截、不新建批注')
  const pinEl = {}
  assert.deepEqual(runPick(node(pinEl, pinEl)), ['prevent', 'stop'], '拾取模式点图钉：拦掉事件（不冒泡到宿主元素）、不退出拾取、不新建批注')
  assert.deepEqual(runPick(node(null)), ['prevent', 'stop', 'stopPicking', 'note'], '点产出方元素照旧新建批注（探针：用例本身没失效）')
  assert.match(cut(template, 'CANVAS.addEventListener("mouseover"', '});'), /!el\.closest\("\[data-anno-rt\]"\)/, '拾取模式悬停不描边框架运行时界面')
})

// ---------------------------------------------------------------------------
// 屏目录旁的后退 / 前进，以及框架自己的平滑滚动
// spec：docs/spec/2026-12-09-原型屏目录旁的后退与前进-lean-change-spec.md
// 默认几何（竖排）：第 i 屏（从 0 起）的屏名在页面纵坐标 i*1000+60；工具栏下沿 50、视口高 900，阅读线约 333，
// 所以滚动位置 y 在 [i*1000-273, (i+1)*1000-273) 时当前屏是第 i 屏。scrollTo 让位置与几何随之变。
// ---------------------------------------------------------------------------

function bootHist(names, storage) {
  const p = bootNav(names, storage)
  const steps = p.nav ? p.nav.querySelectorAll('.anno-nav__step') : []
  p.back = steps.find((b) => b.getAttribute('aria-label') === '后退') || null
  p.fwd = steps.find((b) => b.getAttribute('aria-label') === '前进') || null
  p.at = (y, x = 0) => { p.win.pageYOffset = y; p.win.pageXOffset = x; p.wraps.forEach((_, i) => p.place(i, i * 1000 + 60 - y)) }
  p.win.onScrollTo = (o) => p.at(o.top, o.left)
  p.at(0)
  // 第 i 屏里的一个原型按钮（不在框架界面里）
  const btns = new Map()
  p.btnIn = (i) => { if (!btns.has(i)) btns.set(i, p.wraps[i].appendChild(new NavEl('button'))); return btns.get(i) }
  p.proto = p.wraps.length ? p.btnIn(0) : null
  // 点当前屏里的原型按钮，页面随之滚到 y，滚动停 150ms 算停下
  p.jump = (y, x = 0) => { p.click(p.btnIn(p.ctx.navNow())); p.at(y, x); p.scroll(); p.runTimer(150) }
  // 让框架动画跑完（每帧后发滚动事件），再跑掉剩下的计时器
  p.follow = () => { p.frames(); p.runTimers() }
  p.state = () => [p.back.disabled ? '灰' : p.back.title, p.fwd.disabled ? '灰' : p.fwd.title]
  p.depth = () => [p.ctx.histBack.length, p.ctx.histFwd.length]
  p.pos = () => [p.win.pageXOffset, p.win.pageYOffset]
  return p
}

const SHOP = ['登录', '工作台首页', '订单列表', '订单详情', '设置']

test('后退 / 前进：两屏及以上时在目录按钮左边并排出现，初始都变灰；零屏、一屏不出现；都在目录的运行时容器里；图标用 sprite', () => {
  for (const names of [[], ['只有一屏']]) assert.equal(bootHist(names).nav, null, names.length + ' 屏的原型 MUST NOT 出现后退 / 前进')
  const p = bootHist(SHOP)
  assert.ok(p.back && p.fwd, '5 屏的原型要出现后退、前进两个按钮')
  const ss = p.nav.querySelectorAll('.anno-nav__ss')
  assert.deepEqual(p.back.parentNode.children, [p.nav.querySelector('.anno-nav__mode'), p.back, p.fwd, p.btn, ...ss], '左起依次是单屏 / 分屏切换、后退、前进、目录按钮，再是只在单屏下出现的上一屏、下一屏，同一行')
  assert.equal(p.back.closest('[data-anno-rt]'), p.nav, '两个按钮在目录的运行时容器里：保存与副本整个剥掉，拾取模式放行')
  assert.deepEqual(p.state(), ['灰', '灰'], '没有记录时两个按钮都不可点')
  assert.equal(p.back.title, '', '不可点时不提示要去的屏')
  assert.equal(p.back.html, p.ctx.ico('i-chevron-left'), '与工具栏同一套 sprite（ico）')
  assert.equal(p.fwd.html, p.ctx.ico('i-chevron-right'))
})

test('后退 / 前进：点原型按钮跳到别的屏记一步；后退多帧平滑滚回原来停留的位置（x 与 y），至多约 0.3 秒；前进再回来', () => {
  const p = bootHist(SHOP)
  p.at(500, 30)
  // 原型自己的点击处理拦掉冒泡：检测在捕获阶段，照样收得到
  p.btnIn(0).addEventListener('click', (e) => e.stopPropagation())
  p.jump(3000)
  assert.deepEqual(p.state(), ['后退到：登录', '灰'])
  const before = p.scrolls.length
  p.click(p.back)
  assert.deepEqual(p.state(), ['灰', '前进到：订单详情'])
  const n = p.frames()
  const ys = p.scrolls.slice(before).map((s) => s.top)
  assert.ok(n > 3, '多帧逐步滚动，不是一下跳到位（' + n + ' 帧）')
  assert.ok(n * 16 <= 300 + 32, '约 0.3 秒内到位（' + n + ' 帧）')
  assert.ok(ys.every((y, k) => k === 0 || y <= ys[k - 1]), '一路往回滚，不来回')
  assert.ok(ys.some((y) => y > 500 && y < 3000), '中途经过中间位置')
  assert.ok(p.scrolls.slice(before).some((s) => s.left > 0 && s.left < 30), 'x 与 y 同时逐帧滚动，不是最后一帧才补上 x')
  assert.deepEqual(p.pos(), [30, 500], '到位后 x、y 都回到第 1 屏中部原来的位置')
  // ease-out：前一半时间走完四分之三以上的距离（匀速只走一半）
  assert.ok(3000 - ys[Math.floor((ys.length - 1) / 2)] > 2500 * 0.75, '先快后慢')
  p.runTimers()
  p.click(p.fwd)
  p.follow()
  assert.deepEqual(p.pos(), [0, 3000])
  assert.deepEqual(p.state(), ['后退到：登录', '灰'])
})

test('后退 / 前进：连跳 1→4→2 后连续后退依次回到 4、1，再连续前进到 4、2；后退后点目录跳屏清空前进', () => {
  const p = bootHist(SHOP)
  p.at(500)
  p.jump(3000)
  p.jump(1500)
  const go = (btn) => { p.click(btn); p.follow(); return p.pos()[1] }
  assert.deepEqual([go(p.back), go(p.back)], [3000, 500])
  assert.deepEqual(p.state(), ['灰', '前进到：订单详情'])
  assert.deepEqual([go(p.fwd), go(p.fwd)], [3000, 1500])
  assert.deepEqual(p.state(), ['后退到：订单详情', '灰'])

  go(p.back)
  assert.deepEqual(p.state(), ['后退到：登录', '前进到：工作台首页'])
  p.click(p.btn)
  p.click(p.items()[4])
  assert.deepEqual(p.state(), ['后退到：订单详情', '灰'], '目录跳屏记一步，前进记录清空')
  p.follow()
  assert.deepEqual(p.depth(), [2, 0], '目录跳屏只记一步：点目录项不再起点击检测，动画的滚动也不算')
  p.click(p.btn)
  p.click(p.items()[4])
  p.follow()
  assert.deepEqual(p.depth(), [2, 0], '目录跳到当前屏本身不记')
})

test('后退 / 前进：动画进行中再点后退，此刻位置按动画目标记，新动画从半路接着滚；记录照常', () => {
  const p = bootHist(SHOP)
  p.at(500)
  p.jump(3000)
  p.jump(1500)
  p.click(p.back)
  p.frame()
  p.frame()
  const mid = p.pos()[1]
  assert.ok(mid > 1500 && mid < 3000, '动画在半路')
  const before = p.scrolls.length
  p.click(p.back)
  assert.deepEqual(p.state(), ['灰', '前进到：订单详情'], '前进记录里是上一段动画的目标（第 4 屏），不是半路位置')
  p.frames()
  assert.ok(p.scrolls[before].top <= mid && p.scrolls[before].top > 500, '新动画从半路起滚，不先跳回或跳到上一段的目标')
  assert.deepEqual(p.pos(), [0, 500])
  p.runTimers()
  assert.deepEqual([p.depth(), Array.from(p.ctx.histFwd, (s) => s.y)], [[0, 2], [1500, 3000]])
})

test('框架平滑滚动：用户滚轮、触屏、滚动类按键、按住页面滚动条时立即停下；偏好减少动效时一步到位', () => {
  const p = bootHist(SHOP)
  const interrupts = {
    滚轮: () => p.wheel(),
    触屏: () => p.touch(),
    PageDown: () => p.keydown('PageDown'),
    空格: () => p.keydown(' '),
    滚动条: () => p.mousedown(1200, 300),
  }
  for (const [name, act] of Object.entries(interrupts)) {
    p.at(500)
    p.click(p.btn)
    p.click(p.items()[3])
    p.frame()
    p.frame()
    const mid = p.pos()[1]
    act()
    assert.equal(p.rafs.size, 0, name + '：动画停下，不再排下一帧')
    p.frame()
    assert.equal(p.pos()[1], mid, name + '：停在用户接手时的位置，不和用户抢')
  }
  // 不算用户滚动：输入框里的按键、页面内的按下
  p.at(500)
  p.click(p.btn)
  p.click(p.items()[3])
  p.frame()
  const input = p.wraps[0].appendChild(new NavEl('input'))
  p.keydown('ArrowDown', input)
  p.keydown('Enter')
  p.mousedown(600, 300)
  assert.ok(p.rafs.size > 0, '在输入框里按方向键、按回车、在页面内按下鼠标，动画照常')
  p.frames()

  // 偏好减少动效
  const q = bootHist(SHOP)
  q.win.matchMedia = (m) => ({ matches: m === '(prefers-reduced-motion: reduce)' })
  q.at(500)
  q.jump(3000)
  q.click(q.back)
  assert.equal(q.rafs.size, 0, '不排动画帧')
  assert.deepEqual(q.pos(), [0, 500], '直接跳到位')
})

test('后退 / 前进：只滚不点不记；点了没滚动（含只是版面变了）、滚了没出这一屏、点完用户自己接手滚动、1.5 秒内没开始滚，都不记', () => {
  const p = bootHist(SHOP)
  p.at(2000)
  p.scroll()
  p.runTimers()
  assert.deepEqual(p.state(), ['灰', '灰'], '只靠滚动到别的屏不记')

  p.click(p.proto)
  p.runTimer(1500)
  assert.deepEqual(p.state(), ['灰', '灰'], '点了不跳屏的按钮不记')

  p.click(p.proto)
  p.at(4000)
  p.runTimer(1500)
  assert.deepEqual(p.state(), ['灰', '灰'], '点了以后没有滚动、只是版面变了让当前屏变了，不记')
  p.at(2000)

  p.click(p.proto)
  p.at(2300)
  p.scroll()
  p.runTimer(150)
  assert.deepEqual(p.state(), ['灰', '灰'], '滚了但还在同一屏不记')

  const takeovers = {
    滚轮: () => p.wheel(),
    触屏: () => p.touch(),
    End: () => p.keydown('End'),
    上方向键: () => p.keydown('ArrowUp'),
    按住页面滚动条: () => p.mousedown(600, 900),
  }
  for (const [name, act] of Object.entries(takeovers)) {
    p.at(500)
    p.click(p.proto)
    act()
    p.at(4000)
    p.scroll()
    p.runTimers()
    assert.deepEqual(p.state(), ['灰', '灰'], '点完用' + name + '接手滚动，这次点击作废')
  }
  // 探针：在输入框里按方向键、在页面内按下鼠标不算接手
  p.at(500)
  p.click(p.proto)
  p.keydown('ArrowDown', p.wraps[0].appendChild(new NavEl('textarea')))
  p.mousedown(600, 300)
  p.at(3000)
  p.scroll()
  p.runTimer(150)
  assert.deepEqual(p.depth(), [1, 0])
  p.ctx.histBack.length = 0
  p.ctx.histPaint()

  p.at(500)
  p.click(p.proto)
  p.runTimer(1500)
  p.at(3000)
  p.scroll()
  p.runTimers()
  assert.deepEqual(p.state(), ['灰', '灰'], '1.5 秒内没有滚动，之后的滚动不算这次点击的')

  // 探针：滚到 1.5 秒还没停，按那一刻的屏判
  p.at(500)
  p.click(p.proto)
  p.at(3000)
  p.scroll()
  p.runTimer(1500)
  assert.deepEqual(p.state(), ['后退到：登录', '灰'])
})

test('后退 / 前进：新的点击先结算上一次；点原型跳屏后马上点目录项，两步都在', () => {
  const p = bootHist(SHOP)
  p.at(500)
  p.click(p.btnIn(0))
  p.at(3000)
  p.scroll()
  // 滚动还没停 150ms，又点了一下（不跳屏）
  p.click(p.btnIn(3))
  p.runTimers()
  assert.deepEqual(Array.from(p.ctx.histBack, (s) => [s.y, s.screen]), [[500, 0]], '上一次点击跳了屏，照样记一步')

  const q = bootHist(SHOP)
  q.at(500)
  q.click(q.btnIn(0))
  q.at(3000)
  q.scroll()
  q.click(q.btn)
  q.click(q.items()[1])
  q.follow()
  assert.deepEqual(Array.from(q.ctx.histBack, (s) => [s.y, s.screen]), [[500, 0], [3000, 3]], '先结算在途的点击，再记目录这一步')
  assert.deepEqual(q.state(), ['后退到：订单详情', '灰'])
})

test('后退 / 前进：它们与目录引起的动画滚动不记成新的一步；动画中点原型先让动画到位，点击前位置取动画目标', () => {
  const p = bootHist(SHOP)
  p.at(500)
  p.jump(3000)
  p.click(p.back)
  p.follow()
  assert.deepEqual(p.depth(), [0, 1], '后退的滚动不进后退记录')
  p.click(p.fwd)
  p.follow()
  assert.deepEqual(p.depth(), [1, 0], '前进的滚动不进后退记录，也不清空什么')

  // 点了原型按钮、滚动还没停时点后退：那次点击作废，后退的滚动也不算它的
  p.click(p.btnIn(3))
  p.click(p.back)
  p.follow()
  assert.deepEqual(p.depth(), [0, 1])

  // 前进动画进行中点了原型按钮：动画直接到位，点击前位置是动画目标（第 4 屏），不是半路
  p.click(p.fwd)
  p.frame()
  p.click(p.btnIn(3))
  assert.equal(p.rafs.size, 0, '动画停下')
  assert.deepEqual(p.pos(), [0, 3000], '直接到动画目标')
  p.at(1500)
  p.scroll()
  p.runTimer(150)
  assert.deepEqual(Array.from(p.ctx.histBack, (s) => [s.y, s.screen]), [[500, 0], [3000, 3]])

  // 点工具栏等框架界面后页面滚了（如展开设计说明面板）：不记
  const ui = p.ctx.document.body.appendChild(new NavEl('div'))
  ui.setAttribute('data-anno-rt', '')
  p.click(ui.appendChild(new NavEl('button')))
  p.at(4000)
  p.scroll()
  p.runTimers()
  assert.deepEqual(p.depth(), [2, 0])
})

test('后退 / 前进：一行排多屏时，提示的来源屏是点击所在的那屏，点在屏外取当前屏；同一行内跳不记', () => {
  const names = ['A1', 'A2', 'A3', 'B1', 'B2', 'B3']
  const p = bootHist(names)
  // 每行 3 屏：第 i 屏在第 floor(i/3) 行、第 i%3 列
  p.at = (y, x = 0) => { p.win.pageYOffset = y; p.win.pageXOffset = x; p.wraps.forEach((_, i) => p.place(i, Math.floor(i / 3) * 1000 + 60 - y, (i % 3) * 400)) }
  p.at(100)
  assert.equal(p.ctx.navNow(), 0, '一行里当前屏是最左那屏')
  p.click(p.btnIn(2))
  p.at(1000)
  p.scroll()
  p.runTimer(150)
  assert.deepEqual(p.state(), ['后退到：A3', '灰'], '来源屏是点的第 3 屏，不是该行最左的第 1 屏')

  const outside = p.ctx.CANVAS.appendChild(new NavEl('div'))
  p.click(outside)
  p.at(100)
  p.scroll()
  p.runTimer(150)
  assert.deepEqual(p.state(), ['后退到：B1', '灰'], '点在屏外时来源屏取当前屏')

  p.click(p.btnIn(0))
  p.at(150, 300)
  p.scroll()
  p.runTimer(150)
  assert.deepEqual(p.depth(), [2, 0], '同一行内滚动，当前屏没变，不记')
})

test('后退 / 前进：原型平滑滚动刚停、去抖 150ms 未满就点后退，那一步照样记下并后退到它', () => {
  const p = bootHist(SHOP)
  p.at(500)
  p.jump(1500)
  // 后退已可用（有上一步）；再跳一次，滚动刚停就点后退
  p.click(p.btnIn(1))
  p.at(3000)
  p.scroll()
  p.click(p.back)
  p.follow()
  assert.deepEqual(p.pos(), [0, 1500], '回到这次点击之前的位置，不是越过它回到更早的一步')
  assert.deepEqual(p.state(), ['后退到：登录', '前进到：订单详情'])
})

test('后退 / 前进：哪些按键算用户接手滚动——按钮上的空格、脚本拦下的按键、滚动区里的按键不算；链接上的空格、框架按钮上的翻页键算', () => {
  const p = bootHist(SHOP)
  const roleBtn = p.wraps[0].appendChild(new NavEl('div'))
  roleBtn.setAttribute('role', 'button')
  const box = p.wraps[0].appendChild(new NavEl('div'))
  box.overflow = 'auto'
  box.scrollHeight = 2000
  box.clientHeight = 500
  p.list.overflow = 'auto'
  p.list.scrollHeight = 800
  p.list.clientHeight = 300
  // 检测进行中按一下键，再让页面滚到别的屏：返回这次点击记没记下
  const during = (key, target, prevented) => {
    p.at(500)
    p.click(p.btnIn(0))
    p.keydown(key, target, prevented)
    p.at(3000)
    p.scroll()
    p.runTimers()
    const kept = p.ctx.histBack.length === 1
    p.ctx.histBack.length = 0
    p.ctx.histPaint()
    return kept
  }
  const keep = {
    按钮上的空格: [' ', p.btnIn(0)],
    'role=button 上脚本拦下的空格': [' ', roleBtn, true],
    原型滚动区里的翻页键: ['PageDown', box.appendChild(new NavEl('p'))],
    目录列表里的方向键: ['ArrowDown', p.items()[2]],
  }
  for (const [name, args] of Object.entries(keep)) assert.equal(during(...args), true, name + '：不作废这次点击')
  const drop = {
    链接上的空格: [' ', p.wraps[0].appendChild(new NavEl('a'))],
    'role=button 上没被拦下的空格': [' ', roleBtn],
    页面上的空格: [' '],
    后退按钮上的翻页键: ['PageDown', p.back],
    前进按钮上的方向键: ['ArrowDown', p.fwd],
    '目录按钮上的 End': ['End', p.btn],
    '目录按钮上的 Home': ['Home', p.btn],
  }
  for (const [name, args] of Object.entries(drop)) assert.equal(during(...args), false, name + '：滚的是页面，作废这次点击')

  // 框架动画进行中：按钮上的空格不停，框架按钮上的翻页键停
  p.at(500)
  p.click(p.btn)
  p.click(p.items()[3])
  p.frame()
  p.keydown(' ', p.btnIn(0))
  assert.ok(p.rafs.size > 0, '按钮上的空格不停下框架动画')
  p.keydown('PageDown', p.back)
  assert.equal(p.rafs.size, 0, '焦点在后退按钮上按翻页键：用户接手，动画停下')
})
test('后退 / 前进：目录跳屏与点原型同一判据——一行排多屏时跳到同一行的屏不记，跨行才记', () => {
  const p = bootHist(['A1', 'A2', 'A3', 'B1', 'B2', 'B3'])
  p.at = (y, x = 0) => { p.win.pageYOffset = y; p.win.pageXOffset = x; p.wraps.forEach((_, i) => p.place(i, Math.floor(i / 3) * 1000 + 60 - y, (i % 3) * 400)) }
  p.at(100)
  p.click(p.btn)
  p.click(p.items()[2])
  p.follow()
  assert.deepEqual(p.depth(), [0, 0], '同一行的第 3 屏：滚完阅读线所在的屏还是这一行，不记')
  p.click(p.btn)
  p.click(p.items()[4])
  assert.deepEqual(p.state(), ['后退到：A1', '灰'], '跨行跳记一步')
  p.follow()
  assert.deepEqual(p.depth(), [1, 0])
})

test('接管原型脚本的平滑整页滚动：scrollIntoView / scrollTo / scroll / scrollBy 带 smooth 改走快速动画；其余原样交给原生', () => {
  const p = bootHist(SHOP)
  p.at(500, 30)
  assert.equal(p.intoView(p.wraps[3], { behavior: 'smooth' }), undefined, '包装不改返回值约定')
  assert.equal(p.intoViews.length, 0, '整页里的元素：不调原生')
  const n = p.frames()
  assert.ok(n > 3 && n * 16 <= 300 + 32, '多帧、约 0.3 秒内到位（' + n + ' 帧）')
  assert.deepEqual(p.pos(), [30, 3060], 'block 缺省按 start：屏的上沿滚到视口顶；inline 缺省 nearest，横向看得见就不动')
  p.runTimers()

  // block 的其他取值。第 i 屏占页面纵坐标 [i*1000+60, i*1000+660]，视口高 900
  const land = (y, el, o) => { p.at(y); p.intoView(el, { behavior: 'smooth', ...o }); p.frames(); p.runTimers(); return p.pos()[1] }
  assert.equal(land(0, p.wraps[2], { block: 'center' }), 2060 + 300 - 450, 'center：元素中线对齐视口中线')
  assert.equal(land(3000, p.wraps[1], { block: 'end' }), 1660 - 900, 'end：元素下沿对齐视口下沿（元素在视口上方时也是，nearest 会对齐上沿）')
  assert.equal(land(700, p.wraps[1], { block: 'nearest' }), 1660 - 900, 'nearest，只露出上半截：下沿对齐视口下沿')
  assert.equal(land(1300, p.wraps[1], { block: 'nearest' }), 1060, 'nearest，只露出下半截：上沿对齐视口上沿')
  p.at(1000)
  p.intoView(p.wraps[1], { behavior: 'smooth', block: 'nearest' })
  assert.equal(p.rafs.size, 0, 'nearest：已整个看得见时不动')
  // 目标的 scroll-margin-top 与根元素的 scroll-padding-top 计入落点
  p.wraps[3].scrollMargin = { top: 20 }
  p.ctx.document.documentElement.scrollPadding = { top: 60 }
  assert.equal(land(500, p.wraps[3], {}), 3060 - 20 - 60)
  delete p.wraps[3].scrollMargin
  delete p.ctx.document.documentElement.scrollPadding

  // 原样交给原生的几种
  const before = p.scrolls.length
  p.intoView(p.wraps[1])
  p.intoView(p.wraps[1], { block: 'start' })
  p.intoView(p.wraps[1], { behavior: 'instant' })
  assert.equal(p.intoViews.length, 3, 'behavior 缺省、instant：走原生')
  const box = p.wraps[1].appendChild(new NavEl('div'))
  box.overflow = 'auto'
  box.scrollHeight = 2000
  box.clientHeight = 500
  const inner = box.appendChild(new NavEl('p'))
  inner.rect = { top: 300, bottom: 340, left: 0, right: 100, width: 100, height: 40 }
  p.intoView(inner, { behavior: 'smooth' })
  const fixed = p.wraps[1].appendChild(new NavEl('div'))
  fixed.rect = { ...inner.rect }
  fixed.cssPosition = 'fixed'
  p.intoView(fixed, { behavior: 'smooth' })
  const hidden = p.wraps[1].appendChild(new NavEl('div'))
  p.intoView(hidden, { behavior: 'smooth' })
  assert.equal(p.intoViews.length, 6, '内部滚动容器里的元素、fixed 元素、没有布局盒的元素：走原生')
  assert.deepEqual(p.intoViews[3], { el: inner, o: { behavior: 'smooth' } }, '参数原样传给原生')
  assert.equal(p.rafs.size, 0)
  p.win.scrollTo(0, 100)
  p.win.scrollTo({ top: 200 })
  p.win.scroll({ top: 300 })
  p.win.scrollBy({ top: 10 })
  assert.equal(p.rafs.size, 0, '数字参数、缺省 behavior：不起动画')
  assert.deepEqual(p.scrolls.slice(before), [{ left: 0, top: 100 }, { top: 200 }, { scroll: [{ top: 300 }] }, { by: [{ top: 10 }] }], '原样交给各自的原生函数')

  // scrollTo / scroll / scrollBy 带 smooth
  p.at(500, 30)
  p.win.scrollTo({ top: 2000, behavior: 'smooth' })
  assert.ok(p.frames() > 3)
  assert.deepEqual(p.pos(), [30, 2000], '没给的 left 保持不变')
  p.win.scroll({ top: 2500, behavior: 'smooth' })
  assert.ok(p.frames() > 3, 'scroll 是 scrollTo 的别名，同样接管')
  assert.deepEqual(p.pos(), [30, 2500])
  p.win.scrollBy({ top: -1000, behavior: 'smooth' })
  assert.ok(p.frames() > 3)
  assert.deepEqual(p.pos(), [30, 1500])
  // 动画途中再 scrollBy：以动画目标为基准，不以半路位置为基准
  p.win.scrollTo({ top: 3000, behavior: 'smooth' })
  p.frame()
  p.frame()
  p.win.scrollBy({ top: 500, behavior: 'smooth' })
  p.frames()
  assert.deepEqual(p.pos(), [30, 3500])
  p.win.scrollTo({ top: 1e9, behavior: 'smooth' })
  p.frames()
  assert.deepEqual(p.pos(), [30, 100000 - 900], '目标收在页面可滚范围内')
})
test('接管原型脚本的平滑整页滚动：点原型按钮跳屏照样记一步，后退回得去；用户滚动同样打断', () => {
  const p = bootHist(SHOP)
  p.btnIn(0).addEventListener('click', () => p.intoView(p.wraps[3], { behavior: 'smooth' }))
  p.at(500)
  p.click(p.btnIn(0))
  assert.ok(p.rafs.size > 0, '原型的跳屏走框架动画')
  p.follow()
  assert.deepEqual(p.pos(), [0, 3060])
  assert.deepEqual(p.state(), ['后退到：登录', '灰'], '原型的跳屏记一步')
  p.click(p.back)
  p.follow()
  assert.deepEqual(p.pos(), [0, 500])
  assert.deepEqual(p.state(), ['灰', '前进到：订单详情'])

  // 原型的跳屏动画刚开始（第一帧还没动）就点后退：按动画目标结算，这一步不丢
  const q = bootHist(SHOP)
  q.btnIn(1).addEventListener('click', () => q.intoView(q.wraps[3], { behavior: 'smooth' }))
  q.at(500)
  q.jump(1500)
  q.click(q.btnIn(1))
  q.frame()
  q.click(q.back)
  q.follow()
  assert.deepEqual(q.pos(), [0, 1500])
  assert.deepEqual(q.state(), ['后退到：登录', '前进到：订单详情'])

  // 动画途中用户滚轮接手：动画停下，这次点击作废
  p.click(p.btnIn(0))
  p.frame()
  p.wheel()
  assert.equal(p.rafs.size, 0)
  p.runTimers()
  assert.deepEqual(p.depth(), [0, 1])
})

test('框架平滑滚动：不认 behavior: instant 的旧浏览器退回数字参数，照样逐帧到位', () => {
  const p = bootHist(SHOP)
  p.win.rejectInstant = true
  p.at(500)
  p.jump(3000)
  p.click(p.back)
  assert.ok(p.frames() > 3)
  assert.deepEqual(p.pos(), [0, 500])
})

test('后退 / 前进：翻到页面底部点目录里的最后一屏，页面滚不动，不记一步', () => {
  const p = bootHist(SHOP)
  // 页面内容高 4400、视口 900：最多滚到 3500，此时阅读线在第 4 屏；第 5 屏的屏名滚不到顶部
  p.ctx.document.documentElement.scrollHeight = 4400
  p.at(3500)
  p.click(p.btn)
  p.click(p.items()[4])
  p.follow()
  assert.deepEqual(p.depth(), [0, 0])
  assert.deepEqual(p.pos(), [0, 3500])
})

test('后退 / 前进：后退记录至多 50 步，超出丢最旧的', () => {
  const p = bootHist(SHOP)
  for (let k = 0; k < 60; k++) p.jump(k % 2 ? 500 + k : 3000 + k)
  assert.equal(p.ctx.histBack.length, 50)
  assert.equal(p.ctx.histBack[0].y, 500 + 9, '最旧的 10 步已丢掉：第 11 次跳转记的是第 10 次跳完停留的位置')
})

test('后退 / 前进：提示里的屏名按纯文本，HTML 特殊字符不注入标签；空名写「第 N 屏」', () => {
  const p = bootHist(['<b>&amp;', '   ', 'C'])
  p.at(0)
  p.jump(2000)
  assert.deepEqual(p.state(), ['后退到：<b>&amp;', '灰'])
  p.at(1000)
  p.jump(2000)
  assert.deepEqual(p.state(), ['后退到：第 2 屏', '灰'])
  assert.equal(p.nav.all().filter((e) => e.tagName === 'B').length, 0, '屏名里的标签 MUST NOT 变成元素')
})

// ---------------------------------------------------------------------------
// 单屏演示与跳屏属性 data-goto
// spec：docs/spec/2026-12-10-原型单屏演示与跳屏属性-lean-change-spec.md
// 几何沿用 bootHist：第 i 屏的屏名在页面纵坐标 i*1000+60，工具栏下沿 50，视口 1200×900。
// ---------------------------------------------------------------------------

const SS_KEY = 'prd-anno-view@1:/p.html'

function bootSS(names = SHOP, storage = new Map()) {
  const p = bootHist(names, storage)
  p.storage = storage
  p.root = p.ctx.document.documentElement
  p.mode = p.nav && p.nav.querySelector('.anno-nav__mode')
  ;[p.prev, p.next] = p.nav ? p.nav.querySelectorAll('.anno-nav__ss') : []
  p.single = () => p.root.hasAttribute('data-anno-single')
  // 带 data-anno-cur 的屏（从 1 起）
  p.shown = () => p.wraps.map((w, i) => (w.hasAttribute('data-anno-cur') ? i + 1 : 0)).filter(Boolean)
  // 第 i 屏里一个带 data-goto 的原型按钮；parent 给出时挂在它下面（状态层之类）
  p.goto = (i, name, attrs = {}, parent = p.wraps[i]) => {
    const b = parent.appendChild(new NavEl('button'))
    b.setAttribute('data-goto', name)
    for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v)
    return b
  }
  p.style = p.ctx.document.body.children.find((e) => e.tagName === 'STYLE') || null
  // 单屏版式下只有当前屏有布局：屏名在工具栏下沿（50）再往下 20 处，随滚动上移
  const at = p.at
  p.at = (y, x = 0) => { at(y, x); if (p.single()) p.place(p.ctx.ssCur, 70 - y) }
  // 版式随单屏属性的增删立即重排（浏览器量几何时会先重排）
  for (const k of ['setAttribute', 'removeAttribute']) {
    const f = p.root[k].bind(p.root)
    p.root[k] = (...a) => { f(...a); p.at(p.win.pageYOffset, p.win.pageXOffset) }
  }
  return p
}

test('单屏切换：两屏及以上在后退按钮左边出现「单屏」按钮，零屏、一屏不出现；切换按钮、上一屏 / 下一屏与缩放样式都是运行时节点', () => {
  for (const names of [[], ['只有一屏']]) assert.equal(bootSS(names).nav, null, names.length + ' 屏的原型 MUST NOT 出现切换按钮')
  const p = bootSS()
  assert.equal(p.mode.textContent, '单屏', '分屏下按钮写点下去进入的模式')
  assert.equal(p.mode.parentNode.children[1], p.back, '切换按钮紧挨在后退按钮左边')
  assert.equal(p.mode.closest('[data-anno-rt]'), p.nav)
  assert.equal(p.prev.textContent, '上一屏')
  assert.equal(p.next.textContent, '下一屏')
  assert.ok(p.prev.hidden && p.next.hidden, '分屏下不显示上一屏 / 下一屏')
  assert.equal(p.style.getAttribute('data-anno-rt'), '', '缩放样式节点带 data-anno-rt：保存与副本时剥掉')
  assert.match(template, /\.anno-nav__ss\[hidden\]\s*\{[^}]*display:\s*none\s*!important/, '.anno-btn 的 display 带 !important，hidden 要有同样带 !important 的配套规则')
})

test('单屏：进入时显示阅读线所在的那一屏；按窗口缩放，放得下不放大；上一屏 / 下一屏与左右方向键按目录顺序瞬间换屏、不带动效，到头变灰；输入框里按方向键不换屏', () => {
  const p = bootSS()
  p.at(2100) // 阅读线约 333：第 3 屏的屏名在 -40，第 4 屏在 960
  p.click(p.mode)
  assert.ok(p.single(), '根元素带 data-anno-single')
  assert.deepEqual(p.shown(), [3], '只有第 3 屏带 data-anno-cur')
  assert.equal(p.mode.textContent, '分屏')
  assert.ok(!p.prev.hidden && !p.next.hidden, '单屏下出现上一屏 / 下一屏')
  assert.deepEqual(p.pos(), [0, 0], '页面回到顶部，这一屏从工具栏下方开始')
  assert.equal(p.style.textContent, '', '窗口放得下屏名加设备壳（600 ≤ 900 − 70 − 16）：按原尺寸，不放大')
  assert.equal(p.wraps[2].animations.length, 0, '进入单屏直接显示，不带动效')
  assert.equal(p.storage.get(SS_KEY), 'single', '记住模式，下次打开沿用')

  p.win.innerHeight = 500
  p.resize()
  assert.match(p.style.textContent, /@media screen \{ \[data-anno-single\] \.device-wrap\[data-anno-cur\] \{ zoom: 0\.690; \} \}/, '窗口矮：(500 − 屏名在页面里的纵坐标 70 − 16) / 600 等比缩小，只作用于屏幕显示')
  p.win.innerHeight = 900

  p.at(300)
  p.click(p.next)
  assert.deepEqual(p.shown(), [4])
  assert.deepEqual(p.pos(), [0, 0], '换屏瞬间完成：页面当场停在这一屏顶部')
  assert.equal(p.rafs.size, 0, '不逐帧滚动')
  assert.equal(p.wraps[3].animations.length, 0, '换屏不带动效')
  p.press('ArrowLeft')
  assert.deepEqual(p.shown(), [3])
  assert.equal(p.wraps[2].animations.length, 0, '往前换同样不带动效')
  p.press('ArrowRight')
  p.press('ArrowRight')
  assert.deepEqual(p.shown(), [5])
  assert.equal(p.next.disabled, true, '到最后一屏「下一屏」变灰')
  assert.equal(p.prev.disabled, false)
  const e = p.press('ArrowRight')
  assert.deepEqual(p.shown(), [5], '到头不再换')
  assert.ok(e.defaultPrevented, '方向键的默认横向滚动被拦下')

  const input = p.wraps[4].appendChild(new NavEl('input'))
  assert.equal(p.press('ArrowLeft', input).defaultPrevented, false)
  assert.deepEqual(p.shown(), [5], '焦点在输入框里按方向键是在打字，不换屏')
  p.press('ArrowLeft', p.ctx.document.body, { metaKey: true })
  assert.deepEqual(p.shown(), [5], '带修饰键的方向键留给浏览器')

  for (let k = 0; k < 5; k += 1) p.click(p.prev)
  assert.deepEqual(p.shown(), [1])
  assert.equal(p.prev.disabled, true, '到第一屏「上一屏」变灰')
  assert.ok(p.wraps.every((w) => w.animations.length === 0), '一路换屏都没有动效')
})

test('单屏：目录项换屏、记步；1→4→2 后后退两次依次回到 4、1，前进再到 4；新跳转清空前进', () => {
  const p = bootSS()
  p.click(p.mode)
  assert.deepEqual(p.shown(), [1])
  p.click(p.btn)
  p.click(p.items()[3])
  assert.equal(p.list.hidden, true, '点完列表收起')
  assert.deepEqual(p.shown(), [4])
  p.click(p.btn)
  assert.deepEqual(p.current(), [4], '目录的当前屏是正在演示的那一屏')
  p.click(p.items()[1])
  assert.deepEqual(p.shown(), [2])
  assert.deepEqual(p.state(), ['后退到：订单详情', '灰'])
  p.click(p.back)
  assert.deepEqual(p.shown(), [4])
  p.click(p.back)
  assert.deepEqual(p.shown(), [1])
  assert.deepEqual(p.state(), ['灰', '前进到：订单详情'])
  p.click(p.fwd)
  assert.deepEqual(p.shown(), [4])
  p.click(p.next)
  assert.deepEqual(p.state(), ['后退到：订单详情', '灰'], '新的换屏清空前进记录')
  assert.equal(p.rafs.size, 0, '单屏换屏不滚页面动画')
})

test('单屏：Esc 或切换按钮回到分屏，页面停在刚才演示的那一屏；浮层、选元素、展开的目录与输入框里的 Esc 不退出；刷新后沿用上次模式', () => {
  const p = bootSS()
  p.click(p.mode)
  p.click(p.btn)
  p.click(p.items()[3])
  p.click(p.btn)
  p.press('Escape')
  assert.ok(p.single() && p.list.hidden, '目录展开时 Esc 先收目录')
  const pop = p.ctx.document.body.appendChild(new NavEl('div'))
  pop.className = 'anno-pop'
  p.press('Escape')
  assert.ok(p.single(), '有打开的批注浮层时 Esc 归浮层')
  pop.hidden = true
  p.root.setAttribute('data-anno-picking', '')
  p.press('Escape')
  assert.ok(p.single(), '选元素模式下 Esc 退出选元素')
  p.root.removeAttribute('data-anno-picking')
  p.press('Escape', p.wraps[3].appendChild(new NavEl('textarea')))
  assert.ok(p.single(), '焦点在输入框里不退出')

  p.press('Escape')
  assert.ok(!p.single(), 'Esc 回到分屏')
  assert.deepEqual(p.shown(), [], '屏上不留 data-anno-cur')
  assert.deepEqual(p.pos(), [0, 3000 + 60 - 50 - 12], '页面停在第 4 屏：屏名落在工具栏下方 12px')
  assert.equal(p.ctx.navNow(), 3)
  assert.equal(p.storage.has(SS_KEY), false, '回到分屏后不再记单屏')
  assert.equal(p.mode.textContent, '单屏')
  assert.ok(p.prev.hidden && p.next.hidden)

  // 后退记录在两种模式间沿用：单屏记的步没有滚动位置，分屏下回到那一屏的落点
  p.click(p.back)
  p.follow()
  assert.deepEqual(p.pos(), [0, 0], '后退到第 1 屏（单屏记的那一步）')

  const q = bootSS(SHOP, new Map([[SS_KEY, 'single']]))
  assert.ok(q.single(), '上次是单屏：打开即单屏')
  assert.deepEqual(q.shown(), [1])
  q.click(q.mode)
  assert.ok(!q.single(), '切换按钮同样回到分屏')
  assert.match(template, /@media screen \{\s*\[data-anno-single\]/, '单屏的版式只在屏幕显示下生效：打印恒按分屏')
})

test('data-goto：每屏、每个状态层与脚本运行时插入的同名按钮都能跳；分屏下平滑滚到目标屏并记一步，单屏下换屏；目标就是本屏时什么都不做', () => {
  const p = bootSS(['首页', '订单', '我的'])
  const a = p.goto(0, '我的')
  const layer = p.wraps[1].appendChild(new NavEl('div'))
  layer.className = 'status empty'
  const inLayer = p.goto(1, '我的', {}, layer)
  const icon = inLayer.appendChild(new NavEl('span'))
  const own = p.goto(2, '我的')

  p.click(a)
  assert.equal(p.rafs.size > 0, true, '分屏下平滑滚动')
  p.follow()
  assert.deepEqual(p.pos(), [0, 2000 + 60 - 50 - 12], '滚到「我的」屏，屏名落在工具栏下方')
  assert.deepEqual(p.state(), ['后退到：首页', '灰'], '记一步，来源屏是按钮所在的屏')
  assert.equal(p.ctx.histBack.length, 1)

  p.at(1000)
  p.click(icon) // 点到按钮里的图标
  p.follow()
  assert.deepEqual(p.pos(), [0, 1998], '状态层里的按钮（点在子元素上）同样能跳')
  assert.equal(p.ctx.histBack.length, 2)

  const late = p.goto(1, '我的') // 脚本运行时才插入的按钮
  p.at(1000)
  p.click(late)
  p.follow()
  assert.deepEqual(p.pos(), [0, 1998], '运行时插入的按钮也能跳')

  const n = p.ctx.histBack.length
  p.click(own)
  p.follow()
  assert.deepEqual([p.pos(), p.ctx.histBack.length], [[0, 1998], n], '在「我的」屏上点「我的」：不滚、不记')

  const ghost = p.goto(0, '不存在的屏')
  p.at(0)
  p.click(ghost)
  assert.equal(p.rafs.size, 0, '目标屏不存在时不跳（check 判 P0）')

  p.click(p.mode)
  assert.deepEqual(p.shown(), [1])
  p.click(a)
  assert.deepEqual(p.shown(), [3], '单屏下换到目标屏')
  assert.equal(p.wraps[2].animations.length, 0, '瞬间换屏，不带动效')
  p.click(own)
  assert.deepEqual(p.shown(), [3], '单屏下本屏的按钮同样什么都不做')
  p.click(p.back)
  p.click(p.next)
  p.click(inLayer)
  assert.deepEqual(p.shown(), [3], '第 2 屏状态层里的按钮在单屏下照样跳')
})

test('data-goto-state：跳屏同时把目标屏切到该状态，空串回默认态，屏注解区的状态按钮跟着标；原型脚本也处理 data-goto 时同一次点击只滑一次、只记一步', () => {
  const p = bootSS(['首页', '订单', '我的'])
  const scr = p.wraps[2].appendChild(new NavEl('div'))
  scr.className = 'screen state-loading'
  const acts = p.wraps[2].appendChild(new NavEl('div'))
  acts.className = 'screen-notes__acts'
  const stBtns = ['', 'state-empty'].map((v) => { const b = acts.appendChild(new NavEl('button')); b.setAttribute('data-state', v); return b })
  const toEmpty = p.goto(0, '我的', { 'data-goto-state': 'state-empty' })
  const toDefault = p.goto(1, '我的', { 'data-goto-state': '' })

  // 原型自己的脚本（实测原型 p10 的写法）：document 上冒泡阶段处理 [data-goto]，切状态后把目标屏平滑滚进视口
  const own = []
  p.ctx.document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-goto]')
    if (!g) return
    const wrap = p.wraps.find((w) => w.querySelector('.device-name').textContent === g.getAttribute('data-goto'))
    if (g.hasAttribute('data-goto-state')) p.win.setScreenState(wrap.querySelector('.screen'), g.getAttribute('data-goto-state'))
    own.push(g)
    p.intoView(wrap, { behavior: 'smooth', block: 'start', inline: 'center' })
  })

  p.click(toEmpty)
  const target = p.ctx.navAnim && p.ctx.navAnim.y
  p.follow()
  assert.equal(own.length, 1, '原型脚本照常运行（私有扩展照常生效）')
  assert.equal(scr.className, 'screen state-empty', '目标屏切到空态')
  assert.deepEqual(stBtns.map((b) => b.getAttribute('aria-pressed')), ['false', 'true'], '屏注解区的状态按钮跟着标')
  assert.equal(target, 1998, '只有框架这一次滑动：原型脚本把同一屏滚进视口的调用没有改掉落点')
  assert.deepEqual(p.pos(), [0, 1998])
  assert.equal(p.intoViews.length, 0, '没有落到原生 scrollIntoView')
  assert.equal(p.ctx.histBack.length, 1, '只记一步')

  // 本次点击结束（0ms 计时器跑过）后，同一屏的 scrollIntoView 照常接管
  p.at(0)
  p.intoView(p.wraps[2], { behavior: 'smooth' })
  assert.ok(p.ctx.navAnim, '点击之外的平滑滚动照常走框架动画')
  p.follow()

  p.at(1000)
  p.click(toDefault)
  p.follow()
  assert.equal(scr.className, 'screen', 'data-goto-state="" 回默认态')
  assert.deepEqual(stBtns.map((b) => b.getAttribute('aria-pressed')), ['true', 'false'])

  p.click(p.mode)
  p.click(p.back) // 第 2 屏
  const steps = p.ctx.histBack.length
  p.click(toDefault)
  assert.deepEqual(p.shown(), [3], '单屏下同一次点击只换一次屏')
  assert.equal(p.ctx.histBack.length, steps + 1, '只记一步')
  assert.equal(p.rafs.size, 0, '单屏下不滑动')
})

test('单屏下识别旧写法的脚本跳屏：scrollIntoView（任何 behavior）与页内锚点的目标在另一屏时换屏，在本屏时照常滚动；按像素坐标的 scrollTo 不换屏', () => {
  const p = bootSS()
  const far = p.wraps[3].appendChild(new NavEl('div'))
  far.setAttribute('id', 'x')
  p.click(p.mode)
  p.intoView(far, {})
  assert.deepEqual(p.shown(), [4], 'scrollIntoView 到另一屏的元素：换到那一屏')
  assert.deepEqual(p.state(), ['后退到：登录', '灰'], '记一步')
  assert.equal(p.intoViews.length, 0)
  p.click(p.back)

  const link = p.wraps[0].appendChild(new NavEl('a'))
  link.setAttribute('href', '#x')
  const inner = link.appendChild(new NavEl('span'))
  const e = p.click(inner)
  assert.deepEqual(p.shown(), [4], '页内锚点的目标在另一屏：换屏')
  assert.ok(e.defaultPrevented, '拦下浏览器自己的锚点跳转')

  const here = p.wraps[3].appendChild(new NavEl('div'))
  here.setAttribute('id', 'y')
  here.rect = { top: 1200, bottom: 1300, left: 0, right: 100, width: 100, height: 100 }
  const local = p.wraps[3].appendChild(new NavEl('a'))
  local.setAttribute('href', '#y')
  const e2 = p.click(local)
  assert.deepEqual([p.shown(), e2.defaultPrevented], [[4], false], '目标在本屏：交给浏览器照常滚动')
  p.intoView(here, {})
  assert.deepEqual([p.shown(), p.intoViews.length], [[4], 1], '本屏元素的 scrollIntoView 照常（behavior 缺省交给原生）')
  p.intoView(here, { behavior: 'smooth' })
  assert.ok(p.ctx.navAnim, '本屏元素的平滑 scrollIntoView 照常走框架动画')
  p.follow()
  p.win.scrollTo({ top: 3000, behavior: 'smooth' })
  p.follow()
  assert.deepEqual(p.shown(), [4], '按像素坐标的 scrollTo 不识别为换屏')
})

test('单屏不进原型文件：保存与副本前去掉根元素的 data-anno-single 与屏上的 data-anno-cur', () => {
  const ser = cut(template, 'function serialize(', '\n    function ')
  assert.match(ser, /clone\.removeAttribute\("data-anno-single"\)/)
  assert.match(ser, /querySelectorAll\("\[data-anno-cur\]"\)[^\n]*removeAttribute\("data-anno-cur"\)/)
  assert.match(navSrc, /setAttribute\("data-anno-single", ""\)/, '单屏用的属性名与 serialize() 去掉的是同一个')
  assert.match(navSrc, /setAttribute\("data-anno-cur", ""\)/)
  // 框架 JS 只给运行时节点（data-anno-rt）与这两个属性写单屏状态：不往原型元素上加 class 或行内样式
  assert.doesNotMatch(navSrc, /classList\.add\("anno-|\.style\.zoom/)
})

test('单屏缩放按当前屏屏名在页面里的实际纵坐标算可用高度，不依赖页头是否收起；设计说明面板开合时重算', () => {
  const p = bootSS()
  p.click(p.mode)
  p.win.innerHeight = 500
  // 页头标题照常显示时屏名更靠下：(500 − 200 − 16) / 600
  p.place(p.ctx.ssCur, 200)
  p.resize()
  assert.match(p.style.textContent, /zoom: 0\.473;/)
  p.place(p.ctx.ssCur, 70)
  p.resize()
  assert.match(p.style.textContent, /zoom: 0\.690;/)
  p.win.innerHeight = 900
  p.resize()
  assert.equal(p.style.textContent, '', '放得下就不缩放')
  // 设计说明面板在页面流里、开合会推动屏名：工具栏上的开合处理要重算缩放
  assert.match(cut(template, 'act === "notes"', 'act === "copy"'), /ssFit\(\)/)
})

test('选元素模式下点页内锚点或 data-goto 都不跳屏（单屏、分屏）：这次点击是选批注对象', () => {
  const p = bootSS()
  const far = p.wraps[3].appendChild(new NavEl('div'))
  far.setAttribute('id', 'x')
  const link = p.wraps[0].appendChild(new NavEl('a'))
  link.setAttribute('href', '#x')
  const go = p.goto(0, '订单详情')
  p.root.setAttribute('data-anno-picking', '')
  p.click(go)
  assert.equal(p.rafs.size, 0, '分屏下选元素模式点 data-goto 不滚')
  p.root.removeAttribute('data-anno-picking')
  p.click(p.mode)
  p.root.setAttribute('data-anno-picking', '')
  const e = p.click(link)
  assert.deepEqual([p.shown(), e.defaultPrevented], [[1], false], '单屏选元素模式点锚点不换屏')
  p.click(go)
  assert.deepEqual(p.shown(), [1], '单屏选元素模式点 data-goto 不换屏')
  assert.deepEqual(p.depth(), [0, 0])
  p.root.removeAttribute('data-anno-picking')
  p.click(go)
  assert.deepEqual(p.shown(), [4], '退出选元素模式后照常跳（探针：用例本身没失效）')
})

test('data-goto：停在本屏偏下处点指向本屏的按钮，不滚、不记、不切状态', () => {
  const p = bootSS(['首页', '订单', '我的'])
  const scr = p.wraps[2].appendChild(new NavEl('div'))
  scr.className = 'screen'
  const self = p.goto(2, '我的', { 'data-goto-state': 'state-empty' })
  p.at(2400)
  const before = p.scrolls.length
  p.click(self)
  p.follow()
  assert.deepEqual([p.pos(), p.scrolls.length - before, p.depth(), scr.className], [[0, 2400], 0, [0, 0], 'screen'])
})

test('data-goto：一行排多屏时，记下的来源屏是按钮所在的屏，不是阅读线所在的那一屏', () => {
  const p = bootSS(['甲', '乙', '丙'])
  // 甲、乙同一行（乙在右），丙在下一行；阅读线所在屏是同一行最左的甲
  p.at = (y) => { p.win.pageYOffset = y; p.place(0, 60 - y, 0); p.place(1, 60 - y, 500); p.place(2, 1060 - y, 0) }
  p.at(0)
  assert.equal(p.ctx.navNow(), 0)
  p.click(p.goto(1, '丙'))
  p.follow()
  assert.deepEqual(p.state(), ['后退到：乙', '灰'])
})

test('data-goto 写在链接上：目标屏存在时拦下浏览器的默认跳转，不存在时当普通链接', () => {
  const p = bootSS()
  const a = p.wraps[0].appendChild(new NavEl('a'))
  a.setAttribute('href', 'detail.html')
  a.setAttribute('data-goto', '订单详情')
  const inner = a.appendChild(new NavEl('span'))
  assert.equal(p.click(inner).defaultPrevented, true)
  p.follow()
  assert.equal(p.ctx.navNow(), 3)
  const self = p.wraps[3].appendChild(new NavEl('a'))
  self.setAttribute('href', '#top')
  self.setAttribute('data-goto', '订单详情')
  assert.equal(p.click(self).defaultPrevented, true, '指向本屏也不让浏览器跳')
  const ghost = p.wraps[3].appendChild(new NavEl('a'))
  ghost.setAttribute('href', 'x.html')
  ghost.setAttribute('data-goto', '没有这屏')
  assert.equal(p.click(ghost).defaultPrevented, false)
})

test('单屏方向键：原型自己处理过的按键、内部滚动区里、目录展开时都不换屏', () => {
  const p = bootSS()
  p.click(p.mode)
  const slider = p.wraps[0].appendChild(new NavEl('div'))
  slider.addEventListener('keydown', (e) => e.preventDefault())
  p.press('ArrowRight', slider)
  assert.deepEqual(p.shown(), [1], '原型在元素上拦下了默认动作（如轮播用方向键翻页）')
  const box = p.wraps[0].appendChild(new NavEl('div'))
  Object.assign(box, { overflow: 'auto', scrollHeight: 800, clientHeight: 200 })
  const row = box.appendChild(new NavEl('button'))
  assert.equal(p.press('ArrowRight', row).defaultPrevented, false)
  assert.deepEqual(p.shown(), [1], '焦点在内容溢出的滚动区里：方向键滚的是那一块')
  p.click(p.btn)
  p.press('ArrowRight')
  assert.deepEqual(p.shown(), [1], '目录展开时不换屏')
  p.click(p.btn)
  p.press('ArrowRight')
  assert.deepEqual(p.shown(), [2], '探针：其余情况照常换屏')
})

test('单屏后退 / 前进：栈顶的步就是当前屏时跳过它，不空转', () => {
  const p = bootSS()
  p.at(1000) // 第 2 屏
  p.click(p.goto(1, '订单详情'))
  p.follow()
  p.click(p.goto(3, '订单列表'))
  p.follow() // 后退栈：[第 2 屏, 第 4 屏]
  p.at(3000) // 自己滚回第 4 屏（不记步）
  p.click(p.mode)
  assert.deepEqual(p.shown(), [4])
  assert.deepEqual(p.state(), ['后退到：工作台首页', '灰'], '提示同样跳过就是当前屏的步，不写「后退到：订单详情」')
  p.click(p.back)
  assert.deepEqual(p.shown(), [2], '栈顶记的是第 4 屏（当前屏），跳过它直接回第 2 屏')

  // 后退栈里只剩就是当前屏的步：按钮变灰；点了也不动，丢掉后照样重画
  const q = bootSS()
  q.at(3000)
  q.click(q.goto(3, '登录'))
  q.follow() // 后退栈：[第 4 屏]
  q.at(3000)
  q.click(q.mode)
  assert.deepEqual(q.state(), ['灰', '灰'])
  q.ctx.histBack.push({ screen: 3 }) // 绕过变灰（键盘或脚本触发）也不空转
  q.back.disabled = false
  q.click(q.back)
  assert.deepEqual([q.shown(), q.ctx.histBack.length, q.state()], [[4], 0, ['灰', '灰']])

  // 同样只剩就是当前屏的步时按 Esc 回分屏：那一步记着点击前的滚动位置，分屏下可以退回去，按钮要当场重画成可用
  const s = bootSS()
  s.at(3000)
  s.click(s.goto(3, '登录'))
  s.follow() // 后退栈：[第 4 屏]
  s.at(3000)
  s.click(s.mode)
  assert.deepEqual(s.state(), ['灰', '灰'])
  s.press('Escape')
  assert.deepEqual(s.state(), ['后退到：' + SHOP[3], '灰'], '回分屏后后退按钮可用')
})

test('单屏下另一屏内部滚动区里的元素被脚本 scrollIntoView（定时滚聊天到底之类）不换屏；整页上的照常换', () => {
  const p = bootSS()
  p.click(p.mode)
  const chat = p.wraps[3].appendChild(new NavEl('div'))
  chat.overflow = 'auto' // 别的屏 display: none，量不出溢出，只看样式
  const last = chat.appendChild(new NavEl('p'))
  p.intoView(last, { block: 'end' })
  assert.deepEqual([p.shown(), p.depth()], [[1], [0, 0]])
  p.intoView(p.wraps[3], { behavior: 'smooth' })
  assert.deepEqual(p.shown(), [4], '探针：整页上的目标照常换屏')
  // 只查目标屏以内：屏外的画布容器写了 overflow-x: auto 不算内部滚动区
  p.ctx.CANVAS.overflow = 'auto'
  const title = p.wraps[1].appendChild(new NavEl('h2'))
  p.intoView(title, {})
  assert.deepEqual(p.shown(), [2])
})

test('gotoScreen(屏名, 状态?)：脚本里没法用点击表达的跳屏，行为同 data-goto——分屏滑到目标屏并记一步，单屏换屏，可切状态；屏名不存在或屏不足两屏返回 false', () => {
  assert.equal(bootSS(['只有一屏']).win.gotoScreen('只有一屏'), false)
  const p = bootSS(['首页', '订单', '我的'])
  const scr = p.wraps[2].appendChild(new NavEl('div'))
  scr.className = 'screen'
  assert.equal(p.win.gotoScreen('没有这屏'), false)
  assert.equal(p.win.gotoScreen('我的', 'state-success'), true)
  p.follow()
  assert.deepEqual([p.pos(), p.state(), scr.className], [[0, 1998], ['后退到：首页', '灰'], 'screen state-success'])
  assert.equal(p.win.gotoScreen('我的'), true, '目标就是当前屏：返回 true，不动')
  assert.equal(p.ctx.histBack.length, 1)
  p.win.gotoScreen('首页', null)
  p.follow()
  p.win.gotoScreen('我的', null)
  p.follow()
  assert.equal(scr.className, 'screen state-success', 'state 为 null 时不切状态，class 里不出现 "null"')
  p.click(p.mode)
  p.win.gotoScreen('订单', '')
  assert.deepEqual([p.shown(), p.ctx.histBack.length], [[2], 4])
})

// 单屏版式靠 anno.css 的选择器实现，假 DOM 不跑 CSS：这里从 anno.css 取出「画布里不属于当前屏的内容不显示」那条规则，
// 用一个只认它用到的几种写法（[属性]、[属性] *、:has([属性])）的小匹配器在假 DOM 上求值；规则里出现别的写法时当场红，
// 要先把匹配器补上。局限：不验证浏览器的层叠与 :has 支持，目视仍交拍板人。
function singleHideRule() {
  const css = read(prdRoot, 'assets', 'templates', 'ui-prototype-framework', 'anno.css')
  const screen = cut(css, '@media screen {', '\n    }')
  const m = /\[data-anno-single\] \[data-anno-canvas\] :not\(([^)]*\)[^)]*)\),[^{]*\{ display: none !important; \}/.exec(screen)
  assert.ok(m, '单屏规则 MUST 写在 @media screen 里，以 [data-anno-single] 开头、作用于画布 [data-anno-canvas] 的后代')
  // 同一条规则的另一组选择器作用于 .devices（没有画布标记的旧原型）：两组只在作用对象上不同，:not(...) 的参数 MUST 逐字相同
  const d = /\[data-anno-single\] \.devices :not\(([^)]*\)[^)]*)\)\s*\{ display: none !important; \}/.exec(screen)
  assert.ok(d, '单屏隐藏规则 MUST 同时作用于 .devices 的后代')
  assert.equal(d[1], m[1], '[data-anno-canvas] 与 .devices 两组的 :not(...) 参数 MUST 逐字相同')
  const keep = m[1].split(/,\s*/).map((s) => {
    let x
    if ((x = /^\[([\w-]+)\]$/.exec(s))) return (el) => el.hasAttribute(x[1])
    if ((x = /^\[([\w-]+)\] \*$/.exec(s))) return (el) => { for (let n = el.parentNode; n; n = n.parentNode) if (n.hasAttribute && n.hasAttribute(x[1])) return true; return false }
    if ((x = /^:has\(\[([\w-]+)\]\)$/.exec(s))) return (el) => el.all().some((d) => d.hasAttribute(x[1]))
    assert.fail('匹配器不认识的写法：' + s)
  })
  return (root, canvas, el) => root.hasAttribute('data-anno-single') && el !== canvas && canvas.contains(el) && !keep.some((k) => k(el))
}

test('单屏下画布里只显示当前屏：非屏说明区块、别的屏、包着别的屏的分组容器都不显示，当前屏的祖先与框架运行时节点不藏；分屏照旧', () => {
  const p = bootSS(['甲', '乙', '丙', '丁'])
  const canvas = p.ctx.CANVAS
  // 画布：说明区块 + 分组容器（甲、乙）+ 分组容器（丙）+ 丁
  const intro = new NavEl('section')
  intro.className = 'r3-intro'
  const card = intro.appendChild(new NavEl('div'))
  const g1 = new NavEl('div')
  const g2 = new NavEl('div')
  const heading = g1.appendChild(new NavEl('h3'))
  const [w0, w1, w2, w3] = p.wraps
  canvas.children = []
  for (const c of [intro, g1, g2, w3]) canvas.appendChild(c)
  g1.appendChild(w0); g1.appendChild(w1); g2.appendChild(w2)
  const pin = g1.appendChild(new NavEl('button'))
  pin.setAttribute('data-anno-rt', '')
  const inCur = w1.appendChild(new NavEl('button'))
  const hidden = singleHideRule()
  const hid = (el) => hidden(p.root, canvas, el)

  assert.deepEqual([intro, g1, w0, w1, w3].map(hid), [false, false, false, false, false], '分屏下一切照旧')
  p.click(p.mode)
  p.click(p.next) // 乙，在分组容器 g1 里
  assert.deepEqual(p.shown(), [2])
  const view = { 说明区块: intro, 说明卡片: card, 分组标题: heading, 甲: w0, 丙的分组: g2, 丙: w2, 丁: w3, 乙的分组: g1, 乙: w1, 乙里的按钮: inCur, 图钉: pin }
  assert.deepEqual(Object.fromEntries(Object.entries(view).map(([k, el]) => [k, hid(el)])),
    { 说明区块: true, 说明卡片: true, 分组标题: true, 甲: true, 丙的分组: true, 丙: true, 丁: true, 乙的分组: false, 乙: false, 乙里的按钮: false, 图钉: false })
  p.press('Escape')
  assert.equal(hid(intro), false, '回到分屏后说明区块照常显示')
  // 当前屏的祖先改成单列块、不再横排挤压它；当前屏水平居中
  const css = read(prdRoot, 'assets', 'templates', 'ui-prototype-framework', 'anno.css')
  assert.match(css, /\[data-anno-single\] \[data-anno-canvas\] :has\(\[data-anno-cur\]\)[^{]*\{\s*display: block !important;/)
  assert.match(css, /\[data-anno-single\] \.device-wrap\[data-anno-cur\] \{ margin-left: auto !important; margin-right: auto !important; \}/)
  // 兜底：浏览器不认 :has 时上面那条整组失效；别的屏仍由一条不含 :has、独占一行的规则藏住
  const screen = cut(css, '@media screen {', '\n    }')
  assert.ok(screen.split('\n').some((l) => l.trim() === '[data-anno-single] .device-wrap:not([data-anno-cur]) { display: none !important; }'),
    '「别的屏不显示」MUST 有一条不依赖 :has、不与 :has 规则同列的单独规则')
})

test('单屏下页头的原型标题与副标题收起，只作用于屏幕显示；分屏不受影响', () => {
  const template = read(prdRoot, 'assets', 'templates', 'ui-prototype.html')
  const head = cut(template, '<header class="prototype-meta">', '</header>')
  assert.ok(head.includes('id="proto-title"') && head.includes('id="proto-subtitle"'), '标题与副标题都在页头 .prototype-meta 里')
  const css = read(prdRoot, 'assets', 'templates', 'ui-prototype-framework', 'anno.css')
  const screen = cut(css, '@media screen {', '\n    }')
  assert.match(screen, /\[data-anno-single\] \.prototype-meta \{ display: none !important; \}/, '单屏下页头收起，写在 @media screen 里（打印恒按分屏）')
  assert.equal(css.split('.prototype-meta').length - 1, 1, '只有单屏这一条规则碰页头：分屏照常显示')
})

// ---------------------------------------------------------------------------
// 未填批注人姓名时的醒目提醒（真跑整段 anno.js，覆盖 AC-001 ~ AC-007）
// spec：docs/spec/2026-12-17-原型未填批注人姓名醒目提醒-lean-change-spec.md
// ---------------------------------------------------------------------------

function bootReminderPage({ protocol = 'file:', storage = {}, initialData = null, routes = () => ({ status: 404 }) } = {}) {
  const ls = new Map(Object.entries(storage))
  const timers = new Map()
  const fetchLog = []
  let nextTimer = 1
  let now = 0
  let activeElement = null

  class DomEl {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase()
      this.localName = tag.toLowerCase()
      this.nodeType = 1
      this.parentElement = null
      this.children = []
      this.attrs = new Map()
      this.listeners = { capture: new Map(), bubble: new Map() }
      this.onclick = null
      this.value = ''
      this._textContent = ''
      this.placeholder = ''
      this._innerHTML = ''
      this.offsetWidth = 120
      this.offsetHeight = 32
      this.style = {
        _props: new Map(),
        setProperty(k, v) { this._props.set(k, v) },
        getPropertyValue(k) { return this._props.get(k) || '' },
      }
      this.classList = {
        add: (...cs) => {
          const cur = new Set((this.className || '').split(/\s+/).filter(Boolean))
          cs.forEach((c) => cur.add(c))
          this.className = [...cur].join(' ')
        },
        remove: (...cs) => {
          const cur = new Set((this.className || '').split(/\s+/).filter(Boolean))
          cs.forEach((c) => cur.delete(c))
          this.className = [...cur].join(' ')
        },
        toggle: (c, force) => {
          const cur = new Set((this.className || '').split(/\s+/).filter(Boolean))
          const on = force === undefined ? !cur.has(c) : !!force
          if (on) cur.add(c); else cur.delete(c)
          this.className = [...cur].join(' ')
        },
        contains: (c) => (this.className || '').split(/\s+/).includes(c),
      }
    }
    get hidden() { return this.attrs.has('hidden') }
    set hidden(v) { if (v) this.attrs.set('hidden', ''); else this.attrs.delete('hidden') }
    get className() { return this.attrs.get('class') || '' }
    set className(v) { if (v) this.attrs.set('class', String(v)); else this.attrs.delete('class') }
    get id() { return this.attrs.get('id') || '' }
    set id(v) { this.attrs.set('id', String(v)) }
    get attributes() { return [...this.attrs.entries()].map(([name, value]) => ({ name, value })) }
    get firstChild() { return this.children[0] || null }
    get textContent() {
      return this.children.length ? this.children.map((c) => c.textContent).join('') : this._textContent
    }
    set textContent(v) {
      this._textContent = String(v)
      this.children = []
    }
    get innerHTML() { return this._innerHTML }
    set innerHTML(html) {
      this._innerHTML = String(html)
      this._textContent = ''
      this.children = []
      parseInto(this, this._innerHTML)
    }
    get outerHTML() {
      const attrs = [...this.attrs.entries()].map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${v}"`)).join('')
      const inner = this.children.length ? this.children.map((c) => c.outerHTML).join('') : this.textContent
      return `<${this.localName}${attrs}>${inner}</${this.localName}>`
    }
    setAttribute(k, v) { this.attrs.set(String(k), String(v)) }
    getAttribute(k) { return this.attrs.has(String(k)) ? this.attrs.get(String(k)) : null }
    hasAttribute(k) { return this.attrs.has(String(k)) }
    removeAttribute(k) { this.attrs.delete(String(k)) }
    appendChild(child) {
      if (child.parentElement) child.remove()
      child.parentElement = this
      this.children.push(child)
      return child
    }
    insertBefore(child, ref) {
      if (child.parentElement) child.remove()
      child.parentElement = this
      const i = ref ? this.children.indexOf(ref) : -1
      if (i >= 0) this.children.splice(i, 0, child)
      else this.children.push(child)
      return child
    }
    remove() {
      if (!this.parentElement) return
      const i = this.parentElement.children.indexOf(this)
      if (i >= 0) this.parentElement.children.splice(i, 1)
      this.parentElement = null
    }
    focus() { activeElement = this }
    blur() { if (activeElement === this) activeElement = null; this.dispatch('change') }
    getBoundingClientRect() { return { left: 800, right: 930, top: 8, bottom: 40, width: 130, height: 32 } }
    addEventListener(type, fn, cap) {
      const bag = cap ? this.listeners.capture : this.listeners.bubble
      if (!bag.has(type)) bag.set(type, [])
      bag.get(type).push(fn)
    }
    matches(sel) {
      return sel.split(',').map((s) => s.trim()).filter(Boolean).some((part) => {
        if (part.startsWith(':scope > ')) part = part.slice(9).trim()
        const segs = part.split(/\s+/)
        if (segs.length > 1) {
          if (!this.matches(segs[segs.length - 1])) return false
          let cur = this.parentElement
          while (cur) {
            if (cur.matches(segs.slice(0, -1).join(' '))) return true
            cur = cur.parentElement
          }
          return false
        }
        const mTag = part.match(/^[a-zA-Z][\w-]*/)
        if (mTag && this.localName !== mTag[0].toLowerCase()) return false
        for (const m of part.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
          if (this.id !== m[1]) return false
        }
        for (const m of part.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
          if (!this.classList.contains(m[1])) return false
        }
        for (const m of part.matchAll(/\[([^\]=~^]+)(?:([~^]?=)"([^"]*)")?\]/g)) {
          const [, k, op, val] = m
          if (!op) { if (!this.hasAttribute(k)) return false }
          else if (op === '=') { if (this.getAttribute(k) !== val) return false }
          else if (op === '~=') { if (!(this.getAttribute(k) || '').split(/\s+/).includes(val)) return false }
          else if (op === '^=') { if (!(this.getAttribute(k) || '').startsWith(val)) return false }
        }
        return true
      })
    }
    closest(sel) {
      for (let n = this; n; n = n.parentElement) if (n.matches(sel)) return n
      return null
    }
    querySelectorAll(sel) {
      const out = []
      const direct = sel.startsWith(':scope > ')
      const sub = direct ? sel.slice(9).trim() : sel
      const walk = (node) => {
        for (const c of node.children) {
          if (c.matches(sub)) out.push(c)
          if (!direct) walk(c)
        }
      }
      walk(this)
      return out
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null }
    cloneNode(deep) {
      const c = new DomEl(this.localName)
      this.attrs.forEach((v, k) => c.attrs.set(k, v))
      c._textContent = this._textContent
      c.value = this.value
      if (deep) this.children.forEach((ch) => c.appendChild(ch.cloneNode(true)))
      return c
    }
    dispatch(type, extra = {}) {
      const path = []
      for (let n = this; n; n = n.parentElement) path.unshift(n)
      const ev = {
        type, target: this, stopped: false, defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true },
        stopPropagation() { this.stopped = true },
        ...extra,
      }
      for (const n of path) {
        for (const fn of (n.listeners.capture.get(type) || [])) fn.call(n, ev)
        if (ev.stopped) return ev
      }
      for (let i = path.length - 1; i >= 0; i -= 1) {
        const n = path[i]
        if (type === 'click' && typeof n.onclick === 'function') n.onclick.call(n, ev)
        for (const fn of (n.listeners.bubble.get(type) || [])) fn.call(n, ev)
        if (ev.stopped) return ev
      }
      return ev
    }
  }

  function parseInto(root, html) {
    const voidTags = new Set(['input', 'br', 'hr', 'img', 'meta', 'link', 'use'])
    const stack = [root]
    const re = /<\/([a-zA-Z0-9-]+)>|<([a-zA-Z0-9-]+)((?:\s+[^<>]*?)?)(\/?)>/g
    let last = 0
    let m
    while ((m = re.exec(html))) {
      const cur = stack[stack.length - 1]
      if (m.index > last) cur._textContent += html.slice(last, m.index)
      last = re.lastIndex
      if (m[1]) {
        if (stack.length > 1) stack.pop()
      } else {
        const tag = m[2].toLowerCase()
        const rawAttrs = m[3] || ''
        const selfClose = !!m[4] || voidTags.has(tag)
        const el = new DomEl(tag)
        for (const a of rawAttrs.matchAll(/([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) {
          el.setAttribute(a[1], a[2] ?? a[3] ?? '')
        }
        cur.appendChild(el)
        if (!selfClose) stack.push(el)
      }
    }
    if (last < html.length) stack[stack.length - 1]._textContent += html.slice(last)
  }

  const docEl = new DomEl('html')
  const head = docEl.appendChild(new DomEl('head'))
  const body = docEl.appendChild(new DomEl('body'))
  const canvas = body.appendChild(new DomEl('div'))
  canvas.className = 'devices'
  canvas.setAttribute('data-anno-canvas', '')
  const wrap = canvas.appendChild(new DomEl('div'))
  wrap.className = 'device-wrap'
  const devName = wrap.appendChild(new DomEl('div'))
  devName.className = 'device-name'
  devName.textContent = '首页'
  const screen = wrap.appendChild(new DomEl('div'))
  screen.className = 'screen'
  const noteHost = screen.appendChild(new DomEl('button'))
  noteHost.textContent = '提交订单'
  noteHost.setAttribute('data-anno', '点此提交')
  noteHost.setAttribute('data-anno-kind', 'question')
  const userHost = screen.appendChild(new DomEl('button'))
  userHost.textContent = '取消'
  userHost.setAttribute('data-anno-user', 'u1')
  const plainHost = screen.appendChild(new DomEl('button'))
  plainHost.textContent = '新建批注目标'
  const bizSubmit = screen.appendChild(new DomEl('button'))
  bizSubmit.textContent = '原型业务提交按钮'
  bizSubmit.setAttribute('data-submit', '')
  const slot = body.appendChild(new DomEl('script'))
  slot.id = 'anno-data'
  slot.setAttribute('type', 'application/json')
  slot.textContent = JSON.stringify(initialData || dataShape({
    people: [{ id: 'p1', name: '王工', prefix: '王', clients: ['11111111'], next: 2 }],
    items: [{ id: 'u1', uid: '11111111-1', mark: '王1', screen: '首页', tag: 'button', label: '取消', text: '颜色太浅', at: NOW_ISO, from: { person: 'p1', client: '11111111' }, thread: [] }],
  }))
  const blankArea = body.appendChild(new DomEl('div'))
  blankArea.className = 'stage-blank'

  const doc = {
    documentElement: docEl,
    head,
    body,
    visibilityState: 'visible',
    getElementById: (id) => docEl.querySelector('#' + id),
    querySelector: (sel) => docEl.querySelector(sel),
    querySelectorAll: (sel) => docEl.querySelectorAll(sel),
    createElement: (tag) => new DomEl(tag),
    addEventListener: (t, f, cap) => docEl.addEventListener(t, f, cap),
  }
  const win = {
    localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
    addEventListener: () => {},
    setTimeout: (f, ms) => { const id = nextTimer++; timers.set(id, { f, due: now + ms }); return id },
    clearTimeout: (id) => { timers.delete(id) },
    setInterval: () => 0,
    crypto: globalThis.crypto,
    innerWidth: 1200,
    innerHeight: 800,
    getComputedStyle: () => ({ position: 'static' }),
  }
  const fetch = (url, opts = {}) => {
    const req = { url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null }
    fetchLog.push(req)
    const r = routes(req, fetchLog)
    return Promise.resolve({ status: r.status, ok: r.status >= 200 && r.status < 300, json: () => Promise.resolve(r.body) })
  }
  class FakeBlob { constructor(parts, o) { this.parts = parts; this.type = o && o.type } }

  vm.runInNewContext(pageSrc, {
    window: win, document: doc, location: { pathname: '/b.html', protocol },
    fetch, navigator: { sendBeacon: () => true }, Blob: FakeBlob, URL: { createObjectURL: () => '', revokeObjectURL: () => {} },
    TextEncoder, Uint32Array, AbortController, Promise, JSON, Math, Date, Array, Object, String, Number, RegExp, Error,
    parseInt, parseFloat, encodeURIComponent, decodeURIComponent,
  })

  const tick = (ms) => {
    const target = now + ms
    while (true) {
      let pick = null
      for (const [id, t] of timers.entries()) if (t.due <= target && (!pick || t.due < pick.t.due)) pick = { id, t }
      if (!pick) break
      now = pick.t.due
      timers.delete(pick.id)
      pick.t.f()
    }
    now = target
  }

  return {
    docEl, body, slot, noteHost, userHost, plainHost, bizSubmit, blankArea, fetchLog, tick,
    bar: () => body.querySelector('.anno-bar'),
    nameInput: () => body.querySelector('.anno-name'),
    nameTip: () => body.querySelector('.anno-name-tip'),
    tip: () => body.querySelector('.anno-pop--tip'),
    pop: () => body.querySelectorAll('.anno-pop').find((n) => !n.classList.contains('anno-pop--tip')),
    focused: () => activeElement,
    data: () => JSON.parse(slot.textContent),
    pressEsc: () => docEl.dispatch('keydown', { key: 'Escape' }),
    flush: async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)) },
  }
}

test('未填名字提醒（AC-001~003）：顶栏常驻待填态、点加注释弹独立警示气泡不被图钉 hover 冲掉、定时重入与多途径收起', () => {
  const p = bootReminderPage()
  // AC-001：初始未填名带 data-anno-empty
  assert.equal(p.nameInput().hasAttribute('data-anno-empty'), true, '初始未填名字时顶栏姓名框 MUST 带待填警示态')
  assert.equal(p.nameTip().hidden, true, '初始未触发时警示气泡隐藏')

  // AC-002：点「＋加注释」不进拾取、弹独立警示气泡、输入框聚焦并高亮抖动
  p.bar().querySelector('[data-act="pick"]').dispatch('click')
  assert.equal(p.docEl.hasAttribute('data-anno-picking'), false, '未填名字不得进入拾取模式')
  assert.equal(p.nameTip().hidden, false, '独立警示气泡 MUST 显示')
  assert.equal(p.tip().hidden, true, '不得复用普通悬浮 tip')
  assert.equal(p.focused(), p.nameInput(), '焦点 MUST 移至顶栏姓名输入框')
  assert.equal(p.nameInput().hasAttribute('data-anno-alert'), true, '姓名框 MUST 带强调态')

  // 鼠标滑过图钉触发普通 tip，不冲掉独立 nameTip
  const pin = p.noteHost.querySelector('.anno-pin')
  pin.dispatch('mouseover')
  assert.equal(p.tip().hidden, false, '图钉普通悬浮提示正常显示')
  assert.equal(p.nameTip().hidden, false, '滑过图钉 MUST NOT 冲掉顶部姓名警示气泡')
  pin.dispatch('mouseout')
  assert.equal(p.tip().hidden, true)
  assert.equal(p.nameTip().hidden, false, '离开图钉后顶部姓名警示气泡仍保持可见')

  // AC-003：连续触发重置 6 秒计时
  p.tick(4000)
  assert.equal(p.nameTip().hidden, false, '未满 6 秒不收起')
  p.bar().querySelector('[data-act="pick"]').dispatch('click')
  p.tick(3000)
  assert.equal(p.nameTip().hidden, false, '重入后重新计满 6 秒，旧定时器 MUST 被取消')
  p.tick(3000)
  assert.equal(p.nameTip().hidden, true, '重入满 6 秒后自动收起')

  // Esc 收起
  p.bar().querySelector('[data-act="pick"]').dispatch('click')
  assert.equal(p.nameTip().hidden, false)
  p.pressEsc()
  assert.equal(p.nameTip().hidden, true, '按 Esc 立即收起警示气泡')
  assert.equal(p.nameInput().hasAttribute('data-anno-alert'), false, '按 Esc 同步清除强调态')

  // 点击空白处、图钉与原型业务区的 [data-submit] 按钮均立即收起警示气泡与强调态
  p.bar().querySelector('[data-act="pick"]').dispatch('click')
  assert.equal(p.nameTip().hidden, false)
  p.blankArea.dispatch('click')
  assert.equal(p.nameTip().hidden, true, '点击空白处立即收起警示气泡')

  p.bar().querySelector('[data-act="pick"]').dispatch('click')
  assert.equal(p.nameTip().hidden, false)
  p.noteHost.querySelector('.anno-pin').dispatch('click')
  assert.equal(p.nameTip().hidden, true, '点击图钉打开说明弹窗时 MUST 立即收起顶部警示气泡')
  assert.equal(p.nameInput().hasAttribute('data-anno-alert'), false, '点击图钉同步清除顶栏强调态')

  p.bar().querySelector('[data-act="pick"]').dispatch('click')
  assert.equal(p.nameTip().hidden, false)
  p.bizSubmit.dispatch('click')
  assert.equal(p.nameTip().hidden, true, '点击原型业务区带 data-submit 的按钮 MUST 收起警示气泡，不误判为弹窗提交按钮')

  // 填完合法名字后待填态与气泡一并清除
  p.bar().querySelector('[data-act="pick"]').dispatch('click')
  p.nameInput().value = '张三'
  p.nameInput().dispatch('change')
  assert.equal(p.nameInput().hasAttribute('data-anno-empty'), false, '填完合法名字后移除待填警示态')
  assert.equal(p.nameTip().hidden, true, '填完合法名字后立即隐藏警示气泡')
})

test('未填名字提醒（AC-004~006）：弹窗就地警示条文案、去填写不丢草稿、弱化提交按钮点击提醒与顺手确认、重名/非法拦截', async () => {
  const p = bootReminderPage()

  // 1) 点开 AI 说明气泡：就地显示警示条且不强行抢焦点到顶栏
  p.noteHost.querySelector('.anno-pin').dispatch('click')
  const pop = p.pop()
  assert.equal(pop.hidden, false)
  const warn = pop.querySelector('[data-anno-name-warn]')
  assert.ok(warn && warn.hidden === false, '说明回复弹窗 MUST 显示就地警示条')
  assert.ok(warn.textContent.includes('请在顶部填写批注人姓名启用批注'), '警示条文案 MUST 精确匹配拍板要求')
  assert.equal(p.focused(), pop.querySelector('[data-role="text"]'), '点开说明气泡不抢焦点，方便查看')
  assert.equal(p.nameTip().hidden, true, '点开说明气泡不主动弹顶栏气泡')
  assert.equal(pop.querySelector('[data-role="reply"]').getAttribute('aria-disabled'), 'true', '未填名提交按钮标 aria-disabled=true')

  // 在弹窗里先写草稿，再点「去填写」：弹顶部强提醒、聚焦顶栏、弹窗不关且草稿不丢
  const ta = pop.querySelector('[data-role="text"]')
  ta.value = '这里需要确认文案'
  pop.querySelector('[data-act="focus-name"]').dispatch('click')
  assert.equal(p.nameTip().hidden, false, '点「去填写」弹顶部警示气泡')
  assert.equal(p.focused(), p.nameInput(), '点「去填写」聚焦顶栏姓名框')
  assert.equal(pop.hidden, false, '点「去填写」保持当前弹窗打开')
  assert.equal(ta.value, '这里需要确认文案', '弹窗内已写草稿 MUST 保留')

  // AC-005a：未填名直接点弱化态「回复」按钮：不写入，触发顶部提醒并让弹窗警示条闪动
  p.pressEsc()
  p.noteHost.querySelector('.anno-pin').dispatch('click')
  const ta2 = pop.querySelector('[data-role="text"]')
  ta2.value = '未署名提交测试'
  pop.querySelector('[data-role="reply"]').dispatch('click')
  assert.equal(p.data().replies.length, 0, '未填名点击回复 MUST NOT 写入批注')
  assert.equal(pop.hidden, false, '拦下提交时保持弹窗打开')
  assert.equal(p.nameTip().hidden, false, '点击弱化提交按钮触发顶部警示气泡')
  assert.equal(pop.querySelector('[data-anno-name-warn]').hasAttribute('data-anno-alert'), true, '弹窗警示条闪动强调')

  // AC-005b：顶栏输入非法名 AI 但未回车，点「回复」：按原校验拒绝、不写入
  p.nameInput().value = 'AI'
  pop.querySelector('[data-role="reply"]').dispatch('click')
  assert.equal(p.data().replies.length, 0, '非法名字 AI MUST NOT 写入批注')
  assert.equal(p.nameInput().value, '', '非法名字被还原为空')
  assert.ok(p.bar().querySelector('.anno-state__text').textContent.includes('不能用 AI 做名字'))

  // AC-005c：顶栏输入重名「王工」但未回车，点「回复」：弹重名确认弹窗、不写入、不弹 nameTip 盖掉
  p.blankArea.dispatch('click')
  p.noteHost.querySelector('.anno-pin').dispatch('click')
  pop.querySelector('[data-role="text"]').value = '重名测试'
  p.nameInput().value = '王工'
  pop.querySelector('[data-role="reply"]').dispatch('click')
  assert.equal(p.data().replies.length, 0, '重名未确认前 MUST NOT 写入批注')
  assert.ok(pop.textContent.includes('已经有人叫王工，是你本人吗？'), '重名触发确认弹窗')
  assert.equal(p.nameTip().hidden, true, '重名确认时不再弹 nameTip 干扰')

  // 2) 点开用户批注气泡（openThread）：就地警示条显示且不抢焦点
  p.userHost.querySelector('.anno-pin').dispatch('click')
  assert.equal(pop.querySelector('[data-anno-name-warn]').hidden, false, '批注对话弹窗显示就地警示条')
  assert.equal(p.focused(), pop.querySelector('[data-role="text"]'), '点开用户批注气泡不抢焦点')

  // 3) 点「全局反馈」（openGlobal）：就地警示条显示且同时触发顶部强提醒
  p.bar().querySelector('[data-act="global"]').dispatch('click')
  assert.equal(pop.querySelector('[data-anno-name-warn]').hidden, false, '全局反馈弹窗显示就地警示条')
  assert.equal(p.nameTip().hidden, false, '点全局反馈同步触发顶部强提醒')
  assert.equal(p.focused(), p.nameInput(), '点全局反馈聚焦顶栏姓名框')

  // AC-005d：顶栏输入合法且不重名的名字但未回车，直接点「添加」顺手确认并提交
  pop.querySelector('[data-role="text"]').value = '整体布局很清晰'
  p.nameInput().value = '李四'
  pop.querySelector('[data-role="add"]').dispatch('click')
  assert.equal(p.data().global.length, 1, '顶栏已打合法名未回车时，点提交顺手完成署名并写入')
  assert.equal(p.data().global[0].text, '整体布局很清晰')
  assert.equal(p.nameInput().hasAttribute('data-anno-empty'), false, '署名生效后移除待填态')
  assert.equal(p.nameTip().hidden, true, '署名生效后隐藏警示气泡')

  // 4) 新建批注弹窗（newNote）：先验证已填名态下警示条隐藏，再单测未填名态下同样显示就地警示条与拦截提交
  p.bar().querySelector('[data-act="pick"]').dispatch('click')
  assert.equal(p.docEl.hasAttribute('data-anno-picking'), true, '已填名后可进入拾取模式')
  p.plainHost.dispatch('click')
  assert.equal(pop.hidden, false, '点选普通元素打开 newNote 弹窗')
  assert.ok(pop.querySelector('[data-anno-name-warn]'), 'newNote 弹窗 MUST 含就地警示条节点')
  assert.equal(pop.querySelector('[data-anno-name-warn]').hidden, true, '已填名时 newNote 警示条隐藏')
  assert.equal(pop.querySelector('[data-role="ok"]').getAttribute('aria-disabled'), 'false')
  // 未填名态下的 newNote：通过切出函数验证同样渲染就地警示条且拦截提交
  {
    const calls = []
    const subs = new Map()
    const mk = () => ({ onclick: null, value: '草稿', hidden: false, innerHTML: '', focus() {}, querySelector: () => mk(), querySelectorAll: () => [] })
    const fakePop = { ...mk(), querySelector(s) { if (!subs.has(s)) subs.set(s, mk()); return subs.get(s) }, querySelectorAll: () => [] }
    const fakeEl = { tagName: 'BUTTON', closest: () => null, getAttribute: () => null }
    const src = cut(template, 'function nameWarnHtml(', '\n    function ') + '\n' + cut(template, 'function newNote(', '/* ---------- 屏目录')
    const runNew = new Function('pop', 'nameOk', 'ico', 'esc', 'screenOf', 'labelOf', 'submitState', 'ensureNameForSubmit', 'place', 'persist',
      src + '\nreturn newNote')(
      fakePop, () => false, () => '<svg></svg>', (x) => String(x), () => '首页', () => '按钮',
      () => calls.push('submitState'), () => { calls.push('blocked'); return false }, () => {}, () => calls.push('persist'))
    runNew(fakeEl)
    assert.ok(fakePop.innerHTML.includes('请在顶部填写批注人姓名启用批注'), '未填名时 newNote MUST 渲染就地警示条')
    assert.ok(!fakePop.innerHTML.includes('data-anno-name-warn hidden'), '未填名时 newNote 警示条 MUST 可见')
    subs.get('[data-role="ok"]').onclick()
    assert.deepEqual(calls, ['submitState', 'blocked'], '未填名点 newNote 保存 MUST 拦截且不持久化')
  }
  // 填完名字后再点开说明弹窗：警示条隐藏、提交按钮 aria-disabled=false
  p.noteHost.querySelector('.anno-pin').dispatch('click')
  assert.equal(pop.querySelector('[data-anno-name-warn]').hidden, true, '已填名时弹窗警示条隐藏')
  assert.equal(pop.querySelector('[data-role="reply"]').getAttribute('aria-disabled'), 'false')

  // AC-006：服务端返回 400 name_required 触发独立警示气泡，且跨过首档 2000ms 退避窗口后仍不重试
  const pSrv = bootReminderPage({
    protocol: 'http:',
    storage: withPending(),
    routes: (req) => (req.url.startsWith('/__anno/status') ? statusOk() : { status: 400, body: { ok: false, error: 'name_required' } }),
  })
  await pSrv.flush()
  pSrv.tick(1000)
  await pSrv.flush()
  assert.equal(pSrv.nameTip().hidden, false, '服务端回 400 name_required MUST 弹出独立警示气泡')
  assert.equal(pSrv.focused(), pSrv.nameInput())
  pSrv.tick(5000)
  await pSrv.flush()
  assert.equal(pSrv.fetchLog.filter((r) => r.method === 'POST').length, 1, '跨过 2000ms 退避首档后仍不重试')
})

test('未填名字提醒（AC-007）：序列化剥离新增运行时节点与属性，经 serve 打开旧原型同样获得新提醒', async () => {
  const p = bootReminderPage()
  // 先打开写入弹窗并点弱化提交按钮，确保四类运行时节点/属性在序列化前均真实存在于 DOM 中（防哑闸）
  p.noteHost.querySelector('.anno-pin').dispatch('click')
  p.pop().querySelector('[data-role="reply"]').dispatch('click')
  assert.equal(p.nameTip().hidden, false)
  const before = p.docEl.outerHTML
  assert.match(before, /anno-name-tip/, '前置检查：序列化前 DOM 真实存在独立警示气泡')
  assert.match(before, /anno-name-warn/, '前置检查：序列化前 DOM 真实存在弹窗就地警示条')
  assert.match(before, /data-anno-empty/, '前置检查：序列化前 DOM 真实存在待填态属性')
  assert.match(before, /data-anno-alert/, '前置检查：序列化前 DOM 真实存在强调态属性')
  // 切出 serialize 真跑，验证序列化结果不含任何新增运行时节点或状态属性
  const { serialize } = new Function('document', cut(template, 'function serialize(', '\n    function ') + '\nreturn { serialize }')({
    documentElement: p.docEl,
  })
  const out = serialize()
  assert.doesNotMatch(out, /anno-name-tip/, '序列化结果 MUST 不含独立警示气泡节点')
  assert.doesNotMatch(out, /anno-name-warn/, '序列化结果 MUST 不含弹窗警示条')
  assert.doesNotMatch(out, /data-anno-empty/, '序列化结果 MUST 不含待填态属性')
  assert.doesNotMatch(out, /data-anno-alert/, '序列化结果 MUST 不含强调态属性')

  // 旧原型（批注框架两区为空壳）经 renderServedPage 发出时换上当前新框架
  const { renderServedPage } = await import('../dw-system/skills/dw-prd/scripts/preview.mjs')
  const oldProto = (await composeTemplate())
    .replace(/<!-- ANNO-FRAMEWORK:CSS:BEGIN -->[\s\S]*?<!-- ANNO-FRAMEWORK:CSS:END -->/, '<!-- ANNO-FRAMEWORK:CSS:BEGIN -->\n<style></style>\n<!-- ANNO-FRAMEWORK:CSS:END -->')
    .replace(/<!-- ANNO-FRAMEWORK:JS:BEGIN -->[\s\S]*?<!-- ANNO-FRAMEWORK:JS:END -->/, '<!-- ANNO-FRAMEWORK:JS:BEGIN -->\n<script></script>\n<!-- ANNO-FRAMEWORK:JS:END -->')
  const served = await renderServedPage(oldProto)
  assert.ok(served.includes('请在顶部填写批注人姓名启用批注'), 'serve 发出的旧原型页面 MUST 获得弹窗就地警示条')
  assert.ok(served.includes('.anno-name-tip'), 'serve 发出的旧原型页面 MUST 获得独立高对比度警示气泡样式')
})
