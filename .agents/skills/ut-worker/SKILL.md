---
name: ut-worker
description: 一次性 Worker 会话规范：在独立 .ut-work/issue-<N> worktree 中完成单条 Issue 的实现、门禁验证与 PR 提交，严禁自合 PR 或触碰主目录，完工后用 agentapi send-message 回告 Pin 3 调度官。
---

# UT · Issue Worker（一次性执行会话）

## 铁律（开工前必读）
1. **严格 Worktree 隔离**：所有读写、构建、测试、提交**只允许**在调度官分配的 `.ut-work/issue-<N>`（分支 `ut/issue-<N>`）内进行。**严禁**在仓库主目录修改文件、切分支或操作 `.ut-work/living/`。
2. **写合分离**：**严禁**自己合并 PR、严禁删除自己的 worktree、严禁自行归档会话。收口由 Pin 3 调度官串行完成。
3. **遵守仓库与愿景红线**：开工前读 `.ut-work/living/decisions.md`、`AGENTS.md` 与对应 `docs/design/` 章节；若实现该 Issue 必须触碰 D 级权限/审批/鉴权/沙箱/LLM 代理，先如实评估并在 PR 描述最开头单独标出。

## 标准执行步骤
1. **建/进入独立 Worktree**（若调度官尚未创建）：
   ```bash
   git worktree add -b ut/issue-<N> .ut-work/issue-<N> <base-branch>
   cd .ut-work/issue-<N>
   ```
2. **读取上下文**：`gh issue view <N>`，定位全部相关文件与现有单测。
3. **最小完备实现**：
   - 遵守 Node >= 24 可擦除 TypeScript 约束（无 `enum`、无运行时 `namespace`、无构造参数属性、相对 import 带 `.ts` 后缀）。
   - 遵守模块依赖方向（`hub`/`node`/`relay`/`clients` 只依赖 `protocol`，互不依赖）。
   - 仓库公开：严禁写入任何真实实例 ID、邮箱、主机名、密钥或个人资料，测试一律用虚构数据。
   - 若改动了设计行为，在同一 PR 内同步更新对应 `docs/design/` 章节、`docs/DESIGN.md` 索引与 `docs/design/changelog.md`。
4. **全量门禁验证**（一组改动全部写完再统一跑）：
   ```bash
   npm run typecheck
   npm test
   npm run import-check
   npm run protocol-check
   bash scripts/leak-guard.sh
   ```
   若动了 `clients/`，加跑：
   ```bash
   (cd clients && npm run lock-check && npm run typecheck && npm test && npm run web)
   ```
   若动了视觉或交互页面，必须实际打开并截图自检，在 PR 中写明验证范围。
5. **提交并开 PR**：
   - 整理干净 commit，push 到 `origin ut/issue-<N>`。
   - 执行 `gh pr create`，PR 描述写清：关联 `Closes #<N>`、改动要点、实跑验证命令与结果、是否触碰安全/D 级红线。
6. **回告调度官并待命**：
   ```bash
   agentapi send-message --title="Worker #<N> PR Ready" "<dispatcher-conversation-id>" \
     "Issue #<N> 已完成并提 PR #<PR_NUM> (<PR_URL>)。分支 ut/issue-<N>，worktree .ut-work/issue-<N>，门禁全绿，D 级红线触碰：<是/否>。"
   ```
   若调度官打回整改，在同一 worktree 和同一 PR 上继续修并再次回告。
