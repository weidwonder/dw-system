// Markdown 表格 → Excel 兼容 UTF-8 BOM CSV 导出模块（dw-prd-human，零第三方依赖）。
// 复用 lib/markdown.mjs 的 AST 与行内解析，支持多章节测试用例表合并、异构双表并集对齐与 RFC 4180 换行转义。
import { parseInline } from './markdown.mjs'

const CASE_ID_COL_RE = /^(?:用例编号|用例\s*id|case\s*id|tc\s*id)$/i
const GROUP_COL_RE = /^(?:所属分组|所属模块|所属功能|所属章节)$/

/**
 * 将单个 Markdown 单元格文本清洗为适合 CSV / Excel 展示的纯文本：
 * - `<br>` / `<br/>` / `<br />` 转为真实换行 `\n`；
 * - 剥离行内 Markdown 语法标记（保留普通中文、数值公式与【按钮名】）。
 */
export function cellToPlainText(rawCell) {
  const s = String(rawCell ?? '').replace(/\r\n?/g, '\n').replace(/<br\s*\/?>/gi, '\n')
  const lines = s.split('\n').map((part) => {
    const runs = parseInline(part)
    return runs.map((r) => (r.break ? '\n' : (r.text || ''))).join('').trim()
  })
  return lines.join('\n').trim()
}

function headingToPlainText(text) {
  return parseInline(String(text ?? '')).map((r) => r.text || '').join('').trim()
}

/**
 * 从 `parseMarkdown()` 产物中抽取并合并适合导出的表格数据集。
 * 优先级：
 * 1. 文档包含测试用例表（表头含「用例编号 / 用例ID / Case ID / TC ID」）时，仅收集用例表并跳过概览/签收等辅表；
 *    同表头多表合并，异构表头（如 Agent 版的机测与人测表）按首次出现顺序求表头并集对齐。
 * 2. 文档不含用例表但有普通表格时，按完全一致表头分组，取数据行数最多的一组（平手取先出现）。
 */
export function extractCsvDataset(parsed) {
  const blocks = parsed?.blocks || []
  const tables = []

  let currentH2 = ''
  let currentH3 = ''
  let pendingTableCaption = ''

  for (const b of blocks) {
    if (b.type === 'heading') {
      const plain = headingToPlainText(b.text)
      if (b.level === 2) {
        currentH2 = plain
        currentH3 = ''
      } else if (b.level >= 3) {
        currentH3 = plain
      }
      pendingTableCaption = ''
      continue
    }

    if (b.type === 'paragraph' && b.captionKind === 'table') {
      pendingTableCaption = headingToPlainText(b.text)
      continue
    }

    if (b.type === 'table') {
      const rawHeaders = Array.isArray(b.rawHeaders) && b.rawHeaders.length > 0
        ? b.rawHeaders
        : (b.headers || []).map((runs) => runs.map((r) => r.text || '').join(''))
      const headers = rawHeaders.map((h) => cellToPlainText(h))
      if (headers.some((h) => h !== '')) {
        const rawRows = Array.isArray(b.rawRows)
          ? b.rawRows.map((r) => r.cells || [])
          : (b.rows || []).map((row) => row.map((runs) => runs.map((r) => r.text || '').join('')))
        const rows = rawRows.map((cells) => {
          const out = []
          for (let c = 0; c < headers.length; c += 1) {
            out.push(cellToPlainText(cells[c] ?? ''))
          }
          return out
        })
        tables.push({
          line: b.line || 0,
          section: currentH3 || currentH2 || pendingTableCaption || '',
          caption: pendingTableCaption,
          headers,
          rows,
        })
      }
      pendingTableCaption = ''
      continue
    }

    pendingTableCaption = ''
  }

  if (tables.length === 0) {
    return { ok: false, error: '未在 Markdown 中找到可导出的表格' }
  }

  const caseTables = tables.filter((t) =>
    t.headers.some((h) => CASE_ID_COL_RE.test(h.replace(/\s+/g, ' ').trim())),
  )

  if (caseTables.length > 0) {
    return mergeTables(caseTables, '所属分组', 'test_cases')
  }

  // 回退：按表头签名分组，取总数据行数最多的组
  const groups = new Map()
  for (const t of tables) {
    const key = t.headers.join('\0')
    if (!groups.has(key)) groups.set(key, { tables: [], totalRows: 0 })
    const g = groups.get(key)
    g.tables.push(t)
    g.totalRows += t.rows.length
  }
  let best = null
  for (const g of groups.values()) {
    if (!best || g.totalRows > best.totalRows) best = g
  }
  return mergeTables(best.tables, '所属章节', 'largest_group')
}

function mergeTables(selected, groupColName, mode) {
  const signatures = new Set(selected.map((t) => t.headers.join('\0')))
  const isHeterogeneous = signatures.size > 1

  const unionHeaders = []
  for (const t of selected) {
    for (const h of t.headers) {
      if (!unionHeaders.includes(h)) unionHeaders.push(h)
    }
  }

  const alreadyHasGroup = unionHeaders.some((h) => GROUP_COL_RE.test(h))
  const addGroupCol = (selected.length > 1 || isHeterogeneous) && !alreadyHasGroup
  const finalHeaders = addGroupCol ? [groupColName, ...unionHeaders] : [...unionHeaders]
  const colIndexMap = new Map(unionHeaders.map((h, i) => [h, i]))

  const mergedRows = []
  for (const t of selected) {
    for (const row of t.rows) {
      const aligned = new Array(unionHeaders.length).fill('')
      for (let c = 0; c < t.headers.length; c += 1) {
        const targetIdx = colIndexMap.get(t.headers[c])
        if (targetIdx !== undefined && aligned[targetIdx] === '') {
          aligned[targetIdx] = row[c] ?? ''
        }
      }
      mergedRows.push(addGroupCol ? [t.section, ...aligned] : aligned)
    }
  }

  return {
    ok: true,
    headers: finalHeaders,
    rows: mergedRows,
    tableCount: selected.length,
    mode,
  }
}

function escapeCsvCell(val) {
  const s = String(val ?? '')
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

/** 将表头与数据行序列化为带 UTF-8 BOM 的 RFC 4180 CSV 文本（Windows Excel 直开无乱码）。 */
export function serializeCsv(headers, rows) {
  const colCount = headers.length
  const lines = [headers.map(escapeCsvCell).join(',')]
  for (const row of rows) {
    const padded = []
    for (let i = 0; i < colCount; i += 1) {
      padded.push(escapeCsvCell(row[i] ?? ''))
    }
    lines.push(padded.join(','))
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

/** 一步完成 parsed AST → UTF-8 BOM CSV 字符串。 */
export function exportMarkdownToCsv(parsed) {
  const dataset = extractCsvDataset(parsed)
  if (!dataset.ok) return dataset
  const csv = serializeCsv(dataset.headers, dataset.rows)
  return {
    ok: true,
    csv,
    headers: dataset.headers,
    rowCount: dataset.rows.length,
    tableCount: dataset.tableCount,
    mode: dataset.mode,
  }
}
