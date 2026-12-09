---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-09'
authority_refs:
  - '本仓库已处理过的 bug：现象、根因、处理方案、防回归落点'
---

# Bug 修复历史

> 每修一个 bug 追加一条，按日期倒序。修 bug 前 MUST 先用关键词检索本文（`dw-bug-diagnosis` 的 Phase 0），MUST NOT 整份读进上下文。

### [2026-12-09] 全量测试里两条 unreadable 用例恒红：chmod 000 后卡片照样读得出

- 根因：`test/ctx-domain-cards.test.mjs` 与 `test/ctx-dependency-cards.test.mjs` 的 unreadable 用例用 `chmod 000` 造读不出的卡片，只在 Windows 与 root 下跳过。`os.tmpdir()` 所在目录带继承 ACL（`ls -le` 显示 `inherited allow read`），`chmod 000` 后进程仍读得出，`cards.js#unreadableCards` 如实没报，断言落空。被测代码无误。
- 处理方案：两条用例改用悬空软链接替换卡片文件：`readFileSync` 恒抛错，与权限读不出走同一个 `catch`，不受 ACL 与用户身份影响；建符号链接被拒（`EPERM`）时 `t.skip` 写明原因。造样本前先断言"读得出时不判"。`test/AGENTS.md` §写闸的约定 记一条造读不出文件的写法。
- 修复版本：4.1.0 之后的未发布改动（仅测试）。
- 回归测试：两条用例本身。反向自检：让 `unreadableCards` 读不出时不记录，两条均变红；撤掉转绿。
- 测试样本：无（样本在临时目录现场构造）。

### [2026-12-09] 批注对话里自己那条批注的原话点「修改」没反应、点「删除」删不掉

- 根因：`anno.js#openThread` 给原话那一行生成按钮时，为判权限把整条批注传给 `rowButtons`，按钮编号因此写成批注编号（如 `u1`）；点击处理按约定把空编号当"原话"，拿到 `u1` 后去追加评论里找、找不到就直接返回，于是改与删都没反应。原话那一行已带批注的 `uid` 与 `from`，判权限不需要整条批注。
- 处理方案：原话那一行与其他行一样把自身传给 `rowButtons`，按钮编号为空串，与点击处理同一口径。元素批注与全局反馈共用这段，一并修好。
- 修复版本：4.1.0 之后的未发布改动（4.1.0 起带此问题）。
- 回归测试：`test/prototype-annotations.test.mjs` 的「自己批注的原话：点「修改」进入改原话、点「删除」删整条」，修复前在"原话行的修改按钮带空编号"处变红。
- 测试样本：无（回路在测试里切出真实的 `openThread` / `rowButtons` 现场生成浮层）。

### [2026-12-04] 批注图钉被弹窗、抽屉等浮层之外的元素盖不住（R11）：图钉始终显示在浮层之上

- 根因：图钉层级为 880，而 `UI原型纪律.md` §8.4 要求自定义层级严格小于 880，浮层因此必然在图钉之下，盖住带批注元素时图钉仍露在上面。
- 处理方案：图钉层级降为 1，纪律改为浮层显式写不小于 2 的层级；没有层级的兄弟内容仍在图钉之下，2026-08-27 的修复不回退（`docs/decisions/0014-原型批注改为服务端合并写回.md`）。
- 修复版本：4.0.0 之后的未发布改动。
- 回归测试：`test/prototype-overlay-pin.test.mjs`。浏览器回路在本座位因 Chrome 被系统拒绝而跳过，结构回路由红转绿；浏览器回路的实跑已挂账（`docs/report/测试场景覆盖度.md`）。
- 测试样本：无（回路由 `composeTemplate` 现场装配原型，没有可固化的输入文件）。

### [2026-11-29] 跨任务清扫误删待落盘 PRD 及其引用材料

- 根因：清扫把没有同名 worktree、未合并分支或当天修改记录当成任务已结束，用只按类别确认的清单跨项目删除，未核对草稿是否待拍板、材料是否仍被引用，也没有可恢复副本。
- 处理方案：`worktree开发纪律.md` §临时文件清理判据 限定自动清理范围，单列待确认材料，要求先验证恢复路径。移除 worktree 前也核对连带删除范围。
- 修复版本：3.5.0 之后的未发布改动。
- 回归测试：`test/worktree-cleanup.test.mjs`，核对清理范围、草稿与引用、恢复要求及入口接线。
- 测试样本：`test/fixtures/worktree-cleanup/incident.md`（脱敏事故摘记）。

### [2026-09-21] 安装器每次都报 codegraph 有新版本，升完下次照旧再报

- 根因：`install.mjs#ensureCodegraphCli` 用 `codegraph upgrade` 的退出码判升级成没成。本机同时装了 npm 包（`/opt/homebrew/bin/codegraph`，PATH 优先）与独立包（`~/.local/bin/codegraph`）两份时，`upgrade` 认得自己是独立包那份并把它升到最新、退出码为 0，而 PATH 优先命中的 npm 那份版本不变。退出码为 0 时代码不再退回 npm，并在版本没变时打印「已是最新（v1.5.0），版本未变」——此时它自己刚算出远端是 1.6.0，这句是谎报。
- 处理方案：升级后重新探测，PATH 上那份仍低于远端（`install.mjs#codegraphBehindLatest`）即判升级未生效，退回 `npm install -g <包>@latest`；npm 也换不掉则明确告警并提示用 `which -a codegraph`（Windows 用 `where`）查多份副本。远端版本未知的盲升路径口径不变。使用者当场把本机 npm 那份升到 1.6.0，两份版本一致。
- 修复版本：3.1.0 之后的未发布改动（`dw-system/VERSION` 为 3.1.0，本条随下一个版本发布）
- 回归测试：`test/codegraph.test.mjs` 的 `upgrade 跑通却没换版本：退回 npm 装最新版，MUST NOT 说成"已是最新"` 与 `npm 也换不掉 PATH 上那份：明确告警并指出本机有多份副本`（假 CLI 新增 `upgradeNoop` / `npmNoop` 两个状态）
- 测试样本：无（触发条件是本机 PATH 上有两份 codegraph，没有可固化的输入文件；现场版本号已写进上面的根因）
