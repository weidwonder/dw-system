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
const hasPosixSh = spawnSync('sh', ['-c', 'exit 0'], { encoding: 'utf8' }).status === 0;

function runInstaller(args) {
  return spawnSync(process.execPath, [
    installer, `--source-dir=${repoRoot}`, '--no-companions', '--no-codegraph', '--no-ctx-link', ...args,
  ], { encoding: 'utf8' });
}

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
  return r.stdout.trim();
}

function makeGitDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  git(dir, ['init', '-b', 'main']);
  git(dir, ['config', 'user.email', 't@example.com']);
  git(dir, ['config', 'user.name', 'Tester']);
  fs.writeFileSync(path.join(dir, 'README.md'), '# Demo\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), '# CHANGELOG\n\n## 未发布\n', 'utf8');
  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', 'init']);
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

test('--install-hooks 写入受管钩子并设 core.hooksPath，--dry-run 零落盘，二次运行幂等，并在真实 git commit 与 linked worktree 中生效', (t) => {
  const dir = makeGitDir('dw-hooks-on-');
  const wtDir = path.join(dir, '.worktrees', 'feat-hook');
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
    assert.match(preCommit, /--git-common-dir/, 'pre-commit 必须支持 linked worktree 查找主工作树的 cli.js');

    const hooksJson = JSON.parse(fs.readFileSync(path.join(dir, '.agents', 'hooks.json'), 'utf8'));
    assert.equal(hooksJson.managedBy, 'dw-system');
    const preToolCmd = hooksJson.hooks.PreToolUse[0].command;
    assert.match(preToolCmd, /--hook-stdin/);

    const hp = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], { cwd: dir, encoding: 'utf8' });
    assert.equal(hp.stdout.trim(), '.githooks');

    // 二次运行幂等
    const second = runInstaller([dir, '--install-hooks', '--yes', '--no-plugins']);
    assert.equal(second.status, 0, second.stderr || second.stdout);
    assert.equal(fs.readFileSync(path.join(dir, '.githooks', 'pre-commit'), 'utf8'), preCommit);

    // 真实执行 .agents/hooks.json 的 PreToolUse 命令（主分支拦截写盘）
    const hookBlock = spawnSync(preToolCmd, {
      cwd: dir,
      shell: true,
      encoding: 'utf8',
      input: JSON.stringify({ tool_name: 'write_file', tool_input: { file_path: 'src/x.js' } }),
    });
    assert.equal(hookBlock.status, 1, `主分支写盘应被 PreToolUse 拦停，stdout=${hookBlock.stdout} stderr=${hookBlock.stderr}`);
    assert.equal(JSON.parse(hookBlock.stdout).decision, 'block');

    if (!hasPosixSh) {
      t.skip('当前环境缺少 POSIX sh，跳过真实 git commit pre-commit 触发段');
      return;
    }

    // 真实 git commit 在主分支应被受管 pre-commit 拦停（反向自检）
    fs.writeFileSync(path.join(dir, 'README.md'), '# Modified on main\n', 'utf8');
    git(dir, ['add', 'README.md']);
    const blockedCommit = spawnSync('git', ['commit', '-m', 'should block on main'], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(blockedCommit.status, 0, '主分支直接 git commit 必须被受管 pre-commit 钩子拦停');
    assert.match(blockedCommit.stdout + blockedCommit.stderr, /worktree-gate/);
    git(dir, ['reset', '--hard', 'HEAD']);

    // 将 .githooks/pre-commit 入库（.agents/skills/ 已被 .gitignore 忽略），验证 linked worktree 下自动触发并经 --git-common-dir 找到主工作树 cli.js
    git(dir, ['add', '.githooks/pre-commit', '.gitignore']);
    git(dir, ['commit', '--no-verify', '-m', 'chore: track managed pre-commit hook']);

    git(dir, ['worktree', 'add', wtDir, '-b', 'feat/hook-wt']);
    assert.equal(fs.existsSync(path.join(wtDir, '.agents', 'skills')), false, 'linked worktree 不应自带 gitignored .agents/skills');
    assert.equal(fs.existsSync(path.join(wtDir, '.githooks', 'pre-commit')), true, 'linked worktree 应继承已入库的 .githooks/pre-commit');

    fs.writeFileSync(path.join(wtDir, 'README.md'), '# Clean feat change\n', 'utf8');
    git(wtDir, ['add', 'README.md']);
    const okCommit = spawnSync('git', ['commit', '-m', 'feat: clean commit in worktree'], { cwd: wtDir, encoding: 'utf8' });
    assert.equal(okCommit.status, 0, `linked worktree 正常提交应放行：${okCommit.stderr || okCommit.stdout}`);

    // 反向自检：linked worktree 中暂存 secrets/ 必须被同一个 pre-commit 拦停
    fs.mkdirSync(path.join(wtDir, 'secrets'), { recursive: true });
    fs.writeFileSync(path.join(wtDir, 'secrets', 'key.txt'), 'secret\n', 'utf8');
    git(wtDir, ['add', '-f', 'secrets/key.txt']);
    const leakCommit = spawnSync('git', ['commit', '-m', 'bad secret'], { cwd: wtDir, encoding: 'utf8' });
    assert.notEqual(leakCommit.status, 0, 'linked worktree 暂存 secrets/ 必须被 pre-commit 拦停');
    assert.match(leakCommit.stdout + leakCommit.stderr, /tmp-leak/);

    // linked worktree 下 PreToolUse 命令也应通过 --git-common-dir 正常工作：普通写盘放行 + 写盲测目录必须拦截（防止降级 allow 掩盖失效）
    const wtHookAllow = spawnSync(preToolCmd, {
      cwd: wtDir,
      shell: true,
      encoding: 'utf8',
      input: JSON.stringify({ tool_name: 'write_file', tool_input: { file_path: 'src/ok.js' } }),
    });
    assert.equal(wtHookAllow.status, 0, wtHookAllow.stderr || wtHookAllow.stdout);
    assert.equal(JSON.parse(wtHookAllow.stdout).decision, 'allow');

    const wtHookBlock = spawnSync(preToolCmd, {
      cwd: wtDir,
      shell: true,
      encoding: 'utf8',
      input: JSON.stringify({ tool_name: 'write_file', tool_input: { file_path: 'tests/holdout/secret.test.js' } }),
      env: { ...process.env, DW_ALLOW_HOLDOUT_EDIT: '' },
    });
    assert.equal(wtHookBlock.status, 1, `linked worktree 写 tests/holdout 必须被 PreToolUse 拦停，stdout=${wtHookBlock.stdout} stderr=${wtHookBlock.stderr}`);
    assert.equal(JSON.parse(wtHookBlock.stdout).decision, 'block');
    assert.match(JSON.parse(wtHookBlock.stdout).reason, /holdout-guard/);
  } finally {
    try { spawnSync('git', ['worktree', 'remove', '--force', wtDir], { cwd: dir }); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--install-hooks 遇到未受管文件、零字节文件、文件符号链接或目录符号链接绝不覆盖/穿越，且不激活 core.hooksPath', () => {
  const dir = makeGitDir('dw-hooks-unmanaged-');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-hooks-outside-'));
  const dirSym = makeGitDir('dw-hooks-dirsym-');
  try {
    fs.mkdirSync(path.join(dir, '.githooks'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.agents'), { recursive: true });
    // 零字节 pre-commit 也视为未受管
    fs.writeFileSync(path.join(dir, '.githooks', 'pre-commit'), '', 'utf8');
    fs.writeFileSync(path.join(dir, '.agents', 'hooks.json'), '{"custom": true}\n', 'utf8');

    const r = runInstaller([dir, '--install-hooks', '--yes', '--no-plugins']);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.match(r.stdout, /跳过 \.githooks\/pre-commit/);
    assert.match(r.stdout, /跳过 \.agents\/hooks\.json/);
    assert.match(r.stdout, /跳过设置 git core\.hooksPath/);
    assert.equal(fs.readFileSync(path.join(dir, '.githooks', 'pre-commit'), 'utf8'), '');
    assert.equal(fs.readFileSync(path.join(dir, '.agents', 'hooks.json'), 'utf8'), '{"custom": true}\n');
    const hp = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(hp.status, 0, '未写入受管 pre-commit 时 MUST NOT 设置 core.hooksPath');

    // 真实文件符号链接 + 目录符号链接防护（无法建软链的受限 Windows 跳过软链子段）
    const extHook = path.join(outside, 'ext-pre-commit');
    fs.writeFileSync(extHook, '#!/bin/sh\necho external\n', 'utf8');
    const extDir = path.join(outside, 'ext-hooks-dir');
    fs.mkdirSync(extDir, { recursive: true });
    try {
      fs.symlinkSync(extDir, path.join(dirSym, '.githooks'));
      fs.mkdirSync(path.join(dirSym, '.agents'), { recursive: true });
      fs.symlinkSync(extHook, path.join(dirSym, '.agents', 'hooks.json'));

      const rSym = runInstaller([dirSym, '--install-hooks', '--yes', '--no-plugins']);
      assert.equal(rSym.status, 0, rSym.stderr || rSym.stdout);
      assert.equal(fs.existsSync(path.join(extDir, 'pre-commit')), false, '绝不能穿过 .githooks 目录软链在仓外创建 pre-commit');
      assert.equal(fs.readFileSync(extHook, 'utf8'), '#!/bin/sh\necho external\n', '绝不能改写文件软链指向的仓外文件');
      const hpSym = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], { cwd: dirSym, encoding: 'utf8' });
      assert.notEqual(hpSym.status, 0);

      // Codex R3 #03 / R4 #05：.agents 目录软链与 dw-system.version 文件软链指向仓外时均必须在落盘前中止
      const dirAgentsSym = makeGitDir('dw-hooks-agents-sym-');
      const dirStampSym = makeGitDir('dw-hooks-stamp-sym-');
      const extAgents = path.join(outside, 'ext-agents');
      const extStamp = path.join(outside, 'ext-stamp.txt');
      fs.mkdirSync(path.join(extAgents, 'skills', 'dw-workflow'), { recursive: true });
      fs.writeFileSync(path.join(extAgents, 'skills', 'dw-workflow', 'keep.txt'), 'precious\n', 'utf8');
      fs.writeFileSync(extStamp, 'keep-outside-stamp\n', 'utf8');
      try {
        fs.symlinkSync(extAgents, path.join(dirAgentsSym, '.agents'));
        const rAbort = runInstaller([dirAgentsSym, '--install-hooks', '--yes', '--no-plugins']);
        assert.notEqual(rAbort.status, 0, '.agents 目录软链指向仓外时安装必须中止');
        assert.equal(fs.readFileSync(path.join(extAgents, 'skills', 'dw-workflow', 'keep.txt'), 'utf8'), 'precious\n', '中止后仓外目录不得被删除或覆盖');

        fs.mkdirSync(path.join(dirStampSym, '.agents', 'skills'), { recursive: true });
        fs.symlinkSync(extStamp, path.join(dirStampSym, '.agents', 'skills', 'dw-system.version'));
        const rStampAbort = runInstaller([dirStampSym, '--install-hooks', '--yes', '--no-plugins']);
        assert.notEqual(rStampAbort.status, 0, 'dw-system.version 为仓外软链时安装必须中止');
        assert.equal(fs.readFileSync(extStamp, 'utf8'), 'keep-outside-stamp\n', '中止后仓外版本戳目标文件不得被覆盖');
      } finally {
        fs.rmSync(dirAgentsSym, { recursive: true, force: true });
        fs.rmSync(dirStampSym, { recursive: true, force: true });
      }
    } catch (err) {
      if (!err || (err.code !== 'EPERM' && err.code !== 'EACCES')) throw err;
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
    fs.rmSync(dirSym, { recursive: true, force: true });
  }
});

test('--install-hooks 不覆盖自定义 core.hooksPath，也不使主仓或 linked worktree 下已有公共 .git/hooks/ 现役钩子失效', () => {
  const dirCustom = makeGitDir('dw-hooks-custom-path-');
  const dirNative = makeGitDir('dw-hooks-native-');
  const dirNativeWt = path.join(dirNative, '.worktrees', 'wt-native');
  const dirSub = makeGitDir('dw-hooks-subdir-');
  try {
    // 1. 已有自定义 core.hooksPath
    git(dirCustom, ['config', '--local', 'core.hooksPath', '.custom-hooks']);
    const r1 = runInstaller([dirCustom, '--install-hooks', '--yes', '--no-plugins']);
    assert.equal(r1.status, 0, r1.stderr || r1.stdout);
    assert.match(r1.stdout, /跳过设置 git core\.hooksPath/);
    assert.equal(git(dirCustom, ['config', '--local', '--get', 'core.hooksPath']), '.custom-hooks');

    // 2. .git/hooks/ 已有非 .sample 现役钩子（在主仓与 linked worktree 内都必须靠 --git-path hooks 识别并跳过设置 core.hooksPath）
    fs.writeFileSync(path.join(dirNative, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\nexit 0\n', 'utf8');
    const r2 = runInstaller([dirNative, '--install-hooks', '--yes', '--no-plugins']);
    assert.equal(r2.status, 0, r2.stderr || r2.stdout);
    assert.match(r2.stdout, /默认 \.git\/hooks\/ 已存在现役钩子/);
    const hp2 = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], { cwd: dirNative, encoding: 'utf8' });
    assert.notEqual(hp2.status, 0, '存在现役原生钩子时 MUST NOT 覆写 core.hooksPath');

    git(dirNative, ['worktree', 'add', dirNativeWt, '-b', 'feat/native-wt']);
    const r2wt = runInstaller([dirNativeWt, '--install-hooks', '--yes', '--no-plugins']);
    assert.equal(r2wt.status, 0, r2wt.stderr || r2wt.stdout);
    assert.match(r2wt.stdout, /默认 \.git\/hooks\/ 已存在现役钩子/, '在 linked worktree 中安装也必须查到公共 .git/hooks 现役钩子');
    const hp2wt = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], { cwd: dirNativeWt, encoding: 'utf8' });
    assert.notEqual(hp2wt.status, 0, 'linked worktree 中也不得覆盖共享 core.hooksPath 使公共钩子失效');

    // 3. 安装目标是仓库子目录时跳过 core.hooksPath
    const sub = path.join(dirSub, 'packages', 'app');
    fs.mkdirSync(sub, { recursive: true });
    const r3 = runInstaller([sub, '--install-hooks', '--yes', '--no-plugins']);
    assert.equal(r3.status, 0, r3.stderr || r3.stdout);
    assert.match(r3.stdout, /安装目标不是 Git 工作树根目录/);
    const hp3 = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], { cwd: dirSub, encoding: 'utf8' });
    assert.notEqual(hp3.status, 0);
  } finally {
    try { spawnSync('git', ['worktree', 'remove', '--force', dirNativeWt], { cwd: dirNative }); } catch {}
    fs.rmSync(dirCustom, { recursive: true, force: true });
    fs.rmSync(dirNative, { recursive: true, force: true });
    fs.rmSync(dirSub, { recursive: true, force: true });
  }
});

test('--global 与 --install-hooks 互斥，报错且退出非零', () => {
  const r = runInstaller(['--global', '--install-hooks', '--dry-run']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /--install-hooks 只对项目级安装有意义/);
});
