// dw-prd-human 导出与结构机检工具（`dw-prd-human/scripts/export-docx.mjs`）的契约测试。
//
// 覆盖四层：
// ① Markdown 解析与 `--check` 九类规则（含中文按钮【保存】不误报、失效章节如"见 13 章"必拦截）；
// ② 纯 Node OOXML / PKZIP 打包（ZIP 校验、多级列表独立 numId、表头重复、XML 控制字符与实体转义）；
// ③ 离线降级与错误路径（--no-render、无效 --chrome/--mmdc、参数错误退出码 2、原子写盘）；
// ④ 真实端到端渲染链路（用 preview.mjs 生成多屏多状态原型 + 独立 HTML click + Mermaid 渲染进 docx，
//    并核验原原型文件字节零改动不变量；缺少 Chrome 或 mmdc 的环境只跳过对应外链断言并说明原因）。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'

import { checkMarkdown, extractPrototypeScreens, parseMarkdown } from '../dw-system/skills/dw-prd-human/scripts/lib/markdown.mjs'
import { findBrowser, findMmdc, readImageSize } from '../dw-system/skills/dw-prd-human/scripts/lib/render.mjs'
import { buildDocx, createZip, xmlEscape } from '../dw-system/skills/dw-prd-human/scripts/lib/docx.mjs'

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

/** 纯 Node 解析 ZIP 归档目录，返回 Map<name, Buffer>，同时校验本地头与压缩流可解。 */
function unzipEntries(zipBuf) {
  const out = new Map()
  // 找 EOCD (0x06054b50)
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
    const compSize = zipBuf.readUInt32LE(pos + 20)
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

// ── 1. 图片尺寸与 XML 清洗单元测试 ──────────────────────────────────────────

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

// ── 2. Markdown 解析与 --check 机检 ────────────────────────────────────────

test('parseMarkdown 与 checkMarkdown 对规范人读 PRD 判绿，且不误报中文按钮【保存】', () => {
  const md = `# 订单导出-需求说明-V1.0

## 1. 概述

### 1.1 背景与目标

点击【试算样本量】和【保存】按钮后触发校验，规则详见 2.1 与表 1-1。

**表 1-1 功能清单**

| 编号 | 功能 | 说明 |
|---|---|---|
| 功能一 | 前置检查 | 校验必填项 |

## 2. 通用规则

### 2.1 状态流转

1. 第一步填写参数
   - 子项 A
   - 子项 B
2. 第二步点击【继续执行】

> 注意：参数修改后行置灰，需重新点击【试算样本量】。

\`\`\`text
1, 17:02:01, 货币资金-审定表, 42行
\`\`\`
`
  const parsed = parseMarkdown(md)
  assert.equal(parsed.title, '订单导出-需求说明-V1.0')
  assert.equal(parsed.unclosedFence, null)
  assert.ok(parsed.tableCaptions.has('1-1'))

  const res = checkMarkdown(parsed, { inputDir: process.cwd() })
  assert.equal(res.ok, true, '规范源稿不应报错：' + JSON.stringify(res.errors))
  assert.deepEqual(res.errors, [])
  assert.deepEqual(res.warnings, [])
  assert.equal(res.stats.tables, 1)
})

test('checkMarkdown 精准拦截占位符、失效章节引用、失效表号引用、未闭合围栏、缺失图片与非法指令', () => {
  withTempDir('prd-human-chk-', (dir) => {
    const protoHtml = `<!doctype html><html><body>
      <section class="device-wrap is-desktop"><p class="device-name">前置检查</p><div class="device"><div class="screen"><div class="status is-default"></div></div></div></section>
    </body></html>`
    const protoPath = path.join(dir, 'proto.html')
    writeFileSync(protoPath, protoHtml)

    const badMd = `# {{需求标题}}

## 1. 概述

这里引用不存在的章节，见 13 章，也引用不存在的小节，见 9.4，还引用不存在的表，见表 4-9。

这里残留了 TBD 和 【待补充口径】 以及 TODO。

![缺失截图](./missing.png)

<!-- proto: screen="不存在的屏" state="default" -->

<!-- proto: badattr="x" -->

<!-- proto-grid: cols=5
  screen="前置检查"
-->

#### 跳级标题

\`\`\`text
未闭合代码块
`
    const parsed = parseMarkdown(badMd)
    const res = checkMarkdown(parsed, { inputDir: dir, prototypePath: protoPath })
    assert.equal(res.ok, false)

    const codes = new Set(res.errors.map((e) => e.code))
    assert.ok(codes.has('unclosed_fence'), '应拦截未闭合代码围栏')
    assert.ok(codes.has('placeholder_left'), '应拦截占位符 {{}} / TBD / TODO / 【待补充】')
    assert.ok(codes.has('broken_section_ref'), '应拦截见 13 章 / 见 9.4')
    assert.ok(codes.has('broken_table_ref'), '应拦截见表 4-9')
    assert.ok(codes.has('missing_local_image'), '应拦截缺失本地图片')
    assert.ok(codes.has('missing_proto_screen'), '应拦截不存在的原型屏名')
    assert.ok(codes.has('invalid_proto_directive'), '应拦截不支持属性与 cols=5')

    const warnCodes = new Set(res.warnings.map((w) => w.code))
    assert.ok(warnCodes.has('heading_level_jump'), '应告警标题层级跳跃')
  })
})

// ── 3. 纯 Node OOXML / ZIP 生成与离线导出 ──────────────────────────────────

test('buildDocx 产出标准可读 ZIP/OOXML，包含独立列表 numId、重复表头、降级卡片与嵌入图片', () => {
  const md = `# 测试文档-V1.0

## 1. 概述

包含 **加粗**、*斜体*、\`行内代码\`、~~删除线~~、==重点高亮==、特殊字符 A < B & C 以及 [外部链接](https://example.com)。

1. 第一组第一条
   1. 子项一
   2. 子项二
2. 第一组第二条

**表 1-1 规则表**

| 编号 | 规则 | 备注 |
|---:|:---:|---|
| 1 | 金额 ≥ 80 万 | 全部抽取 |
| 2 | 剩余笔数 × 5% | 等距随机 |

1. 第二组应重新从 1 开始
2. 第二组第二条

> 注意：这是警示引用块。

![本地图](./ok.png)

<!-- proto: screen="首页" state="empty" caption="图 1-1 首页空态" -->

<!-- proto-grid: cols=2 caption="图 1-2 双状态对比"
  screen="首页" state="empty" label="空态"
  screen="首页" state="default" label="正常态"
-->

\`\`\`mermaid
flowchart LR
  A[输入] --> B[输出]
\`\`\`

图 1-3 全局流程图
`
  const parsed = parseMarkdown(md)
  const resolved = new Map()
  // 找到 image 块写入真实 PNG；其余留空验证降级占位卡片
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
  assert.ok(docXml.includes('图 1-2 双状态对比'), '网格图注应保留')
  assert.ok(docXml.includes('图 1-3 全局流程图'), 'Mermaid 紧邻图注应绑定并保留')
  assert.ok(docXml.includes('<w:highlight w:val="yellow"/>'), '高亮标记应渲染')
  assert.ok(relsXml.includes('https://example.com') && relsXml.includes('TargetMode="External"'), '外部超链接应写入 rels')

  // 两组独立列表必须产生至少 2 个有序 numId 且各自含 startOverride=1
  const orderedOverrides = [...numXml.matchAll(/<w:abstractNumId w:val="2"\/>/g)]
  assert.ok(orderedOverrides.length >= 2, '两组列表必须分配独立 numId 防止连号')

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

test('CLI：--help 退出 0、import 无副作用、非法参数与缺失输入退出 2 且不留文件', async () => {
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
  })

  // 导入模块本身不打印 HELP
  const imp = spawnSync(process.execPath, ['-e', `import(${JSON.stringify('file://' + exportScript)})`], {
    encoding: 'utf8',
    timeout: 10000,
  })
  assert.equal(imp.status, 0, imp.stderr)
  assert.doesNotMatch(imp.stdout, /人读版 PRD 导出与机检工具/)
})

test('CLI：--no-render 离线模式与显式失效的 --chrome/--mmdc 优雅降级并正常产出 .docx', () => {
  withTempDir('prd-human-offline-', (dir) => {
    writeFileSync(path.join(dir, 'local.png'), TINY_PNG)
    const mdPath = path.join(dir, 'demo-prd.md')
    const outPath = path.join(dir, 'out', 'demo-prd.docx')
    writeFileSync(mdPath, `# 离线测试-V1.0

## 1. 概述

![本地示意](./local.png)

<!-- proto: screen="屏一" caption="图 1-1 屏一" -->

\`\`\`mermaid
flowchart TD
  A[开始] --> B[结束]
\`\`\`
`)

    // 1) --no-render
    const r1 = runNode(exportScript, [mdPath, '-o', outPath, '--no-render', '--json'])
    assert.equal(r1.status, 0, r1.stderr)
    const j1 = JSON.parse(r1.stdout)
    assert.equal(j1.ok, true)
    assert.equal(j1.embeddedImages, 1, '本地 PNG 应成功嵌入')
    assert.equal(j1.fallbacks.length, 2, '原型与 Mermaid 均应记录降级')
    assert.deepEqual(j1.fallbacks.map((x) => x.reason), ['render_disabled', 'render_disabled'])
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
    assert.deepEqual(j2.fallbacks.map((x) => x.reason), ['browser_unavailable', 'mmdc_unavailable'])
    assert.ok(existsSync(outPath2))
  })
})

// ── 5. 端到端真实渲染链路（preview.mjs 原型截屏 + click + Mermaid） ────────

test('端到端：用 preview.mjs 生成真实多屏多状态原型并真实导出带高清截图与流程图的 .docx', (t) => {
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
      <div class="status is-default" style="padding:24px;">
        <div class="card"><div class="card-header"><div class="card-title">抽样试算结果（默认态）</div></div>
        <div class="card-content"><p>银行存款：大额层 9 笔，覆盖率 70.4%</p></div></div>
      </div>
      <div class="status empty" style="padding:24px;">
        <div class="card"><div class="card-header"><div class="card-title">规则说明空态</div></div>
        <div class="card-content"><p>请先点击【试算样本量】查看各科目样本</p></div></div>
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

    // 2. 再放一份独立单文件 HTML 验证 click 交互截屏
    const standalonePath = path.join(dir, 'standalone.html')
    writeFileSync(standalonePath, `<!doctype html><html><body style="margin:0;padding:24px;font-family:sans-serif;">
      <button id="openBtn" onclick="document.getElementById('modal').style.display='block'">打开弹窗</button>
      <div id="modal" style="display:none;margin-top:16px;padding:16px;border:2px solid #1d4ed8;">弹窗已打开</div>
    </body></html>`)

    // 3. 编写人读 PRD 源稿
    writeFileSync(path.join(dir, 'diagram.png'), TINY_PNG)
    const mdPath = path.join(dir, 'sample-prd-V1.0.md')
    const outDocx = path.join(dir, 'sample-prd-V1.0.docx')
    const assetsDir = path.join(dir, 'rendered-assets')
    writeFileSync(mdPath, `# 批量生成底稿-需求说明-V1.0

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

<!-- proto: file="./standalone.html" click="#openBtn" width=800 height=450 caption="图 4-2 独立 HTML 点击交互弹窗" -->
`)

    // 4. 先跑 --check 验证零错误
    const chk = runNode(exportScript, [mdPath, '--prototype', protoPath, '--check', '--json'])
    assert.equal(chk.status, 0, chk.stdout + chk.stderr)
    assert.equal(JSON.parse(chk.stdout).ok, true)

    // 5. 跑真实导出
    const exp = runNode(exportScript, [mdPath, '-o', outDocx, '--prototype', protoPath, '--assets-dir', assetsDir, '--json'])
    assert.equal(exp.status, 0, exp.stdout + exp.stderr)
    const summary = JSON.parse(exp.stdout)
    assert.equal(summary.ok, true)

    // 本地 PNG(1) + 单图(1) + 网格(2) + standalone click(1) = 5 张原型/本地图；mmdc 可用时再 +1 张流程图
    const expectedImages = mmdc.bin ? 6 : 5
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

    // 校验 --assets-dir 保留了渲染出的 PNG 文件（不含临时 HTML）
    assert.ok(existsSync(path.join(assetsDir, 'proto-01.png')))
    assert.ok(existsSync(path.join(assetsDir, 'proto-02.png')))
    assert.ok(existsSync(path.join(assetsDir, 'proto-03.png')))
    assert.ok(existsSync(path.join(assetsDir, 'proto-04.png')))
    const proto2Size = readImageSize(readFileSync(path.join(assetsDir, 'proto-02.png')))
    const proto3Size = readImageSize(readFileSync(path.join(assetsDir, 'proto-03.png')))
    assert.ok(proto2Size && proto3Size, '多状态对比截屏应为有效 PNG')
  })
})
