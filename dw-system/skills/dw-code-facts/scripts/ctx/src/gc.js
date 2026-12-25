// gc.js — `ctx gc`：纯只读持续熵减体检（零依赖，跨平台）
//
// 永远只读、绝不修改目标仓库任何文件，扫描 6 类高信噪比慢性熵增信号：
//   1. duplicate-fn    同仓多个非测试源码文件重复定义的同名顶级函数（如多份 toCents / hashPassword）
//   2. oversized-file  巨型单体源码文件膨胀（> fileBudget 标 medium，> fileBudget*2 或 1500 标 high）
//   3. cards-health / probe-empty  卡片体检违规 + probe-set.md 空壳（NO-PROBE）
//   4. expired-ledger  docs/spec|plan 替换清单中过期或缺少到期日的「保留」项
//   5. doc-drift       孤儿 active 文档、active 却在归档索引、超 staleDays 未复核
//   6. entry-hygiene   入口文件硬编码本机绝对路径与并存旧 CLAUDE.md
import fs from 'node:fs';
import path from 'node:path';
import { compareWithBaseline, BaselineError } from './lint.js';
import { loadProbes } from './probe.js';

const SKIP_DIRS = new Set(['node_modules', '.git', '.worktrees', 'target', 'dist', 'out', '.tmp', '.index', 'vendor']);
const SOURCE_EXT_RE = /\.(ts|tsx|js|mjs|cjs|rs|py|go)$/i;
const TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__|spec)\/|\.(?:test|spec)\.[^/]+$|_test\.[^/]+$/i;

// 过滤各语言高频通用生命周期或工具短名，减少重复函数误报噪音
const GENERIC_FN_NAMES = new Set([
  'main', 'run', 'init', 'setup', 'render', 'parse', 'format', 'handler', 'default',
  'build', 'close', 'start', 'stop', 'reset', 'clear', 'create', 'update', 'delete',
  'remove', 'config', 'execute', 'resolve', 'normalize', 'validate', 'cleanup', 'dispose',
  'toString', 'valueOf', 'toJSON', 'constructor',
]);

const SEVERITY_RANK = { high: 3, medium: 2, low: 1 };
const posix = (p) => String(p || '').replace(/\\/g, '/');

function resolveProjectRoot(ctxDir, explicitRoot) {
  if (explicitRoot) return path.resolve(explicitRoot);
  if (ctxDir) return path.dirname(path.resolve(ctxDir));
  return process.cwd();
}

function walkFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(p, predicate, out);
    else if (predicate(p)) out.push(p);
  }
  return out;
}

function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
    if (kv) fm[kv[1]] = kv[2].replace(/^['"]|['"]$/g, '').trim();
  }
  return fm;
}

function daysBetween(olderYmd, newerYmd) {
  const a = Date.parse(`${olderYmd}T00:00:00Z`);
  const b = Date.parse(`${newerYmd}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.floor((b - a) / 86400000);
}

function extractTopLevelFnNames(text, ext) {
  const names = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m = null;
    if (/\.(ts|tsx|js|mjs|cjs)$/i.test(ext)) {
      m = l.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]{5,})\s*\(/);
    } else if (/\.rs$/i.test(ext)) {
      m = l.match(/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([a-z_][a-z0-9_]{5,})\s*[<(]/);
    } else if (/\.py$/i.test(ext)) {
      m = l.match(/^(?:async\s+)?def\s+([a-z_][a-z0-9_]{5,})\s*\(/);
    } else if (/\.go$/i.test(ext)) {
      m = l.match(/^func\s+([A-Za-z_][A-Za-z0-9_]{5,})\s*\(/);
    }
    if (m && !GENERIC_FN_NAMES.has(m[1])) {
      names.push({ name: m[1], line: i + 1 });
    }
  }
  return names;
}

function scanSourceEntropy(projectRoot, fileBudget, items) {
  const srcRoots = ['src', 'packages', 'apps']
    .map((d) => path.join(projectRoot, d))
    .filter((d) => fs.existsSync(d));
  const files = [];
  for (const sr of srcRoots) {
    walkFiles(sr, (p) => SOURCE_EXT_RE.test(p) && !TEST_FILE_RE.test(posix(path.relative(projectRoot, p))), files);
  }

  const fnMap = new Map();
  const highLineCut = Math.max(fileBudget * 2, 1500);

  for (const abs of files) {
    const rel = posix(path.relative(projectRoot, abs));
    let text;
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const lineCount = text.split(/\r?\n/).length;
    if (lineCount > fileBudget) {
      items.push({
        category: 'oversized-file',
        severity: lineCount >= highLineCut ? 'high' : 'medium',
        target: rel,
        summary: `源码文件膨胀至 ${lineCount} 行（阈值 ${fileBudget} 行）`,
        suggestion: '按职责边界拆分为独立子模块，避免后续 AI 改单文件时上下文失焦',
      });
    }
    const ext = path.extname(abs);
    for (const hit of extractTopLevelFnNames(text, ext)) {
      if (!fnMap.has(hit.name)) fnMap.set(hit.name, []);
      fnMap.get(hit.name).push(`${rel}:${hit.line}`);
    }
  }

  for (const [fnName, locs] of fnMap.entries()) {
    const distinctFiles = new Set(locs.map((l) => l.split(':')[0]));
    if (distinctFiles.size < 2) continue;
    items.push({
      category: 'duplicate-fn',
      severity: distinctFiles.size >= 3 ? 'high' : 'medium',
      target: `${fnName} (${distinctFiles.size} 处)`,
      summary: `同名函数 \`${fnName}\` 在 ${distinctFiles.size} 个源码文件重复定义：${locs.slice(0, 4).join('、')}`,
      suggestion: '核对是否存在行为分叉；若属同一业务知识，收敛为单一共享权威实现并补卡片陷阱项',
    });
  }
}

function scanDocsAndLedgers(projectRoot, today, staleDays, items) {
  const docsDir = path.join(projectRoot, 'docs');
  if (!fs.existsSync(docsDir)) return;
  const idxPath = path.join(docsDir, 'index.md');
  const arcPath = path.join(docsDir, 'index-archive.md');
  const hasIndex = fs.existsSync(idxPath) || fs.existsSync(arcPath);
  const idxText = fs.existsSync(idxPath) ? fs.readFileSync(idxPath, 'utf8') : '';
  const arcText = fs.existsSync(arcPath) ? fs.readFileSync(arcPath, 'utf8') : '';

  const docFiles = [];
  for (const sub of ['spec', 'plan', 'report']) {
    walkFiles(path.join(docsDir, sub), (p) => p.endsWith('.md'), docFiles);
  }

  const orphanDocs = [];
  const activeInArchive = [];
  const staleDocs = [];

  for (const abs of docFiles) {
    const rel = posix(path.relative(docsDir, abs));
    let text;
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const fm = parseFrontmatter(text);
    if (fm && fm.lifecycle === 'active') {
      const base = path.basename(abs);
      if (hasIndex) {
        const inIdx = idxText.includes(rel) || idxText.includes(base);
        const inArc = arcText.includes(rel) || arcText.includes(base);
        if (!inIdx && !inArc) orphanDocs.push(`docs/${rel}`);
        if (inArc) activeInArchive.push(`docs/${rel}`);
      }
      if (fm.last_confirmed && /^\d{4}-\d{2}-\d{2}$/.test(fm.last_confirmed)) {
        const age = daysBetween(fm.last_confirmed, today);
        if (age !== null && age > staleDays) staleDocs.push(`docs/${rel}`);
      }
    }

    // 扫描替换清单中的过期或无到期日保留项
    if (/^(spec|plan)\//.test(rel)) {
      const ledgerM = text.match(/##[^\n]*替换清单[\s\S]*?(?=\n## |\n---|$)/);
      if (ledgerM) {
        for (const l of ledgerM[0].split(/\r?\n/)) {
          if (!l.trim().startsWith('|') || l.includes('---') || l.includes('被取代物')) continue;
          const cols = l.split('|').map((s) => s.trim()).filter(Boolean);
          if (cols.length < 4) continue;
          const target = cols[0];
          const action = cols[3] || '';
          const reason = cols[4] || '';
          if (!target || target === '无' || target === '—' || /[【】]/.test(target)) continue;
          if (/已核销|已删除|^删除/.test(action)) continue;
          if (!/保留/.test(action) && !/保留/.test(reason)) continue;
          const dateM = `${action} ${reason}`.match(/20\d{2}-\d{2}-\d{2}/);
          if (dateM && dateM[0] <= today) {
            items.push({
              category: 'expired-ledger',
              severity: 'high',
              target: `docs/${rel}`,
              summary: `替换清单保留项「${target}」已于 ${dateM[0]} 到期未清`,
              suggestion: '按到期动作删除被取代旧逻辑并在替换清单核销，同时将其移入卡片陷阱项',
            });
          } else if (!dateM) {
            items.push({
              category: 'expired-ledger',
              severity: 'low',
              target: `docs/${rel}`,
              summary: `替换清单保留项「${target}」缺少明确到期日`,
              suggestion: '核实是否仍需保留；若已可清理则删除，否则补齐到期日与到期动作',
            });
          }
        }
      }
    }
  }

  if (activeInArchive.length > 0) {
    items.push({
      category: 'doc-drift',
      severity: 'medium',
      target: activeInArchive[0],
      summary: `${activeInArchive.length} 篇文档已收入 index-archive.md，但自身 frontmatter 仍标 lifecycle: active（首个：${activeInArchive[0]}）`,
      suggestion: '将已归档文档的 frontmatter 同步改为 merged/superseded/obsolete 并补 archived 日期',
    });
  }
  if (orphanDocs.length > 0) {
    items.push({
      category: 'doc-drift',
      severity: 'medium',
      target: orphanDocs[0],
      summary: `${orphanDocs.length} 篇 lifecycle: active 文档未在 docs/index.md 或归档索引登记（首个：${orphanDocs[0]}）`,
      suggestion: '核实口径去留：仍现行的补入 docs/index.md，已落地的按文档生命周期归档',
    });
  }
  if (staleDocs.length > 0) {
    items.push({
      category: 'doc-drift',
      severity: 'low',
      target: staleDocs[0],
      summary: `${staleDocs.length} 篇 active 文档超过 ${staleDays} 天未复核（首个：${staleDocs[0]}）`,
      suggestion: '抽检是否仍与现行代码一致，过期则归档、仍准则刷新 last_confirmed',
    });
  }
}

function scanContextHealth(ctxDir, items) {
  if (!ctxDir || !fs.existsSync(ctxDir)) return;
  try {
    const lintRes = compareWithBaseline(ctxDir);
    if (lintRes.fresh.length > 0) {
      items.push({
        category: 'cards-health',
        severity: 'high',
        target: 'engineering-context/cards/',
        summary: `ctx lint-cards 检出 ${lintRes.fresh.length} 条新增卡片违规（首个：${lintRes.fresh[0]}）`,
        suggestion: '运行 `ctx lint-cards` 修复断链 cite、超预算卡片或缺失小节',
      });
    } else if (lintRes.fixed.length > 0) {
      items.push({
        category: 'cards-health',
        severity: 'low',
        target: 'engineering-context/cards-lint-baseline.json',
        summary: `基线中有 ${lintRes.fixed.length} 条存量违规已修掉，可收紧基线`,
        suggestion: '运行 `ctx lint-cards --prune-baseline` 缩短基线',
      });
    }
  } catch (err) {
    if (err instanceof BaselineError) {
      items.push({
        category: 'cards-health',
        severity: 'high',
        target: 'engineering-context/cards-lint-baseline.json',
        summary: `卡片体检基线损坏：${err.message}`,
        suggestion: '从版本库恢复基线文件或修复 JSON 格式',
      });
    }
  }

  const probePath = path.join(ctxDir, 'probe-set.md');
  if (fs.existsSync(probePath)) {
    const { probes, skipped } = loadProbes(ctxDir);
    const activeProbes = probes.filter((p) => !p.status);
    if (activeProbes.length === 0) {
      items.push({
        category: 'probe-empty',
        severity: 'high',
        target: 'engineering-context/probe-set.md',
        summary: `防腐探针集为空壳（有效探针 0 道，跳过占位行 ${skipped.length} 条，ctx probe 将判 NO-PROBE）`,
        suggestion: '补充 3 道以上真实能力映射/废弃陷阱/真相源可达探针，让防腐门真正运转',
      });
    }
  }
}

function scanEntryHygiene(projectRoot, items) {
  const hasAgents = fs.existsSync(path.join(projectRoot, 'AGENTS.md'));
  const hasClaude = fs.existsSync(path.join(projectRoot, 'CLAUDE.md'));
  if (hasAgents && hasClaude) {
    items.push({
      category: 'entry-hygiene',
      severity: 'low',
      target: 'CLAUDE.md',
      summary: '仓库根同时存在 AGENTS.md 与旧入口 CLAUDE.md，长期维护易产生双份规则漂移',
      suggestion: '确认不再需要旧入口后收敛为单一 AGENTS.md，避免两头各改一份',
    });
  }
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
      const hit = line.match(/(?<![A-Za-z0-9_])([A-Z]:\/[^\s`"'()）;；,，]+|\/(?:Users|home)\/[A-Za-z0-9._-]+\/[^\s`"'()）;；,，]+)/);
      if (hit) {
        items.push({
          category: 'entry-hygiene',
          severity: 'medium',
          target: `${name}:${i + 1}`,
          summary: `入口文件含硬编码本机绝对路径「${hit[1]}」`,
          suggestion: '替换为相对路径或环境变量占位，避免跨机器/跨环境失准',
        });
        break;
      }
    }
  }
}

/**
 * 纯只读运行持续熵减体检。
 */
export function runGc(ctxDir, opts = {}) {
  const {
    top = 15,
    fileBudget = 800,
    staleDays = 60,
    asOf = null,
    projectRoot: explicitRoot = null,
  } = opts;
  const projectRoot = resolveProjectRoot(ctxDir, explicitRoot);
  const today = asOf || new Date().toISOString().slice(0, 10);
  const items = [];

  scanSourceEntropy(projectRoot, fileBudget, items);
  scanContextHealth(ctxDir, items);
  scanDocsAndLedgers(projectRoot, today, staleDays, items);
  scanEntryHygiene(projectRoot, items);

  items.sort((a, b) => (SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]) || a.category.localeCompare(b.category) || a.target.localeCompare(b.target));

  const summary = {
    'duplicate-fn': 0,
    'oversized-file': 0,
    'cards-health': 0,
    'probe-empty': 0,
    'expired-ledger': 0,
    'doc-drift': 0,
    'entry-hygiene': 0,
  };
  for (const it of items) summary[it.category] = (summary[it.category] || 0) + 1;

  return {
    projectRoot: posix(projectRoot),
    scannedAt: today,
    summary,
    totalItems: items.length,
    items: items.slice(0, top),
  };
}

export function formatGcReport(report) {
  const lines = [`ctx gc（只读熵减体检，基准日 ${report.scannedAt}）：共检出 ${report.totalItems} 项，展示前 ${report.items.length} 项`];
  if (report.items.length === 0) {
    lines.push('✅ 未检出明显熵增项。');
    return lines.join('\n');
  }
  const iconOf = { high: '🔴', medium: '🟡', low: '🔵' };
  for (let i = 0; i < report.items.length; i++) {
    const it = report.items[i];
    lines.push(`  ${i + 1}. ${iconOf[it.severity] || '•'} [${it.severity}/${it.category}] ${it.target}`);
    lines.push(`     现象：${it.summary}`);
    lines.push(`     建议：${it.suggestion}`);
  }
  lines.push('\n复利提示：同类问题第二次出现时，清理现状后顺手补卡片陷阱项或项目级机器闸，防止再次回潮。');
  return lines.join('\n');
}
