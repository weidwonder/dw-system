// Markdown 表格 → Excel 兼容 UTF-8 BOM CSV 导出模块（dw-prd-human，零第三方依赖）。
// 复用 lib/markdown.mjs 的 AST 与行内解析，支持多章节测试用例表合并、异构双表并集对齐、
// 重复列名保真、RFC 4180 换行转义与电子表格公式注入防护。
import { parseInline } from './markdown.mjs'

const CASE_ID_COL_RE = /^(?:用例编号|用例\s*id|case\s*id|tc\s*id)$/i
const GROUP_COL_RE = /^(?:所属分组|所属模块|所属功能|所属章节)$/

// 防电子表格 CSV 公式注入：拦截 = / + / @ 以及非纯连字符、非纯数值的 - 前缀（含前导空白或制表/回车）
const FORMULA_INJECTION_RE = /^[\s\u00A0]*[=+@]|^[\s\u00A0]*-(?!\s*$)(?!\d+(?:\.\d+)?%?\s*$)/

function runsToPlainText(runs) {
  const joined = (runs || []).map((r) => (r.break ? '\n' : (r.text || ''))).join('')
  return joined.split('\n').map((line) => line.trim()).join('\n').trim()
}

/**
 * 将单个 Markdown 单元格文本清洗为适合 CSV / Excel 展示的纯文本：
 * 统一复用 `parseInline` 识别真实 `<br>` 软换行并保留行内代码 `` `<br>` `` 与反斜杠转义 `\<br>` 的字面语义。
 */
export function cellToPlainText(rawCell) {
  const s = String(rawCell ?? '').replace(/\r\n?/g, '\n')
  return runsToPlainText(parseInline(s))
}

function headingToPlainText(text) {
  return runsToPlainText(parseInline(String(text ?? '')))
}

/**
 * 为单张表的列名列表生成按「列名 + 表内出现序号」定位的唯一槽位键，
 * 避免重复列名（如多列「备注」）在去重或合并时静默覆盖数据。
 */
function buildColumnSlotKeys(headers) {
  const seen = new Map()
  return headers.map((h) => {
    const occ = seen.get(h) || 0
    seen.set(h, occ + 1)
    return { key: `${h}\0#${occ}`, label: h }
  })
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
      const headers = Array.isArray(b.rawHeaders) && b.rawHeaders.length > 0
        ? b.rawHeaders.map((h) => cellToPlainText(h))
        : (b.headers || []).map((runs) => runsToPlainText(runs))
      if (headers.some((h) => h !== '')) {
        const rows = Array.isArray(b.rawRows)
          ? b.rawRows.map((r) => {
            const cells = r.cells || []
            const out = []
            for (let c = 0; c < headers.length; c += 1) out.push(cellToPlainText(cells[c] ?? ''))
            return out
          })
          : (b.rows || []).map((row) => {
            const out = []
            for (let c = 0; c < headers.length; c += 1) out.push(runsToPlainText(row[c] || []))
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
  const unionSlots = []
  const slotIndexMap = new Map()

  const tableSlotKeys = selected.map((t) => {
    const slots = buildColumnSlotKeys(t.headers)
    for (const s of slots) {
      if (!slotIndexMap.has(s.key)) {
        slotIndexMap.set(s.key, unionSlots.length)
        unionSlots.push(s)
      }
    }
    return slots
  })

  // 仅当每张表都自带分组列时才省略额外分组首列，避免异构表中某张表缺分组导致对应行分组为空
  const allTablesHaveGroup = selected.every((t) => t.headers.some((h) => GROUP_COL_RE.test(h)))
  const addGroupCol = selected.length > 1 && !allTablesHaveGroup
  const unionHeaders = unionSlots.map((s) => s.label)
  const finalHeaders = addGroupCol ? [groupColName, ...unionHeaders] : [...unionHeaders]

  const mergedRows = []
  for (let ti = 0; ti < selected.length; ti += 1) {
    const t = selected[ti]
    const slots = tableSlotKeys[ti]
    for (const row of t.rows) {
      const aligned = new Array(unionSlots.length).fill('')
      for (let c = 0; c < slots.length; c += 1) {
        const targetIdx = slotIndexMap.get(slots[c].key)
        if (targetIdx !== undefined) {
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

/** 对可能被 Excel / WPS 解释为公式的单元格文本加单引号前缀防公式注入，保留纯负数与连字符占位。 */
export function sanitizeFormulaCell(val) {
  const s = String(val ?? '')
  if (FORMULA_INJECTION_RE.test(s)) return `'${s}`
  return s
}

function escapeCsvCell(val) {
  const s = sanitizeFormulaCell(val)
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
