// 端到端测试用例清单（`dw-prd` / `dw-prd-human` 收尾询问 + `dw-workflow` 消费 + 模板往返）机器闸。
//
// 锁契约不锁措辞：
// ① 唯一规范家结构（纯端到端禁单测红线、双技能默认推荐与切换、Agent 人机拆分四类判据与防偷懒护栏、案例）；
// ② 人读模板无 frontmatter 且填值后过 `export-docx.mjs --check` 与 `--csv-only` 往返（含反向自检）；
// ③ Agent 模板人机独立分章且未填/已填态过 `ctx probe` `rationale-traceable` 往返（含反向自检）；
// ④ `dw-prd`、`dw-prd-human`、`dw-workflow`、`dw-doc-governance` 全链接线；
// ⑤ 安装器真装副本包含新模板与 `lib/csv.mjs` 且可脱离仓库独立导出 UTF-8 BOM CSV。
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

  const sec1 = sliceSection(doc, '## 一、测试范围红线', '## 二、收尾询问时机与双选项切换')
  if (!/端到端/.test(sec1) || !/不包含任何单元测试|禁止.*单元|不含单元测试/.test(sec1)) {
    issues.push('§一 必须明确纯端到端且禁止单元测试红线')
  }

  const sec2 = sliceSection(doc, '## 二、收尾询问时机与双选项切换', '## 三、面向人版端到端测试用例清单')
  if (!sec2.includes('dw-prd') || !sec2.includes('dw-prd-human')) {
    issues.push('§二 必须同时覆盖 dw-prd 与 dw-prd-human 的收尾询问')
  }
  if (!/切换/.test(sec2)) issues.push('§二 必须允许在两类清单间切换')

  const sec4 = sliceSection(doc, '## 四、面向 Agent 开发版端到端测试用例清单', '## 五、生成、自检与确认落盘五步')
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

/** 校验人读端到端测试用例模板骨架（供正向断言与反向自检共用）。 */
function checkHumanTemplate(tpl) {
  const issues = []
  if (tpl.startsWith('---\n') || tpl.startsWith('---\r\n')) {
    issues.push('面向人模板默认 MUST NOT 带 YAML frontmatter')
  }
  if (!/不包含单元测试|不含单元测试/.test(tpl)) {
    issues.push('面向人模板必须声明不包含单元测试')
  }
  for (const col of ['用例编号', '优先级', '测试场景', '前置条件与测试数据', '操作步骤', '预期结果', '实际结果', '通过状态', '备注']) {
    if (!tpl.includes(col)) issues.push(`面向人模板缺少列：${col}`)
  }
  if (/\b(?:MUST|SHOULD|MAY)\b/.test(tpl)) {
    issues.push('面向人模板正文不得使用英文 RFC 2119 关键词')
  }
  return issues
}

/** 校验 Agent 双分端到端测试用例模板骨架（供正向断言与反向自检共用）。 */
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
  }
  if (!tpl.includes('E2E-AUTO-001') || !tpl.includes('E2E-MAN-001')) {
    issues.push('面向 Agent 模板缺少 E2E-AUTO-001 或 E2E-MAN-001 示例行')
  }
  if (!tpl.includes('为何需人工测试')) {
    issues.push('面向 Agent 模板人工章节缺少「为何需人工测试」列')
  }
  return issues
}

test('唯一规范家（端到端测试用例清单.md）覆盖全部核心红线、双选项切换与案例（含反向自检）', () => {
  const doc = readSkillFile('端到端测试用例清单.md')
  assert.deepEqual(checkSpecDoc(doc), [])

  // 反向自检：删掉禁止单元测试或删掉防偷懒护栏必须判红
  const badNoUnitRule = doc.replace(/不包含任何单元测试|不含单元测试/g, '覆盖全部测试')
  assert.ok(checkSpecDoc(badNoUnitRule).some((x) => x.includes('单元测试')), '反向自检：删掉禁单测红线应判红')
  const badNoGuard = doc.replace(/防偷懒护栏/g, '其他说明')
  assert.ok(checkSpecDoc(badNoGuard).some((x) => x.includes('防偷懒护栏')), '反向自检：删掉防偷懒护栏应判红')
})

test('面向人模板骨架合规，且填值后通过 export-docx.mjs --check 与 --csv-only 往返（含反向自检）', () => {
  const tplPath = path.join(prdRoot, 'assets', 'templates', 'e2e-test-cases-human.md')
  const tpl = readFileSync(tplPath, 'utf8')
  assert.deepEqual(checkHumanTemplate(tpl), [])

  // 反向自检：加 frontmatter 或删掉预期结果列必须判红
  assert.ok(checkHumanTemplate(`---\nlifecycle: active\n---\n${tpl}`).some((x) => x.includes('frontmatter')))
  assert.ok(checkHumanTemplate(tpl.replace(/预期结果/g, '结果')).some((x) => x.includes('预期结果')))

  // 真实往返：将模板占位符替换为业务文本后，验证 --check 退出 0 且 --csv-only 产出带 BOM 的 4 条用例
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
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('面向 Agent 模板人机独立分章，且未填/已填态通过 ctx probe rationale-traceable 往返（含反向自检）', () => {
  const tplPath = path.join(prdRoot, 'assets', 'templates', 'e2e-test-cases-agent.md')
  const tpl = readFileSync(tplPath, 'utf8')
  assert.deepEqual(checkAgentTemplate(tpl), [])

  // 反向自检：删掉人工章节或删掉「为何需人工测试」必判红
  assert.ok(checkAgentTemplate(tpl.replace('## 3. 人工端到端测试', '## 3. 其他说明')).some((x) => x.includes('独立章节')))
  assert.ok(checkAgentTemplate(tpl.replace(/为何需人工测试/g, '备注')).some((x) => x.includes('为何需人工测试')))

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

test('dw-prd、dw-prd-human、dw-workflow 与 dw-doc-governance 全链接线齐全', () => {
  // 1. dw-prd 入口与组稿第 9 步
  const prdEntry = readFileSync(path.join(prdRoot, 'SKILL.md'), 'utf8')
  assert.ok(prdEntry.includes('references/端到端测试用例清单.md'), 'dw-prd/SKILL.md 必须一层直达点名新分册')
  assert.ok(prdEntry.includes('e2e-test-cases-agent') && prdEntry.includes('e2e-test-cases-human'), 'dw-prd/SKILL.md 必须列出两份新模板')

  const prdFlow = readSkillFile('00-prd生成流程.md')
  const composeSec = sliceSection(prdFlow, '## 组稿', '### 走一遍：组稿九步长什么样')
  assert.match(composeSec, /9\.\s+.*端到端测试用例清单.*端到端测试用例清单\.md/, 'dw-prd 组稿第 9 步必须询问生成并指向规范分册')

  // 2. dw-prd-human 入口、六步收尾与导出工具指南
  const humanEntry = readFileSync(path.join(skillsRoot, 'dw-prd-human', 'SKILL.md'), 'utf8')
  assert.ok(humanEntry.includes('端到端测试用例清单.md'), 'dw-prd-human/SKILL.md 必须指向 dw-prd 的规范分册')
  assert.ok(humanEntry.includes('--csv'), 'dw-prd-human/SKILL.md 命令示例必须包含 --csv')

  const humanFlow = readSkillFile('00-人读PRD生成流程.md')
  const humanStepSec = sliceSection(humanFlow, '## 四、组稿、门禁与导出六步', '## 五、端到端案例')
  assert.ok(humanStepSec.includes('端到端测试用例清单') && humanStepSec.includes('端到端测试用例清单.md'), 'dw-prd-human 第 6 步收尾必须询问并指向规范分册')
  assert.match(humanStepSec, /面向人版[\s\S]*面向 Agent 版/, 'dw-prd-human 收尾询问必须同时提供面向人与切换面向 Agent 选项')

  const toolDoc = readSkillFile('导出与配图工具.md')
  assert.ok(toolDoc.includes('--csv') && toolDoc.includes('--csv-only'), '导出与配图工具指南必须记录 --csv 与 --csv-only')

  // 3. dw-workflow 总纲、Step 1、Step 8/10 与 Lean 路径
  const wfEntry = readFileSync(path.join(skillsRoot, 'dw-workflow', 'SKILL.md'), 'utf8')
  const wfOwn = sliceSection(wfEntry, '## 归属表', '## 路由')
  assert.ok(wfOwn.includes('端到端测试用例清单'), 'dw-workflow 归属表必须登记端到端测试用例清单')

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
  const leanOrder = sliceSection(lean, '## 顺序', '## 可逆快车道')
  assert.ok(leanOrder.includes('端到端测试用例清单'), 'Lean 路径顺序表必须衔接端到端测试用例清单')

  // 4. dw-doc-governance 默认命名
  const docGov = readSkillFile('文档治理.md')
  const naming = sliceSection(docGov, '## 默认命名')
  assert.ok(naming.includes('e2e-test-cases.md'), '文档治理默认命名必须登记 e2e-test-cases.md')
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
