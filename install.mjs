#!/usr/bin/env node
// dw-system 安装器（跨平台，需要 Node.js 与 Git）
//
// 作用：
//   1) 从 GitHub 获取指定版本，把所有 skill 复制进 <目标项目>/.agents/skills/
//      （Antigravity、Codex、OpenCode、ZCode、WorkBuddy 等通用项目级 skills 目录），
//      或按 --global 与 --targets 安装到用户级全局目录。
//   2) 为 Codex 写入项目级 AGENTS.md 覆盖指令，或按用户选择通过 Codex CLI 全局卸载冲突插件。
//   3) 在目标项目 .gitignore 幂等追加所有已安装 skill 目录与版本 stamp，
//      避免本体系随目标仓库提交；并询问一次 docs/ 与 engineering-context/
//      要不要提交进 git（默认提交，不写进标记块），结果记在块内、只问一次。
//   4) 把 skill 自带的 ctx CLI 全局链接成 `ctx` 命令（失败降级为 node 兜底调用提示）。
//   5) 检查 codegraph（外部代码知识图谱 CLI）是否为最新，缺失则装、更旧则升，
//      接线到 agent 并对目标项目建立索引。
//
// 用法：
//   node install.mjs [目标目录] [选项]   （或 ./install.mjs [目标目录]）
//
// 选项：
//   --global           装到用户级全局 skills 目录（跨项目共享）
//   --targets=<list>   指定全局目标工具（逗号分隔或 all，默认 agy,codex）
//   --yes, -y          跳过交互确认
//   --keep=<key>       保留插件，并撤销安装器此前写入的约束；可多次
//   --no-plugins       只装 skill，不改任何冲突插件/技能设置
//   --repo=<url>       安装源 Git 仓库（默认官方 GitHub 仓库）
//   --ref=<name>       安装版本：分支或标签（默认取安装器自带 VERSION 对应的 tag）
//   --source-dir=<dir> 使用本地仓库源码（仅用于开发和测试）
//   --no-ctx-link      跳过把 skill 自带的 ctx CLI 链接成全局命令
//   --no-codegraph     跳过 codegraph 的检查、安装、接线与建索引
//   --install-hooks    在目标项目安装受管 Git pre-commit 与 Harness 薄钩子（不覆写用户自写钩子）
//   --docs-in-git=<yes|no>
//                      docs/ 与 engineering-context/ 是否提交进 git（不传则问一次，默认 yes）
//   --codegraph-location=<local|global>
//                      codegraph 接线范围（默认 local，只影响本项目）
//   --dry-run          只打印将做什么，不落盘
//   -h, --help         显示帮助
//
// 依据：
//   Codex CLI：
//   默认不修改用户级全局插件配置，改用项目 AGENTS.md 约束自动触发；
//   用户显式选择全局卸载时，通过 Codex CLI 的 plugin list/remove 操作，影响所有项目。

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { tmpdir, homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const DEFAULT_REPO = 'https://github.com/weidwonder/dw-system.git';
// 严格符合 SemVer 2.0：拒绝纯数字段前导零（如 01.0.0、1.0.0-01），允许含字母/连字符的预发布段（如 0a、alpha.1）
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/;
const SEMVER_MD_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?\.md$/;

// 安装器自身所在目录。npm 包（package.json 的 files 带上 dw-system/VERSION）与 git 检出里，
// install.mjs 都与 dw-system/ 同级，所以同一条相对路径在两种形态下都成立。
const SELF_DIR = path.dirname(fileURLToPath(import.meta.url));

// 默认安装版本【绑定到安装器自带的 VERSION】：npx 拉到哪个版本的 install.mjs，
// 就默认装哪个版本的 skill。此前默认 main 会让"npx 包版本"与"技能源版本"各走各的——
// 用旧包能装到新技能、用新包也可能装到尚未发布的 main HEAD，版本 stamp 与实际内容对不上。
// 读不到 VERSION（例如把 install.mjs 单独拷了出来）时退回 main。
const SELF_VERSION = readVersionFile(path.join(SELF_DIR, 'dw-system', 'VERSION'));
const FALLBACK_REF = 'main';
const DEFAULT_REF = SELF_VERSION ? `v${SELF_VERSION}` : FALLBACK_REF;

// 伴生 skill：本体系不收录其内容，只负责"装上并保持新"。
// 装到【用户级】目录（跨项目共享一份），不进目标项目、不写目标项目 .gitignore。
// 版本取自其 SKILL.md frontmatter 的 metadata.version。
const COMPANION_SKILLS = [
  {
    name: 'agentic-principle',
    repo: 'https://github.com/weidwonder/agentic-principle.git',
    ref: 'main',
    subdir: 'agentic-principle', // skill 本体在仓库的这个子目录里
    why: 'dw-workflow 判定需求命中 agent 架构面时必须加载：架构选型 / 系统提示词 / 注意力负载 / 步骤级测试与评测',
  },
  {
    name: 'skill-principle',
    repo: 'https://github.com/weidwonder/skill-principle.git',
    ref: 'main',
    subdir: 'skill', // skill 本体在仓库的这个子目录里（仓库根是开发工程，含 dist/ docs/ 等）
    why: 'dw-workflow 判定需求命中 skill 文档面时必须加载：建设路径定 skill 的结构与 description，审查路径承担代码评审门的 skill 原则轴',
  },
];

// ctx：本体系自带的 Engineering Context 查询 CLI，随 dw-workflow skill 一起复制进目标项目。
// 它是零依赖 Node 脚本，复制完就能用——但只有 `node <路径>/src/cli.js` 一种调用方式。
// 而 skill 的文档（dw-code-facts 的 SKILL.md 与 references、注入目标项目的标记块）
// 通篇写 `ctx <命令>`：命令不在 PATH 上时，使用者（尤其是 AI agent）极易把"which ctx 为空"
// 误判成"Engineering Context 不可用"，退化成裸 grep 旧代码——任何项目里都明令禁止这么干。
// 所以安装器把它 npm link 成全局命令。
// 链接失败绝不能让安装失败：ctx 本体已经随 skill 落盘，降级为打印 node 兜底调用方式即可。
const CTX = {
  bin: 'ctx',
  skill: 'dw-code-facts',        // ctx 随这个 skill 落盘
  subdir: path.join('scripts', 'ctx'),
  // `ctx --help` 首行的固定串。`ctx` 是很常见的命令名，必须据此确认 PATH 上那个确实是本体系的，
  // 既避免 npm link 悄悄顶掉用户自己的同名命令，也避免把别人的 ctx 当成"验证通过"谎报成功。
  signature: 'Engineering Context CLI',
  why: '查 Engineering Context 代码事实层（任何项目都必备）的入口：find-scenes / discover / get-card，替代 grep 旧代码',
};
const CTX_CMD_TIMEOUT_MS = 5 * 60 * 1000;

// codegraph：外部代码知识图谱 CLI（github.com/colbymchenry/codegraph）。
// 本体系不收录其内容，只负责三件事——保持最新、接线到 agent、给目标项目建索引。
// 它给 AI 的是可查询的代码事实（explore / impact / callers），装成索引即启用**代码图谱**。
// 与 Engineering Context 卡片层不冲突也不同级：代码图谱答"找得到吗"（符号、调用链、影响面），
// 是探测到索引才启用的可选加速面；卡片层答"信哪个"（card + cite 仍是权威口径），无条件必备。
// codegraph 只是找现状代码的通道，MUST NOT 拿它替代卡片。
const CODEGRAPH = {
  bin: 'codegraph',
  npmPackage: '@colbymchenry/codegraph',
  repo: 'https://github.com/colbymchenry/codegraph',
  indexDir: '.codegraph',   // 索引落在目标项目这个目录里
  dbFile: 'codegraph.db',   // 索引本体是本机 SQLite 库，据它判断索引是否真的建成
  why: '给 AI 一层可查询的代码事实：explore / impact / callers，替代 grep 式盲找',
};
// 子进程超时：装包与接线是分钟级；建索引在大仓库上更久，给足一小时。
const CODEGRAPH_CMD_TIMEOUT_MS = 15 * 60 * 1000;
const CODEGRAPH_INDEX_TIMEOUT_MS = 60 * 60 * 1000;

// 可扩展的全局 Harness 目标表：每项声明一个工具的用户级 skills 目录。
// 后续接入新工具只需在此表追加一行。
const HARNESS_TARGETS = Object.freeze([
  { id: 'agy',       label: 'Antigravity', globalDir: ['.gemini', 'config', 'skills'],    defaultGlobal: true },
  { id: 'codex',     label: 'Codex',       globalDir: ['.codex', 'skills'],               defaultGlobal: true },
  { id: 'zcode',     label: 'ZCode',       globalDir: ['.zcode', 'skills'],               defaultGlobal: false },
  { id: 'opencode',  label: 'OpenCode',    globalDir: ['.config', 'opencode', 'skills'],  defaultGlobal: false },
  { id: 'workbuddy', label: 'WorkBuddy',   globalDir: ['.workbuddy', 'skills'],           defaultGlobal: false },
]);
const HARNESS_TARGET_MAP = new Map(HARNESS_TARGETS.map(t => [t.id, t]));
const DEFAULT_HARNESS_TARGETS = HARNESS_TARGETS.filter(t => t.defaultGlobal);

// 与本流程冲突的插件：会抢流程或强制前置。
const CODEX_CONFLICTS = [
  { key: 'superpowers@openai-api-curated', short: 'superpowers', skillPrefix: 'superpowers:', reason: 'Codex 插件版 superpowers 会通过 skill 规则强制前置，和本流程分流/执行规则冲突' },
];
const CODEX_PLUGIN_NAME = 'superpowers';
const CODEX_PLUGIN_IDS = new Set([
  'superpowers@openai-api-curated',
  'superpowers@openai-curated',
]);

// 版本 stamp 文件名：安装时写入目标 skills 目录，升级时据此判断是否需要迁移提示。
const VERSION_STAMP = 'dw-system.version';
// 显式版本化之前的旧安装（有 skill 无 stamp）一律按该版本处理。
const LEGACY_VERSION = '1.0.0';

const CODEX_GUARD_START = '<!-- dw-system:codex-conflicts:start -->';
const CODEX_GUARD_END = '<!-- dw-system:codex-conflicts:end -->';
// .gitignore 标记块：# 开头对 git 是注释行，机器可精确定位、可幂等替换。
const GITIGNORE_START = '# dw-system:gitignore:start';
const GITIGNORE_END = '# dw-system:gitignore:end';
// 由用户拍板是否入库的两个目录：docs/（本流程产出的 spec / plan / report）与
// engineering-context/（代码事实层）。它们是项目自己的产物，不像 skill 目录那样有唯一答案。
const PROJECT_DOCS_DIRS = ['/docs/', '/engineering-context/'];
// 决定记在 .gitignore 标记块内的一行注释里：# 开头对 git 是注释、无副作用，
// 且能把"上次选了提交"与"从来没问过"区分开——只看有没有忽略规则是分不开这两者的。
const PROJECT_DOCS_MARK = '# dw-system:project-docs-in-git=';
const WORKFLOW_MODE_START = '<!-- dw-workflow:start -->';
const WORKFLOW_MODE_END = '<!-- dw-workflow:end -->';
const HOOK_SCRIPT_MARKER = '# dw-system:hook:managed';
const HOOK_JSON_MANAGED_BY = 'dw-system';

// 入口文件最前面的提示块：只说一句「动手前先加载 dw-workflow」，规则本身仍在标记块与各 skill 里。
// 与标记块是两个独立的块，起止各认各的。
const WORKFLOW_HINT_START = '<!-- dw-workflow:hint:start -->';
const WORKFLOW_HINT_END = '<!-- dw-workflow:hint:end -->';
// 旧名字（体系更名为 dw-system 之前的 1.x / 2.x 安装）的唯一登记处：升级时据此识别并清理残留。
// 旧名字 MUST NOT 出现在本表之外——`test/installer-legacy-upgrade.test.mjs` 逐字核对。
const LEGACY = Object.freeze({
  systemName: 'ai-dev-system',
  skills: ['ai-dev-workflow', 'ai-prd'],
  versionStamp: 'ai-dev-system.version',
  workflowMarkers: ['<!-- ai-dev-workflow:start -->', '<!-- ai-dev-workflow:end -->'],
  codexGuardMarkers: ['<!-- ai-dev-system:codex-conflicts:start -->', '<!-- ai-dev-system:codex-conflicts:end -->'],
  gitignoreMarkers: ['# ai-dev-system:gitignore:start', '# ai-dev-system:gitignore:end'],
  projectDocsMark: '# ai-dev-system:project-docs-in-git=',
  ctxSkills: ['ai-dev-workflow'],
});
// AGENTS.md / GEMINI.md 软链接的解析跳数上限，用来在成环时给出明确报错而不是死循环。
const MAX_LINK_HOPS = 32;

function parseTargets(value) {
  const raw = value.trim();
  const validIds = HARNESS_TARGETS.map(t => t.id).join(' / ');
  if (!raw) throw new Error(`--targets 不能为空；可选：${validIds} / all`);
  if (raw === 'all') return [...HARNESS_TARGETS];
  const specs = [];
  const seen = new Set();
  for (const part of raw.split(',')) {
    const id = part.trim();
    if (!id) throw new Error(`--targets 包含空项（收到 "${value}"）；可选：${validIds} / all`);
    if (id === 'all') throw new Error(`--targets 不能把 all 与其他项混写（收到 "${value}"）；请单独写 --targets=all 或只列目标名（${validIds}）`);
    const spec = HARNESS_TARGET_MAP.get(id);
    if (!spec) throw new Error(`--targets 包含未知目标 "${id}"；可选：${validIds} / all`);
    if (!seen.has(id)) {
      seen.add(id);
      specs.push(spec);
    }
  }
  return specs;
}

function resolveTargetSpecs(opt) {
  return opt?.targets?.length ? opt.targets : DEFAULT_HARNESS_TARGETS;
}

function parseArgs(argv) {
  const opt = {
    global: false,
    targets: null,
    yes: false,
    keep: [],
    noPlugins: false,
    codexConflicts: null,
    codexConflictsExplicit: false,
    dryRun: false,
    help: false,
    repo: DEFAULT_REPO,
    ref: DEFAULT_REF,
    // 默认 ref 是推出来的 tag，取不到时允许回退到 main；用户显式指定的 ref 绝不回退。
    refExplicit: false,
    sourceDir: null,
    noCompanions: false,
    companionRepos: {},
    noCtxLink: false,
    noCodegraph: false,
    installHooks: false,
    codegraphLocation: 'local',
    codegraphLocationExplicit: false,
    // null = 未指定：沿用 .gitignore 里已记的决定，都没有才交互询问一次。
    docsInGit: null,
    docsInGitExplicit: false,
    target: null,
  };
  for (const a of argv) {
    if (a === '--yes' || a === '-y') opt.yes = true;
    else if (a === '--global') opt.global = true;
    else if (a.startsWith('--targets=')) opt.targets = parseTargets(a.slice('--targets='.length));
    else if (a === '--no-plugins') opt.noPlugins = true;
    else if (a.startsWith('--codex-conflicts=')) {
      const value = a.slice('--codex-conflicts='.length);
      if (value !== 'guard' && value !== 'uninstall') {
        throw new Error('--codex-conflicts 只能是 guard 或 uninstall');
      }
      opt.codexConflicts = value;
      opt.codexConflictsExplicit = true;
    }
    else if (a === '--dry-run') opt.dryRun = true;
    else if (a === '-h' || a === '--help') opt.help = true;
    else if (a === '--no-agentic' || a === '--no-companions') opt.noCompanions = true;
    else if (a === '--no-ctx-link') opt.noCtxLink = true;
    else if (a === '--no-codegraph') opt.noCodegraph = true;
    else if (a === '--install-hooks') opt.installHooks = true;
    else if (a.startsWith('--codegraph-location=')) {
      const value = a.slice('--codegraph-location='.length);
      if (value !== 'local' && value !== 'global') {
        throw new Error('--codegraph-location 只能是 local 或 global');
      }
      opt.codegraphLocation = value;
      opt.codegraphLocationExplicit = true;
    }
    else if (a.startsWith('--docs-in-git=')) {
      const value = a.slice('--docs-in-git='.length);
      if (value !== 'yes' && value !== 'no') {
        throw new Error('--docs-in-git 只能是 yes 或 no');
      }
      opt.docsInGit = value;
      opt.docsInGitExplicit = true;
    }
    else if (a.startsWith('--companion-repo=')) {
      // 形如 --companion-repo=<name>=<url>。<name> 必须是 COMPANION_SKILLS 里的一个，
      // 否则静默忽略会让使用者以为覆盖生效了，实际装的还是默认仓库。
      const value = a.slice('--companion-repo='.length);
      const eq = value.indexOf('=');
      const names = COMPANION_SKILLS.map(c => c.name);
      if (eq <= 0) {
        throw new Error(`--companion-repo 的格式是 --companion-repo=<name>=<url>；<name> 可选：${names.join(' / ')}`);
      }
      const name = value.slice(0, eq);
      if (!names.includes(name)) {
        throw new Error(`--companion-repo 的 <name> 只能是：${names.join(' / ')}（收到 "${name}"）`);
      }
      opt.companionRepos[name] = value.slice(eq + 1);
    }
    else if (a.startsWith('--keep=')) opt.keep.push(a.slice('--keep='.length));
    else if (a.startsWith('--repo=')) opt.repo = a.slice('--repo='.length);
    else if (a.startsWith('--ref=')) { opt.ref = a.slice('--ref='.length); opt.refExplicit = true; }
    else if (a.startsWith('--source-dir=')) opt.sourceDir = a.slice('--source-dir='.length);
    else if (a.startsWith('-')) {
      console.error(`未知选项: ${a}`);
      // 已删除的开关多给一行迁移指路：只说"未知选项"会让照着旧文档敲的人以为是自己打错字，
      // 而真正的原因是这个开关在某个版本被换掉了。键是旧开关前缀，值是替代写法。
      const removed = {
        '--agentic-repo': '--companion-repo=agentic-principle=<url>（2.15.0 起改为按名字指定伴生 skill）',
        '--shared': '已移除（5.0.0 彻底移除对已淘汰插件配置的支持）',
      };
      const hit = Object.keys(removed).find((k) => a === k || a.startsWith(`${k}=`));
      if (hit) console.error(`  ${hit} 已删除，请改用：${removed[hit]}`);
      process.exit(2);
    }
    else opt.target = a;
  }
  if (!opt.repo) throw new Error('--repo 不能为空');
  if (!opt.ref) throw new Error('--ref 不能为空');
  if (opt.sourceDir === '') throw new Error('--source-dir 不能为空');
  if (opt.global) {
    if (opt.target) throw new Error('--global 不接受目标目录；该选项只对项目级安装有意义');
    const rejected = [];
    if (opt.docsInGitExplicit) rejected.push('--docs-in-git 只对项目级安装有意义');
    if (opt.codexConflictsExplicit) rejected.push('--codex-conflicts 只对项目级安装有意义');
    if (opt.installHooks) rejected.push('--install-hooks 只对项目级安装有意义');
    if (opt.codegraphLocationExplicit && opt.codegraphLocation === 'local') {
      rejected.push('--codegraph-location=local 只对项目级安装有意义');
    }
    if (rejected.length) throw new Error(rejected.join('；'));
  }
  return opt;
}

function helpText() {
  const defaultGlobalDirs = DEFAULT_HARNESS_TARGETS.map(t => `~/${t.globalDir.join('/')}/`).join(' 与 ');
  const targetLines = HARNESS_TARGETS
    .map(t => `                     ${t.id}（${t.label}：~/${t.globalDir.join('/')}/）`)
    .join('\n');
  return `dw-system 安装器

用法：
  node install.mjs [目标目录] [选项]   （或 ./install.mjs [目标目录]）

选项：
  --global         装到用户级全局 skills 目录（默认 ${defaultGlobalDirs}，跨项目共享）
  --targets=<list> 指定用户级安装目标（逗号分隔或 all，默认 agy,codex）：
${targetLines}
  --yes, -y        跳过交互确认
  --keep=<key>     保留插件并撤销旧约束（短名或 name@marketplace），可多次
  --no-plugins     只装 skill，不动冲突插件/技能设置
  --codex-conflicts=<mode>
                   Codex 冲突处理：guard（项目级 AGENTS.md，默认）或 uninstall（全局卸载）
  --repo=<url>     安装源 Git 仓库（默认 ${DEFAULT_REPO}）
  --ref=<name>     安装版本：分支或标签（默认 ${DEFAULT_REF}${SELF_VERSION ? '，取自安装器自带的 VERSION' : ''}）
  --source-dir=<dir>
                   使用本地仓库源码，不从 GitHub 下载（仅开发和测试）
  --no-companions  跳过全部伴生 skill 的检查与安装（同义：--no-agentic）
  --companion-repo=<name>=<url>
                   覆盖某个伴生 skill 的来源仓库，可多次；<name> 可选：
${COMPANION_SKILLS.map(c => `                     ${c.name}（默认 ${c.repo}）`).join('\n')}
  --no-ctx-link    跳过把 skill 自带的 ctx CLI 链接成全局命令
  --no-codegraph   跳过 codegraph 的检查、安装、接线与建索引
  --install-hooks  在目标项目安装受管 .githooks/pre-commit 与 .agents/hooks.json（调用 ctx gate；不覆盖用户自写钩子）
  --docs-in-git=<yes|no>
                   docs/ 与 engineering-context/ 是否提交进 git；不传则交互询问一次
                   （默认 yes = 随仓库提交，不写进 .gitignore），已记过决定时直接沿用、不再询问
  --codegraph-location=<local|global>
                   codegraph 接线范围（默认 local，只影响本项目）
  --dry-run        预演，不落盘
  -h, --help       本帮助

安装源：
  默认从 ${DEFAULT_REPO} 的 ${DEFAULT_REF} 获取——${SELF_VERSION
    ? `与本安装器自带的版本 v${SELF_VERSION} 绑定，装到的技能版本即为该版本；\n  该 tag 尚未发布时会告警并回退到 ${FALLBACK_REF}（显式传 --ref 则不回退，直接失败）。`
    : `读不到自带 VERSION，退回 ${FALLBACK_REF} 分支。`}
  下载或源校验失败时不修改目标项目，并以非零退出码结束。

伴生 skill（用户级，跨项目共享一份，不进目标项目）：
${COMPANION_SKILLS.map(c => `  - ${c.name}：${c.repo}\n      ${c.why}`).join('\n')}
  每次安装都会检查远端版本，本地更旧才更新；本地是 symlink 或 git 工作区时
  只报告版本差异、不覆盖；拉取失败降级为警告，不影响主安装。用 --no-companions 跳过。

ctx CLI（本体系自带，随 dw-code-facts skill 一起安装）：
  ${CTX.why}
  项目级安装后在 ${path.join('.agents', 'skills', CTX.skill, CTX.subdir)}、全局安装后在首个目标目录的
  ${CTX.skill}/${CTX.subdir} 下执行 npm link，
  把它变成全局 ctx 命令，并用 ctx --help 验证真的可用。链接失败（权限、npm 全局 bin
  不在 PATH、PATH 上已有别人的同名 ctx 命令）只降级为警告，并打印 node <路径>/src/cli.js
  兜底调用方式——ctx 本体已随 skill 落盘，任何时候都能用兜底方式调用。
  Windows 上换项目重装时 npm link 会因全局目录里还留着上次那份 ctx 而报 EEXIST：
  确认那个文件确实是本体系留下的才用 npm link --force 覆盖，判不出归属就不覆盖、
  只打印它的路径与删除方式。用 --no-ctx-link 跳过整段。

codegraph（外部代码知识图谱 CLI，${CODEGRAPH.repo}）：
  ${CODEGRAPH.why}
  未安装则 npm install -g ${CODEGRAPH.npmPackage}；已安装则用它自己的
  codegraph upgrade 检测并升级（已是最新就跳过），随后接线到 agent 并对目标项目
  建立索引（${CODEGRAPH.indexDir}/ 已存在时跳过建索引）。任何一步失败只降级为警告，
  不影响已完成的 skill 安装。用 --no-codegraph 整段跳过。

默认项目级安装目录：
  - .agents/skills/  Antigravity、Codex、OpenCode、ZCode、WorkBuddy 等通用项目级目录
  项目入口以 AGENTS.md 为主，已存在 GEMINI.md 时同步维护标记块与提示块。
  安装后会在目标项目 .gitignore 幂等追加已安装 skill 目录与版本 stamp 的
  忽略规则（标记块，重复安装不重复追加），避免本体系随目标仓库提交。

docs/ 与 engineering-context/ 是否入库：
  交互安装时问一次——选"提交"（回车即此项）则一个字节都不动这两个目录，选"不提交"
  则把它们写进同一个标记块。决定以 ${PROJECT_DOCS_MARK}yes|no 记在块内，重装直接
  沿用、不再发问。--yes / --dry-run / 非交互终端取与回车相同的默认值（yes）一次落定；
  .gitignore 里已有你自己写的这两个目录的忽略规则时既不发问、也不接管它们。
  --docs-in-git=yes|no 优先于以上全部，也是事后改主意的入口。

默认在目标项目里处理这些与本流程冲突的插件/技能（Codex 默认仅本项目，不影响全局）：
${CODEX_CONFLICTS.map(c => '  - Codex AGENTS.md 覆盖: ' + c.key).join('\n')}`;
}

// key 匹配：允许用短名（@ 前半段）命中
function isKept(key, keepList) {
  const short = key.split('@')[0];
  return keepList.some(k => k === key || k === short);
}

function readTextIfExists(file) {
  if (!fs.existsSync(file)) return '';
  return fs.readFileSync(file, 'utf8');
}

// AGENTS.md / GEMINI.md 常被软链接到同一份指导文件（多工具共用）。
// 写入必须落到链接指向的实体文件上：链接本身要原样保留，且两个入口指向同一实体时只写一次。
// 逐层解析（链可能套链），返回实体路径；解析不动 link 之外的任何路径。
function resolveLinkTarget(file) {
  let current = file;
  for (let hops = 0; hops <= MAX_LINK_HOPS; hops++) {
    let st;
    try { st = fs.lstatSync(current); } catch { return current; } // 不存在：按普通新建文件处理
    if (!st.isSymbolicLink()) return current;
    current = path.resolve(path.dirname(current), fs.readlinkSync(current));
  }
  throw new Error(`无法解析 ${file}：软链接层级过深或成环（超过 ${MAX_LINK_HOPS} 跳）`);
}

// 落盘前的可写性校验：断链（链接目标所在目录不存在）会在写入时才抛 ENOENT，
// 那时 skill 已复制、目标项目已被改了一半。必须在覆盖任何东西之前先失败。
function assertWritableEntry(file, target) {
  const resolved = resolveLinkTarget(file);
  if (resolved === file) return resolved;
  const dir = path.dirname(resolved);
  if (!fs.existsSync(dir)) {
    throw new Error(
      `无法写入 ${path.relative(target, file) || file}：它是软链接，指向 ${resolved}，` +
      `但该路径所在目录不存在。\n  请修复或删除这个断开的软链接后重试（安装未修改目标项目）。`,
    );
  }
  return resolved;
}

// 日志里始终显示用户认识的入口名；经软链接改写时把真正落盘的文件一并说清楚。
function entryLabel(file, resolved, target) {
  const name = path.relative(target, file) || file;
  if (resolved === file) return name;
  return `${name} → ${path.relative(target, resolved) || resolved}（软链接目标）`;
}

function codexGuardBlock(conflicts) {
  const names = conflicts.map(c => c.skillPrefix || c.short || c.key).join('、');
  return `${CODEX_GUARD_START}
## dw-system: Codex 冲突技能约束

本项目使用 dw-workflow。不要自动加载或主动触发 ${names} 等与本流程冲突的技能；仅当用户在当前对话中明确要求使用对应技能时才可加载。

${CODEX_GUARD_END}`;
}

// 只忽略本体系安装的具体 skill 目录与版本 stamp，不整目录忽略，
// 避免误伤用户自己放在 .agents/skills/ 下的 skill。
function gitignoreBlock(skills, projectDocsInGit) {
  const lines = [];
  for (const dir of ['.agents/skills']) {
    for (const name of skills) lines.push(`/${dir}/${name}/`);
    lines.push(`/${dir}/${VERSION_STAMP}`);
  }
  // codegraph 的索引是本机 SQLite 库（体量大、与写它的操作系统绑定），必须留在本地。
  // 无条件写入：--no-codegraph 与默认安装产出同一个标记块，避免两种跑法来回改写 .gitignore。
  lines.push(`/${CODEGRAPH.indexDir}/`);
  // 只有"使用者自己早就忽略过这两个目录"这一种情形不写（projectDocsInGit 为 null）——
  // 那时接管他的规则只会得到两份重复的忽略行。
  if (projectDocsInGit) {
    lines.push(PROJECT_DOCS_MARK + projectDocsInGit);
    if (projectDocsInGit === 'no') lines.push(...PROJECT_DOCS_DIRS);
  }
  return [GITIGNORE_START, ...lines, GITIGNORE_END].join('\n');
}

// 上次的决定：只认标记块【内】那行注释，块外同名字样不作数。
function readProjectDocsDecision(raw) {
  // 新块的决定行优先；新块里读不出决定才读旧名字的块——升级时把上次的决定原样带过去，不再发问。
  const sources = [
    [getMarkedBlock(raw, GITIGNORE_START, GITIGNORE_END), PROJECT_DOCS_MARK],
    [getMarkedBlock(raw, ...LEGACY.gitignoreMarkers), LEGACY.projectDocsMark],
  ];
  for (const [block, mark] of sources) {
    if (!block) continue;
    const line = block.split(/\r?\n/).find(l => l.trim().startsWith(mark));
    if (!line) continue;
    const value = line.trim().slice(mark.length);
    if (value === 'yes' || value === 'no') return value;
  }
  return null;
}

// 标记块【外】已有针对这两个目录的忽略规则：说明使用者（或别的工具）早就处理过，
// 同样算问过了——不再发问，也不把这些规则搬进我们的标记块。
function projectDocsIgnoredOutsideBlock(raw) {
  let outside = raw;
  for (const markers of [[GITIGNORE_START, GITIGNORE_END], LEGACY.gitignoreMarkers]) {
    const block = getMarkedBlock(outside, ...markers);
    if (block) outside = outside.split(block).join('\n');
  }
  const wanted = new Set(PROJECT_DOCS_DIRS.flatMap(dir => {
    const bare = dir.replace(/^\//, '');
    return [dir, bare, dir.replace(/\/$/, ''), bare.replace(/\/$/, '')];
  }));
  return outside.split(/\r?\n/).some(l => wanted.has(l.trim()));
}

function mergeMarkedBlock(raw, block, startMarker, endMarker) {
  const normalized = raw.trimEnd();
  const start = normalized.indexOf(startMarker);
  const end = normalized.indexOf(endMarker);
  if (start !== -1 && end !== -1 && end > start) {
    const before = normalized.slice(0, start).trimEnd();
    const after = normalized.slice(end + endMarker.length).trimStart();
    return [before, block, after].filter(Boolean).join('\n\n') + '\n';
  }
  return [normalized, block].filter(Boolean).join('\n\n') + '\n';
}

// 提示块落在文件最前面：已经有了就地替换（位置不动，使用者把它挪到别处也照旧），
// 没有才插到最前面；MUST NOT 追加到末尾——读者第一屏看不到就等于没写。
function mergeTopBlock(raw, block, startMarker, endMarker) {
  if (getMarkedBlock(raw, startMarker, endMarker)) {
    return mergeMarkedBlock(raw, block, startMarker, endMarker);
  }
  // 只去掉前导空行：原内容整体下移，MUST NOT 改动它本身。
  const rest = raw.replace(/^\s*\n/, '').trimEnd();
  return rest ? `${block}\n\n${rest}\n` : `${block}\n`;
}

// 用新块取代旧名字的块，一次合成最终文本（MUST NOT 分两次写文件）：
// 只有旧块 → 新块落在旧块原来的位置；新旧并存 → 删旧块、就地更新新块；newBlock 为 null → 只删旧块。
function replaceLegacyBlock(raw, newBlock, newMarkers, legacyMarkers) {
  const legacy = getMarkedBlock(raw, ...legacyMarkers);
  if (!legacy) return newBlock ? mergeMarkedBlock(raw, newBlock, ...newMarkers) : raw;
  if (!newBlock) return removeMarkedBlock(raw, ...legacyMarkers);
  if (getMarkedBlock(raw, ...newMarkers)) {
    return mergeMarkedBlock(removeMarkedBlock(raw, ...legacyMarkers), newBlock, ...newMarkers);
  }
  return mergeMarkedBlock(raw, newBlock, ...legacyMarkers);
}

function removeMarkedBlock(raw, startMarker, endMarker) {
  const start = raw.indexOf(startMarker);
  if (start === -1) return raw;
  const end = raw.indexOf(endMarker, start + startMarker.length);
  if (end === -1) return raw;
  const before = raw.slice(0, start).trimEnd();
  const after = raw.slice(end + endMarker.length).trimStart();
  const merged = [before, after].filter(Boolean).join('\n\n');
  return merged ? merged + '\n' : '';
}

function getMarkedBlock(raw, startMarker, endMarker) {
  const start = raw.indexOf(startMarker);
  if (start === -1) return null;
  const end = raw.indexOf(endMarker, start + startMarker.length);
  if (end === -1) return null;
  return raw.slice(start, end + endMarker.length);
}

function assertMarkedBlock(raw, startMarker, endMarker, file) {
  if (!getMarkedBlock(raw, startMarker, endMarker)) {
    throw new Error(`安装校验失败：${file} 缺少 ${startMarker} 标记块`);
  }
}

function assertCodexGuard(raw, conflicts, file) {
  const block = getMarkedBlock(raw, CODEX_GUARD_START, CODEX_GUARD_END);
  if (!block) throw new Error(`安装校验失败：${file} 缺少 ${CODEX_GUARD_START} 标记块`);
  for (const conflict of conflicts) {
    const required = conflict.skillPrefix || conflict.short || conflict.key;
    if (!block.includes(required)) {
      throw new Error(`安装校验失败：${file} 的 Codex 保护块缺少 ${required}`);
    }
  }
}

// ── dw-workflow 标记块的字段模型 ───────────────────────────────────────────
// 契约来源：docs/spec/2026-08-18-代码事实层强制化-eng-spec.md
// （它取代了已归档的 2026-08-16-项目真相源与context-tier重构-eng-spec.md §5 / §6.1 / §8.3）
//（该 spec 已于 2.1.0 转归档，但字段模型这部分未被取代；现行口径见 engineering-context/cards/dw-system/标记块与旧版迁移.md）。
// 代码事实层不设字段——它是每个项目的必备资产，与声明无关；代码图谱也不设字段——
// 由 skill 每次运行探测 .codegraph/codegraph.db 得出。因此这里解析出来的东西
// 只有协作维度与 worktree 目录。
const WORKFLOW_FIELDS = [
  { key: 'collaboration', values: ['solo', 'team'] },
  { key: 'merge-gate', values: ['direct', 'pr'] },
  { key: 'worktree-dir', values: null },
];
const WORKFLOW_DEFAULT_WORKTREE_DIR = './.worktrees/';
// 新字段格式要求的最低 skill 版本；比它旧的 skill 读不懂协作字段。
const WORKFLOW_FIELD_MIN_VERSION = '2.0.0';

function readWorkflowField(block, key) {
  return block?.match(new RegExp(`${key}="([^"]*)"`))?.[1] ?? null;
}

// 1.x 旧块只有 mode 一个字段：读它只为推断协作面与合并方式，新块 MUST NOT 再写出它。
// 值非法（如 mode="invalid"）时返回 null，让另一个入口的有效块接管。
function getWorkflowMode(block) {
  const match = block?.match(/mode="(personal|team)"/);
  return match?.[1] || null;
}

// 读出标记块里的已知字段。读不出任何已知字段返回 null；
// 已知字段值非法则报错中止，MUST NOT 猜测（spec §9）。
function parseWorkflowBlock(block, label) {
  if (!block) return null;
  const parsed = { mode: getWorkflowMode(block) };
  let known = parsed.mode ? 1 : 0;
  for (const field of WORKFLOW_FIELDS) {
    const raw = readWorkflowField(block, field.key);
    if (raw === null) continue;
    if (field.values && !field.values.includes(raw)) {
      throw new Error(
        `安装校验失败：${label} 的 dw-workflow 标记块 ${field.key}="${raw}" 不是合法值`
        + `（合法值：${field.values.map(v => `"${v}"`).join(' | ')}）`);
    }
    if (!field.values && !raw.trim()) {
      throw new Error(`安装校验失败：${label} 的 dw-workflow 标记块 ${field.key} 不能为空`);
    }
    parsed[field.key] = raw;
    known++;
  }
  return known ? parsed : null;
}

// 旧值映射（spec §8.3）。三条边界，缺一条即偏离用户拍板：
//   1. 只映射协作维度——旧 mode="team" MUST NOT 推出别的任何东西（§8.1 第 2、3 条拍板"不兼容"）；
//   2. 推断结果必须告知且可当场改（由调用方打印前后对照）；
//   3. 告知文案不得使用 2.0.0 已废弃的旧项目类型说法（§8.1 第 1 条，无过渡期）。
function resolveWorkflowSettings(parsed, fromLegacyBlock = false) {
  if (!parsed) return null;
  const declared = parsed.collaboration ?? null;
  const collaboration = declared ?? (parsed.mode === 'team' ? 'team' : 'solo');
  const mergeGate = parsed['merge-gate'] ?? (collaboration === 'team' ? 'pr' : 'direct');
  const worktreeDir = parsed['worktree-dir'] ?? WORKFLOW_DEFAULT_WORKTREE_DIR;
  return {
    collaboration,
    mergeGate,
    worktreeDir,
    isNewFormat: declared !== null,
    inferred: declared === null || parsed['merge-gate'] == null || parsed['worktree-dir'] == null,
    // 任一字段是补出来的、旧块里还带着 mode、或读到的是旧名字的块，就要走改写并打印前后对照
    migrated: declared === null || parsed['merge-gate'] == null || parsed['worktree-dir'] == null
      || parsed.mode !== null || fromLegacyBlock,
  };
}

function workflowFieldLine(settings) {
  return `collaboration="${settings.collaboration}"`
    + ` merge-gate="${settings.mergeGate}" worktree-dir="${settings.worktreeDir}"`;
}

// 迁移前后三个字段逐字相等：写入后重新解析新块，与写入前的解析结果比对。
function assertWorkflowFieldsKept(raw, settings, file) {
  const parsed = parseWorkflowBlock(getMarkedBlock(raw, WORKFLOW_MODE_START, WORKFLOW_MODE_END), file) || {};
  const expected = { collaboration: settings.collaboration, 'merge-gate': settings.mergeGate, 'worktree-dir': settings.worktreeDir };
  for (const [key, value] of Object.entries(expected)) {
    if (parsed[key] !== value) {
      throw new Error(`安装校验失败：${file} 的标记块字段 ${key} 写入后为 "${parsed[key]}"，应为 "${value}"`);
    }
  }
}

function workflowFieldSummary(block) {
  const found = ['mode', ...WORKFLOW_FIELDS.map(f => f.key)]
    .map(key => { const v = readWorkflowField(block, key); return v === null ? null : `${key}="${v}"`; })
    .filter(Boolean);
  return found.join(' ') || '(无已知字段)';
}

function workflowHeaderBody(settings) {
  return `> **本项目采用 dw-workflow**\n> (${workflowFieldLine(settings)})`;
}

function blockInner(block) {
  if (!block) return '';
  // 起止行可能是新名字也可能是旧名字，按注释形态剥，不按固定长度切。
  return block.replace(/^<!--[^>]*-->/, '').replace(/<!--[^>]*-->$/, '').trim();
}

function applyWorkflowFields(body, settings) {
  let out = body
    .replace(/mode="[^"]*"\s*/g, '')
    .replace(/collaboration="[^"]*"/g, `collaboration="${settings.collaboration}"`)
    .replace(/merge-gate="[^"]*"/g, `merge-gate="${settings.mergeGate}"`)
    .replace(/worktree-dir="[^"]*"/g, `worktree-dir="${settings.worktreeDir}"`);
  if (!/collaboration="/.test(out)) out = `${workflowHeaderBody(settings)}\n${out}`;
  return out.trim();
}

// 提示块的写后核对：块在，且正文与本次要写的逐字相等。正文写岔（片段读了一半、
// 被别的替换规则改到）时 MUST 报错中止，MUST NOT 留下一段说法不同的提示。
function assertHintBlockKept(raw, expectedBlock, file) {
  assertMarkedBlock(raw, WORKFLOW_HINT_START, WORKFLOW_HINT_END, file);
  const got = getMarkedBlock(raw, WORKFLOW_HINT_START, WORKFLOW_HINT_END);
  if (got.trim() !== expectedBlock.trim()) {
    throw new Error(`安装校验失败：${file} 的 dw-workflow 提示块正文与片段不一致`);
  }
}

// 组装要写进 AGENTS.md（及已存在的 GEMINI.md）的标记块：base.md（公共正文）+ collab-<协作面>.md。
function snippetsDir(skillsRoot) {
  return path.join(skillsRoot, 'dw-workflow', 'assets', 'config-snippets');
}

function buildWorkflowBlock(skillsRoot, settings, existingBlock) {
  const dir = snippetsDir(skillsRoot);
  const parts = ['base.md', `collab-${settings.collaboration}.md`]
    .map(name => readTextIfExists(path.join(dir, name)))
    .map(text => blockInner(getMarkedBlock(text, WORKFLOW_MODE_START, WORKFLOW_MODE_END)) || text.trim())
    .filter(Boolean);
  let body = parts.join('\n');
  if (!body.trim()) {
    // 安装源里没有新片段（裁剪过的源）：新块原样保留正文以保证幂等；
    // 旧块只写规范化字段行——旧外壳正文含已废止的说法，MUST NOT 顺手留下。
    body = settings.isNewFormat ? blockInner(existingBlock) : '';
  }
  const withFields = applyWorkflowFields(body.trim() || workflowHeaderBody(settings), settings);
  return `${WORKFLOW_MODE_START}\n${withFields}\n${WORKFLOW_MODE_END}`;
}

// 提示块正文同样随 skill 分发。安装源里没有这份片段（裁剪过的源）时返回 null：
// 本次就不写提示块，与标记块片段缺失时的宽容度一致，MUST NOT 让安装失败。
function buildWorkflowHintBlock(skillsRoot) {
  const file = path.join(snippetsDir(skillsRoot), 'hint.md');
  const inner = blockInner(getMarkedBlock(readTextIfExists(file), WORKFLOW_HINT_START, WORKFLOW_HINT_END));
  return inner ? `${WORKFLOW_HINT_START}\n${inner}\n${WORKFLOW_HINT_END}` : null;
}

function parseSemverParts(v) {
  const m = SEMVER_RE.exec(String(v || '').trim());
  if (!m) return null;
  return {
    major: BigInt(m[1]),
    minor: BigInt(m[2]),
    patch: BigInt(m[3]),
    prerelease: m[4] ? m[4].split('.') : [],
  };
}

function readVersionFile(file) {
  if (!fs.existsSync(file)) return null;
  const v = fs.readFileSync(file, 'utf8').trim();
  return SEMVER_RE.test(v) ? v : null;
}

function cmpVersion(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa || !pb) return String(a).localeCompare(String(b));
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] < pb[key] ? -1 : 1;
  }
  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;  // 正式版 > 预发布版
  if (bPre.length === 0) return -1;
  const len = Math.min(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    if (aPre[i] === bPre[i]) continue;
    const aNum = /^\d+$/.test(aPre[i]);
    const bNum = /^\d+$/.test(bPre[i]);
    if (aNum && bNum) {
      const diff = BigInt(aPre[i]) - BigInt(bPre[i]);
      if (diff !== 0n) return diff < 0n ? -1 : 1;
      continue;
    }
    if (aNum) return -1; // SemVer 2.0: 纯数字段优先级低于非数字段
    if (bNum) return 1;
    return aPre[i] < bPre[i] ? -1 : 1;
  }
  return aPre.length - bPre.length;
}

// migrations/ 下每个 <version>.md 是"升级到该版本"的迁移指南；
// 取 (installed, source] 区间内的全部指南，按 SemVer 2.0 升序。
function collectMigrations(migrationsDir, fromVersion, toVersion) {
  if (!fs.existsSync(migrationsDir)) return [];
  return fs.readdirSync(migrationsDir)
    .filter(f => SEMVER_MD_RE.test(f))
    .map(f => ({ version: f.slice(0, -3), file: path.join(migrationsDir, f) }))
    .filter(m => cmpVersion(m.version, fromVersion) > 0 && cmpVersion(m.version, toVersion) <= 0)
    .sort((x, y) => cmpVersion(x.version, y.version));
}

function managedPreCommitContent() {
  return `#!/usr/bin/env sh
${HOOK_SCRIPT_MARKER}
# 由 dw-system 安装器生成（幂等受管）。优先调用项目内（或 linked worktree 对应主工作树）安装的 ctx，避免命中旧版全局 ctx。
CTX_REL=".agents/skills/dw-code-facts/scripts/ctx/src/cli.js"
if [ -f "$CTX_REL" ]; then
  exec node "$CTX_REL" gate --staged
fi
COMMON_DIR=$(git rev-parse --git-common-dir 2>/dev/null)
if [ -n "$COMMON_DIR" ]; then
  MAIN_ROOT=$(cd "$COMMON_DIR/.." 2>/dev/null && pwd)
  if [ -n "$MAIN_ROOT" ] && [ -f "$MAIN_ROOT/$CTX_REL" ]; then
    exec node "$MAIN_ROOT/$CTX_REL" gate --staged
  fi
fi
if command -v ctx >/dev/null 2>&1; then
  exec ctx gate --staged
fi
echo "⚠ dw-system pre-commit: 未找到本地 cli.js 或全局 ctx，已跳过机械闸检查" >&2
exit 0
`;
}

function managedAgentsHooksJson() {
  // 跨平台解析本地或主工作树（linked worktree 场景）的 cli.js，最后回退全局 ctx；不依赖 shell 特殊操作符。
  const cmd = 'node -e "const fs=require(\'fs\'),cp=require(\'child_process\'),p=require(\'path\'),rel=\'.agents/skills/dw-code-facts/scripts/ctx/src/cli.js\';let c=fs.existsSync(rel)?rel:\'\';if(c===\'\'){const g=cp.spawnSync(\'git\',[\'rev-parse\',\'--git-common-dir\'],{encoding:\'utf8\'});if(g.status===0){const m=p.resolve(g.stdout.trim(),\'..\',rel);if(fs.existsSync(m))c=m;}}const r=c?cp.spawnSync(process.execPath,[c,\'gate\',\'--hook-stdin\'],{stdio:\'inherit\'}):cp.spawnSync(\'ctx\',[\'gate\',\'--hook-stdin\'],{stdio:\'inherit\',shell:process.platform===\'win32\'});if(r.error){console.log(JSON.stringify({decision:\'allow\'}));process.exit(0);}process.exit(r.status===null?0:r.status);"';
  return JSON.stringify({
    managedBy: HOOK_JSON_MANAGED_BY,
    hooks: {
      PreToolUse: [
        {
          matcher: '*',
          command: cmd,
        },
      ],
    },
  }, null, 2) + '\n';
}

function inspectExistingPath(p) {
  try {
    const st = fs.lstatSync(p);
    return { exists: true, isSymlink: st.isSymbolicLink(), isFile: st.isFile(), isDirectory: st.isDirectory(), error: null };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { exists: false, isSymlink: false, isFile: false, isDirectory: false, error: null };
    }
    return { exists: true, isSymlink: false, isFile: false, isDirectory: false, error: err ? (err.code || err.message) : 'lstat-failed' };
  }
}

/** 逐级校验目标父目录链路：禁止穿越符号链接或非目录节点在仓库外落盘。 */
function ensureSafeHookDir(target, relSegments, { create = true } = {}) {
  const targetReal = fs.realpathSync(target).replace(/\\/g, '/').replace(/\/+$/, '');
  const cmpTarget = process.platform === 'win32' ? targetReal.toLowerCase() : targetReal;
  let cur = target;
  for (const seg of relSegments) {
    cur = path.join(cur, seg);
    const st = inspectExistingPath(cur);
    if (st.error) return { ok: false, reason: `目录不可访问（${st.error}）` };
    if (st.exists) {
      if (st.isSymlink || !st.isDirectory) return { ok: false, reason: `${relSegments.join('/')} 是符号链接或非目录（绝不穿越写入）` };
      const curReal = fs.realpathSync(cur).replace(/\\/g, '/').replace(/\/+$/, '');
      const cmpCur = process.platform === 'win32' ? curReal.toLowerCase() : curReal;
      if (cmpCur !== cmpTarget && !cmpCur.startsWith(`${cmpTarget}/`)) {
        return { ok: false, reason: '解析后真实目录位于目标项目之外' };
      }
    } else if (create) {
      fs.mkdirSync(cur);
    } else {
      return { ok: true, dir: cur };
    }
  }
  const curReal = fs.realpathSync(cur).replace(/\\/g, '/').replace(/\/+$/, '');
  const cmpCur = process.platform === 'win32' ? curReal.toLowerCase() : curReal;
  if (cmpCur !== cmpTarget && !cmpCur.startsWith(`${cmpTarget}/`)) {
    return { ok: false, reason: '解析后真实目录位于目标项目之外' };
  }
  return { ok: true, dir: cur };
}

function writeAllToFd(fd, buf) {
  let offset = 0;
  while (offset < buf.length) {
    const n = fs.writeSync(fd, buf, offset, buf.length - offset, offset);
    if (n <= 0) throw new Error('短写导致受管文件写入不完整');
    offset += n;
  }
}

/**
 * 安全写入受管钩子文件（全程基于已打开 fd 操作，杜绝 TOCTOU、短写与先截断致损）：
 * - 缺失时用 `O_CREAT | O_EXCL | O_WRONLY` 排他创建，写满全部字节并用 `fchmodSync` 赋权；
 * - 更新已有受管文件时用 `O_RDWR | O_NOFOLLOW` 打开原 fd，校验普通文件与受管标记，完整写回后再截断至新长度，写入失败不破坏旧文件。
 */
function writeManagedHookFile(filePath, content, isManagedFn, executable = false) {
  const st = inspectExistingPath(filePath);
  if (st.error) return { status: 'skip', reason: `无法检查原文件（${st.error}）` };
  const mode = executable ? 0o755 : 0o644;
  const buf = Buffer.from(content, 'utf8');

  if (!st.exists) {
    let fd;
    let created = false;
    try {
      fd = fs.openSync(filePath, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, mode);
      created = true;
      writeAllToFd(fd, buf);
      if (executable && process.platform !== 'win32') {
        try {
          fs.fchmodSync(fd, 0o755);
        } catch (err) {
          return { status: 'chmod-failed', reason: `无法赋予可执行权限（${err.code || err.message}）` };
        }
      }
    } catch (err) {
      if (err && err.code === 'EEXIST') return { status: 'skip', reason: '写入时并发出现已存在文件（绝不覆盖）' };
      if (created) { try { fs.unlinkSync(filePath); } catch {} }
      throw err;
    } finally {
      if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    }
  } else {
    if (st.isSymlink || !st.isFile) return { status: 'skip', reason: '已存在符号链接或非普通文件（绝不覆写）' };
    let fd;
    let origDev = null;
    let origIno = null;
    let oldContent = null;
    try {
      const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
      fd = fs.openSync(filePath, openFlags);
      const fdStat = fs.fstatSync(fd);
      if (!fdStat.isFile()) return { status: 'skip', reason: '目标句柄不是普通文件（绝不覆写）' };
      origDev = fdStat.dev;
      origIno = fdStat.ino;
      oldContent = fs.readFileSync(fd, 'utf8');
      if (!isManagedFn(oldContent)) return { status: 'skip', reason: '已存在未受管文件（绝不覆写）' };
    } catch (err) {
      if (err && (err.code === 'ELOOP' || err.code === 'EMLINK')) {
        return { status: 'skip', reason: '目标已变为符号链接（绝不覆写）' };
      }
      if (err && err.code === 'EACCES') {
        return { status: 'skip', reason: `无权打开原文件（${err.code}）` };
      }
      throw err;
    } finally {
      if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    }

    if (oldContent === content) {
      if (executable && process.platform !== 'win32') {
        let chFd;
        try {
          chFd = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
          const chStat = fs.fstatSync(chFd);
          if (chStat.dev !== origDev || chStat.ino !== origIno) {
            return { status: 'skip', reason: '目标文件在校验后已变更身份（绝不修改）' };
          }
          fs.fchmodSync(chFd, 0o755);
        } catch (err) {
          return { status: 'chmod-failed', reason: `无法赋予可执行权限（${err.code || err.message}）` };
        } finally {
          if (chFd !== undefined) { try { fs.closeSync(chFd); } catch {} }
        }
      }
    } else {
      // 完整写入独立临时文件并经 tmpFd 赋权落盘，核验原文件 dev/ino 未漂移后原子 rename，避免 I/O 错误导致原钩子损坏
      const tmpFile = path.join(path.dirname(filePath), `.dw-hook-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`);
      let tmpFd;
      let tmpCreated = false;
      try {
        tmpFd = fs.openSync(tmpFile, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, mode);
        tmpCreated = true;
        writeAllToFd(tmpFd, buf);
        if (executable && process.platform !== 'win32') {
          try {
            fs.fchmodSync(tmpFd, 0o755);
          } catch (err) {
            return { status: 'chmod-failed', reason: `无法赋予可执行权限（${err.code || err.message}）` };
          }
        }
        try {
          fs.fsyncSync(tmpFd);
        } catch (err) {
          // 仅放行不支持 fsync 的虚拟文件系统错误；EIO/ENOSPC 等真实落盘失败必须中止替换，保全原钩子
          if (!err || !['EINVAL', 'ENOTSUP', 'EOPNOTSUPP'].includes(err.code)) throw err;
        }
        fs.closeSync(tmpFd);
        tmpFd = undefined;

        const recheck = fs.lstatSync(filePath);
        if (recheck.isSymbolicLink() || !recheck.isFile() || recheck.dev !== origDev || recheck.ino !== origIno) {
          return { status: 'skip', reason: '更新前目标文件身份已发生变化（绝不覆写）' };
        }
        fs.renameSync(tmpFile, filePath);
        tmpCreated = false;
      } finally {
        if (tmpFd !== undefined) { try { fs.closeSync(tmpFd); } catch {} }
        if (tmpCreated) { try { fs.unlinkSync(tmpFile); } catch {} }
      }
    }
  }

  if (executable && process.platform !== 'win32') {
    try {
      fs.accessSync(filePath, fs.constants.X_OK);
    } catch (err) {
      return { status: 'chmod-failed', reason: `脚本不可执行（${err.code || err.message}）` };
    }
  }
  return { status: 'written' };
}

/** 拒绝跟随符号链接写出版本戳文件，防止仓外目标被覆盖。 */
function writeStampNoFollow(filePath, content) {
  const st = inspectExistingPath(filePath);
  if (st.error) throw new Error(`安装中止：无法检查版本戳文件 ${filePath}（${st.error}）`);
  if (st.exists && (st.isSymlink || !st.isFile)) {
    throw new Error(`安装中止：版本戳路径 ${filePath} 为符号链接或非普通文件（绝不跟随写入）`);
  }
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(filePath, flags, 0o644);
  try {
    writeAllToFd(fd, Buffer.from(content, 'utf8'));
  } finally {
    fs.closeSync(fd);
  }
}

// 为目标项目安装受管 Git pre-commit 与 .agents/hooks.json；遇到未受管文件、空文件、符号链接、目录链接、子目录或已有钩子配置绝不覆写。
function installProjectHooks(target) {
  let preCommitInstalled = false;
  const hookDirCheck = ensureSafeHookDir(target, ['.githooks']);
  if (!hookDirCheck.ok) {
    console.log(`⚠ 跳过 .githooks/pre-commit：${hookDirCheck.reason}。可手动追加：ctx gate --staged`);
  } else {
    const preCommitPath = path.join(hookDirCheck.dir, 'pre-commit');
    const preRes = writeManagedHookFile(
      preCommitPath,
      managedPreCommitContent(),
      (text) => text.includes(HOOK_SCRIPT_MARKER),
      true,
    );
    if (preRes.status === 'written') {
      preCommitInstalled = true;
      console.log('✓ 已写入受管 .githooks/pre-commit（调用 ctx gate --staged）');
    } else if (preRes.status === 'chmod-failed') {
      console.log(`⚠ .githooks/pre-commit 写入完成但${preRes.reason}，将不激活 core.hooksPath，请手动 chmod +x .githooks/pre-commit 后配置`);
    } else {
      console.log(`⚠ 跳过 .githooks/pre-commit：${preRes.reason}。可手动追加：ctx gate --staged`);
    }
  }

  // 仅当本次确实写入并可执行受管 pre-commit、目标正是 Git 工作树根、且未配置生效 core.hooksPath、Git 实际 hooks 目录无现役钩子时才设 core.hooksPath。
  if (!preCommitInstalled) {
    console.log('⚠ 跳过设置 git core.hooksPath：未写入可执行受管 .githooks/pre-commit，保留原 Git 钩子配置');
  }
  const isGit = preCommitInstalled
    ? spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: target, encoding: 'utf8', windowsHide: true })
    : { status: 1, stdout: '' };
  if (isGit.status === 0 && (isGit.stdout || '').trim() === 'true') {
    const topRes = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: target, encoding: 'utf8', windowsHide: true });
    const topReal = topRes.status === 0 ? fs.realpathSync((topRes.stdout || '').trim()) : null;
    const targetReal = fs.realpathSync(target);
    const sameRoot = topReal && topReal.replace(/\\/g, '/').toLowerCase() === targetReal.replace(/\\/g, '/').toLowerCase();
    if (!sameRoot) {
      console.log('⚠ 跳过设置 git core.hooksPath：安装目标不是 Git 工作树根目录，请在仓库根手动接入 .githooks/pre-commit');
    } else {
      // 检查实际生效的 core.hooksPath（含 global/system/local）；仅 status===1 才确认未配置，其他非零视为查询失败
      const eff = spawnSync('git', ['config', '--get', 'core.hooksPath'], { cwd: target, encoding: 'utf8', windowsHide: true });
      const effQueryFailed = Boolean(eff.error) || (eff.status !== 0 && eff.status !== 1);
      const effVal = eff.status === 0 ? (eff.stdout || '').trim() : '';
      // 用 `--git-path hooks` 解析 Git 实际公共 hooks 目录（在 linked worktree 下同样指向公共 .git/hooks，失败时拒绝静默修改配置）
      const hooksPathRes = spawnSync('git', ['rev-parse', '--git-path', 'hooks'], { cwd: target, encoding: 'utf8', windowsHide: true });
      const hooksPathRaw = hooksPathRes.status === 0 && !hooksPathRes.error ? (hooksPathRes.stdout || '').trim() : '';
      if (effQueryFailed || !hooksPathRaw) {
        console.log('⚠ 跳过设置 git core.hooksPath：无法确认当前 core.hooksPath 或公共 hooks 目录状态，请手动检查后配置');
      } else {
        const defaultHooksDir = path.resolve(target, hooksPathRaw);
        let existingNativeHooks = null;
        try {
          existingNativeHooks = fs.existsSync(defaultHooksDir)
            ? fs.readdirSync(defaultHooksDir).filter(f => !f.endsWith('.sample') && !f.startsWith('.'))
            : [];
        } catch {
          existingNativeHooks = null;
        }
        if (existingNativeHooks === null) {
          console.log('⚠ 跳过设置 git core.hooksPath：无法读取公共 hooks 目录，避免覆盖现役原生钩子');
        } else if (effVal && effVal !== '.githooks') {
          console.log(`⚠ 跳过设置 git core.hooksPath：已有生效配置「${effVal}」（绝不覆写）。请在该目录 pre-commit 中调用 ctx gate --staged`);
        } else if (!effVal && existingNativeHooks.length > 0) {
          console.log(`⚠ 跳过设置 git core.hooksPath：默认 .git/hooks/ 已存在现役钩子（${existingNativeHooks.join('、')}），避免将其失效；请手动集成 ctx gate --staged`);
        } else if (!effVal) {
          const setRes = spawnSync('git', ['config', '--local', 'core.hooksPath', '.githooks'], { cwd: target, encoding: 'utf8', windowsHide: true });
          if (setRes.status === 0) console.log('✓ 已设置仓库本地 git config core.hooksPath = .githooks（将 .githooks/pre-commit 入库后，所有 linked worktree 同步生效）');
          else console.log('⚠ 设置 git core.hooksPath 失败，请手动执行：git config core.hooksPath .githooks');
        }
      }
    }
  }

  const agentsDirCheck = ensureSafeHookDir(target, ['.agents']);
  if (!agentsDirCheck.ok) {
    console.log(`⚠ 跳过 .agents/hooks.json：${agentsDirCheck.reason}。可手动挂接：node .agents/skills/dw-code-facts/scripts/ctx/src/cli.js gate --hook-stdin`);
  } else {
    const agentsHooksPath = path.join(agentsDirCheck.dir, 'hooks.json');
    const jsonRes = writeManagedHookFile(
      agentsHooksPath,
      managedAgentsHooksJson(),
      (text) => {
        try {
          const parsed = JSON.parse(text);
          return Boolean(parsed && parsed.managedBy === HOOK_JSON_MANAGED_BY);
        } catch {
          return false;
        }
      },
      false,
    );
    if (jsonRes.status === 'written') {
      console.log('✓ 已写入受管 .agents/hooks.json（PreToolUse 调用 ctx gate --hook-stdin）');
    } else {
      console.log(`⚠ 跳过 .agents/hooks.json：${jsonRes.reason}。可手动挂接：node .agents/skills/dw-code-facts/scripts/ctx/src/cli.js gate --hook-stdin`);
    }
  }
}

function printVersionNotes({ installedVersion, sourceVersion, migrations, isUpgrade, isDowngrade }) {
  const [HL, HL_END] = process.stdout.isTTY ? ['\x1b[1;33m', '\x1b[0m'] : ['', ''];
  if (migrations.length) {
    console.log(`\n${HL}  ━━━━ ⚠ 版本升级 v${installedVersion} → v${sourceVersion}：检测到 ${migrations.length} 份迁移指南，继续前请阅读 ━━━━${HL_END}`);
    for (const m of migrations) {
      console.log(`${HL}  ▶ 升级到 v${m.version} 的迁移指南（源仓库 dw-system/migrations/${m.version}.md）：${HL_END}`);
      const body = fs.readFileSync(m.file, 'utf8').trimEnd();
      console.log(body.split('\n').map(l => '    │ ' + l).join('\n'));
    }
    console.log(`${HL}  ━━━━ 迁移指南结束（安装完成后请按上述"需要的动作"逐项执行）━━━━${HL_END}`);
  } else if (isUpgrade) {
    console.log(`\n  版本升级 v${installedVersion} → v${sourceVersion}：本次升级无迁移指南，无需额外动作。`);
  } else if (isDowngrade) {
    console.log(`\n${HL}  ⚠ 降级安装：目标已装 v${installedVersion}，高于安装源 v${sourceVersion}。请自行确认兼容性。${HL_END}`);
  }
  return { HL, HL_END };
}

function printMigrationReminder({ installedVersion, sourceVersion, migrations, HL, HL_END }) {
  if (migrations.length) {
    console.log(`${HL}⚠ 别忘了执行上方 v${installedVersion} → v${sourceVersion} 迁移指南中"需要的动作"。${HL_END}`);
  }
}

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(question, ans => { rl.close(); resolve(ans); }));
}

// 外部 agent CLI（如 Codex）：Windows 上是 .cmd / .exe shim，先用 where.exe 探测再经 shell 调用。
// 找不到命令时抛出 code === 'ENOENT' 的错误，调用方据此区分"没装这个工具"与"装了但执行失败"。
function runAgentCli(bin, label, args) {
  const commands = process.platform === 'win32' ? [`${bin}.cmd`, `${bin}.exe`, bin] : [bin];
  let lastError = null;
  for (const command of commands) {
    if (process.platform === 'win32') {
      const probe = spawnSync('where.exe', [command], { encoding: 'utf8', windowsHide: true });
      if (probe.status !== 0) continue;
    }
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      // Windows 的 npm 全局命令通常是 .cmd shim，Node 需要通过 shell 调用它。
      shell: process.platform === 'win32',
    });
    if (!result.error || result.error.code !== 'ENOENT') return result;
    lastError = result.error;
  }
  const error = new Error(`找不到 ${label} CLI：${lastError?.message || bin}`);
  error.code = 'ENOENT';
  throw error;
}

function runCodex(args) {
  return runAgentCli('codex', 'Codex', args);
}

function codexPluginId(plugin) {
  if (typeof plugin?.pluginId === 'string') return plugin.pluginId;
  if (plugin?.name === CODEX_PLUGIN_NAME && typeof plugin?.marketplaceName === 'string') {
    return `${plugin.name}@${plugin.marketplaceName}`;
  }
  return null;
}

function findInstalledCodexConflicts(keepList = []) {
  const result = runCodex(['plugin', 'list', '--json']);
  if (result.status !== 0) {
    throw new Error(`Codex 插件列表读取失败：${(result.stderr || result.stdout || '').trim()}`);
  }
  let payload;
  try {
    payload = JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`Codex 插件列表不是有效 JSON：${error.message}`);
  }
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.installed)) {
    throw new Error('Codex 插件列表缺少有效的 installed 数组');
  }
  const installed = payload.installed;
  return [...new Set(installed
    .filter(plugin => CODEX_PLUGIN_IDS.has(codexPluginId(plugin)))
    .map(codexPluginId)
    .filter(pluginId => !isKept(pluginId, keepList))
    .filter(Boolean))];
}

function listGlobalConflicts(opt) {
  if (opt.noPlugins) return {
    codex: { available: true, ids: [] },
  };
  let codex;
  try {
    codex = { available: true, ids: findInstalledCodexConflicts(opt.keep) };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    codex = { available: false, ids: [] };
  }
  return { codex };
}

function printGlobalPluginPlan(opt, plan, stepNum = 3) {
  if (opt.noPlugins) {
    console.log(`  ${stepNum}) 跳过冲突插件处理（--no-plugins）`);
    return;
  }
  console.log(`  ${stepNum}) 处理全局冲突插件（复制 skill 前先列清单，确认后再卸载）`);
  if (!plan.codex.available) {
    for (const conflict of CODEX_CONFLICTS) {
      if (!isKept(conflict.key, opt.keep)) {
        console.log(`       Codex CLI 不在 PATH：如需卸载请手动执行 codex plugin remove ${conflict.key}`);
      }
    }
  } else if (plan.codex.ids.length) {
    console.log(`       Codex → 全局卸载：${plan.codex.ids.join('、')}`);
  } else {
    console.log('       Codex → 未发现待卸载的冲突插件');
  }
}

// 只卸计划里列出的；"没有要卸的"已在计划段说过，这里不再重复打印。
function uninstallGlobalPlugins(plan) {
  if (plan.codex.ids.length) uninstallCodexConflicts(plan.codex.ids);
}

function uninstallCodexConflicts(pluginIds) {
  for (const pluginId of pluginIds) {
    const result = runCodex(['plugin', 'remove', pluginId]);
    if (result.status !== 0) {
      throw new Error(`Codex 插件卸载失败（${pluginId}）：${(result.stderr || result.stdout || '').trim()}`);
    }
    console.log(`✓ 已全局卸载 Codex 冲突插件：${pluginId}`);
  }
  if (!pluginIds.length) console.log('· 未发现已安装的 Codex superpowers 插件，全局卸载无需操作');
}

async function chooseCodexConflictMode(opt, hasConflict) {
  if (!hasConflict || opt.noPlugins) return 'none';
  if (opt.codexConflicts) return opt.codexConflicts;
  if (opt.yes || opt.dryRun) return 'guard';
  const answer = (await ask(
    '\nCodex 冲突技能处理方式：\n' +
    '  1) 项目级 AGENTS.md 约束（默认，不影响其他项目）\n' +
    '  2) 全局卸载 Codex superpowers（影响所有项目）\n' +
    '请选择 [1/2，默认 1]：',
  )).trim().toLowerCase();
  return answer === '2' || answer === 'uninstall' ? 'uninstall' : 'guard';
}

// docs/ 与 engineering-context/ 是否入库：只问一次，结果记进 .gitignore 标记块。
// 返回 'yes' / 'no' / null（null 只有一种来源：使用者自己早就忽略过，我们不接管）。
export async function chooseProjectDocsInGit(opt, gitignoreRaw, { askFn = ask, isTTY = process.stdin.isTTY } = {}) {
  if (opt.docsInGit) return opt.docsInGit;               // 显式指定：也是改主意的唯一入口
  const recorded = readProjectDocsDecision(gitignoreRaw);
  if (recorded) return recorded;                          // 问过一次就不再问
  if (projectDocsIgnoredOutsideBlock(gitignoreRaw)) return null; // 使用者已自行忽略：不接管
  // 非交互（--yes / --dry-run / 管道里跑）取与回车相同的默认值 yes，一次落定、之后不再问。
  if (opt.yes || opt.dryRun || !isTTY) return 'yes';
  const answer = (await askFn(
    '\n本项目的 docs/ 与 engineering-context/ 要提交进 git 吗？\n' +
    '  docs/                本流程产出的 spec / plan / report\n' +
    '  engineering-context/ 代码事实层（能力登记表 + 各仓库事实卡片）\n' +
    '  y) 提交进 git（默认，协作者与跨仓工具共享文档与代码事实）\n' +
    '  n) 不提交，写进 .gitignore 只留在本机\n' +
    '请选择 [Y/n]（只问这一次，结果记在 .gitignore 标记块里）：',
  )).trim().toLowerCase();
  return answer === 'n' || answer === 'no' ? 'no' : 'yes';
}

// 已装版本：新戳 → 旧名字的戳 → 有 skill 目录（旧名字或新名字）而无戳按 LEGACY_VERSION → 全新安装。
function readInstalledVersion(skillDestDirs, skills) {
  for (const stamp of [VERSION_STAMP, LEGACY.versionStamp]) {
    for (const dir of skillDestDirs) {
      const version = readVersionFile(path.join(dir, stamp));
      if (version) return { version, stamped: true };
    }
  }
  const hasSkillDir = [...LEGACY.skills, ...skills].some(name =>
    skillDestDirs.some(dir => fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false })));
  return { version: hasSkillDir ? LEGACY_VERSION : null, stamped: false };
}

// 旧名字安装留在目标项目里的残留。只读，供计划输出与后续清理共用一份清单。
function legacyResidue(target, skillDestDirs, entries, gitignoreRaw) {
  const residue = [];
  const rel = file => path.relative(target, file) || file;
  for (const dir of skillDestDirs) {
    for (const name of [...LEGACY.skills, LEGACY.versionStamp]) {
      const file = path.join(dir, name);
      const st = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!st) continue;
      const isDir = st.isDirectory() && !st.isSymbolicLink();
      residue.push({ kind: 'remove', file, parent: dir, label: `删除 ${rel(file)}${isDir ? '/' : ''}` });
    }
  }
  for (const { file, raw, label } of entries) {
    if (getMarkedBlock(raw, ...LEGACY.workflowMarkers)) {
      residue.push({ kind: 'block', file, label: `${label}：${LEGACY.skills[0]} 标记块 → dw-workflow 标记块` });
    }
    if (getMarkedBlock(raw, ...LEGACY.codexGuardMarkers)) {
      residue.push({ kind: 'block', file, label: `${label}：旧名字的 Codex 冲突约束块（改名，本次不写约束时移除）` });
    }
  }
  if (getMarkedBlock(gitignoreRaw, ...LEGACY.gitignoreMarkers)) {
    const decision = readProjectDocsDecision(gitignoreRaw);
    residue.push({ kind: 'block', file: path.join(target, '.gitignore'),
      label: `.gitignore：忽略规则块改名${decision ? `，docs 入库决定沿用 ${decision}` : ''}` });
  }
  return residue;
}

// 只删目标 skills 目录下、名字逐字等于 LEGACY 登记项的条目。
// 符号链接只删链接本身（rmSync 不解引用）；路径由固定父目录 + 常量拼出，删除前再核一次前缀。
function removeLegacyInstall(residue) {
  for (const item of residue.filter(r => r.kind === 'remove')) {
    const resolved = path.resolve(item.file);
    if (path.dirname(resolved) !== path.resolve(item.parent)) {
      throw new Error(`拒绝删除：${item.file} 不在 ${item.parent} 下`);
    }
    fs.rmSync(resolved, { recursive: true, force: true });
    console.log(`✓ 已${item.label}`);
  }
}

function copySkills(skillsRoot, skills, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const name of skills) {
    const dest = path.join(destDir, name);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.cpSync(path.join(skillsRoot, name), dest, { recursive: true });
  }
}

function discoverSkills(skillsRoot) {
  const skills = fs.existsSync(skillsRoot)
    ? fs.readdirSync(skillsRoot)
        .filter(name => fs.existsSync(path.join(skillsRoot, name, 'SKILL.md')))
        .sort()
    : [];
  if (skills.length === 0) {
    throw new Error(`找不到任何源 skill（${skillsRoot} 下无含 SKILL.md 的目录）`);
  }
  return skills;
}

function acquireSource(opt) {
  if (opt.sourceDir) {
    const repoRoot = path.resolve(opt.sourceDir);
    const pkgRoot = path.join(repoRoot, 'dw-system');
    const skillsRoot = path.join(pkgRoot, 'skills');
    const skills = discoverSkills(skillsRoot);
    return {
      skillsRoot,
      skills,
      pkgRoot,
      label: `本地开发源 ${repoRoot}`,
      cleanup() {},
    };
  }

  const tempRoot = fs.mkdtempSync(path.join(tmpdir(), 'dw-system-download-'));
  const checkout = path.join(tempRoot, 'repo');
  const clone = ref => spawnSync(
    'git',
    ['clone', '--depth=1', '--single-branch', '--branch', ref, '--', opt.repo, checkout],
    { encoding: 'utf8' },
  );
  const failed = r => Boolean(r.error) || r.status !== 0;
  const gitMissing = r => r.error?.code === 'ENOENT';

  let ref = opt.ref;
  let result = clone(ref);

  // 默认 ref 是从安装器自带 VERSION 推出的 tag。VERSION 已 bump 而 tag 还没推的窗口期里
  // 这个 tag 并不存在——此时退回 main，但【必须显式告警】，绝不静默改装另一个版本。
  // 用户显式传了 --ref 就绝不回退：他要哪个版本就是哪个版本，装不到就失败。
  if (failed(result) && !gitMissing(result) && !opt.refExplicit && ref !== FALLBACK_REF) {
    console.log(`  ⚠ 安装源里没有 ${ref}（安装器自带版本 v${SELF_VERSION} 对应的 tag 可能尚未发布），`
      + `回退到 ${FALLBACK_REF} 分支。要锁定某个版本请显式传 --ref=<tag>。`);
    fs.rmSync(checkout, { recursive: true, force: true });
    ref = FALLBACK_REF;
    result = clone(ref);
  }

  if (failed(result)) {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    if (gitMissing(result)) {
      throw new Error('无法运行 Git。请先安装 Git 并确保 git 命令可用。');
    }
    const detail = (result.stderr || result.stdout || result.error?.message || '未知错误').trim();
    throw new Error(`无法从安装源获取 ${ref}：${detail}`);
  }

  try {
    const pkgRoot = path.join(checkout, 'dw-system');
    const skillsRoot = path.join(pkgRoot, 'skills');
    const skills = discoverSkills(skillsRoot);
    return {
      skillsRoot,
      skills,
      pkgRoot,
      label: `${opt.repo} @ ${ref}`,
      cleanup() { fs.rmSync(tempRoot, { recursive: true, force: true }); },
    };
  } catch (error) {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    throw error;
  }
}

// 伴生 skill 的版本写在 SKILL.md frontmatter 的 metadata.version，
// 与本体系用 VERSION 文件不同；非三段式版本一律按"未知"处理，不做比较。
function readSkillMetaVersion(skillDir) {
  const file = path.join(skillDir, 'SKILL.md');
  if (!fs.existsSync(file)) return null;
  const front = fs.readFileSync(file, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!front) return null;
  const m = front[1].match(/^[ \t]+version:[ \t]*['"]?(\d+\.\d+\.\d+)['"]?[ \t]*$/m);
  return m ? m[1] : null;
}

// 用户级安装位置：按 --targets 从 HARNESS_TARGETS 推导（默认 agy + codex），跨项目共享同一份。
function userSkillDirs(home, opt) {
  return resolveTargetSpecs(opt).map(t => path.join(home, ...t.globalDir));
}

function allGlobalSkillDirs(home) {
  return HARNESS_TARGETS.map(t => path.join(home, ...t.globalDir));
}

// v1.6.0 曾把 Codex 侧的伴生 skill 误装到 ~/.agents/skills/。那不是 Codex 的用户级入口，
// 留在那里只会成为永不更新的陈旧副本 —— 检出后只报告并给出删除命令，不自动删用户家目录里的东西。
function legacyCompanionDirs(home, name) {
  return [path.join(home, '.agents', 'skills', name)].filter(dir => fs.existsSync(dir));
}

// 开发态保护：目标是 symlink（指向本地开发目录）或本身是 git 工作区时，
// 覆盖会写进用户自己的仓库——一律只报告版本差异，不动它。
function companionGuardReason(dir) {
  let st;
  try { st = fs.lstatSync(dir); } catch { return null; }
  if (st.isSymbolicLink()) return 'symlink（指向本地开发目录）';
  if (fs.existsSync(path.join(dir, '.git'))) return 'git 工作区';
  return null;
}

function fetchCompanion(spec, repo) {
  const tempRoot = fs.mkdtempSync(path.join(tmpdir(), `companion-${spec.name}-`));
  const checkout = path.join(tempRoot, 'repo');
  const result = spawnSync(
    'git',
    ['clone', '--depth=1', '--single-branch', '--branch', spec.ref, '--', repo, checkout],
    { encoding: 'utf8' },
  );
  if (result.error || result.status !== 0) {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    const detail = (result.stderr || result.stdout || result.error?.message || '未知错误').trim();
    throw new Error(detail.split('\n').slice(-1)[0]);
  }
  const srcDir = spec.subdir ? path.join(checkout, spec.subdir) : checkout;
  if (!fs.existsSync(path.join(srcDir, 'SKILL.md'))) {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    throw new Error(`仓库里找不到 ${spec.subdir || '.'}/SKILL.md`);
  }
  return {
    srcDir,
    version: readSkillMetaVersion(srcDir),
    cleanup() { fs.rmSync(tempRoot, { recursive: true, force: true }); },
  };
}

// 返回 true 表示需要写入（本地缺失，或本地版本更旧，或两侧版本都判不出）。
function companionNeedsUpdate(localVersion, remoteVersion) {
  if (localVersion == null) return true;
  if (remoteVersion == null) return false; // 远端版本判不出时不覆盖已有安装
  return cmpVersion(remoteVersion, localVersion) > 0;
}

// 伴生 skill 的 SKILL.md frontmatter 里没有 metadata.version 时（有的 skill 用 git tag 管版本），
// 上面那个函数两边都读到 null，会判成"每次都要更新"——安装器于是每次运行都重写一遍那个目录，
// 既违背"本地更旧才更新"的承诺，也让幂等这件事对这类 skill 不成立。
// 无版本号时退化成**按内容判**：SKILL.md 逐字节相同就认为没变。只比 SKILL.md 而不比整棵树，
// 是因为它是 skill 的入口与版本载体，references/ 随它一起改动；真要精确到每个文件，成本远高于收益。
function companionContentSame(localDir, remoteDir) {
  const a = path.join(localDir, 'SKILL.md');
  const b = path.join(remoteDir, 'SKILL.md');
  if (!fs.existsSync(a) || !fs.existsSync(b)) return false;
  return fs.readFileSync(a).equals(fs.readFileSync(b));
}

// 两处判定点（guard 分支与普通分支）用的是同一条规则，各写一遍必然漂移。
function companionShouldUpdate(local, remoteVersion, remoteDir) {
  if (local.version == null && remoteVersion == null) return !companionContentSame(local.dir, remoteDir);
  return companionNeedsUpdate(local.version, remoteVersion);
}

// 主安装完成后执行；任何失败都只降级为警告，不影响已完成的项目安装。
function syncCompanions(opt, home) {
  if (opt.noCompanions) {
    console.log('\n· 跳过伴生 skill 检查（--no-companions）');
    return;
  }
  for (const spec of COMPANION_SKILLS) {
    const repo = opt.companionRepos[spec.name] || spec.repo;
    const dests = userSkillDirs(home, opt).map(root => path.join(root, spec.name));
    const locals = dests.map(dir => ({
      dir,
      exists: fs.existsSync(dir),
      guard: companionGuardReason(dir),
      version: fs.existsSync(dir) ? readSkillMetaVersion(dir) : null,
    }));

    // 陈旧副本的提示与联网无关，放在拉取之前，拉取失败时也能看到。
    for (const stale of legacyCompanionDirs(home, spec.name)) {
      console.log(`\n⚠ 伴生 skill ${spec.name}：发现旧版安装器(≤v1.6.0)误装的副本 ${stale}`);
      console.log('   那不是 Codex 的用户级入口（Codex 用户级是 ~/.codex/，.agents/ 只用于项目级），');
      console.log(`   留着只会是永不更新的陈旧副本。确认无用后手动删除：rm -rf "${stale}"`);
    }

    let fetched;
    try {
      fetched = fetchCompanion(spec, repo);
    } catch (e) {
      const known = locals.filter(l => l.exists);
      console.log(`\n⚠ 伴生 skill ${spec.name}：无法访问 ${repo}（${e.message}）`);
      console.log(known.length
        ? `   本地已装 v${known[0].version || '未知'}，继续使用；联网后重跑安装器即可检查更新。`
        : `   本地未安装。它的用途：${spec.why}。请稍后重跑安装器，或手动 clone 到 ${dests[0]}。`);
      continue;
    }

    try {
      const remote = fetched.version;
      console.log(`\n伴生 skill ${spec.name}（${spec.why}）`);
      console.log(`  远端版本：v${remote || '未知'}（${repo}）`);
      for (const local of locals) {
        const shown = local.exists ? `v${local.version || '未知'}` : '未安装';
        if (local.guard) {
          const verdict = companionShouldUpdate(local, remote, fetched.srcDir)
            ? '有更新可用，但不自动覆盖，请自行在该仓库拉取'
            : '已是最新';
          console.log(`  · ${local.dir}：${shown}（${local.guard}）→ 保持不动；${verdict}`);
          continue;
        }
        // 两边都没有版本号时按内容判，否则这类 skill 每次安装都会被无谓重写。
        if (!companionShouldUpdate(local, remote, fetched.srcDir)) {
          console.log(`  · ${local.dir}：${shown} → 已是最新，跳过`);
          continue;
        }
        if (opt.dryRun) {
          console.log(`  · ${local.dir}：${shown} → [--dry-run] 将安装/更新为 v${remote || '未知'}`);
          continue;
        }
        fs.mkdirSync(path.dirname(local.dir), { recursive: true });
        fs.rmSync(local.dir, { recursive: true, force: true });
        fs.cpSync(fetched.srcDir, local.dir, { recursive: true });
        console.log(`  · ${local.dir}：${shown} → 已${local.exists ? '更新' : '安装'}为 v${remote || '未知'}`);
      }
    } finally {
      fetched.cleanup();
    }
  }
}

// 跨平台调用外部 CLI（codegraph / npm）：Windows 上全局命令多是 .cmd shim，Node 必须经 shell 调用。
// stdin 一律 'ignore'：codegraph 按 process.stdin.isTTY 决定要不要发问，关掉 stdin 就锁定它的
// 非交互分支——安装器不会被子进程的提示挂住，也不会替用户回答。
// quiet=false 时把子进程输出直接透传，让用户看到装包与索引进度。
function runTool(command, args, { cwd, quiet = false, timeout } = {}) {
  return spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    windowsHide: true,
    timeout,
    stdio: quiet ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'inherit', 'inherit'],
  });
}

function toolFailed(result) {
  return Boolean(result.error) || result.status !== 0;
}

// ctx 的包目录（含 package.json 的 bin 声明）与脚本入口，都在刚复制好的 skill 目录里。
function ctxPackageDir(skillsDir) {
  return path.join(skillsDir, CTX.skill, CTX.subdir);
}

// 兜底调用方式：全局命令没弄成时照样能用。必须打全路径，使用者（含 AI agent）才不会
// 把"ctx 命令不存在"误当成"Engineering Context 不可用"。
function ctxFallbackHint(skillsDir) {
  console.log('     ctx 本体已随 skill 落盘，仍可用兜底方式调用（功能完全相同）：');
  console.log(`     node ${path.join(ctxPackageDir(skillsDir), 'src', 'cli.js')} <命令>`);
}

// 探测 PATH 上的 ctx：present=命令跑得通，mine=确实是本体系这一个。
// 跨平台：经 runTool 调用（Windows 走 shell，认得 npm link 生成的 ctx.cmd shim），
// 不假设 unix 的可执行位或 which/command -v 的存在。
function detectCtx() {
  const r = runTool(CTX.bin, ['--help'], { quiet: true, timeout: CTX_CMD_TIMEOUT_MS });
  if (toolFailed(r)) return { present: false, mine: false };
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  return { present: true, mine: out.includes(CTX.signature) };
}

// npm link：在包目录里执行，npm 依据 package.json 的 bin 生成全局 shim
// （unix 是符号链接并自动补上可执行位，Windows 是 ctx.cmd）。
// 输出必须捕获而不是直接继承：EEXIST（全局目录已有同名文件）与"没有写权限"是两种
// 完全不同的失败，处置方式也不同，只有读到 npm 的原文才分得开。
function linkCtxCli(dir, { force = false } = {}) {
  const args = force ? ['link', '--force'] : ['link'];
  console.log(`  → npm ${args.join(' ')}（在 ${dir}）`);
  const r = runTool('npm', args, { cwd: dir, quiet: true, timeout: CTX_CMD_TIMEOUT_MS });
  return { ok: !toolFailed(r), out: `${r.stdout || ''}${r.stderr || ''}` };
}

// 捕获了 npm 的输出就得在失败时如实回显，否则使用者只看到我们的一句概括，
// 丢掉了 npm 自己给的路径与原因。只取末尾若干行，避免刷屏。
function printNpmOutput(out) {
  for (const line of out.split(/\r?\n/).map(l => l.trimEnd()).filter(Boolean).slice(-12)) {
    console.log(`     | ${line}`);
  }
}

// npm 的 EEXIST：全局命令目录里已经有一个同名文件，npm 拒绝覆盖，返回它的路径。
// 换项目重装时在 Windows 上必现——那里的 shim 是普通文件而不是符号链接，npm 判不出
// 它是不是自己上次写的（尤其上次那个源目录已经不在了），就一律报错退出；
// unix 侧 npm 直接替换自己的符号链接，所以这条路径在 macOS/Linux 上撞不出来。
function parseEexistPath(out) {
  if (!/EEXIST/.test(out)) return null;
  const m = out.match(/npm (?:error|ERR!) path (.+)/);
  return m ? m[1].trim() : null;
}

// 全局 node_modules 里那个 ctx 包是不是本体系装的——EEXIST 之后要回答的就是这个问题：
// 确认是我们自己上一次留下的，覆盖它天经地义；判不出归属，一个字节都不能动
// （这是 §不得顶掉同名命令 那条承诺在"命令不在 PATH 上、探测不到"时的延伸）。
function globalCtxIsOurs() {
  const r = runTool('npm', ['root', '-g'], { quiet: true, timeout: CTX_CMD_TIMEOUT_MS });
  if (toolFailed(r)) return false;
  // npm 可能在正文前先打若干 warn，取最后一行非空输出才是路径。
  const root = (r.stdout || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).pop();
  if (!root) return false;
  const pkg = path.join(root, CTX.bin);
  try {
    // 形态一：npm link 留下的符号链接，指向某个项目里的 skill 副本。目标目录可能已经
    // 不存在（项目被删或改名，那正是 EEXIST 的成因之一），所以只读链接字符串、不解引用。
    const st = fs.lstatSync(pkg);
    const owners = [CTX.skill, ...LEGACY.ctxSkills];
    if (st.isSymbolicLink() && fs.readlinkSync(pkg).split(/[\\/]/).some(seg => owners.includes(seg))) return true;
  } catch { /* 不存在或读不了，落到形态二 */ }
  try {
    // 形态二：真实目录，或链接目标仍在。直接读入口脚本认签名，与 detectCtx 同一个判据。
    return fs.readFileSync(path.join(pkg, 'src', 'cli.js'), 'utf8').includes(CTX.signature);
  } catch { return false; }
}

function printCtxPlan(skillsDir, before) {
  if (before.present && !before.mine) {
    console.log('  · PATH 上已有另一个同名 ctx 命令 → [--dry-run] 将跳过链接，只打印兜底调用方式');
    return;
  }
  console.log(before.present
    ? '  · 本机已有本体系的 ctx → [--dry-run] 仍会重新链接，指向本次安装的这份'
    : '  · 本机没有 ctx 命令');
  console.log(`  · [--dry-run] 将在 ${ctxPackageDir(skillsDir)} 执行 npm link，并用 ctx --help 验证`);
}

// 主安装完成后执行（依赖 skill 已复制到位）。任何失败都只降级为警告：
// ctx 本体已经随 skill 落盘，用兜底方式一样能跑，不该把整个安装拖成失败。
function syncCtx(opt, skillsDir) {
  if (opt.noCtxLink) {
    console.log('\n· 跳过 ctx 全局链接（--no-ctx-link）');
    ctxFallbackHint(skillsDir);
    return;
  }
  console.log(`\nctx CLI（${CTX.why}）`);
  try {
    const dir = ctxPackageDir(skillsDir);
    const before = detectCtx();
    if (opt.dryRun) {
      printCtxPlan(skillsDir, before);
      return;
    }
    if (!fs.existsSync(path.join(dir, 'package.json'))) {
      console.log(`  · 本次未安装 ${CTX.skill} skill（其中才有 ctx），跳过全局链接`);
      return;
    }
    // `ctx` 是很常见的命令名。PATH 上已有一个不是我们的同名命令时，宁可不 link
    // 也不能悄悄顶掉用户自己的工具——直接给兜底调用方式。
    if (before.present && !before.mine) {
      console.log('  ⚠ PATH 上已有另一个同名 ctx 命令（不是本体系的），不做全局链接以免顶掉它。');
      ctxFallbackHint(skillsDir);
      return;
    }
    let linked = linkCtxCli(dir);
    if (!linked.ok) {
      const stale = parseEexistPath(linked.out);
      if (stale && (before.mine || globalCtxIsOurs())) {
        // 归属已确认：这是本体系上一次装的 ctx（多半来自另一个项目）。覆盖成本次这份，
        // 与 unix 侧 npm link 的既有行为一致——那边本来就是直接替换自己的符号链接。
        console.log(`  · 全局命令目录里已有本体系上次留下的 ctx（${stale}），覆盖成本次安装的这份`);
        linked = linkCtxCli(dir, { force: true });
      } else if (stale) {
        console.log(`  ⚠ 全局命令目录里已有一个 ctx 文件，判不出是谁的，不覆盖：${stale}`);
        console.log('     确认它可以丢弃后，删掉该文件（或先跑 npm rm -g ctx）再重跑本安装器；');
        console.log('     想保留它就用 --no-ctx-link 跳过这一段，按下面的兜底方式调用即可。');
        printNpmOutput(linked.out);
        ctxFallbackHint(skillsDir);
        return;
      }
    }
    if (!linked.ok) {
      console.log('  ⚠ npm link 失败（常见原因：npm 全局目录没有写权限）。');
      console.log(`     可手动重试：cd ${dir} && npm link`);
      printNpmOutput(linked.out);
      ctxFallbackHint(skillsDir);
      return;
    }
    // 装完必须真跑一次才算数：npm link 退出码为 0 只说明 shim 写出去了，
    // 不代表它落在 PATH 上、也不代表跑起来是我们这一个。不实测就报成功等于谎报。
    const after = detectCtx();
    if (!after.present) {
      console.log('  ⚠ npm link 跑通了，但 PATH 上仍找不到 ctx：多半是 npm 全局 bin 不在 PATH 上。');
      console.log('     把 `npm prefix -g` 目录下的 bin 加进 PATH 后重开终端，再重跑本安装器。');
      ctxFallbackHint(skillsDir);
      return;
    }
    if (!after.mine) {
      console.log('  ⚠ PATH 上的 ctx 不是本体系这一个（有同名命令排在前面），本次链接未生效。');
      ctxFallbackHint(skillsDir);
      return;
    }
    console.log(`  ✓ ctx 已全局可用（已实跑 ctx --help 验证）｜来源：${dir}`);
    console.log('     · ctx 按当前工作目录找 engineering-context/，在哪个项目里跑就查哪个项目。');
    console.log('     · 该目录被删除（如删掉本项目）后全局命令会失效，重跑安装器即可恢复。');
  } catch (e) {
    console.log(`  ⚠ ctx 全局链接中断（${e.message}），已跳过；skill 安装不受影响。`);
    ctxFallbackHint(skillsDir);
  }
}

// 未装 / 装了但版本判不出 / 正常，三种状态都要能区分：
// 未装决定"用 npm 装"，装了决定"用它自己的 upgrade 升"。
function detectCodegraph() {
  const r = runTool(CODEGRAPH.bin, ['--version'], { quiet: true, timeout: CODEGRAPH_CMD_TIMEOUT_MS });
  if (toolFailed(r)) return { present: false, version: null };
  const m = `${r.stdout || ''}`.match(/(\d+\.\d+\.\d+)/);
  return { present: true, version: m ? m[1] : null };
}

// 新版本检测交给 codegraph 自己的 `upgrade --check`（输出形如
// "CodeGraph  current v1.5.0  latest v1.5.0"）：它知道自己是 bundle / npm / npx 哪种装法，
// 我们不自己查 registry，也就不必跟着它的发布渠道变化走。
// 太旧的版本没有 upgrade 子命令、或输出改版时返回 null，由调用方走"直接尝试升级"的兜底。
function checkCodegraphUpdate() {
  const r = runTool(CODEGRAPH.bin, ['upgrade', '--check'], { quiet: true, timeout: CODEGRAPH_CMD_TIMEOUT_MS });
  if (toolFailed(r)) return null;
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  const m = out.match(/current\s+v?(\d+\.\d+\.\d+)[\s\S]*?latest\s+v?(\d+\.\d+\.\d+)/);
  return m ? { current: m[1], latest: m[2] } : null;
}

// npm 是唯一跨平台可依赖的装法（Node 本来就是本安装器的前提）；
// 官方独立包要 curl|sh 或 PowerShell，分平台两套脚本，只作为失败后的手动提示。
function installCodegraphViaNpm(pin) {
  const spec = pin ? `${CODEGRAPH.npmPackage}@${pin}` : CODEGRAPH.npmPackage;
  console.log(`  → npm install -g ${spec}`);
  return !toolFailed(runTool('npm', ['install', '-g', spec], { timeout: CODEGRAPH_CMD_TIMEOUT_MS }));
}

// PATH 上那份是不是还落后于远端。两个版本号缺任何一个都判 false：未知不等于落后。
function codegraphBehindLatest(version, latest) {
  return Boolean(version && latest && cmpVersion(latest, version) > 0);
}

function codegraphManualHint() {
  console.log(`     手动安装：npm install -g ${CODEGRAPH.npmPackage}`);
  console.log(`     或用官方独立包（不需要 Node）：${CODEGRAPH.repo}`);
}

// 返回可用的 CLI 状态；返回 null 表示本机没有可用的 codegraph，接线与建索引都不再进行。
function ensureCodegraphCli(local, update) {
  if (!local.present) {
    console.log('  · 本机未安装 codegraph');
    if (!installCodegraphViaNpm()) {
      console.log('  ⚠ 安装失败，本次跳过接线与建索引。');
      codegraphManualHint();
      return null;
    }
    const after = detectCodegraph();
    if (!after.present) {
      console.log('  ⚠ 装完仍找不到 codegraph 命令：多半是 npm 全局 bin 不在 PATH 上。');
      console.log('     把 `npm bin -g` 的目录加进 PATH 后重开终端，再重跑本安装器。');
      return null;
    }
    console.log(`  ✓ 已安装 v${after.version || '未知'}`);
    return after;
  }

  const localVersion = local.version || update?.current || null;
  const latest = update?.latest || null;
  console.log(`  · 本机 v${localVersion || '未知'}｜远端 ${latest ? `v${latest}` : '未知（版本检测失败，下面直接尝试升级）'}`);
  if (latest && localVersion && !codegraphBehindLatest(localVersion, latest)) {
    console.log('  · 已是最新，跳过升级');
    return local;
  }

  // 升级优先用 codegraph 自己的 upgrade：它认得 bundle / npm / npx 三种装法并原地更新，
  // 我们盲目 npm 装会在独立包安装的机器上留下一个抢 PATH 的第二份副本。
  console.log('  → codegraph upgrade');
  // viaUpgrade 只记 upgrade 子命令自己成没成功：退回过 npm 的路径 MUST NOT 再退一次，
  // 否则同一条 npm 命令会跑两遍，且下面那句"upgrade 跑通了"会与刚打印的"未成功"自相矛盾。
  const viaUpgrade = !toolFailed(runTool(CODEGRAPH.bin, ['upgrade'], { timeout: CODEGRAPH_CMD_TIMEOUT_MS }));
  let upgraded = viaUpgrade;
  if (!upgraded) {
    console.log('  · codegraph upgrade 未成功（旧版本没有该子命令）→ 退回 npm 安装最新版');
    upgraded = installCodegraphViaNpm('latest');
  }
  let after = detectCodegraph();
  // upgrade 退出码为 0 只说明命令跑通了，不代表 PATH 上那份真的换了版本：本机同时有
  // npm 包与独立包时，upgrade 升的是它自己那份，而 PATH 可能优先命中另一份——那样每次
  // 安装都会报同一个"有新版本"，升完下次照旧再报一遍。已知远端版本时以实际版本为准。
  if (viaUpgrade && codegraphBehindLatest(after.version, latest)) {
    console.log(`  · upgrade 跑通了，但 PATH 上的仍是 v${after.version}（本机多半还有一份副本排在前面）→ 退回 npm 安装最新版`);
    upgraded = installCodegraphViaNpm('latest');
    after = detectCodegraph();
  }
  if (!after.present) {
    console.log('  ⚠ 升级后找不到 codegraph 命令，本次跳过接线与建索引。');
    codegraphManualHint();
    return null;
  }
  // 远端版本未知时我们是"盲升"：以升级前后的版本号为准报告，别把空转说成升级。
  if (!upgraded) console.log(`  ⚠ 升级失败，继续用本机 v${after.version || '未知'}`);
  else if (codegraphBehindLatest(after.version, latest)) {
    console.log(`  ⚠ 升级后 PATH 上仍是 v${after.version}（远端 v${latest}）：本机装了多份 codegraph，`
      + `${process.platform === 'win32' ? '用 `where codegraph`' : '用 `which -a codegraph`'} 看一眼，只留一份后重跑本安装器。`);
  }
  else if (localVersion && after.version === localVersion) console.log(`  · 已是最新（v${after.version}），版本未变`);
  else console.log(`  ✓ 已升级到 v${after.version || '未知'}`);
  return after;
}

// 接线 = 把 codegraph 的 MCP server 写进 agent 配置。项目级只影响本项目；
// Codex CLI 没有项目级 MCP 配置，项目级模式下它必然被跳过——必须明说，否则用户会以为 Codex 那侧也接上了。
function wireCodegraphAgents(location, target) {
  const scope = location === 'local' ? '项目级' : '全局';
  console.log(`  → codegraph install --target=auto --location=${location} --yes（${scope}）`);
  const r = runTool(
    CODEGRAPH.bin,
    ['install', '--target=auto', `--location=${location}`, '--yes'],
    { cwd: target ?? homedir(), timeout: CODEGRAPH_CMD_TIMEOUT_MS },
  );
  if (toolFailed(r)) {
    console.log('  ⚠ agent 接线失败；索引仍可用命令行查询。稍后可在项目目录手动执行：');
    console.log(`     codegraph install --target=auto --location=${location} --yes`);
    return;
  }
  console.log(`  ✓ 已接线（${scope}）`);
  console.log('     · Antigravity 等工具：重启（或重新打开项目）后加载 codegraph MCP server；项目级配置首次使用需批准。');
  if (location === 'local') {
    console.log('     · Codex CLI 没有项目级 MCP 配置，本次未接线；需要时执行（影响你所有项目）：');
    console.log('       codegraph install --target=codex --location=global --yes');
  }
}

function buildCodegraphIndex(target, indexed) {
  if (indexed) {
    console.log(`  · ${CODEGRAPH.indexDir}/ 已存在 → 跳过建索引（auto-sync 保持新鲜；重建用 codegraph index --force）`);
    return;
  }
  console.log('  → codegraph init（建立本仓库索引，大仓库需要几分钟）');
  const r = runTool(CODEGRAPH.bin, ['init'], { cwd: target, timeout: CODEGRAPH_INDEX_TIMEOUT_MS });
  const db = path.join(target, CODEGRAPH.indexDir, CODEGRAPH.dbFile);
  // 新版 init 一步完成"初始化 + 全量索引"，旧版只初始化。以磁盘上的索引文件为准，缺了就补跑。
  if (!toolFailed(r) && !fs.existsSync(db)) {
    console.log('  → codegraph index（init 未产出索引文件，补跑一次全量索引）');
    runTool(CODEGRAPH.bin, ['index'], { cwd: target, timeout: CODEGRAPH_INDEX_TIMEOUT_MS });
  }
  if (fs.existsSync(db)) {
    console.log(`  ✓ 索引已建立：${CODEGRAPH.indexDir}/${CODEGRAPH.dbFile}`);
  } else {
    console.log('  ⚠ 索引未建成，稍后可在项目目录手动执行：codegraph init');
  }
}

function printCodegraphPlan(opt, local, update, indexed, target) {
  if (!local.present) {
    console.log(`  · 本机未安装 → [--dry-run] 将执行 npm install -g ${CODEGRAPH.npmPackage}`);
  } else {
    const latest = update?.latest || null;
    const localVersion = local.version || update?.current || null;
    const verdict = latest && localVersion && !codegraphBehindLatest(localVersion, latest)
      ? '已是最新，将跳过升级'
      : '将执行 codegraph upgrade';
    console.log(`  · 本机 v${localVersion || '未知'}｜远端 ${latest ? `v${latest}` : '未知（版本检测失败）'} → [--dry-run] ${verdict}`);
  }
  console.log(`  · [--dry-run] 将执行 codegraph install --target=auto --location=${opt.codegraphLocation} --yes`);
  if (target == null) {
    console.log('  · 索引按项目建立：在项目根执行 codegraph init');
  } else {
    console.log(indexed
      ? `  · ${CODEGRAPH.indexDir}/ 已存在 → [--dry-run] 将跳过建索引`
      : '  · [--dry-run] 将执行 codegraph init 建立本仓库索引');
  }
}

// 主安装完成后执行。codegraph 是外部工具，任何一步失败都只降级为警告：
// skill、冲突设置与 .gitignore 此时已经落盘，不能被它拖成整体失败。
function syncCodegraph(opt, target) {
  if (opt.noCodegraph) {
    console.log('\n· 跳过 codegraph 检查与建索引（--no-codegraph）');
    return;
  }
  console.log(`\ncodegraph（${CODEGRAPH.why}）`);
  try {
    const local = detectCodegraph();
    const update = local.present ? checkCodegraphUpdate() : null;
    const indexed = target != null && fs.existsSync(path.join(target, CODEGRAPH.indexDir));
    if (opt.dryRun) {
      printCodegraphPlan(opt, local, update, indexed, target);
      return;
    }
    if (!ensureCodegraphCli(local, update)) return;
    wireCodegraphAgents(opt.codegraphLocation, target);
    if (target == null) {
      console.log('  · 索引按项目建立：在项目根执行 codegraph init');
      return;
    }
    buildCodegraphIndex(target, indexed);
  } catch (e) {
    console.log(`  ⚠ codegraph 步骤中断（${e.message}），已跳过；skill 安装不受影响。`);
    codegraphManualHint();
  }
}

async function installGlobal(opt, source) {
  const home = homedir();
  const targetSpecs = resolveTargetSpecs(opt);
  const dirs = targetSpecs.map(t => path.join(home, ...t.globalDir));
  const { skillsRoot, skills, pkgRoot } = source;
  const sourceVersion = readVersionFile(path.join(pkgRoot, 'VERSION'));
  const stampFiles = dirs.map(dir => path.join(dir, VERSION_STAMP));
  const { version: installedVersion, stamped: installedVersionStamped } =
    readInstalledVersion(dirs, skills);
  const isUpgrade = sourceVersion && installedVersion && cmpVersion(sourceVersion, installedVersion) > 0;
  const isDowngrade = sourceVersion && installedVersion && cmpVersion(sourceVersion, installedVersion) < 0;
  const migrations = isUpgrade
    ? collectMigrations(path.join(pkgRoot, 'migrations'), installedVersion, sourceVersion)
    : [];
  const residue = legacyResidue(home, dirs, [], '');
  // 只读列出冲突插件，必须在打印计划以及复制任何 skill 之前完成。
  const pluginPlan = listGlobalConflicts(opt);

  console.log('\ndw-system 安装器');
  console.log(`安装范围：全局用户级（${targetSpecs.map(t => t.label).join(' / ')}，跨项目共享）`);
  console.log('安装源：' + source.label + (sourceVersion ? `（v${sourceVersion}）` : ''));
  if (installedVersion) {
    console.log('已安装版本：v' + installedVersion + (installedVersionStamped ? '' : '（旧安装无版本 stamp，按此版本处理）'));
  }
  console.log('\n将执行：');
  let step = 1;
  for (let i = 0; i < targetSpecs.length; i++) {
    console.log(`  ${step++}) 复制 ${skills.length} 个 skill → ${dirs[i]}/  (${targetSpecs[i].label} 用户级)`);
  }
  for (const name of skills) {
    const existsAnywhere = dirs.some(dir => fs.existsSync(path.join(dir, name)));
    const existsNote = existsAnywhere ? '  (已存在，将覆盖)' : '';
    console.log(`       - ${name}${existsNote}`);
  }
  printGlobalPluginPlan(opt, pluginPlan, step++);
  if (opt.noCompanions) {
    console.log(`  ${step++}) 跳过伴生 skill 检查（--no-companions）`);
  } else {
    console.log(`  ${step++}) 检查并更新【用户级】伴生 skill：${COMPANION_SKILLS.map(c => c.name).join('、')}`);
    console.log(`       装到 ${dirs.join('、')}（跨项目共享，不进任何项目）`);
  }
  if (opt.noCtxLink) {
    console.log(`  ${step++}) 跳过 ctx 全局链接（--no-ctx-link）；ctx 仍可用 node <skill>/scripts/ctx/src/cli.js 调用`);
  } else {
    console.log(`  ${step++}) 把 skill 自带的 ctx CLI 链接成全局命令，并实跑 ctx --help 验证`);
    console.log(`       npm link（在 ${path.join(dirs[0], CTX.skill, CTX.subdir)}）`);
  }
  if (opt.noCodegraph) {
    console.log(`  ${step++}) 跳过 codegraph 检查与建索引（--no-codegraph）`);
  } else {
    console.log(`  ${step++}) 保持 codegraph 为最新，接线到 agent，不在当前目录建立索引`);
    console.log('       索引按项目建立：在项目根执行 codegraph init');
  }
  if (residue.length) {
    console.log(`\n  旧版残留清理（${LEGACY.systemName} → dw-system）：`);
    for (const item of residue) console.log(`       - ${item.label}`);
  }
  const { HL, HL_END } = printVersionNotes({
    installedVersion, sourceVersion, migrations, isUpgrade, isDowngrade,
  });
  console.log('  · 已装进项目里的副本不受影响，仍在原处');

  if (opt.dryRun) {
    syncCompanions(opt, home);
    syncCtx(opt, dirs[0]);
    syncCodegraph({ ...opt, codegraphLocation: 'global' }, null);
    console.log('\n[--dry-run] 未做任何改动。');
    return;
  }

  if (!opt.yes) {
    const ans = (await ask('\n继续？[y/N] ')).trim().toLowerCase();
    if (ans !== 'y' && ans !== 'yes') { console.log('已取消。'); return; }
  }

  // 全局插件卸载是不可逆的用户级副作用，必须在旧残留清理与 skill 复制之前完成。
  uninstallGlobalPlugins(pluginPlan);

  removeLegacyInstall(residue);
  for (const dir of dirs) {
    copySkills(skillsRoot, skills, dir);
    console.log(`✓ ${skills.length} 个 skill 已复制 → ${dir}（${skills.join('、')}）`);
  }
  if (sourceVersion) {
    for (const file of stampFiles) fs.writeFileSync(file, sourceVersion + '\n');
    console.log(`✓ 已写入版本 stamp v${sourceVersion}（${VERSION_STAMP}）`);
  }
  printMigrationReminder({ installedVersion, sourceVersion, migrations, HL, HL_END });

  syncCompanions(opt, home);
  syncCtx(opt, dirs[0]);
  syncCodegraph({ ...opt, codegraphLocation: 'global' }, null);

  console.log('\n完成。下一步：');
  console.log(`  · 重启 ${targetSpecs.map(t => t.label).join(' / ')}（或在任一项目重新打开），全局 skill 才会进入新会话。`);
  console.log('  · 到任一项目里唤起 skill 即会初始化该项目；已装进项目里的副本仍在原处。');
}

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  if (opt.help) { console.log(helpText()); return; }

  let source;
  try {
    source = acquireSource(opt);
    if (opt.global) return installGlobal(opt, source);

    const target = path.resolve(opt.target || process.cwd());
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
      throw new Error(`目标目录不存在：${target}`);
    }

    const { skillsRoot, skills, pkgRoot } = source;

  const skillsDestDir = path.join(target, '.agents', 'skills');
  // 在任何目标读取/删除/复制前统一校验 .agents 与 .agents/skills 目录链及版本戳文件，防止穿越仓外符号链接误删或落盘
  const skillsDirGuard = ensureSafeHookDir(target, ['.agents', 'skills'], { create: false });
  if (!skillsDirGuard.ok) {
    throw new Error(`安装中止：拒绝通过不受信任的目录链接写入 .agents/skills（${skillsDirGuard.reason}）`);
  }
  const stampPreCheck = inspectExistingPath(path.join(skillsDestDir, VERSION_STAMP));
  if (stampPreCheck.error || (stampPreCheck.exists && (stampPreCheck.isSymlink || !stampPreCheck.isFile))) {
    throw new Error(`安装中止：版本戳路径 ${path.join(skillsDestDir, VERSION_STAMP)} 为符号链接或不可写非普通文件`);
  }

  // 版本与迁移：源版本来自 dw-system/VERSION；已装版本来自目标 stamp，
  // 无 stamp 但已存在源同名 skill 的旧安装按 LEGACY_VERSION 处理；全新安装无需迁移。
  const sourceVersion = readVersionFile(path.join(pkgRoot, 'VERSION'));
  const skillDestDirs = [skillsDestDir];
  const stampFiles = skillDestDirs.map(dir => path.join(dir, VERSION_STAMP));
  const { version: installedVersion, stamped: installedVersionStamped } =
    readInstalledVersion(skillDestDirs, skills);
  const isUpgrade = sourceVersion && installedVersion && cmpVersion(sourceVersion, installedVersion) > 0;
  const isDowngrade = sourceVersion && installedVersion && cmpVersion(sourceVersion, installedVersion) < 0;
  const migrations = isUpgrade
    ? collectMigrations(path.join(pkgRoot, 'migrations'), installedVersion, sourceVersion)
    : [];
  const agentsFile = path.join(target, 'AGENTS.md');
  const geminiFile = path.join(target, 'GEMINI.md');
  const codexToDisable = opt.noPlugins ? [] : CODEX_CONFLICTS.filter(c => !isKept(c.key, opt.keep));
  const codexToKeep = opt.noPlugins ? [] : CODEX_CONFLICTS.filter(c => isKept(c.key, opt.keep));

  // 入口可能是软链接（多工具共用一份指导文件是常见做法）：写入落到链接目标，
  // 链接本身保持不变；断链在这里就失败，不留下改了一半的目标项目。
  const agentsEntry = assertWritableEntry(agentsFile, target);
  const geminiEntry = assertWritableEntry(geminiFile, target);
  const sharedEntry = agentsEntry === geminiEntry;
  const geminiPresent = !sharedEntry && fs.existsSync(geminiEntry);
  const initialAgentsRaw = readTextIfExists(agentsEntry);
  const initialGeminiRaw = sharedEntry ? '' : readTextIfExists(geminiEntry);
  // 提示块只写进本次写入前就已存在的入口文件：MUST NOT 为了写提示而凭空造出第二个入口文件。
  const hintEntries = [...new Set([agentsEntry, ...(geminiPresent ? [geminiEntry] : [])].filter(entry => fs.existsSync(entry)))];
  const workflowHintBlock = buildWorkflowHintBlock(skillsRoot);
  // 新块优先；没有新块才读旧名字的块（升级路径）。
  const workflowBlockOf = raw => getMarkedBlock(raw, WORKFLOW_MODE_START, WORKFLOW_MODE_END)
    ?? getMarkedBlock(raw, ...LEGACY.workflowMarkers);
  const agentsModeBlock = workflowBlockOf(initialAgentsRaw);
  const geminiModeBlock = sharedEntry ? null : workflowBlockOf(initialGeminiRaw);
  // 混合状态：两个入口各自解析，一律以 AGENTS.md 为准；
  // 只有 GEMINI.md 存在旧块/新块时由 GEMINI.md 接管并同步到 AGENTS.md。
  const agentsParsed = parseWorkflowBlock(agentsModeBlock, entryLabel(agentsFile, agentsEntry, target));
  const geminiParsed = sharedEntry ? null : parseWorkflowBlock(geminiModeBlock, entryLabel(geminiFile, geminiEntry, target));
  if ((agentsModeBlock || geminiModeBlock) && !agentsParsed && !geminiParsed) {
    throw new Error('安装校验失败：AGENTS.md / GEMINI.md 的 dw-workflow 标记块读不出任何已知字段'
      + `（已知字段：mode / ${WORKFLOW_FIELDS.map(f => f.key).join(' / ')}）`);
  }
  const existingModeBlock = agentsParsed ? agentsModeBlock : geminiModeBlock;
  const fromLegacyBlock = existingModeBlock != null
    && existingModeBlock === getMarkedBlock(agentsParsed ? initialAgentsRaw : initialGeminiRaw, ...LEGACY.workflowMarkers);
  const workflowSettings = resolveWorkflowSettings(agentsParsed || geminiParsed, fromLegacyBlock);
  const workflowModeBlock = workflowSettings
    ? buildWorkflowBlock(skillsRoot, workflowSettings, existingModeBlock)
    : null;
  const codexMode = await chooseCodexConflictMode(opt, codexToDisable.length > 0);
  // 先只读取并校验全局插件清单；真正卸载在用户确认后、目标项目落盘前执行。
  const codexUninstallIds = codexMode === 'uninstall' && !opt.dryRun
    ? findInstalledCodexConflicts()
    : [];
  // docs/ 与 engineering-context/ 是否入库：在打印计划之前问，
  // 让"继续？[y/N]"面对的是一份已经确定下来的改动清单。
  const gitignoreFile = path.join(target, '.gitignore');
  const gitignoreRaw = readTextIfExists(gitignoreFile);
  const projectDocsInGit = await chooseProjectDocsInGit(opt, gitignoreRaw);
  const residue = legacyResidue(target, skillDestDirs, [
    { file: agentsEntry, raw: initialAgentsRaw, label: entryLabel(agentsFile, agentsEntry, target) },
    ...(geminiPresent ? [{ file: geminiEntry, raw: initialGeminiRaw, label: entryLabel(geminiFile, geminiEntry, target) }] : []),
  ], gitignoreRaw);

  // 计划
  console.log('\ndw-system 安装器');
  console.log('目标项目：' + target);
  console.log('安装源：' + source.label + (sourceVersion ? `（v${sourceVersion}）` : ''));
  if (installedVersion) console.log('已安装版本：v' + installedVersion + (installedVersionStamped ? '' : '（旧安装无版本 stamp，按此版本处理）'));
  console.log('\n将执行：');
  console.log(`  1) 复制 ${skills.length} 个 skill → ${path.relative(target, skillsDestDir) || skillsDestDir}/  (Antigravity · Codex · OpenCode · ZCode · WorkBuddy 项目级)`);
  for (const name of skills) {
    const existsNote = fs.existsSync(path.join(skillsDestDir, name)) ? '  (已存在，将覆盖)' : '';
    console.log(`       - ${name}${existsNote}`);
  }
  if (codexToDisable.length || codexToKeep.length) {
    console.log('  2) 在本项目处理以下冲突插件/技能：');
    if (codexToDisable.length) {
      if (codexMode === 'uninstall') {
        console.log(`       Codex → 全局卸载（影响所有项目）${codexUninstallIds.length ? `：${codexUninstallIds.join('、')}` : ''}`);
      } else {
        console.log(`       Codex → ${entryLabel(agentsFile, agentsEntry, target)}  (自动触发约束，仅影响本项目)`);
      }
      for (const c of codexToDisable) console.log(`       - ${c.key}\n           ↳ ${c.reason}`);
    }
    if (codexToKeep.length) {
      console.log(`       保留并撤销旧约束: ${codexToKeep.map(c => c.key).join('、')}`);
    }
  } else {
    console.log('  2) 不修改任何冲突插件/技能设置' + (opt.noPlugins ? '（--no-plugins）' : '（全部 --keep）'));
  }
  console.log('  3) 在 .gitignore 追加已安装 skill 目录与版本 stamp（幂等标记块，避免本体系随仓库提交）');
  if (projectDocsInGit === 'no') {
    console.log('       docs/ 与 engineering-context/ 一并写进该标记块（你选择不提交进 git）');
  } else if (projectDocsInGit === 'yes') {
    console.log('       docs/ 与 engineering-context/ 不忽略，随仓库提交（默认，改主意用 --docs-in-git=no 重跑）');
  } else {
    console.log('       docs/ 与 engineering-context/ 已被你自己的 .gitignore 规则忽略：不发问，也不接管这些规则');
  }
  if (opt.noCompanions) {
    console.log('  4) 跳过伴生 skill 检查（--no-companions）');
  } else {
    console.log(`  4) 检查并更新【用户级】伴生 skill：${COMPANION_SKILLS.map(c => c.name).join('、')}`);
    console.log(`       装到 ${userSkillDirs(homedir(), opt).join('、')}（跨项目共享，不进本项目、不写本项目 .gitignore）`);
    console.log('       本地已是最新则跳过；目标是 symlink 或 git 工作区时只报告版本、不覆盖；无网时降级为警告');
  }
  if (opt.noCtxLink) {
    console.log('  5) 跳过 ctx 全局链接（--no-ctx-link）；ctx 仍可用 node <skill>/scripts/ctx/src/cli.js 调用');
  } else {
    console.log('  5) 把 skill 自带的 ctx CLI 链接成全局命令，并实跑 ctx --help 验证');
    console.log(`       npm link（在 ${path.join('.agents', 'skills', CTX.skill, CTX.subdir)}）`);
    console.log('       失败只降级为警告，并打印 node <skill>/scripts/ctx/src/cli.js 兜底调用方式');
  }
  if (opt.noCodegraph) {
    console.log('  6) 跳过 codegraph 检查与建索引（--no-codegraph）');
  } else {
    console.log('  6) 保持 codegraph 为最新，接线到 agent，并对本项目建立索引');
    console.log(`       未安装 → npm install -g ${CODEGRAPH.npmPackage}；已安装 → codegraph upgrade（已最新则跳过）`);
    console.log(`       codegraph install --target=auto --location=${opt.codegraphLocation} --yes`
      + (opt.codegraphLocation === 'local' ? '（仅本项目；Codex CLI 无项目级配置会被跳过）' : '（影响你所有项目）'));
    console.log(`       ${CODEGRAPH.indexDir}/ 不存在时 codegraph init 建索引（大仓库需要几分钟）；已存在则跳过`);
    console.log('       任何一步失败只降级为警告，不影响上面的 skill 安装');
  }
  if (opt.installHooks) {
    console.log('  7) 安装受管确定性钩子（--install-hooks）：.githooks/pre-commit 与 .agents/hooks.json（调用 ctx gate；不覆盖用户自写钩子）');
  }
  if (residue.length) {
    console.log(`\n  旧版残留清理（${LEGACY.systemName} → dw-system）：`);
    for (const item of residue) console.log(`       - ${item.label}`);
  }
  // 版本升级的迁移高亮提示（dry-run 同样展示）
  const { HL, HL_END } = printVersionNotes({
    installedVersion, sourceVersion, migrations, isUpgrade, isDowngrade,
  });

  if (workflowModeBlock && workflowHintBlock && hintEntries.length) {
    const names = hintEntries.map(entry =>
      entry === agentsEntry ? entryLabel(agentsFile, agentsEntry, target) : entryLabel(geminiFile, geminiEntry, target));
    console.log(`\n  · 顶部提示块（动手前先加载 dw-workflow）写入：${[...new Set(names)].join('、')}`);
  }

  // 标记块迁移：改写前打印前后对照。dry-run 同样展示。
  if (workflowSettings?.migrated) {
    console.log(`\n${HL}  ⚠ dw-workflow 配置标记块将改写为新字段（改写前后对照）：${HL_END}`);
    console.log(`       旧：${workflowFieldSummary(existingModeBlock)}`);
    console.log(`       新：${workflowFieldLine(workflowSettings)}`);
    if (workflowSettings.inferred) {
      console.log(`       · 协作面沿用推断结果：${workflowSettings.collaboration === 'team'
        ? '存在其他人类协作方（collaboration="team"）'
        : '没有其他人类协作方（collaboration="solo"）'}。`);
      console.log(`       · 合并方式沿用推断结果：${workflowSettings.mergeGate === 'pr'
        ? '推送 + PR + 平台自动合并（merge-gate="pr"）'
        : '本地非快进合并（merge-gate="direct"）'}；如需改为另一种，改这一行即可。`);
    } else {
      console.log('       · 三个字段原样保留，只去掉 mode。');
    }
    console.log('       · 代码事实一律走 engineering-context 卡片层，与这份声明无关；'
      + '有没有代码图谱索引则由每次唤起时探测得出。');
  }
  // 两个入口各有一份且字段不一致：以 AGENTS.md 为准会改掉 GEMINI.md 里用户显式配过的值，
  // 不说的话他不会有任何察觉。
  if (geminiPresent && agentsParsed && geminiParsed
    && workflowFieldSummary(geminiModeBlock) !== workflowFieldSummary(agentsModeBlock)) {
    console.log(`\n${HL}  ⚠ 两个入口的 dw-workflow 配置不一致，将按 AGENTS.md 统一：${HL_END}`);
    console.log(`       GEMINI.md 原为：${workflowFieldSummary(geminiModeBlock)}`);
    console.log(`       AGENTS.md 为：${workflowFieldSummary(agentsModeBlock)}；不对就改 AGENTS.md 里的字段后再跑一次。`);
  }
  // 已装 skill 早于新字段格式而配置已是新格式：显式报告，不静默继续。
  if (workflowSettings?.isNewFormat && installedVersion
      && cmpVersion(installedVersion, WORKFLOW_FIELD_MIN_VERSION) < 0) {
    console.log(`\n${HL}  ⚠ skill 版本落后于配置：本项目标记块已是新字段格式（需 skill ≥ v${WORKFLOW_FIELD_MIN_VERSION}），`
      + `而已装 skill 为 v${installedVersion}。请重跑安装器升级 skill（本次运行即在做这件事；`
      + '其他协作者也需各自重跑一次，skill 目录不入库）。' + HL_END);
  }

  // 只认版本戳：用户级目录里有同名目录不代表是本体系装的（可能是使用者自己放的）。
  const globalDirsAll = allGlobalSkillDirs(homedir());
  const globalInstall = readInstalledVersion(globalDirsAll, skills);
  if (globalInstall.stamped) {
    const stampedDirs = HARNESS_TARGETS
      .filter(t => [VERSION_STAMP, LEGACY.versionStamp]
        .some(stamp => readVersionFile(path.join(homedir(), ...t.globalDir, stamp))))
      .map(t => `~/${t.globalDir.join('/')}`);
    console.log(`\n  本机另有全局安装 v${globalInstall.version}（${stampedDirs.join('、')}）：同名 skill 两份并存时哪份生效由对应工具决定，建议只保留一种`);
  }

  console.log('\n  ⚠ 提示：');
  if (codexMode === 'uninstall') {
    console.log('     · Codex 已选择全局卸载；该选择会影响当前用户的其他项目。');
  } else {
    console.log('     · Codex 默认采用项目级 AGENTS.md 自动触发约束，不动全局插件。');
    console.log('     · 全局（其他项目）不受影响。撤销：删掉本项目 AGENTS.md 里对应的标记块即可。');
  }
  if (opt.dryRun) {
    syncCompanions(opt, homedir());
    syncCtx(opt, skillsDestDir);
    syncCodegraph(opt, target);
    console.log('\n[--dry-run] 未做任何改动。');
    return;
  }

  if (!opt.yes) {
    const ans = (await ask('\n继续？[y/N] ')).trim().toLowerCase();
    if (ans !== 'y' && ans !== 'yes') { console.log('已取消。'); return; }
  }

  // 全局卸载是不可逆的用户级副作用，必须在任何目标项目文件写入前完成。
  // 这样 CLI 不可用或卸载失败时，目标项目保持原样。
  if (codexMode === 'uninstall' && codexToDisable.length) {
    uninstallCodexConflicts(codexUninstallIds);
  }

  // 0) 旧名字的 skill 目录与版本戳：先删再复制，删除失败时项目仍是完整的旧安装。
  removeLegacyInstall(residue);

  // 1) 复制所有 skill 到项目级统一目录 .agents/skills/
  copySkills(skillsRoot, skills, skillsDestDir);
  console.log(`\n✓ ${skills.length} 个 skill 已复制 → ${skillsDestDir}（${skills.join('、')}）`);
  if (sourceVersion) {
    for (const f of stampFiles) writeStampNoFollow(f, sourceVersion + '\n');
    console.log(`✓ 已写入版本 stamp v${sourceVersion}（${VERSION_STAMP}）`);
  }
  printMigrationReminder({ installedVersion, sourceVersion, migrations, HL, HL_END });

  // 1b) 幂等追加 .gitignore 标记块，避免安装的 skill 随目标仓库提交
  const gitignoreMerged = replaceLegacyBlock(
    gitignoreRaw, gitignoreBlock(skills, projectDocsInGit),
    [GITIGNORE_START, GITIGNORE_END], LEGACY.gitignoreMarkers,
  );
  if (gitignoreMerged !== gitignoreRaw) {
    fs.writeFileSync(gitignoreFile, gitignoreMerged);
    assertMarkedBlock(readTextIfExists(gitignoreFile), GITIGNORE_START, GITIGNORE_END, gitignoreFile);
    console.log(`✓ 已在 ${path.relative(target, gitignoreFile)} 追加已安装 skill 的忽略规则（幂等标记块）`);
    if (projectDocsInGit === 'no') {
      console.log('  ↳ docs/ 与 engineering-context/ 已一并忽略（改主意用 --docs-in-git=yes 重跑）');
    } else if (projectDocsInGit === 'yes') {
      console.log('  ↳ docs/ 与 engineering-context/ 随仓库提交（该选择已记进标记块，重装不再询问；改主意用 --docs-in-git=no 重跑）');
    }
  }

  // 2a) 写 Codex 项目级自动触发约束
  if (codexToDisable.length && codexMode === 'guard') {
    const raw = readTextIfExists(agentsEntry);
    const merged = replaceLegacyBlock(
      raw, codexGuardBlock(codexToDisable), [CODEX_GUARD_START, CODEX_GUARD_END], LEGACY.codexGuardMarkers,
    );
    fs.writeFileSync(agentsEntry, merged);
    assertCodexGuard(readTextIfExists(agentsEntry), codexToDisable, agentsEntry);
    console.log(`✓ 已在 ${entryLabel(agentsFile, agentsEntry, target)} 写入并校验 Codex 自动触发约束（仅本项目）`);
  } else if (codexToKeep.length) {
    const raw = readTextIfExists(agentsEntry);
    const withoutGuard = removeMarkedBlock(
      removeMarkedBlock(raw, ...LEGACY.codexGuardMarkers), CODEX_GUARD_START, CODEX_GUARD_END);
    if (withoutGuard !== raw) {
      fs.writeFileSync(agentsEntry, withoutGuard);
      console.log(`✓ 已从 ${entryLabel(agentsFile, agentsEntry, target)} 移除 Codex 自动触发约束`);
    }
  }

  // 2a') 旧名字的约束块一个入口也不留：本次不写 Codex 约束（--no-plugins 等）时 AGENTS.md 里的那份
  // 走这里删；GEMINI.md 若带着这个块同样删，否则残留清单每次都会再列一遍。
  for (const entry of geminiPresent ? [agentsEntry, geminiEntry] : [agentsEntry]) {
    const raw = readTextIfExists(entry);
    const cleaned = removeMarkedBlock(raw, ...LEGACY.codexGuardMarkers);
    if (cleaned !== raw) fs.writeFileSync(entry, cleaned);
  }

  // 2b) 若任一入口已有标记块，幂等同步到 AGENTS.md（及已存在的 GEMINI.md）。
  // 两个入口指向同一实体文件（一方是另一方的软链接）时只写一次，避免二次写入盖掉刚写好的结果。
  if (workflowModeBlock) {
    const entries = geminiPresent ? [agentsEntry, geminiEntry] : [agentsEntry];
    const written = [];
    for (const entry of entries) {
      const raw = readTextIfExists(entry);
      const writeHint = Boolean(workflowHintBlock) && hintEntries.includes(entry);
      let merged = replaceLegacyBlock(
        raw, workflowModeBlock, [WORKFLOW_MODE_START, WORKFLOW_MODE_END], LEGACY.workflowMarkers);
      if (writeHint) {
        merged = mergeTopBlock(merged, workflowHintBlock, WORKFLOW_HINT_START, WORKFLOW_HINT_END);
      }
      fs.writeFileSync(entry, merged);
      assertMarkedBlock(readTextIfExists(entry), WORKFLOW_MODE_START, WORKFLOW_MODE_END, entry);
      assertWorkflowFieldsKept(readTextIfExists(entry), workflowSettings, entry);
      if (writeHint) {
        assertHintBlockKept(readTextIfExists(entry), workflowHintBlock, entry);
        written.push(path.relative(target, entry) || entry);
      }
    }
    console.log(sharedEntry
      ? `✓ 已同步并校验 ${path.relative(target, agentsEntry) || agentsEntry} 的 dw-workflow 配置标记块（AGENTS.md 与 GEMINI.md 共用此文件）`
      : geminiPresent
        ? '✓ 已同步并校验 AGENTS.md / GEMINI.md 的 dw-workflow 配置标记块'
        : '✓ 已同步并校验 AGENTS.md 的 dw-workflow 配置标记块');
    if (written.length) console.log(`✓ 已写入并校验 ${written.join('、')} 的 dw-workflow 顶部提示块`);
  }

  if (codexMode === 'uninstall' && codexToDisable.length) {
    const raw = readTextIfExists(agentsEntry);
    const withoutGuard = removeMarkedBlock(
      removeMarkedBlock(raw, ...LEGACY.codexGuardMarkers), CODEX_GUARD_START, CODEX_GUARD_END);
    if (withoutGuard !== raw) {
      // 只删安装器自己创建出来的空 AGENTS.md；入口是软链接时既不删链接也不删它
      // 指向的共用文件，改为写回去掉约束块后的内容。
      const isPlainOwnFile = agentsEntry === agentsFile;
      if (!withoutGuard.trim() && !initialAgentsRaw.trim() && !workflowModeBlock && isPlainOwnFile) {
        fs.rmSync(agentsEntry, { force: true });
      } else {
        fs.writeFileSync(agentsEntry, withoutGuard);
      }
      console.log(`✓ 已移除 ${entryLabel(agentsFile, agentsEntry, target)} 的 Codex 自动触发约束（已改为全局卸载）`);
    }
  }

  // 2c) 块类残留逐项核销：旧名字的标记确实不在了才报"已改写"，还在就中止——静默留下旧块，
  // 下次运行会按旧块再迁移一遍。
  for (const item of residue.filter(r => r.kind === 'block')) {
    const raw = readTextIfExists(item.file);
    const left = [LEGACY.workflowMarkers, LEGACY.codexGuardMarkers, LEGACY.gitignoreMarkers]
      .filter(markers => getMarkedBlock(raw, ...markers));
    if (left.length) throw new Error(`安装校验失败：${item.file} 里仍有旧名字的标记块（${left.map(m => m[0]).join('、')}）`);
    console.log(`✓ 已改写 ${item.label}`);
  }

  // 3) 伴生 skill：装到用户级目录，失败只警告，不影响上面已完成的项目安装
  syncCompanions(opt, homedir());

  // 4) ctx：把随 skill 落盘的 CLI 链接成全局命令；失败只警告并给出兜底调用方式
  syncCtx(opt, skillsDestDir);

  // 5) codegraph：保持最新 + 接线 + 建索引；同样失败只警告
  syncCodegraph(opt, target);

  // 6) 可选确定性机械钩子：显式 --install-hooks 时安装受管 .githooks/pre-commit 与 .agents/hooks.json
  if (opt.installHooks) {
    installProjectHooks(target);
  }

  console.log('\n完成。下一步：');
  console.log('  · 重启 Antigravity / Codex 等工具（或在本项目重新打开），项目级配置/指令才会进入新会话。');
  console.log('  · 在项目里唤起 skill（提到"AI 辅助开发 / 生成 spec / coding plan / 需求澄清"即可），');
  console.log('    首次会询问本项目是否有其他人类协作方与合并方式，并写入 AGENTS.md（已存在 GEMINI.md 时一并同步）；');
  console.log('    代码事实一律走 engineering-context 卡片层，无需回答；有没有代码图谱索引由每次唤起时探测得出。');
  } finally {
    source?.cleanup();
  }
}

function isDirectCliRun() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isDirectCliRun()) {
  main().catch(e => { console.error(`✗ ${e.message}`); process.exit(1); });
}
