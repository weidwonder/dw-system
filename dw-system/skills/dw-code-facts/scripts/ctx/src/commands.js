// commands.js — ctx 的命令层。基于 cards.js 的读取层做路由与匹配。
import fs from 'node:fs';
import path from 'node:path';
import {
  loadCards,
  loadDomainCards,
  loadDependencyCards,
  loadDependencies,
  loadAllCards,
  loadRegistry,
  registryConflicts,
  makeCite,
  confirmedAtOf,
  cardFreshness,
  dependencyFreshness,
  UNDECLARED_FRESHNESS,
} from './cards.js';
import { isDeprecationSectionTitle } from './probe.js';

/** 粗分词：按空白与常见标点切，去掉过短 token。 */
function tokenize(text) {
  return (text || '')
    .split(/[\s,，。、;；:：/()（）\[\]【】"'`]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

/** 统计 tokens 在 haystack 中命中的个数。 */
function scoreHits(haystack, tokens) {
  const h = haystack.toLowerCase();
  let s = 0;
  for (const t of tokens) if (h.includes(t.toLowerCase())) s += 1;
  return s;
}

/** 是否为模板占位内容（含【】的行视为未填，跳过）。 */
function isPlaceholder(line) {
  return /[【】]/.test(line);
}

/**
 * 段落里"这一行是写给人看的说明，不是数据"——MUST 在逐行抽条目前剔掉。
 * card 模板自己就在废弃段里放了三行 `>` 引导语和一张示例表的表头，
 * 它们不含【】占位，于是会原样变成 out-of-scope 警告里的"废弃项"：
 * 实测一张只有两条真实废弃项的 card，警告里 8 条有 6 条是噪音，
 * 而表头/分隔行对**任何**采用表格形态的 card 都必然出现（模板恰恰推荐表格形态）。
 * 这一栏是本层的立身之本，被稀释成噪音后 agent 就开始跳读。
 */
function isProseLine(line) {
  const t = line.trim();
  if (t.startsWith('>')) return true;                       // 引用块：模板的引导说明
  if (/^\|?\s*:?-{2,}/.test(t) && /^[|\s:-]+$/.test(t)) return true;  // 表格分隔行
  if (/^\|/.test(t) && /废弃项|改用|为什么|原因|替代/.test(t) && !/`/.test(t)) return true; // 表头（无反引号实体）
  if (/^#{1,6}\s/.test(t)) return true;                      // 段内小标题
  return false;
}

/** 取 card 中〈陷阱项〉（旧模板为"废弃 / 中间产物标记"）段落的真实条目，跳过占位与说明行。 */
function deprecationMarkers(card) {
  const key = Object.keys(card.sections).find(isDeprecationSectionTitle);
  if (!key) return [];
  return card.sections[key]
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*]\s*/, '').trim())
    .filter((l) => l.length > 0 && !isPlaceholder(l) && !isProseLine(l));
}

/**
 * discover：意图 → 应加载的 card 清单 + 命中的能力条目（均带 cite）+ out-of-scope 警告。
 * 匹配 card 全文与 registry 行，按命中分排序。
 * **registry 单独出结果**：最小合法 schema 只有三列、常常一张 card 都没有（"三行 registry 即可起步"），
 * 若只在 card 命中时才返回，registry-only 的项目会永远收到"未命中任何 card"。
 * out-of-scope 警告（"哪些是陷阱、别当权威用"）来自：命中 card 的〈陷阱项〉段，
 * 与 registry 中命中能力的"陷阱项（废弃或中间产物）"列——这是本层的立身之本，不能只在零命中时给。
 * @returns {{cards:Array, capabilities:Array, outOfScope:string[]}}
 */
export function discover(ctxDir, intent) {
  const tokens = tokenize(intent);
  const cards = loadAllCards(ctxDir);
  const registry = loadRegistry(ctxDir);
  const scored = [];
  const outOfScope = [];
  const capabilities = matchCapabilities(registry, tokens, outOfScope);
  // 冲突只对**本次命中**的能力报——全表扫会把无关冲突也堆进来，冲淡真正相关的那条。
  const hitCaps = new Set(capabilities.map((c) => (c.capability || '').trim().toLowerCase()));
  for (const c of registryConflicts(registry)) {
    if (!hitCaps.has(c.capability.trim().toLowerCase())) continue;
    outOfScope.push(`⚠ 能力「${c.capability}」在 registry 里有 ${c.canonicals.length} 条互相矛盾的权威实现（${c.canonicals.join(' / ')}）——MUST 先收敛 registry，MUST NOT 随手取一条当权威。`);
  }
  for (const card of cards) {
    let score = scoreHits(card.raw, tokens);
    // registry 中指向该仓库的能力，若命中 intent，给地图卡加权；域卡只按自己的正文计分，
    // 否则同仓的每张域卡都吃到同一份加权，排序就分不出哪个域真正相关。
    const relatedCaps = card.domain ? [] : registry.filter((r) => r.canonicalRepo === card.service);
    const capHits = relatedCaps.filter((r) => scoreHits(`${r.capability} ${r.businessMeaning}`, tokens) > 0);
    score += capHits.length * 2;
    if (score > 0) {
      const why = capHits.length
        ? `命中能力：${capHits.map((c) => c.capability).join('、')}`
        : '文本命中';
      const confirmedAt = cardFreshness(card);
      scored.push({
        service: card.service,
        domain: card.domain ?? null,
        origin: card.origin,
        score,
        why,
        freshness: confirmedAt,
        freshnessDeclared: confirmedAt !== UNDECLARED_FRESHNESS,
        cite: makeCite(card.path, bestSection(card, tokens) || '职责', confirmedAt),
      });
      // 命中 card 的废弃标记 → 逐条变成"别碰"警告
      for (const marker of deprecationMarkers(card)) {
        outOfScope.push(`${cardLabel(card)}: ${marker}（废弃/中间产物，别当权威用）`);
      }
    }
  }
  scored.sort((a, b) => b.score - a.score);
  if (scored.length === 0 && capabilities.length === 0) {
    outOfScope.push('未命中任何 card / 能力。请确认关键词，或该能力尚未登记（考虑补 capability-registry 一行 / 补 card）。');
  }
  return { cards: scored, capabilities, outOfScope };
}

/**
 * 匹配 registry 行：意图 → 能力条目（权威实现 + cite）。缺列一律跳过，不报错。
 * 命中行的"陷阱项"列直接进 outOfScope——这是最小 schema 里唯一的防误用装置。
 */
function matchCapabilities(registry, tokens, outOfScope) {
  const hits = [];
  for (const row of registry) {
    const haystack = [row.capability, row.businessMeaning, row.canonicalApi, row.canonicalRepo]
      .filter(Boolean)
      .join(' ');
    const score = scoreHits(haystack, tokens);
    if (score <= 0) continue;
    const confirmedAt = confirmedAtOf(row.freshness);
    hits.push({
      capability: row.capability,
      canonical: [row.canonicalRepo, row.canonicalApi].filter(Boolean).join(' :: '),
      service: row.canonicalRepo || null,
      score,
      freshness: confirmedAt,
      freshnessDeclared: confirmedAt !== UNDECLARED_FRESHNESS,
      cite: makeCite('capability-registry.md', row.capability, confirmedAt),
    });
    if (row.deprecated && !isPlaceholder(row.deprecated) && !/^(无|none|n\/a|-)$/i.test(row.deprecated)) {
      // 按**成稿内容**去重，MUST NOT 逐行直接 push：模板同时给了三列最小表与十列完整表并写着
      // "填哪张都算"，同一能力在两张表各留一行是常见形态，逐行 push 会输出两条一字不差的警告。
      // 重复的警告不增加任何信息，只会让人把这一栏读成噪音——而这是最小 schema 里唯一的防误用装置。
      const line = `能力「${row.capability}」的陷阱项（废弃或中间产物，别当权威用）：${row.deprecated}`;
      if (!outOfScope.includes(line)) outOfScope.push(line);
    }
  }
  hits.sort((a, b) => b.score - a.score);
  return hits;
}

/** cite 锚点指向命中最多的段落；无段落命中时由调用方退回"职责"。 */
function bestSection(card, tokens) {
  let bestKey = null;
  let bestScore = 0;
  for (const [key, content] of Object.entries(card.sections)) {
    const s = scoreHits(`${key}\n${content}`, tokens);
    if (s > bestScore) {
      bestScore = s;
      bestKey = key;
    }
  }
  return bestKey;
}

/**
 * 输出里的来源标记。依赖仓的卡片一律带 `[依赖] ` 前缀，产品仓无前缀。
 *
 * 判据只读卡片对象的 `origin`（读取层按具名目录显式赋的值），MUST NOT 按路径子串或名字关键词猜。
 * 标记选 ASCII 方括号而不是 emoji 或全角符号：这一行同时要被人读、被 agent 读、被 `grep` 过滤，
 * 也要在 Windows 控制台不变形。
 *
 * `cardLabel` 与 `cli.js` 的 discover / search-semantic 两条人读行 MUST 共用本函数，
 * MUST NOT 在三处各拼一次前缀字符串——三份字面量必然漂移，而漂移后 agent 就分不出
 * 手里这条事实是本项目的还是外部上游的。
 */
export function originTag(origin) {
  return origin === 'dependency' ? '[依赖] ' : '';
}

/** 输出里指称一张卡：域卡写成 `仓库 › 域`，依赖仓的再带 `[依赖]` 前缀。 */
function cardLabel(card) {
  const base = card.domain ? `${card.service} › ${card.domain}` : card.service;
  return `${originTag(card.origin)}${base}`;
}

/**
 * getCard：取某个名字下的卡。四处来源，**顺序写死、产品仓在前**：
 * 域卡文件 `cards/<名>/<域>.md` → 依赖仓事实卡 `dependencies/<名>/<域>.md`
 * → 地图卡 `cards/<名>.md` 里同名的 `## ` 小节 → 依赖声明 `dependencies/<名>.md` 里同名的 `## ` 小节。
 * 不传 domain 时：有地图卡返回地图卡全文（另有同名依赖声明时带 `alsoDependency`），
 * 没有产品卡而有依赖声明则返回声明全文——一个上游只有一个入口文件。
 *
 * **顺序 MUST NOT 让调用方传参调整**：卡片层回答"本项目该信哪个实现"，本项目自己的事实是
 * 第一顺位；依赖仓事实是"我调的那个东西是什么样"，是第二顺位。
 *
 * **四处都没有时 MUST NOT 发 cite**（`cite: null` + `missing: true`，由 CLI 转成退出码 1）。
 * 体系铁律是"每条来自 card 的事实必须附 cite，无 cite 视为幻觉"——发一条锚点不存在的 cite
 * 等于给幻觉发通行证：下游拿它当已核实事实往 spec 里抄，而那个锚点点开是空的。
 *
 * 返回对象 MUST NOT 新增 `origin`：cite 路径已经以 `dependencies/` 开头，调用方据此即知来源，
 * 再加一个字段是同一事实的第二份表示。
 * @returns {{service, domain?, content, cite:string|null, missing?:true, available?:string[], alsoDependency?:true}|null}
 */
export function getCard(ctxDir, service, domain) {
  const card = loadCards(ctxDir).find((c) => c.service === service);
  const domainCards = loadDomainCards(ctxDir).filter((d) => d.service === service);
  const depCards = loadDependencyCards(ctxDir).filter((d) => d.service === service);
  const dep = loadDependencies(ctxDir).find((d) => d.upstream === service);
  if (!card && domainCards.length === 0 && depCards.length === 0 && !dep) return null;
  // 依赖侧的可用条目标 [依赖]：不标的话"这个域名在哪一侧"要靠猜，而两侧同名是允许的。
  const depAvailable = () => [...depCards.map((d) => `${d.domain}[依赖]`), ...(dep ? Object.keys(dep.sections).map((s) => `${s}[依赖]`) : [])];
  if (!domain) {
    if (card) {
      const hit = { service, content: card.raw, cite: makeCite(card.path, '全文', cardFreshness(card)) };
      // 名字同时命中产品仓与依赖侧：产品仓优先，但 MUST NOT 静默吞掉另一侧。
      if (dep) hit.alsoDependency = true;
      return hit;
    }
    if (domainCards.length === 0 && dep) {
      return { service, content: dep.raw, cite: makeCite(dep.path, '全文', dependencyFreshness(dep.raw)) };
    }
    const available = [...domainCards.map((d) => d.domain), ...depCards.map((d) => `${d.domain}[依赖]`)];
    return {
      service,
      content: `（${service} 没有地图卡 cards/${service}.md，只有域卡：${available.join(', ')}）`,
      cite: null,
      missing: true,
      available,
    };
  }
  const domainCard = domainCards.find((d) => d.domain === domain);
  if (domainCard) {
    return { service, domain, content: domainCard.raw, cite: makeCite(domainCard.path, '全文', cardFreshness(domainCard)) };
  }
  const depCard = depCards.find((d) => d.domain === domain);
  if (depCard) {
    return { service, domain, content: depCard.raw, cite: makeCite(depCard.path, '全文', cardFreshness(depCard)) };
  }
  const content = card ? card.sections[domain] : undefined;
  if (content !== undefined) return { service, content, cite: makeCite(card.path, domain, cardFreshness(card)) };
  const depSection = dep ? dep.sections[domain] : undefined;
  if (depSection !== undefined) {
    return { service, content: depSection, cite: makeCite(dep.path, domain, dependencyFreshness(dep.raw)) };
  }
  const available = [...domainCards.map((d) => d.domain), ...(card ? Object.keys(card.sections) : []), ...depAvailable()];
  return {
    service,
    content: `（未找到段落 "${domain}"，可用段落：${available.join(', ')}）`,
    cite: null,
    missing: true,
    available,
  };
}

/**
 * findScenes：从 engineering-context/scenes/*.md 匹配业务场景。目录不存在则返回 []。
 */
export function findScenes(ctxDir, keywords) {
  const dir = path.join(ctxDir, 'scenes');
  if (!fs.existsSync(dir)) return [];
  const tokens = tokenize(Array.isArray(keywords) ? keywords.join(' ') : keywords);
  return fs
    .readdirSync(dir)
    // README.md 是给人看的场景索引，不是场景本身；它汇集各场景关键词，几乎必命中，须排除。
    .filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md')
    .map((f) => {
      const raw = fs.readFileSync(path.join(dir, f), 'utf8');
      return { scene: path.basename(f, '.md'), score: scoreHits(raw, tokens), path: path.join('scenes', f) };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
}

/**
 * listServices：列出已登记的服务（来自 cards）与能力（来自 registry）。
 * **没有 card 的 registry 能力也要列出**：最小 schema 常常一张 card 都没有，
 * 若只按 card 列，registry-only 项目的 list-services 会空，看上去像"这个项目没有卡片层"。
 * 只列地图卡；域卡以 `domains` 挂在它的仓库下。
 * @returns {Array<{service:string|null, hasCard:boolean, domains?:string[], capabilities:string[]}>}
 */
export function listServices(ctxDir) {
  const registry = loadRegistry(ctxDir);
  const cards = loadCards(ctxDir);
  const out = cards.map((c) => ({
    service: c.service,
    hasCard: true,
    domains: c.domains,
    capabilities: registry.filter((r) => r.canonicalRepo === c.service).map((r) => r.capability),
  }));
  const covered = new Set(cards.map((c) => c.service));
  const rest = new Map(); // service(或 null) -> 能力名数组
  for (const r of registry) {
    const svc = r.canonicalRepo || '';
    if (covered.has(svc)) continue;
    if (!rest.has(svc)) rest.set(svc, []);
    rest.get(svc).push(r.capability);
  }
  for (const [svc, capabilities] of rest) {
    out.push({ service: svc || null, hasCard: false, capabilities });
  }
  return out;
}

/**
 * initScaffold：在 targetDir 下生成 engineering-context/ 骨架。
 * **初始化一律跑完整形态**（dw-workflow 的 `references/init-初始化.md` 第 5b 步）：cards/ 目录必须从第一天就在，
 * 否则第一次补卡的 agent 还要先决定目录放哪。骨架里只有模板占位行，那是正常起步态，
 * 内容按任务渐进补齐（`references/代码事实纪律.md` §4）。
 * `{ minimal: true }` 仍可用、行为不变，但**不再是推荐路径**：它只生成 `capability-registry.md`，
 * 适合"手工在既有项目上先落三行 registry"这类场景。
 * @param {string} targetDir
 * @param {{minimal?:boolean}} [opts]
 * @returns {{base:string, files:string[]}} base=engineering-context 绝对路径，files=本次确保存在的相对文件名
 */
export function initScaffold(targetDir, opts = {}) {
  const base = path.join(targetDir, 'engineering-context');
  if (opts.minimal) {
    fs.mkdirSync(base, { recursive: true });
    writeIfAbsent(path.join(base, 'capability-registry.md'), MINIMAL_REGISTRY_STUB);
    // .gitignore MUST 一起生成：`--minimal` 落完 registry 之后手写 probe-set
    // 再跑 `ctx probe`，`.index/probe-history.json` 就会变成未忽略的脏文件。
    // 那个文件是本地衰减历史，不该入库，也不该每次 git status 都跳出来。
    writeIfAbsent(path.join(base, '.gitignore'), GITIGNORE_STUB);
    return { base, files: ['capability-registry.md', '.gitignore'] };
  }
  fs.mkdirSync(path.join(base, 'cards'), { recursive: true });
  writeIfAbsent(path.join(base, 'cards', '.gitkeep'), '');
  fs.mkdirSync(path.join(base, 'dependencies'), { recursive: true });
  writeIfAbsent(path.join(base, 'dependencies', 'README.md'), DEPENDENCIES_README_STUB);
  fs.mkdirSync(path.join(base, 'scenes'), { recursive: true });
  writeIfAbsent(path.join(base, 'scenes', 'README.md'), SCENES_README_STUB);
  writeIfAbsent(path.join(base, 'capability-registry.md'), REGISTRY_STUB);
  writeIfAbsent(path.join(base, 'probe-set.md'), PROBE_STUB);
  writeIfAbsent(path.join(base, 'glossary.md'), GLOSSARY_STUB);
  writeIfAbsent(path.join(base, 'runtime-env.md'), RUNTIME_ENV_STUB);
  writeIfAbsent(path.join(base, 'README.md'), CTX_README_STUB);
  writeIfAbsent(path.join(base, '.gitignore'), GITIGNORE_STUB);
  return {
    base,
    files: [
      'capability-registry.md',
      'cards/',
      'dependencies/README.md',
      'scenes/README.md',
      'probe-set.md',
      'glossary.md',
      'runtime-env.md',
      'README.md',
      '.gitignore',
    ],
  };
}

function writeIfAbsent(file, content) {
  if (!fs.existsSync(file)) fs.writeFileSync(file, content, 'utf8');
}

const SCENES_README_STUB = `# 场景索引

> 场景蓝图按 dw-code-facts skill 的 assets/context-layer/scene-blueprint.md 生产，
> 落 \`scenes/<场景名>.md\` 即可被 \`ctx find-scenes\` 检索（本索引文件不参与检索）。
> 每收一张蓝图，在下面登记一行：场景名 + 一句话业务口径 + 文件路径。
`;

// 注意：以下四个 stub 是 assets/context-layer/ 同名模板的精简副本（init 脚手架用）。
// 改 assets 模板须同步这里，反之亦然——两处漂移会让脚手架与文档教的模板不一致。

// `ctx init --minimal` 用：registry 的最小起步形态，只有三列。
const MINIMAL_REGISTRY_STUB = `# Capability Registry — 能力到权威实现的映射（最小形态）

> 代码事实层的起步形态：**三列即可用，三行即可起步**。事实以**合入后的源码**为准，别从 PRD 生成（PRD 只作 scope + 业务语境）。
> 其余列（业务含义 / 权威仓库 / 兼容窗口 / owner / 测试入口 / freshness / 理由链）按需再加：
> \`ctx discover\` 对缺列**跳过而非报错**；没有 freshness 列时输出标注「未声明新鲜度」，不假定新鲜。
> **第三列 MUST NOT 省**——它是最小 schema 里唯一的防误用装置，省掉就挡不住"改错了那个"。
> 完整字段说明见 dw-code-facts skill 的 assets/context-layer/capability-registry.md。
> 只剩下面这行模板占位时 \`ctx list-services\` 为空——这是**正常起步态**，不是"这层没启用"：
> 内容按任务渐进补齐，要用哪个模块的事实就补哪个模块（见 dw-code-facts 的 references/代码事实纪律.md §4）。

| Capability | 权威实现 | 陷阱项（废弃或中间产物） |
|---|---|---|
| 【能力，如 背单词记录】 | 【现在该改/该调的那一个，如 POST /v2/word/record 或 src/word/record.ts】 | 【相似但不该用的旧实现，如 POST /v1/word/record；确实没有就写 无】 |
`;

const REGISTRY_STUB = `# Capability Registry — 产品能力到权威代码实体的映射

> 精简骨架；完整字段说明与填写指南见 dw-code-facts skill 的 assets/context-layer/capability-registry.md。
> 代码事实层（"信哪个"）的核心资产，**每个装了本体系的项目都维护它**。人工确认。
> 事实以源码为准，PRD 仅作 scope + 业务语境。每条带 freshness 与理由链。
> 只剩【】占位行是**正常起步态**：内容按任务渐进补齐（见 references/代码事实纪律.md §4），
> 表为空时不必告警，直接读源码或用代码图谱取事实。
> 下面两张表**填哪张都算，解析器会合并**（表头首列命中 Capability/能力的表全部解析）：
> 三列是 MUST，十列表里的其余列是 MAY——缺列跳过不报错，没有 freshness 列的条目输出标注「未声明新鲜度」。
> **第三列 MUST NOT 省**——它是最小 schema 里唯一的防误用装置，省掉就挡不住"改错了那个"。

## 最小合法 schema（起步用这个）

| Capability | 权威实现 | 陷阱项（废弃或中间产物） |
|---|---|---|
| 【能力，如 背单词记录】 | 【现在该改/该调的那一个，如 POST /v2/word/record 或 src/word/record.ts】 | 【相似但不该用的旧实现，如 POST /v1/word/record；确实没有就写 无】 |

## 能力表（完整形态）

| Capability | 业务含义 | 权威仓库 | 权威接口(含版本) | 废弃/中间产物替代 | 兼容窗口 | owner | 测试入口 | freshness(最近确认) | 理由链 |
|---|---|---|---|---|---|---|---|---|---|
| 【能力】 | 【含义】 | 【repo】 | 【POST /v2/xxx】 | 【旧接口不可用】 | 【切点】 | 【owner】 | 【测试入口】 | 【YYYY-MM-DD / PR】 | 【诞生压力】 |
`;

// engineering-context/.gitignore：`ctx probe` 会把通过率历史写进 .index/probe-history.json——
// 那是机器状态，随每次跑门禁变动，入库只会制造 diff 噪音与合并冲突。
// 写在 engineering-context/ 内部而不是项目根的 .gitignore：脚手架不该去改用户项目根的文件。
const GITIGNORE_STUB = `# ctx 的机器状态（ctx probe 的通过率历史等），随每次运行变动，不入库。
.index/
`;

const PROBE_STUB = `# Frozen Probe Set — 上下文层防腐检测题集

> 精简骨架；完整题型示例与 authority_refs 自防腐机制见 dw-code-facts skill 的 assets/context-layer/probe-set.md。
> 冻结、可打分、每发布周期重跑（\`ctx probe\`）。种子题取自真实歧义案例，有已知正确答案。
> 机器可判题型分两类：
> **A. context 层题型**（读 cards/registry）
>   capability-mapping —— 输入=能力名，期望=\`权威仓库 :: 权威实现\`（门禁按 registry 求解并比对）。
>     registry 是**三列最小 schema**（没有"权威仓库"列）时，期望串**只写权威实现**即可：
>     仓库维度不存在、无从比对，门禁只判权威实现；此时写成 \`repo :: api\` 反而恒失败，污染棘轮基线。
>   deprecated-trap    —— 输入=接口/实体，期望=\`deprecated\`（门禁须从 cards/registry 判其为废弃；被当 canonical 即失败）。
> **B. 零上下文交接题型**（读项目自身文件；项目根取 \`ctx probe\` 的运行目录，\`--dir\` 只改 engineering-context 的位置）
>   requirement-reachable  —— 输入=需求真相源 \`路径\` 或 \`路径#小节\`，期望=\`≤2 跳\`（写数字即改上限）。
>                             入口文档=仓库根 README*.md 与 docs/index.md，从入口沿链接 BFS。
>   architecture-reachable —— 同上，指向架构真相源。
>   implementation-usable  —— 输入=架构节 \`路径#小节\`，期望=\`usable\`。判定是**叠加**不是择一：
>                             架构节里列出的模块路径（反引号代码片段或相对链接）**无条件**均需存在；
>                             探测到代码图谱再叠加一项 \`.codegraph/codegraph.db\` 非空可查询。
>                             registry 有已登记条目时只追加一条说明性 note，**不参与 pass/fail**。
>   rationale-traceable    —— 输入=索引路径（默认 docs/index.md），期望=\`全部非空\`：
>                             索引**现行区**（非"归档"标题下）链到的各 spec，frontmatter \`authority_refs\` 均非空。
>   类型名可写中文题名：需求真相源可达 / 架构真相源可达 / 实现真相源可用 / 设计理由可追。
>   常见失败串：\`NO-ENTRY-DOC\` / \`MISSING:<路径>\` / \`ANCHOR-MISSING:<路径>#<锚点>\` / \`UNREACHABLE(>N 跳)\` / \`NO-SPEC-LINK\`。
>   零条目不算通过：架构节抽不到模块路径、索引现行区一篇 spec 都没链到，一律判 FAIL——那是假门禁。

## 探针
> 列 severity（blocking=零容忍 / scored=计入加权通过率）、weight（scored 权重，默认 1）、status（正常留空；权威面变更待重认填 needs-reconfirm、退役填 quarantined，均暂不计分）可选。
| # | 类型 | 输入 | 期望 | severity | weight | status |
|---|---|---|---|---|---|---|
| 1 | capability-mapping | 【能力名，如 背单词记录】 | 【repo :: POST /v2/xxx；最小 schema 只写 POST /v2/xxx】 | scored | 1 | |
| 2 | deprecated-trap | 【废弃接口，如 POST /v1/xxx】 | deprecated | blocking | 1 | |
| 3 | requirement-reachable | 【需求真相源，如 docs/index.md 或 README.md#需求】 | ≤2 跳 | blocking | 1 | |
| 4 | architecture-reachable | 【架构真相源，如 README.md#架构与边界】 | ≤2 跳 | blocking | 1 | |
| 5 | implementation-usable | 【架构节，如 README.md#架构与边界】 | usable | scored | 2 | |
| 6 | rationale-traceable | 【索引路径，默认 docs/index.md】 | 全部非空 | scored | 2 | |

## 基线（棘轮）
> 已知、暂时容忍的失败项（按 # 列）。规则：**只许变短**——基线外新增失败即 RED；基线内已修复也 RED（强制删除该条）。
> 编号 MUST **独立成行**：\`- 12\` / \`* #12\` / \`1. 12\` / \`- [ ] 12\` / 表格首列 \`| 12 |\` 都认。
> 夹在句子里的编号（\`- 探针 3：容忍到 2026-09\`）不认，会被单独警告——漏读一条基线就是假 RED。
> 复核记录照常写，行内的日期与 issue 号不会被误当编号。
（空）
`;

const GLOSSARY_STUB = `# Glossary — 领域词汇表

> 精简骨架；完整维护说明见 dw-code-facts skill 的 assets/context-layer/glossary.md。
> 纯词汇表，禁实现细节：glossary 管说法一致，card 管事实权威，registry 管能力落点。
> 条目里出现表/接口/类名即为越界，移去 card。同义词列供 synonyms.md 参考。

| 术语 | 定义（一句话，业务语言） | 同义词/曾用名（标明弃用） | 易混淆项（差异一句话） | 备注 |
|---|---|---|---|---|
| 【术语】 | 【业务定义】 | 【曾用名（弃用）】 | 【≠ 某相近概念】 | 【】 |
`;

// dependencies/README：assets/context-layer/dependency.md 的精简副本（同步约定同上）。
const DEPENDENCIES_README_STUB = `# 依赖声明目录

每个被本项目调用的上游（SDK / 服务 / 共享库）一份 \`<上游名>.md\`——文件名取依赖清单文件里的包名 / 模块名，
服务类上游取 registry 里的仓库名；文件名含 / 的（npm scoped 包）把 / 替换成 __；**声明文件本身 MUST NOT 造子目录**，
\`dependencies/<上游名>/\` 是依赖仓事实卡的专用目录。它写"本项目用了上游什么"，是卡片的反向；升级上游时与上游仓库根
\`CHANGELOG.md\` 的 \`不兼容\` 条目按接口名取交集即得影响面。

最小五项（缺一项等于没写）：上游与当前版本 / 用到的部分（接口名，与上游 CHANGELOG 同名）/
调用点（每个接口至少一处 \`文件:行\`）/ 注意事项（没有写 无）/ 确认时间。
最小五项从**本项目源码**读出，MUST NOT 从上游文档或 PRD 抄；可选跨仓元信息（作用域 / 仓库地址 / 目标分支 / 允许版本范围）
单仓可省，接入多仓工作区（如 \`repo_bulk\`）时可取自集群登记表，仓库地址禁止含明文凭据。
读到或改到对某上游的调用而它还没有声明时当场补、随分支提交；只增不减，与源码不符就地修正并更新确认时间。
判据与升级处置顺序见 dw-code-facts 的 references/代码事实纪律.md §10.2，
模板见 assets/context-layer/dependency.md。

\`\`\`markdown
# 依赖声明：<上游名>

- 上游与当前版本：<包名或仓库名> @ <版本>
- 确认时间：YYYY-MM-DD
- 作用域：作用域内（可选，缺省 外部）
- 仓库地址：<无明文凭据 Git URL>（可选）
- 目标分支：<分支名>（可选，缺省上游主分支）
- 允许版本范围：<SemVer 范围>（可选，缺省 1.x+ 同主版本、0.x 同次版本）

## 用到的部分
| 接口名 | 调用点（文件:行） | 注意事项 |
|---|---|---|
| createOrder | src/order/service.ts:41 | 依赖默认 currency=CNY，上游改成必填时这里要显式传 |
\`\`\`

**依赖仓事实卡** \`dependencies/<上游名>/<域>.md\`：读了上游源码得到的、只有读源码才知道的判断（哪个是权威、
哪个是陷阱、有什么约束），一个业务域一张，写法与产品仓的业务域卡完全相同（四节固定，模板
\`assets/context-layer/card-domain.md\`）。落一张就在 \`<上游名>.md\` 新增的〈业务域地图〉节里登记一行；
\`ctx get-card <上游名> <域>\` 取它，\`ctx discover\` / \`ctx search-semantic\` 的命中行带 \`[依赖]\` 前缀。
上游源码不在本项目里，这类卡整卡跳过 cite 校验——正因如此它 MUST NOT 记本项目的调用点，
调用点唯一的家是上面的〈用到的部分〉表。
`;

const RUNTIME_ENV_STUB = `# Runtime Env — 运行态测试环境与异构评审配置

> 运行态自验证闭环（本地或远程测试环境）与可选异构跨模型对抗评审的唯一配置落点；完整说明见 dw-code-facts skill 的 assets/context-layer/runtime-env.md。
> 「运行态测试环境」各字段保持 \`【】\` 占位时视为**未配置**：流程自动跳过运行态自闭环，不告警、不阻断。
> **严禁在本文件写入任何明文密码、Token、API Key 或私钥**；凭据一律写环境变量名或已被 \`.gitignore\` 忽略的 \`secrets/\` 路径。

## 运行态测试环境

- 环境类型：【local / remote-url / remote-ssh】
- 访问地址（前端或服务入口）：【如 http://127.0.0.1:3000 或 https://staging.example.com】
- 启动 / 同步部署命令：【如 pnpm dev，或远端构建与重启脚本】
- 浏览器 / CDP 观测入口：【如 playwright / http://127.0.0.1:9222；无界面写 无】
- 服务端日志观测命令：【如 ssh test-host "tail -n 200 /var/log/app.log"；本机写日志路径或命令】
- 凭据引用方式：【如 环境变量 TEST_API_TOKEN 或 tests/fixtures/login/secrets/account.json；无写 无】
- 允许操作范围与安全红线：【如 仅允许操作测试租户 test_sandbox，禁止清库或触碰生产地址】

## 异构跨模型对抗评审（可选）

> 留空或保持 \`【】\` 占位时，按 \`dw-review-gate\` 的 \`评审门禁.md\` §异构跨模型对抗复核 顺序依次回退环境变量 \`DW_CROSS_REVIEW_CMD\`、本机异构只读 CLI；均不可用时诚实降级为单模型评审，不阻断。

- 只读评审命令模板：【如 <异构只读CLI> --sandbox read-only -（优先经标准输入或临时文件传递 prompt，禁止未转义拼接 shell）；也可通过环境变量 DW_CROSS_REVIEW_CMD 注入】
- 并发与用量约束：【如 并发上限 3、连续派发间隔 ≥30s、周用量 ≥80% 先暂停询问】
`;

const CTX_README_STUB = `# engineering-context

代码事实的语义层（"信哪个"）——装了 dw 体系的项目一律维护它。
卡片按业务域分：每仓一张地图卡 cards/<repo>.md，每个业务域一张域卡 cards/<repo>/<域>.md；写完跑 \`ctx lint-cards\`。
用 \`ctx\` 查询：discover / get-card / find-scenes / list-services；每条事实带 cite，
本项目用了别人什么记在 dependencies/<上游名>.md（升级上游时与上游 CHANGELOG 取交集）；
没写 freshness 的会标「未声明新鲜度」，不当作新鲜用。
**内容渐进补齐**：登记表有数据时先查卡片，否则直接读源码；发现陷阱或跨模块约定时补卡
（判据与最小形态见 dw-code-facts 的 references/代码事实纪律.md §4）。
只剩【】模板占位行是正常起步态，不必告警。
结构与字段设计见 dw-code-facts 的 references/engineering-context设计.md。
`;
