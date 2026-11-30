<!-- 本片段从不单独注入：注入或替换时 MUST 只取下方 start 与 end 之间的**块内内容**（不含两行标记本身），拼在 `base.md` 的块内内容之后，再用一对标记包裹。属性行（含 collaboration / merge-gate / worktree-dir）只在 `base.md` 里，本片段 MUST NOT 出现属性行。 -->
<!-- dw-workflow:start -->
> - 本项目存在其他人类协作方：每个仓库有明确 owner，**改动别人的仓库前 MUST 先对齐 owner**（要改什么、为什么、对该仓对外契约的影响、合并时机）；跨三个以上仓库的需求在 Overview 后开评审会，结论回写 Overview 的"已定决策"表。
> - **兼容取舍每次由业务方拍板**，AI 与工程侧不代拍；送审时用业务语言给出受影响范围、三个选项与推荐。
> - 多仓合并顺序按 `dw-workflow` 的 `00-流程总纲.md` §多边界的合并顺序 推导，先与各仓 owner 协商确认再执行。
<!-- dw-workflow:end -->
