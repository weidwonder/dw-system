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
const SHELL_WRITE_HINT_RE = /(?:>>?\s*|\b(?:rm|mv|cp|tee|truncate|touch|install|chmod|chown|unlink)\b|\bsed\s+-i|\bperl\s+-i|\bgit\s+(?:rm|mv|checkout|restore)\b)/i;
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

function gitRaw(cwd, args, env = process.env) {
  const execEnv = env === process.env ? process.env : { ...process.env, ...env };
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

/**
 * 探测目录所属 Git 工作树上下文；显式区分：
 * - `git`：处于合法 Git 工作树
 * - `not-git`：确认不在 Git 仓库内（允许优雅降级跳过 Git 规则）
 * - `error`：git 命令不可用、权限失败或仓库损坏（绝不静默放行）
 */
function getGitContext(dir, env = process.env) {
  if (!dir || !fs.existsSync(dir)) return { status: 'not-git' };
  const inside = gitRaw(dir, ['rev-parse', '--is-inside-work-tree'], env);
  if (inside.error) {
    return { status: 'error', error: `无法执行 git（${inside.error}）` };
  }
  if (!inside.ok) {
    if (/not a git repository/i.test(inside.stderr)) return { status: 'not-git' };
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

function scanOrphanActiveDocs(rootDir) {
  const docsDir = path.join(rootDir, 'docs');
  if (!fs.existsSync(docsDir)) return [];
  const idxPath = path.join(docsDir, 'index.md');
  if (!fs.existsSync(idxPath)) return [];
  const idxText = fs.readFileSync(idxPath, 'utf8');
  const idxLinks = extractMarkdownDocLinks(idxText);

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
 * 用单次 `git checkout-index -a -f --prefix=<snapRoot>/` 导出完整暂存快照，
 * 消除 O(N) 子进程风暴并原生兼容二进制/目录结构，统一供 staged 卡片体检与文档索引检查使用。
 */
function withStagedSnapshot(repoRoot, env, fn) {
  const snapRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-gate-snap-'));
  const prefix = `${posix(snapRoot)}/`;
  try {
    const co = gitRaw(repoRoot, ['checkout-index', '--all', '--force', `--prefix=${prefix}`], env);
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
  const projectRoot = resolveProjectRoot(ctxDir, explicitRoot);
  const findings = [];
  const push = (rule, severity, target, message) => findings.push({ rule, severity, target, message });

  const gitCtx = getGitContext(projectRoot, env);
  const allowHoldout = env.DW_ALLOW_HOLDOUT_EDIT === '1';

  let stagedEntries = [];
  let indexFiles = [];
  let stagedEntryMap = null;

  if (gitCtx.status === 'error') {
    push('worktree-gate', 'error', projectRoot, `Git 环境探测异常（${gitCtx.error}），拒绝静默放行`);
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

      // 暂存快照检查：有暂存变更时用单次 checkout-index 同时核验卡片体检（含源码改删致 cite 断链）与 docs/ 索引孤儿
      const ctxRel = ctxDir
        ? posix(path.relative(repoRoot, realOrResolve(ctxDir)))
        : 'engineering-context';
      const hasIndexCtx = indexFiles.some((f) => f.startsWith(`${ctxRel}/`));
      const hasIndexDocsIdx = indexFiles.includes('docs/index.md');
      const touchedDocs = stagedEntries.some((e) => e.paths.some((p) => p.startsWith('docs/')));
      const needCardsSnap = hasIndexCtx && stagedEntries.length > 0;
      const needDocsSnap = hasIndexDocsIdx && touchedDocs;

      if (needCardsSnap || needDocsSnap) {
        const snapRes = withStagedSnapshot(repoRoot, env, (snapRoot) => {
          if (needCardsSnap) {
            const snapCtxDir = path.join(snapRoot, ...ctxRel.split('/'));
            if (fs.existsSync(snapCtxDir)) {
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
            const stagedOrphans = scanOrphanActiveDocs(snapRoot);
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
    const clPath = path.join(projectRoot, 'CHANGELOG.md');
    if (fs.existsSync(clPath)) {
      const clText = fs.readFileSync(clPath, 'utf8');
      if (!CHANGELOG_UNRELEASED_RE.test(clText)) {
        push('changelog-check', 'warning', 'CHANGELOG.md', 'CHANGELOG.md 缺少完整「## 未发布」小节标题');
      }
    }

    if (ctxDir && fs.existsSync(ctxDir)) {
      try {
        const lintRes = compareWithBaseline(ctxDir);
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

    const orphans = scanOrphanActiveDocs(projectRoot);
    if (orphans.length > 0) {
      push(
        'doc-index',
        'warning',
        orphans[0],
        `存在 ${orphans.length} 篇 lifecycle: active 文档未在 docs/index.md 中登记（首个：${orphans[0]}）`,
      );
    }

    if (fileBudget > 0) {
      const big = scanOversizedFiles(projectRoot, fileBudget);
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
  for (const hit of scanEntryHardcodedPaths(projectRoot, stagedEntryMap)) {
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
 * 解析目标路径的词法位置与真实符号链接落点（含悬空软链），防止特性 worktree 内的软链穿透改写主工作树或盲测目录。
 */
function expandTargetWithSymlink(absTarget) {
  const results = [];
  const parentDir = nearestExistingDir(absTarget);
  const lexicalResolved = parentDir
    ? path.join(realOrResolve(parentDir), path.relative(parentDir, absTarget))
    : absTarget;
  results.push({ abs: lexicalResolved, probeDir: parentDir });

  // 若最终路径本身存在且是符号链接，同时解析其真实目标（含悬空软链目标）并纳入同一校验
  try {
    const st = fs.lstatSync(absTarget);
    if (st.isSymbolicLink()) {
      let realDest;
      try {
        realDest = fs.realpathSync(absTarget);
      } catch {
        const linkRaw = fs.readlinkSync(absTarget);
        realDest = path.resolve(path.dirname(absTarget), linkRaw);
      }
      if (posix(realDest) !== posix(lexicalResolved)) {
        results.push({ abs: realDest, probeDir: nearestExistingDir(realDest) });
      }
    }
  } catch {
    // 文件尚不存在，只校验 lexicalResolved
  }
  return results;
}

/** 从明显带写盘意图的 shell 命令中提取潜在目标路径（重定向目标及常见文件修改命令的非选项参数）。 */
function extractCommandWriteTargets(command) {
  const stripped = String(command || '')
    .replace(/\d?>>?\s*\/dev\/null\b/g, ' ')
    .replace(/\d?>&\d+/g, ' ');
  if (!SHELL_WRITE_HINT_RE.test(stripped)) return { isWrite: false, targets: [] };

  const targets = [];
  // 1. 提取重定向目标 `>file` / `>> "file"`
  const redirRe = />>?\s*(?:"([^"]+)"|'([^']+)'|([^\s;|&]+))/g;
  let m;
  while ((m = redirRe.exec(stripped)) !== null) {
    const t = (m[1] || m[2] || m[3] || '').trim();
    if (t && t !== '/dev/null' && !t.startsWith('&')) targets.push(t);
  }
  // 2. 提取 touch / rm / mv / cp / tee / truncate / unlink / chmod / chown / git rm|mv|checkout|restore 后的路径参数
  const cmdRe = /\b(?:touch|rm|mv|cp|tee|truncate|unlink|chmod|chown|git\s+(?:rm|mv|checkout|restore))\s+([^;&|\n]+)/gi;
  while ((m = cmdRe.exec(stripped)) !== null) {
    const rawArgs = m[1].match(/"[^"]+"|'[^']+'|\S+/g) || [];
    for (const tok of rawArgs) {
      const clean = tok.replace(/^['"]|['"]$/g, '');
      if (!clean || clean.startsWith('-') || clean === '--') continue;
      targets.push(clean);
    }
  }
  return { isWrite: true, targets };
}

function checkTargetPath(rawTarget, sessionRoot, allowHoldout, caseInsensitive, env) {
  const absTarget = path.isAbsolute(rawTarget) ? path.resolve(rawTarget) : path.resolve(sessionRoot, rawTarget);
  for (const candidate of expandTargetWithSymlink(absTarget)) {
    const targetGit = getGitContext(candidate.probeDir || sessionRoot, env);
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

  // 命令执行类工具：同时执行盲测保护与主工作树主分支防直写校验
  if (command) {
    const { isWrite, targets } = extractCommandWriteTargets(command);
    if (isWrite) {
      if (!allowHoldout && HOLDOUT_CMD_RE.test(command)) {
        return {
          decision: 'block',
          reason: '[holdout-guard] 检测到可能修改只读盲测目录 tests/holdout/ 的命令；确需变更请经拍板人确认后设置 DW_ALLOW_HOLDOUT_EDIT=1',
        };
      }
      for (const t of targets) {
        const hit = checkTargetPath(t, sessionRoot, allowHoldout, caseInsensitive, env);
        if (hit) return hit;
      }
      // 主工作树主分支上无法确认全部写入目标都落在 .tmp/ 或独立 worktree 时，默认阻断写盘命令
      if (targets.length === 0) {
        const sessionGit = getGitContext(sessionRoot, env);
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
