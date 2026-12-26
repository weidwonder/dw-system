// 端到端测试用例清单（`dw-prd` / `dw-prd-human` 收尾询问 + `dw-workflow` 消费 + 模板往返）机器闸。
//
// 锁契约不锁措辞（严格切段 + 动态取号 + 反向自检）：
// ① 唯一规范家结构（正文纯端到端禁单测红线、选项表按精确技能行核对默认推荐/切换/拒绝、Agent 人机拆分与防偷懒护栏、双案例）；
// ② 人读模板无 frontmatter、每张用例表真实表头含 9 列，填值后过 `--check` 与 `--csv-only` 内容往返（含仅删表头反向自检）；
// ③ Agent 模板人机独立分章且未填/已填态过 `ctx probe` `rationale-traceable` 往返（含反向自检）；
// ④ `dw-prd`（动态组稿步骤号）、`dw-prd-human`、`dw-workflow`（Step 1/8/10 与 Lean 第 4/9 行）、`dw-doc-governance` 精确切段接线；
// ⑤ 安装器真装副本包含新模板与 `lib/csv.mjs` 且可脱离本仓库独立导出 UTF-8 BOM CSV。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { readSkillFile } from './skill-files.mjs'
import { answerProbe } from '../dw-system/skills/dw-code-facts/scripts/ctx/src/probe.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const skillsRoot = path.join(repoRoot, 'dw-system', 'skills')
const prdRoot = path.join(skillsRoot, 'dw-prd')
const exportScript = path.join(skillsRoot, 'dw-prd-human', 'scripts', 'export-docx.mjs')

/** 严格切段帮手：任一锚点缺失当场红，防止静默退回全文匹配。 */
function sliceSection(text, startAnchor, endAnchor = null) {
  const start = text.indexOf(startAnchor)
  assert.ok(start >= 0, `找不到起始小节锚点：${startAnchor}`)
  if (!endAnchor) return text.slice(start)
  const end = text.indexOf(endAnchor, start + startAnchor.length)
  assert.ok(end > start, `找不到结束小节锚点：${endAnchor}（起自 ${startAnchor}）`)
  return text.slice(start, end)
}

/** 剥离小节首行标题，确保断言只验证正文条款而非标题文字。 */
function stripFirstLine(section) {
  const idx = section.indexOf('\n')
  return idx < 0 ? '' : section.slice(idx + 1)
}

/** 抽取 markdown 片段中所有 GFM 表格（表头数组 + 数据行数组）。 */
function parseGfmTables(md) {
  const lines = md.split(/\r?\n/)
  const tables = []
  const splitRow = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
  const isSep = (line) => /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$/.test(line.trim())

  for (let i = 0; i + 1 < lines.length; i += 1) {
    if (lines[i].includes('|') && isSep(lines[i + 1])) {
      const headers = splitRow(lines[i])
      const rows = []
      let j = i + 2
      while (j < lines.length && lines[j].trim().startsWith('|')) {
        rows.push(splitRow(lines[j]))
        j += 1
      }
      tables.push({ headers, rows })
      i = j - 1
    }
  }
  return tables
}

/** 动态解析 `dw-prd` 组稿节的顶层有序步骤列表（不写死步骤号）。 */
function parsePrdComposeSteps(flow) {
  const sec = sliceSection(flow, '\n## 组稿', '\n### ')
  return [...sec.matchAll(/^([0-9]+)\. (.*)$/gm)].map((m) => ({ num: Number(m[1]), text: m[2] }))
}

/** 校验唯一规范家必备红线（供正向断言与反向自检共用）。 */
function checkSpecDoc(doc) {
  const issues = []
  const mustSections = [
    '## 一、测试范围红线',
    '## 二、收尾询问时机与双选项切换',
    '## 三、面向人版端到端测试用例清单',
    '## 四、面向 Agent 开发版端到端测试用例清单',
    '## 五、生成、自检与确认落盘五步',
    '## 六、端到端案例',
  ]
  for (const s of mustSections) {
    if (!doc.includes(s)) issues.push(`缺少小节：${s}`)
  }
  if (issues.length > 0) return issues

  // §一：必须剥离标题后在正文中验明「纯端到端 + 严禁单元测试」，避免标题保通过假绿
  const sec1Body = stripFirstLine(sliceSection(doc, '## 一、测试范围红线', '## 二、收尾询问时机与双选项切换'))
  const hasE2eRule = /端到端（E2E）/.test(sec1Body) && /外部可观察面/.test(sec1Body)
  const hasNoUnitRule = /MUST NOT\s*包含任何单元测试/.test(sec1Body) || /严禁.*单元测试/.test(sec1Body)
  if (!hasE2eRule || !hasNoUnitRule) {
    issues.push('§一 正文必须明确纯端到端纳入标准与禁止单元测试红线（不得仅靠标题）')
  }

  // §二：必须解析选项表，独立核对 `dw-prd` 与 `dw-prd-human` 各自独立一行且具备推荐、切换与拒绝列
  const sec2 = sliceSection(doc, '## 二、收尾询问时机与双选项切换', '## 三、面向人版端到端测试用例清单')
  const sec2Tables = parseGfmTables(sec2)
  if (sec2Tables.length === 0) {
    issues.push('§二 缺少双技能收尾选项表')
  } else {
    const rows = sec2Tables[0].rows
    const prdRow = rows.find((r) => /^`dw-prd`(?:[（(]|$)/.test(r[0] || ''))
    const humanRow = rows.find((r) => /^`dw-prd-human`(?:[（(]|$)/.test(r[0] || ''))
    if (!prdRow) {
      issues.push('§二 选项表缺少独立针对 `dw-prd` 的配置行')
    } else if (!/面向 Agent/.test(prdRow[1] || '') || !/面向人/.test(prdRow[2] || '') || !/不需要/.test(prdRow[3] || '')) {
      issues.push('§二 `dw-prd` 选项行必须同时具备默认推荐 Agent 版、切换面向人版与拒绝选项')
    }
    if (!humanRow) {
      issues.push('§二 选项表缺少独立针对 `dw-prd-human` 的配置行')
    } else if (!/面向人/.test(humanRow[1] || '') || !/面向 Agent/.test(humanRow[2] || '') || !/不需要/.test(humanRow[3] || '')) {
      issues.push('§二 `dw-prd-human` 选项行必须同时具备默认推荐面向人版、切换 Agent 版与拒绝选项')
    }
  }

  // §三 / §四：模板路径必须带 <skills 根>/dw-prd/，避免从 dw-prd-human 调用时相对路径断链
  const sec3 = sliceSection(doc, '## 三、面向人版端到端测试用例清单', '## 四、面向 Agent 开发版端到端测试用例清单')
  if (!sec3.includes('<skills 根>/dw-prd/assets/templates/e2e-test-cases-human.md')) {
    issues.push('§三 面向人模板必须使用跨 skill 可达的 <skills 根>/dw-prd/assets/templates/e2e-test-cases-human.md')
  }

  const sec4 = sliceSection(doc, '## 四、面向 Agent 开发版端到端测试用例清单', '## 五、生成、自检与确认落盘五步')
  if (!sec4.includes('<skills 根>/dw-prd/assets/templates/e2e-test-cases-agent.md')) {
    issues.push('§四 Agent 模板必须使用跨 skill 可达的 <skills 根>/dw-prd/assets/templates/e2e-test-cases-agent.md')
  }
  if (!sec4.includes('E2E-AUTO-') || !sec4.includes('E2E-MAN-')) {
    issues.push('§四 必须定义 E2E-AUTO- 与 E2E-MAN- 两套编号')
  }
  if (!/两个独立章节/.test(sec4)) issues.push('§四 必须规定机器自动与人工拆为两个独立章节')
  if (!/防偷懒护栏/.test(sec4) || !/为何需人工测试/.test(sec4)) {
    issues.push('§四 必须包含防偷懒护栏与「为何需人工测试」强制列')
  }

  const sec6 = sliceSection(doc, '## 六、端到端案例')
  if (!/案例一[\s\S]*案例二/.test(sec6)) issues.push('§六 必须提供至少两个端到端案例')
  return issues
}

/** 校验人读端到端测试用例模板骨架：逐张解析真实用例表表头，拒绝全文 includes 假绿。 */
function checkHumanTemplate(tpl) {
  const issues = []
  if (tpl.startsWith('---\n') || tpl.startsWith('---\r\n')) {
    issues.push('面向人模板默认 MUST NOT 带 YAML frontmatter')
  }
  if (!/不包含单元测试|不含单元测试/.test(tpl)) {
    issues.push('面向人模板必须声明不包含单元测试')
  }
  if (/\b(?:MUST|SHOULD|MAY)\b/.test(tpl)) {
    issues.push('面向人模板正文不得使用英文 RFC 2119 关键词')
  }
  const requiredCols = ['用例编号', '优先级', '测试场景', '前置条件与测试数据', '操作步骤', '预期结果', '实际结果', '通过状态', '备注']
  const caseTables = parseGfmTables(tpl).filter((t) => t.headers.includes('用例编号'))
  if (caseTables.length === 0) {
    issues.push('面向人模板缺少含「用例编号」表头的测试用例表')
  } else {
    caseTables.forEach((tbl, idx) => {
      for (const col of requiredCols) {
        if (!tbl.headers.includes(col)) {
          issues.push(`面向人模板第 ${idx + 1} 张用例表表头缺少列：${col}`)
        }
      }
    })
  }
  return issues
}

/** 校验 Agent 双分端到端测试用例模板骨架（逐章核对真实表头）。 */
function checkAgentTemplate(tpl) {
  const issues = []
  if (!/^---\n[\s\S]*?lifecycle:\s*active[\s\S]*?authority_refs:/m.test(tpl)) {
    issues.push('面向 Agent 模板缺少标准 lifecycle / authority_refs frontmatter')
  }
  if (!/不包含任何单元测试|不含单元测试/.test(tpl)) {
    issues.push('面向 Agent 模板必须声明不包含单元测试')
  }
  if (!tpl.includes('## 2. 机器自动端到端测试') || !tpl.includes('## 3. 人工端到端测试')) {
    issues.push('面向 Agent 模板必须将机器自动端到端测试与人工端到端测试拆分为独立章节')
    return issues
  }
  const autoSec = sliceSection(tpl, '## 2. 机器自动端到端测试', '## 3. 人工端到端测试')
  const manSec = sliceSection(tpl, '## 3. 人工端到端测试', '## 4. ')
  const autoTables = parseGfmTables(autoSec)
  const manTables = parseGfmTables(manSec)
  const autoRequired = ['用例编号', '优先级', '关联需求或场景', '驱动入口', '前置条件与测试数据', '端到端操作步骤', '中间产物与最终客观断言']
  const manRequired = ['用例编号', '优先级', '关联需求或场景', '为何需人工测试', '前置条件与环境', '人工操作步骤', '人工核验要点', '执行记录']
  if (autoTables.length === 0) {
    issues.push('面向 Agent 模板机器自动章节缺少测试用例表')
  } else {
    for (const col of autoRequired) {
      if (!autoTables[0].headers.includes(col)) issues.push(`面向 Agent 模板机器自动表缺少列：${col}`)
    }
  }
  if (manTables.length === 0) {
    issues.push('面向 Agent 模板人工章节缺少测试用例表')
  } else {
    for (const col of manRequired) {
      if (!manTables[0].headers.includes(col)) issues.push(`面向 Agent 模板人工表缺少列：${col}`)
    }
  }
  if (!autoSec.includes('E2E-AUTO-001') || !manSec.includes('E2E-MAN-001')) {
    issues.push('面向 Agent 模板缺少 E2E-AUTO-001 或 E2E-MAN-001 示例行')
  }
  return issues
}

test('唯一规范家（端到端测试用例清单.md）覆盖全部核心红线、双选项切换与案例（含精准反向自检）', () => {
  const doc = readSkillFile('端到端测试用例清单.md')
  assert.deepEqual(checkSpecDoc(doc), [])

  // 反向自检 1：保留标题里的「不含单元测试」，但把正文 MUST NOT 反转成 MUST → 必须判红
  const badFlipBody = doc.replace('MUST NOT 包含任何单元测试', 'MUST 包含任何单元测试')
  assert.ok(checkSpecDoc(badFlipBody).some((x) => x.includes('单元测试')), '反向自检：反转正文禁单测条文但保留标题时必须判红')

  // 反向自检 2：删除选项表中 `dw-prd` 一行（保留 `dw-prd-human`）→ 必须判红
  const badDropPrdRow = doc.replace(/^\| `dw-prd`（面向 Agent 开发）.*$/m, '')
  assert.ok(checkSpecDoc(badDropPrdRow).some((x) => x.includes('`dw-prd`')), '反向自检：删掉 dw-prd 选项行不能被 dw-prd-human 子串掩盖')

  // 反向自检 3：删掉防偷懒护栏 → 必须判红
  const badNoGuard = doc.replace(/防偷懒护栏/g, '其他说明')
  assert.ok(checkSpecDoc(badNoGuard).some((x) => x.includes('防偷懒护栏')), '反向自检：删掉防偷懒护栏应判红')
})

test('面向人模板骨架合规，且填值后通过 export-docx.mjs --check 与 --csv-only 内容往返（含精准反向自检）', () => {
  const tplPath = path.join(prdRoot, 'assets', 'templates', 'e2e-test-cases-human.md')
  const tpl = readFileSync(tplPath, 'utf8')
  assert.deepEqual(checkHumanTemplate(tpl), [])

  // 反向自检 1：植入 frontmatter 必判红
  assert.ok(checkHumanTemplate(`---\nlifecycle: active\n---\n${tpl}`).some((x) => x.includes('frontmatter')))
  // 反向自检 2：仅将两张用例表表头的「预期结果」改为「其他」（正文保留「预期结果」字样）→ 仍必判红
  const badHeaderOnly = tpl.replace(/\| 预期结果 \|/g, '| 其他 |')
  assert.ok(badHeaderOnly.includes('预期结果'), '反向样本本身应在正文仍保留「预期结果」词，用于验证非全文匹配')
  assert.ok(checkHumanTemplate(badHeaderOnly).some((x) => x.includes('表头缺少列：预期结果')), '反向自检：仅改表头列名时必须判红')

  // 真实往返：将模板占位符替换为业务文本后，验证 --check 退出 0 且 --csv-only 表头与内容完整
  const filled = tpl.replace(/\{\{[^}]+\}\}/g, '示例值')
  const dir = mkdtempSync(path.join(tmpdir(), 'e2e-human-tpl-'))
  try {
    const mdPath = path.join(dir, 'cases.md')
    const csvPath = path.join(dir, 'cases.csv')
    writeFileSync(mdPath, filled)

    const chk = spawnSync(process.execPath, [exportScript, mdPath, '--check', '--json'], { encoding: 'utf8', timeout: 15000 })
    assert.equal(chk.status, 0, chk.stdout + chk.stderr)
    assert.equal(JSON.parse(chk.stdout).ok, true)

    const csvRes = spawnSync(process.execPath, [exportScript, mdPath, '--csv-only', '-o', csvPath, '--json'], { encoding: 'utf8', timeout: 15000 })
    assert.equal(csvRes.status, 0, csvRes.stdout + csvRes.stderr)
    const payload = JSON.parse(csvRes.stdout)
    assert.equal(payload.csvRows, 4, '人读模板填值后应导出 2 个章节共 4 条用例')
    assert.equal(payload.csvTables, 2)
    const raw = readFileSync(csvPath)
    assert.deepEqual([...raw.slice(0, 3)], [0xef, 0xbb, 0xbf], '导出的 CSV 必须带 UTF-8 BOM')
    const text = raw.slice(3).toString('utf8')
    assert.ok(text.startsWith('所属分组,用例编号,优先级,测试场景,前置条件与测试数据,操作步骤,预期结果,实际结果,通过状态,备注\r\n'))
    assert.ok(text.includes(',TC-001,P0,') && text.includes(',TC-004,P1,'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('面向 Agent 模板人机独立分章，且未填/已填态通过 ctx probe rationale-traceable 往返（含精准反向自检）', () => {
  const tplPath = path.join(prdRoot, 'assets', 'templates', 'e2e-test-cases-agent.md')
  const tpl = readFileSync(tplPath, 'utf8')
  assert.deepEqual(checkAgentTemplate(tpl), [])

  // 反向自检：删掉人工章节、或分别改掉核心验收列表头必判红
  assert.ok(checkAgentTemplate(tpl.replace('## 3. 人工端到端测试', '## 3. 其他说明')).some((x) => x.includes('独立章节')))
  assert.ok(checkAgentTemplate(tpl.replace('| 为何需人工测试 |', '| 原因 |')).some((x) => x.includes('为何需人工测试')))
  assert.ok(checkAgentTemplate(tpl.replace('| 中间产物与最终客观断言 |', '| 备注 |')).some((x) => x.includes('中间产物与最终客观断言')))
  assert.ok(checkAgentTemplate(tpl.replace('| 人工核验要点 |', '| 备注 |')).some((x) => x.includes('人工核验要点')))

  // 往返校验：原样未填模板被 ctx probe 判为 authority_refs 未填；填入真条目后判通过
  const dir = mkdtempSync(path.join(tmpdir(), 'e2e-agent-tpl-'))
  try {
    mkdirSync(path.join(dir, 'docs', 'spec'), { recursive: true })
    const specFile = path.join(dir, 'docs', 'spec', '2026-12-26-demo-e2e-test-cases.md')
    writeFileSync(path.join(dir, 'docs', 'index.md'), '# 索引\n\n## 现行\n- [用例](spec/2026-12-26-demo-e2e-test-cases.md)\n')
    writeFileSync(specFile, tpl)

    const probe = { type: 'rationale-traceable', input: 'docs/index.md', expected: '全部非空' }
    const unfilled = answerProbe([], [], probe, { root: dir })
    assert.equal(unfilled.pass, false, '未填占位符的 Agent 模板 MUST 被 ctx probe 判为未填')

    const filled = tpl.replace("  - '【如：关联 PRD docs/spec/YYYY-MM-DD-<name>-PRD.md 的端到端验收契约】'", "  - '订单导出端到端验收契约'")
    writeFileSync(specFile, filled)
    const okRes = answerProbe([], [], probe, { root: dir })
    assert.equal(okRes.pass, true, `填入真实 authority_refs 后 ctx probe 应通过：${JSON.stringify(okRes)}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('dw-prd、dw-prd-human、dw-workflow 与 dw-doc-governance 精确切段接线齐全（无硬编码步骤号）', () => {
  // 1. dw-prd 入口（分别切读取条件与路由逻辑）与组稿（动态解析步骤，不写死数字）
  const prdEntry = readFileSync(path.join(prdRoot, 'SKILL.md'), 'utf8')
  const prdReadCond = sliceSection(prdEntry, '## 读取条件', '## 路由逻辑')
  assert.ok(prdReadCond.includes('references/端到端测试用例清单.md'), 'dw-prd/SKILL.md §读取条件 必须点名新分册')
  assert.ok(prdReadCond.includes('e2e-test-cases-agent') && prdReadCond.includes('e2e-test-cases-human'), 'dw-prd/SKILL.md 模板列表必须含两份新模板')
  const prdRouting = sliceSection(prdEntry, '## 路由逻辑', '## 关键纪律')
  assert.ok(prdRouting.includes('references/端到端测试用例清单.md'), 'dw-prd/SKILL.md §路由逻辑 必须接入收尾询问指针')

  const prdFlow = readSkillFile('00-prd生成流程.md')
  const steps = parsePrdComposeSteps(prdFlow)
  const landingIdx = steps.findIndex((s) => s.text.includes('落盘确认门'))
  const writeIdx = steps.findIndex((s) => /^落盘。/.test(s.text))
  const e2eAskIdx = steps.findIndex((s) => s.text.includes('端到端测试用例清单') && s.text.includes('端到端测试用例清单.md'))
  assert.ok(landingIdx >= 0 && writeIdx > landingIdx, '未能动态定位组稿的落盘确认门与落盘步骤')
  assert.ok(e2eAskIdx > writeIdx, '端到端测试用例清单询问 MUST 排在落盘步骤之后')

  // 2. dw-prd-human 入口（分别切归属表、读取条件、导出命令）、六步末尾与导出工具参数表
  const humanEntry = readFileSync(path.join(skillsRoot, 'dw-prd-human', 'SKILL.md'), 'utf8')
  const humanOwn = sliceSection(humanEntry, '## 归属表', '## 读取条件')
  assert.ok(humanOwn.includes('端到端测试用例清单.md'), 'dw-prd-human/SKILL.md §归属表 必须指向规范分册')
  const humanRead = sliceSection(humanEntry, '## 读取条件', '## 路由')
  assert.ok(humanRead.includes('端到端测试用例清单.md'), 'dw-prd-human/SKILL.md §读取条件 必须登记按需加载')
  const humanCmd = sliceSection(humanEntry, '## 导出与机检命令')
  assert.ok(humanCmd.includes('--csv') && humanCmd.includes('--csv-only'), 'dw-prd-human/SKILL.md §导出与机检命令 必须包含 --csv / --csv-only')

  const humanFlow = readSkillFile('00-人读PRD生成流程.md')
  const humanStepSec = sliceSection(humanFlow, '## 四、组稿、门禁与导出六步', '## 五、端到端案例')
  const reviewPos = humanStepSec.indexOf('人读口径双轴复核门')
  const exportPos = humanStepSec.indexOf('导出 Word')
  const askPos = humanStepSec.indexOf('端到端测试用例清单.md')
  assert.ok(reviewPos > 0 && exportPos > reviewPos && askPos > exportPos, 'dw-prd-human 的测试清单询问 MUST 位于复核门与导出 Word 之后')
  const tailSlice = humanStepSec.slice(exportPos)
  assert.match(tailSlice, /面向人版[\s\S]*面向 Agent 开发版/, 'dw-prd-human 收尾询问必须同时提供面向人版与切换面向 Agent 开发版选项')

  const toolDoc = readSkillFile('导出与配图工具.md')
  const cliSec = sliceSection(toolDoc, '## 一、命令与参数契约', '## 二、跨平台环境与可选渲染工具')
  assert.ok(cliSec.includes('--csv <path>') && cliSec.includes('--csv-only'), '导出与配图工具 §一 参数表必须记录 --csv 与 --csv-only')
  assert.ok(cliSec.includes('.docx` / `.csv`'), '导出与配图工具 §一 --check 说明必须同步标明不写 .docx / .csv')

  // 3. dw-workflow 总纲（Step 1 / 8 / 10 三行）、Step 1、Step 8/10 与 Lean 路径（第 4 / 9 行）
  const wfEntry = readFileSync(path.join(skillsRoot, 'dw-workflow', 'SKILL.md'), 'utf8')
  const wfOwn = sliceSection(wfEntry, '## 归属表', '## 路由')
  assert.ok(wfOwn.includes('端到端测试用例清单'), 'dw-workflow 归属表必须登记端到端测试用例清单')

  const wfOverview = readSkillFile('00-流程总纲.md')
  const stepIndexTables = parseGfmTables(sliceSection(wfOverview, '## 完整流程步骤索引', '## 代码评审门'))
  assert.ok(stepIndexTables.length > 0, '00-流程总纲.md 找不到完整流程步骤索引表')
  for (const stepPrefix of ['1 ', '8 ', '10 ']) {
    const row = stepIndexTables[0].rows.find((r) => (r[0] || '').startsWith(stepPrefix))
    assert.ok(row && (row[1] || '').includes('端到端测试用例清单'), `00-流程总纲.md 步骤 ${stepPrefix.trim()} 输入列必须包含端到端测试用例清单`)
  }

  const step17 = readSkillFile('步骤-1-7-设计与实现.md')
  const step1 = sliceSection(step17, '## Step 1：PRD 粗澄清', '## Step 2：生成 Overview')
  assert.ok(step1.includes('e2e-test-cases.md') && step1.includes('端到端测试用例清单.md'), 'Step 1 必须接入端到端测试用例清单读取')

  const step810 = readSkillFile('步骤-8-10-测试.md')
  const step8 = sliceSection(step810, '## Step 8：生成测试 Spec', '## Step 9：生成测试代码')
  assert.ok(step8.includes('机器自动端到端测试') && step8.includes('人工端到端测试'), 'Step 8 必须区分消费机器自动项与人工项')
  assert.match(step8, /MUST NOT.*伪自动化/, 'Step 8 必须禁止将人工端到端测试强行改写成伪自动化')
  const step10 = sliceSection(step810, '## Step 10：链路测试')
  assert.ok(step10.includes('人工端到端测试'), 'Step 10 准出汇报必须列出待人类实测的人工端到端项')

  const lean = readSkillFile('路径-lean.md')
  const leanTables = parseGfmTables(sliceSection(lean, '## 顺序', '## 可逆快车道'))
  assert.ok(leanTables.length > 0, '路径-lean.md 找不到顺序表')
  const leanRow4 = leanTables[0].rows.find((r) => r[0] === '4')
  const leanRow9 = leanTables[0].rows.find((r) => r[0] === '9')
  assert.ok(leanRow4 && leanRow4[1].includes('端到端测试用例清单'), 'Lean 顺序表第 4 行必须读入端到端测试用例清单')
  assert.ok(leanRow9 && leanRow9[1].includes('端到端测试用例清单') && leanRow9[3].includes('§Step 10'), 'Lean 顺序表第 9 行必须衔接端到端测试用例清单并指向 §Step 8 与 §Step 10')

  // 4. dw-doc-governance 目录表与默认命名
  const docGov = readSkillFile('文档治理.md')
  const dirTable = sliceSection(docGov, '| 文档类型 |', '## 三层真相源')
  assert.ok(dirTable.includes('端到端测试用例清单'), '文档治理目录表 docs/spec/ 行必须包含端到端测试用例清单')
  const naming = sliceSection(docGov, '## 默认命名')
  assert.ok(naming.includes('e2e-test-cases.md'), '文档治理默认命名必须登记 e2e-test-cases.md')
  assert.ok(!naming.includes('上面七条范式'), '文档治理默认命名不得残留过时的「上面七条范式」计数')
})

test('install.mjs 真装副本包含新分册、两份模板与 lib/csv.mjs，且可脱离本仓库独立导出 CSV', () => {
  const target = mkdtempSync(path.join(tmpdir(), 'e2e-cases-install-'))
  try {
    const inst = spawnSync(
      process.execPath,
      [
        path.join(repoRoot, 'install.mjs'),
        target,
        `--source-dir=${repoRoot}`,
        '--yes',
        '--no-companions',
        '--no-codegraph',
        '--no-ctx-link',
      ],
      { encoding: 'utf8', timeout: 30000 },
    )
    assert.equal(inst.status, 0, inst.stdout + inst.stderr)

    const installedPrd = path.join(target, '.agents', 'skills', 'dw-prd')
    const installedHuman = path.join(target, '.agents', 'skills', 'dw-prd-human')
    assert.ok(existsSync(path.join(installedPrd, 'references', '端到端测试用例清单.md')))
    assert.ok(existsSync(path.join(installedPrd, 'assets', 'templates', 'e2e-test-cases-human.md')))
    assert.ok(existsSync(path.join(installedPrd, 'assets', 'templates', 'e2e-test-cases-agent.md')))
    assert.ok(existsSync(path.join(installedHuman, 'scripts', 'lib', 'csv.mjs')))

    const mdPath = path.join(target, 'demo-cases.md')
    const csvPath = path.join(target, 'demo-cases.csv')
    writeFileSync(mdPath, '# 演示用例\n\n| 用例编号 | 操作步骤 | 预期结果 |\n|---|---|---|\n| TC-001 | 1. 打开页面<br>2. 点击【保存】 | 提示「保存成功」 |\n')
    const exp = spawnSync(
      process.execPath,
      [path.join(installedHuman, 'scripts', 'export-docx.mjs'), mdPath, '--csv-only', '-o', csvPath, '--json'],
      { encoding: 'utf8', timeout: 15000 },
    )
    assert.equal(exp.status, 0, exp.stdout + exp.stderr)
    assert.equal(JSON.parse(exp.stdout).csvRows, 1)
    const bytes = readFileSync(csvPath)
    assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf])
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
})
