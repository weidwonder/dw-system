#!/usr/bin/env node
// 人读版 PRD 导出与结构机检工具（dw-prd-human，零第三方依赖）。
// 用法：node export-docx.mjs --help
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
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

/** 收集所有只读输入路径（源 Markdown、关联原型与本地引用图片），防止输出路径误覆盖输入资产。 */
function collectReadOnlyInputs(inputAbs, inputDir, protoAbs, parsed) {
  const set = new Set([canonicalPathKey(inputAbs)])
  if (protoAbs) set.add(canonicalPathKey(protoAbs))
  for (const b of parsed.blocks || []) {
    if (b.type === 'proto' && b.file) set.add(canonicalPathKey(path.resolve(inputDir, b.file)))
    else if (b.type === 'proto_grid') {
      for (const it of b.items || []) {
        if (it.file) set.add(canonicalPathKey(path.resolve(inputDir, it.file)))
      }
    } else if (b.type === 'image' && b.src && !/^https?:\/\//i.test(b.src)) {
      set.add(canonicalPathKey(path.resolve(inputDir, b.src)))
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
    if (readOnlyInputs.has(canonicalPathKey(csvOutAbs))) {
      return { exitCode: 2, error: `输出路径冲突：CSV 输出路径不得覆盖输入或关联原型文件（${csvOutAbs}）` }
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

  if (readOnlyInputs.has(canonicalPathKey(outputAbs))) {
    return { exitCode: 2, error: `输出路径冲突：Word 输出路径不得覆盖输入或关联原型文件（${outputAbs}）` }
  }
  if (csvOutAbs) {
    if (readOnlyInputs.has(canonicalPathKey(csvOutAbs))) {
      return { exitCode: 2, error: `输出路径冲突：CSV 输出路径不得覆盖输入或关联原型文件（${csvOutAbs}）` }
    }
    if (canonicalPathKey(outputAbs) === canonicalPathKey(csvOutAbs)) {
      return { exitCode: 2, error: `输出路径冲突：Word 输出路径与 CSV 输出路径不能相同（${outputAbs}）` }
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

  try {
    try {
      workDir = keepAssets
        ? path.resolve(rawOpts.assetsDir)
        : mkdtempSync(path.join(tmpdir(), 'dw-prd-human-'))
      if (keepAssets) mkdirSync(workDir, { recursive: true })
      scratchDir = mkdtempSync(path.join(tmpdir(), 'dw-prd-human-scratch-'))
    } catch (err) {
      return { exitCode: 1, error: `准备渲染工作目录失败：${err.message}` }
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
      // 双导先全部暂存到各自同目录临时文件，再依次提交并在 CSV 提交失败时回滚旧 Word
      const csvBuf = Buffer.from(prebuiltCsv.csv, 'utf8')
      const stagedDocx = stageAtomicFile(outputAbs, docxBuffer, '输出文件')
      if (!stagedDocx.ok) return { exitCode: 1, error: stagedDocx.error }
      const stagedCsv = stageAtomicFile(csvOutAbs, csvBuf, 'CSV 文件')
      if (!stagedCsv.ok) {
        safeUnlink(stagedDocx.tmpOut)
        return { exitCode: 1, error: stagedCsv.error }
      }

      let bakDocx = ''
      let docxCommitted = false
      try {
        if (existsSync(outputAbs)) {
          bakDocx = path.join(path.dirname(outputAbs), `.${path.basename(outputAbs)}.bak-${process.pid}-${randomBytes(4).toString('hex')}`)
          renameSync(outputAbs, bakDocx)
        }
        renameSync(stagedDocx.tmpOut, outputAbs)
        docxCommitted = true
        renameSync(stagedCsv.tmpOut, csvOutAbs)
        safeUnlink(bakDocx)
      } catch (err) {
        const cleanNotes = []
        if (docxCommitted) {
          const rmNew = safeUnlink(outputAbs)
          if (rmNew) cleanNotes.push(rmNew)
          if (bakDocx && existsSync(bakDocx)) {
            try { renameSync(bakDocx, outputAbs) } catch (re) { cleanNotes.push(`回滚旧 Word 失败：${re.message}`) }
          }
        } else if (bakDocx && existsSync(bakDocx) && !existsSync(outputAbs)) {
          try { renameSync(bakDocx, outputAbs) } catch (re) { cleanNotes.push(`恢复旧 Word 失败：${re.message}`) }
        }
        const rmTmp1 = safeUnlink(stagedDocx.tmpOut)
        const rmTmp2 = safeUnlink(stagedCsv.tmpOut)
        if (rmTmp1) cleanNotes.push(rmTmp1)
        if (rmTmp2) cleanNotes.push(rmTmp2)
        const targetLabel = docxCommitted ? 'CSV 文件' : '输出文件'
        const targetPath = docxCommitted ? csvOutAbs : outputAbs
        return { exitCode: 1, error: formatWriteError(targetLabel, targetPath, err, cleanNotes.join('；')) }
      }

      payload.csvOutput = csvOutAbs
      payload.csvBytes = csvBuf.length
      payload.csvRows = prebuiltCsv.rowCount
      payload.csvTables = prebuiltCsv.tableCount
    } else {
      const writeDocxRes = writeAtomicFile(outputAbs, docxBuffer, '输出文件')
      if (!writeDocxRes.ok) return { exitCode: 1, error: writeDocxRes.error }
    }

    return {
      exitCode: 0,
      payload,
    }
  } finally {
    if (scratchDir) rmSync(scratchDir, { recursive: true, force: true })
    if (!keepAssets && workDir) rmSync(workDir, { recursive: true, force: true })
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
    if (opts.json) console.log(JSON.stringify({ ok: false, error: res.error }))
    else console.error(res.error)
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
