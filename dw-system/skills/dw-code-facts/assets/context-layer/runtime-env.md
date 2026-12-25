# Runtime Env — 运行态测试环境与异构评审配置

> 运行态自验证闭环（本地或远程测试环境）与可选异构跨模型对抗评审的唯一配置落点。
> 「运行态测试环境」各字段保持 `【】` 占位时视为**未配置**：流程自动跳过运行态自闭环，不告警、不阻断。
> **严禁在本文件写入任何明文密码、Token、API Key 或私钥**；凭据一律写环境变量名或已被 `.gitignore` 忽略的 `secrets/` 路径。

## 运行态测试环境

- 环境类型：【local / remote-url / remote-ssh】
- 访问地址（前端或服务入口）：【如 http://127.0.0.1:3000 或 https://staging.example.com】
- 启动 / 同步部署命令：【如 pnpm dev，或远端构建与重启脚本】
- 浏览器 / CDP 观测入口：【如 playwright / http://127.0.0.1:9222；无界面写 无】
- 服务端日志观测命令：【如 ssh test-host "tail -n 200 /var/log/app.log"；本机写日志路径或命令】
- 凭据引用方式：【如 环境变量 TEST_API_TOKEN 或 tests/fixtures/login/secrets/account.json；无写 无】
- 允许操作范围与安全红线：【如 仅允许操作测试租户 test_sandbox，禁止清库或触碰生产地址】

## 异构跨模型对抗评审（可选）

> 留空或保持 `【】` 占位时，按 `dw-review-gate` 的 `评审门禁.md` §异构跨模型对抗复核 顺序依次回退环境变量 `DW_CROSS_REVIEW_CMD`、本机异构只读 CLI；均不可用时诚实降级为单模型评审，不阻断。

- 只读评审命令模板：【如 <异构只读CLI> --sandbox read-only -（优先经标准输入或临时文件传递 prompt，禁止未转义拼接 shell）；也可通过环境变量 DW_CROSS_REVIEW_CMD 注入】
- 并发与用量约束：【如 并发上限 3、连续派发间隔 ≥30s、周用量 ≥80% 先暂停询问】
