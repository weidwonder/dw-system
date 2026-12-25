import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourceVersion = readFileSync(path.join(repoRoot, 'dw-system', 'VERSION'), 'utf8').trim()

// --no-agentic：本组测试只关心版本与迁移，不让安装器联网拉伴生 skill、
// 更不能写进跑测试这台机器的用户级 skills 目录。伴生 skill 另见 companion-skill.test.mjs。
// --no-codegraph：同理——不许升级这台机器的全局 codegraph，也不许对临时目录建索引。
// --no-ctx-link：同理——不许把测试用的临时目录 npm link 成这台机器的全局 ctx 命令。
// codegraph 那条链另见 codegraph.test.mjs（用假 CLI 跑）。
function runInstaller(target, extraArgs = []) {
  return spawnSync(process.execPath, [
    path.join(repoRoot, 'install.mjs'), target, `--source-dir=${repoRoot}`, '--no-agentic', '--no-codegraph', '--no-ctx-link', ...extraArgs,
  ], { encoding: 'utf8' })
}

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/
const SEMVER_MD_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?\.md$/

function cmpSemver(a, b) {
  const pa = SEMVER_RE.exec(a)
  const pb = SEMVER_RE.exec(b)
  for (let i = 1; i <= 3; i++) {
    const da = BigInt(pa[i])
    const db = BigInt(pb[i])
    if (da !== db) return da < db ? -1 : 1
  }
  const ap = pa[4] ? pa[4].split('.') : []
  const bp = pb[4] ? pb[4].split('.') : []
  if (ap.length === 0 && bp.length === 0) return 0
  if (ap.length === 0) return 1
  if (bp.length === 0) return -1
  for (let i = 0; i < Math.min(ap.length, bp.length); i++) {
    if (ap[i] === bp[i]) continue
    const an = /^\d+$/.test(ap[i])
    const bn = /^\d+$/.test(bp[i])
    if (an && bn) {
      const diff = BigInt(ap[i]) - BigInt(bp[i])
      if (diff !== 0n) return diff < 0n ? -1 : 1
      continue
    }
    if (an) return -1
    if (bn) return 1
    return ap[i] < bp[i] ? -1 : 1
  }
  return ap.length - bp.length
}

test('VERSION 与迁移指南文件契约', () => {
  assert.match(sourceVersion, SEMVER_RE, 'dw-system/VERSION 必须是合法 SemVer 2.0（x.y.z 或 x.y.z-<prerelease>）')

  const guide = path.join(repoRoot, 'dw-system', 'migrations', `${sourceVersion}.md`)
  if (existsSync(guide)) {
    assert.match(readFileSync(guide, 'utf8'), /需要的动作/, '迁移指南必须含"需要的动作"节')
  }

  const dir = path.join(repoRoot, 'dw-system', 'migrations')
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    assert.match(name, SEMVER_MD_RE, `迁移指南命名必须是 <合法SemVer版本>.md：${name}`)
    const body = readFileSync(path.join(dir, name), 'utf8')
    assert.match(body, /需要的动作/, `${name} 必须含"需要的动作"节`)
    assert.ok(body.split('\n').length <= 45, `${name} 要保持一屏内（≤45 行）`)
  }

  const highest = readdirSync(dir)
    .filter((f) => SEMVER_MD_RE.test(f))
    .map((f) => f.replace(/\.md$/, ''))
    .sort(cmpSemver)
    .pop()
  if (highest === undefined) return
  assert.ok(
    cmpSemver(sourceVersion, highest) >= 0,
    `VERSION（${sourceVersion}）低于已有的最高迁移指南（${highest}）——那份指南永远不会被安装器打印`,
  )
})

test('SemVer 2.0 预发布版本排序：5.1.0 < 6.0.0-alpha.1 < 6.0.0-alpha.2 < 6.0.0-beta.1 < 6.0.0', () => {
  const ordered = ['5.1.0', '6.0.0-alpha.1', '6.0.0-alpha.2', '6.0.0-alpha.10', '6.0.0-beta.1', '6.0.0']
  for (let i = 0; i < ordered.length - 1; i++) {
    assert.ok(cmpSemver(ordered[i], ordered[i + 1]) < 0, `期望 ${ordered[i]} < ${ordered[i + 1]}`)
    assert.ok(cmpSemver(ordered[i + 1], ordered[i]) > 0, `期望 ${ordered[i + 1]} > ${ordered[i]}`)
  }
  // 真实安装器验证：假源版本 6.0.0-alpha.1 带同名迁移指南，从 5.1.0 升级时触发指南，从 6.0.0 降级时不触发
  const fakeSrc = mkdtempSync(path.join(tmpdir(), 'dw-semver-src-'))
  const target = mkdtempSync(path.join(tmpdir(), 'dw-semver-dst-'))
  try {
    mkdirSync(path.join(fakeSrc, 'dw-system', 'skills', 'dw-workflow'), { recursive: true })
    mkdirSync(path.join(fakeSrc, 'dw-system', 'migrations'), { recursive: true })
    writeFileSync(path.join(fakeSrc, 'dw-system', 'skills', 'dw-workflow', 'SKILL.md'), '---\nname: dw-workflow\n---\n')
    writeFileSync(path.join(fakeSrc, 'dw-system', 'VERSION'), '6.0.0-alpha.1\n')
    writeFileSync(path.join(fakeSrc, 'dw-system', 'migrations', '6.0.0-alpha.1.md'), '# 6.0.0-alpha.1\n\n## 需要的动作\n- 无\n')

    mkdirSync(path.join(target, '.agents', 'skills'), { recursive: true })
    writeFileSync(path.join(target, '.agents', 'skills', 'dw-system.version'), '5.1.0\n')
    const up = spawnSync(process.execPath, [
      path.join(repoRoot, 'install.mjs'), target, `--source-dir=${fakeSrc}`, '--no-agentic', '--no-codegraph', '--no-ctx-link', '--dry-run',
    ], { encoding: 'utf8' })
    assert.equal(up.status, 0, up.stderr || up.stdout)
    assert.match(up.stdout, /版本升级 v5\.1\.0 → v6\.0\.0-alpha\.1/)
    assert.match(up.stdout, /6\.0\.0-alpha\.1\.md/)

    writeFileSync(path.join(target, '.agents', 'skills', 'dw-system.version'), '6.0.0\n')
    const down = spawnSync(process.execPath, [
      path.join(repoRoot, 'install.mjs'), target, `--source-dir=${fakeSrc}`, '--no-agentic', '--no-codegraph', '--no-ctx-link', '--dry-run',
    ], { encoding: 'utf8' })
    assert.equal(down.status, 0, down.stderr || down.stdout)
    assert.doesNotMatch(down.stdout, /迁移指南，继续前请阅读/, '从 6.0.0 降级到 6.0.0-alpha.1 不应按升级打印迁移指南')

    // 生产 install.mjs 多份预发布迁移指南顺序验证：alpha.2 < alpha.10 < beta.1 < 6.0.0（数字段按数值比、非字典序）
    writeFileSync(path.join(fakeSrc, 'dw-system', 'VERSION'), '6.0.0\n')
    for (const v of ['6.0.0-alpha.2', '6.0.0-alpha.10', '6.0.0-beta.1', '6.0.0']) {
      writeFileSync(path.join(fakeSrc, 'dw-system', 'migrations', `${v}.md`), `# ${v}\n\n## 需要的动作\n- step ${v}\n`)
    }
    writeFileSync(path.join(target, '.agents', 'skills', 'dw-system.version'), '6.0.0-alpha.1\n')
    const multi = spawnSync(process.execPath, [
      path.join(repoRoot, 'install.mjs'), target, `--source-dir=${fakeSrc}`, '--no-agentic', '--no-codegraph', '--no-ctx-link', '--dry-run',
    ], { encoding: 'utf8' })
    assert.equal(multi.status, 0, multi.stderr || multi.stdout)
    const i2 = multi.stdout.indexOf('6.0.0-alpha.2.md')
    const i10 = multi.stdout.indexOf('6.0.0-alpha.10.md')
    const ib = multi.stdout.indexOf('6.0.0-beta.1.md')
    const ifinal = multi.stdout.indexOf('migrations/6.0.0.md')
    assert.ok(i2 !== -1 && i10 !== -1 && ib !== -1 && ifinal !== -1, `应按区间打印 4 份指南：\n${multi.stdout}`)
    assert.ok(i2 < i10 && i10 < ib && ib < ifinal, '生产安装器必须按 SemVer 2.0 顺序输出 alpha.2 → alpha.10 → beta.1 → 6.0.0')
    assert.equal(multi.stdout.indexOf('6.0.0-alpha.1.md'), -1, '已装版本自身的迁移指南不应重复打印')

    // BigInt 精度保护与拒绝非法前导零预发布（1.0.0-01 不被当合法迁移指南，9007199254740992 < 9007199254740993 正确识别升级）
    writeFileSync(path.join(fakeSrc, 'dw-system', 'migrations', '1.0.0-01.md'), '# bad\n\n## 需要的动作\n- x\n')
    writeFileSync(path.join(fakeSrc, 'dw-system', 'VERSION'), '9007199254740993.0.0\n')
    writeFileSync(path.join(fakeSrc, 'dw-system', 'migrations', '9007199254740993.0.0.md'), '# big\n\n## 需要的动作\n- big\n')
    writeFileSync(path.join(target, '.agents', 'skills', 'dw-system.version'), '9007199254740992.0.0\n')
    const bigUp = spawnSync(process.execPath, [
      path.join(repoRoot, 'install.mjs'), target, `--source-dir=${fakeSrc}`, '--no-agentic', '--no-codegraph', '--no-ctx-link', '--dry-run',
    ], { encoding: 'utf8' })
    assert.equal(bigUp.status, 0, bigUp.stderr || bigUp.stdout)
    assert.match(bigUp.stdout, /9007199254740993\.0\.0\.md/, '超大主版本号必须用 BigInt 正确识别升级')
    assert.equal(bigUp.stdout.indexOf('1.0.0-01.md'), -1, '非法前导零预发布文件名 MUST 被忽略')
  } finally {
    rmSync(fakeSrc, { recursive: true, force: true })
    rmSync(target, { recursive: true, force: true })
  }
})

test('旧安装（有 skill 无 stamp）升级时高亮打印迁移指南', () => {
  const target = mkdtempSync(path.join(tmpdir(), 'dw-system-legacy-'))
  try {
    mkdirSync(path.join(target, '.agents', 'skills', 'dw-prd'), { recursive: true })
    const r = runInstaller(target, ['--dry-run'])
    assert.equal(r.status, 0, r.stderr || r.stdout)
    assert.match(r.stdout, /已安装版本：v1\.0\.0/, '无 stamp 旧安装应按 1.0.0 处理')
    assert.match(r.stdout, new RegExp(`版本升级 v1\\.0\\.0 → v${sourceVersion.replace(/\./g, '\\.')}`))
    assert.match(r.stdout, /迁移指南，继续前请阅读/)
    assert.match(r.stdout, /需要的动作/, '迁移指南正文应完整打印')
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
})

test('全新安装不出现迁移提示，并在安装后写入版本 stamp', () => {
  const target = mkdtempSync(path.join(tmpdir(), 'dw-system-fresh-'))
  try {
    const dry = runInstaller(target, ['--dry-run'])
    assert.equal(dry.status, 0, dry.stderr || dry.stdout)
    assert.doesNotMatch(dry.stdout, /迁移指南/)
    assert.doesNotMatch(dry.stdout, /已安装版本/)

    const real = runInstaller(target, ['--yes', '--no-plugins'])
    assert.equal(real.status, 0, real.stderr || real.stdout)
    for (const dir of ['.agents']) {
      const stamp = path.join(target, dir, 'skills', 'dw-system.version')
      assert.equal(readFileSync(stamp, 'utf8').trim(), sourceVersion, `${dir} 下应写入版本 stamp`)
    }
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
})

test('已 stamp 同版本重装不出现迁移提示；手工做旧 stamp 触发升级路径', () => {
  const target = mkdtempSync(path.join(tmpdir(), 'dw-system-restamp-'))
  try {
    const first = runInstaller(target, ['--yes', '--no-plugins'])
    assert.equal(first.status, 0, first.stderr || first.stdout)
    const again = runInstaller(target, ['--dry-run'])
    assert.doesNotMatch(again.stdout, /迁移指南/)
    assert.match(again.stdout, new RegExp(`已安装版本：v${sourceVersion.replace(/\./g, '\\.')}`))

    writeFileSync(path.join(target, '.agents', 'skills', 'dw-system.version'), '1.0.0\n')
    const upgrade = runInstaller(target, ['--dry-run'])
    assert.match(upgrade.stdout, /版本升级 v1\.0\.0/)
    assert.match(upgrade.stdout, /迁移指南/)
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
})
