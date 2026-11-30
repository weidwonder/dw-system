// 需求真相源分层与 TODO 出口。
//
// 判据的家在 dw-doc-governance：定位、两层承载、拆分阈值、TODO 出口在 `文档治理.md`，准出归并的
// 落点表在 `文档生命周期.md` §6；dw-prd 的 `00-prd生成流程.md` 只指名引用，模板承载章节闭集。
// 要防的是归并落点退回写死的几项——那几项恰好覆盖不到最常见的迭代形态（改已交付功能的行为规则、
// 功能清单不动），且不会有任何报错。
//
// 锁契约不锁措辞：换措辞、调表格列序不该判红。
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { readSkillFile, skillFile } from './skill-files.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const skillsRoot = path.join(repoRoot, 'dw-system', 'skills')
const wfRoot = path.join(skillsRoot, 'dw-workflow')
const prdRoot = path.join(skillsRoot, 'dw-prd')
const read = (...seg) => readFileSync(path.join(...seg), 'utf8')

// 切段取子串。锚点找不到当场红——indexOf 返回 -1 时 slice 会静默退化成整个文件，
// 于是段内断言变成整文件级断言，判据写在没人读的那段照样绿。
const section = (text, startAnchor, endAnchor, label) => {
  const start = text.indexOf(startAnchor)
  assert.notEqual(start, -1, `锚点找不到：${label} 的起始锚点 ${startAnchor}`)
  const rest = text.slice(start + startAnchor.length)
  const end = endAnchor ? rest.indexOf(endAnchor) : -1
  return end === -1 ? rest : rest.slice(0, end)
}

// 家在 dw-doc-governance：目录、真相源、TODO 在 `文档治理.md`，准出归并在 `文档生命周期.md` §6。
const governance = readSkillFile('文档治理.md')
const lifecycle = readSkillFile('文档生命周期.md')
const lean = readSkillFile('路径-lean.md')
const prdFlow = read(prdRoot, 'references', '00-prd生成流程.md')

test('需求真相源只写已实现的现状：定位判据在文档治理，Lean 一页只指过去', () => {
  const sec = section(governance, '### 需求真相源写什么、怎么分层', '## 归属表', '文档治理 §需求真相源')
  // 定位：只写现状 + 四类 MUST NOT 内容
  assert.match(sec, /已经实现/, '定位没说"已经实现的现状"')
  assert.match(sec, /MUST NOT 包含/, '缺"MUST NOT 包含"那条')
  for (const banned of ['历史', '对比', '技术选型']) {
    assert.ok(sec.includes(banned), `MUST NOT 包含清单缺一类：${banned}`)
  }
  // 尚未实现的唯一出口
  assert.match(sec, /docs\/TODO\.md/, '没把尚未实现的内容指向 docs/TODO.md')
  assert.match(sec, /MUST NOT 在需求真相源里留.*计划中/, '缺"MUST NOT 留计划中小节"')

  // Lean 一页只把这一步指到 dw-doc-governance，不另写一份要点。
  assert.match(lean, /dw-doc-governance/, 'Lean 一页没把文档结算指到 dw-doc-governance')
})

test('两层承载是上限：主文档 + 一级子模块，禁二级目录', () => {
  for (const [label, text] of [['文档治理', governance]]) {
    assert.match(text, /docs\/requirements\//, `${label} 没提子模块目录`)
    assert.match(text, /MUST NOT 出现.*二级目录|MUST NOT 出现二级目录/, `${label} 缺二级目录禁令`)
  }
  // 模板侧同款
  const moduleTpl = read(prdRoot, 'assets', 'templates', 'requirements-module.md')
  assert.match(moduleTpl, /MUST NOT 再往下分层/, '子模块模板缺"不再往下分层"')
})

test('拆分阈值只在权威定义处出现，引用方一律指名引用', () => {
  const AUTHORITY = skillFile('文档治理.md')
  const sec = section(governance, '### 需求真相源写什么、怎么分层', '## 归属表', '文档治理 §需求真相源')
  assert.match(sec, /500/, '权威处没写 500')
  assert.match(sec, /800/, '权威处没写 800')

  // 引用方 MUST NOT 另记一个数字——同一个量写在两处，改一处就会漂
  const referrers = [
    [path.join(prdRoot, 'references', '00-prd生成流程.md'), prdFlow],
    [skillFile('路径-lean.md'), lean],
  ]
  for (const [file, text] of referrers) {
    assert.notEqual(file, AUTHORITY)
    assert.doesNotMatch(text, /500 行|800 行/, `${path.basename(file)} 复制了拆分阈值数字，MUST 改指名引用`)
  }
})

test('归并落点是一张按口径类型分派的表，且带"清单没变化不等于无需归并"', () => {
  const g6 = section(lifecycle, '### 6. 准出时归并需求真相源', null, '文档生命周期 §6')
  // 表里最易漏的那一行必须在
  assert.match(g6, /已交付功能的行为规则变了/, '§6 映射表缺"已交付功能的行为规则变了"这一类')
  assert.match(g6, /就地改写/, '§6 缺"就地改写"')
  assert.match(g6, /MUST NOT 留前后对比|MUST NOT 留.*对比/, '§6 缺"不留前后对比"')

  // 三处都要有这条反读警告，缺任一处那条路径就会照旧收工
  const WARN = /「功能清单没变化」MUST NOT 被读成「无需归并」/
  assert.match(g6, /功能清单没变化时仍要归并/, '文档生命周期 §6 缺"功能清单没变化时仍要归并"')
  assert.match(prdFlow, /功能清单没变、行为规则变了[^。]*同样要归并/, 'dw-prd §PRD 生命周期 缺"功能清单没变也要归并"')

  // 两处投影 MUST 指名引用权威处，MUST NOT 各写一份判据
  assert.match(prdFlow, /文档生命周期\.md` §6/, 'dw-prd 没指名引用 文档生命周期 §6')
})

test('归并时机统一：真相源在准出门才更新，"最后才是 spec"那条已删干净', () => {
  for (const [label, text] of [['文档治理', governance]]) {
    assert.doesNotMatch(text, /最后才是 spec/, `${label} 还留着与准出归并互斥的旧表述`)
    assert.match(text, /MUST NOT 在实现验收之前把本次口径写进需求真相源|MUST NOT 在实现验收之前/, `${label} 缺"验收前不得写进真相源"`)
  }
})

test('存量收敛：触碰的定义 + 两档动作，拆分档 MUST 由用户拍板', () => {
  const g6 = section(lifecycle, '### 6. 准出时归并需求真相源', null, '文档生命周期 §6')
  assert.match(g6, /触碰/, '§6 没定义触碰')
  assert.match(g6, /只读|MUST NOT 算触碰/, '§6 没排除"只读也算触碰"')
  assert.match(g6, /MUST NOT 未经确认就自行拆分|MUST NOT 自行拆分/, '§6 缺"拆分要用户拍板"')
})

test('TODO 章节类型是闭集，文档治理与 todo 模板逐字一致', () => {
  const TYPES = ['想做的功能', '待澄清的问题', '已知风险', '技术欠账']
  const todoTpl = read(prdRoot, 'assets', 'templates', 'todo.md')
  const targets = [
    ['文档治理 §7', section(governance, '## TODO 出口', '## 默认命名', '文档治理 §TODO 出口')],
    ['todo 模板', todoTpl],
  ]
  for (const [label, text] of targets) {
    for (const t of TYPES) {
      assert.ok(text.includes(t), `${label} 缺章节类型：${t}`)
    }
    assert.match(text, /MUST NOT 自造第五类|MUST NOT 自造/, `${label} 缺"不许自造第五类"`)
  }
  // 模板里四类 MUST 真是 markdown 章节，不能只在说明文字里出现
  for (const t of TYPES) {
    assert.match(todoTpl, new RegExp(`^## ${t}$`, 'm'), `todo 模板里「${t}」不是真章节`)
  }
})

test('TODO 有准入门槛与日期要求，且 AI 不得自行删条目', () => {
  const g7 = section(governance, '## TODO 出口', '## 默认命名', '文档治理 §TODO 出口')
  for (const [label, text] of [['文档治理 §TODO 出口', g7]]) {
    assert.match(text, /MUST 带提出日期|每条 MUST 带提出日期/, `${label} 缺日期要求`)
    assert.match(text, /MUST NOT 自行删除/, `${label} 缺"AI 不得自行删除"`)
  }
  // 门槛的正反例都要在——只写"收什么"不写"不收什么"，随手记照样塞得进来
  assert.match(g7, /改个变量名|清掉一行死代码|补一个测试/, '§7 缺"不收什么"的反例')
  assert.match(g7, /3 个月/, '§7 缺默认陈旧阈值')
  // 阈值同样只在权威处
  assert.doesNotMatch(prdFlow, /3 个月/, 'dw-prd 复制了陈旧阈值数字')
})

test('docs/ 根例外清单：真相源两份 + TODO.md', () => {
  assert.match(governance, /docs\/TODO\.md|`docs\/TODO\.md`/, '文档治理 §硬规则 的 docs/ 根例外清单漏了 TODO.md')
  assert.match(governance, /docs\/requirements\//, '文档治理没提子模块目录')
})

test('两份新模板存在，且入口清单与 dw-prd 分流都指向它们', () => {
  for (const f of ['requirements-module.md', 'todo.md']) {
    assert.ok(existsSync(path.join(prdRoot, 'assets', 'templates', f)), `模板缺失：${f}`)
  }
  const prdSkill = read(prdRoot, 'SKILL.md')
  assert.match(prdSkill, /requirements-module/, 'dw-prd SKILL.md 没指向子模块模板')
  assert.match(prdSkill, /todo/, 'dw-prd SKILL.md 没指向 todo 模板')
  // 没有加载点的分册永远不会被读到，只是死文件
  const govSkill = readSkillFile('dw-doc-governance/SKILL.md')
  assert.match(govSkill, /TODO 出口/, 'dw-doc-governance 入口的读取条件里没有 TODO 的触发行')
})

test('整品 PRD 模板已按新定位收敛：规划类章节全部移出', () => {
  const tpl = read(prdRoot, 'assets', 'templates', 'product-prd.md')
  for (const gone of ['## Product Scope', 'Growth', 'Vision', 'Risk Mitigation', '## 开放问题']) {
    assert.ok(!tpl.includes(gone), `product-prd 模板还留着规划类内容：${gone}`)
  }
  assert.match(tpl, /MUST NOT.*计划中|MUST NOT 在本文留/, '模板头注没禁止"计划中"小节')
  assert.match(tpl, /docs\/TODO\.md/, '模板没告诉使用者规划类内容去哪')
  assert.match(tpl, /^## 子模块划分/m, '模板缺〈子模块划分〉节')
})

test('「以后想做」与「明确不做」分家：产 PRD 的三个落点都接上了 TODO 出口', () => {
  // 本次改动给"尚未实现的东西"修了出口，但产 PRD 这一侧才是它们最先冒出来的地方。
  // 上游不接，agent 会照旧把"以后想做"写进非目标 —— 然后它随变更 PRD 一起归档消失，
  // 与本次要堵的漏洞完全同构。三处缺任一处，那条路径上就会漏。
  const changeTpl = read(prdRoot, 'assets', 'templates', 'change-prd.md')
  const prdSkill = read(prdRoot, 'SKILL.md')
  for (const [label, text] of [['change-prd 模板', changeTpl], ['dw-prd SKILL.md', prdSkill], ['00-prd生成流程.md', prdFlow]]) {
    assert.match(text, /docs\/TODO\.md/, `${label} 没提 docs/TODO.md`)
    assert.match(text, /以后想做/, `${label} 缺"以后想做"与"明确不做"的分流判据`)
  }
  // 非目标那一侧要说清它写的是"当前边界"，否则两类还是会混
  assert.match(changeTpl, /当前边界/, 'change-prd 非目标节没说清它写的是当前边界')
  assert.match(prdSkill, /MUST NOT 塞进非目标|MUST NOT 写进这里/, 'dw-prd SKILL.md 缺"不许塞进非目标"的禁令')
})

test('本仓库自身不再是特例：真相源与 TODO 都在', () => {
  assert.ok(existsSync(path.join(repoRoot, 'docs', 'REQUIREMENTS.md')), '本仓库缺 docs/REQUIREMENTS.md')
  assert.ok(existsSync(path.join(repoRoot, 'docs', 'TODO.md')), '本仓库缺 docs/TODO.md')
  const index = read(repoRoot, 'docs', 'index.md')
  assert.doesNotMatch(index, /没有 `REQUIREMENTS\.md`/, 'docs/index.md 还写着本仓库没有真相源')
})
