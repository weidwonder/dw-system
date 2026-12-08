// R11：图钉被显式层级的浮层盖住（弹窗、抽屉、下拉菜单盖住带批注的元素时，图钉也被盖住）。
//
// 两条回路：
// ① 结构回路：图钉层级小于纪律写明的浮层最小层级 2。任何环境都跑，守契约本身；三处文档写的
//    层级上限等于设计说明面板层级，由 prototype-annotations.test.mjs 的层级用例守。
// ② 浏览器回路：本机有可运行的 Chromium 系浏览器时，无头加载一份由 composeTemplate 装配的原型，
//    取图钉中心点的 elementFromPoint——被层级 50 的浮层盖住时图钉不在最上；与宿主角重叠、没有层级的
//    后续兄弟元素仍在图钉之下（守住 2026-08-27 的「图钉被兄弟元素盖住」修复）。找不到可运行的
//    浏览器时 t.skip 并写明原因，结构回路仍判红。
//
// spec：docs/spec/2026-12-04-dw-system-原型局域网多人批注-eng-spec.md §4.13
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { composeTemplate } from '../dw-system/skills/dw-prd/scripts/preview.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const discipline = readFileSync(
  path.join(repoRoot, 'dw-system', 'skills', 'dw-prd', 'references', 'UI原型纪律.md'),
  'utf8',
)
const template = await composeTemplate()

// 纪律写给作者的浮层最小层级：图钉 MUST 严格低于它，浮层才盖得住图钉。
const OVERLAY_MIN = 2

const zIndexOf = (selector) => {
  const i = template.indexOf(selector + ' {')
  assert.ok(i >= 0, `选择器失效（容器已改写，断言需同步）：${selector}`)
  const block = template.slice(i, template.indexOf('}', i))
  const m = block.match(/z-index:\s*(\d+)/)
  assert.ok(m, `${selector} 块里没有 z-index`)
  return Number(m[1])
}

test('图钉层级低于浮层最小层级，纪律写明浮层 MUST 显式写层级且不小于该值', () => {
  const pin = zIndexOf('.anno-pin')
  assert.ok(pin >= 1, `.anno-pin 的层级 MUST 至少为 1，仍压过没有层级的兄弟元素（当前 ${pin}）`)
  assert.ok(pin < OVERLAY_MIN, `.anno-pin(${pin}) MUST 小于浮层最小层级 ${OVERLAY_MIN}，否则显式写了层级的浮层盖不住图钉`)

  const i = discipline.indexOf('### 8.4')
  assert.ok(i >= 0, '锚点失效：UI原型纪律.md 的 §8.4')
  const j = discipline.indexOf('### 8.5', i)
  assert.ok(j > i, '结束锚点失效：UI原型纪律.md 的 §8.5')
  const sec = discipline.slice(i, j)
  assert.ok(
    new RegExp(`显式写[^\\n]{0,40}不小于 ${OVERLAY_MIN}`).test(sec),
    `纪律 §8.4 MUST 写明浮层层级不小于 ${OVERLAY_MIN}`,
  )
})

// ---------------------------------------------------------------------------
// 浏览器回路
// ---------------------------------------------------------------------------

function browserCandidates() {
  const env = process.env
  const list = []
  if (env.CHROME_BIN) list.push(env.CHROME_BIN)
  if (process.platform === 'darwin') {
    list.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    )
  } else if (process.platform === 'win32') {
    for (const base of [env['PROGRAMFILES'], env['PROGRAMFILES(X86)'], env['LOCALAPPDATA']].filter(Boolean)) {
      list.push(
        path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(base, 'Chromium', 'Application', 'chrome.exe'),
      )
    }
  } else {
    list.push(
      '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium',
      '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge',
    )
  }
  return list
}

// 返回可运行的浏览器路径，或 { reason }。先 --version：存在但被系统拒绝执行也算不可运行。
function findBrowser() {
  const tried = []
  for (const bin of browserCandidates()) {
    if (!existsSync(bin)) continue
    const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 10000 })
    if (r.status === 0) return { bin }
    tried.push(`${bin}（${r.error ? r.error.message : '退出码 ' + r.status}）`)
  }
  return { reason: tried.length ? '找到的浏览器无法运行：' + tried.join('；') : '本机没有 Chrome / Edge / Chromium' }
}

// 两个宿主：h1 被显式层级 50 的浮层盖住；h2 与后一个无层级、与其右上角重叠的兄弟元素相邻。
const SCREENS = `
<section class="device-wrap"><p class="device-name">S</p><div class="device"><div class="screen">
<div class="status is-default" style="position:relative;height:400px">
  <div style="padding:40px"><button id="h1" data-anno-user="u1" style="width:200px;height:60px">被浮层盖住</button></div>
  <div style="padding:40px;position:relative"><button id="h2" data-anno-user="u2" style="width:200px;height:60px">被兄弟压</button><div id="sib" style="position:absolute;top:30px;right:30px;width:220px;height:80px;background:#fcc">兄弟</div></div>
  <div id="ov" style="position:absolute;top:0;left:0;width:320px;height:140px;z-index:50;background:#fff">浮层</div>
</div></div></div></section>`

const PROBE = `setTimeout(function(){
  function top(id){
    var p=document.querySelector('.anno-pin[data-anno-ref="'+id+'"]');
    if(!p)return 'NO_PIN';
    var r=p.getBoundingClientRect();
    var e=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return (e&&e.closest&&e.closest('.anno-pin'))?'PIN':'OTHER:'+(e&&e.id);
  }
  document.title='R11 h1='+top('u1')+' h2='+top('u2');
},400)`

test('浏览器回路：显式层级的浮层盖住图钉，无层级的兄弟元素盖不住', async (t) => {
  const found = findBrowser()
  if (!found.bin) {
    t.skip('跳过浏览器回路：' + found.reason + '。结构回路照常判；人工步骤见 spec §11.1 第 6 条')
    return
  }
  let html = template
  const canvas = '<div class="devices" data-anno-canvas><!-- SCREENS --></div>'
  assert.ok(html.includes(canvas), '容器的画布插槽失效')
  html = html.replace(canvas, () => '<div class="devices" data-anno-canvas>' + SCREENS + '</div>')
  const items = [1, 2].map((n) => ({ id: 'u' + n, text: 'x', at: '2026-12-04T00:00:00Z' }))
  assert.ok(html.includes('"items": []'), '批注块的空 items 形态失效')
  html = html.replace('"items": []', () => '"items": ' + JSON.stringify(items))
  const slot = '<script id="proto-script"></script>'
  assert.ok(html.includes(slot), '脚本插槽失效')
  html = html.replace(slot, () => '<script id="proto-script">' + PROBE + '</scr' + 'ipt>')

  const dir = mkdtempSync(path.join(tmpdir(), 'proto-r11-'))
  try {
    const file = path.join(dir, 'r11.html')
    writeFileSync(file, html)
    const r = spawnSync(
      found.bin,
      ['--headless=new', '--disable-gpu', '--no-sandbox', '--window-size=1400,900', '--virtual-time-budget=3000', '--dump-dom', pathToFileURL(file).href],
      { encoding: 'utf8', timeout: 30000, maxBuffer: 64 * 1024 * 1024 },
    )
    assert.equal(r.status, 0, '浏览器运行失败：' + r.stderr)
    const m = r.stdout.match(/<title>(R11 h1=\S+ h2=\S+)<\/title>/)
    assert.ok(m, '探针没有写出结果，DOM 输出开头：' + r.stdout.slice(0, 300))
    const [, h1, h2] = m[1].match(/h1=(\S+) h2=(\S+)/)
    assert.notEqual(h1, 'PIN', '层级 50 的浮层 MUST 盖住宿主的图钉')
    assert.ok(h1.startsWith('OTHER'), '探针 h1 应落在浮层上：' + m[1])
    assert.equal(h2, 'PIN', '没有层级的后续兄弟元素 MUST NOT 盖住图钉（2026-08-27 的修复）：' + m[1])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
