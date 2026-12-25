// audit-common.js — `ctx gate` 与 `ctx gc` 共享的纯工具与常量（零依赖，跨平台）
import fs from 'node:fs';
import path from 'node:path';

export const SKIP_DIRS = new Set([
  'node_modules', '.git', '.worktrees', 'target', 'dist', 'out', '.tmp', '.index', 'vendor',
]);
export const SOURCE_DIRS = ['src', 'packages', 'apps'];
export const SOURCE_EXT_RE = /\.(ts|tsx|js|mjs|cjs|rs|py|go|java|kt|cs)$/i;
export const TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__|spec)\/|\.(?:test|spec)\.[^/]+$|_test\.[^/]+$/i;
export const HARDCODED_PATH_RE = /(?<![A-Za-z0-9_])([A-Za-z]:[\\/][^\s`"'()）;；,，]+|\\\\[A-Za-z0-9._-]+\\[^\s`"'()）;；,，]+|\/(?:Users|home)\/[A-Za-z0-9._-]+\/[^\s`"'()）;；,，]+)/;

export const posix = (p) => String(p || '').replace(/\\/g, '/');

export function resolveProjectRoot(ctxDir, explicitRoot) {
  if (explicitRoot) return path.resolve(explicitRoot);
  if (ctxDir) return path.dirname(path.resolve(ctxDir));
  return process.cwd();
}

export function countTextLines(text) {
  if (!text) return 0;
  const trimmedTrailing = text.endsWith('\r\n')
    ? text.slice(0, -2)
    : (text.endsWith('\n') ? text.slice(0, -1) : text);
  if (!trimmedTrailing) return 0;
  return trimmedTrailing.split(/\r?\n/).length;
}

export function walkFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(p, predicate, out);
    else if (predicate(p)) out.push(p);
  }
  return out;
}

export function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
    if (kv) fm[kv[1]] = kv[2].replace(/^['"]|['"]$/g, '').trim();
  }
  return fm;
}

export function scanHardcodedPathsInText(label, text) {
  const hits = [];
  let inFence = false;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { inFence = !inFence; continue; }
    if (inFence || /[【】]/.test(line)) continue;
    const m = line.match(HARDCODED_PATH_RE);
    if (m) hits.push({ target: `${label}:${i + 1}`, pathFound: m[1] });
  }
  return hits;
}

/** 把相对 `docs/` 的 markdown 链接目标归一为 `spec/foo.md` 形态，忽略外链与锚点。 */
export function normalizeDocLink(rawHref) {
  const cleaned = String(rawHref || '').trim().replace(/^<|>$/g, '').split('#')[0].split('?')[0].trim();
  if (!cleaned || /^[a-z]+:/i.test(cleaned) || cleaned.startsWith('../')) return null;
  const norm = posix(cleaned).replace(/^\.\//, '').replace(/^docs\//, '');
  return norm || null;
}

/** 提取文本中全部 markdown 链接 `[...](href)` 归一后的相对 `docs/` 路径集合。 */
export function extractMarkdownDocLinks(text) {
  const set = new Set();
  const re = /\[[^\]]+\]\(([^)]+)\)/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    const norm = normalizeDocLink(m[1]);
    if (norm) set.add(norm);
  }
  return set;
}

/**
 * 仅提取 `docs/index-archive.md` 中被归档文档本体链接（表格第 1 列或无序列表首链接），
 * 跳过表格第 3 列「口径去了哪」里的现行替代文档指路链接，避免把现行文档误判为已归档。
 */
export function extractArchivePrimaryLinks(arcText) {
  const set = new Set();
  const lines = String(arcText || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (t.startsWith('|')) {
      if (/^\|[\s:|-]+\|$/.test(t)) continue;
      if (/^\|[\s:|-]+\|$/.test((lines[i + 1] || '').trim())) continue;
      const firstCell = t.replace(/^\|/, '').split('|')[0] || '';
      for (const link of extractMarkdownDocLinks(firstCell)) set.add(link);
    } else if (/^[-*+]\s+/.test(t)) {
      const m = t.match(/\[[^\]]+\]\(([^)]+)\)/);
      if (m) {
        const norm = normalizeDocLink(m[1]);
        if (norm) set.add(norm);
      }
    }
  }
  return set;
}
