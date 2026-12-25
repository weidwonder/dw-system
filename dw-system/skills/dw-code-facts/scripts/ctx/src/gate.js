// gate.js — `ctx gate`：零依赖确定性机械闸（跨平台）
//
// 把可机械判定的开发纪律下沉为毫秒级离线校验：
//   worktree-gate   主工作树主分支禁直改源码（未跟踪的 .tmp/<任务名>/ 除外）
//   holdout-guard   tests/holdout/（或 test/holdout/）只读盲测目录禁擅改（除非 DW_ALLOW_HOLDOUT_EDIT=1）
//   tmp-leak        .tmp/ 或 **/secrets/（不含 secrets.example/）禁止存在或留在 Git 索引中
//   changelog-check 仓库根 CHANGELOG.md 须含 ## 未发布；--staged 含源码改动时提示补条目
//   entry-hygiene   AGENTS.md / GEMINI.md / CLAUDE.md 禁止残留硬编码本机绝对路径
//   cards-lint      复用 lint-cards 拦截新增卡片违规（--staged 读索引快照，不混入未暂存工作树）
//   doc-index       docs/spec|plan|report 中 lifecycle: active 未入索引的孤儿文档提示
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
// 精确匹配整段 `.tmp` 或 `secrets` 目录，不误伤 `secrets.example`，也不给 `secrets.example/secrets/...` 留绕过通道
const SECRET_LEAK_RE = /(?:^|\/)(?:\.tmp|secrets)(?:\/|$)/i;
const READONLY_TOOLS = new Set([
  'read_file', 'read', 'view_file', 'view_file_outline', 'view_code_item',
  'grep', 'grep_search', 'glob', 'find_by_name', 'list_dir', 'ls', 'search',
]);
const SHELL_WRITE_HINT_RE = /(?:>>?\s*|\b(?:rm|mv|cp|tee|truncate|touch|install|chmod|chown|unlink)\b|\bsed\s+-i|\bperl\s+-i|\bgit\s+(?:rm|mv|checkout|restore)\b)/i;
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

export { countTextLines };

function gitRaw(cwd, args) {
  const r = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: GIT_MAX_BUFFER,
    windowsHide: true,
  });
  return {
    ok: r.status === 0 && !r.error,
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
    if (fs.existsSync(cur)) {
      try {
        return fs.statSync(cur).isDirectory() ? cur : path.dirname(cur);
      } catch {
        return path.dirname(cur);
      }
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
  return null;
}

function getGitContext(dir) {
  if (!dir || !fs.existsSync(dir)) return null;
  const inside = gitRaw(dir, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout.trim() !== 'true') return null;

  const topRes = gitRaw(dir, ['rev-parse', '--show-toplevel']);
  const topLevel = topRes.ok ? realOrResolve(topRes.stdout.trim()) : realOrResolve(dir);

  // 优先 symbolic-ref：在刚 git init 的 unborn HEAD 上也能正确读出 main/master
  const symHead = gitRaw(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  let branch = symHead.ok ? symHead.stdout.trim() : null;
  if (!branch) {
    const revHead = gitRaw(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
    branch = revHead.ok ? revHead.stdout.trim() : null;
  }

  const gitDirRes = gitRaw(dir, ['rev-parse', '--git-dir']);
  const commonDirRes = gitRaw(dir, ['rev-parse', '--git-common-dir']);
  let isMainWorktree = true;
  if (gitDirRes.ok && commonDirRes.ok) {
    const absGit = realOrResolve(path.resolve(dir, gitDirRes.stdout.trim()));
    const absCommon = realOrResolve(path.resolve(dir, commonDirRes.stdout.trim()));
    isMainWorktree = posix(absGit).toLowerCase() === posix(absCommon).toLowerCase();
  }

  let defaultBranch = null;
  const symRemote = gitRaw(dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  if (symRemote.ok && symRemote.stdout.trim().includes('/')) {
    defaultBranch = symRemote.stdout.trim().split('/').slice(1).join('/');
  }

  const isDefaultBranch = Boolean(
    branch && (branch === 'main' || branch === 'master' || (defaultBranch && branch === defaultBranch)),
  );
  return { branch, topLevel, isMainWorktree, isDefaultBranch };
}

/**
 * 解析 `git status --porcelain=v1 -z -uall`，保留完整状态字、原始未转义路径及重命名源/目标双路径。
 */
function readPorcelainZ(projectRoot) {
  const res = gitRaw(projectRoot, ['status', '--porcelain=v1', '-z', '-uall']);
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
 * 解析 `git diff --cached --name-status -z`，返回暂存变更条目（含状态码及重命名源/目标双路径）。
 * 在 unborn HEAD 上 `git diff --cached` 同样合法（Git 对比空树）。
 */
function readStagedZ(projectRoot) {
  const res = gitRaw(projectRoot, ['diff', '--cached', '--name-status', '-z']);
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

function readIndexFilesZ(projectRoot) {
  const res = gitRaw(projectRoot, ['ls-files', '-z']);
  if (!res.ok) return { ok: false, error: res.error || res.stderr || 'git ls-files 执行失败', files: [] };
  const files = res.stdout.split('\0').filter(Boolean).map(posix);
  return { ok: true, files };
}

function readStagedBlob(projectRoot, relPath) {
  const res = gitRaw(projectRoot, ['show', `:${posix(relPath)}`]);
  return res.ok ? res.stdout : null;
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

function scanOrphanActiveDocs(projectRoot) {
  const docsDir = path.join(projectRoot, 'docs');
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

/** 暂存模式下把索引中的 engineering-context/ 与相关源码快照导出到临时目录跑卡片体检，避免混入未暂存工作树。 */
function lintStagedCards(projectRoot, ctxRelDir, indexFiles, push) {
  const prefix = ctxRelDir ? `${posix(ctxRelDir)}/` : 'engineering-context/';
  const ctxFiles = indexFiles.filter((f) => f.startsWith(prefix));
  if (ctxFiles.length === 0) return;

  const snapRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-gate-staged-'));
  try {
    // 仅物化索引里的文件以校验暂存态卡片与 cite
    for (const f of indexFiles) {
      if (isSecretLeakPath(f)) continue;
      const blob = readStagedBlob(projectRoot, f);
      if (blob === null) continue;
      const dst = path.join(snapRoot, ...f.split('/'));
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, blob, 'utf8');
    }
    const snapCtxDir = path.join(snapRoot, ...prefix.slice(0, -1).split('/'));
    const lintRes = compareWithBaseline(snapCtxDir);
    for (const v of lintRes.fresh) {
      push('cards-lint', 'error', v, `暂存态卡片体检新增违规：${v}（运行 ctx lint-cards 查看修复说明）`);
    }
  } catch (err) {
    if (err instanceof BaselineError) {
      push('cards-lint', 'error', `${prefix}cards-lint-baseline.json`, `卡片体检基线损坏：${err.message}`);
    } else {
      throw err;
    }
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

  const gitCtx = getGitContext(projectRoot);
  const allowHoldout = env.DW_ALLOW_HOLDOUT_EDIT === '1';

  let stagedEntries = [];
  let indexFiles = [];
  let stagedEntryMap = null;

  if (gitCtx) {
    const idxRes = readIndexFilesZ(projectRoot);
    if (!idxRes.ok) {
      push('tmp-leak', 'error', projectRoot, `无法读取 Git 索引文件列表（${idxRes.error}），拒绝静默放行`);
    } else {
      indexFiles = idxRes.files;
    }

    let changedPaths = [];
    if (staged) {
      const stRes = readStagedZ(projectRoot);
      if (!stRes.ok) {
        push('worktree-gate', 'error', projectRoot, `无法读取暂存区变更（${stRes.error}），拒绝静默放行`);
      } else {
        stagedEntries = stRes.entries;
        changedPaths = stagedEntries.flatMap((e) => e.paths);
      }
    } else {
      const poRes = readPorcelainZ(projectRoot);
      if (!poRes.ok) {
        push('worktree-gate', 'error', projectRoot, `无法读取工作区状态（${poRes.error}），拒绝静默放行`);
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
      const hasSourceChange = liveStaged.some((e) => SOURCE_EXT_RE.test(e.path) && !TEST_FILE_RE.test(e.path));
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
        const clText = readStagedBlob(projectRoot, 'CHANGELOG.md');
        if (clText !== null && !/^## 未发布/m.test(clText)) {
          push('changelog-check', 'warning', 'CHANGELOG.md', '暂存的 CHANGELOG.md 缺少「## 未发布」小节');
        }
      }

      stagedEntryMap = new Map();
      for (const e of liveStaged) {
        if (e.path === 'AGENTS.md' || e.path === 'GEMINI.md' || e.path === 'CLAUDE.md') {
          stagedEntryMap.set(e.path, readStagedBlob(projectRoot, e.path) || '');
        }
      }

      // 暂存模式下的 oversized file 检查：只检本次暂存的新增/修改源码文件
      if (fileBudget > 0) {
        for (const e of liveStaged) {
          if (!SOURCE_EXT_RE.test(e.path) || TEST_FILE_RE.test(e.path)) continue;
          const blob = readStagedBlob(projectRoot, e.path);
          if (blob === null) continue;
          const lines = countTextLines(blob);
          if (lines > fileBudget) {
            push('file-budget', 'warning', e.path, `暂存源码文件超过 ${fileBudget} 行上限（${lines} 行），建议按边界拆分`);
          }
        }
      }

      // 暂存模式下仅当暂存变更涉及 engineering-context/ 时检验索引态卡片
      const ctxRel = ctxDir ? posix(path.relative(projectRoot, path.resolve(ctxDir))) : 'engineering-context';
      const touchedCtx = stagedEntries.some((e) => e.paths.some((p) => p.startsWith(`${ctxRel}/`)));
      if (touchedCtx) {
        lintStagedCards(projectRoot, ctxRel, indexFiles, push);
      }
    }
  }

  // 非 staged（全工作区）检查
  if (!staged) {
    const clPath = path.join(projectRoot, 'CHANGELOG.md');
    if (fs.existsSync(clPath)) {
      const clText = fs.readFileSync(clPath, 'utf8');
      if (!/^## 未发布/m.test(clText)) {
        push('changelog-check', 'warning', 'CHANGELOG.md', 'CHANGELOG.md 缺少「## 未发布」小节');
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
    branch: gitCtx ? gitCtx.branch : null,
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

function relativeInside(rootDir, absTarget, caseInsensitive) {
  const normRoot = posix(realOrResolve(rootDir));
  const normTarget = posix(absTarget);
  const cmpRoot = caseInsensitive ? normRoot.toLowerCase() : normRoot;
  const cmpTarget = caseInsensitive ? normTarget.toLowerCase() : normTarget;
  if (cmpTarget === cmpRoot) return '';
  if (cmpTarget.startsWith(`${cmpRoot}/`)) return normTarget.slice(normRoot.length + 1);
  return null;
}

/**
 * Harness PreToolUse 薄钩子模式：从标准输入读 JSON，按目标实际所属 Git worktree 拦截违规写盘与破坏性命令。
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

  // 命令执行类工具：拦截指向 tests/holdout 的明显写盘/删改命令
  if (command && !allowHoldout && SHELL_WRITE_HINT_RE.test(command) && /(?:^|[\s"'/\\])tests?[\\/]holdout(?:$|[\s"'/\\])/i.test(command)) {
    return {
      decision: 'block',
      reason: '[holdout-guard] 检测到可能修改只读盲测目录 tests/holdout/ 的命令；确需变更请经拍板人确认后设置 DW_ALLOW_HOLDOUT_EDIT=1',
    };
  }

  if (paths.length === 0) return { decision: 'allow', diagnostic: null };

  for (const rawTarget of paths) {
    const absTarget = path.isAbsolute(rawTarget) ? path.resolve(rawTarget) : path.resolve(sessionRoot, rawTarget);
    const parentDir = nearestExistingDir(absTarget);
    // 用目标文件最近已存在父目录解析其真正所属的 Git 工作树（避免主工作树会话误拦 .worktrees/<task>/，也防止反向绕过）
    const targetGit = getGitContext(parentDir || sessionRoot);
    const relFromRepo = targetGit
      ? relativeInside(targetGit.topLevel, parentDir ? path.join(realOrResolve(parentDir), path.relative(parentDir, absTarget)) : absTarget, caseInsensitive)
      : null;
    const rel = relFromRepo !== null ? relFromRepo : posix(rawTarget);

    if (!allowHoldout && HOLDOUT_RE.test(rel)) {
      return {
        decision: 'block',
        reason: `[holdout-guard] 禁止在编码期修改只读盲测目录 ${rel}；确需改需求请经拍板人确认后设置 DW_ALLOW_HOLDOUT_EDIT=1`,
      };
    }

    if (relFromRepo !== null && targetGit && targetGit.isMainWorktree && targetGit.isDefaultBranch && !isTmpPath(rel)) {
      return {
        decision: 'block',
        reason: `[worktree-gate] 禁止在主工作树主分支「${targetGit.branch}」直接写入 ${rel}；请先建独立 worktree（临时文件仅允许写入 .tmp/<任务名>/）`,
      };
    }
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
