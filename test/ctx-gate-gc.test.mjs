// ctx gate 与 ctx gc 的契约测试 + 反向自检（FR-004, FR-006, FR-007）。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { initScaffold } from '../dw-system/skills/dw-code-facts/scripts/ctx/src/commands.js';
import { evaluateHookStdin, relativeInside, runGate } from '../dw-system/skills/dw-code-facts/scripts/ctx/src/gate.js';
import { runGc } from '../dw-system/skills/dw-code-facts/scripts/ctx/src/gc.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repoRoot, 'dw-system', 'skills', 'dw-code-facts', 'scripts', 'ctx', 'src', 'cli.js');

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
  return r.stdout.trim();
}

function runCli(cwd, args, opts = {}) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
    input: opts.input,
    env: { ...process.env, ...(opts.env || {}) },
  });
}

function makeGitProject(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  git(dir, ['init', '-b', 'main']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'Test User']);
  fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), '# CHANGELOG\n\n## 未发布\n\n### 新增\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# AGENTS\n', 'utf8');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export function startApp() { return 1 }\n', 'utf8');
  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', 'init']);
  return dir;
}

function snapshotTree(root) {
  const out = [];
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.name === '.git') continue;
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) {
        out.push(`D:${path.relative(root, p).replace(/\\/g, '/')}`);
        walk(p);
      } else {
        out.push(`F:${path.relative(root, p).replace(/\\/g, '/')}:${fs.readFileSync(p, 'utf8')}`);
      }
    }
  };
  walk(root);
  return out;
}

test('ctx init 完整骨架含 runtime-env.md 且全占位态不产生违规，--minimal 不变', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-runtime-env-'));
  try {
    const full = initScaffold(dir);
    assert.ok(full.files.includes('runtime-env.md'), '完整骨架必须包含 runtime-env.md');
    const body = fs.readFileSync(path.join(full.base, 'runtime-env.md'), 'utf8');
    assert.match(body, /严禁在本文件写入任何明文密码/);
    assert.match(body, /【local \/ remote-url \/ remote-ssh】/);
    assert.match(body, /异构跨模型对抗评审/);

    const minDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-min-env-'));
    try {
      const min = initScaffold(minDir, { minimal: true });
      assert.deepEqual(min.files, ['capability-registry.md', '.gitignore']);
      assert.equal(fs.existsSync(path.join(min.base, 'runtime-env.md')), false);
    } finally {
      fs.rmSync(minDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ctx gate：干净仓库全绿；主工作树主分支直改源码判 error，仅未跟踪 .tmp 放行，切独立分支放行', () => {
  const dir = makeGitProject('ctx-gate-wt-');
  try {
    const clean = runGate(null, { projectRoot: dir });
    assert.equal(clean.ok, true);
    assert.equal(clean.errorCount, 0);

    // 仅未跟踪 .tmp/<task>/ 文件在主工作树允许
    fs.mkdirSync(path.join(dir, '.tmp', 'task-a'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.tmp', 'task-a', 'draft.md'), 'ok\n', 'utf8');
    const tmpOnly = runGate(null, { projectRoot: dir });
    assert.equal(tmpOnly.ok, true, '门前写入 .tmp/<task>/ 不应触发 worktree-gate');

    // 反向自检：主分支直接改源码 MUST 判红
    fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export function startApp() { return 2 }\n', 'utf8');
    const dirtyMain = runGate(null, { projectRoot: dir });
    assert.equal(dirtyMain.ok, false);
    assert.ok(dirtyMain.findings.some((f) => f.rule === 'worktree-gate' && f.severity === 'error'));

    // 切到独立特性分支后不再触发 worktree-gate
    git(dir, ['checkout', '-b', 'feat/demo']);
    const featRes = runGate(null, { projectRoot: dir });
    assert.equal(featRes.findings.some((f) => f.rule === 'worktree-gate'), false);
    assert.equal(featRes.ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ctx gate：holdout-guard 拦截未授权修改 tests/holdout/，DW_ALLOW_HOLDOUT_EDIT=1 放行', () => {
  const dir = makeGitProject('ctx-gate-holdout-');
  try {
    git(dir, ['checkout', '-b', 'feat/holdout-test']);
    fs.mkdirSync(path.join(dir, 'tests', 'holdout'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tests', 'holdout', 'case1.test.js'), 'assert(true)\n', 'utf8');

    const blocked = runGate(null, { projectRoot: dir, env: {} });
    assert.equal(blocked.ok, false);
    assert.ok(blocked.findings.some((f) => f.rule === 'holdout-guard' && f.severity === 'error'));

    const allowed = runGate(null, { projectRoot: dir, env: { DW_ALLOW_HOLDOUT_EDIT: '1' } });
    assert.equal(allowed.findings.some((f) => f.rule === 'holdout-guard'), false);
    assert.equal(allowed.ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ctx gate：tmp-leak 拦截暂存的 .tmp/ 与 secrets/，放行 secrets.example/', () => {
  const dir = makeGitProject('ctx-gate-leak-');
  try {
    git(dir, ['checkout', '-b', 'feat/leak']);
    fs.mkdirSync(path.join(dir, 'tests', 'fixtures', 's1', 'secrets.example'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tests', 'fixtures', 's1', 'secrets.example', 'token.json'), '{"k":"xxx"}\n', 'utf8');
    git(dir, ['add', 'tests/fixtures/s1/secrets.example/token.json']);
    const okExample = runGate(null, { projectRoot: dir, staged: true });
    assert.equal(okExample.findings.some((f) => f.rule === 'tmp-leak'), false);

    // 反向自检：暂存真实 secrets/ 必须判 error
    fs.mkdirSync(path.join(dir, 'tests', 'fixtures', 's1', 'secrets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tests', 'fixtures', 's1', 'secrets', 'token.json'), '{"k":"real"}\n', 'utf8');
    git(dir, ['add', '-f', 'tests/fixtures/s1/secrets/token.json']);
    const leakRes = runGate(null, { projectRoot: dir, staged: true });
    assert.equal(leakRes.ok, false);
    assert.ok(leakRes.findings.some((f) => f.rule === 'tmp-leak' && f.severity === 'error'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ctx gate：entry-hygiene、changelog-check、doc-index、file-budget 与 --strict', () => {
  const dir = makeGitProject('ctx-gate-warn-');
  try {
    git(dir, ['checkout', '-b', 'feat/warn']);
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# AGENTS\n技能目录在 D:/Project/foo/skills\n', 'utf8');
    fs.mkdirSync(path.join(dir, 'docs', 'spec'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'index.md'), '# Index\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'docs', 'spec', '2026-12-25-orphan.md'), '---\nlifecycle: active\n---\n# Orphan\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'huge.ts'), 'const x = 1;\n'.repeat(1600), 'utf8');

    const nonStrict = runGate(null, { projectRoot: dir, strict: false });
    assert.equal(nonStrict.errorCount, 0);
    assert.equal(nonStrict.ok, true);
    const rules = new Set(nonStrict.findings.map((f) => f.rule));
    assert.ok(rules.has('entry-hygiene'));
    assert.ok(rules.has('doc-index'));
    assert.ok(rules.has('file-budget'));

    const strictRes = runGate(null, { projectRoot: dir, strict: true });
    assert.equal(strictRes.ok, false, '--strict 下 warning 必须导致 ok=false');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ctx gate --hook-stdin：拦截主分支直写与 holdout 写入，放行只读工具、.tmp 与畸形输入', () => {
  const dir = makeGitProject('ctx-gate-hook-');
  try {
    // 主分支写 src/app.ts -> block
    const b1 = evaluateHookStdin(JSON.stringify({ tool_name: 'edit_file', tool_input: { Path: path.join(dir, 'src', 'app.ts') } }), { projectRoot: dir });
    assert.equal(b1.decision, 'block');
    assert.match(b1.reason, /worktree-gate/);

    // 只读工具读 src/app.ts -> allow
    const aRead = evaluateHookStdin(JSON.stringify({ tool_name: 'read_file', tool_input: { Path: path.join(dir, 'src', 'app.ts') } }), { projectRoot: dir });
    assert.equal(aRead.decision, 'allow');

    // 主分支写 .tmp/t1/note.md -> allow
    const aTmp = evaluateHookStdin(JSON.stringify({ tool_name: 'write_file', tool_input: { Path: path.join(dir, '.tmp', 't1', 'note.md') } }), { projectRoot: dir });
    assert.equal(aTmp.decision, 'allow');

    // 切特性分支后写 tests/holdout/ -> block
    git(dir, ['checkout', '-b', 'feat/h']);
    const bHold = evaluateHookStdin(JSON.stringify({ tool_name: 'write_file', tool_input: { Path: path.join(dir, 'tests', 'holdout', 'a.test.ts') } }), { projectRoot: dir, env: {} });
    assert.equal(bHold.decision, 'block');
    assert.match(bHold.reason, /holdout-guard/);

    // CLI 管道实测（退出码 1 + JSON block，畸形输入降级 allow + 退出 0）
    const cliBlock = runCli(dir, ['gate', '--hook-stdin'], {
      input: JSON.stringify({ tool_name: 'write_file', tool_input: { file_path: 'tests/holdout/a.test.ts' } }),
      env: { DW_ALLOW_HOLDOUT_EDIT: '' },
    });
    assert.equal(cliBlock.status, 1);
    assert.equal(JSON.parse(cliBlock.stdout).decision, 'block');

    const cliMalformed = runCli(dir, ['gate', '--hook-stdin'], { input: 'not-json' });
    assert.equal(cliMalformed.status, 0);
    assert.equal(JSON.parse(cliMalformed.stdout).decision, 'allow');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ctx gc：检出全部 6 类熵增信号、按严重度排序、--top 截断且严格纯只读', () => {
  const dir = makeGitProject('ctx-gc-');
  try {
    // 1. 重复核心函数 + 超大文件
    fs.writeFileSync(path.join(dir, 'src', 'a.ts'), 'export function calcMoneyCents(v: number) { return v * 100 }\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'b.ts'), 'export function calcMoneyCents(v: number) { return Math.round(v * 100) }\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'c.ts'), 'export function calcMoneyCents(v: number) { return Math.floor(v * 100) }\n' + '// pad\n'.repeat(850), 'utf8');

    // 2. 空壳 probe-set.md
    initScaffold(dir);

    // 3. 过期替换清单 + 孤儿 active + 归档仍标 active
    fs.mkdirSync(path.join(dir, 'docs', 'spec'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'index.md'), '# Index\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'docs', 'index-archive.md'), '| [old](spec/old.md) |\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'docs', 'spec', 'old.md'),
      [
        '---',
        'lifecycle: active',
        'last_confirmed: 2026-01-01',
        '---',
        '## 替换清单',
        '| 被取代物 | 类型 | 取代者 | 处置 | 保留理由 + 到期日 |',
        '|---|---|---|---|---|',
        '| `legacyCalc()` | 函数 | `calcMoneyCents()` | 保留至 2026-10-01 | 兼容期至 2026-10-01 删除 |',
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(path.join(dir, 'docs', 'spec', 'orphan.md'), '---\nlifecycle: active\nlast_confirmed: 2026-12-20\n---\n# Orphan\n', 'utf8');

    // 4. 入口硬编码路径 + 双入口 CLAUDE.md
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# AGENTS\n见 /Users/alice/work/secret\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Legacy\n', 'utf8');

    const before = snapshotTree(dir);
    const report = runGc(path.join(dir, 'engineering-context'), { top: 20, asOf: '2026-12-25', fileBudget: 800, staleDays: 60 });
    const after = snapshotTree(dir);
    assert.deepEqual(after, before, 'ctx gc 必须严格纯只读，不能改写目录内任何文件');

    const cats = new Set(report.items.map((i) => i.category));
    assert.ok(cats.has('duplicate-fn'), '应检出重复函数 calcMoneyCents');
    assert.ok(cats.has('oversized-file'), '应检出超大文件 c.ts');
    assert.ok(cats.has('probe-empty'), '应检出空壳 probe-set.md');
    assert.ok(cats.has('expired-ledger'), '应检出已过期替换清单');
    assert.ok(cats.has('doc-drift'), '应检出文档索引/归档漂移');
    assert.ok(cats.has('entry-hygiene'), '应检出入口路径与双入口');

    // 验证 CLI --json --top 3 退出码为 0 且正确截断
    const cli = runCli(dir, ['gc', '--json', '--top', '3', '--as-of', '2026-12-25']);
    assert.equal(cli.status, 0, cli.stderr);
    const parsed = JSON.parse(cli.stdout);
    assert.equal(parsed.items.length, 3);
    assert.equal(parsed.items[0].severity, 'high', '高严重度项必须排在最前');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ctx gate：unborn HEAD、中文路径、tracked holdout 改删重命名与 secrets 清理/绕过防护', () => {
  // 1. unborn HEAD（尚无任何提交的全新 git init -b main）
  const unbornDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-gate-unborn-'));
  try {
    git(unbornDir, ['init', '-b', 'main']);
    fs.writeFileSync(path.join(unbornDir, 'app.js'), 'console.log(1)\n', 'utf8');
    const r = runGate(null, { projectRoot: unbornDir });
    assert.equal(r.branch, 'main', 'unborn HEAD 必须识别出初始分支 main');
    assert.equal(r.ok, false);
    assert.ok(r.findings.some((f) => f.rule === 'worktree-gate'));
  } finally {
    fs.rmSync(unbornDir, { recursive: true, force: true });
  }

  // 2. tracked holdout 修改/删除/重命名 + 中文路径 + secrets 清理放行与嵌套绕过拦截
  const dir = makeGitProject('ctx-gate-edge-');
  try {
    git(dir, ['checkout', '-b', 'feat/edge']);
    fs.mkdirSync(path.join(dir, 'tests', 'holdout'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tests', 'holdout', '核心验收.test.js'), 'assert(1)\n', 'utf8');
    fs.mkdirSync(path.join(dir, 'secrets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'secrets', 'legacy.key'), 'old\n', 'utf8');
    git(dir, ['add', '-f', 'tests/holdout/核心验收.test.js', 'secrets/legacy.key']);
    git(dir, ['commit', '-m', 'seed holdout and legacy secret']);

    // 修改 tracked 中文路径 holdout 文件 -> 拦截
    fs.writeFileSync(path.join(dir, 'tests', 'holdout', '核心验收.test.js'), 'assert(2)\n', 'utf8');
    git(dir, ['add', 'tests/holdout/核心验收.test.js']);
    const modRes = runGate(null, { projectRoot: dir, staged: true, env: {} });
    assert.ok(modRes.findings.some((f) => f.rule === 'holdout-guard'), '暂存修改中文路径 holdout 必须拦截');
    git(dir, ['reset', 'HEAD', '--', 'tests/holdout/核心验收.test.js']);
    git(dir, ['checkout', '--', 'tests/holdout/核心验收.test.js']);

    // 重命名移出 tests/holdout/ -> 源路径也必须命中拦截
    git(dir, ['mv', 'tests/holdout/核心验收.test.js', 'tests/moved.test.js']);
    const mvRes = runGate(null, { projectRoot: dir, staged: true, env: {} });
    assert.ok(mvRes.findings.some((f) => f.rule === 'holdout-guard'), '把 holdout 文件重命名移出必须拦截');
    git(dir, ['reset', '--hard', 'HEAD']);

    // git rm 删除 tracked holdout -> 拦截
    git(dir, ['rm', 'tests/holdout/核心验收.test.js']);
    const rmHold = runGate(null, { projectRoot: dir, staged: true, env: {} });
    assert.ok(rmHold.findings.some((f) => f.rule === 'holdout-guard'), '删除 tracked holdout 必须拦截');
    git(dir, ['reset', '--hard', 'HEAD']);

    // git rm 清理已误入库的 secrets/legacy.key -> 合法清理必须放行（tmp-leak 不拦删除）
    git(dir, ['rm', 'secrets/legacy.key']);
    const rmSecret = runGate(null, { projectRoot: dir, staged: true, env: {} });
    assert.equal(rmSecret.findings.some((f) => f.rule === 'tmp-leak'), false, 'git rm 清理旧 secrets 文件必须放行');
    git(dir, ['commit', '-m', 'cleanup legacy secret']);

    // secrets.example/secrets/token.json 企图借 secrets.example 前缀绕过 -> 必须拦截
    fs.mkdirSync(path.join(dir, 'tests', 'secrets.example', 'secrets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tests', 'secrets.example', 'secrets', 'token.json'), '{"k":"leak"}\n', 'utf8');
    git(dir, ['add', '-f', 'tests/secrets.example/secrets/token.json']);
    const bypassRes = runGate(null, { projectRoot: dir, staged: true, env: {} });
    assert.ok(bypassRes.findings.some((f) => f.rule === 'tmp-leak'), 'secrets.example/secrets/ 嵌套绕过必须拦截');
    git(dir, ['reset', '--hard', 'HEAD']);

    // 暂存 .tmp/leak.txt -> 必须拦截
    fs.mkdirSync(path.join(dir, '.tmp', 't1'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.tmp', 't1', 'leak.txt'), 'draft\n', 'utf8');
    git(dir, ['add', '-f', '.tmp/t1/leak.txt']);
    const tmpLeak = runGate(null, { projectRoot: dir, staged: true, env: {} });
    assert.ok(tmpLeak.findings.some((f) => f.rule === 'tmp-leak'), '暂存 .tmp/ 必须拦截');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ctx gate：cards-lint 暂存快照、changelog-check、非 Git 降级与 Windows/UNC 路径识别', () => {
  const dir = makeGitProject('ctx-gate-cards-');
  try {
    git(dir, ['checkout', '-b', 'feat/cards']);
    const { base } = initScaffold(dir);
    // 写入一张缺必备小节的违规卡片并暂存，随后在工作区把它修好——staged 模式必须按索引快照仍判红
    const badCard = path.join(base, 'cards', 'demo.md');
    fs.writeFileSync(badCard, '# 仓库地图卡 — demo\n\n## 2026-12-25 临时记录\n坏小节\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export function startApp() { return 9 }\n', 'utf8');
    git(dir, ['add', 'engineering-context', 'src/app.ts']);
    // 工作区改回合规卡片，验证 staged 读的是索引快照而不是工作区
    fs.writeFileSync(badCard, '# 仓库地图卡 — demo\n\n## 职责\n示例。\n\n## 业务域地图\n| 业务域 | 一句话 | 对应的需求小节 | 域卡 |\n|---|---|---|---|\n\n## 确认\n2026-12-25\n', 'utf8');

    const stagedRes = runGate(base, { projectRoot: dir, staged: true });
    assert.ok(stagedRes.findings.some((f) => f.rule === 'cards-lint' && f.severity === 'error'), 'staged 必须按索引快照拦住违规卡片');
    assert.ok(stagedRes.findings.some((f) => f.rule === 'changelog-check' && f.severity === 'warning'), 'staged 含源码变更未改 CHANGELOG 必须告警');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 非 Git 目录优雅降级 + Windows 反斜杠 / UNC 路径识别
  const nonGit = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-gate-nongit-'));
  try {
    fs.writeFileSync(path.join(nonGit, 'AGENTS.md'), '# AGENTS\n见 C:\\Users\\alice\\repo 与 \\\\filesrv\\share\\a\n', 'utf8');
    const r = runGate(null, { projectRoot: nonGit });
    assert.equal(r.branch, null);
    assert.equal(r.errorCount, 0);
    assert.ok(r.findings.some((f) => f.rule === 'entry-hygiene'), '非 Git 目录仍应检出 Windows 反斜杠硬编码路径');
  } finally {
    fs.rmSync(nonGit, { recursive: true, force: true });
  }
});

test('ctx gate --hook-stdin：命令拦截、linked worktree 跨会话归属、Windows 大小写路径与大负载管道', () => {
  const dir = makeGitProject('ctx-gate-hook-adv-');
  const wtDir = path.join(dir, '.worktrees', 'feat-sub');
  try {
    git(dir, ['worktree', 'add', wtDir, '-b', 'feat/sub']);

    // 1. 主工作树会话往 linked worktree 写源码 -> 按目标真实所属 worktree 放行
    const allowWt = evaluateHookStdin(
      JSON.stringify({ tool_name: 'edit_file', tool_input: { Path: path.join(wtDir, 'src', 'app.ts') } }),
      { projectRoot: dir },
    );
    assert.equal(allowWt.decision, 'allow', '主工作树会话写入 linked worktree 不应被误拦');

    // 2. linked worktree 会话反向往主工作树写源码 -> 必须拦截
    const blockMain = evaluateHookStdin(
      JSON.stringify({ tool_name: 'edit_file', tool_input: { Path: path.join(dir, 'src', 'app.ts') } }),
      { projectRoot: wtDir },
    );
    assert.equal(blockMain.decision, 'block', 'linked worktree 会话反向改主工作树必须拦截');
    assert.match(blockMain.reason, /worktree-gate/);

    // 3. 命令工具破坏 tests/holdout/（含无空格 >tests/holdout/x）-> 拦截；主分支 touch 写盘 -> 拦截；只读命令 -> 放行
    const blockCmd = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'rm -rf tests/holdout/a.test.js' } }),
      { projectRoot: wtDir, env: {} },
    );
    assert.equal(blockCmd.decision, 'block');
    assert.match(blockCmd.reason, /holdout-guard/);

    const blockRedirNoSpace = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'echo x >tests/holdout/x' } }),
      { projectRoot: wtDir, env: {} },
    );
    assert.equal(blockRedirNoSpace.decision, 'block', '紧贴 > 的盲测重定向必须拦截');
    assert.match(blockRedirNoSpace.reason, /holdout-guard/);

    const blockMainTouch = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'touch src/x.js' } }),
      { projectRoot: dir, env: {} },
    );
    assert.equal(blockMainTouch.decision, 'block', '主工作树主分支 touch 源码命令必须拦截');
    assert.match(blockMainTouch.reason, /worktree-gate/);

    // Codex R3 #01/#11：mkdir、cd && touch、只读 grep install、cp 到 .tmp
    const blockMkdirHoldout = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'mkdir tests/holdout/new' } }),
      { projectRoot: wtDir, env: {} },
    );
    assert.equal(blockMkdirHoldout.decision, 'block', 'mkdir tests/holdout/new 必须拦截');
    assert.match(blockMkdirHoldout.reason, /holdout-guard/);

    const blockCdTouchHoldout = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'cd tests && touch holdout/x' } }),
      { projectRoot: wtDir, env: {} },
    );
    assert.equal(blockCdTouchHoldout.decision, 'block', 'cd tests && touch holdout/x 必须跨 cd 拦截');
    assert.match(blockCdTouchHoldout.reason, /holdout-guard/);

    const blockMainMkdir = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'mkdir src/newdir' } }),
      { projectRoot: dir, env: {} },
    );
    assert.equal(blockMainMkdir.decision, 'block', '主分支 mkdir src/newdir 必须拦截');
    assert.match(blockMainMkdir.reason, /worktree-gate/);

    const allowGrepInstall = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'grep install install.mjs' } }),
      { projectRoot: dir, env: {} },
    );
    assert.equal(allowGrepInstall.decision, 'allow', '只读 grep install install.mjs 不应被误拦');

    const allowCpToTmp = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'cp README.md .tmp/task/a' } }),
      { projectRoot: dir, env: {} },
    );
    assert.equal(allowCpToTmp.decision, 'allow', 'cp 仅复制到 .tmp/ 不应把源文件误判为写目标');

    // Codex R4 #01/#02/#03/#07/#08：command 包装、通配符盲测、管道 cd 不传播、cp 读 holdout、带引号 ">" 与 chmod 600
    const blockWrapperHoldout = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'command touch tests/holdout/x' } }),
      { projectRoot: wtDir, env: {} },
    );
    assert.equal(blockWrapperHoldout.decision, 'block', 'command touch tests/holdout/x 必须拦截');

    const blockGlobHoldout = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'cd tests && rm holdout/*.js' } }),
      { projectRoot: wtDir, env: {} },
    );
    assert.equal(blockGlobHoldout.decision, 'block', 'cd tests && rm holdout/*.js 通配符删除盲测必须拦截');
    assert.match(blockGlobHoldout.reason, /holdout-guard/);

    const blockPipeCdMain = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'cd .tmp | touch src/a' } }),
      { projectRoot: dir, env: {} },
    );
    assert.equal(blockPipeCdMain.decision, 'block', '管道左侧 cd .tmp 不得传播到右侧，主分支 touch src/a 必须拦截');
    assert.match(blockPipeCdMain.reason, /worktree-gate/);

    const allowCpHoldoutToTmp = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'cp tests/holdout/a .tmp/task/a' } }),
      { projectRoot: wtDir, env: {} },
    );
    assert.equal(allowCpHoldoutToTmp.decision, 'allow', 'cp 只读拷贝 tests/holdout/a 到 .tmp/ 应放行');

    const allowQuotedRedirect = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'echo ">" README.md' } }),
      { projectRoot: dir, env: {} },
    );
    assert.equal(allowQuotedRedirect.decision, 'allow', '带引号 ">" 的纯 echo 不应被误判为重定向写盘');

    const allowChmodTmp = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'chmod 600 .tmp/a' } }),
      { projectRoot: dir, env: {} },
    );
    assert.equal(allowChmodTmp.decision, 'allow', 'chmod 600 .tmp/a 不应将权限位 600 当成主工作树路径');

    // Codex R5 收口回归：env -C、hold* 通配符、短路 cd、chmod --reference、install -d、command -v、cp + sed 分段隔离
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'env -C tests touch holdout/a' } }), { projectRoot: wtDir, env: {} }).decision,
      'block',
      'env -C tests touch holdout/a 必须拦截',
    );
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'cd tests && rm hold*/a.js' } }), { projectRoot: wtDir, env: {} }).decision,
      'block',
      'cd tests && rm hold*/a.js 必须拦截',
    );
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'false && cd .tmp; touch README.md' } }), { projectRoot: dir, env: {} }).decision,
      'block',
      '短路 cd 后主分支 touch README.md 必须拦截',
    );
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'chmod --reference=.tmp/ref tests/holdout/a .tmp/a' } }), { projectRoot: wtDir, env: {} }).decision,
      'block',
      'chmod --reference 首个路径目标指向盲测目录必须拦截',
    );
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'install -d tests/holdout/new .tmp/a' } }), { projectRoot: wtDir, env: {} }).decision,
      'block',
      'install -d 创建盲测目录必须拦截',
    );
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'cp tests/holdout/a .tmp/a && sed -i s/a/b/ .tmp/a' } }), { projectRoot: wtDir, env: {} }).decision,
      'allow',
      '前段只读拷贝盲测 + 后段仅改 .tmp 不应跨段误拦',
    );
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'command -v touch' } }), { projectRoot: dir, env: {} }).decision,
      'allow',
      '只读 command -v touch 不应误判为写盘命令',
    );
    // Codex R6 全部 4 项命令收口回归
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'env -C $PWD true; cd tests && touch holdout/a' } }), { projectRoot: wtDir, env: {} }).decision,
      'block',
      '前段 env -C 动态目录不得污染后续段，后续 cd tests && touch holdout/a 必须拦截',
    );
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'cd tests && rm [h]oldout/a.js' } }), { projectRoot: wtDir, env: {} }).decision,
      'block',
      '字符组通配符 [h]oldout/a.js 必须拦截',
    );
    fs.mkdirSync(path.join(dir, '.tmp', 'file-cd'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.tmp', 'file-cd', 'msg.txt'), 'hi\n', 'utf8');
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'cd .tmp/file-cd/msg.txt; touch README.md' } }), { projectRoot: dir, env: {} }).decision,
      'block',
      'cd 到普通文件必然失败，后续 touch README.md 必须按原主工作树拦截',
    );
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'install -d -m 755 .tmp/foo' } }), { projectRoot: dir, env: {} }).decision,
      'allow',
      'install -d -m 755 .tmp/foo 不得将权限值 755 误判为主工作树目标',
    );
    // Codex R7 剩余 3 项收口回归：POSIX 字符类、否定字符组、`--` 终结选项与 `-dm 755` 组合短选项
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'cd tests && rm [[:lower:]]oldout/a.js' } }), { projectRoot: wtDir, env: {} }).decision,
      'block',
      'POSIX 字符类 [[:lower:]]oldout/a.js 必须拦截',
    );
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'cd tests && rm [!H]oldout/a.js' } }), { projectRoot: wtDir, env: {} }).decision,
      'block',
      '否定字符组 [!H]oldout/a.js 必须拦截',
    );
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'cd tests && install -d -- -m holdout/sub other' } }), { projectRoot: wtDir, env: {} }).decision,
      'block',
      '`--` 后的 -m 是位置目录名而非权限选项，后续 holdout/sub 必须拦截',
    );
    assert.equal(
      evaluateHookStdin(JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'install -dm 755 .tmp/foo' } }), { projectRoot: dir, env: {} }).decision,
      'allow',
      '组合短选项 install -dm 755 .tmp/foo 不得将权限值 755 误判为写入路径',
    );

    const allowMainTmpRedir = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'echo ok > .tmp/task1/note.txt' } }),
      { projectRoot: dir, env: {} },
    );
    assert.equal(allowMainTmpRedir.decision, 'allow', '主分支仅写入 .tmp/ 的命令应放行');

    const allowCmd = evaluateHookStdin(
      JSON.stringify({ tool_name: 'run_command', tool_input: { CommandLine: 'cat tests/holdout/a.test.js 2>/dev/null' } }),
      { projectRoot: wtDir, env: {} },
    );
    assert.equal(allowCmd.decision, 'allow');

    // Codex R3 #04：PreToolUse 遇 git ENOENT 必须阻断而非静默放行
    const brokenHookGit = evaluateHookStdin(
      JSON.stringify({ tool_name: 'write_file', tool_input: { Path: path.join(dir, 'src', 'app.ts') } }),
      { projectRoot: dir, env: { PATH: '', Path: '' } },
    );
    assert.equal(brokenHookGit.decision, 'block', 'PreToolUse 遇 git 探测异常必须阻断');

    // 4. 特性 worktree 内的文件软链、目录软链及多跳悬空软链（aliasA -> aliasB -> tests/holdout/new.txt）-> 必须沿真实目标拦截
    const aliasToMain = path.join(wtDir, 'src', 'alias-main.ts');
    const aliasDirHoldout = path.join(wtDir, 'alias-holdout');
    const aliasHopB = path.join(wtDir, 'alias-hop-b');
    const aliasHopA = path.join(wtDir, 'alias-hop-a');
    try {
      fs.symlinkSync(path.join(dir, 'src', 'app.ts'), aliasToMain);
      const symBlock = evaluateHookStdin(
        JSON.stringify({ tool_name: 'edit_file', tool_input: { Path: aliasToMain } }),
        { projectRoot: wtDir, env: {} },
      );
      assert.equal(symBlock.decision, 'block', '特性 worktree 内的软链穿透主工作树必须拦截');
      assert.match(symBlock.reason, /worktree-gate/);

      fs.mkdirSync(path.join(wtDir, 'tests', 'holdout'), { recursive: true });
      fs.symlinkSync(path.join(wtDir, 'tests', 'holdout'), aliasDirHoldout);
      const dirSymBlock = evaluateHookStdin(
        JSON.stringify({ tool_name: 'write_file', tool_input: { Path: path.join(aliasDirHoldout, 'new-blind.test.js') } }),
        { projectRoot: wtDir, env: {} },
      );
      assert.equal(dirSymBlock.decision, 'block', '目录符号链接指向 tests/holdout 下的新文件必须拦截');
      assert.match(dirSymBlock.reason, /holdout-guard/);

      // 多跳悬空软链：alias-hop-a -> alias-hop-b -> tests/holdout/uncreated.test.js
      fs.symlinkSync(path.join(wtDir, 'tests', 'holdout', 'uncreated.test.js'), aliasHopB);
      fs.symlinkSync(aliasHopB, aliasHopA);
      const multiHopBlock = evaluateHookStdin(
        JSON.stringify({ tool_name: 'write_file', tool_input: { Path: aliasHopA } }),
        { projectRoot: wtDir, env: {} },
      );
      assert.equal(multiHopBlock.decision, 'block', '多跳悬空软链指向盲测目录必须拦截');
      assert.match(multiHopBlock.reason, /holdout-guard/);
    } catch (err) {
      if (!err || (err.code !== 'EPERM' && err.code !== 'EACCES')) throw err;
    }

    // 5. 跨平台大小写不敏感路径纯函数测试（Linux/macOS/Windows 均确定性通过）
    assert.equal(relativeInside('C:\\Repo\\Proj', 'c:\\repo\\proj\\src\\app.ts', true), 'src/app.ts');
    assert.equal(relativeInside('C:\\Repo\\Proj', 'C:\\Repo\\Proj2\\src\\app.ts', true), null);
    if (fs.existsSync(dir.toUpperCase())) {
      const winTarget = path.join(dir.toUpperCase(), 'src', 'app.ts');
      const winBlock = evaluateHookStdin(
        JSON.stringify({ tool_name: 'write_file', tool_input: { Path: winTarget } }),
        { projectRoot: dir, platform: 'win32' },
      );
      assert.equal(winBlock.decision, 'block');
    }

    // 6. 大负载 stdin（>400KB）经真实 CLI 管道读取不触发 EAGAIN
    const bigPayload = JSON.stringify({
      tool_name: 'write_file',
      tool_input: { file_path: path.join(wtDir, 'src', 'app.ts'), content: 'x'.repeat(420_000) },
    });
    const bigCli = runCli(wtDir, ['gate', '--hook-stdin'], { input: bigPayload });
    assert.equal(bigCli.status, 0, bigCli.stderr || bigCli.stdout);
    assert.equal(JSON.parse(bigCli.stdout).decision, 'allow');
  } finally {
    try { spawnSync('git', ['worktree', 'remove', '--force', wtDir], { cwd: dir }); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ctx gate：子目录坐标一致、源码删改触发卡片断链、暂存孤儿文档、错误 CHANGELOG 标题与 Git 不可用阻断', () => {
  const dir = makeGitProject('ctx-gate-r2-');
  try {
    git(dir, ['checkout', '-b', 'feat/r2']);
    const { base } = initScaffold(dir);
    // 1. 卡片引用 src/app.ts#startApp，合入后仅暂存删除 startApp -> 即使未碰 engineering-context/ 也必须触发 cards-lint
    fs.writeFileSync(
      path.join(base, 'cards', 'demo.md'),
      '# 仓库地图卡 — demo\n\n## 职责\n示例。\n\n## 业务域地图\n| 业务域 | 一句话 | 对应的需求小节 | 域卡 |\n|---|---|---|---|\n| 核心 | 启动 | 核心 | `cards/demo/核心.md` |\n\n## 确认\n2026-12-25\n',
      'utf8',
    );
    fs.mkdirSync(path.join(base, 'cards', 'demo'), { recursive: true });
    fs.writeFileSync(
      path.join(base, 'cards', 'demo', '核心.md'),
      '# 业务域卡 — demo › 核心\n\n## 职责\n启动入口。\n\n## 权威实现与对外接口\n- `src/app.ts#startApp`\n\n## 陷阱项\n- 无\n\n## 确认\n2026-12-25\n',
      'utf8',
    );
    fs.mkdirSync(path.join(dir, 'docs', 'spec'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'index.md'), '# Index\n', 'utf8');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'seed valid card and docs index']);

    // 仅改 src/app.ts 删除符号 startApp + 暂存未登记的 active 文档 + 把 CHANGELOG 标题写成错误的 `## 未发布说明`
    fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export function renamedApp() { return 1 }\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'docs', 'spec', '2026-12-25-new.md'), '---\nlifecycle: active\n---\n# New\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), '# CHANGELOG\n\n## 未发布说明\n\n- 错标题\n', 'utf8');
    git(dir, ['add', 'src/app.ts', 'docs/spec/2026-12-25-new.md', 'CHANGELOG.md']);

    // 从子目录 src/ 运行真实 CLI `ctx gate --staged --strict --json`（验证未显式传 --dir 时仍按仓库根定位卡片与索引）
    const subCli = runCli(path.join(dir, 'src'), ['gate', '--staged', '--strict', '--json']);
    assert.equal(subCli.status, 1, subCli.stderr || subCli.stdout);
    const subRes = JSON.parse(subCli.stdout);
    assert.equal(subRes.ok, false);
    assert.ok(subRes.findings.some((f) => f.rule === 'cards-lint' && f.severity === 'error'), '子目录真实 CLI 仅改源码致 cite 断链必须在 staged 下拦停');
    assert.ok(subRes.findings.some((f) => f.rule === 'doc-index' && f.severity === 'warning'), 'staged 新增未登记 active 文档必须报 doc-index');
    assert.ok(subRes.findings.some((f) => f.rule === 'changelog-check' && f.target === 'CHANGELOG.md'), '错误标题 `## 未发布说明` 必须报 changelog-check');

    // 仅暂存删除 docs/index.md 而保留 active 文档时也必须报 doc-index（Codex R3 #08）
    git(dir, ['reset', '--hard', 'HEAD']);
    fs.mkdirSync(path.join(dir, 'docs', 'spec'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'spec', '2026-12-25-keep.md'), '---\nlifecycle: active\n---\n# Keep\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'docs', 'index.md'), '# Index\n- **[Keep](spec/2026-12-25-keep.md)**\n', 'utf8');
    git(dir, ['add', 'docs']);
    git(dir, ['commit', '-m', 'add active doc and index']);
    git(dir, ['rm', 'docs/index.md']);
    const delIdx = runGate(null, { projectRoot: dir, staged: true, strict: true });
    assert.equal(delIdx.ok, false);
    assert.ok(delIdx.findings.some((f) => f.rule === 'doc-index'), '暂存删除 docs/index.md 留下孤儿 active 文档必须报 doc-index');

    // 工作区模式下错误标题 CHANGELOG 也必须报 changelog-check 且 --strict 退出 1
    git(dir, ['reset', '--hard', 'HEAD']);
    fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), '# CHANGELOG\n\n## 未发布说明\n\n- 错标题\n', 'utf8');
    const repoStrict = runCli(dir, ['gate', '--strict']);
    assert.equal(repoStrict.status, 1);
    assert.match(repoStrict.stdout, /changelog-check/);

    // 仅删除源码文件（git rm）也必须触发未更新 CHANGELOG 告警
    git(dir, ['reset', '--hard', 'HEAD']);
    git(dir, ['rm', 'src/app.ts']);
    const delSrc = runGate(null, { projectRoot: dir, staged: true });
    assert.ok(delSrc.findings.some((f) => f.rule === 'changelog-check'), '仅删除源码文件也应触发 changelog-check');

    // Git 不可用（PATH 为空导致 ENOENT）与无效 GIT_DIR 配置时均 MUST 阻断而非静默放行
    const brokenGit = runGate(null, { projectRoot: dir, staged: true, env: { PATH: '', Path: '' } });
    assert.equal(brokenGit.ok, false, 'git 不可用时 MUST 阻断，不得静默放行');
    assert.ok(brokenGit.findings.some((f) => f.severity === 'error'));

    const badGitDir = runGate(null, { projectRoot: dir, staged: true, env: { GIT_DIR: path.join(dir, 'nonexistent-git-dir') } });
    assert.equal(badGitDir.ok, false, '无效 GIT_DIR 配置 MUST 阻断，不得降级为非 Git 目录');
    assert.ok(badGitDir.findings.some((f) => f.severity === 'error'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ctx gc：cards-health 检出、归档索引第 3 列与已核销替换清单零误报、非法 --as-of 退出 2', () => {
  const dir = makeGitProject('ctx-gc-precision-');
  try {
    const { base } = initScaffold(dir);
    // 制造一条 cards-health 违规
    fs.writeFileSync(path.join(base, 'cards', 'broken.md'), '# 地图卡\n\n## 2026-12-25 违规小节\n内容\n', 'utf8');

    // index-archive.md 第 3 列指向 active 文档不应触发 activeInArchive 误报
    fs.mkdirSync(path.join(dir, 'docs', 'spec'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'index.md'), '# Index\n- **[现行](spec/active.md)**\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'docs', 'index-archive.md'),
      '| 文档 | 生命周期 | 口径去了哪 |\n|---|---|---|\n| [旧档](spec/merged.md) | merged | 已被 [现行](spec/active.md) 取代 |\n',
      'utf8',
    );
    // active.md 含 6 列已核销 ✅ 行、加粗 **删除** 行与紧随的 ### 8.3 小节，应全部零误报
    fs.writeFileSync(
      path.join(dir, 'docs', 'spec', 'active.md'),
      [
        '---',
        'lifecycle: active',
        'last_confirmed: 2026-12-25',
        '---',
        '### 8.2 替换清单',
        '| 被取代物 | 类型 | 取代者 | 处置 | 保留期限 | 核销 |',
        '|---|---|---|---|---|---|',
        '| `oldA` | 函数 | `newA` | **删除** | 原保留项 | — |',
        '| `oldB` | 函数 | `newB` | 保留 | 兼容期至 2026-01-01 | ✅ 已核销 |',
        '| `oldC` | 函数 | `newC` | 保留 | 2025-01-01 至 2027-06-01 | — |',
        '',
        '### 8.3 其他表',
        '| 被取代物 | 类型 | 取代者 | 处置 | 保留理由 |',
        '|---|---|---|---|---|',
        '| `notLedger` | 项 | `x` | 保留 | 非替换清单小节不应被扫 |',
      ].join('\n'),
      'utf8',
    );
    // merged.md 已归档，其历史替换清单不应触发 expired-ledger
    fs.writeFileSync(
      path.join(dir, 'docs', 'spec', 'merged.md'),
      [
        '---',
        'lifecycle: merged',
        '---',
        '## 替换清单',
        '| 被取代物 | 类型 | 取代者 | 处置 | 保留理由 + 到期日 |',
        '|---|---|---|---|---|',
        '| `ancient` | 函数 | `new` | 保留至 2025-01-01 | 历史已归档 |',
      ].join('\n'),
      'utf8',
    );

    const report = runGc(base, { asOf: '2026-12-25' });
    assert.ok(report.items.some((i) => i.category === 'cards-health'), '应检出 cards-health 新增违规');
    assert.equal(report.items.some((i) => i.category === 'doc-drift'), false, 'index-archive 第 3 列指路链接不得误报 doc-drift');
    assert.equal(report.items.some((i) => i.category === 'expired-ledger'), false, '已核销/删除/归档/下一小节均不得误报 expired-ledger');

    // 非法日历日期 --as-of 2026-02-30 必须退出 2
    const badDate = runCli(dir, ['gc', '--as-of', '2026-02-30']);
    assert.equal(badDate.status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
