// dw-prd-human 导出与结构机检工具（`dw-prd-human/scripts/export-docx.mjs`）的契约测试。
//
// 覆盖五层：
// ① Markdown 解析与 `--check` 规则（含按钮【保存】/【填写原因】不误报、乘法公式不吞星号、多态 state 校验与 CLI 退出码 1）；
// ② 纯 Node OOXML / PKZIP 打包（CRC32+解压长校验、ECMA-376 子元素顺序与单 color、多级/松散/混合列表独立 numId、等比缩放、表头重复、单元格 <br> 软换行）；
// ③ 跨平台与错误/离线降级路径（Windows .cmd shell 判定、--no-render、无效 --chrome/--mmdc、目录输入与坏图降级、参数错误退出码 2）；
// ④ 真实端到端渲染链路（用 preview.mjs 生成多屏多状态原型 + 独立 HTML click 前后像素差异断言 + Mermaid 渲染进 docx，
//    并核验原原型零改动、--assets-dir 纯净无临时件、默认临时目录自动清理）；
// ⑤ 零依赖 UTF-8 BOM CSV 表格导出（RFC 4180 转义、多章节用例表合并补「所属分组」、Agent 异构双表并集合并、`--csv` 双导、`--csv-only` 离线单导与无表格报错）。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { inflateRawSync } from 'node:zlib'

import { checkMarkdown, parseMarkdown } from '../dw-system/skills/dw-prd-human/scripts/lib/markdown.mjs'
import { buildWinCmdLine, extractPrototypeScreens, findBrowser, findMmdc, needsWinShell, readImageSize } from '../dw-system/skills/dw-prd-human/scripts/lib/render.mjs'
import { buildDocx, crc32, createZip, scaleImageEmu, xmlEscape } from '../dw-system/skills/dw-prd-human/scripts/lib/docx.mjs'
import { cellToPlainText, exportMarkdownToCsv, extractCsvDataset, sanitizeFormulaCell, serializeCsv } from '../dw-system/skills/dw-prd-human/scripts/lib/csv.mjs'
import { commitDualOutputs } from '../dw-system/skills/dw-prd-human/scripts/export-docx.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const exportScript = path.join(repoRoot, 'dw-system', 'skills', 'dw-prd-human', 'scripts', 'export-docx.mjs')
const previewScript = path.join(repoRoot, 'dw-system', 'skills', 'dw-prd', 'scripts', 'preview.mjs')

// 最小合法 1×1 PNG（蓝点），供本地图片嵌入与尺寸读取测试，零外部依赖
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de' +
  '0000000c49444154789c6360f8cf00000201010018dd8d2b0000000049454e44ae426082',
  'hex',
)

// 最小合法 2×3 GIF89a 头，供 GIF 尺寸解析测试
const TINY_GIF = Buffer.from('474946383961020003000000003b', 'hex')

// 最小合法 JPEG SOF0 头（宽 16、高 12）
const TINY_JPEG = Buffer.from('ffd8ffc0001108000c001003011100021101031101ffd9', 'hex')

/** 纯 Node 解析 ZIP 归档目录，返回 Map<name, Buffer>，同步校验本地头、解压字节数与 CRC32。 */
function unzipEntries(zipBuf) {
  const out = new Map()
  let eocdPos = -1
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 1024); i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) { eocdPos = i; break }
  }
  assert.ok(eocdPos >= 0, 'ZIP 缺少 EOCD 结束记录')
  const count = zipBuf.readUInt16LE(eocdPos + 10)
  let pos = zipBuf.readUInt32LE(eocdPos + 16)
  for (let i = 0; i < count; i += 1) {
    assert.equal(zipBuf.readUInt32LE(pos), 0x02014b50, `中央目录第 ${i} 项签名损坏`)
    const method = zipBuf.readUInt16LE(pos + 10)
    const expectedCrc = zipBuf.readUInt32LE(pos + 16)
    const compSize = zipBuf.readUInt32LE(pos + 20)
    const uncompSize = zipBuf.readUInt32LE(pos + 24)
    const nameLen = zipBuf.readUInt16LE(pos + 28)
    const extraLen = zipBuf.readUInt16LE(pos + 30)
    const commentLen = zipBuf.readUInt16LE(pos + 32)
    const localOffset = zipBuf.readUInt32LE(pos + 42)
    const name = zipBuf.slice(pos + 46, pos + 46 + nameLen).toString('utf8')
    pos += 46 + nameLen + extraLen + commentLen

    assert.equal(zipBuf.readUInt32LE(localOffset), 0x04034b50, `本地头签名损坏：${name}`)
    const lNameLen = zipBuf.readUInt16LE(localOffset + 26)
    const lExtraLen = zipBuf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + lNameLen + lExtraLen
    const slice = zipBuf.slice(dataStart, dataStart + compSize)
    const data = method === 0 ? slice : inflateRawSync(slice)
    assert.equal(data.length, uncompSize, `ZIP 条目解压长度不匹配：${name}`)
    assert.equal(crc32(data), expectedCrc, `ZIP 条目 CRC32 校验失败：${name}`)
    out.set(name, data)
  }
  return out
}

function runNode(script, args, opts = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 32 * 1024 * 1024,
    ...opts,
  })
}

function withTempDir(prefix, fn) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// ── 1. 图片尺寸、XML 清洗、ZIP、缩放与跨平台执行单元测试 ────────────────────

test('readImageSize 准确读取 PNG / JPEG / GIF 宽高并拒绝损坏字节流', () => {
  assert.deepEqual(readImageSize(TINY_PNG), { width: 1, height: 1, ext: 'png', mime: 'image/png' })
  assert.deepEqual(readImageSize(TINY_GIF), { width: 2, height: 3, ext: 'gif', mime: 'image/gif' })
  assert.deepEqual(readImageSize(TINY_JPEG), { width: 16, height: 12, ext: 'jpeg', mime: 'image/jpeg' })
  assert.equal(readImageSize(Buffer.from('not an image')), null)
  assert.equal(readImageSize(Buffer.alloc(0)), null)
})

test('xmlEscape 剥离 XML 1.0 非法控制字符并转义五个核心实体', () => {
  const dirty = 'A & B < C > "D" \'E\'\x00\x07\x0b\x1f正常中文'
  assert.equal(xmlEscape(dirty), 'A &amp; B &lt; C &gt; &quot;D&quot; &apos;E&apos;正常中文')
})

test('createZip 支持 UTF-8 中文文件名、STORE/DEFLATE 与空文件并通过 CRC32 校验', () => {
  const zip = createZip([
    { name: 'word/说明.txt', data: Buffer.from('人读版 PRD 测试文本', 'utf8') },
    { name: 'word/media/pic.png', data: TINY_PNG, store: true },
    { name: 'empty.xml', data: Buffer.alloc(0) },
  ])
  const entries = unzipEntries(zip)
  assert.equal(entries.get('word/说明.txt').toString('utf8'), '人读版 PRD 测试文本')
  assert.deepEqual(entries.get('word/media/pic.png'), TINY_PNG)
  assert.equal(entries.get('empty.xml').length, 0)
})

test('scaleImageEmu 等比缩放宽扁图、细长图与极小图不破坏纵横比', () => {
  const wide = scaleImageEmu(1200, 80, 5303520, 6600000)
  assert.ok(Math.abs((wide.cx / wide.cy) - (1200 / 80)) < 0.05, `宽扁图变形：${JSON.stringify(wide)}`)
  assert.ok(wide.cx <= 5303520 && wide.cy <= 6600000)

  const tall = scaleImageEmu(100, 2000, 5303520, 6600000)
  assert.ok(Math.abs((tall.cx / tall.cy) - (100 / 2000)) < 0.01, `细长图变形：${JSON.stringify(tall)}`)
  assert.ok(tall.cx <= 5303520 && tall.cy <= 6600000)

  const tiny = scaleImageEmu(1, 1, 5303520, 6600000)
  assert.equal(tiny.cx, tiny.cy)
})

test('needsWinShell 与 buildWinCmdLine 正确处理 Windows .cmd/.bat 及含空格路径引号转义', () => {
  assert.equal(needsWinShell('mmdc.cmd', 'win32'), true)
  assert.equal(needsWinShell('C:\\Users\\Li Wei\\.local\\tools\\mermaid-cli\\node_modules\\.bin\\mmdc.cmd', 'win32'), true)
  assert.equal(needsWinShell('script.BAT', 'win32'), true)
  assert.equal(needsWinShell('mmdc', 'win32'), true)
  assert.equal(needsWinShell('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'win32'), false)
  assert.equal(needsWinShell('/usr/local/bin/mmdc', 'darwin'), false)
  assert.equal(needsWinShell('mmdc.cmd', 'linux'), false)

  const cmdLine = buildWinCmdLine(
    'C:\\Users\\Li Wei\\.local\\tools\\mermaid-cli\\node_modules\\.bin\\mmdc.cmd',
    ['-i', 'C:\\Users\\Li Wei\\AppData\\Local\\Temp\\flow 1.mmd', '-o', 'C:\\My Docs\\out.png', '-b', 'white'],
  )
  assert.equal(
    cmdLine,
    '""C:\\Users\\Li Wei\\.local\\tools\\mermaid-cli\\node_modules\\.bin\\mmdc.cmd" -i "C:\\Users\\Li Wei\\AppData\\Local\\Temp\\flow 1.mmd" -o "C:\\My Docs\\out.png" -b white"',
  )
  // 末尾带反斜杠的含空格路径须翻倍反斜杠，避免转义闭合引号
  assert.equal(
    buildWinCmdLine('mmdc.cmd', ['C:\\My Dir\\']),
    '"mmdc.cmd "C:\\My Dir\\\\""',
  )
})

// ── 2. Markdown 解析与 --check 机检 ────────────────────────────────────────

test('parseMarkdown 与 checkMarkdown 正常解析规范人读 PRD、业务乘法公式、多行英文及常规中文按钮', () => {
  const md = `# 订单导出-需求说明-V1.0

## 1. 概述

### 1.1 背景与目标

点击【试算样本量】、【填写原因】和【保存】按钮后触发校验，规则详见第 2.1 节与表 1-1。

计算口径：发生额*覆盖率*调整系数，以及变量公式 a*b*c 均应保持星号不误转斜体。

English wrapped
paragraph keeps space.

**表 1-1 功能清单**

| 编号 | 功能 | 说明 |
|---|---|---|
| 功能一 | 前置检查 | 校验必填项 |

## 2. 通用规则

### 2.1 状态流转

1. 第一步填写参数
    - 四空格缩进二级子项 A
    - 四空格缩进二级子项 B

2. 松散列表第二项应保持在同一列表块内

> 注意：参数修改后行置灰，需重新点击【试算样本量】。

\`\`\`text
1, 17:02:01, 对账汇总表, 42行
\`\`\`
`
  const parsed = parseMarkdown(md)
  assert.equal(parsed.title, '订单导出-需求说明-V1.0')
  assert.equal(parsed.unclosedFence, null)
  assert.ok(parsed.tableCaptions.has('1-1'))

  // 乘法公式不被误解析为斜体
  const formulaPara = parsed.blocks.find((b) => b.type === 'paragraph' && b.text.includes('发生额*覆盖率*调整系数'))
  assert.ok(formulaPara, '应保留原始乘法公式段落')
  assert.equal(formulaPara.runs.some((r) => r.italic), false, '业务乘法公式不应出现斜体 run')
  assert.ok(formulaPara.runs.map((r) => r.text).join('').includes('发生额*覆盖率*调整系数'))
  assert.ok(formulaPara.runs.map((r) => r.text).join('').includes('a*b*c'))

  // 英文跨行保留空格
  const enPara = parsed.blocks.find((b) => b.type === 'paragraph' && b.text.includes('English wrapped'))
  assert.equal(enPara.text, 'English wrapped paragraph keeps space.')

  // 松散列表归入同一 list 块，且 4 空格一级缩进为 depth=1 而非跳级到 depth=2
  const lists = parsed.blocks.filter((b) => b.type === 'list')
  assert.equal(lists.length, 1, '松散列表不应被拆成两块导致重复从 1 编号')
  assert.equal(lists[0].items[1].depth, 1, '4 空格首层子项应为 depth=1')

  const res = checkMarkdown(parsed, { inputDir: process.cwd() })
  assert.equal(res.ok, true, '规范源稿不应报错：' + JSON.stringify(res.errors))
  assert.deepEqual(res.errors, [])
  assert.deepEqual(res.warnings, [])
  assert.equal(res.stats.tables, 1)
})

test('checkMarkdown 精准拦截占位符、失效章节/表号引用、缺失原型文件/屏/状态、非法指令与行号偏移', () => {
  withTempDir('prd-human-chk-', (dir) => {
    const protoHtml = `<!doctype html><html><body>
      <section class="device-wrap is-desktop"><p class="device-name">前置检查</p><div class="device"><div class="screen"><div class="status is-default"></div><div class="status empty"></div></div></div></section>
    </body></html>`
    const protoPath = path.join(dir, 'proto.html')
    writeFileSync(protoPath, protoHtml)

    const badMd = `# {{需求标题}}

## 1. 概述

这里引用不存在的章节，见 13 章，见第 9.4 节，还引用不存在的表，见表 4-9。

这里残留了 TBD、TODO、FIXME、【待补充口径】、【填写：此处补文案】，但【填写原因】不应误报。

![缺失截图](./missing.png)

<!-- proto: screen="不存在的屏" state="default" -->

<!-- proto: screen="前置检查" state="nonexistent" -->

<!-- proto: file="./no-such-proto.html" screen="前置检查" -->

<!-- proto: badattr="x" -->

<!-- proto-grid: cols=2
  screen="前置检查" state="default"

  label="只有标签缺少定位"
-->

<!-- proto-grid: cols=5
  screen="前置检查"
-->

#### 跳级标题

\`\`\`text
未闭合代码块
`
    const parsed = parseMarkdown(badMd)
    // 验证仅传内存 prototypeHtml（不传 prototypePath）也能完成屏与状态校验
    const resMem = checkMarkdown(parsed, { inputDir: dir, prototypeHtml: protoHtml })
    assert.equal(resMem.ok, false)

    const codes = new Set(resMem.errors.map((e) => e.code))
    assert.ok(codes.has('unclosed_fence'), '应拦截未闭合代码围栏')
    assert.ok(codes.has('placeholder_left'), '应拦截占位符')
    assert.ok(codes.has('broken_section_ref'), '应拦截见 13 章 / 见第 9.4 节')
    assert.ok(codes.has('broken_table_ref'), '应拦截见表 4-9')
    assert.ok(codes.has('missing_local_image'), '应拦截缺失本地图片')
    assert.ok(codes.has('missing_proto_file'), '应拦截显式 file="./no-such-proto.html" 缺失')
    assert.ok(codes.has('missing_proto_screen'), '应拦截不存在的原型屏名')
    assert.ok(codes.has('missing_proto_state'), '应拦截不存在的原型状态')
    assert.ok(codes.has('invalid_proto_directive'), '应拦截不支持属性、cols=5 与缺少定位的 grid 项')

    // 确认【填写原因】未被 placeholder_left 误报
    assert.equal(
      resMem.errors.some((e) => e.code === 'placeholder_left' && e.message.includes('填写原因')),
      false,
      '普通中文按钮【填写原因】不应触发 placeholder_left',
    )
    // 确认 proto-grid 内含空行时行号精确指向「只有标签缺少定位」所在行
    const expectedLine = badMd.split('\n').findIndex((l) => l.includes('只有标签缺少定位')) + 1
    assert.ok(
      resMem.errors.some((e) => e.code === 'invalid_proto_directive' && e.line === expectedLine),
      `proto-grid 报错行号应精确为第 ${expectedLine} 行`,
    )

    const warnCodes = new Set(resMem.warnings.map((w) => w.code))
    assert.ok(warnCodes.has('heading_level_jump'), '应告警标题层级跳跃')

    // 再通过真实 CLI --check 校验退出码 1 与 JSON 报告
    const mdPath = path.join(dir, 'bad.md')
    writeFileSync(mdPath, badMd)
    const cliChk = runNode(exportScript, [mdPath, '--prototype', protoPath, '--check', '--json'])
    assert.equal(cliChk.status, 1, '存在机检错误时 CLI --check 必须退出码 1')
    const cliJson = JSON.parse(cliChk.stdout)
    assert.equal(cliJson.ok, false)
    const cliCodes = new Set(cliJson.errors.map((e) => e.code))
    for (const c of ['missing_proto_file', 'missing_proto_screen', 'missing_proto_state', 'broken_section_ref', 'placeholder_left']) {
      assert.ok(cliCodes.has(c), `CLI --check 漏报规则码：${c}`)
    }
  })
})

// ── 3. 纯 Node OOXML / ZIP 生成与 ECMA-376 合规校验 ─────────────────────────

test('buildDocx 产出符合 ECMA-376 顺序的 ZIP/OOXML，包含混合嵌套独立 numId、重复表头、降级卡片与嵌入图片', () => {
  const md = `# 测试文档-V1.0

## 1. 概述

包含 **加粗**、*斜体*、\`行内代码\`、~~删除线~~、==重点高亮==、特殊字符 A < B & C、[\`代码外链\`](https://example.com) 以及 [外部链接](https://example.com)。

1. 第一组第一条
   1. 子项一
   2. 子项二
2. 第一组第二条

- 无序父项一
  1. 嵌套有序一
  2. 嵌套有序二
- 无序父项二
  1. 应重新从 (1) 开始
  2. 第二项

**表 1-1 规则表**

| 编号 | 规则 | 备注 |
|---:|:---:|---|
| 1 | 金额 ≥ 80 万 | 全部抽取 |
| 2 | 剩余笔数 × 5% | 等距随机 |

1. 第二组应重新从 1 开始
2. 第二组第二条

> 注意：这是警示引用块，内含 \`inline_code\` 与 [警示外链](https://example.com) 用于核验单 color 约束。

![本地图](./ok.png)

<!-- proto: screen="首页" state="empty" caption="图 1-1 首页空态" -->

<!-- proto-grid: cols=3 caption="图 1-2 三列状态对比"
  screen="首页" state="empty" label="空态"
  screen="首页" state="default" label="正常态"
  screen="首页" state="loading" label="加载态"
-->

\`\`\`mermaid
flowchart LR
  A[输入] --> B[输出]
\`\`\`

图 1-3 全局流程图
`
  const parsed = parseMarkdown(md)
  const resolved = new Map()
  parsed.blocks.forEach((b, idx) => {
    if (b.type === 'image') {
      resolved.set(idx, { ok: true, buffer: TINY_PNG, width: 1, height: 1, ext: 'png' })
    }
  })

  const docxBuf = buildDocx({ title: parsed.title, blocks: parsed.blocks, resolvedAssets: resolved })
  assert.ok(Buffer.isBuffer(docxBuf) && docxBuf.length > 1000)

  const files = unzipEntries(docxBuf)
  for (const required of [
    '[Content_Types].xml',
    '_rels/.rels',
    'word/_rels/document.xml.rels',
    'word/styles.xml',
    'word/numbering.xml',
    'word/header1.xml',
    'word/footer1.xml',
    'word/document.xml',
    'word/media/image1.png',
  ]) {
    assert.ok(files.has(required), `docx 缺少必备部件：${required}`)
  }

  const docXml = files.get('word/document.xml').toString('utf8')
  const numXml = files.get('word/numbering.xml').toString('utf8')
  const relsXml = files.get('word/_rels/document.xml.rels').toString('utf8')

  assert.ok(docXml.includes('<w:pStyle w:val="DocTitle"/>'), '首 H1 应映射为 DocTitle')
  assert.ok(docXml.includes('<w:pStyle w:val="Heading1"/>'), 'H2 应映射为 Heading1')
  assert.ok(docXml.includes('<w:tblHeader/>'), '表格应设置跨页重复表头')
  assert.ok(docXml.includes('A &lt; B &amp; C'), 'XML 特殊字符必须转义')
  assert.ok(docXml.includes('图 1-1 首页空态'), '原型降级图注应保留')
  assert.ok(docXml.includes('图 1-2 三列状态对比'), '网格图注应保留')
  assert.ok(docXml.includes('图 1-3 全局流程图'), 'Mermaid 紧邻图注应绑定并保留')
  assert.ok(docXml.includes('<w:highlight w:val="yellow"/>'), '高亮标记应渲染')
  assert.ok(relsXml.includes('https://example.com') && relsXml.includes('TargetMode="External"'), '外部超链接应写入 rels')

  // ECMA-376 合规校验：每个 <w:rPr> 内 <w:color> 至多 1 个，且 rFonts 在 color/b 之前
  for (const m of docXml.matchAll(/<w:rPr>([\s\S]*?)<\/w:rPr>/g)) {
    const inner = m[1]
    const colors = [...inner.matchAll(/<w:color\b/g)]
    assert.ok(colors.length <= 1, `存在重复 <w:color> 违背 ECMA-376：${inner}`)
    const iFonts = inner.indexOf('<w:rFonts')
    const iColor = inner.indexOf('<w:color')
    if (iFonts >= 0 && iColor >= 0) {
      assert.ok(iFonts < iColor, `<w:rFonts> 必须在 <w:color> 之前：${inner}`)
    }
  }
  // ECMA-376 合规校验：每个 <w:tblPr> 内 tblBorders 必须在 tblLayout 之前
  for (const m of docXml.matchAll(/<w:tblPr>([\s\S]*?)<\/w:tblPr>/g)) {
    const inner = m[1]
    const iBdr = inner.indexOf('<w:tblBorders')
    const iLay = inner.indexOf('<w:tblLayout')
    if (iBdr >= 0 && iLay >= 0) {
      assert.ok(iBdr < iLay, `<w:tblBorders> 必须在 <w:tblLayout> 之前：${inner}`)
    }
  }

  // 两组独立顶层有序列表 + 无序下两组嵌套有序列表 = 至少 4 个独立有序 numId
  const orderedOverrides = [...numXml.matchAll(/<w:abstractNumId w:val="2"\/>/g)]
  assert.ok(orderedOverrides.length >= 4, `独立有序列表 numId 数量不足（实际 ${orderedOverrides.length}），混合嵌套会连号`)

  // 若本机有 python3，再过一次官方 zipfile CRC 完整性核验
  withTempDir('prd-human-zip-', (dir) => {
    const f = path.join(dir, 'sample.docx')
    writeFileSync(f, docxBuf)
    const zchk = spawnSync('python3', ['-m', 'zipfile', '-t', f], { encoding: 'utf8', timeout: 10000 })
    if (!zchk.error) {
      assert.equal(zchk.status, 0, 'python zipfile -t 校验失败：' + zchk.stderr)
    }
  })
})

// ── 4. CLI 参数、错误路径与 --no-render 离线模式 ───────────────────────────

test('CLI：--help 退出 0、import 无副作用、非法参数/缺失或目录输入优雅退出不留文件', () => {
  const helpRes = runNode(exportScript, ['--help'])
  assert.equal(helpRes.status, 0)
  assert.match(helpRes.stdout, /人读版 PRD 导出与机检工具/)

  const missingArg = runNode(exportScript, [])
  assert.equal(missingArg.status, 2)

  const unknownFlag = runNode(exportScript, ['--nonexistent-flag', 'foo.md'])
  assert.equal(unknownFlag.status, 2)

  withTempDir('prd-human-err-', (dir) => {
    const outFile = path.join(dir, 'should-not-exist.docx')
    const missingFile = runNode(exportScript, [path.join(dir, 'nope.md'), '-o', outFile])
    assert.equal(missingFile.status, 2)
    assert.equal(existsSync(outFile), false, '输入不存在时 MUST NOT 产生输出文件')

    // 输入为目录时应优雅返回退出码 1 与单段 JSON（不裸抛 EISDIR 堆栈）
    const dirInput = runNode(exportScript, [dir, '-o', outFile, '--json'])
    assert.equal(dirInput.status, 1)
    const errJson = JSON.parse(dirInput.stdout)
    assert.equal(errJson.ok, false)
    assert.match(errJson.error, /读取输入文件失败/)
    assert.equal(existsSync(outFile), false)
  })

  // 跨平台 file URL 导入模块本身不打印 HELP（兼容 Windows 盘符路径）
  const imp = spawnSync(process.execPath, ['-e', `import(${JSON.stringify(pathToFileURL(exportScript).href)})`], {
    encoding: 'utf8',
    timeout: 10000,
  })
  assert.equal(imp.status, 0, imp.stderr)
  assert.doesNotMatch(imp.stdout, /人读版 PRD 导出与机检工具/)
})

test('CLI：--no-render、失效 --chrome/--mmdc 与坏图片路径均优雅降级并正常产出 .docx', () => {
  withTempDir('prd-human-offline-', (dir) => {
    writeFileSync(path.join(dir, 'local.png'), TINY_PNG)
    const mdPath = path.join(dir, 'demo-prd.md')
    const outPath = path.join(dir, 'out', 'demo-prd.docx')
    writeFileSync(mdPath, `# 离线测试-V1.0

## 1. 概述

![本地示意](./local.png)

![目录而非图片](./)

<!-- proto: screen="屏一" caption="图 1-1 屏一" -->

\`\`\`mermaid
flowchart TD
  A[开始] --> B[结束]
\`\`\`
`)

    // 1) --no-render（含把目录当本地图片时降级为 image_missing 而非崩溃）
    const r1 = runNode(exportScript, [mdPath, '-o', outPath, '--no-render', '--json'])
    assert.equal(r1.status, 0, r1.stderr)
    const j1 = JSON.parse(r1.stdout)
    assert.equal(j1.ok, true)
    assert.equal(j1.embeddedImages, 1, '合法本地 PNG 应成功嵌入')
    assert.deepEqual(j1.fallbacks.map((x) => x.reason), ['image_missing', 'render_disabled', 'render_disabled'])
    assert.ok(existsSync(outPath))

    // 2) 不存在的 --chrome 与 --mmdc（传入存在的原型文件）
    const protoPath = path.join(dir, 'dummy-proto.html')
    writeFileSync(protoPath, '<!doctype html><html><body><div>hi</div></body></html>')
    const outPath2 = path.join(dir, 'out', 'demo-fallback.docx')
    const r2 = runNode(exportScript, [
      mdPath, '-o', outPath2,
      '--prototype', protoPath,
      '--chrome', path.join(dir, 'no-such-chrome'),
      '--mmdc', path.join(dir, 'no-such-mmdc'),
      '--json',
    ])
    assert.equal(r2.status, 0, r2.stderr)
    const j2 = JSON.parse(r2.stdout)
    assert.equal(j2.ok, true)
    assert.equal(j2.embeddedImages, 1)
    assert.deepEqual(j2.fallbacks.map((x) => x.reason), ['image_missing', 'browser_unavailable', 'mmdc_unavailable'])
    assert.ok(existsSync(outPath2))
  })
})

// ── 5. 端到端真实渲染链路（preview.mjs 多状态截屏 + click 差异 + Mermaid） ──

test('端到端：真实多屏多状态截屏（校验状态切换像素差异与 click 弹窗差异）、资产纯净与临时目录清理', (t) => {
  const browser = findBrowser()
  const mmdc = findMmdc()
  if (!browser.bin) {
    t.skip(`跳过真实浏览器截屏链路：${browser.reason}（离线与降级用例已全量覆盖）`)
    return
  }

  withTempDir('prd-human-e2e-', (dir) => {
    // 1. 使用真实 preview.mjs 生成两屏多状态桌面端原型
    const protoPath = path.join(dir, 'sample-prototype.html')
    const initRes = runNode(previewScript, ['init', protoPath, '--title', '批量生成底稿', '--subtitle', '测试原型', '--with-baseline'])
    assert.equal(initRes.status, 0, initRes.stderr)

    const s1 = runNode(previewScript, ['screen', protoPath, '--name', '前置检查', '--desktop', '--states', 'is-default'])
    assert.equal(s1.status, 0, s1.stderr)
    const s2 = runNode(previewScript, ['screen', protoPath, '--name', '批量抽样', '--desktop', '--states', 'is-default,empty'])
    assert.equal(s2.status, 0, s2.stderr)

    const screensHtml = `
<section class="device-wrap is-desktop">
  <p class="device-name">前置检查</p>
  <div class="device">
    <div class="app-bar"><span class="app-title">前置检查</span></div>
    <div class="screen">
      <div class="status is-default" style="padding:24px;">
        <div class="card"><div class="card-header"><div class="card-title">数据准备核验</div></div>
        <div class="card-content"><p>科目余额表：已导入</p><button class="btn" data-anno="核验通过后点下一步">下一步</button></div></div>
      </div>
    </div>
  </div>
</section>
<section class="device-wrap is-desktop">
  <p class="device-name">批量抽样</p>
  <div class="device">
    <div class="app-bar"><span class="app-title">批量抽样</span></div>
    <div class="screen">
      <div class="status is-default" style="padding:24px;background:#ffffff;">
        <div class="card"><div class="card-header"><div class="card-title">抽样试算结果（默认态）</div></div>
        <div class="card-content"><p>订单大额层 9 笔，覆盖率 70.4%</p></div></div>
      </div>
      <div class="status empty" style="padding:24px;background:#fef3c7;">
        <div class="card"><div class="card-header"><div class="card-title">规则说明空态</div></div>
        <div class="card-content"><p>请先点击【试算样本量】查看结果</p></div></div>
      </div>
    </div>
  </div>
</section>`
    const fragPath = path.join(dir, 'screens.html')
    writeFileSync(fragPath, screensHtml)
    const slotRes = runNode(previewScript, ['slot', protoPath, '--set', 'screens', '--from', fragPath])
    assert.equal(slotRes.status, 0, slotRes.stderr)

    const protoBefore = readFileSync(protoPath)
    const extracted = extractPrototypeScreens(protoBefore.toString('utf8'))
    assert.deepEqual(extracted.map((x) => x.name), ['前置检查', '批量抽样'])

    // 2. 放一份独立单文件 HTML 验证 click 前后差异
    const standalonePath = path.join(dir, 'standalone.html')
    writeFileSync(standalonePath, `<!doctype html><html><body style="margin:0;padding:24px;font-family:sans-serif;background:#fff;">
      <button id="openBtn" onclick="document.getElementById('modal').style.display='block'">打开弹窗</button>
      <div id="modal" style="display:none;margin-top:16px;padding:32px;background:#1d4ed8;color:#fff;font-size:24px;">弹窗已打开</div>
    </body></html>`)

    // 3. 编写人读 PRD 源稿（含对照用未点击独立 HTML + 已点击独立 HTML）
    writeFileSync(path.join(dir, 'diagram.png'), TINY_PNG)
    const mdPath = path.join(dir, 'sample-prd-V1.0.md')
    const outDocx = path.join(dir, 'sample-prd-V1.0.docx')
    const assetsDir = path.join(dir, 'rendered-assets')
    writeFileSync(mdPath, `# 批量处理-需求说明-V1.0

## 1. 概述

### 1.1 背景与目标

降低手工重复操作耗时，详见 2.1 与表 1-1。

**表 1-1 功能清单**

| 编号 | 功能 | 说明 |
|---|---|---|
| 功能一 | 前置检查 | 核验数据准备 |
| 功能二 | 批量抽样 | 金额覆盖率大额层抽样 |

## 2. 通用规则

### 2.1 全局业务流程

\`\`\`mermaid
flowchart LR
  A[前置检查] --> B[批量抽样] --> C[批量生成]
\`\`\`

图 2-1 全局业务流程图

![补充标注图](./diagram.png)

## 3. 功能一：前置检查

### 3.2 交互说明

<!-- proto: screen="前置检查" state="default" caption="图 3-1 前置检查界面" -->

## 4. 功能二：批量抽样

### 4.2 交互说明

<!-- proto-grid: cols=2 caption="图 4-1 批量抽样空态与结果态对比"
  screen="批量抽样" state="empty" label="未试算空态"
  screen="批量抽样" state="default" label="试算结果态"
-->

<!-- proto: file="./standalone.html" width=800 height=450 caption="图 4-2 独立 HTML 点击前" -->

<!-- proto: file="./standalone.html" click="#openBtn" width=800 height=450 caption="图 4-3 独立 HTML 点击弹窗后" -->
`)

    // 4. 先跑 --check 验证零错误
    const chk = runNode(exportScript, [mdPath, '--prototype', protoPath, '--check', '--json'])
    assert.equal(chk.status, 0, chk.stdout + chk.stderr)
    assert.equal(JSON.parse(chk.stdout).ok, true)

    // 5. 跑真实导出（带 --assets-dir）
    const exp = runNode(exportScript, [mdPath, '-o', outDocx, '--prototype', protoPath, '--assets-dir', assetsDir, '--json'])
    assert.equal(exp.status, 0, exp.stdout + exp.stderr)
    const summary = JSON.parse(exp.stdout)
    assert.equal(summary.ok, true)

    // 本地 PNG(1) + 单图(1) + 网格(2) + standalone 未点/已点(2) = 6 张；mmdc 可用时再 +1 张流程图
    const expectedImages = mmdc.bin ? 7 : 6
    assert.equal(summary.embeddedImages, expectedImages, `嵌入图片数不符：${JSON.stringify(summary)}`)
    assert.equal(summary.fallbacks.length, mmdc.bin ? 0 : 1)

    // 不变量 1：原原型 HTML 字节零改动
    assert.deepEqual(readFileSync(protoPath), protoBefore, 'export-docx MUST NOT 修改原原型文件')

    // 校验产出的 docx ZIP 内真的嵌入了对应数量的图片，且每张图片都是有效 PNG
    const files = unzipEntries(readFileSync(outDocx))
    const mediaKeys = [...files.keys()].filter((k) => k.startsWith('word/media/'))
    assert.equal(mediaKeys.length, expectedImages)
    for (const k of mediaKeys) {
      const sz = readImageSize(files.get(k))
      assert.ok(sz && sz.width > 0 && sz.height > 0, `嵌入媒体 ${k} 不是有效图片`)
    }

    // 校验 --assets-dir 仅包含预期 .png 文件，不含任何 .html / .mmd / .json 临时文件
    const assetFiles = readdirSync(assetsDir).sort()
    const expectedAssetFiles = mmdc.bin
      ? ['mermaid-01.png', 'proto-01.png', 'proto-02.png', 'proto-03.png', 'proto-04.png', 'proto-05.png']
      : ['proto-01.png', 'proto-02.png', 'proto-03.png', 'proto-04.png', 'proto-05.png']
    assert.deepEqual(assetFiles, expectedAssetFiles, '--assets-dir 必须只含预期 PNG 且无临时中间文件')

    // 核心像素差异断言：多状态 empty 与 default 必须真切换、不能截出相同图片
    const emptyPng = readFileSync(path.join(assetsDir, 'proto-02.png'))
    const defaultPng = readFileSync(path.join(assetsDir, 'proto-03.png'))
    assert.notEqual(
      Buffer.compare(emptyPng, defaultPng),
      0,
      '批量抽样的 state="empty" 与 state="default" 截屏字节完全相同，说明状态切换失效',
    )

    // 核心像素差异断言：click="#openBtn" 必须真正改变页面渲染结果
    const beforeClickPng = readFileSync(path.join(assetsDir, 'proto-04.png'))
    const afterClickPng = readFileSync(path.join(assetsDir, 'proto-05.png'))
    assert.notEqual(
      Buffer.compare(beforeClickPng, afterClickPng),
      0,
      'click="#openBtn" 前后截屏字节完全相同，说明交互点击未生效',
    )

    // 6. 验证请求不存在状态时降级为 prototype_state_not_found，且使用私有临时目录避免并发测试竞态
    const badStateMd = path.join(dir, 'bad-state.md')
    const badStateDocx = path.join(dir, 'bad-state.docx')
    const isolatedTmp = path.join(dir, 'isolated-tmp')
    mkdirSync(isolatedTmp)
    writeFileSync(badStateMd, '# 状态降级测试\n\n<!-- proto: screen="批量抽样" state="no-such-state" -->\n')
    const expBadState = runNode(
      exportScript,
      [badStateMd, '-o', badStateDocx, '--prototype', protoPath, '--json'],
      { env: { ...process.env, TMPDIR: isolatedTmp, TEMP: isolatedTmp, TMP: isolatedTmp } },
    )
    assert.equal(expBadState.status, 0, expBadState.stderr)
    const badStateJson = JSON.parse(expBadState.stdout)
    assert.deepEqual(badStateJson.fallbacks.map((f) => f.reason), ['prototype_state_not_found'])

    // 7. 验证未传 --assets-dir 时临时目录全部清理、不泄漏
    assert.deepEqual(readdirSync(isolatedTmp), [], '未传 --assets-dir 导出后在私有临时目录中残留了临时文件')
  })
})

// ── ⑤ 零依赖 UTF-8 BOM CSV 表格导出与单元格 <br> 换行 ─────────────────────────────

test('单元格内 <br> 在格式标记、嵌套行内代码与转义场景下精确按单元格渲染与提取', () => {
  const md = '# 用例换行测试\n\n| 用例编号 | 操作步骤 | 预期结果 |\n|---|---|---|\n| TC-001 | **1. 点击【提交】<br>2. 刷新列表** | **用 `<br>` 分行**，字面 \\<br> 不拆<br/>[点`<br>`链接](https://example.com) |\n'
  const parsed = parseMarkdown(md)
  const docxBuf = buildDocx({ title: parsed.title, blocks: parsed.blocks, resolvedAssets: new Map() })
  const docXml = unzipEntries(docxBuf).get('word/document.xml').toString('utf8')

  // 逐单元格切出数据行（第 2 个 <w:tr>）的 3 个 <w:tc>，精确验证每格节点顺序与样式，拒绝全文 includes 假绿
  const rowsXml = [...docXml.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)].map((m) => m[0])
  assert.equal(rowsXml.length, 2, '表格应包含 1 行表头与 1 行数据')
  const cellsXml = [...rowsXml[1].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)].map((m) => m[0])
  assert.equal(cellsXml.length, 3)

  // 第 2 格（操作步骤）：两段文字均含 <w:b/>，且中间恰好 1 个 <w:br/>、无字面 &lt;br&gt;
  const stepCell = cellsXml[1]
  assert.equal((stepCell.match(/<w:br\/>/g) || []).length, 1, '操作步骤单元格应恰好包含 1 个 <w:br/>')
  assert.equal((stepCell.match(/&lt;br/g) || []).length, 0, '操作步骤单元格不得残留字面 <br>')
  assert.match(stepCell, /<w:b\/>[\s\S]*?1\. 点击【提交】[\s\S]*?<w:br\/>[\s\S]*?<w:b\/>[\s\S]*?2\. 刷新列表/, '加粗跨行两侧均须保留 <w:b/> 与节点顺序')

  // 第 3 格（预期结果）：恰好 1 个真换行 <w:br/>，以及 3 处字面 &lt;br&gt;（嵌套加粗反引号、反斜杠转义、链接内反引号）
  const expectCell = cellsXml[2]
  assert.equal((expectCell.match(/<w:br\/>/g) || []).length, 1, '预期结果单元格应恰好包含 1 个 <w:br/>')
  assert.equal((expectCell.match(/&lt;br&gt;/g) || []).length, 3, '三处字面 <br>（加粗内代码、转义、链接内代码）均不得被拆成换行')

  // CSV 侧验证：嵌套反引号行内代码、含外层定界符的代码与链接内代码同样保持字面 <br>、不残留反引号
  assert.equal(cellToPlainText('**甲`<br>`乙**'), '甲<br>乙')
  assert.equal(cellToPlainText('**甲`a**<br>b`乙**'), '甲a**<br>b乙')
  assert.equal(cellToPlainText('[甲`<br>`乙](https://example.com)'), '甲<br>乙')
  // 转义反引号与 Windows 路径反斜杠闭合反引号均不引起表格列错位
  const escapedBt = extractCsvDataset(parseMarkdown('# 反引号边界\n\n| 用例编号 | 输入 | 预期 |\n|---|---|---|\n| TC-001 | 输入 \\` | 成功 |\n| TC-002 | `C:\\a|b\\` | 成功 |\n'))
  assert.equal(escapedBt.ok, true)
  assert.deepEqual(escapedBt.rows, [['TC-001', '输入 `', '成功'], ['TC-002', 'C:\\a|b\\', '成功']])
})

test('lib/csv 纯函数：行内代码/加粗换行保真、重复列名不丢数据、公式注入防护与异构表补分组', () => {
  assert.equal(cellToPlainText('**甲<br>乙**'), '甲\n乙')
  assert.equal(cellToPlainText('用 `<br>` 分行<br>第二行'), '用 <br> 分行\n第二行')
  assert.equal(cellToPlainText('字面 \\<br> 保留'), '字面 <br> 保留')

  // 重复列名保真（不静默丢第二列非空数据）
  const dup = extractCsvDataset(parseMarkdown('# 重复列\n\n| 用例编号 | 备注 | 备注 |\n|---|---|---|\n| TC-001 | 甲 | 乙 |\n'))
  assert.equal(dup.ok, true)
  assert.deepEqual(dup.headers, ['用例编号', '备注', '备注'])
  assert.deepEqual(dup.rows, [['TC-001', '甲', '乙']])

  // 异构表中仅表 A 含「所属模块」而表 B 不含时，仍需补齐首列「所属分组」避免表 B 分组为空
  const partialGroup = extractCsvDataset(parseMarkdown('# 分组\n\n## A 章\n\n| 用例编号 | 所属模块 |\n|---|---|\n| TC-001 | 订单 |\n\n## B 章\n\n| 用例编号 | 备注 |\n|---|---|\n| TC-002 | 补充 |\n'))
  assert.equal(partialGroup.ok, true)
  assert.equal(partialGroup.headers[0], '所属分组')
  assert.equal(partialGroup.rows[0][0], 'A 章')
  assert.equal(partialGroup.rows[1][0], 'B 章')

  // 公式注入防护覆盖表头、分组与数据行，同时保留纯负数与连字符占位
  assert.equal(sanitizeFormulaCell('=1+1'), "'=1+1")
  assert.equal(sanitizeFormulaCell(' =SUM(A1:A2)'), "' =SUM(A1:A2)")
  assert.equal(sanitizeFormulaCell('+cmd|/C calc'), "'+cmd|/C calc")
  assert.equal(sanitizeFormulaCell('-1+1'), "'-1+1")
  assert.equal(sanitizeFormulaCell('@SUM(1)'), "'@SUM(1)")
  assert.equal(sanitizeFormulaCell('\t=1+1'), "'\t=1+1")
  assert.equal(sanitizeFormulaCell('-100.50'), '-100.50')
  assert.equal(sanitizeFormulaCell('-'), '-')
  const safeCsv = serializeCsv(['=H1', '值'], [['=1+1', '-2+3'], ['-100.5', '-']])
  assert.equal(safeCsv.slice(1), "'=H1,值\r\n'=1+1,'-2+3\r\n-100.5,-\r\n")

  // 无用例表时回退到行数最多的同表头组
  const fallback = extractCsvDataset(parseMarkdown('# 普通表\n\n## 小表\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n## 主表一\n\n| X | Y | Z |\n|---|---|---|\n| a | b | c |\n| d | e | f |\n\n## 主表二\n\n| X | Y | Z |\n|---|---|---|\n| g | h | i |\n'))
  assert.equal(fallback.ok, true)
  assert.equal(fallback.mode, 'largest_group')
  assert.deepEqual(fallback.headers, ['所属章节', 'X', 'Y', 'Z'])
  assert.equal(fallback.rows.length, 3)
  assert.equal(fallback.rows[0][0], '主表一')
  assert.equal(fallback.rows[2][0], '主表二')

  // 序列化对齐缺失列与特殊字符
  const out = serializeCsv(['K', 'V'], [['a,b', '"x"\ny'], ['only-one']])
  assert.equal(out.charCodeAt(0), 0xfeff)
  assert.equal(out.slice(1), 'K,V\r\n"a,b","""x""\ny"\r\nonly-one,\r\n')

  // 无表格报错
  assert.equal(exportMarkdownToCsv(parseMarkdown('# 空文档\n\n只有段落。\n')).ok, false)
})

test('CLI --csv-only 与 --csv 双导：UTF-8 BOM、多章节用例表合并、异构双表并集与无表格原子拦截', () => {
  withTempDir('dw-prd-csv-', (dir) => {
    const humanCasesMd = path.join(dir, '批量开票-端到端测试用例-V1.0.md')
    writeFileSync(humanCasesMd, `# 财务系统-端到端测试用例清单-批量开票-V1.0

## 1. 测试概览与前置准备

**表 1-1 用例分布概览**

| 所属功能 | P0 | P1 | 小计 |
|---|---|---|---|
| 开票提交 | 1 | 1 | 2 |
| 异常重试 | 1 | 0 | 1 |

## 2. 端到端测试用例清单

### 2.1 开票提交

**表 2-1 开票提交端到端测试用例**

| 用例编号 | 优先级 | 测试场景 | 操作步骤 | 预期结果 | 备注 |
|---|---|---|---|---|---|
| TC-001 | P0 | 正常批量开票,含逗号与"双引号" | 1. 点击【提交】<br>2. 确认**金额 700 万** | 弹出「开票成功」<br/>状态变为\`已开票\` | |
| TC-002 | P1 | 金额越界阻断 | 1. 输入 0 元<br>2. 点击【提交】 | 阻断并提示「金额须大于 0」 | |

### 2.2 异常重试

**表 2-2 异常重试端到端测试用例**

| 用例编号 | 优先级 | 测试场景 | 操作步骤 | 预期结果 | 备注 |
|---|---|---|---|---|---|
| TC-003 | P0 | 部分失败单条重试 | 1. 点击【单条重试】 | 仅重发失败项，不重复开票 | |

## 3. 验收通过标准与签收记录

**表 3-1 人工验收签收表**

| 验收角色 | 签收人 | 验收结论 |
|---|---|---|
| 测试验收 | | |
`)

    // 1. --csv-only 单导（纯离线、默认输出同目录 .csv）
    const csvOnlyRes = runNode(exportScript, [humanCasesMd, '--csv-only', '--json'])
    assert.equal(csvOnlyRes.status, 0, csvOnlyRes.stdout + csvOnlyRes.stderr)
    const csvOnlyJson = JSON.parse(csvOnlyRes.stdout)
    assert.equal(csvOnlyJson.mode, 'csv')
    assert.equal(csvOnlyJson.ok, true)
    assert.equal(csvOnlyJson.csvRows, 3, '应仅合并两张用例表共 3 条，跳过概览表与签收表')
    assert.equal(csvOnlyJson.csvTables, 2)

    const defaultCsvPath = path.join(dir, '批量开票-端到端测试用例-V1.0.csv')
    assert.equal(csvOnlyJson.csvOutput, defaultCsvPath)
    assert.ok(existsSync(defaultCsvPath), '默认 .csv 文件未生成')
    assert.ok(!existsSync(path.join(dir, '批量开票-端到端测试用例-V1.0.docx')), '--csv-only 不得生成 .docx')

    const rawBytes = readFileSync(defaultCsvPath)
    // 校验 UTF-8 BOM (EF BB BF)
    assert.equal(rawBytes[0], 0xef)
    assert.equal(rawBytes[1], 0xbb)
    assert.equal(rawBytes[2], 0xbf)
    const csvText = rawBytes.slice(3).toString('utf8')
    assert.ok(csvText.includes('\r\n'), 'CSV 必须使用 RFC 4180 的 CRLF 换行')
    assert.ok(csvText.startsWith('所属分组,用例编号,优先级,测试场景,操作步骤,预期结果,备注\r\n'), `首行表头异常：${csvText.slice(0, 120)}`)
    assert.ok(csvText.includes('"正常批量开票,含逗号与""双引号"""'), '逗号与双引号必须按 RFC 4180 转义')
    assert.ok(csvText.includes('"1. 点击【提交】\n2. 确认金额 700 万"'), '<br> 必须转为单元格内真实换行，且剥离 Markdown 加粗符号')
    assert.ok(csvText.includes('2.1 开票提交,TC-001'), '首列应自动补齐所属章节分组')
    assert.ok(csvText.includes('2.2 异常重试,TC-003'), '多章节用例表应正确合并到同一 CSV')
    assert.ok(!csvText.includes('测试验收'), '签收表不得混入测试用例 CSV')

    // 2. --csv 与 .docx 双导
    const outDocx = path.join(dir, 'both.docx')
    const outCsv = path.join(dir, 'both.csv')
    const bothRes = runNode(exportScript, [humanCasesMd, '-o', outDocx, '--csv', outCsv, '--no-render', '--json'])
    assert.equal(bothRes.status, 0, bothRes.stdout + bothRes.stderr)
    const bothJson = JSON.parse(bothRes.stdout)
    assert.equal(bothJson.mode, 'export')
    assert.equal(bothJson.csvOutput, outCsv)
    assert.equal(bothJson.csvRows, 3)
    assert.ok(existsSync(outDocx) && existsSync(outCsv), '双导模式必须同时生成 .docx 与 .csv')

    // 3. 面向 Agent 版（机测表与人测表列不同）：求表头并集对齐并保留两章全部用例
    const agentCasesMd = path.join(dir, 'agent-cases.md')
    const agentCsv = path.join(dir, 'agent-cases.csv')
    writeFileSync(agentCasesMd, `# 订单导出端到端测试用例

## 2. 机器自动端到端测试

| 用例编号 | 优先级 | 驱动入口 | 中间产物与最终客观断言 |
|---|---|---|---|
| E2E-AUTO-001 | P0 | CLI 命令 | 生成文件校验和一致 |

## 3. 人工端到端测试

| 用例编号 | 优先级 | 为何需人工测试 | 人工核验要点 |
|---|---|---|---|
| E2E-MAN-001 | P1 | 真实客户端视觉版式 | Excel 双击打开中文无乱码 |
`)
    const agentRes = runNode(exportScript, [agentCasesMd, '--csv-only', '-o', agentCsv, '--json'])
    assert.equal(agentRes.status, 0, agentRes.stdout + agentRes.stderr)
    const agentJson = JSON.parse(agentRes.stdout)
    assert.equal(agentJson.csvRows, 2)
    assert.equal(agentJson.csvTables, 2)
    const agentCsvText = readFileSync(agentCsv, 'utf8').replace(/^\uFEFF/, '')
    assert.ok(agentCsvText.includes('所属分组,用例编号,优先级,驱动入口,中间产物与最终客观断言,为何需人工测试,人工核验要点'))
    assert.ok(agentCsvText.includes('2. 机器自动端到端测试,E2E-AUTO-001,P0,CLI 命令,生成文件校验和一致,,'))
    assert.ok(agentCsvText.includes('3. 人工端到端测试,E2E-MAN-001,P1,,,真实客户端视觉版式,Excel 双击打开中文无乱码'))

    // 4. 无任何表格的 Markdown：双导与单导均退出码 1，且双导不留下 .docx 半成品
    const noTableMd = path.join(dir, 'no-table.md')
    const ghostDocx = path.join(dir, 'ghost.docx')
    const ghostCsv = path.join(dir, 'ghost.csv')
    writeFileSync(noTableMd, '# 纯段落文档\n\n没有任何表格。\n')
    const noTblSingle = runNode(exportScript, [noTableMd, '--csv-only', '-o', ghostCsv, '--json'])
    assert.equal(noTblSingle.status, 1)
    assert.ok(!existsSync(ghostCsv), '无表格失败时不得写出空 CSV')

    const noTblBoth = runNode(exportScript, [noTableMd, '-o', ghostDocx, '--csv', ghostCsv, '--no-render', '--json'])
    assert.equal(noTblBoth.status, 1)
    assert.ok(!existsSync(ghostDocx), '同步导出 CSV 前置校验失败时不得写出 .docx 半成品')
    assert.ok(!existsSync(ghostCsv), '同步导出失败时不得写出 .csv')

    // 5. --check 优先于 --csv-only / --csv（纯只读不写盘）
    const chkCsv = path.join(dir, 'should-not-write.csv')
    const chkOnly = runNode(exportScript, [humanCasesMd, '--check', '--csv-only', '-o', chkCsv, '--json'])
    assert.equal(chkOnly.status, 0, chkOnly.stdout + chkOnly.stderr)
    assert.equal(JSON.parse(chkOnly.stdout).mode, 'check')
    assert.ok(!existsSync(chkCsv), '--check 模式下不得写任何 CSV 文件')

    // 6. 路径冲突拦截（覆盖源稿、覆盖原型、行内图片、渲染产物、双导同路径与父子路径）均退码 2 且源文件零改动
    const protoDummy = path.join(dir, 'proto.html')
    writeFileSync(protoDummy, '<html><body>keep</body></html>')
    const inlineImgPath = path.join(dir, 'inline-pic.png')
    writeFileSync(inlineImgPath, TINY_PNG)
    const headingImgPath = path.join(dir, 'heading-pic.png')
    writeFileSync(headingImgPath, TINY_PNG)
    const inlineImgMd = path.join(dir, 'with-inline-img.md')
    writeFileSync(inlineImgMd, '# 图文 ![标题图](./heading-pic.png)\n\n正文引用 ![行内图](./inline-pic.png) 与 <!-- proto: screen="首页" -->\n\n| 用例编号 | 场景 |\n|---|---|\n| TC-001 | 正常 |\n')
    const existingProtoPng = path.join(dir, 'proto-01.png')
    writeFileSync(existingProtoPng, TINY_PNG)
    const assetConflictMd = path.join(dir, 'asset-conflict.md')
    writeFileSync(assetConflictMd, '# 渲染冲突\n\n![原图](./proto-01.png)\n\n<!-- proto: screen="首页" -->\n')

    const mdSnapshot = readFileSync(humanCasesMd)
    assert.equal(runNode(exportScript, [humanCasesMd, '--csv-only', '-o', humanCasesMd, '--json']).status, 2)
    assert.equal(runNode(exportScript, [humanCasesMd, '-o', protoDummy, '--prototype', protoDummy, '--no-render', '--json']).status, 2)
    assert.equal(runNode(exportScript, [humanCasesMd, '-o', outDocx, '--csv', outDocx, '--no-render', '--json']).status, 2)
    assert.equal(runNode(exportScript, [inlineImgMd, '--csv-only', '-o', inlineImgPath, '--json']).status, 2, '不得覆盖段落中的行内本地图片')
    assert.equal(runNode(exportScript, [inlineImgMd, '--csv-only', '-o', headingImgPath, '--json']).status, 2, '不得覆盖标题中的行内本地图片')
    assert.equal(runNode(exportScript, [assetConflictMd, '-o', path.join(dir, 'ac.docx'), '--assets-dir', dir, '--prototype', protoDummy, '--json']).status, 2, '--assets-dir 计划写出的 proto-01.png 不得覆盖已引用的本地图片')
    assert.equal(runNode(exportScript, [humanCasesMd, '-o', path.join(dir, 'nested-out'), '--csv', path.join(dir, 'nested-out', 'data.csv'), '--no-render', '--json']).status, 2, '父子输出路径冲突必须退码 2')
    assert.deepEqual(readFileSync(humanCasesMd), mdSnapshot, '路径冲突拒绝后源稿字节不得被改动')
    assert.equal(readFileSync(protoDummy, 'utf8'), '<html><body>keep</body></html>')
    assert.deepEqual(readFileSync(inlineImgPath), TINY_PNG)
    assert.deepEqual(readFileSync(headingImgPath), TINY_PNG)
    assert.deepEqual(readFileSync(existingProtoPng), TINY_PNG)

    // 7. 参数缺值两种写法均退码 2（含空字符串）
    assert.equal(runNode(exportScript, [humanCasesMd, '--csv', '']).status, 2)
    assert.equal(runNode(exportScript, [humanCasesMd, '--csv=']).status, 2)

    // 8. 双导目标 CSV 是已存在目录时前置拦截并保持原 .docx 完好、不留 .tmp-* 临时件
    const existingDir = path.join(dir, 'occupied-dir')
    mkdirSync(existingDir)
    const oldDocx = path.join(dir, 'preserved.docx')
    writeFileSync(oldDocx, 'OLD-DOCX-CONTENT')
    const dirFail = runNode(exportScript, [humanCasesMd, '-o', oldDocx, '--csv', existingDir, '--no-render', '--json'])
    assert.equal(dirFail.status, 1)
    assert.equal(readFileSync(oldDocx, 'utf8'), 'OLD-DOCX-CONTENT', '双导失败时旧 .docx 必须保持原样')
    assert.deepEqual(readdirSync(dir).filter((f) => f.includes('.tmp-') || f.includes('.bak-')), [], '失败路径不得残留临时或备份文件')

    // 9. 直接注入 CSV 阶段 rename 失败，真实覆盖 commitDualOutputs 的三条回滚与并发归属保护分支
    const rollbackDir = path.join(dir, 'rollback-cases')
    mkdirSync(rollbackDir)
    const targetDocx1 = path.join(rollbackDir, 'r1.docx')
    const targetCsv1 = path.join(rollbackDir, 'r1.csv')
    writeFileSync(targetDocx1, 'ORIGINAL-V1')
    const r1 = commitDualOutputs({
      outputAbs: targetDocx1,
      csvOutAbs: targetCsv1,
      docxBuffer: Buffer.from('NEW-V2'),
      csvBuf: Buffer.from('\uFEFFa,b\r\n'),
      renameFn: (from, to) => {
        if (to === targetCsv1) {
          const e = new Error('simulated EBUSY')
          e.code = 'EBUSY'
          throw e
        }
        renameSync(from, to)
      },
    })
    assert.equal(r1.ok, false)
    assert.match(r1.error, /请关闭正打开该文件的/)
    assert.equal(readFileSync(targetDocx1, 'utf8'), 'ORIGINAL-V1', 'CSV 提交失败必须将已覆盖的 Word 回滚为旧版')
    assert.ok(!existsSync(targetCsv1))
    assert.deepEqual(readdirSync(rollbackDir).filter((f) => f.includes('.tmp-') || f.includes('.bak-')), [])

    // 9b. 原先无 Word 时 CSV 失败：必须撤销新写的 Word
    const targetDocx2 = path.join(rollbackDir, 'r2.docx')
    const targetCsv2 = path.join(rollbackDir, 'r2.csv')
    const r2 = commitDualOutputs({
      outputAbs: targetDocx2,
      csvOutAbs: targetCsv2,
      docxBuffer: Buffer.from('NEW-ONLY'),
      csvBuf: Buffer.from('\uFEFFa,b\r\n'),
      renameFn: (from, to) => {
        if (to === targetCsv2) throw new Error('disk full')
        renameSync(from, to)
      },
    })
    assert.equal(r2.ok, false)
    assert.ok(!existsSync(targetDocx2), '原无 Word 时 CSV 失败必须撤销新写的 Word')
    assert.deepEqual(readdirSync(rollbackDir).filter((f) => f.includes('.tmp-') || f.includes('.bak-')), [])

    // 9c. 并发场景：A 提交 Word 后第三方 B 覆盖为 CONCURRENT-B，随后 A 的 CSV 失败 → A 绝不得删除或回滚 B 的新 Word
    const targetDocx3 = path.join(rollbackDir, 'r3.docx')
    const targetCsv3 = path.join(rollbackDir, 'r3.csv')
    writeFileSync(targetDocx3, 'OLD-BEFORE-A')
    const r3 = commitDualOutputs({
      outputAbs: targetDocx3,
      csvOutAbs: targetCsv3,
      docxBuffer: Buffer.from('COMMIT-BY-A'),
      csvBuf: Buffer.from('\uFEFFa,b\r\n'),
      renameFn: (from, to) => {
        if (to === targetCsv3) {
          // 模拟进程 B 并发原子替换了 targetDocx3
          const bTmp = path.join(rollbackDir, '.b-winner.tmp')
          writeFileSync(bTmp, 'CONCURRENT-WINNER-B')
          renameSync(bTmp, targetDocx3)
          throw new Error('csv failed after concurrent update')
        }
        renameSync(from, to)
      },
    })
    assert.equal(r3.ok, false)
    assert.equal(readFileSync(targetDocx3, 'utf8'), 'CONCURRENT-WINNER-B', '回滚前检测到文件已被其他进程替换时必须保留他人新 Word')
    assert.deepEqual(readdirSync(rollbackDir).filter((f) => f.includes('.tmp-') || f.includes('.bak-') || f.endsWith('.lock')), [])

    // 9d. 目标锁被另一进程持有时，在 lockTimeoutMs 内确定性超时退出且不删除他人锁文件与目标文件
    const targetDocx4 = path.join(rollbackDir, 'r4.docx')
    const targetCsv4 = path.join(rollbackDir, 'r4.csv')
    const foreignLock = path.join(rollbackDir, '.r4.docx.dw-export.lock')
    writeFileSync(foreignLock, '99999\n')
    const r4 = commitDualOutputs({
      outputAbs: targetDocx4,
      csvOutAbs: targetCsv4,
      docxBuffer: Buffer.from('WAIT-LOCK'),
      csvBuf: Buffer.from('\uFEFFa,b\r\n'),
      lockTimeoutMs: 60,
    })
    assert.equal(r4.ok, false)
    assert.match(r4.error, /锁超时/)
    assert.ok(existsSync(foreignLock), '超时退出不得误删另一进程持有的有效锁')
    assert.deepEqual(readdirSync(rollbackDir).filter((f) => f.includes('.tmp-') || f.includes('.bak-')), [])
    rmSync(foreignLock, { force: true })
  })
})
