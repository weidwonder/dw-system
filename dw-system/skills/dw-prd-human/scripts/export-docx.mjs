#!/usr/bin/env node
// 人读版 PRD 导出与结构机检工具（dw-prd-human，零第三方依赖）。
// 用法：node export-docx.mjs --help
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { checkMarkdown, parseMarkdown } from './lib/markdown.mjs'
import { captureProtoShot, findBrowser, findMmdc, readImageSize, renderMermaid } from './lib/render.mjs'
import { buildDocx } from './lib/docx.mjs'
import { exportMarkdownToCsv } from './lib/csv.mjs'

export const HELP = `人读版 PRD 导出与机检工具（dw-prd-human）

用法：
  node export-docx.mjs <input.md> [选项]

选项：
  -o, --output <path>     输出 .docx 路径（默认与输入同目录同名，后缀改 .docx；--csv-only 且未传 --csv 时作 CSV 路径）
  --csv <path>            同步导出 Excel 可直接打开的 UTF-8 BOM .csv 表格文件到 <path>
  --csv-only              仅导出 .csv 表格文件，不生成 .docx（跳过浏览器与 mmdc 渲染）
  --prototype <path>      关联 HTML 原型文件路径（供 proto / proto-grid 指令自动截屏）
  --assets-dir <dir>      保留渲染生成的 PNG 配图目录（不传时用临时目录并在结束后清理）
  --no-render             禁用浏览器与 mmdc 渲染，纯离线生成 .docx（配图降级为占位卡片）
  --chrome <path>         显式指定 Chrome / Edge / Chromium 路径（或用环境变量 CHROME_BIN）
  --mmdc <path>           显式指定 Mermaid CLI 路径（或用环境变量 MMDC_BIN）
  --check                 仅校验 Markdown 源稿（占位符、章节与表号引用、配图与屏名），不写 .docx / .csv
  --json                  以 JSON 输出执行摘要
  -h, --help              打印帮助

退出码：
  0  成功
  1  机检发现错误或导出失败
  2  命令行参数错误或输入文件不存在
`

export function parseArgs(argv) {
  const opts = {
    input: '',
    output: '',
    csv: '',
    csvOnly: false,
    prototype: '',
    assetsDir: '',
    noRender: false,
    chrome: '',
    mmdc: '',
    check: false,
    json: false,
    help: false,
  }
  const valueFlags = new Set(['-o', '--output', '--csv', '--prototype', '--assets-dir', '--chrome', '--mmdc'])

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      opts.help = true
    } else if (arg === '--no-render') {
      opts.noRender = true
    } else if (arg === '--csv-only') {
      opts.csvOnly = true
    } else if (arg === '--check') {
      opts.check = true
    } else if (arg === '--json') {
      opts.json = true
    } else if (valueFlags.has(arg)) {
      const next = argv[i + 1]
      if (next === undefined || !next.trim() || next.startsWith('-')) {
        return { error: `选项 ${arg} 缺少参数值` }
      }
      i += 1
      if (arg === '-o' || arg === '--output') opts.output = next
      else if (arg === '--csv') opts.csv = next
      else if (arg === '--prototype') opts.prototype = next
      else if (arg === '--assets-dir') opts.assetsDir = next
      else if (arg === '--chrome') opts.chrome = next
      else if (arg === '--mmdc') opts.mmdc = next
    } else if (arg.startsWith('--') && arg.includes('=')) {
      const eq = arg.indexOf('=')
      const k = arg.slice(0, eq)
      const v = arg.slice(eq + 1)
      if (!valueFlags.has(k)) return { error: `未知选项：${k}` }
      if (!v.trim()) return { error: `选项 ${k} 缺少参数值` }
      if (k === '--output') opts.output = v
      else if (k === '--csv') opts.csv = v
      else if (k === '--prototype') opts.prototype = v
      else if (k === '--assets-dir') opts.assetsDir = v
      else if (k === '--chrome') opts.chrome = v
      else if (k === '--mmdc') opts.mmdc = v
    } else if (arg.startsWith('-')) {
      return { error: `未知选项：${arg}` }
    } else if (!opts.input) {
      opts.input = arg
    } else {
      return { error: `多余的位置参数：${arg}` }
    }
  }

  return { opts }
}

function replaceExt(inputAbs, newExt) {
  const ext = path.extname(inputAbs)
  return ext ? `${inputAbs.slice(0, -ext.length)}${newExt}` : `${inputAbs}${newExt}`
}

/** 归一化路径用于文件身份比对：解已存在祖先软链，并在大小写不敏感平台统一小写。 */
function canonicalPathKey(targetPath) {
  const abs = path.resolve(targetPath)
  let resolved = abs
  if (existsSync(abs)) {
    try {
      resolved = realpathSync(abs)
    } catch {
      resolved = abs
    }
  } else {
    const suffix = []
    let cur = abs
    while (true) {
      const parent = path.dirname(cur)
      if (parent === cur) break
      suffix.unshift(path.basename(cur))
      cur = parent
      if (existsSync(cur)) {
        try {
          resolved = path.join(realpathSync(cur), ...suffix)
        } catch {
          resolved = abs
        }
        break
      }
    }
  }
  const normalized = resolved.replace(/\\/g, '/')
  return (process.platform === 'win32' || process.platform === 'darwin')
    ? normalized.toLowerCase()
    : normalized
}

function safeUnlink(filePath) {
  if (!filePath) return ''
  try {
    rmSync(filePath, { force: true })
    return ''
  } catch (err) {
    return err.message
  }
}

function safeRemoveDir(dirPath) {
  if (!dirPath) return ''
  try {
    rmSync(dirPath, { recursive: true, force: true })
    return ''
  } catch (err) {
    return err.message
  }
}

function isAncestorPath(parentKey, childKey) {
  if (!parentKey || !childKey || parentKey === childKey) return false
  const prefix = parentKey.endsWith('/') ? parentKey : `${parentKey}/`
  return childKey.startsWith(prefix)
}

function pathsConflict(aKey, bKey) {
  return aKey === bKey || isAncestorPath(aKey, bKey) || isAncestorPath(bKey, aKey)
}

function hasPathConflict(targetKey, keySet) {
  for (const k of keySet) {
    if (pathsConflict(targetKey, k)) return true
  }
  return false
}

function sameFileIdentity(filePath, expectedStat, expectedBuf) {
  try {
    const st = statSync(filePath)
    if (!st.isFile()) return false
    if (st.size !== expectedStat.size) return false
    if (st.dev !== expectedStat.dev || st.ino !== expectedStat.ino) return false
    return Buffer.compare(readFileSync(filePath), expectedBuf) === 0
  } catch {
    return false
  }
}

function formatWriteError(label, targetAbs, err, cleanupErr = '') {
  const lockHint = (err && (err.code === 'EBUSY' || err.code === 'EPERM'))
    ? '；请关闭正打开该文件的 Word / Excel / WPS 后重跑'
    : ''
  const cleanNote = cleanupErr ? `（临时文件清理失败：${cleanupErr}）` : ''
  return `写入${label}失败（${targetAbs}）：${err.message}${lockHint}${cleanNote}`
}

function checkOutputNotDirectory(targetAbs, label) {
  if (existsSync(targetAbs)) {
    try {
      if (statSync(targetAbs).isDirectory()) {
        return `写入${label}失败（${targetAbs}）：目标路径是已存在的目录`
      }
    } catch {
      // 交由后续写盘报错处理
    }
  }
  return ''
}

function stageAtomicFile(targetAbs, data, label) {
  const dirErr = checkOutputNotDirectory(targetAbs, label)
  if (dirErr) return { ok: false, error: dirErr }
  const outDir = path.dirname(targetAbs)
  let tmpOut = ''
  try {
    mkdirSync(outDir, { recursive: true })
    tmpOut = path.join(outDir, `.${path.basename(targetAbs)}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`)
    writeFileSync(tmpOut, data)
    return { ok: true, tmpOut }
  } catch (err) {
    const cleanErr = safeUnlink(tmpOut)
    return { ok: false, error: formatWriteError(label, targetAbs, err, cleanErr) }
  }
}

function writeAtomicFile(targetAbs, data, label) {
  const staged = stageAtomicFile(targetAbs, data, label)
  if (!staged.ok) return staged
  try {
    renameSync(staged.tmpOut, targetAbs)
    return { ok: true }
  } catch (err) {
    const cleanErr = safeUnlink(staged.tmpOut)
    return { ok: false, error: formatWriteError(label, targetAbs, err, cleanErr) }
  }
}

const SLEEP_SAB = new Int32Array(new SharedArrayBuffer(4))

/** 轻量跨进程排他锁（基于 O_CREAT|O_EXCL 原子建锁文件，覆盖双导提交与回滚窗口，超时释放防死锁）。 */
function acquireTargetLock(targetAbs, timeoutMs = 2000, staleMs = 30000) {
  const lockDir = path.dirname(targetAbs)
  mkdirSync(lockDir, { recursive: true })
  const lockPath = path.join(lockDir, `.${path.basename(targetAbs)}.dw-export.lock`)
  const deadline = Date.now() + timeoutMs
  while (true) {
    try {
      const fd = openSync(lockPath, 'wx')
      try {
        writeFileSync(fd, `${process.pid}\n${Date.now()}\n`)
      } finally {
        closeSync(fd)
      }
      return { ok: true, lockPath }
    } catch (err) {
      if (err.code !== 'EEXIST') {
        return { ok: false, error: `创建输出互斥锁失败（${lockPath}）：${err.message}` }
      }
      let retryNow = false
      try {
        const st = statSync(lockPath)
        if (Date.now() - st.mtimeMs > staleMs && !safeUnlink(lockPath)) {
          retryNow = true
        }
      } catch (statErr) {
        if (statErr && statErr.code === 'ENOENT') retryNow = true
      }
      if (Date.now() >= deadline) {
        return { ok: false, error: `目标文件正被另一导出进程占用（锁超时：${lockPath}）` }
      }
      if (!retryNow) Atomics.wait(SLEEP_SAB, 0, 0, 20)
    }
  }
}

/**
 * 双导事务提交（导出供测试注入异常验证回滚与并发归属保护）：
 * 在输出目录排他锁下依次提交 Word 与 CSV；若 CSV 提交失败，仅在核验当前 Word 仍属本进程提交时回滚旧 Word。
 */
export function commitDualOutputs({ outputAbs, csvOutAbs, docxBuffer, csvBuf, renameFn = renameSync, lockTimeoutMs = 2000 }) {
  const stagedDocx = stageAtomicFile(outputAbs, docxBuffer, '输出文件')
  if (!stagedDocx.ok) return { ok: false, error: stagedDocx.error }
  const stagedCsv = stageAtomicFile(csvOutAbs, csvBuf, 'CSV 文件')
  if (!stagedCsv.ok) {
    const cleanErr = safeUnlink(stagedDocx.tmpOut)
    return { ok: false, error: cleanErr ? `${stagedCsv.error}（临时文件清理失败：${cleanErr}）` : stagedCsv.error }
  }

  let stagedDocxStat = null
  try {
    stagedDocxStat = statSync(stagedDocx.tmpOut)
  } catch (err) {
    safeUnlink(stagedDocx.tmpOut)
    safeUnlink(stagedCsv.tmpOut)
    return { ok: false, error: formatWriteError('输出文件', outputAbs, err) }
  }

  const lock = acquireTargetLock(outputAbs, lockTimeoutMs)
  if (!lock.ok) {
    safeUnlink(stagedDocx.tmpOut)
    safeUnlink(stagedCsv.tmpOut)
    return { ok: false, error: lock.error }
  }

  let bakDocx = ''
  let docxCommitted = false
  const cleanupWarnings = []
  try {
    if (existsSync(outputAbs)) {
      const existingStat = statSync(outputAbs)
      if (!existingStat.isFile()) {
        throw new Error('目标路径不是普通文件')
      }
      bakDocx = path.join(path.dirname(outputAbs), `.${path.basename(outputAbs)}.bak-${process.pid}-${randomBytes(4).toString('hex')}`)
      renameFn(outputAbs, bakDocx)
    }
    renameFn(stagedDocx.tmpOut, outputAbs)
    docxCommitted = true
    renameFn(stagedCsv.tmpOut, csvOutAbs)
    const rmBakErr = safeUnlink(bakDocx)
    if (rmBakErr) cleanupWarnings.push(`旧 Word 备份清理失败（${bakDocx}）：${rmBakErr}`)
    return { ok: true, cleanupWarnings }
  } catch (err) {
    const cleanNotes = []
    if (docxCommitted) {
      // 回滚前校验当前 outputAbs 归属，防止外部进程绕过锁替换文件后被误删
      if (sameFileIdentity(outputAbs, stagedDocxStat, docxBuffer)) {
        const rmNew = safeUnlink(outputAbs)
        if (rmNew) cleanNotes.push(rmNew)
        if (bakDocx && existsSync(bakDocx)) {
          try { renameFn(bakDocx, outputAbs) } catch (re) { cleanNotes.push(`回滚旧 Word 失败：${re.message}`) }
        }
      } else {
        cleanNotes.push('检测到 Word 输出已被其他进程更新，已跳过回滚并保留新文件')
        const rmBak = safeUnlink(bakDocx)
        if (rmBak) cleanNotes.push(`清理旧 Word 备份失败：${rmBak}`)
      }
    } else if (bakDocx && existsSync(bakDocx) && !existsSync(outputAbs)) {
      try { renameFn(bakDocx, outputAbs) } catch (re) { cleanNotes.push(`恢复旧 Word 失败：${re.message}`) }
    }
    const rmTmp1 = safeUnlink(stagedDocx.tmpOut)
    const rmTmp2 = safeUnlink(stagedCsv.tmpOut)
    if (rmTmp1) cleanNotes.push(rmTmp1)
    if (rmTmp2) cleanNotes.push(rmTmp2)
    const targetLabel = docxCommitted ? 'CSV 文件' : '输出文件'
    const targetPath = docxCommitted ? csvOutAbs : outputAbs
    return { ok: false, error: formatWriteError(targetLabel, targetPath, err, cleanNotes.join('；')) }
  } finally {
    const rmLockErr = safeUnlink(lock.lockPath)
    if (rmLockErr) cleanupWarnings.push(`输出互斥锁清理失败（${lock.lockPath}）：${rmLockErr}`)
  }
}

const INLINE_IMG_RE = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g

function addReadOnlyFile(targetPath, set) {
  if (!targetPath) return
  const abs = path.resolve(targetPath)
  // 忽略指向已存在目录的坏图片/坏路径引用（例如 `![](./)`），避免将整个项目目录误锁为只读祖先
  if (existsSync(abs)) {
    try {
      if (statSync(abs).isDirectory()) return
    } catch {
      // 忽略状态探测异常，保守按路径保护
    }
  }
  set.add(canonicalPathKey(abs))
}

function collectInlineImagesFromText(text, inputDir, set) {
  if (!text) return
  for (const m of String(text).matchAll(INLINE_IMG_RE)) {
    const src = m[1]
    if (src && !/^https?:\/\//i.test(src)) {
      addReadOnlyFile(path.resolve(inputDir, src), set)
    }
  }
}

/** 收集所有只读输入路径（源 Markdown、关联原型与独立/行内本地引用图片），防止输出或渲染产物误覆盖输入资产。 */
function collectReadOnlyInputs(inputAbs, inputDir, protoAbs, parsed) {
  const set = new Set()
  addReadOnlyFile(inputAbs, set)
  if (protoAbs) addReadOnlyFile(protoAbs, set)
  for (const b of parsed.blocks || []) {
    if (b.type === 'proto' && b.file) addReadOnlyFile(path.resolve(inputDir, b.file), set)
    else if (b.type === 'proto_grid') {
      for (const it of b.items || []) {
        if (it.file) addReadOnlyFile(path.resolve(inputDir, it.file), set)
      }
    } else if (b.type === 'image' && b.src && !/^https?:\/\//i.test(b.src)) {
      addReadOnlyFile(path.resolve(inputDir, b.src), set)
    } else if (b.type === 'heading' || b.type === 'paragraph') {
      collectInlineImagesFromText(b.text, inputDir, set)
    } else if (b.type === 'list') {
      for (const it of b.items || []) collectInlineImagesFromText(it.text, inputDir, set)
    } else if (b.type === 'blockquote') {
      for (const ql of b.rawLines || []) collectInlineImagesFromText(ql.text, inputDir, set)
    } else if (b.type === 'table') {
      for (const h of b.rawHeaders || []) collectInlineImagesFromText(h, inputDir, set)
      for (const r of b.rawRows || []) {
        for (const c of r.cells || []) collectInlineImagesFromText(c, inputDir, set)
      }
    }
  }
  return set
}

/**
 * 执行 Markdown → Word (.docx) 导出或仅机检。
 */
export function exportDocx(rawOpts) {
  const inputAbs = path.resolve(rawOpts.input)
  if (!existsSync(inputAbs)) {
    return { exitCode: 2, error: `输入文件不存在：${inputAbs}` }
  }
  const inputDir = path.dirname(inputAbs)
  const protoAbs = rawOpts.prototype ? path.resolve(rawOpts.prototype) : ''
  let rawMd
  try {
    rawMd = readFileSync(inputAbs, 'utf8')
  } catch (err) {
    return { exitCode: 1, error: `读取输入文件失败（${inputAbs}）：${err.message}` }
  }
  const parsed = parseMarkdown(rawMd)
  const checkRes = checkMarkdown(parsed, { inputDir, prototypePath: protoAbs })

  if (rawOpts.check) {
    return {
      exitCode: checkRes.ok ? 0 : 1,
      payload: {
        mode: 'check',
        input: inputAbs,
        ok: checkRes.ok,
        errors: checkRes.errors,
        warnings: checkRes.warnings,
        stats: checkRes.stats,
      },
    }
  }

  const readOnlyInputs = collectReadOnlyInputs(inputAbs, inputDir, protoAbs, parsed)

  if (rawOpts.csvOnly) {
    const csvOutAbs = rawOpts.csv
      ? path.resolve(rawOpts.csv)
      : (rawOpts.output ? path.resolve(rawOpts.output) : replaceExt(inputAbs, '.csv'))
    if (hasPathConflict(canonicalPathKey(csvOutAbs), readOnlyInputs)) {
      return { exitCode: 2, error: `输出路径冲突：CSV 输出路径不得与输入或关联资源文件冲突（${csvOutAbs}）` }
    }
    const csvRes = exportMarkdownToCsv(parsed)
    if (!csvRes.ok) {
      return { exitCode: 1, error: csvRes.error }
    }
    const csvBuf = Buffer.from(csvRes.csv, 'utf8')
    const writeRes = writeAtomicFile(csvOutAbs, csvBuf, 'CSV 文件')
    if (!writeRes.ok) return { exitCode: 1, error: writeRes.error }
    return {
      exitCode: 0,
      payload: {
        mode: 'csv',
        input: inputAbs,
        csvOutput: csvOutAbs,
        ok: true,
        bytes: csvBuf.length,
        csvRows: csvRes.rowCount,
        csvTables: csvRes.tableCount,
        headers: csvRes.headers,
        checkErrors: checkRes.errors,
        checkWarnings: checkRes.warnings,
      },
    }
  }

  const outputAbs = rawOpts.output ? path.resolve(rawOpts.output) : replaceExt(inputAbs, '.docx')
  const csvOutAbs = rawOpts.csv ? path.resolve(rawOpts.csv) : ''
  const outputKey = canonicalPathKey(outputAbs)
  const csvOutKey = csvOutAbs ? canonicalPathKey(csvOutAbs) : ''

  if (hasPathConflict(outputKey, readOnlyInputs)) {
    return { exitCode: 2, error: `输出路径冲突：Word 输出路径不得与输入或关联资源文件冲突（${outputAbs}）` }
  }
  if (csvOutAbs) {
    if (hasPathConflict(csvOutKey, readOnlyInputs)) {
      return { exitCode: 2, error: `输出路径冲突：CSV 输出路径不得与输入或关联资源文件冲突（${csvOutAbs}）` }
    }
    if (pathsConflict(outputKey, csvOutKey)) {
      return { exitCode: 2, error: `输出路径冲突：Word 输出路径与 CSV 输出路径不能相同或互为父子路径（${outputAbs} ↔ ${csvOutAbs}）` }
    }
  }

  // 预检 --assets-dir 计划写出的渲染 PNG 路径，防止覆写只读本地图片或与主输出路径冲突
  if (rawOpts.assetsDir && !rawOpts.noRender) {
    const assetsAbs = path.resolve(rawOpts.assetsDir)
    let plannedProto = 0
    let plannedMermaid = 0
    for (const b of parsed.blocks || []) {
      if (b.type === 'proto') plannedProto += 1
      else if (b.type === 'proto_grid') plannedProto += (b.items || []).length
      else if (b.type === 'mermaid') plannedMermaid += 1
    }
    const plannedFiles = [
      ...Array.from({ length: plannedProto }, (_, idx) => path.join(assetsAbs, `proto-${String(idx + 1).padStart(2, '0')}.png`)),
      ...Array.from({ length: plannedMermaid }, (_, idx) => path.join(assetsAbs, `mermaid-${String(idx + 1).padStart(2, '0')}.png`)),
    ]
    for (const pf of plannedFiles) {
      const pfKey = canonicalPathKey(pf)
      if (hasPathConflict(pfKey, readOnlyInputs) || pathsConflict(pfKey, outputKey) || (csvOutKey && pathsConflict(pfKey, csvOutKey))) {
        return { exitCode: 2, error: `输出路径冲突：--assets-dir 渲染产物路径与只读资产或输出路径冲突（${pf}）` }
      }
    }
  }

  const outDirErr = checkOutputNotDirectory(outputAbs, '输出文件')
  if (outDirErr) return { exitCode: 1, error: outDirErr }
  if (csvOutAbs) {
    const csvDirErr = checkOutputNotDirectory(csvOutAbs, 'CSV 文件')
    if (csvDirErr) return { exitCode: 1, error: csvDirErr }
  }

  // 若需要同步导出 CSV，先预检表格可抽取性，避免写出 .docx 后才发现无表格失败留下半成品
  let prebuiltCsv = null
  if (csvOutAbs) {
    prebuiltCsv = exportMarkdownToCsv(parsed)
    if (!prebuiltCsv.ok) {
      return { exitCode: 1, error: prebuiltCsv.error }
    }
  }
  const keepAssets = Boolean(rawOpts.assetsDir)
  let workDir = ''
  let scratchDir = ''

  const resolvedAssets = new Map()
  const fallbacks = []
  let embeddedImages = 0
  let browserProbe = null
  let mmdcProbe = null
  let protoSeq = 0
  let mermaidSeq = 0

  const getBrowser = () => {
    if (browserProbe === null) browserProbe = findBrowser(rawOpts.chrome)
    return browserProbe
  }
  const getMmdc = () => {
    if (mmdcProbe === null) mmdcProbe = findMmdc(rawOpts.mmdc)
    return mmdcProbe
  }

  const resolveProtoItem = (item, line) => {
    const label = item.caption || item.label || item.screen || '原型界面'
    const targetProto = item.file ? path.resolve(inputDir, item.file) : protoAbs
    if (rawOpts.noRender) {
      const fb = {
        kind: 'prototype',
        line,
        label,
        reason: 'render_disabled',
        hint: '当前使用了 --no-render；去掉该选项并确保本机有 Chrome/Edge 即可自动嵌入原型截图',
      }
      fallbacks.push(fb)
      return {
        ok: false,
        title: `【原型配图占位：${label}】`,
        details: [
          `原型文件：${targetProto || '（未指定）'}`,
          `目标屏 / 状态：${item.screen || '整页'} / ${item.state || 'default'}`,
        ],
        hint: fb.hint,
      }
    }
    if (!targetProto || !existsSync(targetProto)) {
      const fb = {
        kind: 'prototype',
        line,
        label,
        reason: 'prototype_missing',
        hint: targetProto ? `原型文件不存在：${targetProto}` : '请通过 --prototype <文件.html> 或指令内 file 属性指定原型路径',
      }
      fallbacks.push(fb)
      return {
        ok: false,
        title: `【原型配图占位：${label}】`,
        details: [`目标屏 / 状态：${item.screen || '整页'} / ${item.state || 'default'}`],
        hint: fb.hint,
      }
    }
    const browser = getBrowser()
    if (!browser.bin) {
      const fb = {
        kind: 'prototype',
        line,
        label,
        reason: 'browser_unavailable',
        hint: `${browser.reason}；请在浏览器中打开原型查看，或安装 Chrome/Edge 后重跑导出命令`,
      }
      fallbacks.push(fb)
      return {
        ok: false,
        title: `【原型配图占位：${label}】`,
        details: [
          `原型文件：${path.basename(targetProto)}`,
          `目标屏 / 状态：${item.screen || '整页'} / ${item.state || 'default'}`,
        ],
        hint: fb.hint,
      }
    }

    protoSeq += 1
    const outPng = path.join(workDir, `proto-${String(protoSeq).padStart(2, '0')}.png`)
    const shot = captureProtoShot(item, {
      browserBin: browser.bin,
      protoPath: targetProto,
      workDir: scratchDir,
      outFile: outPng,
    })
    if (shot.ok) {
      embeddedImages += 1
      return shot
    }
    const fb = { kind: 'prototype', line, label, reason: shot.reason, hint: shot.hint }
    fallbacks.push(fb)
    return {
      ok: false,
      title: `【原型配图占位：${label}】`,
      details: [
        `原型文件：${path.basename(targetProto)}`,
        `目标屏 / 状态：${item.screen || '整页'} / ${item.state || 'default'}`,
      ],
      hint: shot.hint,
    }
  }

  let finalResult = null
  const cleanupWarnings = []
  try {
    try {
      workDir = keepAssets
        ? path.resolve(rawOpts.assetsDir)
        : mkdtempSync(path.join(tmpdir(), 'dw-prd-human-'))
      if (keepAssets) mkdirSync(workDir, { recursive: true })
      scratchDir = mkdtempSync(path.join(tmpdir(), 'dw-prd-human-scratch-'))
    } catch (err) {
      finalResult = { exitCode: 1, error: `准备渲染工作目录失败：${err.message}` }
      return finalResult
    }

    for (let idx = 0; idx < parsed.blocks.length; idx += 1) {
      const b = parsed.blocks[idx]

      if (b.type === 'image') {
        if (/^https?:\/\//i.test(b.src)) {
          const fb = {
            kind: 'image',
            line: b.line,
            label: b.alt || b.src,
            reason: 'image_missing',
            hint: `离线导出不下载远端图片（${b.src}），请保存到本地后改为相对路径`,
          }
          fallbacks.push(fb)
          resolvedAssets.set(idx, {
            ok: false,
            title: `【图片占位：${b.alt || b.src}】`,
            details: [`来源：${b.src}`],
            hint: fb.hint,
          })
          continue
        }
        const imgAbs = path.resolve(inputDir, b.src)
        if (!existsSync(imgAbs)) {
          const fb = {
            kind: 'image',
            line: b.line,
            label: b.alt || b.src,
            reason: 'image_missing',
            hint: `本地图片不存在：${imgAbs}`,
          }
          fallbacks.push(fb)
          resolvedAssets.set(idx, {
            ok: false,
            title: `【图片占位：${b.alt || b.src}】`,
            details: [`路径：${b.src}`],
            hint: fb.hint,
          })
          continue
        }
        let buf
        try {
          buf = readFileSync(imgAbs)
        } catch (err) {
          const fb = {
            kind: 'image',
            line: b.line,
            label: b.alt || b.src,
            reason: 'image_missing',
            hint: `无法读取本地图片（${imgAbs}）：${err.message}`,
          }
          fallbacks.push(fb)
          resolvedAssets.set(idx, {
            ok: false,
            title: `【图片占位：${b.alt || b.src}】`,
            details: [`路径：${b.src}`],
            hint: fb.hint,
          })
          continue
        }
        const meta = readImageSize(buf)
        if (!meta) {
          const fb = {
            kind: 'image',
            line: b.line,
            label: b.alt || b.src,
            reason: 'image_missing',
            hint: `不支持的图片格式或文件已损坏（仅支持 PNG / JPEG / GIF）：${b.src}`,
          }
          fallbacks.push(fb)
          resolvedAssets.set(idx, {
            ok: false,
            title: `【图片占位：${b.alt || b.src}】`,
            details: [`路径：${b.src}`],
            hint: fb.hint,
          })
          continue
        }
        embeddedImages += 1
        resolvedAssets.set(idx, { ok: true, buffer: buf, width: meta.width, height: meta.height, ext: meta.ext })
        continue
      }

      if (b.type === 'proto') {
        resolvedAssets.set(idx, resolveProtoItem(b, b.line))
        continue
      }

      if (b.type === 'proto_grid') {
        for (let k = 0; k < b.items.length; k += 1) {
          resolvedAssets.set(`${idx}:${k}`, resolveProtoItem(b.items[k], b.items[k].line))
        }
        continue
      }

      if (b.type === 'mermaid') {
        const label = b.caption || '业务流程图'
        if (rawOpts.noRender) {
          const fb = {
            kind: 'mermaid',
            line: b.line,
            label,
            reason: 'render_disabled',
            hint: '当前使用了 --no-render；去掉该选项并安装 mmdc 即可自动渲染流程图',
          }
          fallbacks.push(fb)
          resolvedAssets.set(idx, {
            ok: false,
            title: `【流程图占位：${label}】`,
            details: String(b.code || '').split('\n').slice(0, 12),
            hint: fb.hint,
          })
          continue
        }
        const mmdc = getMmdc()
        if (!mmdc.bin) {
          const fb = {
            kind: 'mermaid',
            line: b.line,
            label,
            reason: 'mmdc_unavailable',
            hint: `${mmdc.reason}；安装 @mermaid-js/mermaid-cli 后重跑即可自动嵌入流程图`,
          }
          fallbacks.push(fb)
          resolvedAssets.set(idx, {
            ok: false,
            title: `【流程图占位：${label}】`,
            details: String(b.code || '').split('\n').slice(0, 12),
            hint: fb.hint,
          })
          continue
        }
        mermaidSeq += 1
        const outPng = path.join(workDir, `mermaid-${String(mermaidSeq).padStart(2, '0')}.png`)
        const browser = getBrowser()
        const res = renderMermaid(b.code, {
          mmdcBin: mmdc.bin,
          browserBin: browser.bin || '',
          workDir: scratchDir,
          outFile: outPng,
        })
        if (res.ok) {
          embeddedImages += 1
          resolvedAssets.set(idx, res)
        } else {
          const fb = { kind: 'mermaid', line: b.line, label, reason: res.reason, hint: res.hint }
          fallbacks.push(fb)
          resolvedAssets.set(idx, {
            ok: false,
            title: `【流程图占位：${label}】`,
            details: String(b.code || '').split('\n').slice(0, 12),
            hint: res.hint,
          })
        }
      }
    }

    const docxBuffer = buildDocx({
      title: parsed.title || path.basename(inputAbs, path.extname(inputAbs)),
      blocks: parsed.blocks,
      resolvedAssets,
    })

    const payload = {
      mode: 'export',
      input: inputAbs,
      output: outputAbs,
      ok: true,
      bytes: docxBuffer.length,
      embeddedImages,
      fallbacks,
      checkErrors: checkRes.errors,
      checkWarnings: checkRes.warnings,
    }

    if (csvOutAbs && prebuiltCsv) {
      const csvBuf = Buffer.from(prebuiltCsv.csv, 'utf8')
      const commitRes = commitDualOutputs({ outputAbs, csvOutAbs, docxBuffer, csvBuf })
      if (!commitRes.ok) {
        finalResult = { exitCode: 1, error: commitRes.error }
        return finalResult
      }
      if (commitRes.cleanupWarnings.length > 0) cleanupWarnings.push(...commitRes.cleanupWarnings)
      payload.csvOutput = csvOutAbs
      payload.csvBytes = csvBuf.length
      payload.csvRows = prebuiltCsv.rowCount
      payload.csvTables = prebuiltCsv.tableCount
    } else {
      const writeDocxRes = writeAtomicFile(outputAbs, docxBuffer, '输出文件')
      if (!writeDocxRes.ok) {
        finalResult = { exitCode: 1, error: writeDocxRes.error }
        return finalResult
      }
    }

    finalResult = {
      exitCode: 0,
      payload,
    }
    return finalResult
  } finally {
    const errScratch = safeRemoveDir(scratchDir)
    if (errScratch) cleanupWarnings.push(`临时目录清理失败（${scratchDir}）：${errScratch}`)
    if (!keepAssets && workDir) {
      const errWork = safeRemoveDir(workDir)
      if (errWork) cleanupWarnings.push(`临时目录清理失败（${workDir}）：${errWork}`)
    }
    if (cleanupWarnings.length > 0 && finalResult) {
      if (finalResult.payload) {
        finalResult.payload.cleanupWarnings = cleanupWarnings
      } else {
        finalResult.cleanupWarnings = cleanupWarnings
        if (finalResult.error) finalResult.error = `${finalResult.error}（另：${cleanupWarnings.join('；')}）`
      }
    }
  }
}

function printHumanCheck(p) {
  for (const e of p.errors) {
    console.log(`[ERROR] 第 ${e.line} 行 (${e.code})：${e.message}\n        建议：${e.hint}`)
  }
  for (const w of p.warnings) {
    console.log(`[WARN]  第 ${w.line} 行 (${w.code})：${w.message}\n        建议：${w.hint}`)
  }
  const summary = `机检完成：${p.errors.length} 个错误，${p.warnings.length} 个警告` +
    `（标题 ${p.stats.headings} / 表格 ${p.stats.tables} / 本地图片 ${p.stats.images} / 原型配图 ${p.stats.protoShots} / Mermaid ${p.stats.mermaidBlocks}）`
  console.log(summary)
}

function printHumanCsv(p) {
  console.log(`已导出 CSV 表格：${p.csvOutput}（${(p.bytes / 1024).toFixed(1)} KB，共 ${p.csvRows} 条记录，合并 ${p.csvTables} 张表）`)
  if (p.checkErrors.length > 0) {
    console.log(`提示：源稿存在 ${p.checkErrors.length} 处结构校验问题，建议运行 --check 逐条修净后再交付评审。`)
  }
}

function printHumanExport(p) {
  console.log(`已导出 Word 文档：${p.output}（${(p.bytes / 1024).toFixed(1)} KB，嵌入图片 ${p.embeddedImages} 张）`)
  if (p.csvOutput) {
    console.log(`已同步导出 CSV 表格：${p.csvOutput}（${((p.csvBytes || 0) / 1024).toFixed(1)} KB，共 ${p.csvRows} 条记录，合并 ${p.csvTables} 张表）`)
  }
  if (p.fallbacks.length > 0) {
    console.log(`以下 ${p.fallbacks.length} 处配图已降级为占位卡片：`)
    for (const fb of p.fallbacks) {
      console.log(`  - 第 ${fb.line} 行「${fb.label}」(${fb.reason})：${fb.hint}`)
    }
  }
  if (p.checkErrors.length > 0) {
    console.log(`提示：源稿存在 ${p.checkErrors.length} 处结构校验问题，建议运行 --check 逐条修净后再交付评审。`)
  }
}

export function runCli(argv = process.argv.slice(2)) {
  const { opts, error } = parseArgs(argv)
  if (error) {
    console.error(`参数错误：${error}\n运行 --help 查看完整用法。`)
    return 2
  }
  if (opts.help) {
    console.log(HELP)
    return 0
  }
  if (!opts.input) {
    console.error('参数错误：缺少输入的 Markdown 文件路径。\n运行 --help 查看完整用法。')
    return 2
  }

  const res = exportDocx(opts)
  if (res.error) {
    if (opts.json) {
      const errObj = { ok: false, error: res.error }
      if (res.cleanupWarnings?.length) errObj.cleanupWarnings = res.cleanupWarnings
      console.log(JSON.stringify(errObj))
    } else {
      console.error(res.error)
    }
    return res.exitCode
  }

  if (opts.json) {
    console.log(JSON.stringify(res.payload, null, 2))
  } else if (res.payload.mode === 'check') {
    printHumanCheck(res.payload)
  } else if (res.payload.mode === 'csv') {
    printHumanCsv(res.payload)
  } else {
    printHumanExport(res.payload)
  }
  return res.exitCode
}

function isDirectEntry() {
  if (!process.argv[1]) return false
  const selfPath = fileURLToPath(import.meta.url)
  try {
    return realpathSync(process.argv[1]) === realpathSync(selfPath)
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(selfPath)
  }
}

if (isDirectEntry()) {
  process.exitCode = runCli()
}
