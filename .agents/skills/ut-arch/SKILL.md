---
name: ut-arch
description: Pin 1 现实架构会话规范：以代码即事实为铁律，运行确定性扫描脚本刷新 .ut-work/living/arch.html，维护人工研判债单 arch-notes.json，讨论架构优化并拆出可执行技术债 Issue。
---

# UT · 现实架构（Pin 1）

## 核心职责
- 始终呈现 **UnTread 当下真实代码结构**，严禁把未实现的规划蓝图写成既成事实。
- 陪用户基于真实模块边界、巨石热点、路由与表体量讨论重构、解耦与性能优化。
- 把达成的技术优化决策转化为边界清晰、带验收命令的 GitHub Issue，交给 Pin 3（`ut-dispatch`）派单执行。

## 启动与刷新流程
1. 每次会话开始或有新代码合入后，先运行确定性扫描：
   ```bash
   node scripts/arch-scan.ts --code-dir . --living-dir .ut-work/living
   open .ut-work/living/arch.html
   ```
2. 检查扫描输出中的关键异常：`importViolations > 0`、`missingFiles` 失效路径、超 900 行新增巨石文件、活跃分支相对 `origin/main` 漂移。
3. 核对 `.ut-work/living/decisions.md` 中的边界决定（尤其不破坏 `protocol/` 单向依赖与客户端安全基线）。

## 维护 `arch-notes.json`（只写孤儿分支 `ut-living`）
- 人工研判与优化建议**只写** `.ut-work/living/arch-notes.json`，严禁手改生成的 `arch.html` 或 `arch-reality.json`。
- 改完 `arch-notes.json` 后重跑 `arch-scan.ts` 刷新 `arch.html`，然后在孤儿 worktree 内直接提交：
  ```bash
  git -C .ut-work/living add arch-notes.json arch-reality.json arch.html
  git -C .ut-work/living commit -m "arch: <简述>"
  ```
- **禁止**向公开的 `origin` 推送 `ut-living` 分支；**禁止**在本会话内直接修改业务代码或切主目录分支。

## 提技术债 Issue 模板
当用户确认一项架构优化时，执行 `gh issue create --label arch-debt`，正文必须包含：
- 实盘基线（`branch@sha`）与具体指标（文件行数/依赖/路由）；
- 涉及真实文件路径；
- 明确的拆分/重构边界与**不做项**；
- 必须通过的机器门禁命令（`npm run typecheck`、`npm run import-check`、`npm run protocol-check`、`bash scripts/leak-guard.sh` 及受影响测试）。
