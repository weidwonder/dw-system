// Markdown 解析与人读 PRD 结构机检模块（零第三方依赖）。
// 负责将人读版 PRD Markdown 源稿解析为块/行内 AST，并执行占位符、章节与表号引用、
// 配图指令与本地资源存在性校验。
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

/**
 * 解析 HTML 原型中 `preview.mjs` 容器的屏清单（供校验与渲染共用）。
 * 返回空数组表示非 `preview.mjs` 容器形态（例如独立单文件 HTML）。
 */
export function extractPrototypeScreens(html) {
  if (typeof html !== 'string' || !html.includes('device-wrap')) return []
  const screens = []
  const wrapRe = /<section\b([^>]*\bclass\s*=\s*["'][^"']*\bdevice-wrap\b[^"']*["'][^>]*)>/gi
  const starts = []
  let m
  while ((m = wrapRe.exec(html)) !== null) {
    starts.push({ index: m.index, openTag: m[1] })
  }
  for (let i = 0; i < starts.length; i += 1) {
    const start = starts[i].index
    const end = i + 1 < starts.length ? starts[i + 1].index : html.length
    const chunk = html.slice(start, end)
    const nameMatch = chunk.match(/<p\b[^>]*\bclass\s*=\s*["'][^"']*\bdevice-name\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)
    const name = nameMatch ? decodeBasicEntities(nameMatch[1].replace(/<[^>]+>/g, '')).trim() : ''
    const isDesktop = /\bis-desktop\b/.test(starts[i].openTag)
    const states = []
    for (const sm of chunk.matchAll(/<div\b[^>]*\bclass\s*=\s*["']([^"']*\bstatus\b[^"']*)["'][^>]*>/gi)) {
      const classes = sm[1].trim().split(/\s+/).filter((c) => c && c !== 'status')
      for (const cls of classes) {
        if (!states.includes(cls)) states.push(cls)
      }
    }
    screens.push({ index: i + 1, name, isDesktop, states })
  }
  return screens
}

/** 核对请求的状态名是否存在于屏声明的状态类数组中（兼容有无 `state-` 前缀）。 */
export function matchScreenState(states, wanted) {
  const norm = String(wanted || '').trim()
  if (!norm || norm === 'default' || norm === 'is-default') return 'is-default'
  const candidates = [norm]
  if (norm.startsWith('state-')) candidates.push(norm.slice(6))
  else candidates.push(`state-${norm}`)
  for (const c of candidates) {
    if (states.includes(c)) return c
  }
  return null
}

function decodeBasicEntities(text) {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

/** 剥离标题行首序号（支持 `1.`、`1.2`、`3 功能一`、`第 3 章`）。 */
export function extractHeadingSerial(text) {
  const clean = text.replace(/[`*_~]/g, '').trim()
  const cnChap = clean.match(/^第\s*(\d+)\s*章/)
  if (cnChap) return cnChap[1]
  const num = clean.match(/^(\d+(?:\.\d+)*)(?:\s*[.、:：]?\s+|\s*$)/)
  return num ? num[1] : null
}

/**
 * 解析指令属性串，如 `screen="前置检查" state="empty" cols=2`。
 * 返回 `{ attrs, error }`；若存在无法解析的残留字符或未闭合引号则报告 `error`。
 */
export function parseDirectiveAttrs(raw) {
  const attrs = {}
  let i = 0
  const s = raw.trim()
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i += 1
    if (i >= s.length) break
    const keyStart = i
    while (i < s.length && /[A-Za-z0-9_-]/.test(s[i])) i += 1
    const key = s.slice(keyStart, i)
    if (!key) return { attrs, error: `无法解析指令片段：「${s.slice(i, i + 24)}」` }
    while (i < s.length && /\s/.test(s[i])) i += 1
    if (s[i] !== '=') return { attrs, error: `属性「${key}」缺少等号赋值` }
    i += 1
    while (i < s.length && /\s/.test(s[i])) i += 1
    if (i >= s.length) return { attrs, error: `属性「${key}」缺少取值` }
    let val = ''
    if (s[i] === '"' || s[i] === "'") {
      const quote = s[i]
      i += 1
      const valStart = i
      while (i < s.length && s[i] !== quote) i += 1
      if (i >= s.length) return { attrs, error: `属性「${key}」的引号未闭合` }
      val = s.slice(valStart, i)
      i += 1
    } else {
      const valStart = i
      while (i < s.length && !/\s/.test(s[i])) i += 1
      val = s.slice(valStart, i)
    }
    attrs[key] = val
  }
  return { attrs, error: null }
}

const PROTO_ALLOWED_KEYS = new Set(['screen', 'state', 'caption', 'file', 'width', 'height', 'click'])
const PROTO_GRID_HEADER_KEYS = new Set(['cols', 'caption', 'file'])
const PROTO_GRID_ITEM_KEYS = new Set(['screen', 'state', 'label', 'file', 'width', 'height', 'click'])

function parsePositiveInt(val) {
  if (val === undefined || val === '') return undefined
  if (!/^\d+$/.test(val)) return NaN
  const n = Number(val)
  return n > 0 ? n : NaN
}

/** 判断从位置 `start` 起的反引号在当前行内是否存在闭合反引号（行内代码内部不转义反斜杠，与 parseInline 一致）。 */
function hasClosingBacktick(str, start) {
  return str.indexOf('`', start + 1) > start
}

/** 按 GFM 规则拆分表格行单元格，忽略有效行内代码与转义竖线/反引号。 */
function splitTableRow(line) {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const cells = []
  let buf = ''
  let inCode = false
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]
    if (ch === '\\' && !inCode && s[i + 1] === '|') {
      buf += '|'
      i += 1
      continue
    }
    if (ch === '\\' && !inCode && s[i + 1] === '`') {
      buf += '\\`'
      i += 1
      continue
    }
    if (ch === '`') {
      if (inCode) {
        inCode = false
      } else if (hasClosingBacktick(s, i)) {
        inCode = true
      }
      buf += ch
      continue
    }
    if (ch === '|' && !inCode) {
      cells.push(buf.trim())
      buf = ''
      continue
    }
    buf += ch
  }
  cells.push(buf.trim())
  return cells
}

function isTableSeparator(line) {
  const s = line.trim()
  if (!s.includes('-')) return false
  return /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$/.test(s)
}

function parseTableAlignments(line, colCount) {
  const parts = splitTableRow(line)
  const out = []
  for (let i = 0; i < colCount; i += 1) {
    const p = (parts[i] || '').trim()
    const left = p.startsWith(':')
    const right = p.endsWith(':')
    if (left && right) out.push('center')
    else if (right) out.push('right')
    else out.push('left')
  }
  return out
}

const WORD_OR_CJK = /[0-9A-Za-z_\u4e00-\u9fff%]/

/** 将格式片段按未转义的 `<br>` 拆分为继承原样式的 runs，同时保留内部反引号行内代码的字面语义。 */
function pushFormattedRuns(runs, rawText, style) {
  const str = String(rawText ?? '')
  let buf = ''
  let i = 0
  const flush = () => {
    if (buf) {
      runs.push({ text: buf, ...style })
      buf = ''
    }
  }
  while (i < str.length) {
    if (str[i] === '\\' && i + 1 < str.length && /[\\`*_{}[\]()#+\-.!~=|<>]/.test(str[i + 1])) {
      buf += str[i + 1]
      i += 2
      continue
    }
    if (str[i] === '`') {
      const end = str.indexOf('`', i + 1)
      if (end > i + 1) {
        flush()
        runs.push({ text: str.slice(i + 1, end), ...style, code: true })
        i = end + 1
        continue
      }
    }
    if (str[i] === '<') {
      const brMatch = str.slice(i).match(/^<br\s*\/?>/i)
      if (brMatch) {
        flush()
        runs.push({ text: '', break: true })
        i += brMatch[0].length
        continue
      }
    }
    buf += str[i]
    i += 1
  }
  flush()
}

/** 查找从 `from` 起的外层格式结束定界符，跳过内部完整的反引号行内代码区间，防止代码内出现 `**` 等字符提前闭合。 */
function findClosingDelim(s, from, delim) {
  let j = from
  while (j < s.length) {
    if (s[j] === '`') {
      const codeEnd = s.indexOf('`', j + 1)
      if (codeEnd > j + 1) {
        j = codeEnd + 1
        continue
      }
    }
    if (s.startsWith(delim, j)) return j
    j += 1
  }
  return -1
}

/** 行内 Markdown 解析（加粗、斜体、行内代码、删除线、高亮、链接、`<br>` 软换行）。 */
export function parseInline(text) {
  const runs = []
  const s = String(text ?? '')
  let i = 0
  let plain = ''

  const flushPlain = () => {
    if (plain) {
      runs.push({ text: plain })
      plain = ''
    }
  }

  while (i < s.length) {
    // 反斜杠转义标点
    if (s[i] === '\\' && i + 1 < s.length && /[\\`*_{}[\]()#+\-.!~=|<>]/.test(s[i + 1])) {
      plain += s[i + 1]
      i += 2
      continue
    }

    // 行内代码 `code`（保持字面语义，不拆内部 <br>）
    if (s[i] === '`') {
      const end = s.indexOf('`', i + 1)
      if (end > i + 1) {
        flushPlain()
        runs.push({ text: s.slice(i + 1, end), code: true })
        i = end + 1
        continue
      }
    }

    // 链接 [text](url)
    if (s[i] === '[') {
      const closeBracket = findClosingDelim(s, i + 1, ']')
      if (closeBracket > i + 1 && s[closeBracket + 1] === '(') {
        const closeParen = s.indexOf(')', closeBracket + 2)
        if (closeParen > closeBracket + 2) {
          const label = s.slice(i + 1, closeBracket)
          const href = s.slice(closeBracket + 2, closeParen).trim()
          flushPlain()
          pushFormattedRuns(runs, label, { href })
          i = closeParen + 1
          continue
        }
      }
    }

    // <br> / <br/> / <br /> 软换行（常用于表格单元格多步骤分行）
    if (s[i] === '<') {
      const brMatch = s.slice(i).match(/^<br\s*\/?>/i)
      if (brMatch) {
        flushPlain()
        runs.push({ text: '', break: true })
        i += brMatch[0].length
        continue
      }
    }

    // <mark>...</mark> 高亮
    if (s.startsWith('<mark>', i)) {
      const end = findClosingDelim(s, i + 6, '</mark>')
      if (end > i + 6) {
        flushPlain()
        pushFormattedRuns(runs, s.slice(i + 6, end), { highlight: true })
        i = end + 7
        continue
      }
    }

    // ==高亮==
    if (s.startsWith('==', i)) {
      const end = findClosingDelim(s, i + 2, '==')
      if (end > i + 2 && !s.slice(i + 2, end).includes('\n')) {
        flushPlain()
        pushFormattedRuns(runs, s.slice(i + 2, end), { highlight: true })
        i = end + 2
        continue
      }
    }

    // ~~删除线~~
    if (s.startsWith('~~', i)) {
      const end = findClosingDelim(s, i + 2, '~~')
      if (end > i + 2) {
        flushPlain()
        pushFormattedRuns(runs, s.slice(i + 2, end), { strike: true })
        i = end + 2
        continue
      }
    }

    // ***粗斜体***
    if (s.startsWith('***', i)) {
      const end = findClosingDelim(s, i + 3, '***')
      if (end > i + 3) {
        flushPlain()
        pushFormattedRuns(runs, s.slice(i + 3, end), { bold: true, italic: true })
        i = end + 3
        continue
      }
    }

    // **加粗**
    if (s.startsWith('**', i)) {
      const end = findClosingDelim(s, i + 2, '**')
      if (end > i + 2) {
        flushPlain()
        pushFormattedRuns(runs, s.slice(i + 2, end), { bold: true })
        i = end + 2
        continue
      }
    }

    // *斜体*：排除公式乘号（如 `发生额*覆盖率*系数`、`a*b*c`、`70%*1000`）
    if (s[i] === '*' && s[i + 1] && s[i + 1] !== ' ' && s[i + 1] !== '*') {
      const prev = i > 0 ? s[i - 1] : ''
      const end = findClosingDelim(s, i + 1, '*')
      if (end > i + 1 && s[end - 1] !== ' ' && s[end + 1] !== '*') {
        const after = end + 1 < s.length ? s[end + 1] : ''
        const looksLikeMultiply =
          /[0-9%]/.test(prev) ||
          (WORD_OR_CJK.test(prev) && WORD_OR_CJK.test(after))
        if (!looksLikeMultiply) {
          flushPlain()
          pushFormattedRuns(runs, s.slice(i + 1, end), { italic: true })
          i = end + 1
          continue
        }
      }
    }

    plain += s[i]
    i += 1
  }

  flushPlain()
  return runs.length ? runs : [{ text: '' }]
}

/** 剥离行内代码后提取纯文本，用于占位符与交叉引用扫描。 */
function stripInlineCode(text) {
  return String(text ?? '').replace(/`[^`]*`/g, '')
}

const CJK_OR_CN_PUNCT = /[\u4e00-\u9fff，。、；：？！（）【】《》“”‘’—…]/

/** 多行普通段落拼接：中文边界零空格，西文边界补空格防粘连。 */
function joinParagraphLines(pLines) {
  let out = ''
  for (const part of pLines) {
    if (!out) {
      out = part
      continue
    }
    const lastCh = out[out.length - 1]
    const firstCh = part[0]
    out += (CJK_OR_CN_PUNCT.test(lastCh) && CJK_OR_CN_PUNCT.test(firstCh)) ? part : ` ${part}`
  }
  return out
}

const LIST_ITEM_RE = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.+)$/

function isBlockStarter(lines, idx) {
  const line = lines[idx]
  const trimmed = line.trim()
  if (!trimmed) return true
  if (/^```/.test(trimmed)) return true
  if (/^#{1,6}\s+/.test(trimmed)) return true
  if (/^<!--\s*proto(?:-grid)?\s*:/.test(trimmed)) return true
  if (/^!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)\s*$/.test(trimmed)) return true
  if (/^>\s?/.test(trimmed)) return true
  if (LIST_ITEM_RE.test(line)) return true
  if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) return true
  if (trimmed.includes('|') && idx + 1 < lines.length && isTableSeparator(lines[idx + 1])) return true
  return false
}

/** 解析整份 Markdown 源稿。 */
export function parseMarkdown(rawText) {
  const normalized = String(rawText ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')

  const blocks = []
  const headings = []
  const tableCaptions = new Map() // captionNo -> { line, text }
  const directiveErrors = []
  let title = ''
  let unclosedFence = null

  let i = 0
  while (i < lines.length) {
    const lineNo = i + 1
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // 1. 围栏代码块 / Mermaid
    const fenceOpen = trimmed.match(/^```([A-Za-z0-9_-]*)\s*$/)
    if (fenceOpen) {
      const lang = fenceOpen[1] || ''
      const codeLines = []
      i += 1
      let closed = false
      while (i < lines.length) {
        if (/^```\s*$/.test(lines[i].trim())) {
          closed = true
          i += 1
          break
        }
        codeLines.push(lines[i])
        i += 1
      }
      if (!closed) {
        unclosedFence = { line: lineNo }
      }
      if (lang.toLowerCase() === 'mermaid') {
        blocks.push({ type: 'mermaid', code: codeLines.join('\n'), caption: '', line: lineNo })
      } else {
        blocks.push({ type: 'code', lang, code: codeLines.join('\n'), line: lineNo })
      }
      continue
    }

    // 2. 多图对比网格指令 <!-- proto-grid: ... -->
    if (/^<!--\s*proto-grid\s*:/.test(trimmed)) {
      const rawEntries = []
      let closed = false
      while (i < lines.length) {
        rawEntries.push({ lineNo: i + 1, text: lines[i] })
        if (lines[i].includes('-->')) {
          closed = true
          i += 1
          break
        }
        i += 1
      }
      if (!closed) {
        directiveErrors.push({ line: lineNo, message: 'proto-grid 指令未以 --> 闭合' })
        continue
      }
      // 保留真实源码行号，剥离首行前缀与尾行闭合符
      const cleaned = rawEntries.map((entry, idx) => {
        let t = entry.text
        if (idx === 0) t = t.replace(/^[\s\S]*?<!--\s*proto-grid\s*:/, '')
        if (idx === rawEntries.length - 1) t = t.replace(/-->[\s\S]*$/, '')
        return { lineNo: entry.lineNo, text: t.trim() }
      }).filter((e) => e.text.length > 0)

      const headerEntry = cleaned[0] || { lineNo, text: '' }
      const { attrs: hAttrs, error: hErr } = parseDirectiveAttrs(headerEntry.text)
      if (hErr) {
        directiveErrors.push({ line: headerEntry.lineNo, message: `proto-grid 头部解析失败：${hErr}` })
        continue
      }
      let headerFailed = false
      for (const k of Object.keys(hAttrs)) {
        if (!PROTO_GRID_HEADER_KEYS.has(k)) {
          directiveErrors.push({ line: headerEntry.lineNo, message: `proto-grid 头部存在不支持的属性「${k}」` })
          headerFailed = true
        }
      }
      const cols = hAttrs.cols === undefined ? 2 : Number(hAttrs.cols)
      if (!Number.isInteger(cols) || cols < 2 || cols > 3) {
        directiveErrors.push({ line: headerEntry.lineNo, message: `proto-grid 的 cols 必须为 2 或 3（当前：${hAttrs.cols}）` })
        continue
      }
      if (headerFailed) continue

      const items = []
      let itemFailed = false
      for (let k = 1; k < cleaned.length; k += 1) {
        const entry = cleaned[k]
        const { attrs: iAttrs, error: iErr } = parseDirectiveAttrs(entry.text)
        if (iErr) {
          directiveErrors.push({ line: entry.lineNo, message: `proto-grid 第 ${k} 项解析失败：${iErr}` })
          itemFailed = true
          continue
        }
        for (const key of Object.keys(iAttrs)) {
          if (!PROTO_GRID_ITEM_KEYS.has(key)) {
            directiveErrors.push({ line: entry.lineNo, message: `proto-grid 第 ${k} 项存在不支持的属性「${key}」` })
            itemFailed = true
          }
        }
        const width = parsePositiveInt(iAttrs.width)
        const height = parsePositiveInt(iAttrs.height)
        if (Number.isNaN(width) || Number.isNaN(height)) {
          directiveErrors.push({ line: entry.lineNo, message: `proto-grid 第 ${k} 项的 width/height 必须为正整数` })
          itemFailed = true
          continue
        }
        if (!iAttrs.screen && !iAttrs.click && !iAttrs.file && !hAttrs.file) {
          directiveErrors.push({ line: entry.lineNo, message: `proto-grid 第 ${k} 项缺少 screen / click / file 定位属性` })
          itemFailed = true
          continue
        }
        items.push({
          screen: iAttrs.screen || '',
          state: iAttrs.state || 'default',
          label: iAttrs.label || iAttrs.screen || '',
          file: iAttrs.file || hAttrs.file || '',
          width,
          height,
          click: iAttrs.click || '',
          line: entry.lineNo,
        })
      }
      if (items.length === 0 && !itemFailed) {
        directiveErrors.push({ line: lineNo, message: 'proto-grid 至少需要 1 行配图子项' })
        continue
      }
      if (!itemFailed) {
        blocks.push({
          type: 'proto_grid',
          cols,
          caption: hAttrs.caption || '',
          file: hAttrs.file || '',
          items,
          line: lineNo,
        })
      }
      continue
    }

    // 3. 单图原型指令 <!-- proto: ... -->
    if (/^<!--\s*proto\s*:/.test(trimmed)) {
      const rawLines = []
      let closed = false
      while (i < lines.length) {
        rawLines.push(lines[i])
        if (lines[i].includes('-->')) {
          closed = true
          i += 1
          break
        }
        i += 1
      }
      if (!closed) {
        directiveErrors.push({ line: lineNo, message: 'proto 指令未以 --> 闭合' })
        continue
      }
      const joined = rawLines.join(' ')
      const inner = joined.replace(/^[\s\S]*?<!--\s*proto\s*:/, '').replace(/-->[\s\S]*$/, '').trim()
      if (!inner) {
        directiveErrors.push({ line: lineNo, message: 'proto 指令内容为空，至少需提供 screen / click / file / caption 之一' })
        continue
      }
      const { attrs, error } = parseDirectiveAttrs(inner)
      if (error) {
        directiveErrors.push({ line: lineNo, message: `proto 指令解析失败：${error}` })
        continue
      }
      let badKey = false
      for (const k of Object.keys(attrs)) {
        if (!PROTO_ALLOWED_KEYS.has(k)) {
          directiveErrors.push({ line: lineNo, message: `proto 指令存在不支持的属性「${k}」` })
          badKey = true
        }
      }
      const width = parsePositiveInt(attrs.width)
      const height = parsePositiveInt(attrs.height)
      if (Number.isNaN(width) || Number.isNaN(height)) {
        directiveErrors.push({ line: lineNo, message: 'proto 指令的 width / height 必须为正整数' })
        continue
      }
      if (badKey) continue
      blocks.push({
        type: 'proto',
        screen: attrs.screen || '',
        state: attrs.state || 'default',
        caption: attrs.caption || '',
        file: attrs.file || '',
        width,
        height,
        click: attrs.click || '',
        line: lineNo,
      })
      continue
    }

    // 忽略其他普通 HTML 注释行
    if (/^<!--[\s\S]*-->$/.test(trimmed)) {
      i += 1
      continue
    }

    // 4. 标题
    const hMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/)
    if (hMatch) {
      const level = hMatch[1].length
      const text = hMatch[2].trim()
      const serial = extractHeadingSerial(text)
      if (level === 1 && !title) title = text
      const node = { type: 'heading', level, text, runs: parseInline(text), serial, line: lineNo }
      blocks.push(node)
      headings.push({ level, text, serial, line: lineNo })
      i += 1
      continue
    }

    // 5. 分隔线
    if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
      blocks.push({ type: 'hr', line: lineNo })
      i += 1
      continue
    }

    // 6. 独立图片行
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)\s*$/)
    if (imgMatch) {
      blocks.push({
        type: 'image',
        alt: imgMatch[1].trim(),
        src: imgMatch[2].trim(),
        title: (imgMatch[3] || '').trim(),
        line: lineNo,
      })
      i += 1
      continue
    }

    // 7. GFM 表格
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headerCells = splitTableRow(line)
      const colCount = headerCells.length
      const alignments = parseTableAlignments(lines[i + 1], colCount)
      const rows = []
      const rawRows = []
      i += 2
      while (i < lines.length) {
        const rTrim = lines[i].trim()
        if (!rTrim || !rTrim.includes('|')) break
        const cells = splitTableRow(lines[i])
        while (cells.length < colCount) cells.push('')
        const sliced = cells.slice(0, colCount)
        rawRows.push({ line: i + 1, cells: sliced })
        rows.push(sliced.map((c) => parseInline(c)))
        i += 1
      }
      blocks.push({
        type: 'table',
        headers: headerCells.map((c) => parseInline(c)),
        rawHeaders: headerCells,
        alignments,
        rows,
        rawRows,
        line: lineNo,
      })
      continue
    }

    // 8. 引用块
    if (/^>\s?/.test(trimmed)) {
      const qLines = []
      const rawQLines = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        const content = lines[i].replace(/^\s*>\s?/, '')
        rawQLines.push({ line: i + 1, text: content })
        qLines.push(parseInline(content))
        i += 1
      }
      const firstPlain = (rawQLines[0]?.text || '').replace(/[*`]/g, '').trim()
      const kind = /^(?:⚠|注意|提示|警告|提醒)/.test(firstPlain) ? 'warn' : 'info'
      blocks.push({ type: 'blockquote', lines: qLines, rawLines: rawQLines, kind, line: lineNo })
      continue
    }

    // 9. 列表（支持 2/3/4 空格缩进栈、有序/无序混排、以及项间单空行松散列表）
    const listMatch = line.match(LIST_ITEM_RE)
    if (listMatch) {
      const items = []
      const firstOrdered = Boolean(listMatch[3])
      const baseIndent = listMatch[1].replace(/\t/g, '  ').length
      const indentStack = []
      while (i < lines.length) {
        let lm = lines[i].match(LIST_ITEM_RE)
        let crossedBlank = false
        if (!lm) {
          // 允许松散列表中的单个空行，前提是下一行紧接同类顶层项或更深层子项
          if (lines[i].trim() === '' && i + 1 < lines.length) {
            const nextLm = lines[i + 1].match(LIST_ITEM_RE)
            if (nextLm) {
              const nextIndent = nextLm[1].replace(/\t/g, '  ').length
              const nextOrdered = Boolean(nextLm[3])
              if (nextIndent > baseIndent || nextOrdered === firstOrdered) {
                i += 1
                lm = nextLm
                crossedBlank = true
              }
            }
          }
          if (!lm) break
        }
        const indent = lm[1].replace(/\t/g, '  ').length
        const ordered = Boolean(lm[3])
        // 顶层从有序切换为无序（或反之）应结束当前列表块，避免两个独立列表粘连
        if (!crossedBlank && items.length > 0 && indent <= baseIndent && ordered !== firstOrdered) {
          break
        }
        while (indentStack.length > 0 && indent < indentStack[indentStack.length - 1]) {
          indentStack.pop()
        }
        if (indentStack.length === 0 || indent > indentStack[indentStack.length - 1]) {
          indentStack.push(indent)
        }
        const depth = Math.min(2, indentStack.length - 1)
        const text = lm[4].trim()
        items.push({ depth, ordered, text, runs: parseInline(text), line: i + 1 })
        i += 1
      }
      blocks.push({ type: 'list', ordered: firstOrdered, items, line: lineNo })
      continue
    }

    // 10. 普通段落
    const pLines = []
    while (i < lines.length && !isBlockStarter(lines, i)) {
      pLines.push(lines[i].trim())
      i += 1
    }
    const pText = joinParagraphLines(pLines)
    const bare = pText.replace(/^\*\*(.*)\*\*$/, '$1').trim()
    let isCaption = false
    let captionKind = null
    const tblCap = bare.match(/^表\s*(\d+(?:-\d+)*)\b/)
    const figCap = bare.match(/^图\s*(\d+(?:-\d+)*)\b/)
    if (tblCap) {
      isCaption = true
      captionKind = 'table'
      tableCaptions.set(tblCap[1], { line: lineNo, text: bare })
    } else if (figCap) {
      isCaption = true
      captionKind = 'figure'
    }
    blocks.push({
      type: 'paragraph',
      text: pText,
      runs: parseInline(pText),
      isCaption,
      captionKind,
      line: lineNo,
    })
  }

  // 把紧跟在 mermaid 后面的「图 X-Y …」段落自动绑定为该图标题（不重复渲染两遍）
  for (let b = 0; b < blocks.length - 1; b += 1) {
    if (blocks[b].type === 'mermaid' && !blocks[b].caption && blocks[b + 1].type === 'paragraph' && blocks[b + 1].captionKind === 'figure') {
      blocks[b].caption = blocks[b + 1].text.replace(/^\*\*(.*)\*\*$/, '$1').trim()
      blocks.splice(b + 1, 1)
    }
  }

  if (!title && headings.length > 0) title = headings[0].text

  return { title, blocks, headings, tableCaptions, directiveErrors, unclosedFence }
}

// 仅拦截真实模板占位符，避免误伤中文按钮名称如【试算样本量】【保存】【填写原因】
const PLACEHOLDER_RE = /\{\{[^}]*\}\}|【\s*(?:|…|\.\.\.|待填[^】]*|待补[^】]*|待定[^】]*|请填[^】]*|填写[：:][^】]*|如[：:][^】]*|示例[：:][^】]*|此处[^】]*|[Xx]{2,})\s*】|\b(?:TBD|TODO|FIXME)\b/g
const SECTION_CHAP_REF_RE = /(?:详?见)\s*第?\s*(\d+(?:\.\d+)*)\s*章/g
const SECTION_NUM_REF_RE = /(?:详?见)\s*第?\s*(\d+\.\d+(?:\.\d+)*)(?![.\d-])/g
const TABLE_REF_RE = /(?:详?见|参照|如)\s*表\s*(\d+(?:-\d+)+)/g

/** 对解析结果执行结构化静态机检。 */
export function checkMarkdown(parsed, options = {}) {
  const { inputDir = process.cwd(), prototypePath = '', prototypeHtml = null } = options
  const normalizedProtoPath = prototypePath ? path.resolve(prototypePath) : ''
  const errors = []
  const warnings = []

  if (parsed.unclosedFence) {
    errors.push({
      code: 'unclosed_fence',
      line: parsed.unclosedFence.line,
      message: `第 ${parsed.unclosedFence.line} 行开启的代码围栏未闭合`,
      hint: '补齐配对的 ``` 闭合行，否则其后内容会被整体当作代码块',
    })
  }

  for (const de of parsed.directiveErrors || []) {
    errors.push({
      code: 'invalid_proto_directive',
      line: de.line,
      message: de.message,
      hint: '检查 <!-- proto: ... --> 或 <!-- proto-grid: ... --> 的属性名、引号与闭合符 -->',
    })
  }

  // 标题层级跳跃与序号集合
  const serialSet = new Set()
  let prevLevel = 0
  for (const h of parsed.headings) {
    if (h.serial) serialSet.add(h.serial)
    if (prevLevel > 0 && h.level - prevLevel > 1) {
      warnings.push({
        code: 'heading_level_jump',
        line: h.line,
        message: `标题「${h.text}」从 H${prevLevel} 直接跳到 H${h.level}`,
        hint: '建议按顺序逐级递增标题级别，以免 Word 目录大纲断层',
      })
    }
    prevLevel = h.level
  }

  const scanText = (text, line) => {
    const clean = stripInlineCode(text)
    for (const m of clean.matchAll(PLACEHOLDER_RE)) {
      errors.push({
        code: 'placeholder_left',
        line,
        message: `发现未替换的占位符「${m[0]}」`,
        hint: '替换为真实业务内容，或将未决事项移入「待确认问题清单」',
      })
    }
    for (const m of clean.matchAll(SECTION_CHAP_REF_RE)) {
      const target = m[1]
      if (!serialSet.has(target)) {
        errors.push({
          code: 'broken_section_ref',
          line,
          message: `引用了不存在的章节「${m[0]}」（文档中未找到序号 ${target} 的章标题）`,
          hint: '核对章节号是否因增删章节发生顺移并更新引用',
        })
      }
    }
    for (const m of clean.matchAll(SECTION_NUM_REF_RE)) {
      const target = m[1]
      if (!serialSet.has(target)) {
        errors.push({
          code: 'broken_section_ref',
          line,
          message: `引用了不存在的小节「${m[0]}」（文档中未找到序号 ${target} 的标题）`,
          hint: '核对小节编号是否存在并修正引用',
        })
      }
    }
    for (const m of clean.matchAll(TABLE_REF_RE)) {
      const target = m[1]
      if (!parsed.tableCaptions.has(target)) {
        errors.push({
          code: 'broken_table_ref',
          line,
          message: `引用了不存在的表格「${m[0]}」（文档中未找到「表 ${target}」标题）`,
          hint: '在对应表格上方补齐「表 X-Y 名称」标题或修正表号引用',
        })
      }
    }
  }

  // 缓存原型屏列表，避免重复读同一份原型文件
  const protoScreenCache = new Map()
  const getScreensFromHtml = (cacheKey, html) => {
    if (protoScreenCache.has(cacheKey)) return protoScreenCache.get(cacheKey)
    const screens = html ? extractPrototypeScreens(html) : null
    protoScreenCache.set(cacheKey, screens)
    return screens
  }
  const getScreensForFile = (filePath) => {
    if (protoScreenCache.has(filePath)) return protoScreenCache.get(filePath)
    if (prototypeHtml !== null && normalizedProtoPath && filePath === normalizedProtoPath) {
      return getScreensFromHtml(filePath, prototypeHtml)
    }
    let html = null
    if (filePath && existsSync(filePath)) {
      try {
        html = readFileSync(filePath, 'utf8')
      } catch {
        html = null
      }
    }
    return getScreensFromHtml(filePath, html)
  }

  const checkProtoTarget = (item, line) => {
    let screens = null
    if (item.file) {
      const resolvedFile = path.resolve(inputDir, item.file)
      const usesInline = prototypeHtml !== null && normalizedProtoPath && resolvedFile === normalizedProtoPath
      if (!usesInline && !existsSync(resolvedFile)) {
        errors.push({
          code: 'missing_proto_file',
          line,
          message: `原型文件不存在：${resolvedFile}`,
          hint: '核对指令中的 file 路径是否正确',
        })
        return
      }
      screens = getScreensForFile(resolvedFile)
    } else if (prototypeHtml !== null) {
      screens = getScreensFromHtml('__inline__', prototypeHtml)
    } else if (normalizedProtoPath) {
      if (!existsSync(normalizedProtoPath)) {
        errors.push({
          code: 'missing_proto_file',
          line,
          message: `原型文件不存在：${normalizedProtoPath}`,
          hint: '核对 --prototype 路径是否正确',
        })
        return
      }
      screens = getScreensForFile(normalizedProtoPath)
    } else {
      warnings.push({
        code: 'prototype_not_specified',
        line,
        message: '原型配图指令未写 file 属性且未传 --prototype，导出时将降级为占位卡片',
        hint: '导出时传入 --prototype <原型文件.html> 或在指令内写明 file="相对路径"',
      })
      return
    }

    if (screens && screens.length > 0) {
      let matched = screens[0]
      if (item.screen) {
        const byIndex = /^\d+$/.test(item.screen) ? screens[Number(item.screen) - 1] : null
        const byName = screens.find((s) => s.name === item.screen)
        matched = byIndex || byName || null
        if (!matched) {
          const names = screens.map((s) => `${s.index}:${s.name || '(未命名)'}`).join('、')
          errors.push({
            code: 'missing_proto_screen',
            line,
            message: `原型中找不到屏「${item.screen}」`,
            hint: `可用屏列表：${names}`,
          })
          return
        }
      }
      if (item.state && item.state !== 'default' && item.state !== 'is-default') {
        if (!matchScreenState(matched.states, item.state)) {
          errors.push({
            code: 'missing_proto_state',
            line,
            message: `屏「${matched.name || matched.index}」中找不到状态「${item.state}」`,
            hint: `该屏已声明状态：${matched.states.join('、') || '（无）'}`,
          })
        }
      }
    }
  }

  let tableCount = 0
  let imageCount = 0
  let protoShots = 0
  let mermaidBlocks = 0

  for (const b of parsed.blocks) {
    if (b.type === 'heading') {
      scanText(b.text, b.line)
    } else if (b.type === 'paragraph') {
      scanText(b.text, b.line)
    } else if (b.type === 'list') {
      for (const it of b.items) scanText(it.text, it.line)
    } else if (b.type === 'table') {
      tableCount += 1
      for (const h of b.rawHeaders || []) scanText(h, b.line)
      for (const r of b.rawRows || []) {
        for (const c of r.cells) scanText(c, r.line)
      }
    } else if (b.type === 'blockquote') {
      for (const ql of b.rawLines || []) scanText(ql.text, ql.line)
    } else if (b.type === 'image') {
      imageCount += 1
      if (/^https?:\/\//i.test(b.src)) {
        warnings.push({
          code: 'external_image_url',
          line: b.line,
          message: `图片「${b.src}」为外部链接，离线导出不会联网下载，将降级为占位卡片`,
          hint: '改为本地图片相对路径以嵌入 Word 文档',
        })
      } else {
        const abs = path.resolve(inputDir, b.src)
        if (!existsSync(abs)) {
          errors.push({
            code: 'missing_local_image',
            line: b.line,
            message: `本地图片不存在：${b.src}`,
            hint: `确认文件存在于 ${abs}，或修正图片路径`,
          })
        }
      }
    } else if (b.type === 'proto') {
      protoShots += 1
      checkProtoTarget(b, b.line)
    } else if (b.type === 'proto_grid') {
      protoShots += b.items.length
      for (const it of b.items) checkProtoTarget(it, it.line)
    } else if (b.type === 'mermaid') {
      mermaidBlocks += 1
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      headings: parsed.headings.length,
      tables: tableCount,
      images: imageCount,
      protoShots,
      mermaidBlocks,
    },
  }
}
