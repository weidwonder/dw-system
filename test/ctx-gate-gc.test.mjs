// ctx gate 与 ctx gc 的契约测试 + 反向自检（FR-004, FR-006, FR-007）。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { initScaffold } from '../dw-system/skills/dw-code-facts/scripts/ctx/src/commands.js';
import { evaluateHookStdin, runGate } from '../dw-system/skills/dw-code-facts/scripts/ctx/src/gate.js';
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
