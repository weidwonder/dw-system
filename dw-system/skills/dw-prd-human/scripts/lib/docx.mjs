// 纯 Node.js OOXML (.docx) 构建器与 PKZIP 打包器（零第三方依赖）。
// 输出严格符合 ECMA-376 Office Open XML 规范的 Word 文档：统一中文商务排版、分级标题、
// 每组独立重排的多级编号、跨页重复表头表格、图表防跨页分离、等比缩放单图与
// 多列对比图网格、降级占位卡片以及页眉页码页脚。
import { deflateRawSync } from 'node:zlib'

// ── IEEE 802.3 CRC32 + PKZIP 2.0 打包 ─────────────────────────────────────

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

/**
 * 将内存文件条目打包为标准 ZIP Buffer。
 * entries: Array<{ name: string, data: Buffer | string, store?: boolean }>
 */
export function createZip(entries) {
  const localChunks = []
  const centralChunks = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8')
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8')
    const crc = crc32(raw)
    const useStore = Boolean(entry.store) || raw.length === 0
    const comp = useStore ? raw : deflateRawSync(raw)
    const method = useStore ? 0 : 8

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x5421, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(comp.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)

    localChunks.push(local, nameBuf, comp)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x5421, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(comp.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)

    centralChunks.push(central, nameBuf)
    offset += 30 + nameBuf.length + comp.length
  }

  const centralDir = Buffer.concat(centralChunks)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localChunks, centralDir, eocd])
}

// ── XML 清洗与转义 ────────────────────────────────────────────────────────

/** 剥离 XML 1.0 非法控制字符并转义 5 个核心实体。 */
export function xmlEscape(input) {
  return String(input ?? '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

// A4 宽度 11906 dxa，左右边距各 1440 dxa（1 英寸）→ 可用宽度 9026 dxa
const PAGE_CONTENT_DXA = 9026
const MAX_SINGLE_IMG_W_EMU = 5303520 // ~14.7 cm
const MAX_SINGLE_IMG_H_EMU = 6600000 // ~18.3 cm
const EMU_PER_PX = 9525              // 96 DPI 基准

/** 等比缩放图片尺寸到目标框内，始终保持原始纵横比不变形。 */
export function scaleImageEmu(pxW, pxH, maxWEmu, maxHEmu) {
  const safeW = Math.max(1, Number(pxW) || 800)
  const safeH = Math.max(1, Number(pxH) || 450)
  // 高清截屏为 2x scale，按逻辑像素换算；极小图（如测试 1×1）按 1x 避免趋零
  const div = (safeW >= 32 && safeH >= 32) ? 2 : 1
  let wEmu = (safeW / div) * EMU_PER_PX
  let hEmu = (safeH / div) * EMU_PER_PX
  const ratio = Math.min(1, maxWEmu / wEmu, maxHEmu / hEmu)
  wEmu = Math.max(1, Math.round(wEmu * ratio))
  hEmu = Math.max(1, Math.round(hEmu * ratio))
  return { cx: wEmu, cy: hEmu }
}

/** 严格按 ECMA-376 CT_PPr 顺序组装段落属性。 */
function buildPPr({ pStyle, keepNext, keepLines, numPr, pBdr, shd, spacing, ind, jc, outlineLvl } = {}) {
  const parts = []
  if (pStyle) parts.push(`<w:pStyle w:val="${pStyle}"/>`)
  if (keepNext) parts.push('<w:keepNext/>')
  if (keepLines) parts.push('<w:keepLines/>')
  if (numPr) parts.push(numPr)
  if (pBdr) parts.push(pBdr)
  if (shd) parts.push(shd)
  if (spacing) parts.push(spacing)
  if (ind) parts.push(ind)
  if (jc) parts.push(`<w:jc w:val="${jc}"/>`)
  if (outlineLvl !== undefined) parts.push(`<w:outlineLvl w:val="${outlineLvl}"/>`)
  return parts.length ? `<w:pPr>${parts.join('')}</w:pPr>` : ''
}

/** 严格按 ECMA-376 CT_RPr 顺序组装文字属性，且确保 `<w:color>` 至多出现一次。 */
function buildRPr({ rFonts, bold, italic, strike, color, sz, highlight, underline, shd } = {}) {
  const parts = []
  if (rFonts) parts.push(rFonts)
  if (bold) parts.push('<w:b/>')
  if (italic) parts.push('<w:i/>')
  if (strike) parts.push('<w:strike/>')
  if (color) parts.push(`<w:color w:val="${color}"/>`)
  if (sz) parts.push(`<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`)
  if (highlight) parts.push(`<w:highlight w:val="${highlight}"/>`)
  if (underline) parts.push(`<w:u w:val="${underline}"/>`)
  if (shd) parts.push(shd)
  return parts.length ? `<w:rPr>${parts.join('')}</w:rPr>` : ''
}

/** 严格按 ECMA-376 CT_TblPr 顺序组装表格属性：tblW → tblBorders → shd → tblLayout → tblCellMar。 */
function buildTblPr({ widthDxa, borders, shd, layout, cellMar }) {
  const parts = [`<w:tblW w:w="${widthDxa}" w:type="dxa"/>`]
  if (borders) parts.push(`<w:tblBorders>${borders}</w:tblBorders>`)
  if (shd) parts.push(shd)
  if (layout) parts.push(`<w:tblLayout w:type="${layout}"/>`)
  if (cellMar) parts.push(`<w:tblCellMar>${cellMar}</w:tblCellMar>`)
  return `<w:tblPr>${parts.join('')}</w:tblPr>`
}

function buildStylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      ${buildRPr({
        rFonts: '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="微软雅黑" w:cs="Calibri"/>',
        color: '1F2329',
        sz: '21',
      })}
    </w:rPrDefault>
    <w:pPrDefault>
      ${buildPPr({ spacing: '<w:spacing w:before="40" w:after="100" w:line="320" w:lineRule="auto"/>' })}
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="DocTitle">
    <w:name w:val="Title"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    ${buildPPr({
      keepNext: true,
      pBdr: '<w:pBdr><w:bottom w:val="single" w:sz="12" w:space="8" w:color="1D4ED8"/></w:pBdr>',
      spacing: '<w:spacing w:before="120" w:after="240" w:line="360" w:lineRule="auto"/>',
    })}
    ${buildRPr({ bold: true, color: '111827', sz: '40' })}
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    ${buildPPr({
      keepNext: true,
      keepLines: true,
      spacing: '<w:spacing w:before="280" w:after="120" w:line="320" w:lineRule="auto"/>',
      outlineLvl: 0,
    })}
    ${buildRPr({ bold: true, color: '1D4ED8', sz: '30' })}
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    ${buildPPr({
      keepNext: true,
      keepLines: true,
      spacing: '<w:spacing w:before="220" w:after="90" w:line="300" w:lineRule="auto"/>',
      outlineLvl: 1,
    })}
    ${buildRPr({ bold: true, color: '2B579A', sz: '25' })}
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    ${buildPPr({
      keepNext: true,
      keepLines: true,
      spacing: '<w:spacing w:before="160" w:after="60" w:line="280" w:lineRule="auto"/>',
      outlineLvl: 2,
    })}
    ${buildRPr({ bold: true, color: '1F2329', sz: '22' })}
  </w:style>
  <w:style w:type="paragraph" w:styleId="TableCaption">
    <w:name w:val="Table Caption"/>
    <w:basedOn w:val="Normal"/>
    ${buildPPr({
      keepNext: true,
      spacing: '<w:spacing w:before="140" w:after="60" w:line="260" w:lineRule="auto"/>',
      jc: 'center',
    })}
    ${buildRPr({ bold: true, color: '1F2329', sz: '20' })}
  </w:style>
  <w:style w:type="paragraph" w:styleId="FigureCaption">
    <w:name w:val="Figure Caption"/>
    <w:basedOn w:val="Normal"/>
    ${buildPPr({
      spacing: '<w:spacing w:before="60" w:after="160" w:line="260" w:lineRule="auto"/>',
      jc: 'center',
    })}
    ${buildRPr({ color: '57606A', sz: '18' })}
  </w:style>
</w:styles>`
}

function buildNumberingXml(listNumInstances) {
  const nums = listNumInstances.map(({ numId, abstractNumId }) => `
  <w:num w:numId="${numId}">
    <w:abstractNumId w:val="${abstractNumId}"/>
    <w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>
    <w:lvlOverride w:ilvl="1"><w:startOverride w:val="1"/></w:lvlOverride>
    <w:lvlOverride w:ilvl="2"><w:startOverride w:val="1"/></w:lvlOverride>
  </w:num>`).join('')

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="1">
    <w:multiLevelType w:val="hybridMultilevel"/>
    <w:lvl w:ilvl="0">
      <w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="420" w:hanging="240"/></w:pPr>
    </w:lvl>
    <w:lvl w:ilvl="1">
      <w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="◦"/><w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="840" w:hanging="240"/></w:pPr>
    </w:lvl>
    <w:lvl w:ilvl="2">
      <w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="▪"/><w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="1260" w:hanging="240"/></w:pPr>
    </w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="2">
    <w:multiLevelType w:val="hybridMultilevel"/>
    <w:lvl w:ilvl="0">
      <w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="420" w:hanging="280"/></w:pPr>
    </w:lvl>
    <w:lvl w:ilvl="1">
      <w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="(%2)"/><w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="840" w:hanging="320"/></w:pPr>
    </w:lvl>
    <w:lvl w:ilvl="2">
      <w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%3)"/><w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="1260" w:hanging="280"/></w:pPr>
    </w:lvl>
  </w:abstractNum>${nums}
</w:numbering>`
}

function buildHeaderXml(titleText) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    ${buildPPr({
      pBdr: '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="E5E7EB"/></w:pBdr>',
      jc: 'right',
    })}
    <w:r>
      ${buildRPr({ rFonts: '<w:rFonts w:eastAsia="微软雅黑"/>', color: '8C959F', sz: '17' })}
      <w:t xml:space="preserve">${xmlEscape(titleText || '产品需求文档')}</w:t>
    </w:r>
  </w:p>
</w:hdr>`
}

function buildFooterXml() {
  const fRPr = buildRPr({ rFonts: '<w:rFonts w:eastAsia="微软雅黑"/>', color: '8C959F', sz: '17' })
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    ${buildPPr({ jc: 'center' })}
    <w:r>${fRPr}<w:t xml:space="preserve">第 </w:t></w:r>
    <w:r><w:fldChar w:fldCharType="begin"/></w:r>
    <w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>
    <w:r><w:fldChar w:fldCharType="end"/></w:r>
    <w:r>${fRPr}<w:t xml:space="preserve"> 页 / 共 </w:t></w:r>
    <w:r><w:fldChar w:fldCharType="begin"/></w:r>
    <w:r><w:instrText xml:space="preserve"> NUMPAGES </w:instrText></w:r>
    <w:r><w:fldChar w:fldCharType="end"/></w:r>
    <w:r>${fRPr}<w:t xml:space="preserve"> 页</w:t></w:r>
  </w:p>
</w:ftr>`
}

function estimateColumnWidths(headers, rows) {
  const cols = headers.length
  if (cols <= 0) return []
  const weights = new Array(cols).fill(4)
  const textWeight = (runs) => {
    const s = (runs || []).map((r) => r.text || '').join('')
    let w = 0
    for (const ch of s) w += /[\u4e00-\u9fff]/.test(ch) ? 2 : 1
    return Math.min(48, Math.max(4, w))
  }
  for (let c = 0; c < cols; c += 1) {
    weights[c] = Math.max(weights[c], textWeight(headers[c]))
  }
  for (const row of rows.slice(0, 30)) {
    for (let c = 0; c < cols; c += 1) {
      weights[c] = Math.max(weights[c], Math.round(textWeight(row[c]) * 0.85))
    }
  }
  const totalWeight = weights.reduce((a, b) => a + b, 0)
  const minCol = Math.min(900, Math.floor(PAGE_CONTENT_DXA / cols))
  const raw = weights.map((w) => Math.max(minCol, Math.round((w / totalWeight) * PAGE_CONTENT_DXA)))
  const sum = raw.reduce((a, b) => a + b, 0)
  const scaled = raw.map((w) => Math.round((w / sum) * PAGE_CONTENT_DXA))
  const diff = PAGE_CONTENT_DXA - scaled.reduce((a, b) => a + b, 0)
  const maxIdx = scaled.indexOf(Math.max(...scaled))
  scaled[maxIdx] += diff
  return scaled
}

function equalColumnWidths(cols) {
  const base = Math.floor(PAGE_CONTENT_DXA / cols)
  const arr = new Array(cols).fill(base)
  arr[cols - 1] += PAGE_CONTENT_DXA - base * cols
  return arr
}

/**
 * 构建完整 `.docx` Buffer。
 * model: { title, blocks, resolvedAssets }
 */
export function buildDocx(model) {
  const { title = '产品需求文档', blocks = [], resolvedAssets = new Map() } = model

  const mediaFiles = []
  const extraRels = []
  const listNumInstances = []
  let nextRelIdx = 10
  let nextDocPrId = 1
  let nextNumId = 1

  const allocNumId = (abstractNumId) => {
    const numId = nextNumId
    nextNumId += 1
    listNumInstances.push({ numId, abstractNumId })
    return numId
  }

  const registerImage = (asset) => {
    const ext = asset.ext === 'jpg' ? 'jpeg' : (asset.ext || 'png')
    const idx = mediaFiles.length + 1
    const rId = `rId${nextRelIdx}`
    nextRelIdx += 1
    const mediaPath = `media/image${idx}.${ext}`
    mediaFiles.push({ name: `word/${mediaPath}`, rId, buffer: asset.buffer, ext })
    extraRels.push({
      id: rId,
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
      target: mediaPath,
    })
    return rId
  }

  const registerLink = (href) => {
    const rId = `rId${nextRelIdx}`
    nextRelIdx += 1
    extraRels.push({
      id: rId,
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink',
      target: href,
      external: true,
    })
    return rId
  }

  const renderRuns = (runs, extraStyle = {}) => {
    return (runs || []).map((run) => {
      if (run.break) return '<w:r><w:br/></w:r>'
      const isExternalHref = Boolean(run.href && /^(?:https?:|mailto:)/i.test(run.href))
      const color = isExternalHref ? '1D4ED8' : (run.code ? 'B42318' : (extraStyle.color || ''))
      const rPr = buildRPr({
        rFonts: run.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="微软雅黑"/>' : '',
        bold: Boolean(run.bold || extraStyle.bold),
        italic: Boolean(run.italic || extraStyle.italic),
        strike: Boolean(run.strike),
        color,
        sz: run.code ? '19' : (extraStyle.sz || ''),
        highlight: run.highlight ? 'yellow' : '',
        underline: isExternalHref ? 'single' : '',
        shd: run.code ? '<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>' : '',
      })
      const runXml = `<w:r>${rPr}<w:t xml:space="preserve">${xmlEscape(run.text || '')}</w:t></w:r>`
      if (isExternalHref) {
        const rId = registerLink(run.href)
        return `<w:hyperlink r:id="${rId}">${runXml}</w:hyperlink>`
      }
      return runXml
    }).join('')
  }

  const renderDrawingXml = (rId, cx, cy, altText) => {
    const id = nextDocPrId
    nextDocPrId += 1
    const name = xmlEscape(altText || `Picture ${id}`)
    return `<w:r><w:drawing>
      <wp:inline distT="0" distB="0" distL="0" distR="0">
        <wp:extent cx="${cx}" cy="${cy}"/>
        <wp:docPr id="${id}" name="${name}" descr="${name}"/>
        <wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>
        <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
            <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>
              <pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
              <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
            </pic:pic>
          </a:graphicData>
        </a:graphic>
      </wp:inline>
    </w:drawing></w:r>`
  }

  const renderPlaceholderCard = (heading, detailLines, hintText, widthDxa = PAGE_CONTENT_DXA) => {
    const paras = [
      `<w:p>${buildPPr({ spacing: '<w:spacing w:before="40" w:after="60"/>' })}<w:r>${buildRPr({ bold: true, color: '9A3412', sz: '20' })}<w:t xml:space="preserve">${xmlEscape(heading)}</w:t></w:r></w:p>`,
      ...detailLines.filter(Boolean).map((line) =>
        `<w:p>${buildPPr({ spacing: '<w:spacing w:before="20" w:after="40" w:line="260" w:lineRule="auto"/>' })}<w:r>${buildRPr({ rFonts: '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="微软雅黑"/>', color: '475569', sz: '18' })}<w:t xml:space="preserve">${xmlEscape(line)}</w:t></w:r></w:p>`
      ),
      hintText
        ? `<w:p>${buildPPr({ spacing: '<w:spacing w:before="40" w:after="20"/>' })}<w:r>${buildRPr({ color: '64748B', sz: '17' })}<w:t xml:space="preserve">${xmlEscape(hintText)}</w:t></w:r></w:p>`
        : '',
    ].filter(Boolean).join('')

    return `<w:tbl>
      ${buildTblPr({
        widthDxa,
        borders: '<w:top w:val="dashed" w:sz="6" w:space="0" w:color="CBD5E1"/><w:left w:val="single" w:sz="18" w:space="0" w:color="D97706"/><w:bottom w:val="dashed" w:sz="6" w:space="0" w:color="CBD5E1"/><w:right w:val="dashed" w:sz="6" w:space="0" w:color="CBD5E1"/>',
        cellMar: '<w:top w:w="120" w:type="dxa"/><w:left w:w="180" w:type="dxa"/><w:bottom w:w="120" w:type="dxa"/><w:right w:w="180" w:type="dxa"/>',
      })}
      <w:tblGrid><w:gridCol w:w="${widthDxa}"/></w:tblGrid>
      <w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w="${widthDxa}" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="FFFBEB"/></w:tcPr>${paras}</w:tc></w:tr>
    </w:tbl><w:p>${buildPPr({ spacing: '<w:spacing w:before="0" w:after="80"/>' })}</w:p>`
  }

  const renderFigureCaption = (captionText) => {
    if (!captionText) return ''
    return `<w:p>${buildPPr({ pStyle: 'FigureCaption' })}<w:r><w:t xml:space="preserve">${xmlEscape(captionText)}</w:t></w:r></w:p>`
  }

  const bodyParts = []
  let seenFirstH1 = false

  for (let idx = 0; idx < blocks.length; idx += 1) {
    const b = blocks[idx]

    if (b.type === 'heading') {
      let style = 'Heading3'
      if (b.level === 1 && !seenFirstH1) {
        style = 'DocTitle'
        seenFirstH1 = true
      } else if (b.level <= 2) {
        style = 'Heading1'
      } else if (b.level === 3) {
        style = 'Heading2'
      }
      bodyParts.push(`<w:p>${buildPPr({ pStyle: style })}${renderRuns(b.runs)}</w:p>`)
      continue
    }

    if (b.type === 'hr') {
      bodyParts.push(`<w:p>${buildPPr({ pBdr: '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="D0D7DE"/></w:pBdr>', spacing: '<w:spacing w:before="80" w:after="120"/>' })}</w:p>`)
      continue
    }

    if (b.type === 'paragraph') {
      if (b.captionKind === 'table') {
        const clean = b.text.replace(/^\*\*(.*)\*\*$/, '$1').trim()
        bodyParts.push(`<w:p>${buildPPr({ pStyle: 'TableCaption' })}<w:r><w:t xml:space="preserve">${xmlEscape(clean)}</w:t></w:r></w:p>`)
      } else if (b.captionKind === 'figure') {
        const clean = b.text.replace(/^\*\*(.*)\*\*$/, '$1').trim()
        bodyParts.push(renderFigureCaption(clean))
      } else {
        bodyParts.push(`<w:p>${renderRuns(b.runs)}</w:p>`)
      }
      continue
    }

    if (b.type === 'list') {
      // 按层级维护有序编号上下文：无序项切换时重置同级及更深层的有序 numId，避免跨父项连号
      const bulletNumId = allocNumId(1)
      const orderedByDepth = new Map()
      const ensureOrderedNumId = (depth) => {
        if (!orderedByDepth.has(depth)) orderedByDepth.set(depth, allocNumId(2))
        return orderedByDepth.get(depth)
      }

      for (const it of b.items) {
        if (!it.ordered) {
          for (const d of [...orderedByDepth.keys()]) {
            if (d >= it.depth) orderedByDepth.delete(d)
          }
          bodyParts.push(
            `<w:p>${buildPPr({ numPr: `<w:numPr><w:ilvl w:val="${it.depth}"/><w:numId w:val="${bulletNumId}"/></w:numPr>`, spacing: '<w:spacing w:before="20" w:after="60" w:line="300" w:lineRule="auto"/>' })}${renderRuns(it.runs)}</w:p>`
          )
        } else {
          // 若存在已激活的同级或上层有序 numId，则复用以由 hybridMultilevel 自动重启子级；否则新建独立 numId
          const ancestorDepth = [...orderedByDepth.keys()].filter((d) => d <= it.depth).sort((a, b) => a - b)[0]
          const useNumId = ancestorDepth !== undefined ? orderedByDepth.get(ancestorDepth) : ensureOrderedNumId(it.depth)
          bodyParts.push(
            `<w:p>${buildPPr({ numPr: `<w:numPr><w:ilvl w:val="${it.depth}"/><w:numId w:val="${useNumId}"/></w:numPr>`, spacing: '<w:spacing w:before="20" w:after="60" w:line="300" w:lineRule="auto"/>' })}${renderRuns(it.runs)}</w:p>`
          )
        }
      }
      continue
    }

    if (b.type === 'blockquote') {
      const isWarn = b.kind === 'warn'
      const borderColor = isWarn ? 'D97706' : '2B579A'
      const fill = isWarn ? 'FFF8EB' : 'F4F8FC'
      const paras = b.lines.map((lineRuns) =>
        `<w:p>${buildPPr({ spacing: '<w:spacing w:before="30" w:after="40" w:line="300" w:lineRule="auto"/>' })}${renderRuns(lineRuns, { color: isWarn ? '7C2D12' : '1E3A5F' })}</w:p>`
      ).join('')
      bodyParts.push(`<w:tbl>
        ${buildTblPr({
          widthDxa: PAGE_CONTENT_DXA,
          borders: `<w:top w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/><w:left w:val="single" w:sz="24" w:space="0" w:color="${borderColor}"/>`,
          cellMar: '<w:top w:w="90" w:type="dxa"/><w:left w:w="180" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/><w:right w:w="160" w:type="dxa"/>',
        })}
        <w:tblGrid><w:gridCol w:w="${PAGE_CONTENT_DXA}"/></w:tblGrid>
        <w:tr><w:tc><w:tcPr><w:tcW w:w="${PAGE_CONTENT_DXA}" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${fill}"/></w:tcPr>${paras}</w:tc></w:tr>
      </w:tbl><w:p>${buildPPr({ spacing: '<w:spacing w:before="0" w:after="80"/>' })}</w:p>`)
      continue
    }

    if (b.type === 'code') {
      const codeLines = String(b.code || '').split('\n')
      const codeRPr = buildRPr({ rFonts: '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="微软雅黑"/>', color: '24292F', sz: '18' })
      const paras = codeLines.map((cl) =>
        `<w:p>${buildPPr({ spacing: '<w:spacing w:before="0" w:after="20" w:line="250" w:lineRule="auto"/>' })}<w:r>${codeRPr}<w:t xml:space="preserve">${xmlEscape(cl)}</w:t></w:r></w:p>`
      ).join('')
      bodyParts.push(`<w:tbl>
        ${buildTblPr({
          widthDxa: PAGE_CONTENT_DXA,
          borders: '<w:top w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/><w:left w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/><w:right w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/>',
          cellMar: '<w:top w:w="100" w:type="dxa"/><w:left w:w="160" w:type="dxa"/><w:bottom w:w="100" w:type="dxa"/><w:right w:w="160" w:type="dxa"/>',
        })}
        <w:tblGrid><w:gridCol w:w="${PAGE_CONTENT_DXA}"/></w:tblGrid>
        <w:tr><w:tc><w:tcPr><w:tcW w:w="${PAGE_CONTENT_DXA}" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F6F8FA"/></w:tcPr>${paras}</w:tc></w:tr>
      </w:tbl><w:p>${buildPPr({ spacing: '<w:spacing w:before="0" w:after="80"/>' })}</w:p>`)
      continue
    }

    if (b.type === 'table') {
      const colWidths = estimateColumnWidths(b.headers, b.rows)
      const gridXml = colWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')
      const alignVal = (a) => (a === 'center' || a === 'right' ? a : 'left')

      const headerCellsXml = b.headers.map((hRuns, cIdx) => `<w:tc>
        <w:tcPr><w:tcW w:w="${colWidths[cIdx]}" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="EDF2F7"/><w:vAlign w:val="center"/></w:tcPr>
        <w:p>${buildPPr({ spacing: '<w:spacing w:before="40" w:after="40" w:line="260" w:lineRule="auto"/>', jc: alignVal(b.alignments[cIdx]) })}${renderRuns(hRuns, { bold: true, sz: '19' })}</w:p>
      </w:tc>`).join('')

      const rowsXml = b.rows.map((rowCells, rIdx) => {
        const zebra = rIdx % 2 === 1 ? '<w:shd w:val="clear" w:color="auto" w:fill="FAFBFC"/>' : ''
        const cellsXml = rowCells.map((cRuns, cIdx) => `<w:tc>
          <w:tcPr><w:tcW w:w="${colWidths[cIdx]}" w:type="dxa"/>${zebra}<w:vAlign w:val="center"/></w:tcPr>
          <w:p>${buildPPr({ spacing: '<w:spacing w:before="30" w:after="30" w:line="260" w:lineRule="auto"/>', jc: alignVal(b.alignments[cIdx]) })}${renderRuns(cRuns, { sz: '19' })}</w:p>
        </w:tc>`).join('')
        return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cellsXml}</w:tr>`
      }).join('')

      bodyParts.push(`<w:tbl>
        ${buildTblPr({
          widthDxa: PAGE_CONTENT_DXA,
          borders: '<w:top w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/><w:bottom w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>',
          layout: 'fixed',
          cellMar: '<w:top w:w="70" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:right w:w="100" w:type="dxa"/>',
        })}
        <w:tblGrid>${gridXml}</w:tblGrid>
        <w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${headerCellsXml}</w:tr>
        ${rowsXml}
      </w:tbl><w:p>${buildPPr({ spacing: '<w:spacing w:before="0" w:after="100"/>' })}</w:p>`)
      continue
    }

    if (b.type === 'image' || b.type === 'proto' || b.type === 'mermaid') {
      const asset = resolvedAssets.get(idx)
      const caption = b.type === 'image' ? (b.alt || b.title || '') : (b.caption || '')
      if (asset && asset.ok) {
        const rId = registerImage(asset)
        const { cx, cy } = scaleImageEmu(asset.width, asset.height, MAX_SINGLE_IMG_W_EMU, MAX_SINGLE_IMG_H_EMU)
        bodyParts.push(`<w:p>${buildPPr({ keepNext: Boolean(caption), spacing: `<w:spacing w:before="120" w:after="${caption ? 40 : 120}"/>`, jc: 'center' })}${renderDrawingXml(rId, cx, cy, caption || b.type)}</w:p>`)
        if (caption) bodyParts.push(renderFigureCaption(caption))
      } else {
        const heading = asset?.title || (b.type === 'mermaid' ? '【流程图占位】' : b.type === 'proto' ? `【原型配图占位：${b.screen || '界面'}】` : `【图片占位：${b.src}】`)
        const details = asset?.details || (b.type === 'mermaid' ? String(b.code || '').split('\n').slice(0, 12) : [])
        const hint = asset?.hint || '未渲染配图，请查看关联原型文件或补齐渲染工具后重新导出。'
        bodyParts.push(renderPlaceholderCard(heading, details, hint))
        if (caption) bodyParts.push(renderFigureCaption(caption))
      }
      continue
    }

    if (b.type === 'proto_grid') {
      const cols = b.cols || 2
      const cellWidths = equalColumnWidths(cols)
      const gridCols = cellWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')
      const maxCellImgW = Math.floor((MAX_SINGLE_IMG_W_EMU - (cols - 1) * 180000) / cols)
      const maxCellImgH = 3800000
      const rowsXml = []
      const totalRows = Math.ceil(b.items.length / cols)

      for (let rIdx = 0; rIdx < totalRows; rIdx += 1) {
        const start = rIdx * cols
        const isLastRowWithCaption = Boolean(b.caption) && rIdx === totalRows - 1
        const cells = []
        for (let c = 0; c < cols; c += 1) {
          const cellDxa = cellWidths[c]
          const itemIdx = start + c
          const item = b.items[itemIdx]
          if (!item) {
            cells.push(`<w:tc><w:tcPr><w:tcW w:w="${cellDxa}" w:type="dxa"/></w:tcPr><w:p/></w:tc>`)
            continue
          }
          const asset = resolvedAssets.get(`${idx}:${itemIdx}`)
          let cellContent = ''
          if (asset && asset.ok) {
            const rId = registerImage(asset)
            const { cx, cy } = scaleImageEmu(asset.width, asset.height, maxCellImgW, maxCellImgH)
            cellContent = `<w:p>${buildPPr({ keepNext: Boolean(item.label) || isLastRowWithCaption, spacing: '<w:spacing w:before="40" w:after="40"/>', jc: 'center' })}${renderDrawingXml(rId, cx, cy, item.label || item.screen)}</w:p>`
          } else {
            const pTitle = `【原型占位：${item.screen || item.label || '界面'} / ${item.state || 'default'}】`
            cellContent = `<w:p>${buildPPr({ keepNext: Boolean(item.label) || isLastRowWithCaption, shd: '<w:shd w:val="clear" w:color="auto" w:fill="FFFBEB"/>', spacing: '<w:spacing w:before="80" w:after="80"/>', jc: 'center' })}<w:r>${buildRPr({ color: '9A3412', sz: '18' })}<w:t xml:space="preserve">${xmlEscape(pTitle)}</w:t></w:r></w:p>`
          }
          if (item.label) {
            cellContent += `<w:p>${buildPPr({ keepNext: isLastRowWithCaption, spacing: '<w:spacing w:before="20" w:after="60"/>', jc: 'center' })}<w:r>${buildRPr({ color: '57606A', sz: '17' })}<w:t xml:space="preserve">${xmlEscape(item.label)}</w:t></w:r></w:p>`
          }
          cells.push(`<w:tc><w:tcPr><w:tcW w:w="${cellDxa}" w:type="dxa"/><w:vAlign w:val="top"/></w:tcPr>${cellContent}</w:tc>`)
        }
        rowsXml.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.join('')}</w:tr>`)
      }

      bodyParts.push(`<w:tbl>
        ${buildTblPr({
          widthDxa: PAGE_CONTENT_DXA,
          borders: '<w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/>',
          layout: 'fixed',
          cellMar: '<w:top w:w="60" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/>',
        })}
        <w:tblGrid>${gridCols}</w:tblGrid>
        ${rowsXml.join('')}
      </w:tbl>`)
      if (b.caption) bodyParts.push(renderFigureCaption(b.caption))
      else bodyParts.push(`<w:p>${buildPPr({ spacing: '<w:spacing w:before="0" w:after="80"/>' })}</w:p>`)
    }
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    ${bodyParts.join('\n    ')}
    <w:sectPr>
      <w:headerReference w:type="default" r:id="rId3"/>
      <w:footerReference w:type="default" r:id="rId4"/>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
${extraRels.map((r) => `  <Relationship Id="${r.id}" Type="${r.type}" Target="${xmlEscape(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('\n')}
</Relationships>`

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Default Extension="gif" ContentType="image/gif"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
  <Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
</Types>`

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`

  const entries = [
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'word/_rels/document.xml.rels', data: docRelsXml },
    { name: 'word/styles.xml', data: buildStylesXml() },
    { name: 'word/numbering.xml', data: buildNumberingXml(listNumInstances) },
    { name: 'word/header1.xml', data: buildHeaderXml(title) },
    { name: 'word/footer1.xml', data: buildFooterXml() },
    { name: 'word/document.xml', data: documentXml },
    ...mediaFiles.map((m) => ({ name: m.name, data: m.buffer, store: true })),
  ]

  return createZip(entries)
}
