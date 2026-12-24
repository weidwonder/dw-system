// dw-prd-human 技能文档契约、模板结构、零依赖内聚与安装分发测试。
//
// 锁住结构与契约，不锁易变措辞：
// ① frontmatter 合规、排除分流双向接线（dw-prd-human ↔ dw-prd ↔ dw-workflow）；
// ② 人读五段式模板骨架完备且默认无 YAML frontmatter；
// ③ 四份分册与案例/排错表齐备，且全部 scripts/*.mjs 零第三方依赖、无测试夹具混入 skill 目录；
// ④ 安装器真装到临时项目后，目标副本可脱离本仓库独立运行 export-docx.mjs。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const skillsRoot = path.join(repoRoot, 'dw-system', 'skills')
const humanRoot = path.join(skillsRoot, 'dw-prd-human')
const read = (...parts) => readFileSync(path.join(...parts), 'utf8')

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const abs = path.join(dir, entry)
    if (statSync(abs).isDirectory()) walkFiles(abs, out)
    else out.push(abs)
  }
  return out
}

/** 校验人读 PRD 模板必备骨架（供正向断言与反向自检共用）。 */
function checkTemplateSkeleton(content) {
  const issues = []
  if (content.startsWith('---\n') || content.startsWith('---\r\n')) {
    issues.push('人读模板默认 MUST NOT 带 YAML frontmatter')
  }
  const requiredSections = [
    '概述', '背景与目标', '范围', '功能清单', '术语',
    '通用规则', '功能说明', '交互说明', '操作规则', '业务规则', '异常情况',
    '关键验收场景', '待确认问题清单', '已关闭问题', '后续版本储备', '版本记录',
  ]
  for (const sec of requiredSections) {
    if (!content.includes(sec)) issues.push(`缺少必备小节：${sec}`)
  }
  if (!/<!--\s*proto:/.test(content) || !/<!--\s*proto-grid:/.test(content)) {
    issues.push('模板缺少 proto / proto-grid 配图指令示范')
  }
  return issues
}

test('dw-prd-human frontmatter 合规，且与 dw-prd / dw-workflow 形成双向分流接线', () => {
  const entry = read(humanRoot, 'SKILL.md')
  const fmMatch = entry.match(/^---\n([\s\S]*?)\n---/)
  assert.ok(fmMatch, 'dw-prd-human/SKILL.md 缺少 YAML frontmatter')
  const fm = fmMatch[1]
  assert.match(fm, /^name:\s*dw-prd-human$/m, 'name 必须与目录名 dw-prd-human 一致')
  const descMatch = fm.match(/^description:\s*"([\s\S]*?)"$/m)
  assert.ok(descMatch, 'description 缺失')
  const desc = descMatch[1]
  assert.ok(desc.length > 40 && desc.length <= 1024, `description 长度越界：${desc.length}`)
  assert.ok(!/[<>]/.test(desc), 'description 不得含尖括号')
  assert.match(desc, /dw-prd\b/, 'description 必须明确排除面向 AI 开发的 dw-prd 边界')
  assert.match(desc, /dw-workflow\b/, 'description 必须明确排除已有 PRD 做研发设计的 dw-workflow 边界')

  // 反向：dw-prd frontmatter description 与 dw-workflow 归属表/技能加载表也必须点名 dw-prd-human
  const prdEntry = read(skillsRoot, 'dw-prd', 'SKILL.md')
  const prdFm = prdEntry.match(/^---\n([\s\S]*?)\n---/)
  assert.ok(prdFm, 'dw-prd/SKILL.md 缺少 YAML frontmatter')
  const prdDesc = prdFm[1].match(/^description:\s*"([\s\S]*?)"$/m)
  assert.ok(prdDesc, 'dw-prd/SKILL.md 缺少 description')
  assert.match(prdDesc[1], /dw-prd-human/, 'dw-prd/SKILL.md 必须在 frontmatter description 中区分 dw-prd-human')

  const wfEntry = read(skillsRoot, 'dw-workflow', 'SKILL.md')
  const ownStart = wfEntry.indexOf('## 归属表')
  const ownEnd = wfEntry.indexOf('## 路由', ownStart)
  assert.ok(ownStart > 0 && ownEnd > ownStart, 'dw-workflow/SKILL.md 找不到归属表段')
  assert.match(wfEntry.slice(ownStart, ownEnd), /`dw-prd-human`/, 'dw-workflow 归属表必须登记 dw-prd-human')

  const stepStart = wfEntry.indexOf('## 到哪一步用哪个 skill')
  assert.ok(stepStart > 0, 'dw-workflow/SKILL.md 找不到到哪一步用哪个 skill 段')
  assert.match(wfEntry.slice(stepStart), /`dw-prd-human`/, 'dw-workflow 到哪一步用哪个 skill 必须点名 dw-prd-human')
})

test('人读模板骨架完备且默认无 YAML frontmatter（含反向自检）', () => {
  const tpl = read(humanRoot, 'assets', 'templates', 'human-prd.md')
  assert.deepEqual(checkTemplateSkeleton(tpl), [])

  // 反向自检：植入 frontmatter 或删掉五段式任一节必判红
  const badWithFm = `---\nlifecycle: active\n---\n${tpl}`
  assert.ok(checkTemplateSkeleton(badWithFm).some((x) => x.includes('frontmatter')), '反向自检：带 frontmatter 应判红')
  const badMissing = tpl.replace(/异常情况/g, '其他说明')
  assert.ok(checkTemplateSkeleton(badMissing).some((x) => x.includes('异常情况')), '反向自检：缺异常情况节应判红')
})

test('dw-prd-human 四份分册与资产一层直达，含案例、排错表与复核跳冲突轴规则', () => {
  const entry = read(humanRoot, 'SKILL.md')
  const expectedRefs = [
    'references/00-人读PRD生成流程.md',
    'references/写作与排版纪律.md',
    'references/人读PRD复核与质量清单.md',
    'references/导出与配图工具.md',
  ]
  for (const rel of expectedRefs) {
    assert.ok(existsSync(path.join(humanRoot, ...rel.split('/'))), `缺少分册：${rel}`)
    assert.ok(entry.includes(rel), `SKILL.md 必须一层直达点名 ${rel}`)
  }
  assert.ok(entry.includes('assets/templates/human-prd.md'), 'SKILL.md 必须点名模板路径')
  assert.ok(entry.includes('scripts/export-docx.mjs'), 'SKILL.md 必须点名导出脚本路径')

  const flow = read(humanRoot, 'references', '00-人读PRD生成流程.md')
  assert.match(flow, /模式一/, '流程分册必须覆盖从零梳理模式')
  assert.match(flow, /模式二/, '流程分册必须覆盖转写整理模式')
  assert.match(flow, /模式三/, '流程分册必须覆盖评审迭代升版模式')
  assert.match(flow, /案例一[\s\S]*案例二/, '超过三步的流程必须配至少两个案例')

  const review = read(humanRoot, 'references', '人读PRD复核与质量清单.md')
  assert.match(review, /自洽轴/, '复核分册必须定义自洽轴')
  assert.match(review, /冲突轴/, '复核分册必须定义冲突轴')
  assert.match(review, /跳过冲突轴/, '复核分册必须说明无代码仓或快速初稿跳过冲突轴并留痕的规则')

  const toolDoc = read(humanRoot, 'references', '导出与配图工具.md')
  assert.match(toolDoc, /症状.*原因.*解法/, '导出工具指南必须包含症状→原因→解法排错表')
  assert.match(toolDoc, /--no-render/, '导出工具指南必须记录 --no-render 参数')
  assert.match(toolDoc, /--check/, '导出工具指南必须记录 --check 参数')
})

test('dw-prd-human 部署内聚且零第三方 npm 依赖、不含测试与夹具文件', () => {
  const all = walkFiles(humanRoot)
  assert.ok(all.length >= 10, `dw-prd-human 文件数异常偏少（${all.length}），检查是否空跑`)
  for (const abs of all) {
    const rel = path.relative(humanRoot, abs).split(path.sep).join('/')
    assert.ok(!rel.includes('node_modules/'), `skill 目录不得包含 node_modules：${rel}`)
    assert.ok(!/\.test\.m?js$/i.test(rel), `测试文件不得放进 skill 目录：${rel}`)
    assert.ok(!/(^|\/)(fixtures|test|tests|__tests__)\//.test(rel), `测试与夹具目录不得放进 skill 目录：${rel}`)
    if (rel.endsWith('.mjs') || rel.endsWith('.js')) {
      const code = readFileSync(abs, 'utf8')
      for (const m of code.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
        const spec = m[1]
        assert.ok(
          spec.startsWith('node:') || spec.startsWith('./') || spec.startsWith('../'),
          `${rel} 违反零第三方依赖，import 了外部包：${spec}`,
        )
        assert.ok(!spec.includes('../../..'), `${rel} 不得跨出 skill 根目录引用：${spec}`)
      }
    }
  }
})

test('install.mjs 自动复制 dw-prd-human 到目标项目，且目标副本可脱离本仓库独立导出 .docx', () => {
  const target = mkdtempSync(path.join(tmpdir(), 'dw-prd-human-install-'))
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
    assert.equal(inst.status, 0, 'install.mjs 执行失败：\n' + inst.stdout + '\n' + inst.stderr)

    const installedSkill = path.join(target, '.agents', 'skills', 'dw-prd-human')
    const installedScript = path.join(installedSkill, 'scripts', 'export-docx.mjs')
    assert.ok(existsSync(path.join(installedSkill, 'SKILL.md')), '目标项目缺少 dw-prd-human/SKILL.md')
    assert.ok(existsSync(installedScript), '目标项目缺少 dw-prd-human/scripts/export-docx.mjs')

    const help = spawnSync(process.execPath, [installedScript, '--help'], { encoding: 'utf8', timeout: 10000 })
    assert.equal(help.status, 0, help.stderr)
    assert.match(help.stdout, /人读版 PRD 导出与机检工具/)

    const sampleMd = path.join(target, 'sample.md')
    const sampleDocx = path.join(target, 'sample.docx')
    writeFileSync(sampleMd, '# 实装验证-V1.0\n\n## 1. 概述\n\n测试安装后的独立导出能力。\n')
    const exp = spawnSync(
      process.execPath,
      [installedScript, sampleMd, '-o', sampleDocx, '--no-render', '--json'],
      { encoding: 'utf8', timeout: 15000 },
    )
    assert.equal(exp.status, 0, exp.stderr)
    assert.equal(JSON.parse(exp.stdout).ok, true)
    assert.ok(existsSync(sampleDocx), '安装后的副本必须能独立写出 .docx')
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
})
