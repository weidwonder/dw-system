// 原型预览服务与工具族（`dw-prd/scripts/preview.mjs`）的契约测试。
//
// 浏览器不允许网页未经用户手势就写本地文件，所以 `file://` 打开的原型只能手动保存。原型是 agent 生成的，
// 路径它自己就知道：这个服务把原型用 http 提供出去，页面只把批注数据提交到 /__anno/sync，服务在写入锁内
// 合并、定位、校验后写进原文件，全程零操作。
//
// 这里锁本机预览的服务侧三件事：①同步请求真的落到磁盘，原型其余部分逐字节不变；②坏请求与旧协议的
// 整页 POST 不写盘；③只服务回环 Host（挡 DNS rebinding）。多人共享、导入、让 AI 调整见
// prototype-share.test.mjs，纯函数见 prototype-sync.test.mjs。都用真进程 + 真端口跑，不 mock。
//
// spec：docs/spec/2026-12-04-dw-system-原型局域网多人批注-eng-spec.md
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { request } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { composeTemplate } from '../dw-system/skills/dw-prd/scripts/preview.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const script = path.join(repoRoot, 'dw-system', 'skills', 'dw-prd', 'scripts', 'preview.mjs')
const composedTemplate = await composeTemplate()

const SLOT_OPEN = '<script type="application/json" id="anno-data">'
const SLOT_CLOSE = '</scr' + 'ipt>'

function readAnnotations(html) {
  const s = html.indexOf(SLOT_OPEN)
  assert.ok(s >= 0, '找不到批注数据块')
  const from = html.indexOf('>', s) + 1
  const to = html.indexOf(SLOT_CLOSE, from)
  return JSON.parse(html.slice(from, to))
}

function withAnnotations(html, data) {
  const s = html.indexOf(SLOT_OPEN)
  const from = html.indexOf('>', s) + 1
  const to = html.indexOf(SLOT_CLOSE, from)
  const text = JSON.stringify(data, null, 2).replace(/<\//g, '<\\/')
  return html.slice(0, from) + '\n' + text + '\n  ' + html.slice(to)
}

// 起真进程，等它打印出监听地址
function startServer(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, file, '--port', '0', '--no-open'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    const onData = (buf) => {
      out += String(buf)
      const m = out.match(/http:\/\/127\.0\.0\.1:(\d+)\//)
      if (m) {
        child.stdout.off('data', onData)
        resolve({ child, base: m[0], port: Number(m[1]) })
      }
    }
    child.stdout.on('data', onData)
    child.on('error', reject)
    setTimeout(() => reject(new Error(`预览服务未在 5s 内就绪，输出：${out}`)), 5000).unref()
  })
}

// 手动设 Host 发请求：fetch 不让改 Host，用它测不出 DNS rebinding 防护
function rawGet(port, pathname, host) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path: pathname, method: 'GET', headers: { Host: host } },
      (res) => {
        res.resume()
        resolve(res.statusCode)
      }
    )
    req.on('error', reject)
    req.end()
  })
}

async function stopServer(child) {
  child.kill('SIGTERM')
  await new Promise((r) => {
    child.on('exit', r)
    setTimeout(r, 1000).unref()
  })
}

// 本机预览（serve）的服务侧契约。协议是页面只提交批注数据到 /__anno/sync，服务在写入锁内合并、定位、校验后原子写盘；
// 整页 POST /save 的旧方式回 410。同一套服务也用于 share，那一半的契约见 prototype-share.test.mjs。
const BARE_RE = /\sdata-anno-(?:user|id)="[^"]*"/g
const bare = (html) => html.replace(/(id="anno-data">)[\s\S]*?(<\/script>)/, '$1$2').replace(BARE_RE, '')
const SYNC_INNER = '<button class="btn" id="go">批量通过</button><ul><li class="row">x</li></ul>'
const syncScreens = (inner) => '<section class="device-wrap"><p class="device-name">S</p><div class="device"><div class="screen"><div class="status is-default">' + inner + '</div></div></div>' +
  '<div class="screen-notes"><p class="screen-notes__title">这一屏的注解 · 不属于用户界面</p><div class="screen-notes__body">x</div><div class="screen-notes__acts"></div></div></section>'
function syncFixture() {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-sync-'))
  const file = path.join(dir, 'demo.html')
  assert.equal(spawnSync(process.execPath, [script, 'init', file, '--title', 'T']).status, 0)
  assert.equal(spawnSync(process.execPath, [script, 'slot', file, '--set', 'screens', '--text', syncScreens(SYNC_INNER)]).status, 0)
  return { dir, file }
}
const stampOf = (html, tag) => {
  const m = html.match(new RegExp('<' + tag + ' data-anno-pos="(\\d+):([0-9a-f]{8})"'))
  assert.ok(m, '发出的页面里 <' + tag + '> 应带序号戳')
  return { pos: Number(m[1]), fp: m[2] }
}
const postSync = (base, payload, init = {}) => fetch(base + '__anno/sync?page=%2F', { method: 'POST', body: JSON.stringify(payload), ...init })
const syncBody = (client, name, items, extra = {}) => ({ schema: 'prd-annotations@2', layout: null, me: { client, name }, data: { items, global: [], replies: [], deleted: [], ...extra } })
const syncNote = (uid, text, over = {}) => ({ uid, text, screen: 'S', tag: 'button', label: '批量通过', path: 'section > div.card > button.btn', at: '2026-12-04T05:00:00.000Z', ...over })

test('本机预览：同步请求把批注写进磁盘，原型其余部分逐字节不变', async () => {
  const { dir, file } = syncFixture()
  const original = readFileSync(file, 'utf8')
  const { child, base } = await startServer(file)
  try {
    const servedRes = await fetch(base)
    const served = await servedRes.text()
    assert.ok(servedRes.headers.get('x-proto-version'))
    assert.equal(servedRes.headers.get('x-proto-layout'), null, '版面哈希不再放响应头')
    assert.match(served, /data-anno-pos="\d+:[0-9a-f]{8}"/, '发出的页面带序号戳')
    assert.equal(readFileSync(file, 'utf8'), original, 'GET 不改磁盘')

    const st = await (await fetch(base + '__anno/status?page=%2F&client=aaaaaaaa')).json()
    assert.deepEqual([st.ok, st.protocol, st.mode, st.writable, st.canEditAll, st.askAi], [true, 1, 'serve', true, true, false])
    assert.equal(st.version, servedRes.headers.get('x-proto-version'))

    const stamp = stampOf(served, 'button')
    const res = await postSync(base, syncBody('aaaaaaaa', '王工', [syncNote('aaaaaaaa-1', '这里要二次确认', { anchor: { ...stamp, layout: st.layout } })], {
      global: [{ uid: 'aaaaaaaa-2', text: '整体没问题', at: '2026-12-04T05:01:00.000Z' }] }))
    assert.equal(res.status, 200)
    const saved = await res.json()
    assert.equal(saved.ok, true)
    assert.equal(saved.changed, true)
    assert.deepEqual(saved.ids, { 'aaaaaaaa-1': 'u1', 'aaaaaaaa-2': 'g1' })

    const disk = readFileSync(file, 'utf8')
    assert.notEqual(disk, original, '磁盘文件应被改写')
    const back = readAnnotations(disk)
    assert.equal(back.items.length, 1)
    assert.equal(back.global.length, 1)
    assert.equal(back.items[0].label, '批量通过')
    assert.equal(back.items[0].screen, 'S')
    assert.equal(back.items[0].text, '这里要二次确认')
    assert.equal(back.items[0].mark, '王1')
    assert.match(disk, /<button data-anno-user="u1" class="btn" id="go">/)
    assert.equal(bare(disk), bare(original), '原型其余部分逐字节不变')
  } finally {
    await stopServer(child)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('坏同步请求 400 不写盘，POST /save 回 410 不写盘，伪造 Host 403（打状态端点）', async () => {
  const { dir, file } = syncFixture()
  const original = readFileSync(file, 'utf8')
  const { child, base, port } = await startServer(file)
  try {
    const bad = await postSync(base, 'hello')
    assert.equal(bad.status, 400, '不是 JSON 必须拒绝')
    const noData = await fetch(base + '__anno/sync?page=%2F', { method: 'POST', body: JSON.stringify({ me: { client: 'aaaaaaaa', name: '王工' } }) })
    assert.equal(noData.status, 400)
    assert.equal((await postSync(base, syncBody('aaaaaaaa', '王工', {}))).status, 400, '数组字段不是数组')
    assert.equal(readFileSync(file, 'utf8'), original, '被拒的请求不得改动文件')

    // 旧协议：整页 POST 回 410，且不读内容、不写盘
    const legacy = await fetch(base + 'save', { method: 'POST', headers: { 'If-Match': 'x' }, body: composedTemplate })
    assert.equal(legacy.status, 410)
    assert.equal((await legacy.json()).error, 'protocol_replaced')
    assert.equal(readFileSync(file, 'utf8'), original)
    assert.equal((await fetch(base + 'health')).status, 404, 'GET /health 已被状态端点取代')

    // 伪造 Host：DNS rebinding 的典型形态，必须挡住。不能用 fetch —— Host 是它的 forbidden header，
    // 会被静默忽略，实际发出去的仍是真实回环地址，于是测试永远绿。必须用 node:http 手动设头。
    const rebind = await rawGet(port, '/__anno/status?page=%2F', 'evil.example.com')
    assert.equal(rebind, 403, '非回环 Host 必须拒绝')
    assert.equal((await fetch(base + 'nope')).status, 404)
  } finally {
    await stopServer(child)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('容器在 http 下走同步端点自动回写，在 file:// 下降级到手动', () => {
  const template = composedTemplate
  assert.match(template, /location\.protocol !== "http:" && location\.protocol !== "https:"/, '容器必须能识别自己是被预览服务提供的')
  assert.match(template, /"__anno\/status\?page="/, 'http 模式下必须先探测状态端点')
  assert.match(template, /"__anno\/sync\?page="/, 'http 模式下必须把批注数据 POST 到同步端点')
  assert.doesNotMatch(template, /fetch\("save"/, '整页写回的旧方式 MUST 删除')
  assert.doesNotMatch(template, /function explainOnce\(/, '首次弹窗已由未保存横幅取代')
  // file:// 的两条降级路径都还在
  assert.match(template, /showOpenFilePicker/, 'file:// 下仍要保留手动授权写回')
  assert.match(template, /a\.download = FILE/, '不支持直写的浏览器仍要能下载副本')
})

// ── 工具族的端到端契约 ────────────────────────────────────────────────────────
// 建原型（init/screen/slot）、自检（check）、取批注（annotations）是 agent 与容器之间
// 唯一的接触面。它们坏掉的方式都是静默的：slot 定位不到就"没改动"，check 漏判就"看着挺好"，
// annotations 少一类就"用户没提意见"。所以这里真跑进程、真读文件。

const run = (...args) => {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') }
}

test('init → screen → slot：改稿不丢用户批注，也不丢元素锚点', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-tool-'))
  const file = path.join(dir, 'p.html')

  assert.equal(run('init', file, '--title', '订单改期', '--subtitle', '样式依据：现有设计 token').code, 0)
  assert.equal(run('screen', file, '--name', '订单详情', '--states', 'is-default,empty').code, 0)
  const screenHtml =
    '<section class="device-wrap"><p class="device-name">订单详情</p><div class="device">' +
    '<div class="screen"><div class="status is-default">' +
    '<button class="btn" data-anno="点这里改期" data-anno-user="u1">改期</button>' +
    '</div></div></div></section>'
  assert.equal(run('slot', file, '--set', 'screens', '--text', screenHtml).code, 0)

  // 模拟用户在页面上写了批注（容器回写后的形态）。
  const before = readFileSync(file, 'utf8')
  const at = before.indexOf(SLOT_OPEN)
  assert.ok(at >= 0)
  const from = at + SLOT_OPEN.length
  const to = before.indexOf(SLOT_CLOSE, from)
  const filled = JSON.stringify(
    {
      schema: 'prd-annotations@1',
      updatedAt: '2026-08-26T00:00:00.000Z',
      global: [{ id: 'g1', text: '整体节奏偏慢' }],
      items: [{ id: 'u1', screen: '订单详情', label: '改期', text: '这里要能选时间段' }],
    },
    null,
    2
  )
  writeFileSync(file, before.slice(0, from) + '\n' + filled + '\n' + before.slice(to))

  // 改稿：只换设计说明栏，批注与锚点必须原样还在。
  assert.equal(run('slot', file, '--set', 'notes', '--text', '<p>样式依据：现有 token</p>').code, 0)
  const after = readFileSync(file, 'utf8')
  assert.ok(after.includes('这里要能选时间段'), '改稿抹掉了用户批注——这正是禁止手工改稿的理由')
  assert.ok(after.includes('整体节奏偏慢'), '改稿抹掉了全局反馈')
  assert.ok(after.includes('data-anno-user="u1"'), '改稿抹掉了元素锚点，批注就再也定位不到元素')
  assert.ok(after.includes('样式依据：现有 token'), '改稿没生效')

  // 取批注：三类必须一次给全。
  const anno = run('annotations', file, '--json')
  assert.equal(anno.code, 0, anno.out)
  const parsed = JSON.parse(anno.out)
  assert.equal(parsed.user.items.length, 1, '用户逐元素批注缺失')
  assert.equal(parsed.user.items[0].screen, '订单详情', '批注必须带所在屏')
  assert.equal(parsed.user.global.length, 1, '全局反馈缺失')
  assert.ok(
    parsed.ai.some((n) => n.text === '点这里改期'),
    'AI 侧 data-anno 说明缺失——它在界面上看不到，漏了不会有任何症状'
  )

  rmSync(dir, { recursive: true, force: true })
})

test('check 逐类抓出"写错了也不报错"的结构问题', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-check-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)

  const head = '<section class="device-wrap"><p class="device-name">A</p><div class="device"><div class="screen">'
  const tail = '</div></div></section>'
  // P0：一定要拦下（退出码 1，CI 可判）。
  const blocking = [
    ['状态层不是 .screen 的直接子元素', head + '<div class="wrap"><div class="status is-default">x</div></div>' + tail],
    ['图标 id 未定义', head + '<div class="status is-default"><svg class="icon"><use href="#i-not-a-real-icon"/></svg></div>' + tail],
  ]
  for (const [what, html] of blocking) {
    assert.equal(run('slot', file, '--set', 'screens', '--text', html).code, 0)
    assert.equal(
      run('check', file).code,
      1,
      `check 没把它判成 P0：${what}（页面照常打开，只是版式塌掉或图标空白，零报错）`
    )
  }

  // P1：不阻断交付，但必须报出来——agent 只看退出码会漏掉，所以断言报告里有这一条。
  const kvBad = head + '<div class="status is-default"><div class="kv"><div class="kv-row"><span>金额</span></div></div></div>' + tail
  assert.equal(run('slot', file, '--set', 'screens', '--text', kvBad).code, 0)
  const report = JSON.parse(run('check', file, '--json').out)
  assert.ok(
    report.problems.some((p) => /kv-row/.test(p.msg)),
    'check 没报出 .kv-row 缺 <dt>——版式会塌掉却零报错'
  )

  rmSync(dir, { recursive: true, force: true })
})

// ── 零上下文实测（2026-08-26）撞出的五个缺陷，逐条固化 ──────────────────────
// 这一组全部来自"照文档做一遍"而不是"读代码找问题"：五条在当时的 305 项测试下全绿，
// 却让一份原型静默变成错的。共同点是**没有任何报错**——正是最该由闸接手的那一类。

// P0-1/P0-2：替换区间曾用 `[\s\S]*?\n    </div>` 非贪婪匹配，片段内部只要出现一行
// 4 空格缩进的 `</div>`（纪律 §8.2 的骨架示例正是如此）就在那里提前截断：外壳留在
// 文件里、旧内容没换掉，再 slot 一次就多留一屏，退出码全程 0，check 却报"一个屏都没有"。
test('slot 的替换区间不受片段缩进影响，重复写入同一片段不会越写越多', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-indent-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)

  // 逐字采用纪律 §8.2 的缩进形态：闭合标签落在 4 空格。
  const frag = [
    '<section class="device-wrap">',
    '  <p class="device-name">订单列表</p>',
    '  <div class="device">',
    '    <div class="screen">',
    '      <div class="status is-default">',
    '        <button class="btn">批量改期</button>',
    '      </div>',
    '    </div>',
    '  </div>',
    '</section>',
  ].join('\n')

  assert.equal(run('slot', file, '--set', 'screens', '--text', frag).code, 0)
  const once = readFileSync(file, 'utf8')
  assert.equal(run('check', file).code, 0, 'check 把一份结构合规的原型判成 P0——区间截断的典型症状')

  assert.equal(run('slot', file, '--set', 'screens', '--text', frag).code, 0)
  const twice = readFileSync(file, 'utf8')
  const count = (s) => (s.match(/<section class="device-wrap/g) || []).length
  assert.equal(count(twice), count(once), '同一片段写第二次屏数增加了：区间没盖住旧内容，静默重复插入')
  assert.equal(count(once), 1, '片段里只有一屏，文件里就该只有一屏')

  rmSync(dir, { recursive: true, force: true })
})

// P0-3：用户批注挂在界面元素上，而界面元素全住在 screens 插槽里——改稿会连锚点一起换掉。
// 失联的表现是"批注还在文件里、却指不到任何元素"，交付时没有任何症状。
test('slot 丢掉用户批注锚点时拒绝写入，并说清丢的是哪几条', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-anchor-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const withAnchor = '<section class="device-wrap"><p class="device-name">A</p><div class="device"><div class="screen">' +
    '<div class="status is-default"><button class="btn" data-anno-user="a1">改期</button></div></div></div></section>'
  assert.equal(run('slot', file, '--set', 'screens', '--text', withAnchor).code, 0)

  const html = readFileSync(file, 'utf8')
  const at = html.indexOf(SLOT_OPEN)
  const from = at + SLOT_OPEN.length
  const to = html.indexOf(SLOT_CLOSE, from)
  const data = JSON.stringify({
    schema: 'prd-annotations@1', updatedAt: '', global: [],
    items: [{ id: 'a1', screen: 'A', label: '改期', text: '这里要能选时间段' }],
  }, null, 2)
  writeFileSync(file, html.slice(0, from) + '\n' + data + '\n' + html.slice(to))

  const noAnchor = withAnchor.replace(' data-anno-user="a1"', '')
  const rejected = run('slot', file, '--set', 'screens', '--text', noAnchor)
  assert.equal(rejected.code, 1, '丢掉锚点仍然写入了——用户的意见会静默失联')
  assert.match(rejected.out, /a1/, '拒绝信息必须点名是哪个锚点')
  assert.match(rejected.out, /这里要能选时间段/, '拒绝信息必须带上那条批注的正文，否则看不出丢的是什么')
  assert.ok(readFileSync(file, 'utf8').includes('data-anno-user="a1"'), '拒绝写入时文件必须原样未动')

  const rejectedDeprecated = run('slot', file, '--set', 'screens', '--text', noAnchor, '--drop-anchors')
  assert.equal(rejectedDeprecated.code, 2)
  assert.match(rejectedDeprecated.out, /--agreed/)

  rmSync(dir, { recursive: true, force: true })
})

// P1-2：class 曾用 `\b` 匹配，于是 `alert-description` 命中 `alert`，一个结构完全正确的
// 提示条被判红——而"消掉"它最顺手的办法是删掉 .alert-description，正好违反同一张表。
test('结构契约按 class token 精确比对，不误伤同前缀的子元素 class', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-token-'))
  const file = path.join(dir, 'p.html')
  // 这条测的是 .alert 一族的**结构契约**，属于外观层范畴，因此 MUST 用基线装配建原型。
  // 默认装配下这些 class 压根没有样式，会先撞上"未定义 class"那条 P1，断言就不再是在
  // 验结构契约了。
  assert.equal(run('init', file, '--title', 'T', '--with-baseline').code, 0)
  const ok = '<section class="device-wrap"><p class="device-name">A</p><div class="device"><div class="screen">' +
    '<div class="status is-default"><div class="alert alert-info">' +
    '<div class="alert-title">提示</div><div class="alert-description">有 2 单不可改期</div>' +
    '</div></div></div></div></section>'
  assert.equal(run('slot', file, '--set', 'screens', '--text', ok).code, 0)
  const report = JSON.parse(run('check', file, '--json').out)
  assert.ok(
    !report.problems.some((p) => /alert-title/.test(p.msg)),
    '结构正确的 .alert 被判红：class 匹配把 alert-description 当成了 .alert'
  )
  rmSync(dir, { recursive: true, force: true })
})

// P1-4/P1-5：纪律的示例带过外壳，照抄会得到 <style><style> 或双层 .devices，而这两种
// 都不报错。工具兜底剥掉重复外壳并出声——但纪律侧也不许再教人带外壳。
test('片段自带外壳时被剥掉，不产生嵌套', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-shell-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const r = run('slot', file, '--set', 'custom', '--text', '<style id="proto-custom">.x{color:red}</style>')
  assert.equal(r.code, 0)
  assert.match(r.out, /剥掉/, '剥外壳这件事必须出声，否则作者不知道自己写法有问题')
  const html = readFileSync(file, 'utf8')
  assert.equal((html.match(/<style id="proto-custom">/g) || []).length, 1, '产生了嵌套 <style>')
  rmSync(dir, { recursive: true, force: true })
})

// P2-4：AI 侧待拍板项要在落盘确认门逐条摆给用户看，只给 `div ""` 说不清是哪个控件。
test('annotations 的 AI 侧条目也带屏幕名与元素文字', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-ai-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const html = '<section class="device-wrap"><p class="device-name">订单列表</p><div class="device"><div class="screen">' +
    '<div class="status is-default"><div class="alert alert-info" data-anno="按商家规则算" data-anno-kind="question">' +
    '<div class="alert-title">有 2 单不可改期</div></div></div></div></div></section>'
  assert.equal(run('slot', file, '--set', 'screens', '--text', html).code, 0)
  const parsed = JSON.parse(run('annotations', file, '--json').out)
  const q = parsed.ai.find((a) => a.kind === 'question')
  assert.ok(q, '待拍板项没被识别出来')
  assert.equal(q.screen, '订单列表', 'AI 侧条目必须带所在屏')
  assert.ok(q.label, 'AI 侧条目必须带元素上认得出的文字，否则用户看到的是一个匿名 div')
  rmSync(dir, { recursive: true, force: true })
})

// ── 评审门（2026-08-26）撞出的缺陷，逐条固化 ────────────────────────────────
// 这一组的共同点是**命令报成功却什么都没做**，或**闸把正确写法判成错**。
// 前者让 agent 带着错误信念继续走，后者主动教 agent 把对的改成错的——两类都比不报更贵。

// P0：cmdScreen 曾引用 SLOTS.screens.re（改标记定界时已删掉该字段）。
// `html.match(undefined)` 恒返回空匹配、`html.replace(undefined, …)` 把 undefined 当字面串
// 找不到，于是命令对文件零改动却打印「已加屏」并退出 0。旧断言只看退出码，恒真。
test('screen 真的把一屏写进文件，结构与状态层齐全', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-screen-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const before = readFileSync(file, 'utf8')

  assert.equal(run('screen', file, '--name', '订单列表', '--states', 'is-default,empty').code, 0)
  const after = readFileSync(file, 'utf8')
  assert.notEqual(after, before, 'screen 命令对文件零改动——它打印的"已加屏"是假的')
  assert.match(after, /<section class="device-wrap">/, '缺 .device-wrap 外壳')
  assert.match(after, /<p class="device-name">订单列表<\/p>/, '屏幕名没写进去，批注就分不清是哪一屏')
  assert.match(after, /class="status is-default"/, '缺默认态状态层')
  assert.match(after, /class="status empty"/, '缺 --states 指定的空态层')
  assert.doesNotMatch(after, /<!-- SCREENS -->/, '出厂占位注释没被换掉，check 会一直报"界面插槽还是空的"')
  assert.equal(run('check', file).code, 0, 'init + screen 之后就该无 P0——报错把人指回刚跑过的那条命令')

  // 第二屏追加，不覆盖第一屏。
  assert.equal(run('screen', file, '--name', '改期结果', '--desktop', '--states', 'is-default,error').code, 0)
  const two = readFileSync(file, 'utf8')
  assert.equal((two.match(/<section class="device-wrap/g) || []).length, 2, '第二屏没追加上，或把第一屏覆盖了')
  assert.match(two, /device-wrap is-desktop/, '--desktop 没生效')
  assert.match(two, /class="status error"/, '第二屏的 error 状态层没生成')

  rmSync(dir, { recursive: true, force: true })
})

test('screen 加屏时连注解区外壳一起给出，默认挂下方', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-anno-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  assert.equal(run('screen', file, '--name', '工单列表').code, 0)
  const html = readFileSync(file, 'utf8')
  assert.match(html, /<div class="screen-notes">/)
  assert.match(html, /class="screen-notes__title">这一屏的注解 · 不属于用户界面</)
  assert.match(html, /<div class="screen-notes__body">/)
  assert.match(html, /<div class="screen-notes__acts">/)
  const wrap = html.match(/<section class="device-wrap[^"]*">[\s\S]*?<\/section>/)[0]
  assert.ok(wrap.indexOf('</div>\n        <div class="screen-notes">') > wrap.indexOf('<div class="device">'))
  assert.doesNotMatch(wrap, /class="device-wrap is-anno-right"/)
  rmSync(dir, { recursive: true, force: true })
})

// 2.12.0 废除 --anno-right：屏在画布上矩阵排列，注解区一律挂该屏下方。旧路径把
// .device-wrap 整个改成 flex-direction: row，而它有三个子元素、规则只写了后两个，屏名
// 被一并排进同一行；叠加 --desktop 时两条同特异性的 width 后写者赢，宽度锁死又塞不下。
test('--anno-right 已废除：传入即报错，且不留下半成品', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-anno-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const before = readFileSync(file, 'utf8')
  const r = run('screen', file, '--name', '详情', '--anno-right')
  assert.equal(r.code, 2, '废除的参数 MUST 硬失败，MUST NOT 静默忽略')
  assert.match(r.out + r.err, /--anno-right 已废除/)
  assert.equal(readFileSync(file, 'utf8'), before, '报错路径 MUST NOT 改动文件')
  rmSync(dir, { recursive: true, force: true })
})

test('屏注解区恒挂在该屏下方，且屏名恒在设备壳之外', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-below-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  assert.equal(run('screen', file, '--name', '详情', '--desktop').code, 0)
  const html = readFileSync(file, 'utf8')
  assert.match(html, /<section class="device-wrap is-desktop">/, 'desktop 屏不应再带 is-anno-right')
  assert.ok(!html.includes('is-anno-right'), '容器与产物都不应再出现 is-anno-right')
  const wrap = html.slice(html.indexOf('<section class="device-wrap'))
  const iName = wrap.indexOf('device-name')
  const iDevice = wrap.indexOf('<div class="device">')
  const iNotes = wrap.indexOf('screen-notes')
  assert.ok(iName >= 0 && iDevice > iName, '屏名 MUST 在设备壳之前（左上角）')
  assert.ok(iNotes > iDevice, '注解区 MUST 排在设备壳之后（下方）')
  rmSync(dir, { recursive: true, force: true })
})

test('屏注解区仍是画布内的元素，用户能在它上面写批注', () => {
  const html = composedTemplate
  const js = html.slice(html.indexOf('ANNO-FRAMEWORK:JS:BEGIN'), html.indexOf('ANNO-FRAMEWORK:JS:END'))
  assert.doesNotMatch(js, /screen-notes[^\n]*(return|continue)/, '拾取模式 MUST NOT 排除注解区')
  assert.match(js, /closest\(["']\.device-wrap["']\)/)
})

test('check 对没写注解的屏报 P2 提示且不拦交付', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-anno-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  assert.equal(run('screen', file, '--name', '工单列表').code, 0)
  const r = run('check', file, '--json')
  const out = JSON.parse(r.out)
  const hit = out.problems.filter((p) => /没写注解/.test(p.msg))
  assert.equal(hit.length, 1)
  assert.equal(hit[0].level, 'P2')
  assert.equal(out.ok, true)
  rmSync(dir, { recursive: true, force: true })
})

test('画布右侧不再有常驻列，NOTES 插槽仍在', async () => {
  const html = composedTemplate
  assert.doesNotMatch(html, /class="aside-stack"/)
  assert.doesNotMatch(html, /grid-template-columns:\s*minmax\(0, 1fr\) 340px/)
  assert.match(html, /<!-- NOTES:BEGIN/)
  assert.match(html, /id="proto-notes"/)
})

test('说明入口与展开的面板都不随页面滚动', () => {
  const html = composedTemplate
  const css = html.slice(html.indexOf('ANNO-FRAMEWORK:CSS:BEGIN'), html.indexOf('ANNO-FRAMEWORK:CSS:END'))
  const panel = css.slice(css.indexOf('.anno-notes-panel'))
  assert.match(panel.slice(0, 400), /position:\s*(sticky|fixed)/)
})

test('设计说明面板展开状态不会写进源文件', () => {
  const html = composedTemplate
  const serialize = html.slice(html.indexOf('function serialize()'), html.indexOf('function idb('))
  assert.match(serialize, /querySelector\("#proto-notes-panel"\)/)
  assert.match(serialize, /notesPanel\.setAttribute\("hidden",\s*""\)/)
})

test('设计说明入口在工具栏右段第一枚、写回按钮左侧，文字只有四个字', () => {
  const html = composedTemplate
  const bar = html.slice(html.indexOf('bar.innerHTML'), html.indexOf('document.body.insertBefore'))
  const iNotes = bar.indexOf('data-act="notes"')
  const iSave = bar.indexOf('data-act="save"')
  const iSpacer = bar.indexOf('anno-bar__spacer')
  const iCount = bar.indexOf('anno-count')
  assert.ok(iSpacer < iNotes && iNotes < iSave, '设计说明 MUST 在 spacer 之后、写回按钮之前')
  assert.ok(iCount < iSpacer, '批注计数 MUST 在左段')
  assert.match(bar, /data-act="notes"[^>]*>[^<]*<svg[\s\S]{0,200}?设计说明/)
  assert.doesNotMatch(bar, /设计说明（/)
})

test('slot --set notes 写入路径不变', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-anno-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  assert.equal(run('slot', file, '--set', 'notes', '--text', '<strong>样式依据</strong>沿用中性亮色基线').code, 0)
  const html = readFileSync(file, 'utf8')
  assert.match(html, /样式依据/)
  rmSync(dir, { recursive: true, force: true })
})

test('作者 slot 改稿后，基于旧版面的同步请求不改动界面：批注按指纹挂上，改稿本身不被覆盖', async () => {
  const { dir, file } = syncFixture()
  const { child, base } = await startServer(file)
  try {
    const got = await fetch(base)
    const layout = (await (await fetch(base + '__anno/status?page=%2F')).json()).layout
    const stamp = stampOf(await got.text(), 'button')
    // 作者在前面插入元素并改了副标题：序号平移、版面哈希变
    assert.equal(run('slot', file, '--set', 'subtitle', '--text', '改过一轮').code, 0)
    assert.equal(run('slot', file, '--set', 'screens', '--text', syncScreens('<h2>新标题</h2>' + SYNC_INNER)).code, 0)
    const before = readFileSync(file, 'utf8')
    const res = await postSync(base, syncBody('aaaaaaaa', '王工', [syncNote('aaaaaaaa-1', '基于旧版面的批注', { anchor: { ...stamp, layout } })]))
    assert.equal(res.status, 200)
    assert.deepEqual((await res.json()).unanchored, [])
    const disk = readFileSync(file, 'utf8')
    assert.match(disk, /改过一轮/, '作者的改动 MUST NOT 被旧页面覆盖')
    assert.match(disk, /<h2>新标题<\/h2>/)
    assert.match(disk, /<button data-anno-user="u1" class="btn" id="go">/, '按指纹唯一挂到平移后的元素')
    assert.equal(bare(disk), bare(before), '界面一个字节不变')
  } finally {
    await stopServer(child)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('不带自定义头的同步请求（sendBeacon 形态）同样被接受并受同样校验', async () => {
  const { dir, file } = syncFixture()
  const { child, base } = await startServer(file)
  try {
    // sendBeacon 发不了自定义头，Content-Type 也由浏览器定：这里什么头都不给
    const ok = await fetch(base + '__anno/sync?page=%2F', { method: 'POST', body: JSON.stringify(syncBody('aaaaaaaa', '王工', [syncNote('aaaaaaaa-1', 'beacon 写回')])) })
    assert.equal(ok.status, 200)
    assert.equal(readAnnotations(readFileSync(file, 'utf8')).items[0].text, 'beacon 写回')
    const before = readFileSync(file, 'utf8')
    const noName = await fetch(base + '__anno/sync?page=%2F', { method: 'POST', body: JSON.stringify(syncBody('aaaaaaaa', '', [syncNote('aaaaaaaa-2', '没署名')])) })
    assert.equal(noName.status, 400, '同样的校验：新批注必须署名')
    assert.equal(readFileSync(file, 'utf8'), before)
  } finally {
    await stopServer(child)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('serve 对不是原型的文件只读：GET 原样返回，同步回 403 read_only_page，/save 回 410，文件字节不变', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-ro-'))
  const file = path.join(dir, 'plain.html')
  const text = '<!doctype html><p>不是原型</p>'
  writeFileSync(file, text, 'utf8')
  const { child, base } = await startServer(file)
  try {
    const got = await fetch(base)
    assert.equal(await got.text(), text)
    assert.ok(got.headers.get('x-proto-version'))
    assert.equal((await (await fetch(base + '__anno/status?page=%2F')).json()).writable, false)
    const res = await postSync(base, syncBody('aaaaaaaa', '王工', [syncNote('aaaaaaaa-1', 'x')]))
    assert.equal(res.status, 403)
    assert.equal((await res.json()).error, 'read_only_page')
    assert.equal((await fetch(base + 'save', { method: 'POST', body: '<!doctype html>ANNOTATIONS' })).status, 410)
    assert.equal(readFileSync(file, 'utf8'), text)
  } finally {
    await stopServer(child)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('版本串是内容哈希：同毫秒内同大小的两次写入版本仍变', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-hash-'))
  const file = path.join(dir, 'p.html')
  writeFileSync(file, 'A'.repeat(64), 'utf8')
  const { child, base } = await startServer(file)
  try {
    const v1 = (await fetch(base)).headers.get('x-proto-version')
    writeFileSync(file, 'B'.repeat(64), 'utf8')
    const v2 = (await fetch(base)).headers.get('x-proto-version')
    assert.notEqual(v1, v2)
  } finally {
    await stopServer(child)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('两个并发同步请求的新批注都在、编号不撞', async () => {
  const { dir, file } = syncFixture()
  const { child, base } = await startServer(file)
  try {
    const responses = await Promise.all([
      postSync(base, syncBody('aaaaaaaa', '王工', [syncNote('aaaaaaaa-1', '并发 A')])),
      postSync(base, syncBody('bbbbbbbb', '张三', [syncNote('bbbbbbbb-1', '并发 B')])),
    ])
    assert.deepEqual(responses.map((r) => r.status), [200, 200])
    const items = readAnnotations(readFileSync(file, 'utf8')).items
    assert.deepEqual(items.map((x) => x.text).sort(), ['并发 A', '并发 B'])
    assert.deepEqual(items.map((x) => x.id).sort(), ['u1', 'u2'], '编号只在持锁读到最新磁盘后分配')
  } finally {
    await stopServer(child)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('画布上没有第二处能切状态的地方', () => {
  const html = composedTemplate
  assert.doesNotMatch(html, /aria-label="原型状态切换"/)
  assert.doesNotMatch(html, /class="state-buttons"/)
})

test('容器只导出状态表达函数，不导出任何认识按钮的函数', () => {
  const html = composedTemplate
  assert.match(html, /window\.setScreenState\s*=/)
  assert.doesNotMatch(html, /protoSetState/)
  assert.doesNotMatch(html, /window\.\w+\s*=\s*function\s*\([^)]*actName/)
  const seg = html.slice(html.indexOf('data-submit'))
  assert.match(seg.slice(0, 400), /closest\(["']\.screen["']\)/)
})

test('SCREEN-SCRIPT 是固定实现区，CUSTOM-JS 是插槽', () => {
  const html = composedTemplate
  assert.match(html, /<!-- SCREEN-SCRIPT:BEGIN/)
  assert.match(html, /<!-- CUSTOM-JS:BEGIN/)
})

test('slot --set script 写进 CUSTOM-JS 区并转义脚本结束标签', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-anno-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  assert.equal(run('screen', file, '--name', 'S').code, 0)
  const behavior = 'document.querySelector(\'[data-act="s1-empty"]\').addEventListener("click", function (e) {' +
    ' window.setScreenState(e.currentTarget.closest(".device-wrap").querySelector(".screen"), "state-empty"); });\n' +
    '// </script> must remain in the script body'
  assert.equal(run('slot', file, '--set', 'script', '--text', behavior).code, 0)
  const html = readFileSync(file, 'utf8')
  const from = html.indexOf('CUSTOM-JS:BEGIN')
  const to = html.indexOf('CUSTOM-JS:END')
  const region = html.slice(from, to)
  assert.ok(region.includes('s1-empty'))
  assert.ok(region.includes('<\\/script>'))
  rmSync(dir, { recursive: true, force: true })
})

// 2.12.0：状态切换的行为由容器的 [data-state] hook 统一提供，产出方不写绑定，因此这条
// 查的不再是"有没有绑定"，而是**属性值对不对**。旧检查按"按钮名在不在 script 区的字符串
// 里"判定，一个 supportedStates 数组字面量就能骗过它——真跑撞出过：按钮属性名写的是
// data-act、脚本选择器查的是 [data-state]，零个监听器绑上，而 check 全绿。
test('check 抓出 data-state 写错前缀或指向本屏没有的状态层', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-act-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const wrap = (btns) => '<section class="device-wrap"><p class="device-name">S</p><div class="device">' +
    '<div class="screen"><div class="status is-default">内容</div></div></div><div class="screen-notes">' +
    '<p class="screen-notes__title">这一屏的注解 · 不属于用户界面</p><div class="screen-notes__body">x</div>' +
    '<div class="screen-notes__acts">' + btns + '</div></div></section>'

  // ① 漏了 state- 前缀：按钮能点、页面零报错、状态就是不切
  assert.equal(run('slot', file, '--set', 'screens', '--text',
    wrap('<button type="button" data-state="loading">加载</button>')).code, 0)
  let out = JSON.parse(run('check', file, '--json').out)
  assert.equal(out.problems.filter((p) => /data-state="loading"/.test(p.msg) && /不是合法状态/.test(p.msg)).length, 1)

  // ② 前缀对但本屏没有这个状态层：点下去回落默认态，看起来像按钮坏了
  assert.equal(run('slot', file, '--set', 'screens', '--text',
    wrap('<button type="button" data-state="state-empty">空态</button>')).code, 0)
  out = JSON.parse(run('check', file, '--json').out)
  assert.equal(out.problems.filter((p) => /指向本屏没有的状态层/.test(p.msg)).length, 1)

  // ③ 空串回默认态恒合法，MUST NOT 报
  assert.equal(run('slot', file, '--set', 'screens', '--text',
    wrap('<button type="button" data-state="">默认</button>')).code, 0)
  out = JSON.parse(run('check', file, '--json').out)
  assert.equal(out.problems.filter((p) => /data-state/.test(p.msg)).length, 0)
  rmSync(dir, { recursive: true, force: true })
})

test('screen 生成的状态按钮开箱即用：值合法且被 check 认可', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-gen-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  assert.equal(run('screen', file, '--name', 'S', '--states', 'is-default,loading,empty').code, 0)
  const html = readFileSync(file, 'utf8')
  // 生成的值 MUST 带 state- 前缀——漏了它按钮照样能点、状态永远不切，真跑时是 check
  // 当场抓到本命令自己写错的
  assert.match(html, /data-state="state-loading"/)
  assert.match(html, /data-state="state-empty"/)
  assert.match(html, /data-state="" aria-pressed="true"/)
  const out = JSON.parse(run('check', file, '--json').out)
  assert.equal(out.problems.filter((p) => /data-state/.test(p.msg)).length, 0,
    'screen 自己生成的按钮不应被 check 判红')
  rmSync(dir, { recursive: true, force: true })
})

// P1：title 插槽的探针曾是容器出厂字面量 `<title>UI 原型</title>`，而 init 一定会改写它，
// 于是 `slot --set title` 在任何真实原型上都失败——而纪律同时禁止手工编辑原型文件。
test('slot --set title 在 init 之后仍可用，且一次写 <title> 与页头 <h1> 两处', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-title-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', '旧标题').code, 0)
  const r = run('slot', file, '--set', 'title', '--text', '订单批量改期')
  assert.equal(r.code, 0, `slot --set title 失败了：${r.out}`)
  const html = readFileSync(file, 'utf8')
  assert.match(html, /<title>订单批量改期 · 原型<\/title>/, '<title> 没改')
  assert.match(html, /<h1 id="proto-title">订单批量改期<\/h1>/, '页头 <h1> 没改——纪律说这个插槽一次填两处')
  rmSync(dir, { recursive: true, force: true })
})

// P1：check 的"已定义 class"集合曾用 SLOTS.custom.re / SLOTS.theme.re（都没有 re 字段），
// 于是写进 custom / theme 插槽的 class 从不算已定义——提示要求做的正是已经做过的事。
test('写进 custom / theme 插槽的 class 算已定义，不被报成"没有样式定义"', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-defined-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  assert.equal(run('slot', file, '--set', 'custom', '--text', '.my-hero { color: var(--primary); }').code, 0)
  assert.equal(run('slot', file, '--set', 'theme', '--text', '.brand-strip { height: 4px; }').code, 0)
  assert.equal(run('slot', file, '--set', 'screens', '--text',
    '<section class="device-wrap"><p class="device-name">A</p><div class="device"><div class="screen">' +
    '<div class="status is-default"><div class="my-hero">x</div><div class="brand-strip"></div></div>' +
    '</div></div></section>').code, 0)
  const report = JSON.parse(run('check', file, '--json').out)
  const undef = report.problems.filter((p) => /没有样式定义/.test(p.msg)).map((p) => p.msg).join(' ')
  assert.ok(!/my-hero/.test(undef), `custom 插槽里定义过的 class 被报没定义：${undef}`)
  assert.ok(!/brand-strip/.test(undef), `theme 插槽里定义过的 class 被报没定义：${undef}`)
  rmSync(dir, { recursive: true, force: true })
})

// P1：状态层检查曾用 `\b` 匹配，`status-pill` 这类合法业务 class 被报成"状态层放错位置"（P0）；
// 同理 `.empty` 组件契约与状态层 class `status empty` 撞名，每个带空态的屏都会挨一条误报。
test('状态层与组件契约不误伤同前缀 class，也不与状态层 class 撞名', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-collide-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T', '--with-baseline').code, 0)
  assert.equal(run('slot', file, '--set', 'screens', '--text',
    '<section class="device-wrap"><p class="device-name">A</p><div class="device"><div class="screen">' +
    '<div class="status is-default"><div class="row"><span class="status-pill">已完成</span></div></div>' +
    '<div class="status empty"><div class="empty"><div class="empty-title">还没有订单</div></div></div>' +
    '</div></div></section>').code, 0)
  const report = JSON.parse(run('check', file, '--json').out)
  assert.ok(
    !report.problems.some((p) => p.level === 'P0' && /status-pill/.test(p.msg)),
    'status-pill 被误判成放错位置的状态层——提示还会教人去改它的层级'
  )
  assert.ok(
    !report.problems.some((p) => /empty-title/.test(p.msg)),
    '状态层 class `status empty` 被当成空态组件 .empty，报了一条根本不适用的结构错误'
  )
  rmSync(dir, { recursive: true, force: true })
})

// P1：任何失败都 MUST NOT 以 Node 堆栈的形式出现——拿到堆栈的 agent 会把"工具坏了"
// 读成"这条路走不通"，转而手工改原型文件，正是本工具要消灭的行为。
test('失败给中文提示而不是 Node 堆栈，退出码区分用法错误与其它失败', () => {
  const missing = run('slot', path.join(tmpdir(), 'no-such-dir-xyz', 'p.html'), '--set', 'custom', '--text', 'x')
  assert.equal(missing.code, 1, '资源类失败应退 1（2 留给用法错误，与 ctx CLI 一致）')
  assert.doesNotMatch(missing.out, /\n\s+at .*\(node:/, '吐出了 Node 堆栈')
  assert.match(missing.out, /找不到原型文件/, '没给出可读的中文原因')

  const dir = mkdtempSync(path.join(tmpdir(), 'proto-usage-'))
  const file = path.join(dir, 'p.html')
  run('init', file, '--title', 'T')
  const badArg = run('slot', file, '--set', 'nonexistent-slot', '--text', 'x')
  assert.equal(badArg.code, 2, '用法错误应退 2')
  rmSync(dir, { recursive: true, force: true })
})

test('check 只在屏内容、屏注解、元素说明、设计说明中提示稿间对比措辞', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-diff-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  assert.equal(run('screen', file, '--name', 'S').code, 0)
  assert.equal(run('slot', file, '--set', 'notes', '--text', '相比上一轮把筛选挪到了顶部').code, 0)
  const out = JSON.parse(run('check', file, '--json').out)
  const hit = out.problems.filter((p) => /稿间对比/.test(p.msg))
  assert.equal(hit.length, 1)
  assert.equal(hit[0].level, 'P2')
  assert.equal(out.ok, true)
  rmSync(dir, { recursive: true, force: true })
})

test('agreed move 在锚点随新片段带回时成功并保留批注条目', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-move-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const oldFrag = '<section class="device-wrap"><p class="device-name">S</p><div class="device"><div class="screen"><div class="status is-default"><button data-anno-user="u1">旧</button></div></div></div><div class="screen-notes"><p class="screen-notes__title">注解</p><div class="screen-notes__body"></div><div class="screen-notes__acts"></div></div></section>'
  assert.equal(run('slot', file, '--set', 'screens', '--text', oldFrag).code, 0)
  let html = readFileSync(file, 'utf8')
  html = withAnnotations(html, { schema: 'prd-annotations@1', updatedAt: '', global: [], items: [{ id: 'u1', text: '意见', screen: 'S', label: '旧' }], replies: [] })
  writeFileSync(file, html)
  const moved = oldFrag.replace('>旧</button>', ' class="moved">新</button>')
  const r = run('slot', file, '--set', 'screens', '--text', moved, '--agreed', '--agreed-plan=u1=move')
  assert.equal(r.code, 0)
  assert.match(r.out, /放行清单/)
  assert.match(r.out, /u1.*挪到新元素/)
  assert.match(readFileSync(file, 'utf8'), /data-anno-user="u1"/)
  rmSync(dir, { recursive: true, force: true })
})

// 批注块的定位一律限定在 ANNOTATIONS 标记区间内，且片段里不许出现它的开标签。
// 这条闸来自一次实测：放行路径上，插槽片段里混进一个同样带 id="anno-data" 的块，
// 于是 indexOf 认前不认后——放行数据被写进片段里那个假块，真批注块原封不动（要清掉
// 的批注还在），而命令照常打印「放行清单」并退出 0，全程零报错。交付时看不出任何症状。
test('片段里混进批注块开标签时拒绝写入，真批注块不被动到', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-fakeblock-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  assert.equal(run('screen', file, '--name', 'S').code, 0)

  const shell =
    '<div class="screen-notes"><p class="screen-notes__title">这一屏的注解 · 不属于用户界面</p>' +
    '<div class="screen-notes__body">x</div><div class="screen-notes__acts"></div></div>'
  const withAnchor =
    '<section class="device-wrap"><p class="device-name">S</p><div class="device"><div class="screen">' +
    '<div class="status is-default"><button class="btn" data-anno-user="u1">甲</button></div>' +
    '</div></div>' + shell + '</section>'
  assert.equal(run('slot', file, '--set', 'screens', '--text', withAnchor).code, 0)
  writeFileSync(file, withAnnotations(readFileSync(file, 'utf8'), {
    schema: 'prd-annotations@1',
    updatedAt: '2026-08-27T00:00:00.000Z',
    global: [],
    items: [{ id: 'u1', screen: 'S', tag: 'button', label: '甲', text: '甲的意见' }],
    replies: [],
  }), 'utf8')

  const fake =
    '<section class="device-wrap"><p class="device-name">S</p><div class="device"><div class="screen">' +
    '<div class="status is-default">' + SLOT_OPEN + '{"schema":"FAKE"}' + SLOT_CLOSE + '<b>没了</b></div>' +
    '</div></div>' + shell + '</section>'
  const r = run('slot', file, '--set', 'screens', '--text', fake, '--agreed', '--agreed-plan=u1=done')
  assert.notEqual(r.code, 0, '片段里出现批注块开标签时 MUST 拒绝写入')
  assert.match(r.out, /批注块的开标签/)
  const after = readAnnotations(readFileSync(file, 'utf8'))
  assert.deepEqual(after.items.map((x) => x.id), ['u1'], '写入被拒，真批注块 MUST 原封不动')
})

// 与上一条相对：正常放行路径必须真的落到真批注块里。已落实 / 作废的批注**保留**并记下处置——
// 用户要能在页面上看到 AI 怎么处理的，所以放行前那条对话的最后一句 MUST 是 AI 回复。
// spec：docs/spec/2026-10-20-原型批注对话与AI回复-lean-change-spec.md（FR-006）
const REL_SHELL =
  '<div class="screen-notes"><p class="screen-notes__title">这一屏的注解 · 不属于用户界面</p>' +
  '<div class="screen-notes__body">x</div><div class="screen-notes__acts"></div></div>'
const relScreens = (inner) =>
  '<section class="device-wrap"><p class="device-name">S</p><div class="device"><div class="screen">' +
  '<div class="status is-default">' + inner + '</div></div></div>' + REL_SHELL + '</section>'

// 一屏、一个带用户批注的按钮、一条带 id 的 AI 待拍板说明；批注块按 data 写入
function threadFixture(data) {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-thread-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const inner = '<button class="btn" data-anno-user="u1">甲</button>' +
    '<p data-anno="每次几题" data-anno-kind="question" data-anno-id="a1">题量</p>'
  assert.equal(run('slot', file, '--set', 'screens', '--text', relScreens(inner)).code, 0)
  writeFileSync(file, withAnnotations(readFileSync(file, 'utf8'), {
    schema: 'prd-annotations@1', updatedAt: '2026-10-20T00:00:00.000Z', global: [], items: [], replies: [], ...data,
  }), 'utf8')
  return { dir, file }
}
const U1 = { id: 'u1', screen: 'S', tag: 'button', label: '甲', text: '甲的意见' }
const NOTE_REPLY = { id: 'r1', noteId: 'a1', noteText: '每次几题', noteKind: 'question', screen: 'S', label: '题量', tag: 'p', text: '20 题', at: '2026-10-20T00:00:01.000Z' }
const KEEP_A1 = '<p data-anno="每次几题" data-anno-kind="question" data-anno-id="a1">题量</p>'

test('放行 done 的批注保留在批注块里并记下处置，不再被删', () => {
  const { dir, file } = threadFixture({ items: [{ ...U1, thread: [{ id: 'ai1', by: 'ai', text: '甲已删除，改成乙', at: '2026-10-20T00:00:02.000Z' }] }] })
  const r = run('slot', file, '--set', 'screens', '--text', relScreens('<b>甲没了</b>' + KEEP_A1), '--agreed', '--agreed-plan=u1=done')
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /放行清单/)
  const items = readAnnotations(readFileSync(file, 'utf8')).items
  assert.deepEqual(items.map((x) => [x.id, x.released]), [['u1', 'done']], '放行 MUST 保留条目并写 released')
  assert.equal(items[0].thread.length, 1, 'AI 回复 MUST 原样留着')
  const check = JSON.parse(run('check', file, '--json').out)
  assert.ok(!check.problems.some((p) => /已失联/.test(p.msg)), '放行过的条目 MUST NOT 再报失联 P0')
  rmSync(dir, { recursive: true, force: true })
})

test('放行 done / void 前没有 AI 回复就拒绝写入，文件不变', () => {
  const { dir, file } = threadFixture({ items: [U1] })
  const before = readFileSync(file, 'utf8')
  const r = run('slot', file, '--set', 'screens', '--text', relScreens('<b>甲没了</b>' + KEEP_A1), '--agreed', '--agreed-plan=u1=void')
  assert.equal(r.code, 1)
  assert.match(r.out, /还没有 AI 回复/)
  assert.match(r.out, /reply <文件> --to u1/)
  assert.equal(readFileSync(file, 'utf8'), before)
  rmSync(dir, { recursive: true, force: true })
})

test('未经放行就丢锚点的批注照样报失联 P0——released 豁免不外溢', () => {
  const { dir, file } = threadFixture({ items: [{ ...U1, released: 'done' }, { ...U1, id: 'u2', text: '乙的意见' }] })
  const check = JSON.parse(run('check', file, '--json').out)
  const lost = check.problems.filter((p) => /已失联/.test(p.msg))
  assert.equal(lost.length, 1, JSON.stringify(lost))
  assert.match(lost[0].msg, /u2/)
  rmSync(dir, { recursive: true, force: true })
})

test('reply 把 AI 回复追加进元素批注、全局反馈与说明回复的对话，状态随之变为已回复', () => {
  const { dir, file } = threadFixture({ items: [U1], global: [{ id: 'g1', text: '整体太挤' }], replies: [NOTE_REPLY] })
  assert.equal(run('reply', file, '--to', 'u1', '--text', '已改成乙').code, 0)
  assert.equal(run('reply', file, '--to', 'g1', '--text', '已加大间距').code, 0)
  const r = run('reply', file, '--to', 'a1', '--text', '已按 20 题写进 PRD')
  assert.equal(r.code, 0)
  assert.match(r.out, /请用户刷新/, '新框架的原型 MUST 提示刷新，MUST NOT 报"页面看不到"')
  const data = readAnnotations(readFileSync(file, 'utf8'))
  assert.equal(data.items[0].text, '甲的意见', '原话 MUST 不变')
  assert.deepEqual(data.items[0].thread.map((m) => [m.id, m.by, m.text]), [['ai1', 'ai', '已改成乙']])
  assert.deepEqual(data.global[0].thread.map((m) => [m.by, m.text]), [['ai', '已加大间距']])
  const ar = data.replies.find((x) => x.by === 'ai')
  assert.match(ar.id, /^ar\d+$/, 'AI 侧 id 前缀 MUST 与页面侧不同，冲突合并才不会互相顶掉')
  assert.equal(ar.noteId, 'a1')
  assert.equal(ar.noteText, '每次几题', '说明快照字段 MUST 带上')
  const out = JSON.parse(run('annotations', file, '--json').out)
  assert.deepEqual(out.pending, { items: 0, global: 0, notes: 0 })
  assert.equal(out.user.items[0].status, 'answered')
  assert.equal(out.user.global[0].status, 'answered')
  assert.equal(out.ai.find((a) => a.id === 'a1').status, 'answered')
  assert.ok(out.user.replies.every((x) => x.by), 'replies 每条 MUST 带 by')
  rmSync(dir, { recursive: true, force: true })
})

test('用户最后说话或还没人回 = 待处理，annotations 开头给出待处理总数', () => {
  const { dir, file } = threadFixture({
    items: [{ ...U1, thread: [{ id: 'ai1', by: 'ai', text: '改了', at: '1' }, { id: 'me1', by: 'user', text: '还不够', at: '2' }] }],
    global: [{ id: 'g1', text: '整体太挤' }],
    replies: [NOTE_REPLY],
  })
  const out = JSON.parse(run('annotations', file, '--json').out)
  assert.deepEqual(out.pending, { items: 1, global: 1, notes: 1 })
  const text = run('annotations', file).out
  assert.match(text, /^待处理 3 条/)
  assert.match(text, /\[u1\] 待处理/)
  assert.match(text, /AI：改了[\s\S]*作者："（未署名）"[\s\S]*还不够/, '对话 MUST 按顺序列出并标明说话方，没有署名的旧记录标（未署名）')
  rmSync(dir, { recursive: true, force: true })
})

test('reply 的失败路径一律非 0 退出且文件字节不变', () => {
  const { dir, file } = threadFixture({ items: [U1], replies: [] })
  const before = readFileSync(file, 'utf8')
  const cases = [
    [['--to', 'u9', '--text', 'x'], /没有 u9/],
    [['--to', 'u1', '--text', '  '], /非空/],
    [['--to', 'u1'], /非空/],
    [['--text', 'x'], /--to/],
    [['--to', 'a1', '--text', 'x'], /还没有用户回复/],
    [['--to', 'zz1', '--text', 'x'], /只认/],
  ]
  for (const [args, msg] of cases) {
    const r = run('reply', file, ...args)
    assert.notEqual(r.code, 0, args.join(' '))
    assert.match(r.out, msg, args.join(' '))
  }
  assert.equal(readFileSync(file, 'utf8'), before)
  const notProto = path.join(dir, 'x.html')
  writeFileSync(notProto, '<html></html>')
  assert.notEqual(run('reply', notProto, '--to', 'u1', '--text', 'x').code, 0)
  rmSync(dir, { recursive: true, force: true })
})

test('旧框架生成的原型照写回复，并提示直接双击打开看不到、经 serve 或 share 打开看得到', () => {
  const { dir, file } = threadFixture({ items: [U1] })
  const html = readFileSync(file, 'utf8').replace(/function openThread\(/g, 'function openEditor(')
  writeFileSync(file, html)
  const r = run('reply', file, '--to', 'u1', '--text', '已改')
  assert.equal(r.code, 0)
  assert.match(r.out, /直接双击打开看不到 AI 回复，经 serve 或 share 打开看得到/)
  assert.equal(readAnnotations(readFileSync(file, 'utf8')).items[0].thread[0].text, '已改')
  rmSync(dir, { recursive: true, force: true })
})

test('文档按次产出范式带日期前缀', () => {
  const docs = [
    'dw-system/skills/dw-doc-governance/references/文档治理.md',
    'dw-system/skills/dw-prd/references/00-prd生成流程.md',
  ]
  docs.forEach((rel) => {
    const body = readFileSync(path.join(repoRoot, rel), 'utf8')
    assert.doesNotMatch(body, /docs\/(spec|plan|report)\/(?:<name>|<feature>|<repo>|<change-name>|<project-name>)/)
  })
})

test('extract 只给界面内容，正文真的在里面，且远小于全文', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-extract-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', '取段测试标题ZZQ').code, 0)
  assert.equal(run('screen', file, '--name', '列表页').code, 0)
  // 三个区各塞一段唯一文案，用来验"正文真的被输出了"，而不是只输出了段头。
  assert.equal(run('slot', file, '--set', 'notes', '--text', '<p>说明正文NOTESZZQ</p>').code, 0)
  assert.equal(run('slot', file, '--set', 'screens', '--text',
    '<section class="device-wrap"><p class="device-name">列表页</p><div class="device">' +
    '<div class="screen"><div class="status is-default"><button class="btn">屏内文案SCREENSZZQ</button>' +
    '</div></div></div></section>').code, 0)
  assert.equal(run('slot', file, '--set', 'custom', '--text', '.zzq-only { color: red; }').code, 0)

  const r = run('extract', file)
  assert.equal(r.code, 0, r.out)

  // ① 段头齐全且顺序固定：TITLE → NOTES → SCREENS
  const order = ['TITLE', 'NOTES', 'SCREENS'].map((m) => r.out.indexOf(`===== ${m} `))
  assert.ok(order.every((i) => i >= 0), `段头不全：${JSON.stringify(order)}`)
  assert.deepEqual([...order].sort((a, b) => a - b), order, '段序 MUST 固定为 TITLE → NOTES → SCREENS')
  assert.match(r.out, /===== TITLE （源文件第 \d+ 行起） =====/, 'TITLE 段头格式或行号不正确')
  assert.match(r.out, /===== NOTES （源文件第 \d+ 行起） =====/, 'NOTES 段头格式或行号不正确')
  assert.match(r.out, /===== SCREENS （源文件第 \d+ 行起） =====/, 'SCREENS 段头格式或行号不正确')

  // ② 正文真的被输出了——只验段头的话，一个只打印段头的实现也会全绿
  assert.match(r.out, /取段测试标题ZZQ/, 'TITLE 正文没出现在输出里')
  assert.match(r.out, /说明正文NOTESZZQ/, 'NOTES 正文没出现在输出里')
  assert.match(r.out, /屏内文案SCREENSZZQ/, 'SCREENS 正文没出现在输出里')

  // ③ 默认不带样式区，也不带任何固定实现区
  assert.doesNotMatch(r.out, /zzq-only/, '默认输出 MUST NOT 含 CUSTOM-CSS')
  assert.doesNotMatch(r.out, /ANNO-FRAMEWORK/, 'MUST NOT 输出批注框架区')
  assert.doesNotMatch(r.out, /<symbol id="i-/, 'MUST NOT 输出图标 sprite')
  assert.doesNotMatch(r.out, /--radius-sm/, 'MUST NOT 输出设计系统样式')

  // ④ 末尾指引
  assert.match(r.out, /preview\.mjs annotations/, '末尾必须指引去 annotations 取批注')

  // ⑤ 降载这件事本身
  const full = readFileSync(file, 'utf8')
  assert.ok(
    Buffer.byteLength(r.out, 'utf8') < Buffer.byteLength(full, 'utf8') * 0.2,
    `extract 输出应远小于全文，实测 ${Buffer.byteLength(r.out, 'utf8')} / ${Buffer.byteLength(full, 'utf8')}`,
  )

  // ⑥ --with-css 补两段，且补的是正文不只是段名
  const w = run('extract', file, '--with-css')
  assert.equal(w.code, 0, w.out)
  assert.ok(w.out.indexOf('===== PROJECT-THEME ') >= 0, '--with-css 必须补 PROJECT-THEME 段')
  assert.ok(w.out.indexOf('===== CUSTOM-CSS ') > w.out.indexOf('===== PROJECT-THEME '),
    '--with-css 的两段 MUST 排在末尾且 PROJECT-THEME 在前')
  assert.match(w.out, /zzq-only/, '--with-css 必须输出 CUSTOM-CSS 的正文')

  rmSync(dir, { recursive: true, force: true })
})

test('extract 拒绝非原型文件；--with-css 放在文件名之前也不吞掉文件名', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-extract-bad-'))
  const bad = path.join(dir, 'not-a-prototype.html')
  writeFileSync(bad, '<!doctype html><html><body>hi</body></html>', 'utf8')

  const r = run('extract', bad)
  assert.equal(r.code, 2, '不是原型文件必须以退出码 2 终止')
  assert.match(r.out, /SCREENS/, '错误文案必须指出缺的是 SCREENS 分区标记')
  assert.doesNotMatch(r.out, /=====|=====\s/, '拒绝时不得输出任何区段')

  // parseArgs 对未登记的 --flag 走 `out[key] = argv[++i]`，会吞掉下一个 argv。
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', '顺序测试').code, 0)
  const flagFirst = run('extract', '--with-css', file)
  assert.equal(flagFirst.code, 0, '--with-css 放在文件名之前时不得吞掉文件名：' + flagFirst.out)
  assert.match(flagFirst.out, /===== SCREENS /, '参数顺序颠倒后仍应正常取段')

  rmSync(dir, { recursive: true, force: true })
})

// ── screens 与 extract --screen：先列屏、再按屏取 ──────────────────────────────
// spec：docs/spec/2026-12-09-原型按屏列目录与取内容-lean-change-spec.md

const wrapOf = (name, inner, { desktop = false, states = ['is-default'] } = {}) =>
  `<section class="device-wrap${desktop ? ' is-desktop' : ''}">\n<p class="device-name">${name}</p>\n<div class="device"><div class="screen">\n` +
  states.map((k, i) => `<div class="status ${k}">${i === 0 ? inner : '层' + k}</div>`).join('\n') + '\n</div></div>\n</section>'

// 三屏：第 2 屏多状态并挂一条用户批注，第 3 屏是桌面屏并带一条 AI 说明
function screensFixture(names = ['列表屏ZQ1', '详情屏ZQ2', '后台屏ZQ3']) {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-screens-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const screens = [
    wrapOf(names[0], '<p>一</p>'),
    wrapOf(names[1], '<button class="btn" data-anno-user="u1">改期</button>', { states: ['is-default', 'empty', 'error'] }),
    wrapOf(names[2], '<p data-anno="按商家规则算">规则</p>', { desktop: true }),
  ].join('\n')
  assert.equal(run('slot', file, '--set', 'screens', '--text', screens).code, 0)
  assert.equal(run('slot', file, '--set', 'custom', '--text', '.zq-css { color: red; }').code, 0)
  writeFileSync(file, withAnnotations(readFileSync(file, 'utf8'), {
    schema: 'prd-annotations@1', updatedAt: '2026-12-09T00:00:00.000Z', global: [], replies: [],
    items: [{ id: 'u1', screen: names[1], tag: 'button', label: '改期', text: '要能选时间段' }],
  }), 'utf8')
  const html = readFileSync(file, 'utf8')
  const lines = []
  for (let i = html.indexOf('<section class="device-wrap'); i >= 0; i = html.indexOf('<section class="device-wrap', i + 1)) {
    lines.push(html.slice(0, i).split('\n').length)
  }
  return { dir, file, names, lines }
}

test('screens 每屏一行：序号、屏名、手机/桌面、状态、起始行、批注与 AI 说明数（AC-001）', () => {
  const { dir, file, names, lines } = screensFixture()
  const r = run('screens', file)
  assert.equal(r.code, 0, r.out)
  const rows = r.out.split('\n').filter((l) => /^\s+\d+\. /.test(l))
  assert.equal(rows.length, 3, r.out)
  assert.match(rows[0], new RegExp(`^  1\\. ${names[0]} · 手机 · 状态 默认 · 第 ${lines[0]} 行起 · 用户批注 0（待处理 0） · AI 说明 0$`))
  assert.match(rows[1], new RegExp(`^  2\\. ${names[1]} · 手机 · 状态 默认/空态/错误 · 第 ${lines[1]} 行起 · 用户批注 1（待处理 1） · AI 说明 0$`))
  assert.match(rows[2], new RegExp(`^  3\\. ${names[2]} · 桌面 · 状态 默认 · 第 ${lines[2]} 行起 · 用户批注 0（待处理 0） · AI 说明 1$`))
  assert.match(r.out, /extract <文件> --screen/, '文本输出 MUST 指引按屏取')
  rmSync(dir, { recursive: true, force: true })
})

test('screens --json 给同样内容的数组；空原型明说没有屏、JSON 为空数组（AC-002）', () => {
  const { dir, file, names, lines } = screensFixture()
  const r = run('screens', file, '--json')
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(JSON.parse(r.out), [
    { index: 1, name: names[0], desktop: false, states: ['is-default'], line: lines[0], annotations: 0, pending: 0, aiNotes: 0 },
    { index: 2, name: names[1], desktop: false, states: ['is-default', 'empty', 'error'], line: lines[1], annotations: 1, pending: 1, aiNotes: 0 },
    { index: 3, name: names[2], desktop: true, states: ['is-default'], line: lines[2], annotations: 0, pending: 0, aiNotes: 1 },
  ])
  const empty = path.join(dir, 'empty.html')
  assert.equal(run('init', empty, '--title', 'E').code, 0)
  const t = run('screens', empty)
  assert.equal(t.code, 0, t.out)
  assert.match(t.out, /没有屏/)
  assert.deepEqual(JSON.parse(run('screens', empty, '--json').out), [])
  rmSync(dir, { recursive: true, force: true })
})

test('extract --screen 按序号或屏名只取那一屏，段头带源文件行号；--with-css 附两个样式区（AC-003）', () => {
  const { dir, file, names, lines } = screensFixture()
  const byNum = run('extract', file, '--screen', '2')
  assert.equal(byNum.code, 0, byNum.out)
  assert.equal(run('extract', file, '--screen', names[1]).out, byNum.out, '按屏名与按序号 MUST 取到同一屏')
  assert.ok(byNum.out.startsWith(`===== SCREEN 2「${names[1]}」（源文件第 ${lines[1]} 行起） =====\n<section class="device-wrap">`), byNum.out)
  assert.match(byNum.out, /data-anno-user="u1"/, '屏的原文 MUST 原样输出')
  for (const other of [names[0], names[2]]) assert.ok(!byNum.out.includes(other), '不得输出其他屏：' + other)
  assert.doesNotMatch(byNum.out, /===== (TITLE|NOTES|SCREENS|PROJECT-THEME|CUSTOM-CSS) /, '只给这一屏，不给其他区')
  assert.match(byNum.out, /preview\.mjs annotations/, '末尾提示照旧')
  const w = run('extract', file, '--screen', '2', '--with-css')
  assert.equal(w.code, 0, w.out)
  assert.ok(w.out.indexOf('===== CUSTOM-CSS ') > w.out.indexOf('===== PROJECT-THEME ') && w.out.indexOf('===== PROJECT-THEME ') > 0, w.out)
  assert.match(w.out, /zq-css/)
  assert.ok(!w.out.includes(names[0]))
  rmSync(dir, { recursive: true, force: true })
})

test('extract --screen 越界、屏名不存在、屏名重名一律退出码 2 并列出全部屏（AC-004）', () => {
  const { dir, file, names } = screensFixture()
  for (const v of ['0', '9', '没这屏']) {
    const r = run('extract', file, '--screen', v)
    assert.equal(r.code, 2, `--screen ${v}：${r.out}`)
    names.forEach((n, i) => assert.match(r.out, new RegExp(`${i + 1} ${n}`), `--screen ${v} 没列出全部屏`))
    assert.doesNotMatch(r.out, /=====/)
  }
  const dup = screensFixture(['同名屏', '同名屏', '另一屏'])
  const r = run('extract', dup.file, '--screen', '同名屏')
  assert.equal(r.code, 2, r.out)
  assert.match(r.out, /序号/)
  assert.match(r.out, /1 同名屏[\s\S]*2 同名屏[\s\S]*3 另一屏/)
  assert.equal(run('extract', dup.file, '--screen', '3').code, 0, '重名时按序号仍能取')
  const bad = path.join(dir, 'bad.html')
  writeFileSync(bad, '<html><body>hi</body></html>', 'utf8')
  assert.equal(run('screens', bad).code, 2, '不是原型文件 MUST 与 extract 一样以 2 退出')
  rmSync(dir, { recursive: true, force: true })
  rmSync(dup.dir, { recursive: true, force: true })
})

// 夹具带屏注解区与一个指向空态层的状态按钮，且空态层与注解区都在内层 section 之后：
// 切屏止于第一个 `</section>` 时，check 会报缺注解区、看不到那个空态层，annotations 把说明归到「本页」。
const NESTED_NOTES = '<div class="screen-notes"><p class="screen-notes__title">这一屏的注解 · 不属于用户界面</p>' +
  '<div class="screen-notes__body">注ZQN</div><div class="screen-notes__acts">' +
  '<button type="button" class="anno-btn" data-state="state-empty" aria-pressed="false">空态</button></div></div>'
const nestedScreen = (inner) =>
  '<section class="device-wrap is-desktop">\n<p class="device-name">嵌套屏</p>\n<div class="device"><div class="screen">\n' +
  '<div class="status is-default">' + inner + '</div>\n<div class="status empty"></div>\n</div></div>\n' + NESTED_NOTES + '\n</section>'

test('屏里嵌着 section 时不截断：extract / screens / check / annotations 都按整屏算（B1）', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-screens-nested-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const inner = '<section class="panel"><p>内层ZQN</p></section><p data-anno="嵌套后的说明">后文ZQN</p>'
  assert.equal(run('slot', file, '--set', 'screens', '--text', nestedScreen(inner) + '\n' + wrapOf('第二屏ZQ', '<p>二</p>')).code, 0)
  const r = run('extract', file, '--screen', '1')
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /后文ZQN/, '内层 section 之后的内容被截掉了')
  assert.match(r.out, /注ZQN/, '屏注解区被截掉了')
  assert.doesNotMatch(r.out, /第二屏ZQ/, '不得越过本屏取到下一屏')
  const list = JSON.parse(run('screens', file, '--json').out)
  assert.deepEqual(list.map((x) => [x.name, x.states, x.aiNotes]), [['嵌套屏', ['is-default', 'empty'], 1], ['第二屏ZQ', ['is-default'], 0]])
  const msgs = JSON.parse(run('check', file, '--json').out).problems.map((p) => p.msg)
  assert.ok(msgs.some((m) => /第 1 屏的「empty」状态层是空的/.test(m)), '内层 section 之后的空态层 MUST 被 check 查到：' + JSON.stringify(msgs))
  assert.ok(!msgs.some((m) => /第 1 屏缺 \.screen-notes/.test(m)), '屏注解区在内层 section 之后，MUST NOT 误报缺注解区：' + JSON.stringify(msgs))
  const ai = JSON.parse(run('annotations', file, '--json').out).ai
  assert.deepEqual(ai.map((a) => [a.text, a.screen]), [['嵌套后的说明', '嵌套屏']], '嵌套之后的 AI 说明 MUST 归到所在屏')
  rmSync(dir, { recursive: true, force: true })
})

test('注释里写着 </section> 不会截屏', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-screens-comment-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const inner = '<!-- 旧稿：</section> --><p data-anno="注释后的说明">后文ZQC</p>'
  assert.equal(run('slot', file, '--set', 'screens', '--text', nestedScreen(inner)).code, 0)
  const r = run('extract', file, '--screen', '1')
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /后文ZQC/)
  assert.match(r.out, /注ZQN/, '注释里的 </section> 截掉了后面的屏注解区')
  assert.deepEqual(JSON.parse(run('screens', file, '--json').out).map((x) => [x.states, x.aiNotes]), [[['is-default', 'empty'], 1]])
  rmSync(dir, { recursive: true, force: true })
})

test('注释掉的旧屏不算一屏', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-screens-oldcomment-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const screens = '<!-- ' + wrapOf('旧屏ZQO', '<p>旧</p>') + ' -->\n' + wrapOf('新屏ZQO', '<p>新</p>')
  assert.equal(run('slot', file, '--set', 'screens', '--text', screens).code, 0)
  assert.deepEqual(JSON.parse(run('screens', file, '--json').out).map((x) => x.name), ['新屏ZQO'])
  const r = run('extract', file, '--screen', '1')
  assert.match(r.out, /SCREEN 1「新屏ZQO」/, r.out)
  rmSync(dir, { recursive: true, force: true })
})

test('annotations 里 AI 说明的所属屏名与 screens 同一口径（解实体）', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-screens-entity-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  assert.equal(run('slot', file, '--set', 'screens', '--text', wrapOf('A&amp;B', '<p data-anno="实体屏的说明">x</p>')).code, 0)
  assert.deepEqual(JSON.parse(run('screens', file, '--json').out).map((x) => x.name), ['A&B'])
  assert.deepEqual(JSON.parse(run('annotations', file, '--json').out).ai.map((a) => a.screen), ['A&B'])
  rmSync(dir, { recursive: true, force: true })
})

test('screens 打印的屏名原样回传给 --screen 就能取到：超长屏名与含换行的屏名同一口径', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-screens-name-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const long = '长'.repeat(130)
  assert.equal(run('slot', file, '--set', 'screens', '--text', [wrapOf(long, '<p>甲ZQL</p>'), wrapOf('行一\n行二', '<p>乙ZQL</p>')].join('\n')).code, 0)
  const names = JSON.parse(run('screens', file, '--json').out).map((x) => x.name)
  assert.deepEqual(names, ['长'.repeat(120), '行一 行二'])
  const text = run('screens', file).out
  names.forEach((n) => assert.ok(text.includes(`. ${n} · `), '文本输出与 --json 的屏名 MUST 一致：' + n))
  assert.match(run('extract', file, '--screen', names[0]).out, /甲ZQL/)
  assert.match(run('extract', file, '--screen', names[1]).out, /乙ZQL/)
  rmSync(dir, { recursive: true, force: true })
})

test('import preview.mjs 不产生副作用（不跑 CLI）', () => {
  const r = spawnSync(process.execPath,
    ['--input-type=module', '-e', `import(${JSON.stringify(pathToFileURL(script).href)}).then(() => console.log('imported-ok'))`], // Windows 上裸绝对路径不是合法 ESM 说明符
    { encoding: 'utf8' })
  assert.equal(r.status, 0, `import 时 CLI 被连带执行了：${(r.stdout || '') + (r.stderr || '')}`)
  assert.match(r.stdout, /imported-ok/)
  assert.doesNotMatch(r.stdout, /原型工具（dw-prd）/, 'import 时 MUST NOT 打印 HELP')
})

// ── 2.12.0：改稿时 data-anno-id 的续接 ──
// `data-anno-id` 不是产出方写的，是用户第一次回复某条 AI 说明时由页面运行时补进 DOM 的。
// AI 手里的片段来源没有它，于是一次正常改稿就让整批 id 消失、挂在上面的用户回复被当成
// "说明已删除"连带丢弃。真跑撞出过，且页面端发号只看 DOM，下次回复会从 a1 重新发，把
// 残留的旧回复挂到毫不相干的新说明上——比丢失更糟，因为它看起来"有数据"。
const withReply = (dir, annoText) => {
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const screens = '<section class="device-wrap"><p class="device-name">S</p><div class="device">' +
    '<div class="screen"><div class="status is-default">' +
    `<button data-anno-id="a1" data-anno="${annoText}">导出</button>` +
    '</div></div></div></section>'
  assert.equal(run('slot', file, '--set', 'screens', '--text', screens).code, 0)
  // 直接构造"用户已回复过"的状态：正常路径下这一步由页面写回完成
  let html = readFileSync(file, 'utf8')
  html = html.replace(/(<script type="application\/json" id="anno-data">)([\s\S]*?)(<\/script>)/,
    (m, a, body, c) => {
      const d = JSON.parse(body)
      d.replies = [{ id: 'r1', noteId: 'a1', noteText: annoText, text: '这里要分两份', at: '2026-08-28T00:00:00Z' }]
      return a + JSON.stringify(d, null, 2) + c
    })
  writeFileSync(file, html)
  return file
}

test('改稿漏抄 data-anno-id 时按说明文本续回去，用户回复不丢', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-reattach-'))
  const anno = '导出是否需要按付款状态分开导两份'
  const file = withReply(dir, anno)
  // 新片段抄了说明文本、改了按钮文案，但漏了 data-anno-id——这是改稿的常态
  const next = '<section class="device-wrap"><p class="device-name">S</p><div class="device">' +
    '<div class="screen"><div class="status is-default">' +
    `<button data-anno="${anno}">导出对账单</button>` +
    '</div></div></div></section>'
  const r = run('slot', file, '--set', 'screens', '--text', next)
  assert.equal(r.code, 0)
  const html = readFileSync(file, 'utf8')
  assert.match(html, /data-anno-id="a1"/, 'id 没被续回，挂在它上面的用户回复会被当成孤儿丢掉')
  assert.match(html, /导出对账单/, '界面改动本身要生效')
  const replies = JSON.parse(html.match(/id="anno-data"[^>]*>([\s\S]*?)<\/script>/)[1]).replies
  assert.equal(replies.length, 1, `用户回复被丢了：${JSON.stringify(replies)}`)
  rmSync(dir, { recursive: true, force: true })
})

test('说明文本在新片段里不唯一时不猜，照走丢弃路径并出声', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-ambig-'))
  const anno = '这里待确认'
  const file = withReply(dir, anno)
  // 两个元素带同一段说明文本 → 续到哪个都可能错，MUST NOT 猜
  const next = '<section class="device-wrap"><p class="device-name">S</p><div class="device">' +
    '<div class="screen"><div class="status is-default">' +
    `<button data-anno="${anno}">A</button><button data-anno="${anno}">B</button>` +
    '</div></div></div></section>'
  const r = run('slot', file, '--set', 'screens', '--text', next)
  assert.equal(r.code, 0)
  const html = readFileSync(file, 'utf8')
  assert.ok(!/data-anno-id="a1"/.test(html), '有歧义时 MUST NOT 硬续一个 id')
  assert.match(r.out + r.err, /丢掉了 1 条 AI 说明/, '不续接时 MUST 出声，MUST NOT 静默丢回复')
  rmSync(dir, { recursive: true, force: true })
})

test('原子写的临时文件不可预测、独占新建：预先放好的符号链接不会被跟随写穿', () => {
  const src = readFileSync(script, 'utf8')
  const body = src.slice(src.indexOf('async function writeAtomic('), src.indexOf('\n}\n', src.indexOf('async function writeAtomic(')))
  assert.match(body, /randomBytes\(6\)\.toString\('hex'\)/, '名字带随机段')
  assert.match(body, /writeFile\(tmp, text, \{ encoding: 'utf8', flag: 'wx' \}\)/, '独占新建：同名已存在（含符号链接）即失败')
})

test('并发改同一份原型不再撞 ENOENT：临时文件名唯一', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-race-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  const mk = (n) => '<section class="device-wrap"><p class="device-name">S' + n + '</p><div class="device">' +
    '<div class="screen"><div class="status is-default">屏 ' + n + '</div></div></div></section>'
  // 固定临时名时，先完成的那条 rename 走 tmp，后一条撞 ENOENT——报错文案却是"文件找不到"
  const rs = await Promise.all([1, 2, 3, 4].map((n) => new Promise((res) => {
    const c = spawn(process.execPath, [script, 'slot', file, '--set', 'screens', '--text', mk(n)], { encoding: 'utf8' })
    let out = ''
    c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { out += d })
    c.on('close', (code) => res({ code, out }))
  })))
  const crashed = rs.filter((r) => /ENOENT/.test(r.out))
  assert.deepEqual(crashed.map((r) => r.out.slice(0, 120)), [], '并发写撞了 ENOENT')
  assert.ok(readFileSync(file, 'utf8').includes('device-wrap'), '文件应仍是完整原型')
  // 半成品 MUST 清干净：check 只看原型文件，攒下的 .tmp 永远不会被提起
  const leftover = (await import('node:fs')).readdirSync(dir).filter((f) => f.endsWith('.tmp'))
  assert.deepEqual(leftover, [], `残留临时文件：${leftover.join(' ')}`)
  rmSync(dir, { recursive: true, force: true })
})

// 跳屏属性 data-goto 的三条检查。spec：docs/spec/2026-12-10-原型单屏演示与跳屏属性-lean-change-spec.md
test('check 的跳屏检查：data-goto 指向不存在的屏判 P0；同名按钮一处带一处没带判 P1（所在屏即目标屏的不报）、目标互不包含判 P2；脚本插槽里手写滚动判 P2', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proto-goto-'))
  const file = path.join(dir, 'p.html')
  assert.equal(run('init', file, '--title', 'T').code, 0)
  // 一屏：layers 是 { 状态名: 内容 }
  const scr = (name, layers) => '<section class="device-wrap"><p class="device-name">' + name + '</p><div class="device"><div class="screen">' +
    Object.entries(layers).map(([k, v]) => '<div class="status ' + k + '">' + v + '</div>').join('') +
    '</div></div><div class="screen-notes"><p class="screen-notes__title">这一屏的注解 · 不属于用户界面</p><div class="screen-notes__body">x</div></div></section>'
  const mine = '<button type="button" data-goto="我的">我的</button>'
  const check = (screens, script) => {
    assert.equal(run('slot', file, '--set', 'screens', '--text', screens).code, 0)
    assert.equal(run('slot', file, '--set', 'script', '--text', script || '').code, 0)
    const r = run('check', file, '--json')
    return { code: r.code, problems: JSON.parse(r.out).problems.filter((p) => /data-goto|跳屏|手写滚动/.test(p.msg)) }
  }

  // 一致：首页的默认态与空态都带，「我的」屏自己那一个不带（点了本来就什么都不做）；同一层里同名的「去看」各有去处
  const rows = '<a data-goto="我的">去看</a><a data-goto="订单">去看</a>'
  const ok = check(
    scr('首页', { 'is-default': mine + rows, empty: mine + rows }) +
    scr('订单', { 'is-default': mine }) +
    scr('我的', { 'is-default': '<button type="button">我的</button>' }))
  assert.deepEqual(ok.problems, [], '写法一致时三条都不报')
  assert.equal(ok.code, 0)

  // P1：空态层里的同一个按钮没带 data-goto（只绑上第一个同名按钮的那类错误）
  const miss = check(
    scr('首页', { 'is-default': mine, empty: '<button type="button">我的</button>' }) + scr('我的', { 'is-default': '内容' }))
  assert.equal(miss.problems.length, 1)
  assert.equal(miss.problems[0].level, 'P1')
  assert.match(miss.problems[0].msg, /按钮「我的」跳屏不一致：第 1 屏「首页」默认层 → 「我的」；第 1 屏「首页」空态层 没带 data-goto/)
  assert.equal(miss.code, 0, 'P1 不改退出码')

  // P2：都带了但目标互不包含（分步向导的「下一步」本就各屏去处不同，只作提示）；没有文字的按钮按 aria-label 认
  const icon = (to) => '<button type="button" aria-label="个人中心" data-goto="' + to + '"><svg class="icon"><use href="#i-user"/></svg></button>'
  const diff = check(scr('首页', { 'is-default': icon('我的') }) + scr('订单', { 'is-default': icon('首页') }) + scr('我的', { 'is-default': '内容' }))
  assert.equal(diff.problems.length, 1)
  assert.equal(diff.problems[0].level, 'P2')
  assert.match(diff.problems[0].msg, /按钮「个人中心」跳屏目标不同：第 1 屏「首页」默认层 → 「我的」；第 2 屏「订单」默认层 → 「首页」/)
  assert.match(diff.problems[0].hint, /分步向导/)
  assert.equal(diff.code, 0)

  // 既有没带的、又有目标互不包含的：只报一条 P1
  const both = check(scr('首页', { 'is-default': icon('我的') }) + scr('订单', { 'is-default': icon('首页') }) +
    scr('设置', { 'is-default': '<button type="button" aria-label="个人中心"></button>' }) + scr('我的', { 'is-default': '内容' }))
  assert.deepEqual(both.problems.map((p) => p.level), ['P1'])
  assert.match(both.problems[0].msg, /按钮「个人中心」跳屏不一致：.*第 3 屏「设置」默认层 没带 data-goto/)

  // P0：目标屏不存在，退出码 1
  const bad = check(scr('首页', { 'is-default': '<button type="button" data-goto="我 的">我的</button>' }) + scr('我的', { 'is-default': '内容' }))
  assert.deepEqual(bad.problems.map((p) => p.level), ['P0'])
  assert.match(bad.problems[0].msg, /第 1 屏「首页」默认层的「我的」data-goto="我 的" 指向不存在的屏/)
  assert.equal(bad.code, 1)

  // P2：原型脚本插槽里手写的整页滚动与锚点跳转；屏内其他脚本不报
  const p2 = check(scr('首页', { 'is-default': mine }) + scr('我的', { 'is-default': '内容' }),
    'document.querySelector("#a").scrollIntoView({ behavior: "smooth" }); window.scrollTo(0, 0); location.hash = "#b";')
  assert.equal(p2.problems.length, 1)
  assert.equal(p2.problems[0].level, 'P2')
  assert.match(p2.problems[0].msg, /原型脚本里有手写滚动：scrollIntoView ×1、scrollTo ×1、location\.hash ×1/)
  assert.equal(p2.code, 0)
  const quiet = check(scr('首页', { 'is-default': mine }) + scr('我的', { 'is-default': '内容' }), 'document.title = "x";')
  assert.deepEqual(quiet.problems, [])

  // P1：没带 data-goto 的在首页，带了的在「我的」屏自己（指向本屏也算写了）
  const selfOnly = check(scr('首页', { 'is-default': '<button type="button">我的</button>' }) + scr('我的', { 'is-default': mine }))
  assert.equal(selfOnly.problems.length, 1)
  assert.match(selfOnly.problems[0].msg, /按钮「我的」跳屏不一致：第 1 屏「首页」默认层 没带 data-goto；第 2 屏「我的」默认层 → 「我的」/)

  // 所在屏就是某个目标屏的那一组不带不算缺：首页卡片列表里的「打开」各去一屏，底稿屏自己的「打开」是打开文件
  const open = (to) => '<button type="button" data-goto="' + to + '">打开</button>'
  const cards = check(
    scr('首页', { 'is-default': open('资料') + open('底稿'), empty: open('资料') + open('底稿') }) +
    scr('资料', { 'is-default': '内容' }) +
    scr('底稿', { 'is-default': '<button type="button">打开</button>' }))
  assert.deepEqual(cards.problems, [])

  // P1：被 data-goto 指向的屏名重名，只会跳到第一屏
  const dup = check(scr('首页', { 'is-default': mine }) + scr('我的', { 'is-default': '内容' }) + scr('我的', { 'is-default': '另一屏' }))
  assert.deepEqual(dup.problems.map((p) => [p.level, p.msg]), [['P1', 'data-goto="我的" 指向的屏名有 2 屏重名，只会跳到第一屏']])
  const dupFree = check(scr('首页', { 'is-default': mine }) + scr('我的', { 'is-default': '内容' }) + scr('订单', { 'is-default': '内容' }) + scr('订单', { 'is-default': '没人指向' }))
  assert.deepEqual(dupFree.problems, [], '没被 data-goto 指向的重名屏不报')
  rmSync(dir, { recursive: true, force: true })
})
