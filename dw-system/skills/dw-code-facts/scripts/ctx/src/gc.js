// gc.js — `ctx gc`：纯只读持续熵减体检（零依赖，跨平台）
//
// 永远只读、绝不修改目标仓库任何文件，扫描 6 大类高信噪比慢性熵增信号（7 个 category 键）：
//   1. duplicate-fn                同仓多个非测试源码文件重复定义的同名顶级函数
//   2. oversized-file              巨型单体源码文件膨胀（> fileBudget 标 medium，> max(fileBudget*2, 1500) 标 high）
//   3. cards-health / probe-empty  卡片体检违规 + probe-set.md 空壳（NO-PROBE）
//   4. expired-ledger              active 态 docs/spec|plan 替换清单中过期或缺少到期日的「保留」项
//   5. doc-drift                   孤儿 active 文档、active 却在归档索引本体列、超 staleDays 未复核
//   6. entry-hygiene               入口文件硬编码本机绝对路径与并存旧 CLAUDE.md
import fs from 'node:fs';
import path from 'node:path';
import { compareWithBaseline, BaselineError } from './lint.js';
import { loadProbes } from './probe.js';
import {
  SOURCE_DIRS,
  SOURCE_EXT_RE,
  TEST_FILE_RE,
  countTextLines,
  extractArchivePrimaryLinks,
  extractMarkdownDocLinks,
  parseFrontmatter,
  posix,
  resolveProjectRoot,
  scanHardcodedPathsInText,
  walkFiles,
} from './audit-common.js';

const PAUSED_PROBE_STATUSES = new Set(['needs-reconfirm', 'quarantined']);

// 过滤各语言高频通用生命周期或工具短名，减少重复函数误报噪音
const GENERIC_FN_NAMES = new Set([
  'main', 'run', 'init', 'setup', 'render', 'parse', 'format', 'handler', 'default',
  'build', 'close', 'start', 'stop', 'reset', 'clear', 'create', 'update', 'delete',
  'remove', 'config', 'execute', 'resolve', 'normalize', 'validate', 'cleanup', 'dispose',
  'toString', 'valueOf', 'toJSON', 'constructor',
]);

const SEVERITY_RANK = { high: 3, medium: 2, low: 1 };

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
  const srcRoots = SOURCE_DIRS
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
    const lineCount = countTextLines(text);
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

/** 按标题层级动态切出文档内所有「替换清单」小节（### 停在下一个 ### 或 ##）。 */
function extractReplacementLedgerSections(text) {
  const sections = [];
  const headingRe = /^(#{2,6})([^\n]*替换清单[^\n]*)$/gm;
  let m;
  while ((m = headingRe.exec(text)) !== null) {
    const level = m[1].length;
    const bodyStart = m.index + m[0].length;
    const rest = text.slice(bodyStart);
    const stopRe = new RegExp(`\\r?\\n(?:#{1,${level}}\\s|---+\\s*(?:\\r?\\n|$))`);
    const stopIdx = rest.search(stopRe);
    sections.push(stopIdx === -1 ? rest : rest.slice(0, stopIdx));
  }
  return sections;
}

function splitTableRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim());
}

function scanReplacementLedgersInDoc(rel, text, today, items) {
  for (const section of extractReplacementLedgerSections(text)) {
    const lines = section.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      const next = (lines[i + 1] || '').trim();
      if (!t.startsWith('|') || !/^\|[\s:|-]+\|$/.test(next)) continue;

      const headers = splitTableRow(t);
      const findCol = (re, fallback) => {
        const idx = headers.findIndex((h) => re.test(h));
        return idx >= 0 ? idx : fallback;
      };
      const targetCol = findCol(/被取代|旧实现|旧逻辑|对象|条目/, 0);
      const actionCol = findCol(/处置|状态|去向|动作/, 3);
      const dueCol = headers.findIndex((h) => /到期日|截止|期限/.test(h) && !/理由/.test(h));
      const verifyCol = headers.findIndex((h) => /核销|完成|备注/.test(h));

      // 从分隔行下一行起逐行解析表格数据
      for (i = i + 2; i < lines.length; i++) {
        const rowLine = lines[i].trim();
        if (!rowLine.startsWith('|')) { i -= 1; break; }
        const cols = splitTableRow(rowLine);
        if (cols.length < 2) continue;

        const target = cols[targetCol] || '';
        const action = cols[actionCol] || '';
        const verify = verifyCol >= 0 ? (cols[verifyCol] || '') : '';
        if (!target || target === '无' || target === '—' || target === '-' || /[【】]/.test(target)) continue;

        const plainAction = action.replace(/[*`~]/g, '').trim();
        if (/✅|已核销|已删除|已移除|已清理/.test(`${action} ${verify}`)) continue;
        if (/^(?:删除|直接删除|改写|替换|原地替换|移除)/.test(plainAction)) continue;
        if (!/保留|延期/.test(plainAction)) continue;

        // 优先解析专用「到期日/期限」列（含区间如 `2025-01-01 至 2027-01-01` 时取显式区间终点），其次扫其余单元格；多无标日期单独提示核验
        const pickDueDate = (text) => {
          const explicit = [...text.matchAll(/(?:到期日?|保留至|兼容至|截止|至)\s*[:：]?\s*(20\d{2}-\d{2}-\d{2})/g)];
          if (explicit.length > 0) return { dueDate: explicit[explicit.length - 1][1], ambiguous: null };
          const uniq = [...new Set([...text.matchAll(/20\d{2}-\d{2}-\d{2}/g)].map((x) => x[0]))];
          if (uniq.length === 1) return { dueDate: uniq[0], ambiguous: null };
          if (uniq.length > 1) return { dueDate: null, ambiguous: uniq };
          return { dueDate: null, ambiguous: null };
        };

        const otherText = cols.filter((_, idx) => idx !== targetCol).join(' ');
        const fromDueCol = dueCol >= 0 ? pickDueDate(cols[dueCol] || '') : { dueDate: null, ambiguous: null };
        const picked = (fromDueCol.dueDate || fromDueCol.ambiguous) ? fromDueCol : pickDueDate(otherText);
        const dueDate = picked.dueDate;
        const ambiguousDates = picked.ambiguous;

        if (dueDate && dueDate <= today) {
          items.push({
            category: 'expired-ledger',
            severity: 'high',
            target: `docs/${rel}`,
            summary: `替换清单保留项「${target}」已于 ${dueDate} 到期未清`,
            suggestion: '按到期动作删除被取代旧逻辑并在替换清单核销，同时将其移入卡片陷阱项',
          });
        } else if (ambiguousDates) {
          items.push({
            category: 'expired-ledger',
            severity: 'low',
            target: `docs/${rel}`,
            summary: `替换清单保留项「${target}」含多个未标明语义的日期（${ambiguousDates.join('、')}），请核验实际到期日`,
            suggestion: '在表格中明确标出「到期日 YYYY-MM-DD」或在独立到期日列填写',
          });
        } else if (!dueDate) {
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

function scanDocsAndLedgers(projectRoot, today, staleDays, items) {
  const docsDir = path.join(projectRoot, 'docs');
  if (!fs.existsSync(docsDir)) return;
  const idxPath = path.join(docsDir, 'index.md');
  const arcPath = path.join(docsDir, 'index-archive.md');
  const hasIdx = fs.existsSync(idxPath);
  const idxLinks = hasIdx ? extractMarkdownDocLinks(fs.readFileSync(idxPath, 'utf8')) : new Set();
  const arcPrimaryLinks = fs.existsSync(arcPath) ? extractArchivePrimaryLinks(fs.readFileSync(arcPath, 'utf8')) : new Set();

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
    const isActive = Boolean(fm && fm.lifecycle === 'active');
    if (isActive) {
      if (hasIdx && !idxLinks.has(rel)) orphanDocs.push(`docs/${rel}`);
      if (arcPrimaryLinks.has(rel)) activeInArchive.push(`docs/${rel}`);
      if (fm.last_confirmed && /^\d{4}-\d{2}-\d{2}$/.test(fm.last_confirmed)) {
        const age = daysBetween(fm.last_confirmed, today);
        if (age !== null && age > staleDays) staleDocs.push(`docs/${rel}`);
      }
      // 仅扫描 active 态 spec/plan 的替换清单，避免把已归档历史文档当作现役未核销项
      if (/^(spec|plan)\//.test(rel)) {
        scanReplacementLedgersInDoc(rel, text, today, items);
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
      summary: `${orphanDocs.length} 篇 lifecycle: active 文档未在 docs/index.md 登记（首个：${orphanDocs[0]}）`,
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
    } else {
      items.push({
        category: 'cards-health',
        severity: 'high',
        target: 'engineering-context/cards/',
        summary: `卡片体检执行失败：${err && err.message ? err.message : err}`,
        suggestion: '检查 engineering-context/ 目录权限与文件可读性后重跑 `ctx lint-cards`',
      });
    }
  }

  const probePath = path.join(ctxDir, 'probe-set.md');
  if (fs.existsSync(probePath)) {
    const { probes, skipped } = loadProbes(ctxDir);
    const activeProbes = probes.filter((p) => !PAUSED_PROBE_STATUSES.has(String(p.status || '').trim().toLowerCase()));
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
    const hits = scanHardcodedPathsInText(name, text);
    if (hits.length > 0) {
      items.push({
        category: 'entry-hygiene',
        severity: 'medium',
        target: hits[0].target,
        summary: `入口文件含硬编码本机绝对路径「${hits[0].pathFound}」`,
        suggestion: '替换为相对路径或环境变量占位，避免跨机器/跨环境失准',
      });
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
