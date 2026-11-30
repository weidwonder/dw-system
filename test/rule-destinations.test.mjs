// 规范去向清单闸：分支起点里含规范词的整份规范文件，若现在已不存在（删除或改名），去向清单里 MUST 有交代。
//
// 粒度是整份文件，不是小节：文件内部的小节删改、合并、改名由代码评审门的 skill 原则轴按
// `dw-prose` 的完整命题规则判；本闸只保证"没有一份含规范词的规范文件无声消失"。逐节登记去向
// 会把精简本身变成先改清单的维护负担，所以本闸不再逐节核对。
//
// 受管文件：skills 树下的 markdown 与仓库根 CLAUDE.md（见 SKILL_TREES）。
// 去向清单：`docs/report/*规范去向清单.md` 里表头为 `| 原位置 | 去向 | 说明 |` 的表。
//   原位置  `<路径>`（整份文件） | `<前缀>/**`（整棵子树） | `<路径> § <标题>`（小节行：可以写，本闸只解析不核对，也不算覆盖整份文件）
//   去向    `<路径>` | `<路径> § <标题>` | `<前缀>/**` | `并入 <路径>[ § <标题>]` | `删除`（说明列 MUST 非空）
// 只有用来覆盖消失文件的那一行才核对去向；既有清单里其余的行继续合法，不因后来的改名判红。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SKILL_TREES = [/^ai-dev-system\/skills\/.+\.md$/, /^dw-system\/skills\/.+\.md$/, /^CLAUDE\.md$/]
const NORMATIVE = /\b(MUST|SHOULD)\b/

const git = args =>
  execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  })

/** 按 `##` / `###` 切小节（跳过代码围栏），返回 [{heading, body}]。只用来核对去向里写的标题。 */
export function sectionsOf(raw) {
  const out = []
  let current = null
  let fenced = false
  for (const line of raw.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) fenced = !fenced
    const m = !fenced && /^(#{2,3})\s+(.+?)\s*$/.exec(line)
    if (m) {
      current = { heading: m[2].trim(), body: '' }
      out.push(current)
    } else if (current) {
      current.body += line + '\n'
    }
  }
  return out
}

/** 清单单元格整格包在反引号里，解析时去掉了；标题自带的反引号同样去掉再比。 */
const plain = heading => heading.replace(/`/g, '')

/** 解析去向清单里的全部表行。 */
export function parseLedger(raw) {
  const rows = []
  let inTable = false
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) { inTable = false; continue }
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
    if (cells[0] === '原位置' && cells[1] === '去向') { inTable = true; continue }
    if (!inTable || /^-+$/.test(cells[0].replace(/[:\s]/g, ''))) continue
    rows.push({ from: cells[0].replace(/`/g, ''), to: (cells[1] || '').replace(/`/g, ''), note: cells[2] || '' })
  }
  return rows
}

const splitSpec = spec => {
  const i = spec.indexOf(' § ')
  return i < 0 ? { file: spec.trim(), heading: null } : { file: spec.slice(0, i).trim(), heading: spec.slice(i + 3).trim() }
}

/**
 * @param goneFiles string[] 起点里含规范词、现在已不存在的文件
 * @param hasHeading (file, heading) => boolean，判当前工作区里某文件是否有某标题
 * @param fileExists (file) => boolean
 */
export function unresolved(goneFiles, ledger, hasHeading, fileExists) {
  const failures = []
  const fileRows = new Map()
  const prefixRows = []
  for (const row of ledger) {
    if (row.from.endsWith('/**')) prefixRows.push(row)
    else if (!row.from.includes(' § ')) fileRows.set(row.from, row)
  }
  for (const file of goneFiles) {
    const row = fileRows.get(file) ?? prefixRows.find(r => file.startsWith(r.from.slice(0, -2)))
    if (!row) { failures.push(`${file}：整份文件已不在原处，去向清单里没有交代`); continue }
    if (row.to === '删除') {
      if (!row.note) failures.push(`${file}：去向写「删除」但说明列为空`)
      continue
    }
    if (row.from.endsWith('/**')) {
      if (!row.to.endsWith('/**')) { failures.push(`${file}：子树行的去向也要写成「<前缀>/**」→ ${row.to}`); continue }
      const mapped = row.to.slice(0, -2) + file.slice(row.from.length - 2)
      if (!fileExists(mapped)) failures.push(`${file}：按子树行映射到的文件不存在 → ${mapped}`)
      continue
    }
    const dest = splitSpec(row.to.replace(/^并入\s*/, ''))
    if (!fileExists(dest.file)) { failures.push(`${file}：去向文件不存在 → ${dest.file}`); continue }
    if (dest.heading && !hasHeading(dest.file, dest.heading)) failures.push(`${file}：去向里找不到标题 → ${dest.file} § ${dest.heading}`)
  }
  return failures
}

function baseRef() {
  for (const ref of ['main', 'origin/main']) {
    try { return git(['merge-base', 'HEAD', ref]).trim() } catch { /* 该 ref 不存在，试下一个 */ }
  }
  return null
}

test('分支起点里每份含规范词、现已不存在的规范文件都有去处', () => {
  const base = baseRef()
  if (!base) {
    console.log('# 本闸未生效：取不到分支起点（main / origin/main 都不存在）')
    return
  }
  const baseFiles = git(['ls-tree', '-r', '--name-only', base]).split('\n').filter(f => SKILL_TREES.some(re => re.test(f)))
  const gone = baseFiles.filter(f => !fs.existsSync(path.join(repoRoot, f)) && NORMATIVE.test(git(['show', `${base}:${f}`])))
  const reportDir = path.join(repoRoot, 'docs', 'report')
  const ledger = fs.existsSync(reportDir)
    ? fs.readdirSync(reportDir).filter(f => f.endsWith('规范去向清单.md'))
        .flatMap(f => parseLedger(fs.readFileSync(path.join(reportDir, f), 'utf8')))
    : []
  const cache = new Map()
  const headingsOf = file => {
    if (!cache.has(file)) {
      const abs = path.join(repoRoot, file)
      cache.set(file, fs.existsSync(abs) ? new Set(sectionsOf(fs.readFileSync(abs, 'utf8')).map(s => plain(s.heading))) : null)
    }
    return cache.get(file)
  }
  const failures = unresolved(
    gone, ledger,
    (file, heading) => headingsOf(file)?.has(plain(heading)) ?? false,
    file => headingsOf(file) !== null,
  )
  console.log(`# 起点受管文件 ${baseFiles.length} 份，其中含规范词且已不在原处 ${gone.length} 份；去向清单 ${ledger.length} 行`)
  assert.deepEqual(failures, [], `\n${failures.join('\n')}\n每份消失的规范文件 MUST 在 docs/report/*规范去向清单.md 里写明：搬到哪 / 并进哪 / 删除及理由。`)
})

test('自检：删了含规范词的整份文件且清单无交代 → 判红；有交代且去向存在 → 通过', () => {
  const none = () => false
  assert.equal(unresolved(['a/x.md'], [], none, none).length, 1)
  const ledger = [{ from: 'a/x.md', to: 'b/y.md', note: '改名' }]
  assert.deepEqual(unresolved(['a/x.md'], ledger, none, f => f === 'b/y.md'), [])
  const merged = [{ from: 'a/x.md', to: '并入 b/y.md § 门禁', note: '' }]
  assert.deepEqual(unresolved(['a/x.md'], merged, (f, h) => f === 'b/y.md' && h === '门禁', f => f === 'b/y.md'), [])
})

test('自检：小节行不算覆盖整份文件', () => {
  const ledger = [{ from: 'a/x.md § 门禁', to: 'b/y.md § 门禁', note: '' }]
  assert.equal(unresolved(['a/x.md'], ledger, () => true, () => true).length, 1)
})

test('自检：去向指向不存在的位置、「删除」缺理由 → 判红', () => {
  const gone = unresolved(['a/x.md'], [{ from: 'a/x.md', to: 'b/y.md § 门禁', note: '' }], () => false, () => false)
  assert.match(gone[0], /去向文件不存在/)
  const noHeading = unresolved(['a/x.md'], [{ from: 'a/x.md', to: 'b/y.md § 门禁', note: '' }], () => false, f => f === 'b/y.md')
  assert.match(noHeading[0], /找不到标题/)
  const noReason = unresolved(['a/x.md'], [{ from: 'a/x.md', to: '删除', note: '' }], () => false, () => false)
  assert.match(noReason[0], /说明列为空/)
  assert.deepEqual(unresolved(['a/x.md'], [{ from: 'a/x.md', to: '删除', note: '副本已取消' }], () => false, () => false), [])
})

test('自检：子树前缀行按映射后的文件核对', () => {
  const ledger = [{ from: 'old/**', to: 'new/**', note: '机械更名' }]
  assert.deepEqual(unresolved(['old/s/a.md'], ledger, () => false, f => f === 'new/s/a.md'), [])
  assert.match(unresolved(['old/s/b.md'], ledger, () => false, f => f === 'new/s/a.md')[0], /映射到的文件不存在/)
})

test('自检：清单解析只认表头为「原位置 | 去向 | 说明」的表，既有清单都解析得出行', () => {
  const rows = parseLedger('| 原位置 | 去向 | 说明 |\n|---|---|---|\n| `a.md § 甲` | 删除 | 副本 |\n\n| 别的 | 表 |\n|---|---|\n| x | y |\n')
  assert.deepEqual(rows, [{ from: 'a.md § 甲', to: '删除', note: '副本' }])
  const reportDir = path.join(repoRoot, 'docs', 'report')
  for (const f of fs.readdirSync(reportDir).filter(f => f.endsWith('规范去向清单.md'))) {
    assert.ok(parseLedger(fs.readFileSync(path.join(reportDir, f), 'utf8')).length > 0, `${f} 一行也解析不出来`)
  }
})
