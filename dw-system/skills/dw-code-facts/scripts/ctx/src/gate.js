// gate.js — `ctx gate`：零依赖确定性机械闸（跨平台）
//
// 把可机械判定的开发纪律下沉为毫秒级离线校验：
//   worktree-gate   主工作树主分支禁直改源码（未跟踪的 .tmp/<任务名>/ 除外）
//   holdout-guard   tests/holdout/（或 test/holdout/）只读盲测目录禁擅改（除非 DW_ALLOW_HOLDOUT_EDIT=1）
//   tmp-leak        .tmp/ 或 **/secrets/（不含 secrets.example/）禁止存在或留在 Git 索引中
//   changelog-check 仓库根 CHANGELOG.md 须含完整 `## 未发布` 标题；--staged 含源码改动时提示补条目
//   entry-hygiene   AGENTS.md / GEMINI.md / CLAUDE.md 禁止残留硬编码本机绝对路径
//   cards-lint      复用 lint-cards 拦截新增卡片违规（--staged 单次 checkout-index 快照，不混入未暂存工作树）
//   doc-index       docs/spec|plan|report 中 lifecycle: active 未在 docs/index.md 登记的孤儿文档提示
//   file-budget     单源码文件超行数阈值警戒（默认 1500 行，仅 warning，不误杀既有存量）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { BaselineError, compareWithBaseline } from './lint.js';
import {
  SOURCE_DIRS,
  SOURCE_EXT_RE,
  TEST_FILE_RE,
  countTextLines,
  extractMarkdownDocLinks,
  parseFrontmatter,
  posix,
  resolveProjectRoot,
  scanHardcodedPathsInText,
  walkFiles,
} from './audit-common.js';

const HOLDOUT_RE = /(?:^|\/)tests?\/holdout(?:\/|$)/i;
const HOLDOUT_CMD_RE = /(?:^|[\s"'/\\>=:])tests?[\\/]holdout(?:$|[\s"'/\\;|&])/i;
// 精确匹配整段 `.tmp` 或 `secrets` 目录，不误伤 `secrets.example`，也不给 `secrets.example/secrets/...` 留绕过通道
const SECRET_LEAK_RE = /(?:^|\/)(?:\.tmp|secrets)(?:\/|$)/i;
const CHANGELOG_UNRELEASED_RE = /^##[ \t]+未发布[ \t]*$/m;
const READONLY_TOOLS = new Set([
  'read_file', 'read', 'view_file', 'view_file_outline', 'view_code_item',
  'grep', 'grep_search', 'glob', 'find_by_name', 'list_dir', 'ls', 'search',
]);
const WRITE_VERBS_ALL_ARGS = new Set(['mkdir', 'touch', 'rm', 'unlink', 'truncate', 'tee', 'mv', 'rmdir']);
const WRITE_VERBS_SKIP_FIRST_ARG = new Set(['chmod', 'chown']);
const WRITE_VERBS_DEST_ONLY = new Set(['cp', 'install']);
const COMMAND_WRAPPERS = new Set(['env', 'sudo', 'command', 'builtin', 'exec', 'nohup', 'time']);
const GIT_MUTATING_SUBS = new Set(['rm', 'mv', 'checkout', 'restore', 'apply']);
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

function buildExecEnv(env) {
  return env === process.env ? process.env : { ...process.env, ...env };
}

function gitRaw(cwd, args, env = process.env) {
  const execEnv = buildExecEnv(env);
  const r = spawnSync('git', args, {
    cwd,
    env: execEnv,
    encoding: 'utf8',
    maxBuffer: GIT_MAX_BUFFER,
    windowsHide: true,
  });
  return {
    ok: r.status === 0 && !r.error,
    status: r.status,
    stdout: r.stdout || '',
    stderr: (r.stderr || '').trim(),
    error: r.error ? (r.error.code || r.error.message) : null,
  };
}

function realOrResolve(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/**
 * 向上查找磁盘上最近已存在节点的**词法路径**（不提前 realpath），
 * 以便调用方用词法祖先切出剩余路径后再拼到真实祖先，防止目录符号链接被相对路径折回原名。
 */
function nearestExistingLexical(targetPath) {
  let cur = path.resolve(targetPath);
  for (let i = 0; i < 64; i++) {
    try {
      fs.lstatSync(cur);
      return cur;
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return null;
      cur = parent;
    }
  }
  return null;
}

function nearestExistingDir(targetPath) {
  let cur = path.resolve(targetPath);
  for (let i = 0; i < 64; i++) {
    try {
      const st = fs.lstatSync(cur);
      if (st.isDirectory()) return cur;
      if (st.isSymbolicLink()) {
        try {
          if (fs.statSync(cur).isDirectory()) return fs.realpathSync(cur);
        } catch {
          return path.dirname(cur);
        }
      }
      return path.dirname(cur);
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return null;
      cur = parent;
    }
  }
  return null;
}

/** 向上检测是否存在 `.git` 文件或目录，用来区分“真不在仓库内”与“仓库元数据损坏/无效 GIT_DIR”。 */
function hasGitMarkerUpward(dir) {
  let cur = path.resolve(dir);
  for (let i = 0; i < 64; i++) {
    try {
      fs.lstatSync(path.join(cur, '.git'));
      return true;
    } catch {}
    const parent = path.dirname(cur);
    if (parent === cur) return false;
    cur = parent;
  }
  return false;
}

/**
 * 探测目录所属 Git 工作树上下文；显式区分：
 * - `git`：处于合法 Git 工作树
 * - `not-git`：确认不在 Git 仓库内（且无显式 GIT_DIR/GIT_WORK_TREE 与祖先 .git 元数据）
 * - `error`：git 命令不可用、权限失败、无效 GIT_DIR 或仓库损坏（绝不静默放行）
 */
function getGitContext(dir, env = process.env) {
  if (!dir || !fs.existsSync(dir)) return { status: 'not-git' };
  const execEnv = buildExecEnv(env);
  const inside = gitRaw(dir, ['rev-parse', '--is-inside-work-tree'], env);
  if (inside.error) {
    return { status: 'error', error: `无法执行 git（${inside.error}）` };
  }
  if (!inside.ok) {
    const hasExplicitGitEnv = Boolean(execEnv.GIT_DIR || execEnv.GIT_WORK_TREE);
    if (/not a git repository/i.test(inside.stderr) && !hasExplicitGitEnv && !hasGitMarkerUpward(dir)) {
      return { status: 'not-git' };
    }
    return { status: 'error', error: inside.stderr || `git rev-parse 退出码 ${inside.status}` };
  }
  if (inside.stdout.trim() !== 'true') return { status: 'not-git' };

  const topRes = gitRaw(dir, ['rev-parse', '--show-toplevel'], env);
  if (!topRes.ok || !topRes.stdout.trim()) {
    return { status: 'error', error: topRes.error || topRes.stderr || '无法解析 Git 工作树根' };
  }
  const topLevel = realOrResolve(topRes.stdout.trim());

  // 优先 symbolic-ref：在刚 git init 的 unborn HEAD 上也能正确读出 main/master
  const symHead = gitRaw(topLevel, ['symbolic-ref', '--quiet', '--short', 'HEAD'], env);
  let branch = symHead.ok ? symHead.stdout.trim() : null;
  if (!branch) {
    const revHead = gitRaw(topLevel, ['rev-parse', '--abbrev-ref', 'HEAD'], env);
    branch = revHead.ok ? revHead.stdout.trim() : null;
  }

  const gitDirRes = gitRaw(topLevel, ['rev-parse', '--git-dir'], env);
  const commonDirRes = gitRaw(topLevel, ['rev-parse', '--git-common-dir'], env);
  let isMainWorktree = true;
  if (gitDirRes.ok && commonDirRes.ok) {
    const absGit = realOrResolve(path.resolve(topLevel, gitDirRes.stdout.trim()));
    const absCommon = realOrResolve(path.resolve(topLevel, commonDirRes.stdout.trim()));
    isMainWorktree = posix(absGit).toLowerCase() === posix(absCommon).toLowerCase();
  }

  let defaultBranch = null;
  const symRemote = gitRaw(topLevel, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], env);
  if (symRemote.ok && symRemote.stdout.trim().includes('/')) {
    defaultBranch = symRemote.stdout.trim().split('/').slice(1).join('/');
  }

  const isDefaultBranch = Boolean(
    branch && (branch === 'main' || branch === 'master' || (defaultBranch && branch === defaultBranch)),
  );
  return { status: 'git', branch, topLevel, isMainWorktree, isDefaultBranch };
}

/**
 * 解析 `git status --porcelain=v1 -z -uall`（恒在 repoRoot 执行，坐标统一相对仓库根）。
 */
function readPorcelainZ(repoRoot, env) {
  const res = gitRaw(repoRoot, ['status', '--porcelain=v1', '-z', '-uall'], env);
  if (!res.ok) return { ok: false, error: res.error || res.stderr || 'git status 执行失败', entries: [] };
  const tokens = res.stdout.split('\0');
  const entries = [];
  for (let i = 0; i < tokens.length; i++) {
    const rec = tokens[i];
    if (!rec || rec.length < 4) continue;
    const xy = rec.slice(0, 2);
    const dest = posix(rec.slice(3));
    const paths = [dest];
    if (xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C') {
      const orig = tokens[i + 1];
      if (orig) {
        paths.push(posix(orig));
        i += 1;
      }
    }
    entries.push({ xy, path: dest, paths, untracked: xy === '??' });
  }
  return { ok: true, entries };
}

/**
 * 解析 `git diff --cached --name-status -z`（恒在 repoRoot 执行，坐标统一相对仓库根）。
 */
function readStagedZ(repoRoot, env) {
  const res = gitRaw(repoRoot, ['diff', '--cached', '--name-status', '-z'], env);
  if (!res.ok) return { ok: false, error: res.error || res.stderr || 'git diff --cached 执行失败', entries: [] };
  const tokens = res.stdout.split('\0');
  const entries = [];
  for (let i = 0; i < tokens.length; i++) {
    const status = tokens[i];
    if (!status) continue;
    const code = status[0];
    if (code === 'R' || code === 'C') {
      const fromPath = tokens[i + 1];
      const toPath = tokens[i + 2];
      i += 2;
      if (fromPath && toPath) {
        entries.push({ code, path: posix(toPath), fromPath: posix(fromPath), paths: [posix(fromPath), posix(toPath)] });
      }
    } else {
      const p = tokens[i + 1];
      i += 1;
      if (p) entries.push({ code, path: posix(p), fromPath: null, paths: [posix(p)] });
    }
  }
  return { ok: true, entries };
}

function readIndexFilesZ(repoRoot, env) {
  const res = gitRaw(repoRoot, ['ls-files', '-z'], env);
  if (!res.ok) return { ok: false, error: res.error || res.stderr || 'git ls-files 执行失败', files: [] };
  const files = res.stdout.split('\0').filter(Boolean).map(posix);
  return { ok: true, files };
}

function readStagedBlob(repoRoot, relPath, env) {
  const res = gitRaw(repoRoot, ['show', `:${posix(relPath)}`], env);
  if (!res.ok) {
    return { ok: false, content: null, error: res.error || res.stderr || `无法读取暂存对象 :${relPath}` };
  }
  return { ok: true, content: res.stdout, error: null };
}

function isTmpPath(rel) {
  return /(?:^|\/)\.tmp(?:\/|$)/.test(posix(rel));
}

function isSecretLeakPath(rel) {
  return SECRET_LEAK_RE.test(posix(rel));
}

function scanEntryHardcodedPaths(projectRoot, stagedMap) {
  const hits = [];
  for (const name of ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md']) {
    let text = null;
    if (stagedMap) {
      if (!stagedMap.has(name)) continue;
      text = stagedMap.get(name);
    } else {
      const abs = path.join(projectRoot, name);
      if (!fs.existsSync(abs)) continue;
      try { text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    }
    if (text) hits.push(...scanHardcodedPathsInText(name, text));
  }
  return hits;
}

function scanOrphanActiveDocs(rootDir, { treatMissingIndexAsEmpty = false } = {}) {
  const docsDir = path.join(rootDir, 'docs');
  if (!fs.existsSync(docsDir)) return [];
  const idxPath = path.join(docsDir, 'index.md');
  let idxLinks;
  if (fs.existsSync(idxPath)) {
    idxLinks = extractMarkdownDocLinks(fs.readFileSync(idxPath, 'utf8'));
  } else if (treatMissingIndexAsEmpty) {
    idxLinks = new Set();
  } else {
    return [];
  }

  const orphans = [];
  for (const sub of ['spec', 'plan', 'report']) {
    const files = walkFiles(path.join(docsDir, sub), (p) => p.endsWith('.md'));
    for (const p of files) {
      let head;
      try { head = fs.readFileSync(p, 'utf8').slice(0, 800); } catch { continue; }
      const fm = parseFrontmatter(head);
      if (!fm || fm.lifecycle !== 'active') continue;
      const rel = posix(path.relative(docsDir, p));
      if (!idxLinks.has(rel)) orphans.push(`docs/${rel}`);
    }
  }
  return orphans;
}

function scanOversizedFiles(projectRoot, fileBudget) {
  const found = [];
  for (const d of SOURCE_DIRS) {
    const files = walkFiles(
      path.join(projectRoot, d),
      (p) => SOURCE_EXT_RE.test(p) && !TEST_FILE_RE.test(posix(path.relative(projectRoot, p))),
    );
    for (const p of files) {
      const rel = posix(path.relative(projectRoot, p));
      let text;
      try { text = fs.readFileSync(p, 'utf8'); } catch { continue; }
      const lines = countTextLines(text);
      if (lines > fileBudget) found.push({ rel, lines });
    }
  }
  found.sort((a, b) => b.lines - a.lines);
  return found;
}

/**
 * 用单次 `git checkout-index --all --force --ignore-skip-worktree-bits --prefix=<snapRoot>/` 导出完整暂存快照，
 * 包含 sparse-checkout 下标记 skip-worktree 的索引项，消除 O(N) 子进程风暴并原生兼容二进制/目录结构。
 */
function withStagedSnapshot(repoRoot, env, fn) {
  const snapRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-gate-snap-'));
  const prefix = `${posix(snapRoot)}/`;
  try {
    const co = gitRaw(repoRoot, ['checkout-index', '--all', '--force', '--ignore-skip-worktree-bits', `--prefix=${prefix}`], env);
    if (!co.ok) {
      return { ok: false, error: co.error || co.stderr || 'git checkout-index 导出暂存快照失败' };
    }
    fn(snapRoot);
    return { ok: true, error: null };
  } finally {
    fs.rmSync(snapRoot, { recursive: true, force: true });
  }
}

/**
 * 运行仓库级或暂存区确定性机械闸。
 * @returns {{ok:boolean, mode:string, branch:string|null, errorCount:number, warningCount:number, findings:Array}}
 */
export function runGate(ctxDir, opts = {}) {
  const {
    staged = false,
    strict = false,
    fileBudget = 1500,
    projectRoot: explicitRoot = null,
    env = process.env,
  } = opts;
  const requestedRoot = resolveProjectRoot(ctxDir, explicitRoot);
  const findings = [];
  const push = (rule, severity, target, message) => findings.push({ rule, severity, target, message });

  const gitCtx = getGitContext(requestedRoot, env);
  // 处于 Git 仓库且未显式传 --dir 时，统一以 Git 工作树根作为项目根与 engineering-context 落点，支持从任意子目录运行 `ctx gate`
  const effectiveRoot = gitCtx.status === 'git' ? gitCtx.topLevel : requestedRoot;
  const effectiveCtxDir = ctxDir ? path.resolve(ctxDir) : path.join(effectiveRoot, 'engineering-context');
  const allowHoldout = env.DW_ALLOW_HOLDOUT_EDIT === '1';

  let stagedEntries = [];
  let indexFiles = [];
  let stagedEntryMap = null;

  if (gitCtx.status === 'error') {
    push('worktree-gate', 'error', requestedRoot, `Git 环境探测异常（${gitCtx.error}），拒绝静默放行`);
  } else if (gitCtx.status === 'git') {
    const repoRoot = gitCtx.topLevel;
    const idxRes = readIndexFilesZ(repoRoot, env);
    if (!idxRes.ok) {
      push('tmp-leak', 'error', repoRoot, `无法读取 Git 索引文件列表（${idxRes.error}），拒绝静默放行`);
    } else {
      indexFiles = idxRes.files;
    }

    let changedPaths = [];
    if (staged) {
      const stRes = readStagedZ(repoRoot, env);
      if (!stRes.ok) {
        push('worktree-gate', 'error', repoRoot, `无法读取暂存区变更（${stRes.error}），拒绝静默放行`);
      } else {
        stagedEntries = stRes.entries;
        changedPaths = stagedEntries.flatMap((e) => e.paths);
      }
    } else {
      const poRes = readPorcelainZ(repoRoot, env);
      if (!poRes.ok) {
        push('worktree-gate', 'error', repoRoot, `无法读取工作区状态（${poRes.error}），拒绝静默放行`);
      } else {
        changedPaths = poRes.entries.flatMap((e) => e.paths);
        // 1. worktree-gate（工作区模式：允许未跟踪 .tmp/）
        if (gitCtx.isMainWorktree && gitCtx.isDefaultBranch) {
          const violations = poRes.entries
            .filter((e) => !(e.untracked && isTmpPath(e.path)))
            .map((e) => e.path);
          if (violations.length > 0) {
            push(
              'worktree-gate',
              'error',
              gitCtx.branch,
              `主工作树主分支「${gitCtx.branch}」存在 ${violations.length} 处改动（首个：${violations[0]}）；请先建独立 worktree 再落盘`,
            );
          }
        }
      }
    }

    // 1b. worktree-gate（暂存模式：任意暂存均禁提交至主工作树主分支）
    if (staged && gitCtx.isMainWorktree && gitCtx.isDefaultBranch && stagedEntries.length > 0) {
      push(
        'worktree-gate',
        'error',
        gitCtx.branch,
        `主工作树主分支「${gitCtx.branch}」存在 ${stagedEntries.length} 处暂存改动（首个：${stagedEntries[0].path}）；请先建独立 worktree 再提交`,
      );
    }

    // 2. holdout-guard: tests/holdout/ 未授权禁止修改、删除或重命名（源/目标双查）
    if (!allowHoldout) {
      const reported = new Set();
      for (const f of changedPaths) {
        if (HOLDOUT_RE.test(f) && !reported.has(f)) {
          reported.add(f);
          push(
            'holdout-guard',
            'error',
            f,
            '禁止在编码期修改、删除或移动只读盲测目录 tests/holdout/；确需变更请经拍板人确认后设置 DW_ALLOW_HOLDOUT_EDIT=1',
          );
        }
      }
    }

    // 3. tmp-leak: 以当前索引内容为准（git rm 清理误入库文件时索引已不含它，合法清理放行）
    const leakSet = new Set(indexFiles);
    if (staged) {
      for (const e of stagedEntries) {
        if (e.code !== 'D') leakSet.add(e.path);
      }
    }
    for (const f of leakSet) {
      if (isSecretLeakPath(f)) {
        push(
          'tmp-leak',
          'error',
          f,
          '临时目录 .tmp/ 或真实凭证目录 secrets/ 不得被 Git 跟踪或暂存，请执行 git rm --cached 移出并写入 .gitignore',
        );
      }
    }

    // 4. staged 模式只检验实际待提交的暂存内容
    if (staged) {
      const liveStaged = stagedEntries.filter((e) => e.code !== 'D');
      // 源码变更判断包含删除与重命名源/目标路径，防止仅删源码文件绕过 CHANGELOG 提示
      const hasSourceChange = stagedEntries.some((e) =>
        e.paths.some((p) => SOURCE_EXT_RE.test(p) && !TEST_FILE_RE.test(p)),
      );
      const touchedChangelog = liveStaged.some((e) => e.path === 'CHANGELOG.md');
      if (hasSourceChange && !touchedChangelog) {
        push(
          'changelog-check',
          'warning',
          'CHANGELOG.md',
          '本次暂存含源码变更但未更新 CHANGELOG.md，合并前须在「## 未发布」下补写至少一条变更条目',
        );
      }
      if (touchedChangelog) {
        const clBlob = readStagedBlob(repoRoot, 'CHANGELOG.md', env);
        if (!clBlob.ok) {
          push('changelog-check', 'error', 'CHANGELOG.md', `读取暂存 CHANGELOG.md 失败（${clBlob.error}）`);
        } else if (!CHANGELOG_UNRELEASED_RE.test(clBlob.content)) {
          push('changelog-check', 'warning', 'CHANGELOG.md', '暂存的 CHANGELOG.md 缺少完整「## 未发布」小节标题');
        }
      }

      stagedEntryMap = new Map();
      for (const e of liveStaged) {
        if (e.path === 'AGENTS.md' || e.path === 'GEMINI.md' || e.path === 'CLAUDE.md') {
          const entryBlob = readStagedBlob(repoRoot, e.path, env);
          if (!entryBlob.ok) {
            push('entry-hygiene', 'error', e.path, `读取暂存入口文件失败（${entryBlob.error}）`);
          } else {
            stagedEntryMap.set(e.path, entryBlob.content);
          }
        }
      }

      // 暂存模式下的 oversized file 检查：只检本次暂存的新增/修改源码文件
      if (fileBudget > 0) {
        for (const e of liveStaged) {
          if (!SOURCE_EXT_RE.test(e.path) || TEST_FILE_RE.test(e.path)) continue;
          const blob = readStagedBlob(repoRoot, e.path, env);
          if (!blob.ok) {
            push('file-budget', 'error', e.path, `读取暂存源码文件失败（${blob.error}）`);
            continue;
          }
          const lines = countTextLines(blob.content);
          if (lines > fileBudget) {
            push('file-budget', 'warning', e.path, `暂存源码文件超过 ${fileBudget} 行上限（${lines} 行），建议按边界拆分`);
          }
        }
      }

      // 暂存快照检查：单次 checkout-index 核验卡片体检（含源码改删致 cite 断链）与 docs/ 索引孤儿（含删除 docs/index.md）
      const ctxRel = posix(path.relative(repoRoot, realOrResolve(effectiveCtxDir)));
      const hasIndexCtx = Boolean(ctxRel && !ctxRel.startsWith('..') && indexFiles.some((f) => f.startsWith(`${ctxRel}/`)));
      const deletedDocsIndex = stagedEntries.some((e) => e.paths.includes('docs/index.md') && (e.code === 'D' || e.code === 'R'));
      const hasIndexDocsIdx = indexFiles.includes('docs/index.md');
      const touchedDocs = stagedEntries.some((e) => e.paths.some((p) => p.startsWith('docs/')));
      const needCardsSnap = hasIndexCtx && stagedEntries.length > 0;
      const needDocsSnap = touchedDocs && (hasIndexDocsIdx || deletedDocsIndex);

      if (needCardsSnap || needDocsSnap) {
        const snapRes = withStagedSnapshot(repoRoot, env, (snapRoot) => {
          if (needCardsSnap) {
            const snapCtxDir = path.join(snapRoot, ...ctxRel.split('/'));
            if (!fs.existsSync(snapCtxDir)) {
              push('cards-lint', 'error', ctxRel, `暂存快照中缺少预期的卡片目录 ${ctxRel}，拒绝静默跳过卡片体检`);
            } else {
              try {
                const lintRes = compareWithBaseline(snapCtxDir);
                for (const v of lintRes.fresh) {
                  push('cards-lint', 'error', v, `暂存态卡片体检新增违规：${v}（运行 ctx lint-cards 查看修复说明）`);
                }
              } catch (err) {
                if (err instanceof BaselineError) {
                  push('cards-lint', 'error', `${ctxRel}/cards-lint-baseline.json`, `卡片体检基线损坏：${err.message}`);
                } else {
                  push('cards-lint', 'error', ctxRel, `暂存态卡片体检异常：${err && err.message ? err.message : err}`);
                }
              }
            }
          }
          if (needDocsSnap) {
            const stagedOrphans = scanOrphanActiveDocs(snapRoot, { treatMissingIndexAsEmpty: deletedDocsIndex });
            if (stagedOrphans.length > 0) {
              push(
                'doc-index',
                'warning',
                stagedOrphans[0],
                `暂存态存在 ${stagedOrphans.length} 篇 lifecycle: active 文档未在 docs/index.md 中登记（首个：${stagedOrphans[0]}）`,
              );
            }
          }
        });
        if (!snapRes.ok) {
          push('cards-lint', 'error', repoRoot, `暂存快照校验失败（${snapRes.error}），拒绝静默放行`);
        }
      }
    }
  }

  // 非 staged（全工作区）检查
  if (!staged) {
    const clPath = path.join(effectiveRoot, 'CHANGELOG.md');
    if (fs.existsSync(clPath)) {
      const clText = fs.readFileSync(clPath, 'utf8');
      if (!CHANGELOG_UNRELEASED_RE.test(clText)) {
        push('changelog-check', 'warning', 'CHANGELOG.md', 'CHANGELOG.md 缺少完整「## 未发布」小节标题');
      }
    }

    if (effectiveCtxDir && fs.existsSync(effectiveCtxDir)) {
      try {
        const lintRes = compareWithBaseline(effectiveCtxDir);
        for (const v of lintRes.fresh) {
          push('cards-lint', 'error', v, `卡片体检新增违规：${v}（运行 ctx lint-cards 查看修复说明）`);
        }
      } catch (err) {
        if (err instanceof BaselineError) {
          push('cards-lint', 'error', 'engineering-context/cards-lint-baseline.json', `卡片体检基线损坏：${err.message}`);
        } else {
          throw err;
        }
      }
    }

    const orphans = scanOrphanActiveDocs(effectiveRoot);
    if (orphans.length > 0) {
      push(
        'doc-index',
        'warning',
        orphans[0],
        `存在 ${orphans.length} 篇 lifecycle: active 文档未在 docs/index.md 中登记（首个：${orphans[0]}）`,
      );
    }

    if (fileBudget > 0) {
      const big = scanOversizedFiles(effectiveRoot, fileBudget);
      if (big.length > 0) {
        push(
          'file-budget',
          'warning',
          big[0].rel,
          `${big.length} 个源码文件超过 ${fileBudget} 行上限（最大：${big[0].rel}，${big[0].lines} 行），建议按边界拆分`,
        );
      }
    }
  }

  // entry-hygiene（工作区扫全部入口文件；staged 模式只扫本次暂存的入口文件）
  for (const hit of scanEntryHardcodedPaths(effectiveRoot, stagedEntryMap)) {
    push(
      'entry-hygiene',
      'warning',
      hit.target,
      `入口文件含硬编码本机绝对路径「${hit.pathFound}」，跨机/跨环境会失效，请改为相对路径或变量引用`,
    );
  }

  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const ok = errorCount === 0 && (!strict || warningCount === 0);

  return {
    ok,
    mode: staged ? 'staged' : 'repo',
    branch: gitCtx.status === 'git' ? gitCtx.branch : null,
    errorCount,
    warningCount,
    findings,
  };
}

/** 从主流 Harness PreToolUse JSON 负载里提取工具名、目标写入路径与命令文本。 */
function extractHookTarget(payload) {
  if (!payload || typeof payload !== 'object') return { toolName: '', paths: [], command: '' };
  const toolName = String(payload.tool_name || payload.tool || payload.name || '').trim();
  const input = (payload.tool_input && typeof payload.tool_input === 'object')
    ? payload.tool_input
    : (payload.input && typeof payload.input === 'object' ? payload.input : payload);

  const candidates = [];
  for (const key of ['path', 'Path', 'file_path', 'filePath', 'TargetFile', 'target_file', 'AbsolutePath']) {
    if (typeof input[key] === 'string' && input[key].trim()) candidates.push(input[key].trim());
  }
  if (Array.isArray(input.paths)) {
    for (const p of input.paths) if (typeof p === 'string' && p.trim()) candidates.push(p.trim());
  }
  let command = '';
  for (const ck of ['command', 'CommandLine', 'cmd']) {
    if (typeof input[ck] === 'string' && input[ck].trim()) { command = input[ck].trim(); break; }
  }
  return { toolName, paths: candidates, command };
}

/** 跨平台判断 absTarget 是否在 rootDir 内并返回正斜杠相对路径；纯字符串/路径比较，供三平台单测复用。 */
export function relativeInside(rootDir, absTarget, caseInsensitive = false) {
  const normRoot = posix(rootDir).replace(/\/+$/, '');
  const normTarget = posix(absTarget);
  const cmpRoot = caseInsensitive ? normRoot.toLowerCase() : normRoot;
  const cmpTarget = caseInsensitive ? normTarget.toLowerCase() : normTarget;
  if (cmpTarget === cmpRoot) return '';
  if (cmpTarget.startsWith(`${cmpRoot}/`)) return normTarget.slice(normRoot.length + 1);
  return null;
}

/**
 * 递归解析目标路径的词法位置与多跳符号链接真实落点（含多跳悬空软链与目录软链下的新文件），
 * 每次取最近已存在词法祖先切出剩余路径再拼到下一跳目标，带循环检测防无限展开。
 */
function expandTargetWithSymlink(absTarget) {
  const results = [];
  const seen = new Set();
  let cycleDetected = false;
  let unresolvedLimit = false;

  const add = (p) => {
    const key = posix(p);
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ abs: p, probeDir: nearestExistingDir(p) });
  };

  let cur = path.resolve(absTarget);
  add(cur);

  const MAX_HOPS = 16;
  const visitedHops = new Set([posix(cur)]);
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const lexAnc = nearestExistingLexical(cur);
    if (!lexAnc) break;
    const tail = path.relative(lexAnc, cur);

    // 若磁盘上真实路径可完整解析，且与当前路径不同，加入真实目标
    let next = null;
    try {
      const realAnc = fs.realpathSync(lexAnc);
      const resolved = tail ? path.join(realAnc, tail) : realAnc;
      if (posix(resolved) !== posix(cur)) next = resolved;
    } catch {
      // 悬空软链：沿词法祖先链逐跳展开 `readlinkSync`，覆盖多跳悬空链 aliasA -> aliasB -> target
      let probe = lexAnc;
      while (probe) {
        let st;
        try { st = fs.lstatSync(probe); } catch { break; }
        if (st.isSymbolicLink()) {
          const linkRaw = fs.readlinkSync(probe);
          const linkResolved = path.resolve(path.dirname(probe), linkRaw);
          const subTail = path.relative(probe, cur);
          next = subTail ? path.join(linkResolved, subTail) : linkResolved;
          break;
        }
        const parent = path.dirname(probe);
        if (parent === probe) break;
        probe = parent;
      }
    }

    if (!next || posix(next) === posix(cur)) break;
    if (hop === MAX_HOPS) {
      unresolvedLimit = true;
      break;
    }
    const nextKey = posix(next);
    if (visitedHops.has(nextKey)) {
      cycleDetected = true;
      break;
    }
    visitedHops.add(nextKey);
    add(next);
    cur = next;
  }

  return { candidates: results, cycleDetected, unresolvedLimit };
}

/** 按引号感知拆出 shell 复合命令段，并保留前后连接符（区分管道子 shell `|` 与顺序执行 `&&`/`;`）。 */
function splitShellSegments(command) {
  const segments = [];
  let cur = '';
  let quote = null;
  let prevOp = null;
  const pushSeg = (nextOp) => {
    if (cur.trim()) segments.push({ text: cur.trim(), prevOp, nextOp });
    cur = '';
    prevOp = nextOp;
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && quote === '"' && i + 1 < command.length) { cur += command[++i]; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '\'' || ch === '"') { quote = ch; cur += ch; continue; }
    if (ch === '\\' && i + 1 < command.length) { cur += ch + command[++i]; continue; }
    if ((ch === '&' && command[i + 1] === '&') || (ch === '|' && command[i + 1] === '|')) {
      const op = ch + command[i + 1];
      pushSeg(op);
      i += 1;
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '\n') {
      pushSeg(ch);
      continue;
    }
    cur += ch;
  }
  pushSeg(null);
  return segments;
}

/** 词法分词：保留未加引号的重定向操作符标记（`isOp: true`），避免把带引号的 `">"` 误判为重定向。 */
function tokenizeShellSegment(seg) {
  const tokens = [];
  let cur = '';
  let curQuoted = false;
  let quote = null;
  const flush = () => {
    if (cur || curQuoted) {
      tokens.push({ value: cur, isOp: false });
      cur = '';
      curQuoted = false;
    }
  };
  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < seg.length) { cur += seg[++i]; continue; }
      if (ch === quote) { quote = null; continue; }
      cur += ch;
      continue;
    }
    if (ch === '\'' || ch === '"') { quote = ch; curQuoted = true; continue; }
    if (ch === '\\' && i + 1 < seg.length) { cur += seg[++i]; curQuoted = true; continue; }
    if (/\s/.test(ch)) { flush(); continue; }
    if (ch === '>') {
      if (!curQuoted && /^\d+$/.test(cur)) {
        const op = seg[i + 1] === '>' ? `${cur}>>` : `${cur}>`;
        if (seg[i + 1] === '>') i += 1;
        cur = '';
        tokens.push({ value: op, isOp: true });
      } else {
        flush();
        const op = seg[i + 1] === '>' ? '>>' : '>';
        if (seg[i + 1] === '>') i += 1;
        tokens.push({ value: op, isOp: true });
      }
      continue;
    }
    cur += ch;
  }
  flush();
  return tokens;
}

/** 提取含通配符路径（如 `holdout/*.js`）最长的无通配符目录前缀，确保仍能命中目录级保护。 */
function staticGlobPrefix(raw) {
  const norm = posix(raw);
  const idx = norm.search(/[*?[]/);
  if (idx === -1) return null;
  const before = norm.slice(0, idx);
  const slash = before.lastIndexOf('/');
  const dirPart = slash >= 0 ? before.slice(0, slash) : '';
  return dirPart || null;
}

/**
 * 单段 glob 匹配（支持 `*`、`?` 与 `[...]` / POSIX `[[:class:]]` 字符组）：
 * 为防否定字符组大小写或 POSIX 字符类语义绕过盲测保护，任何 `[...]` 字符组统一保守视为单字符通配 `.`，未闭合则保守判可能命中。
 */
function globSegmentMatches(patternSeg, literal) {
  let reStr = '^';
  for (let i = 0; i < patternSeg.length; i++) {
    const ch = patternSeg[i];
    if (ch === '*') { reStr += '.*'; continue; }
    if (ch === '?') { reStr += '.'; continue; }
    if (ch === '[') {
      // 跳过可能的嵌套 POSIX 字符类（如 [[:lower:]]）以定位外层闭合 `]`
      let j = i + 1;
      let closed = false;
      while (j < patternSeg.length) {
        if (patternSeg[j] === '[' && (patternSeg[j + 1] === ':' || patternSeg[j + 1] === '.' || patternSeg[j + 1] === '=')) {
          const closeInner = patternSeg.indexOf(`${patternSeg[j + 1]}]`, j + 2);
          if (closeInner === -1) return true;
          j = closeInner + 2;
          continue;
        }
        if (patternSeg[j] === ']' && j > i + 1) {
          closed = true;
          break;
        }
        j += 1;
      }
      if (!closed) return true;
      reStr += '.';
      i = j;
      continue;
    }
    reStr += ch.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  reStr += '$';
  try {
    return new RegExp(reStr, 'i').test(literal);
  } catch {
    return true;
  }
}

function isExistingDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** 检测含通配符的写入路径在 baseDir 下是否可能匹配到 `tests/holdout` 或 `test/holdout`。 */
function globMayHitHoldout(baseDir, rawTarget) {
  const combined = posix(path.isAbsolute(rawTarget) ? rawTarget : path.join(baseDir, rawTarget));
  const segs = combined.split('/').filter(Boolean);
  for (let i = 0; i < segs.length - 1; i++) {
    if ((globSegmentMatches(segs[i], 'tests') || globSegmentMatches(segs[i], 'test')) && globSegmentMatches(segs[i + 1], 'holdout')) {
      return true;
    }
  }
  return false;
}

/**
 * 逐段解析 shell 命令的真实动词位置、可能工作目录集（含短路/条件 `cd` 与 `env -C`）、重定向目标与写盘参数，
 * 按段独立保留未知写入状态，区分只读查询（`command -v`）、带引号字面量、权限参数、`cp` 源文件与实际写入目标。
 */
function analyzeShellCommand(command, sessionRoot) {
  let possibleDirs = [sessionRoot];
  let dirUnknown = false;
  const segments = [];

  for (const { text: seg, prevOp, nextOp } of splitShellSegments(command)) {
    const rawTokens = tokenizeShellSegment(seg);
    if (rawTokens.length === 0) continue;

    let segHasWrite = false;
    let segUnknownWrite = false;
    let segDirUnknown = false;
    let segGlobHoldout = false;
    const segTargets = [];
    let segDirs = [...possibleDirs];

    const recordTarget = (t, baseDirs) => {
      if (!t) return;
      if (dirUnknown || segDirUnknown || /[$~]/.test(t)) {
        segUnknownWrite = true;
        return;
      }
      if (/[*?[]/.test(t)) {
        segUnknownWrite = true;
        const prefix = staticGlobPrefix(t);
        for (const d of baseDirs) {
          if (globMayHitHoldout(d, t)) segGlobHoldout = true;
          if (prefix) segTargets.push(path.isAbsolute(prefix) ? path.resolve(prefix) : path.resolve(d, prefix));
        }
        return;
      }
      for (const d of baseDirs) {
        segTargets.push(path.isAbsolute(t) ? path.resolve(t) : path.resolve(d, t));
      }
    };

    // 1. 提取并剔除真正的未加引号重定向（忽略 `>&N` 与 `/dev/null`）
    const cmdTokens = [];
    for (let i = 0; i < rawTokens.length; i++) {
      const tok = rawTokens[i];
      if (tok.isOp && /^\d?>>?$/.test(tok.value)) {
        const nextTok = rawTokens[i + 1];
        const next = nextTok ? nextTok.value : '';
        i += 1;
        if (!next || next.startsWith('&') || next === '/dev/null') continue;
        segHasWrite = true;
        recordTarget(next, segDirs);
        continue;
      }
      cmdTokens.push(tok.value);
    }

    // 2. 剥离前置环境变量赋值与命令包装层；识别 `command -v/-V` 只读查询与 `env -C <dir>` 目录切换
    let idx = 0;
    let isCommandQuery = false;
    while (idx < cmdTokens.length) {
      const t = cmdTokens[idx];
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) { idx += 1; continue; }
      const base = path.basename(t).toLowerCase();
      if (COMMAND_WRAPPERS.has(base)) {
        idx += 1;
        while (idx < cmdTokens.length && cmdTokens[idx].startsWith('-')) {
          const fl = cmdTokens[idx];
          if (fl === '--') { idx += 1; break; }
          if (base === 'command' && /^-[A-Za-z]*[vV][A-Za-z]*$/.test(fl)) {
            isCommandQuery = true;
            idx += 1;
            continue;
          }
          if (base === 'env' && (fl === '-C' || fl === '--chdir')) {
            const chdirArg = cmdTokens[idx + 1] || '';
            idx += 2;
            if (chdirArg && !/[$~]/.test(chdirArg)) {
              segDirs = [...new Set(segDirs.map((d) => (path.isAbsolute(chdirArg) ? path.resolve(chdirArg) : path.resolve(d, chdirArg))))];
            } else {
              segDirUnknown = true;
            }
            continue;
          }
          if (base === 'env' && fl.startsWith('--chdir=')) {
            const chdirArg = fl.slice('--chdir='.length);
            idx += 1;
            if (chdirArg && !/[$~]/.test(chdirArg)) {
              segDirs = [...new Set(segDirs.map((d) => (path.isAbsolute(chdirArg) ? path.resolve(chdirArg) : path.resolve(d, chdirArg))))];
            } else {
              segDirUnknown = true;
            }
            continue;
          }
          if (base === 'sudo' && fl === '-u') idx += 2;
          else idx += 1;
        }
        continue;
      }
      break;
    }

    if (!isCommandQuery && idx < cmdTokens.length) {
      const verb = path.basename(cmdTokens[idx]).toLowerCase();
      const args = cmdTokens.slice(idx + 1);

      // 3. 跟踪 cd 目录切换：仅当非管道且非条件短路时收敛，否则保留原可能目录并叠加新目录
      if (verb === 'cd') {
        if (prevOp !== '|' && nextOp !== '|') {
          const dest = args.find((a) => !a.startsWith('-'));
          if (!dest || dest === '-' || /[$~]/.test(dest)) {
            dirUnknown = true;
          } else {
            const nextDirs = [...new Set(possibleDirs.map((d) => (path.isAbsolute(dest) ? path.resolve(dest) : path.resolve(d, dest))))];
            const unconditional = (prevOp === null || prevOp === ';' || prevOp === '\n')
              && (nextOp === '&&' || nextOp === ';' || nextOp === '\n' || nextOp === null)
              && nextDirs.every((d) => isExistingDirectory(d));
            possibleDirs = unconditional ? nextDirs : [...new Set([...possibleDirs, ...nextDirs])];
          }
        }
      } else if (WRITE_VERBS_ALL_ARGS.has(verb)) {
        segHasWrite = true;
        const pos = args.filter((a) => a && !a.startsWith('-'));
        if (pos.length === 0) segUnknownWrite = true;
        else for (const p of pos) recordTarget(p, segDirs);
      } else if (WRITE_VERBS_SKIP_FIRST_ARG.has(verb)) {
        segHasWrite = true;
        const hasRefFlag = args.some((a) => a === '--reference' || a.startsWith('--reference='));
        const pos = [];
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (a === '--reference') { i += 1; continue; }
          if (a.startsWith('-')) continue;
          pos.push(a);
        }
        const files = hasRefFlag ? pos : pos.slice(1);
        if (files.length === 0) segUnknownWrite = true;
        else for (const p of files) recordTarget(p, segDirs);
      } else if (WRITE_VERBS_DEST_ONLY.has(verb)) {
        segHasWrite = true;
        let isInstallDirMode = false;
        let targetDir = null;
        let afterDoubleDash = false;
        const pos = [];
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (!afterDoubleDash && a === '--') { afterDoubleDash = true; continue; }
          if (!afterDoubleDash && a.startsWith('-')) {
            if (a === '-t' || a === '--target-directory') { targetDir = args[++i] || ''; continue; }
            if (a.startsWith('--target-directory=')) { targetDir = a.slice('--target-directory='.length); continue; }
            if (verb === 'install') {
              if (a === '-d' || a === '--directory') { isInstallDirMode = true; continue; }
              if (a === '-m' || a === '--mode' || a === '-o' || a === '--owner' || a === '-g' || a === '--group' || a === '-S' || a === '--suffix') {
                i += 1;
                continue;
              }
              if (/^-[A-Za-z]+$/.test(a)) {
                if (a.includes('d')) isInstallDirMode = true;
                const lastCh = a[a.length - 1];
                if (lastCh === 't') targetDir = args[++i] || '';
                else if (lastCh === 'm' || lastCh === 'o' || lastCh === 'g' || lastCh === 'S') i += 1;
                continue;
              }
            }
            continue;
          }
          pos.push(a);
        }
        if (isInstallDirMode) {
          if (pos.length === 0) segUnknownWrite = true;
          else for (const p of pos) recordTarget(p, segDirs);
        } else if (targetDir) {
          recordTarget(targetDir, segDirs);
        } else if (pos.length >= 2) {
          recordTarget(pos[pos.length - 1], segDirs);
        } else if (pos.length === 1) {
          recordTarget(pos[0], segDirs);
        } else {
          segUnknownWrite = true;
        }
      } else if ((verb === 'sed' || verb === 'perl') && args.some((a) => a === '-i' || a.startsWith('-i') || a === '--in-place')) {
        segHasWrite = true;
        segUnknownWrite = true;
        for (const a of args) {
          if (!a.startsWith('-') && (a.includes('/') || a.includes('\\') || /\.[a-z0-9]+$/i.test(a))) recordTarget(a, segDirs);
        }
      } else if (verb === 'git' && args.length > 0) {
        let gitDirs = segDirs;
        const gitArgs = [];
        for (let i = 0; i < args.length; i++) {
          if (args[i] === '-C' && i + 1 < args.length) {
            const gd = args[++i];
            if (gd && !/[$~]/.test(gd)) {
              gitDirs = [...new Set(gitDirs.map((d) => (path.isAbsolute(gd) ? path.resolve(gd) : path.resolve(d, gd))))];
            } else {
              segDirUnknown = true;
            }
            continue;
          }
          gitArgs.push(args[i]);
        }
        const sub = (gitArgs.find((a) => !a.startsWith('-')) || '').toLowerCase();
        if (GIT_MUTATING_SUBS.has(sub)) {
          segHasWrite = true;
          const subIdx = gitArgs.indexOf(sub);
          const rest = gitArgs.slice(subIdx + 1).filter((a) => a !== '--' && !a.startsWith('-'));
          if (rest.length === 0) segUnknownWrite = true;
          else for (const p of rest) recordTarget(p, gitDirs);
        }
      }
    }

    if (segHasWrite) {
      segments.push({ text: seg, unknownWrite: segUnknownWrite, globHoldout: segGlobHoldout, targets: segTargets });
    }
  }

  return segments;
}

function checkTargetPath(rawTarget, sessionRoot, allowHoldout, caseInsensitive, env) {
  const absTarget = path.isAbsolute(rawTarget) ? path.resolve(rawTarget) : path.resolve(sessionRoot, rawTarget);
  const { candidates, cycleDetected, unresolvedLimit } = expandTargetWithSymlink(absTarget);
  if (cycleDetected || unresolvedLimit) {
    return {
      decision: 'block',
      reason: `[worktree-gate] 目标路径存在循环或超深度符号链接（${posix(rawTarget)}），无法验证安全落点，拒绝写入`,
    };
  }
  for (const candidate of candidates) {
    const targetGit = getGitContext(candidate.probeDir || sessionRoot, env);
    if (targetGit.status === 'error') {
      return {
        decision: 'block',
        reason: `[worktree-gate] Git 环境探测异常（${targetGit.error}），拒绝静默放行写盘`,
      };
    }
    const relFromRepo = targetGit.status === 'git'
      ? relativeInside(realOrResolve(targetGit.topLevel), candidate.abs, caseInsensitive)
      : null;
    const rel = relFromRepo !== null ? relFromRepo : posix(rawTarget);

    if (!allowHoldout && HOLDOUT_RE.test(rel)) {
      return {
        decision: 'block',
        reason: `[holdout-guard] 禁止在编码期修改只读盲测目录 ${rel}；确需改需求请经拍板人确认后设置 DW_ALLOW_HOLDOUT_EDIT=1`,
      };
    }

    if (relFromRepo !== null && targetGit.status === 'git' && targetGit.isMainWorktree && targetGit.isDefaultBranch && !isTmpPath(rel)) {
      return {
        decision: 'block',
        reason: `[worktree-gate] 禁止在主工作树主分支「${targetGit.branch}」直接写入 ${rel}；请先建独立 worktree（临时文件仅允许写入 .tmp/<任务名>/）`,
      };
    }
  }
  return null;
}

/**
 * Harness PreToolUse 薄钩子模式：从标准输入读 JSON，按目标实际所属 Git worktree 与符号链接真实落点拦截违规写盘与破坏性命令。
 */
export function evaluateHookStdin(stdinText, opts = {}) {
  const {
    projectRoot: explicitRoot = null,
    env = process.env,
    platform = process.platform,
  } = opts;
  const sessionRoot = explicitRoot ? path.resolve(explicitRoot) : process.cwd();
  const raw = String(stdinText || '').trim();
  if (!raw) return { decision: 'allow', diagnostic: null };

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return { decision: 'allow', diagnostic: 'hook-stdin 非合法 JSON，已安全降级放行' };
  }

  const { toolName, paths, command } = extractHookTarget(payload);
  if (toolName && READONLY_TOOLS.has(toolName.toLowerCase())) {
    return { decision: 'allow', diagnostic: null };
  }

  const allowHoldout = env.DW_ALLOW_HOLDOUT_EDIT === '1';
  const caseInsensitive = platform === 'win32';

  // 命令执行类工具：逐段独立校验真实写入目标、通配符盲测命中与未知目标兜底
  if (command) {
    for (const segInfo of analyzeShellCommand(command, sessionRoot)) {
      if (!allowHoldout && segInfo.globHoldout) {
        return {
          decision: 'block',
          reason: '[holdout-guard] 检测到通配符可能修改只读盲测目录 tests/holdout/ 的命令；确需变更请经拍板人确认后设置 DW_ALLOW_HOLDOUT_EDIT=1',
        };
      }
      for (const t of segInfo.targets) {
        const hit = checkTargetPath(t, sessionRoot, allowHoldout, caseInsensitive, env);
        if (hit) return hit;
      }
      if (segInfo.unknownWrite || segInfo.targets.length === 0) {
        if (!allowHoldout && HOLDOUT_CMD_RE.test(segInfo.text)) {
          return {
            decision: 'block',
            reason: '[holdout-guard] 检测到可能修改只读盲测目录 tests/holdout/ 的命令；确需变更请经拍板人确认后设置 DW_ALLOW_HOLDOUT_EDIT=1',
          };
        }
        const sessionGit = getGitContext(sessionRoot, env);
        if (sessionGit.status === 'error') {
          return {
            decision: 'block',
            reason: `[worktree-gate] Git 环境探测异常（${sessionGit.error}），拒绝静默放行写盘命令`,
          };
        }
        if (sessionGit.status === 'git' && sessionGit.isMainWorktree && sessionGit.isDefaultBranch) {
          return {
            decision: 'block',
            reason: `[worktree-gate] 主工作树主分支「${sessionGit.branch}」禁止执行写盘命令；请先建独立 worktree 再执行`,
          };
        }
      }
    }
  }

  if (paths.length === 0) return { decision: 'allow', diagnostic: null };

  for (const rawTarget of paths) {
    const hit = checkTargetPath(rawTarget, sessionRoot, allowHoldout, caseInsensitive, env);
    if (hit) return hit;
  }

  return { decision: 'allow', diagnostic: null };
}

export function formatGateReport(report) {
  const modeLabel = report.mode === 'staged' ? '暂存区' : '工作区';
  const branchLabel = report.branch ? `分支 ${report.branch}` : '非 Git 目录';
  const lines = [`ctx gate（${modeLabel}，${branchLabel}）：error ${report.errorCount} 条，warning ${report.warningCount} 条`];
  if (report.findings.length === 0) {
    lines.push('✅ 全部确定性机械闸通过。');
    return lines.join('\n');
  }
  for (const f of report.findings) {
    const icon = f.severity === 'error' ? '🛑' : '⚠️ ';
    lines.push(`  ${icon} [${f.rule}] ${f.target} — ${f.message}`);
  }
  lines.push(report.ok ? '✅ 无阻断级违规（建议抽空处置上述 warning）。' : '🛑 存在阻断级违规，请修复后重跑 `ctx gate`。');
  return lines.join('\n');
}
