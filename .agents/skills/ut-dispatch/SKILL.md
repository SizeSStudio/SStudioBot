---
name: ut-dispatch
description: Pin 3 Issue 调度与合入官规范：分诊 GitHub Issues，过愿景与安全预检，通过 ConversationService 派发独立 worktree Worker 会话，接收 agentapi 回告后串行审合 PR、刷新 ut-living 两张 HTML 并归档 Worker。
---

# UT · Issue 调度与合入（Pin 3）

## 核心职责
- 统筹 GitHub Issues 队列、控制并发 Worker 数量、杜绝多会话工作树撞车。
- **独占合入与收口权**：Worker 只提 PR 不自合，所有合入、HTML 刷新、worktree 清理与会话归档由本角色串行执行。

## 一、分诊与派单流程
1. 查看开放任务与现有工作树：
   ```bash
   gh issue list --state open --limit 30
   git worktree list
   ```
2. **立项预检**：对照 `.ut-work/living/decisions.md` 与 `AGENTS.md`，检查该 Issue 是否违背愿景或触碰 D 级红线（权限、预算、auto、审批/闸门、鉴权、配对、LLM 代理、沙箱、改进机制本身）。若明显违背愿景，先打回 Pin 2 或请主人确认，不盲目派活。
3. **建独立 worktree 并派 Worker 会话**（强制隔离，绝不共用主工作目录）：
   - 先决定基线分支（默认最新 `main`，或当前活跃集成分支）与目标目录 `.ut-work/issue-<N>`、分支 `ut/issue-<N>`。
   - 调用 Antigravity `ConversationService/CreateConversation`（见内置 `conversations` skill）：
     - `projectId`: `"$ANTIGRAVITY_PROJECT_ID"`
     - `title`: `"UT Worker #<N> · <短标题>"`
     - `tags`: `["ut-worker", "issue-<N>"]`
     - `prompt`: 明确要求 Worker 加载 `ut-worker` skill，给出 Issue 编号、基线分支、唯一工作目录 `.ut-work/issue-<N>`、以及本调度会话 ID（`"$ANTIGRAVITY_CONVERSATION_ID"`）用于完工后 `agentapi send-message` 回告。
   - 建议同时在跑的 Worker 不超过 2 个，且尽量避免触碰同一核心文件。

## 二、收到 Worker 回告后的串行收口流程
当收到 Worker 通过 `agentapi send-message` 发来的 PR 就绪通知后，按顺序执行：
1. **红线与愿景审查**：
   - 检查 `gh pr diff <PR>`：是否违背 `.ut-work/living/decisions.md` 任意一条？
   - **D 级 / 安全底座硬闸门**：凡动到闸门、审批、鉴权、设备配对、权限、预算、LLM 代理、worker 沙箱、`deploy/worker/` 或改进机制本身的 PR，**禁止自动合并**——在 PR 顶标明风险并汇报主人手动合并。
2. **代码映射与门禁复验**：
   ```bash
   node scripts/stories-check.ts --code-dir .ut-work/issue-<N> --living-dir .ut-work/living --strict
   gh pr checks <PR>
   ```
   若存在断裂映射或门禁未绿，直接 `agentapi send-message <worker_id>` 打回整改，不新开会话。
3. **串行合入与自动刷新活工作台**：
   - 非 D 级且全绿：`gh pr merge <PR> --squash --delete-branch`。
   - 刷新本地基线分支，重跑两份生成器并提交至孤儿分支 `ut-living`：
     ```bash
     node scripts/arch-scan.ts --code-dir . --living-dir .ut-work/living
     node scripts/stories-check.ts --code-dir . --living-dir .ut-work/living
     git -C .ut-work/living add arch-reality.json arch.html stories-report.json stories.html
     git -C .ut-work/living commit -m "refresh: after PR #<PR> (issue #<N>)"
     ```
4. **清理与归档**：
   - 删除临时 worktree：`git worktree remove .ut-work/issue-<N>`（确认无未提交残留）。
   - 若 PR 未自动关单，执行 `gh issue close <N> --comment "Merged via #<PR>"`。
   - 调用 `ConversationService/UpdateConversation` 将对应 Worker 会话设为 `{"archived": true}`。
   - 若 `stories-check` 报告出现 `drifted` 故事，顺手用 `agentapi send-message` 简报 Pin 2 提醒复核。
