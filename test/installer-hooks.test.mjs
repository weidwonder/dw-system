// install.mjs --install-hooks 契约测试（FR-005）。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const installer = path.join(repoRoot, 'install.mjs');

function runInstaller(args) {
  return spawnSync(process.execPath, [
    installer, `--source-dir=${repoRoot}`, '--no-companions', '--no-codegraph', '--no-ctx-link', ...args,
  ], { encoding: 'utf8' });
}

function makeGitDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const r = spawnSync('git', ['init', '-b', 'main'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  spawnSync('git', ['config', 'user.email', 't@example.com'], { cwd: dir });
  spawnSync('git', ['config', 'user.name', 'Tester'], { cwd: dir });
  return dir;
}

test('默认不传 --install-hooks 时不创建 .githooks 或 .agents/hooks.json', () => {
  const dir = makeGitDir('dw-hooks-default-');
  try {
    const r = runInstaller([dir, '--yes', '--no-plugins']);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.equal(fs.existsSync(path.join(dir, '.githooks', 'pre-commit')), false);
    assert.equal(fs.existsSync(path.join(dir, '.agents', 'hooks.json')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--install-hooks 写入受管钩子并设 core.hooksPath，--dry-run 零落盘，二次运行幂等', () => {
  const dir = makeGitDir('dw-hooks-on-');
  try {
    const dry = runInstaller([dir, '--install-hooks', '--dry-run', '--no-plugins']);
    assert.equal(dry.status, 0, dry.stderr || dry.stdout);
    assert.match(dry.stdout, /--install-hooks/);
    assert.equal(fs.existsSync(path.join(dir, '.githooks', 'pre-commit')), false, '--dry-run 不得落盘');
    assert.equal(fs.existsSync(path.join(dir, '.agents', 'hooks.json')), false, '--dry-run 不得落盘');

    const first = runInstaller([dir, '--install-hooks', '--yes', '--no-plugins']);
    assert.equal(first.status, 0, first.stderr || first.stdout);
    const preCommit = fs.readFileSync(path.join(dir, '.githooks', 'pre-commit'), 'utf8');
    assert.match(preCommit, /# dw-system:hook:managed/);
    assert.match(preCommit, /gate --staged/);
    const hooksJson = JSON.parse(fs.readFileSync(path.join(dir, '.agents', 'hooks.json'), 'utf8'));
    assert.equal(hooksJson.managedBy, 'dw-system');
    assert.match(hooksJson.hooks.PreToolUse[0].command, /gate --hook-stdin/);

    const hp = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], { cwd: dir, encoding: 'utf8' });
    assert.equal(hp.stdout.trim(), '.githooks');

    // 二次运行幂等
    const second = runInstaller([dir, '--install-hooks', '--yes', '--no-plugins']);
    assert.equal(second.status, 0, second.stderr || second.stdout);
    assert.equal(fs.readFileSync(path.join(dir, '.githooks', 'pre-commit'), 'utf8'), preCommit);

    // 真实执行生成的 pre-commit 钩子（必须优先走项目本地 6.0 cli.js，而非全局旧版 ctx）
    const hookRun = spawnSync('sh', [path.join(dir, '.githooks', 'pre-commit')], { cwd: dir, encoding: 'utf8' });
    assert.equal(hookRun.status, 0, hookRun.stderr || hookRun.stdout);
    assert.match(hookRun.stdout, /ctx gate/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--install-hooks 绝不覆盖用户自写 pre-commit、.agents/hooks.json 与自定义 core.hooksPath', () => {
  const dir = makeGitDir('dw-hooks-preserve-');
  try {
    fs.mkdirSync(path.join(dir, '.githooks'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.agents'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.githooks', 'pre-commit'), '#!/bin/sh\necho custom-user-hook\n', 'utf8');
    fs.writeFileSync(path.join(dir, '.agents', 'hooks.json'), '{"custom": true}\n', 'utf8');
    spawnSync('git', ['config', '--local', 'core.hooksPath', '.custom-hooks'], { cwd: dir });

    const r = runInstaller([dir, '--install-hooks', '--yes', '--no-plugins']);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.match(r.stdout, /跳过 \.githooks\/pre-commit/);
    assert.match(r.stdout, /跳过 \.agents\/hooks\.json/);
    assert.match(r.stdout, /跳过设置 git core\.hooksPath/);
    assert.equal(fs.readFileSync(path.join(dir, '.githooks', 'pre-commit'), 'utf8'), '#!/bin/sh\necho custom-user-hook\n');
    assert.equal(fs.readFileSync(path.join(dir, '.agents', 'hooks.json'), 'utf8'), '{"custom": true}\n');
    const hp = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], { cwd: dir, encoding: 'utf8' });
    assert.equal(hp.stdout.trim(), '.custom-hooks');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--global 与 --install-hooks 互斥，报错且退出非零', () => {
  const r = runInstaller(['--global', '--install-hooks', '--dry-run']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /--install-hooks 只对项目级安装有意义/);
});
