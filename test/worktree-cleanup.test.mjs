import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readSkillFile } from './skill-files.mjs'

const policy = readSkillFile('worktree开发纪律.md')
const reference = '`worktree开发纪律.md` §临时文件清理判据'

function section(title) {
  const headings = [...policy.matchAll(/^#{2,} (.+)$/gm)]
  const offset = headings.findIndex((heading) => heading[1] === title)
  assert.notEqual(offset, -1, `缺少小节：${title}`)
  return policy.slice(headings[offset].index, headings[offset + 1]?.index)
}

test('自动清理限本任务，跨任务、跨项目须用逐项确认', () => {
  const rule = section('临时文件清理判据')
  assert.match(rule, /本任务[\s\S]*worktree 的 `\.tmp\/`[\s\S]*主工作树的 `\.tmp\/<任务名>\/`/)
  assert.match(rule, /MUST NOT\s+(?:清扫|清理|删除)[^。\n]*其他任务[^。\n]*其他项目/)
  assert.match(rule, /(?:MUST\s+(?!NOT\b)|必须|须)[^。\n]*逐项确认[^。\n]*(?:不动|不得处理|不得删除)/)
})

test('待拍板的草稿和引用材料不需要先交付才受保护', () => {
  const rule = section('临时文件清理判据')
  const pending = rule.split('\n').find((line) => line.includes('待确认产物'))
  assert.ok(pending, '缺少待确认产物的独立判据')
  for (const kind of ['PRD', 'spec', '原型', '问答', '评审', '引用']) {
    assert.ok(pending.includes(kind), `漏了受保护的材料：${kind}`)
  }
  assert.match(pending, /MUST NOT[^。\n]*删除/)
  assert.match(pending, /(?:也包括|涵盖|保护范围还包括)[^，。\n]*现行草稿引用的材料/)
  assert.match(rule, /无法(?:确认|判断)[^\n]*保留[^\n]*报告/)
})

test('恢复副本是删除的前提，移除 worktree 前核对连带删除', () => {
  const rule = section('临时文件清理判据')
  assert.match(rule, /(?:删除|移除|移出)(?:原位|原件|源副本)?前[，：\s]*(?:MUST\s+(?!NOT\b)|必须|须)\s*(?:确认|核验|验证)[^。\n]*(?<![不无])(?:可|能)[^。\n]*恢复/)
  assert.match(rule, /MUST NOT[^\n]*rm -rf[^\n]*唯一副本/)
  const closeout = section('收尾步骤')
  assert.ok(closeout.includes(reference))
  assert.match(closeout, /(?:连带|随之)[^\n]*删除/)
  const removal = closeout.split('\n').find((line) => /^\d+\. /.test(line) && line.includes('`git worktree remove`'))
  assert.ok(removal, '缺少移除步骤')
  const condition = removal.match(/只有([^。\n]+?)[，,]\s*才(?:能|可|用)/)?.[1]
  assert.ok(condition, '移除操作必须有前置条件')
  assert.match(condition, /待确认(?:的)?(?:产物|材料|文件)\s*(?:均|都)?\s*(?:已|完成)[^，。\n]*(?:安全保全|安全迁出)/)
  assert.match(condition, /(?:每个|所有)[^、，。\n]*连带删除[^、，。\n]*未跟踪文件\s*(?:均|都)?\s*(?:在|落在|位于)\s*清理范围内/)
  assert.match(condition, /(?:且|并|均)\s*(?:可|能)(?:安全)?恢复/)
  assert.match(removal, /保留 worktree[^。\n]*分支/)
  assert.ok(section('失败与阻塞').includes(reference))
})

test('分发模板和本仓库入口都把清理路由到同一判据', () => {
  const snippet = readSkillFile('base.md')
  assert.ok(snippet.includes(reference))
  for (const filename of ['AGENTS.md', 'CLAUDE.md']) {
    const source = readFileSync(new URL(`../${filename}`, import.meta.url), 'utf8')
    const block = source.match(/<!-- dw-workflow:start -->([\s\S]*?)<!-- dw-workflow:end -->/)
    assert.ok(block, `${filename} 缺少标记块`)
    assert.ok(block[1].includes(reference), `${filename} 缺少清理判据指针`)
  }
})
