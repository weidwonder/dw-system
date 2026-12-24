// 跨平台无头渲染与图片元数据模块（零第三方依赖）。
// 负责探测本机 Chromium 系浏览器与 Mermaid CLI（mmdc）、无损截取原型屏/状态图、
// 渲染 Mermaid 流程图以及读取 PNG/JPEG/GIF 原始尺寸。任一外部工具不可用时均返回
// 结构化降级结果，不抛未捕获异常阻断导出。
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { extractPrototypeScreens, matchScreenState } from './markdown.mjs'

export { extractPrototypeScreens }

/**
 * 从 PNG / JPEG / GIF 二进制头读取像素宽高与格式。
 * 不支持或损坏的字节流返回 null。
 */
export function readImageSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 10) return null

  if (
    buf.length >= 24 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    const width = buf.readUInt32BE(16)
    const height = buf.readUInt32BE(20)
    if (width > 0 && height > 0) return { width, height, ext: 'png', mime: 'image/png' }
    return null
  }

  if (
    buf.length >= 10 &&
    buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) && buf[5] === 0x61
  ) {
    const width = buf.readUInt16LE(6)
    const height = buf.readUInt16LE(8)
    if (width > 0 && height > 0) return { width, height, ext: 'gif', mime: 'image/gif' }
    return null
  }

  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2
    while (offset + 4 < buf.length) {
      while (offset < buf.length && buf[offset] === 0xff) offset += 1
      if (offset >= buf.length) break
      const marker = buf[offset]
      offset += 1
      if ((marker >= 0xd0 && marker <= 0xd9) || marker === 0x01) continue
      if (offset + 2 > buf.length) break
      const segLen = buf.readUInt16BE(offset)
      if (segLen < 2 || offset + segLen > buf.length) break
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      if (isSof && offset + 7 < buf.length) {
        const height = buf.readUInt16BE(offset + 3)
        const width = buf.readUInt16BE(offset + 5)
        if (width > 0 && height > 0) return { width, height, ext: 'jpeg', mime: 'image/jpeg' }
        return null
      }
      offset += segLen
    }
  }

  return null
}

/**
 * 跨平台执行子进程：Windows 上 Node >=20.12 直接 spawn `.cmd`/`.bat` 必报 EINVAL，
 * 因此对 `.cmd`/`.bat` 与无后缀裸命令经 `cmd.exe /d /s /c` + 显式引号转义执行，
 * 而对 `.exe` 绝对路径保持 `shell: false` 直启，彻底避免含空格路径被拆断及 Node DEP0190 告警。
 */
export function needsWinShell(bin, platform = process.platform) {
  if (platform !== 'win32') return false
  if (/\.(?:cmd|bat)$/i.test(bin)) return true
  return !/[\\/]/.test(bin) && !/\.exe$/i.test(bin)
}

function quoteWinCmdArg(arg) {
  const s = String(arg ?? '')
  if (s === '') return '""'
  if (!/[\s"&|<>^()%!]/.test(s)) return s
  // Windows CRT 规则：双引号前的反斜杠须成对转义，末尾反斜杠在闭合引号前同样翻倍
  const escaped = s
    .replace(/(\\*)"/g, '$1$1\\"')
    .replace(/(\\+)$/, '$1$1')
  return `"${escaped}"`
}

/** 构造供 `cmd.exe /d /s /c`（配合 windowsVerbatimArguments: true）安全执行的完整命令行串。 */
export function buildWinCmdLine(bin, args = []) {
  const inner = [quoteWinCmdArg(bin), ...args.map(quoteWinCmdArg)].join(' ')
  return `"${inner}"`
}

function spawnExternal(bin, args, opts = {}) {
  if (needsWinShell(bin)) {
    const comspec = process.env.ComSpec || 'cmd.exe'
    return spawnSync(comspec, ['/d', '/s', '/c', buildWinCmdLine(bin, args)], {
      encoding: 'utf8',
      windowsVerbatimArguments: true,
      ...opts,
    })
  }
  return spawnSync(bin, args, {
    encoding: 'utf8',
    shell: false,
    ...opts,
  })
}

function hasPathSep(p) {
  return /[\\/]/.test(String(p || ''))
}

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
    for (const base of [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean)) {
      list.push(
        path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(base, 'Chromium', 'Application', 'chrome.exe'),
      )
    }
  } else {
    list.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
      '/usr/bin/microsoft-edge',
    )
  }
  return list
}

function checkExecutable(bin, args = ['--version']) {
  const r = spawnExternal(bin, args, { timeout: 10000 })
  if (r.status === 0) return { ok: true, output: (r.stdout || r.stderr || '').trim() }
  const detail = r.error ? r.error.message : `退出码 ${r.status}`
  return { ok: false, detail }
}

/**
 * 探测可用的 Chromium 系无头浏览器。
 * 传入 explicitPath 时只校验该路径或命令，不静默回退到其他浏览器。
 */
export function findBrowser(explicitPath = '') {
  if (explicitPath) {
    if (hasPathSep(explicitPath) && !existsSync(explicitPath)) {
      return { reason: `指定的浏览器不存在：${explicitPath}` }
    }
    const check = checkExecutable(explicitPath)
    if (check.ok) return { bin: explicitPath }
    return { reason: `指定的浏览器无法运行：${explicitPath}（${check.detail}）` }
  }

  const tried = []
  for (const bin of browserCandidates()) {
    if (hasPathSep(bin) && !existsSync(bin)) continue
    const check = checkExecutable(bin)
    if (check.ok) return { bin }
    tried.push(`${bin}（${check.detail}）`)
  }
  return {
    reason: tried.length
      ? `找到的浏览器均无法运行：${tried.join('；')}`
      : '本机未检测到 Chrome / Edge / Chromium',
  }
}

/**
 * 探测可用的 Mermaid CLI（mmdc）。
 * 传入 explicitPath 时只校验该路径或命令，不静默回退。
 */
export function findMmdc(explicitPath = '') {
  if (explicitPath) {
    if (hasPathSep(explicitPath) && !existsSync(explicitPath)) {
      return { reason: `指定的 mmdc 不存在：${explicitPath}` }
    }
    const check = checkExecutable(explicitPath)
    if (check.ok) return { bin: explicitPath }
    return { reason: `指定的 mmdc 无法运行：${explicitPath}（${check.detail}）` }
  }
  const cmdName = process.platform === 'win32' ? 'mmdc.cmd' : 'mmdc'
  const candidates = []
  if (process.env.MMDC_BIN) candidates.push(process.env.MMDC_BIN)
  candidates.push(cmdName)
  // 同时探测文档推荐的独立工具目录，装完即可自动发现
  const localToolBin = path.join(homedir(), '.local', 'tools', 'mermaid-cli', 'node_modules', '.bin', cmdName)
  if (existsSync(localToolBin)) candidates.push(localToolBin)

  for (const cmd of candidates) {
    if (hasPathSep(cmd) && !existsSync(cmd)) continue
    const check = checkExecutable(cmd)
    if (check.ok) return { bin: cmd }
  }
  return { reason: '本机未检测到 Mermaid CLI（mmdc）' }
}

function buildCaptureHtml(rawHtml, protoDir, { isContainer, targetIndex, state, click, explicitW, explicitH }) {
  const baseHref = pathToFileURL(protoDir + path.sep).href.replace(/"/g, '&quot;')
  const cleanCss = isContainer
    ? `
html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; overflow: hidden !important; }
header.prototype-meta, .anno-notes-panel, .screen-notes, .device-name, [data-anno-rt], [class^="anno-"], [class*=" anno-"] { display: none !important; visibility: hidden !important; }
main.stage { margin: 0 !important; padding: 0 !important; max-width: none !important; width: auto !important; }
.devices { display: block !important; margin: 0 !important; padding: 0 !important; gap: 0 !important; }
.device-wrap { display: none !important; margin: 0 !important; padding: 0 !important; }
.device-wrap[data-export-target="1"] { display: block !important; margin: 0 !important; padding: 0 !important; }
.device-wrap[data-export-target="1"] .device { margin: 0 !important; box-shadow: none !important; border-radius: 0 !important; }
`
    : `html, body { overflow: hidden !important; }`

  // 防止 JSON 内出现 `</script>` 提前闭合注入脚本
  const prepPayload = JSON.stringify({
    isContainer,
    targetIndex,
    state: state || 'default',
    click: click || '',
    explicitW: explicitW || 0,
    explicitH: explicitH || 0,
  }).replace(/</g, '\\u003c')

  const prepScript = `
(function () {
  var cfg = ${prepPayload};
  function applyState(wrap, wanted) {
    var screen = wrap.querySelector('.screen');
    if (!screen) return;
    var normalized = String(wanted || '').trim();
    if (!normalized || normalized === 'default' || normalized === 'is-default') {
      if (typeof window.setScreenState === 'function') {
        try { window.setScreenState(screen, ''); } catch (_) {}
      }
      return;
    }
    var candidates = [normalized];
    if (normalized.indexOf('state-') === 0) candidates.push(normalized.slice(6));
    else candidates.push('state-' + normalized);
    var matchedEl = null;
    var matchedCls = '';
    var layers = screen.querySelectorAll(':scope > .status');
    for (var i = 0; i < layers.length; i++) {
      for (var c = 0; c < candidates.length; c++) {
        if (layers[i].classList.contains(candidates[c])) {
          matchedEl = layers[i];
          matchedCls = candidates[c];
          break;
        }
      }
      if (matchedEl) break;
    }
    if (!matchedEl) return;
    // structure.css 要求在 .screen 上挂 state-<状态名> 才会切出对应 .status 层
    var screenCls = matchedCls.indexOf('state-') === 0 ? matchedCls : ('state-' + matchedCls);
    if (typeof window.setScreenState === 'function') {
      try { window.setScreenState(screen, screenCls); } catch (_) {}
    }
    // 若为自定义状态名或容器无内置切换脚本，回退到显式切换并保持与 structure.css 一致的竖排 flex 布局
    if (window.getComputedStyle(matchedEl).display === 'none') {
      for (var j = 0; j < layers.length; j++) {
        if (layers[j] === matchedEl) {
          layers[j].style.setProperty('display', 'flex', 'important');
          layers[j].style.setProperty('flex-direction', 'column', 'important');
          layers[j].style.setProperty('gap', '16px', 'important');
          layers[j].style.setProperty('flex', '1 1 auto', 'important');
          layers[j].style.setProperty('min-height', '0', 'important');
        } else {
          layers[j].style.setProperty('display', 'none', 'important');
        }
      }
    }
  }

  function runClicks(selStr, done) {
    var list = String(selStr || '').split('|').map(function (x) { return x.trim(); }).filter(Boolean);
    var idx = 0;
    function next() {
      if (idx >= list.length) { setTimeout(done, 150); return; }
      var el = document.querySelector(list[idx]);
      idx += 1;
      if (el && typeof el.click === 'function') {
        try { el.click(); } catch (_) {}
      }
      setTimeout(next, 100);
    }
    next();
  }

  function finish() {
    var w = cfg.explicitW || 1440;
    var h = cfg.explicitH || 900;
    if (cfg.isContainer) {
      var target = document.querySelector('.device-wrap[data-export-target="1"] .device');
      if (target) {
        var r = target.getBoundingClientRect();
        if (!cfg.explicitW && r.width > 0) w = Math.ceil(r.width);
        if (!cfg.explicitH && r.height > 0) h = Math.ceil(r.height);
      }
    }
    w = Math.max(360, Math.min(1920, w));
    h = Math.max(240, Math.min(2400, h));
    document.title = 'DW_EXPORT_SIZE:' + w + 'x' + h;
  }

  function run() {
    if (cfg.isContainer) {
      var wraps = document.querySelectorAll('.device-wrap');
      var target = wraps[cfg.targetIndex];
      if (target) {
        target.setAttribute('data-export-target', '1');
        applyState(target, cfg.state);
      }
    }
    runClicks(cfg.click, finish);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(run, 120); });
  } else {
    setTimeout(run, 120);
  }
})();
`

  const baseTag = `<base href="${baseHref}" />`
  const styleTag = `<style id="dw-export-clean">${cleanCss}</style>`
  const scriptTag = `<script id="dw-export-prep">${prepScript}<` + `/script>`

  let out = rawHtml
  // <base> 置于 <head> 顶部，<style id="dw-export-clean"> 置于 </head> 末尾以在层叠顺序压过 anno.css 与 CUSTOM-CSS
  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head[^>]*>/i, (m) => `${m}\n${baseTag}`)
  } else {
    out = `${baseTag}\n${out}`
  }
  if (/<\/head>/i.test(out)) {
    out = out.replace(/<\/head>/i, () => `${styleTag}\n</head>`)
  } else {
    out = `${styleTag}\n${out}`
  }
  if (/<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, () => `${scriptTag}\n</body>`)
  } else {
    out = `${out}\n${scriptTag}`
  }
  return out
}

/**
 * 使用无头浏览器无损截取原型的一张截图。
 * spec: { screen, state, file, width, height, click }
 * options: { browserBin, protoPath, workDir, outFile }
 */
export function captureProtoShot(spec, options) {
  const { browserBin, protoPath, workDir, outFile } = options
  if (!protoPath || !existsSync(protoPath)) {
    return {
      ok: false,
      reason: 'prototype_missing',
      hint: protoPath ? `原型文件不存在：${protoPath}` : '未指定 --prototype 或指令中的 file 属性',
    }
  }
  if (!browserBin) {
    return {
      ok: false,
      reason: 'browser_unavailable',
      hint: '安装 Chrome / Edge 或通过 --chrome 指定路径后重新运行导出命令',
    }
  }

  let rawHtml
  try {
    rawHtml = readFileSync(protoPath, 'utf8')
  } catch (err) {
    return {
      ok: false,
      reason: 'prototype_missing',
      hint: `无法读取原型文件（${protoPath}）：${err.message}`,
    }
  }

  const screens = extractPrototypeScreens(rawHtml)
  const isContainer = screens.length > 0

  let targetIndex = 0
  let defaultDesktop = true
  if (isContainer) {
    let matched = screens[0]
    if (spec.screen) {
      matched = /^\d+$/.test(spec.screen)
        ? screens[Number(spec.screen) - 1]
        : screens.find((s) => s.name === spec.screen)
      if (!matched) {
        const names = screens.map((s) => `${s.index}:${s.name || '(未命名)'}`).join('、')
        return {
          ok: false,
          reason: 'prototype_screen_not_found',
          hint: `原型中未找到屏「${spec.screen}」，可用屏：${names}`,
        }
      }
    }
    if (spec.state && spec.state !== 'default' && spec.state !== 'is-default') {
      if (!matchScreenState(matched.states, spec.state)) {
        return {
          ok: false,
          reason: 'prototype_state_not_found',
          hint: `屏「${matched.name || matched.index}」中未找到状态「${spec.state}」，可用状态：${matched.states.join('、') || '（无）'}`,
        }
      }
    }
    targetIndex = matched.index - 1
    defaultDesktop = matched.isDesktop
  }

  const prepHtml = buildCaptureHtml(rawHtml, path.dirname(protoPath), {
    isContainer,
    targetIndex,
    state: spec.state || 'default',
    click: spec.click || '',
    explicitW: spec.width || 0,
    explicitH: spec.height || 0,
  })
  const tmpHtml = path.join(workDir, `capture-${path.basename(outFile, '.png')}.html`)
  try {
    writeFileSync(tmpHtml, prepHtml, 'utf8')
  } catch (err) {
    return {
      ok: false,
      reason: 'browser_render_failed',
      hint: `无法写入临时截屏页面（${tmpHtml}）：${err.message}`,
    }
  }
  const targetUrl = pathToFileURL(tmpHtml).href

  let winW = spec.width || (defaultDesktop ? 1440 : 420)
  let winH = spec.height || 900

  if (isContainer && (!spec.width || !spec.height)) {
    const probe = spawnExternal(
      browserBin,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        `--window-size=${winW},${winH}`,
        '--virtual-time-budget=2000',
        '--dump-dom',
        targetUrl,
      ],
      { timeout: 25000, maxBuffer: 32 * 1024 * 1024 },
    )
    if (probe.status === 0 && probe.stdout) {
      const m = probe.stdout.match(/<title>DW_EXPORT_SIZE:(\d+)x(\d+)<\/title>/i)
      if (m) {
        if (!spec.width) winW = Number(m[1])
        if (!spec.height) winH = Number(m[2])
      }
    }
  }

  const shot = spawnExternal(
    browserBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--hide-scrollbars',
      '--force-device-scale-factor=2',
      `--window-size=${winW},${winH}`,
      '--virtual-time-budget=2500',
      `--screenshot=${outFile}`,
      targetUrl,
    ],
    { timeout: 35000, maxBuffer: 16 * 1024 * 1024 },
  )

  if (shot.status !== 0 || !existsSync(outFile)) {
    const detail = shot.error ? shot.error.message : (shot.stderr || `退出码 ${shot.status}`).trim().slice(0, 200)
    return {
      ok: false,
      reason: 'browser_render_failed',
      hint: `浏览器截屏失败（${detail}），可检查原型或改用 --no-render 跳过渲染`,
    }
  }

  let buffer
  try {
    buffer = readFileSync(outFile)
  } catch (err) {
    return {
      ok: false,
      reason: 'browser_render_failed',
      hint: `无法读取浏览器截屏产物（${outFile}）：${err.message}`,
    }
  }
  const meta = readImageSize(buffer)
  if (!meta) {
    return {
      ok: false,
      reason: 'browser_render_failed',
      hint: '浏览器截屏产物不是合法 PNG 文件',
    }
  }
  return { ok: true, file: outFile, buffer, width: meta.width, height: meta.height, ext: meta.ext }
}

/**
 * 使用 mmdc 将 Mermaid 源码渲染为高分辨率 PNG。
 * 若传入本机探测到的 browserBin，则通过 puppeteer 配置文件指定可执行路径，
 * 避免仅安装了系统 Chrome/Edge 而未单独下载 puppeteer 浏览器时渲染失败。
 */
export function renderMermaid(code, options) {
  const { mmdcBin, browserBin = '', workDir, outFile } = options
  if (!mmdcBin) {
    return {
      ok: false,
      reason: 'mmdc_unavailable',
      hint: '安装 @mermaid-js/mermaid-cli（mmdc）或通过 --mmdc 指定路径后重新运行导出命令',
    }
  }
  const baseName = path.basename(outFile, '.png')
  const srcFile = path.join(workDir, `mermaid-${baseName}.mmd`)
  const args = ['-i', srcFile, '-o', outFile, '-s', '2', '-b', 'white']
  const env = { ...process.env }
  try {
    writeFileSync(srcFile, String(code || ''), 'utf8')
    if (browserBin) {
      const pupCfg = path.join(workDir, `puppeteer-${baseName}.json`)
      writeFileSync(pupCfg, JSON.stringify({
        executablePath: browserBin,
        args: ['--no-sandbox', '--disable-gpu'],
      }), 'utf8')
      args.push('-p', pupCfg)
      env.PUPPETEER_EXECUTABLE_PATH = browserBin
    }
  } catch (err) {
    return {
      ok: false,
      reason: 'mmdc_render_failed',
      hint: `无法写入 Mermaid 临时文件（${err.message}）`,
    }
  }

  const r = spawnExternal(
    mmdcBin,
    args,
    { env, timeout: 35000, maxBuffer: 16 * 1024 * 1024 },
  )
  if (r.status !== 0 || !existsSync(outFile)) {
    const detail = r.error ? r.error.message : (r.stderr || `退出码 ${r.status}`).trim().slice(0, 200)
    return {
      ok: false,
      reason: 'mmdc_render_failed',
      hint: `Mermaid 渲染失败（${detail}），请检查 Mermaid 语法是否正确`,
    }
  }

  let buffer
  try {
    buffer = readFileSync(outFile)
  } catch (err) {
    return {
      ok: false,
      reason: 'mmdc_render_failed',
      hint: `无法读取 Mermaid 渲染产物（${outFile}）：${err.message}`,
    }
  }
  const meta = readImageSize(buffer)
  if (!meta) {
    return {
      ok: false,
      reason: 'mmdc_render_failed',
      hint: 'Mermaid 渲染产物不是合法 PNG 文件',
    }
  }
  return { ok: true, file: outFile, buffer, width: meta.width, height: meta.height, ext: meta.ext }
}
