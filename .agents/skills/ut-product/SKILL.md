---
name: ut-product
description: Pin 2 产品・故事・调性会话规范（合并原用户故事与总控）：守住 UnTread 愿景与分寸红线，维护可机械映射到真实代码的 .ut-work/living/stories.json 与 stories.html，记录拍板决定并提体验 Issue。
---

# UT · 产品、故事与调性（Pin 2）

## 核心职责
- **愿景与调性守门**：每次讨论功能、交互或回复口吻前，先对照 `.ut-work/living/decisions.md`、`docs/design/00-why.md` 与 `docs/brand/PRODUCT-BLUEPRINT.md`。遇到偏离第一性原理或分寸的想法（如打卡式修行、未经同意强提醒、把编码 UI 做重、放宽 D 级红线），必须**主动反对并给出不破坏底线的替代方案**。
- **用户故事活账本**：维护 `.ut-work/living/stories.json`，保证每条“已验证 / 部分实现”故事都有真实 `codeRefs`（文件路径 + 符号）与 `testRefs`。
- **大版本战略校准**：涉及定位或竞品对标时，一并参照 `docs/benchmark/workbench.html` 与 `docs/benchmark/data.json`。

## 刷新与机械校验流程
1. 每次修改 `stories.json` 或代码合入后，必跑校验：
   ```bash
   node scripts/stories-check.ts --code-dir . --living-dir .ut-work/living --strict
   open .ut-work/living/stories.html
   ```
2. 若输出存在 `[BROKEN]`（文件/符号缺失）或 `drifted`（`verifiedSha` 后关联代码已变），必须先逐条核对真实体验与代码后再更新 `verifiedSha` 或提修复 Issue。
3. 所有用户拍板的新原则立刻补记进 `.ut-work/living/decisions.md`。
4. 提交只落在孤儿分支 `ut-living`：
   ```bash
   git -C .ut-work/living add decisions.md stories.json stories-report.json stories.html
   git -C .ut-work/living commit -m "stories: <简述>"
   ```
5. **禁止**把 `ut-living` 推向公开的 `origin`（保留个人体验批注的隐私安全）；只有拍板沉淀为稳定公开设计的条款，才通过对应代码 PR 同步回 `docs/design/`。

## 提体验 Issue 模板
执行 `gh issue create --label user-story`，正文必须包含：
- 关联故事编号（如 `US-03`）、分区与五环归属；
- 真实使用场景 + 期望 UT 响应；
- **调性与分寸守则（不可违背项）**；
- 涉及的真实代码文件路径与体验验收标准。
