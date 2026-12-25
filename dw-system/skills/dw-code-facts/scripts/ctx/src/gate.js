// gate.js — `ctx gate`：零依赖确定性机械闸（跨平台）
//
// 把原本靠 LLM 读 Markdown "自觉遵守" 的机械约束下沉为毫秒级确定性校验：
//   worktree-gate   主工作树主分支禁直改源码（未跟踪的 .tmp/<任务名>/ 除外）
//   holdout-guard   tests/holdout/（或 test/holdout/）只读盲测目录禁擅改（除非 DW_ALLOW_HOLDOUT_EDIT=1）
//   tmp-leak        .tmp/ 或 **/secrets/（不含 secrets.example/）禁止被 Git 跟踪或暂存
//   changelog-check 仓库根 CHANGELOG.md 须含 ## 未发布；--staged 含源码改动时提示补条目
//   entry-hygiene   AGENTS.md / GEMINI.md / CLAUDE.md 禁止残留硬编码本机绝对路径
//   cards-lint      复用 lint-cards 拦截新增卡片违规
//   doc-index       docs/spec|plan|report 中 lifecycle: active 未入索引的孤儿文档提示
//   file-budget     单源码文件超行数阈值警戒（默认 1500 行，仅 warning，不误杀既有存量）
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { BaselineError, compareWithBaseline } from './lint.js';

const SKIP_DIRS = new Set(['node_modules', '.git', '.worktrees', 'target', 'dist', 'out', '.tmp', '.index', 'vendor']);
const SOURCE_EXT_RE = /\.(ts|tsx|js|mjs|cjs|rs|py|go|java|kt|cs)$/i;
const TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__|spec)\/|\.(?:test|spec)\.[^/]+$|_test\.[^/]+$/i;
const HOLDOUT_RE = /(?:^|\/)tests?\/holdout(?:\/|$)/i;
const TMP_OR_SECRETS_RE = /(?:^|\/)\.tmp(?:\/|$)|(?:^|\/)secrets(?:\/|$)/i;
const SECRETS_EXAMPLE_RE = /(?:^|\/)secrets\.example(?:\/|$)/i;
const READONLY_TOOLS = new Set([
  'read_file', 'read', 'view_file', 'view_file_outline', 'view_code_item',
  'grep', 'grep_search', 'glob', 'find_by_name', 'list_dir', 'ls', 'search',
]);

const posix = (p) => String(p || '').replace(/\\/g, '/');

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  return { ok: r.status === 0, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}

function resolveProjectRoot(ctxDir, explicitRoot) {
  if (explicitRoot) return path.resolve(explicitRoot);
  if (ctxDir) return path.dirname(path.resolve(ctxDir));
  return process.cwd();
}

function getGitContext(projectRoot) {
  const inside = git(projectRoot, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout !== 'true') return null;

  const branchRes = git(projectRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const branch = branchRes.ok ? branchRes.stdout : null;

  const gitDirRes = git(projectRoot, ['rev-parse', '--git-dir']);
  const commonDirRes = git(projectRoot, ['rev-parse', '--git-common-dir']);
  let isMainWorktree = true;
  if (gitDirRes.ok && commonDirRes.ok) {
    const absGit = path.resolve(projectRoot, gitDirRes.stdout);
    const absCommon = path.resolve(projectRoot, commonDirRes.stdout);
    isMainWorktree = posix(absGit) === posix(absCommon);
  }

  let defaultBranch = null;
  const sym = git(projectRoot, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  if (sym.ok && sym.stdout.includes('/')) {
    defaultBranch = sym.stdout.split('/').slice(1).join('/');
  }

  const isDefaultBranch = Boolean(branch && (branch === 'main' || branch === 'master' || (defaultBranch && branch === defaultBranch)));
  return { branch, isMainWorktree, isDefaultBranch };
}

function parsePorcelain(projectRoot) {
  const res = git(projectRoot, ['status', '--porcelain', '-uall']);
  if (!res.ok || !res.stdout) return [];
  const entries = [];
  for (const rawLine of res.stdout.split(/\r?\n/)) {
    if (!rawLine || rawLine.length < 4) continue;
    const xy = rawLine.slice(0, 2);
    let file = rawLine.slice(3).trim();
    if (file.includes(' -> ')) file = file.split(' -> ').pop().trim();
    file = file.replace(/^"|"$/g, '');
    entries.push({ xy, path: posix(file), untracked: xy === '??' });
  }
  return entries;
}

function listStaged(projectRoot) {
  const res = git(projectRoot, ['diff', '--cached', '--name-only']);
  if (!res.ok || !res.stdout) return [];
  return res.stdout.split(/\r?\n/).map((s) => posix(s.trim())).filter(Boolean);
}

function listTracked(projectRoot) {
  const res = git(projectRoot, ['ls-files']);
  if (!res.ok || !res.stdout) return [];
  return res.stdout.split(/\r?\n/).map((s) => posix(s.trim())).filter(Boolean);
}

function isTmpPath(rel) {
  return /(?:^|\/)\.tmp(?:\/|$)/.test(posix(rel));
}

function isSecretLeakPath(rel) {
  const p = posix(rel);
  if (SECRETS_EXAMPLE_RE.test(p)) return false;
  return TMP_OR_SECRETS_RE.test(p);
}

function scanEntryHardcodedPaths(projectRoot) {
  const hits = [];
  for (const name of ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md']) {
    const abs = path.join(projectRoot, name);
    if (!fs.existsSync(abs)) continue;
    let text;
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    let inFence = false;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*```/.test(line)) { inFence = !inFence; continue; }
      if (inFence || /[【】]/.test(line)) continue;
      // 跳过只用于说明路径语法的纯示例行（如 "如 /Users/..."），保留真实硬编码路径
      const stripped = line.replace(/`[^`]*`/g, (m) => (/(?:[A-Z]:\/|\/(?:Users|home)\/[A-Za-z0-9._-]+\/)/.test(m) ? m : ''));
      const winM = stripped.match(/(?<![A-Za-z0-9_])([A-Z]:\/[^\s`"'()）;；,，]+)/);
      const unixM = stripped.match(/(?<![A-Za-z0-9_])(\/(?:Users|home)\/[A-Za-z0-9._-]+\/[^\s`"'()）;；,，]+)/);
      const hit = winM?.[1] || unixM?.[1];
      if (hit) {
        hits.push({ target: `${name}:${i + 1}`, pathFound: hit });
      }
    }
  }
  return hits;
}

function scanOrphanActiveDocs(projectRoot) {
  const docsDir = path.join(projectRoot, 'docs');
  if (!fs.existsSync(docsDir)) return [];
  const idxPath = path.join(docsDir, 'index.md');
  const arcPath = path.join(docsDir, 'index-archive.md');
  const hasAnyIndex = fs.existsSync(idxPath) || fs.existsSync(arcPath);
  if (!hasAnyIndex) return [];
  const idxText = fs.existsSync(idxPath) ? fs.readFileSync(idxPath, 'utf8') : '';
  const arcText = fs.existsSync(arcPath) ? fs.readFileSync(arcPath, 'utf8') : '';

  const orphans = [];
  const walkDocs = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { walkDocs(p); continue; }
      if (!ent.name.endsWith('.md')) continue;
      let head;
      try {
        head = fs.readFileSync(p, 'utf8').slice(0, 800);
      } catch {
        continue;
      }
      if (!/^---\r?\n[\s\S]*?\blifecycle:\s*active\b/m.test(head)) continue;
      const rel = posix(path.relative(docsDir, p));
      if (!idxText.includes(rel) && !idxText.includes(ent.name) && !arcText.includes(rel) && !arcText.includes(ent.name)) {
        orphans.push(`docs/${rel}`);
      }
    }
  };
  for (const sub of ['spec', 'plan', 'report']) walkDocs(path.join(docsDir, sub));
  return orphans;
}

function scanOversizedFiles(projectRoot, fileBudget) {
  const found = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(ent.name)) continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(p); continue; }
      if (!SOURCE_EXT_RE.test(ent.name)) continue;
      const rel = posix(path.relative(projectRoot, p));
      if (TEST_FILE_RE.test(rel)) continue;
      let lines;
      try {
        lines = fs.readFileSync(p, 'utf8').split(/\r?\n/).length;
      } catch {
        continue;
      }
      if (lines > fileBudget) found.push({ rel, lines });
    }
  };
  for (const d of ['src', 'packages', 'apps']) walk(path.join(projectRoot, d));
  found.sort((a, b) => b.lines - a.lines);
  return found;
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

  if (gitCtx) {
    const porcelain = parsePorcelain(projectRoot);
    const stagedFiles = staged ? listStaged(projectRoot) : [];
    const changedFiles = staged
      ? stagedFiles
      : porcelain.map((e) => e.path);

    // 1. worktree-gate: 禁止在主工作树的默认主分支直接修改项目文件（仅允许未跟踪 .tmp/）
    if (gitCtx.isMainWorktree && gitCtx.isDefaultBranch) {
      const violations = staged
        ? stagedFiles
        : porcelain.filter((e) => !(e.untracked && isTmpPath(e.path))).map((e) => e.path);
      if (violations.length > 0) {
        push(
          'worktree-gate',
          'error',
          gitCtx.branch,
          `主工作树主分支「${gitCtx.branch}」存在 ${violations.length} 处改动（首个：${violations[0]}）；请先建独立 worktree 再落盘`,
        );
      }
    }

    // 2. holdout-guard: tests/holdout/ 未授权禁止修改
    if (!allowHoldout) {
      for (const f of changedFiles) {
        if (HOLDOUT_RE.test(f)) {
          push(
            'holdout-guard',
            'error',
            f,
            '禁止在编码期修改只读盲测目录 tests/holdout/；确需变更验收用例请经拍板人确认后设置 DW_ALLOW_HOLDOUT_EDIT=1',
          );
        }
      }
    }

    // 3. tmp-leak: .tmp/ 或 **/secrets/ 禁止被跟踪或暂存
    const tracked = listTracked(projectRoot);
    const checkedLeak = new Set([...tracked, ...stagedFiles]);
    for (const f of checkedLeak) {
      if (isSecretLeakPath(f)) {
        push(
          'tmp-leak',
          'error',
          f,
          '临时目录 .tmp/ 或真实凭证目录 secrets/ 不得被 Git 跟踪或暂存，请移出暂存区并写入 .gitignore',
        );
      }
    }

    // 4. changelog-check: 暂存含源码改动时提示 CHANGELOG
    if (staged) {
      const hasSourceChange = stagedFiles.some((f) => SOURCE_EXT_RE.test(f) && !TEST_FILE_RE.test(f));
      const touchedChangelog = stagedFiles.some((f) => f === 'CHANGELOG.md');
      if (hasSourceChange && !touchedChangelog) {
        push(
          'changelog-check',
          'warning',
          'CHANGELOG.md',
          '本次暂存含源码变更但未更新 CHANGELOG.md，合并前须在「## 未发布」下补写至少一条变更条目',
        );
      }
    }
  }

  // 4b. CHANGELOG.md 结构检查（全模式）
  const clPath = path.join(projectRoot, 'CHANGELOG.md');
  if (fs.existsSync(clPath)) {
    const clText = fs.readFileSync(clPath, 'utf8');
    if (!/^## 未发布/m.test(clText)) {
      push('changelog-check', 'warning', 'CHANGELOG.md', 'CHANGELOG.md 缺少「## 未发布」小节');
    }
  }

  // 5. entry-hygiene: 入口文件硬编码本机路径
  for (const hit of scanEntryHardcodedPaths(projectRoot)) {
    push(
      'entry-hygiene',
      'warning',
      hit.target,
      `入口文件含硬编码本机绝对路径「${hit.pathFound}」，跨机/跨环境会失效，请改为相对路径或变量引用`,
    );
  }

  // 6. cards-lint: 复用 lint-cards 拦截新增卡片违规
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

  // 7. doc-index: 孤儿 active 文档
  const orphans = scanOrphanActiveDocs(projectRoot);
  if (orphans.length > 0) {
    push(
      'doc-index',
      'warning',
      orphans[0],
      `存在 ${orphans.length} 篇 lifecycle: active 文档未在 docs/index.md 或归档索引中登记（首个：${orphans[0]}）`,
    );
  }

  // 8. file-budget: 超大源码文件警戒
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

/** 从主流 Harness PreToolUse JSON 负载里提取目标写入路径与工具名。 */
function extractHookTarget(payload) {
  if (!payload || typeof payload !== 'object') return { toolName: '', paths: [] };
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
  return { toolName, paths: candidates };
}

/**
 * Harness PreToolUse 薄钩子模式：从标准输入读 JSON，拦截对主工作树主分支或 tests/holdout/ 的写入。
 * 非 JSON 或只读工具一律安全放行（不卡死宿主）。
 */
export function evaluateHookStdin(stdinText, opts = {}) {
  const { projectRoot: explicitRoot = null, env = process.env } = opts;
  const projectRoot = explicitRoot ? path.resolve(explicitRoot) : process.cwd();
  const raw = String(stdinText || '').trim();
  if (!raw) return { decision: 'allow', diagnostic: null };

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return { decision: 'allow', diagnostic: 'hook-stdin 非合法 JSON，已安全降级放行' };
  }

  const { toolName, paths } = extractHookTarget(payload);
  if (toolName && READONLY_TOOLS.has(toolName.toLowerCase())) {
    return { decision: 'allow', diagnostic: null };
  }
  if (paths.length === 0) return { decision: 'allow', diagnostic: null };

  const allowHoldout = env.DW_ALLOW_HOLDOUT_EDIT === '1';
  const gitCtx = getGitContext(projectRoot);
  const normRoot = posix(path.resolve(projectRoot));

  for (const rawTarget of paths) {
    const absTarget = path.isAbsolute(rawTarget) ? path.resolve(rawTarget) : path.resolve(projectRoot, rawTarget);
    const normAbs = posix(absTarget);
    const insideRepo = normAbs === normRoot || normAbs.startsWith(`${normRoot}/`);
    const rel = insideRepo ? normAbs.slice(normRoot.length + 1) : posix(rawTarget);

    if (!allowHoldout && HOLDOUT_RE.test(rel)) {
      return {
        decision: 'block',
        reason: `[holdout-guard] 禁止在编码期修改只读盲测目录 ${rel}；确需改需求请经拍板人确认后设置 DW_ALLOW_HOLDOUT_EDIT=1`,
      };
    }

    if (insideRepo && gitCtx && gitCtx.isMainWorktree && gitCtx.isDefaultBranch && !isTmpPath(rel)) {
      return {
        decision: 'block',
        reason: `[worktree-gate] 禁止在主工作树主分支「${gitCtx.branch}」直接写入 ${rel}；请先建独立 worktree（临时文件仅允许写入 .tmp/<任务名>/）`,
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
