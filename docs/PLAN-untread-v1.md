# UnTread 本机 1.0 落地计划（`feat/harness-agy-untread`）

> 退路分支：`backup/pre-v1-goal-20261201`（基线提交 `98358ea`）
> 执行原则：每完成一个里程碑，统一跑门禁、做 1 笔干净 commit 并回写本文件；同一阻塞连续修 2 轮不过立刻记录阻塞与前提复核，绝不死循环；全部测试与 E2E 只在临时 `mkdtemp` 目录运行，不触碰用户现有 `~/Library/Application Support/UnTread/local-hub` 实例数据。

## 里程碑总览

| 里程碑 | 目标 | 核心机器验收命令 | 状态 | 提交 |
|---|---|---|---|---|
| **M0** | 消除 `--selftest` 钥匙串弹窗（`use-mock-keychain`）并补单测 | `cd clients && npm run typecheck && node --test desktop/test/*.test.ts` + 限时 15s `--selftest` | `done` | `2b24f9c` |
| **M1** | Mac `launchd` 独立常驻后端（`relay`/`hub`/`node` 拆出 Electron）+ `scripts/install-mac-services.sh` + 客户端自动发现并复用本机常驻服务 | `bash -n scripts/install-mac-services.sh` + `node --test clients/desktop/test/local-hub.test.ts` + `npm run typecheck` | `done` | `a929080` |
| **M2** | 全仓清退 `sbot` 历史包名/CLI/配置默认路径/可见文案（保留平滑回退兼容与迁移说明） | `npm run typecheck` + `UT_SKIP_AGY_PROBE=1 node --test hub/test/*.test.ts` + `cd clients && npm run typecheck && npm test` + `import-check` + `protocol-check` + `leak-guard` | `done` | `175db66` |
| **M3** | 客户端第 1 刀：主对话多模态图片/文件附件透传至 `agy acp`（`image`/`embeddedContext`）、工具折叠与流式排版打磨、清理非必要设置横幅 | `npm run typecheck` + `node --test hub/test/harness-agy.test.ts` + `cd clients && npm run typecheck && npm test && npm run web` | `done` | `c9fc61a` |
| **M4** | 客户端第 2 刀：WorkView 与侧栏呈现本机常驻服务/节点状态、飞书事件流与零跳转审批卡 | `cd clients && npm run typecheck && npm test && npm run web` | `done` | `3789a64` |
| **M5** | 客户端第 3 刀：ReflectView / SelfView 惯性小环卡（看见→认可想改→送一程→放下）、多视角互参对照与 `kb/` 联邦知识库查验面板 | `cd clients && npm run typecheck && npm test && npm run web` | `done` | `cad0f96` |
| **M6** | 最终验收交付：本地 Vite 无头浏览器逐页截图盲检 M3–M5 + 临时目录零 API Key 真 `agy acp + Hydrogen` E2E + 最终打包签名 `--selftest` + 本机一键切换安装与回滚说明 | 全量门禁 + 无头截图自查 + 真机 E2E + `package:mac` / `sign:mac` / `--selftest` | `done` | M6 |

## 进度与阻塞日志

- `2026-12-01 21:57`：初始化任务单，创建退路分支 `backup/pre-v1-goal-20261201`，启动 M0。
- `2026-12-01 21:58`：完成 M0（`main.ts` `--selftest` 启用 `use-mock-keychain` 并跳过真实 `safeStorage`，47/47 桌面单测 + 无弹窗实测 `--selftest` 全过）；进入 M1。
- `2026-12-01 22:07`：完成 M1（新增 `deploy/macos/com.untread.{relay,hub,node}.plist.in` 与 `scripts/install-mac-services.sh`，`LocalHubManager` 支持自动发现并复用外部 `launchd` 后端且退出桌面端绝不杀常驻进程，`local-hub.test.ts` 8/8 + `plutil -lint` + `typecheck` + `import-check` + `leak-guard` 全过）；进入 M2。
- `2026-12-01 22:14`：完成 M2（统一全仓包名 `@ut/*` / `@ut-clients/*`、`ut`/`ut-node`/`ut-relay` CLI、新实例默认 `db/ut.db` / `~/.config/ut-node` / `.ut-wt/` / `ut-YYYY-MM-DD.tar.age` 与用户可见文案；平滑兼容既有 `sbot.db` / `SBOT_*` / `.sbot-wt/` / `sbot-*.tar.age`，并按 wire v1 协议冻结规则保留 Noise 握手域标签 `sbot-noise/1` 免强制重配；服务端 440/440 + 客户端 173/173 + `lock-check` + `import-check` + `protocol-check` + `leak-guard` 全过）；进入 M3。
- `2026-12-01 22:22`：完成 M3（新增协议加法字段 `MessageReq.attachments` 与 `Input.attachments`，Hub 将附件落盘至 `blobs/` 并由 `AgyAcpRunner` 编码为原生 ACP `image`/`resource` 块；前端 `ChatView` 支持选图/粘贴截图/拖拽与客户端自动压缩，优化 `ToolActionsGroup` 中文语义与实时运行态，并去除主对话非必要设置横幅；服务端 67/67 + 客户端 173/173 + `npm run web` + 全量门禁全过）；进入 M4。
- `2026-12-01 22:25`：完成 M4（侧栏、标题栏诊断与 `WorkView` 顶部呈现本机 `launchd` 常驻/节点/飞书监听状态；收件事件流补齐飞书/邮件/其他来源筛选、高优高亮与所属事项跳转；`ChatView` 新增跨会话零跳转待审批条，并完善 `ApprovalCard` 编辑草稿后一键「保存并批准」；客户端 173/173 + `npm run web` + `import-check` + `leak-guard` 全过）；进入 M5。
- `2026-12-01 22:31`：完成 M5（新增只读 `GET /api/v1/memory/kb-query` 接口；升级 `SelfView` 四阶段概览条与结构化惯性小环卡（同意态徽章、出处证据、矛盾提示）；升级 `ReflectView` 多视角互参「对得上 / 对不上」双栏对照卡片，并在「回看」页内置一等公民 `联邦知识库 KB` 查验/Claims 筛选/目录挂载面板；服务端 67/67 + 客户端 173/173 + `npm run web` + 全量门禁全过）；进入 M6。
- `2026-12-01 22:44`：完成 M6 最终验收：
  1. 零 API Key 真实闭环 E2E（临时 `mkdtemp` 目录）：新实例落 `db/ut.db`；真 `agy acp`（v1.5.21）经 Hub MCP `memory_read` 准确读出暗码 `墨水-8848`；真多模态 1×1 红图 PNG + Markdown 附件经 `blobs/` 透传至 `agy acp` 识别纯红图片并复述暗码 `青瓷-2026`；真 Hydrogen（`gemini-4-hydrogen-low`）返回合法分拣 JSON。
  2. 真实 Electron `ut-app://app/` + Noise NK 配对态 1440×900 逐页截图盲检 8 张（0 console error），发现并修复 2 处真实缺陷：标题栏诊断浮层被右侧检查器遮挡（`<header>` 补 `relative z-30`）、`KbWorkbenchPanel` 字面反引号渲染（改为 `<code>launchd</code>`），并将 `createInvite` 统一切换为 `untread://pair#v1.`。
  3. 全量门禁与打包签发通过：服务端/协议/节点/KB 441/441、客户端 173/173、`typecheck`、`lock-check`、`import-check`、`protocol-check`（316 schemas / 166 routes）、`leak-guard` 全绿；已打包并签名 `clients/desktop/release/UnTread-darwin-arm64/UnTread.app`（`UnTread Local Dev`，`codesign --verify --deep --strict` 通过），包内 `--selftest` 零钥匙串弹窗退出 0（`samples: 27, injected: 0, cspErrors: []`）。

## M2 命名清退与平滑迁移说明

- **包名与 CLI**：根包 `untread`，子包 `@ut/{protocol,hub,node,relay,kb}`、`ut-clients` / `@ut-clients/{app,web,desktop}`；CLI 以 `ut`、`ut-node`、`ut-relay` 为主，保留 `sbot` / `sbot-node` / `sbot-relay` 兼容别名。
- **默认数据与配置路径**：新建实例默认落 `db/ut.db`、`~/.config/ut-node`、`~/.local/state/ut-node`、`<repo>/.ut-wt/<task>`、`ut-YYYY-MM-DD.tar.age`；既有 `db/sbot.db`、`~/.config/sbot-node`、`SBOT_*` 环境变量、`.sbot-wt/`、`sbot-*.tar.age` 继续自动识别，零数据丢失、无需手动迁库。
- **协议底层不变项**：Noise 握手域标签（`sbot-noise/1`、`sbot-auth/1`、`sbot-pair/1`）属 v1 线协议不可变常量，继续保留以保证已配对设备免重配；`core/` 保持冻结不动。
