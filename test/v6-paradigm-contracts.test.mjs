// 6.0 范式升级契约机器闸（FR-001 / FR-002 / FR-003 / FR-006 / FR-007 / FR-008）。
//
// 锁结构与契约、不锁措辞；所有切段均使用锚点断言，找不到锚点直接判红而不退回全文匹配。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { readSkillFile } from './skill-files.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runtimeEnvTplPath = path.join(repoRoot, 'dw-system', 'skills', 'dw-code-facts', 'assets', 'context-layer', 'runtime-env.md');

function sliceSection(body, heading) {
  const start = body.indexOf(heading);
  assert.notEqual(start, -1, `切段锚点「${heading}」缺失——不得退回全文匹配`);
  const level = heading.trim().match(/^#+/)[0].length;
  const rest = body.slice(start + heading.length);
  const next = rest.search(new RegExp(`^#{1,${level}} `, 'm'));
  return next === -1 ? rest : rest.slice(0, next);
}

test('FR-001：确认门规范声明 ≤20 行决策摘要卡固定四块，且结果验收卡在场', () => {
  const gateDoc = readSkillFile('确认门.md');
  const sec = sliceSection(gateDoc, '### 摆什么给拍板人（决策摘要卡）');
  assert.match(sec, /≤20 行/);
  for (const piece of ['改前与改后', '明确不做什么', '风险与兼容取舍', '核心验收场景', '结果验收卡']) {
    assert.ok(sec.includes(piece), `决策摘要卡小节缺少关键块：${piece}`);
  }
});

test('FR-002：Lean 可逆快车道具备全部四项准入条件，且守住“未获确认不合并”与完成门核验红线', () => {
  const lean = readSkillFile('路径-lean.md');
  const sec = sliceSection(lean, '## 可逆快车道（先跑后审）');
  for (const req of ['判定问题全否且影响面说得清', '未命中大架构确认门', '兼容取舍清单为空', '完全可逆', '自动化验证回路']) {
    assert.ok(sec.includes(req), `可逆快车道准入条件缺失：${req}`);
  }
  assert.ok(sec.includes('合并前的拍板人结果确认'), '可逆快车道缺少合并前结果确认护栏');
  const orderSec = sliceSection(lean, '## 顺序');
  assert.match(orderSec, /11a[\s\S]*结果验收卡[\s\S]*MUST NOT 合并/, 'Lean 顺序表 11a 必须明确未获拍板人确认不得合并');

  const worktreeDoc = readSkillFile('worktree开发纪律.md');
  const mergeSec = sliceSection(worktreeDoc, '## 完成与自动合并门');
  assert.match(mergeSec, /spec 过稿门已通过[\s\S]*可逆快车道的结果验收卡/, '完成与自动合并门 MUST 核验 spec 过稿门与结果验收卡已获确认');
});

test('FR-003：评审门禁落地厂商中立的异构跨模型对抗复核且不裁剪既有轴', () => {
  const reviewGate = readSkillFile('评审门禁.md');
  const sec = sliceSection(reviewGate, '### 异构跨模型对抗复核（可选增强）');
  assert.match(sec, /不改三类对象面闭集/);
  assert.match(sec, /DW_CROSS_REVIEW_CMD/);
  assert.match(sec, /runtime-env\.md/);
  assert.match(sec, /强制只读沙箱/);
  assert.match(sec, /降级不阻断/);
  const tpl = readSkillFile('子代理模板.md');
  const advTpl = sliceSection(tpl, '## 异构对抗评审 prompt 模板');
  assert.match(advTpl, /严禁修改任何文件/);
});

test('FR-007：runtime-env.md 模板存在、禁明文凭据，且实现纪律接入运行态自验证闭环', () => {
  assert.ok(fs.existsSync(runtimeEnvTplPath), '缺少 runtime-env.md 模板');
  const tpl = fs.readFileSync(runtimeEnvTplPath, 'utf8');
  assert.match(tpl, /严禁在本文件写入任何明文密码/);
  assert.match(tpl, /remote-url/);
  assert.match(tpl, /remote-ssh/);

  const impl = readSkillFile('实现纪律.md');
  const sec = sliceSection(impl, '## 运行态自验证闭环');
  assert.match(sec, /runtime-env\.md/);
  assert.match(sec, /未配置.*跳过|全为占位.*跳过/);
  assert.match(sec, /MUST NOT 伪造通过/);
});

test('FR-008：测试资产纪律 §6 覆盖定向属性/变异验证与 tests/holdout 只读盲测保护', () => {
  const asset = readSkillFile('测试资产纪律.md');
  const sec = sliceSection(asset, '## 6. 核心模块深度验证（属性测试、变异测试与 Holdout 盲测集）');
  assert.match(sec, /属性测试（PBT）/);
  assert.match(sec, /变异自检/);
  assert.match(sec, /tests\/holdout\//);
  assert.match(sec, /DW_ALLOW_HOLDOUT_EDIT=1/);
  assert.match(sec, /holdout-guard/);
});

test('FR-006：代码事实纪律 §11 与评审处置覆盖 ctx gate / ctx gc 与复利收口', () => {
  const facts = readSkillFile('代码事实纪律.md');
  const sec = sliceSection(facts, '## 11. 机械闸、运行态配置与持续熵减（复利收口）');
  assert.match(sec, /ctx gate/);
  assert.match(sec, /ctx gc/);
  assert.match(sec, /runtime-env\.md/);
  const handle = readSkillFile('评审处置.md');
  assert.match(handle, /复利收口/);
});
