# W7：从 Mac 首装到切换

W7 还没有切线上实例。green VPS 的 SStudioBot 目录已清空；SSH 和操作系统保留。真正的线上切换、Feishu `shadow` → `live`、以及打开 `relay.enabled`、`fcm.enabled`、`mcp_open`，都要单独明确确认。

## 入口

Mac 客户端的首装入口由 Electron 主进程发起系统 `ssh`：

1. 使用 Mac 当前用户的 SSH config、ssh-agent 和 known_hosts；客户端不收集密码，不读取私钥，不设置 `StrictHostKeyChecking=no`，也不打开 agent forwarding。
2. 先做只读 preflight：系统、Node ≥24、`sudo -n`、systemd、`sbot` 用户，以及 `/srv/data/sbot` / `/srv/sbot` 是否存在。结果只回传聚合状态，不把远端 stdout/stderr 放进客户端状态或事件流。
3. 只有 preflight 显示目标为空，且我在客户端输入完全一致的 `INITIALIZE EMPTY SSBOT INSTANCE`，才允许初始化。已有目录、链接或任何预检失败都拒绝；初始化不删除、不覆盖、不跟随已有目录。
4. 初始化完成后，仍走现有的一次性配对码流程；客户端配置页是唯一的配置入口。setup 不另造配置协议，也不把密钥放进 SSH 参数或日志。

当前首装实现是安全边界和空实例目录初始化的第一片；新 hub/relay 的完整部署单元、Mac UI 页面和正式 W7 切换仍在准备中，不能把这片当作已经完成的安装器。

## 切换（等我点头）

准备完成后，按以下顺序执行；每个标有“确认”的动作都必须先得到确认：

1. **确认**：确定维护窗口和回滚负责人；保持 Feishu `shadow`。
2. 只读检查：服务、目录属主和权限、配置 schema、Node、`secrets.env` 能否由新服务账户写入（不读取秘密）、`/tasks`、客户端配对和模型端点。
3. **确认**：初始化空实例；安装新 hub unit 和需要的可选节点/中继 unit；所有公网/推送/MCP 开关仍关闭。
4. 用客户端配对并在配置页写入配置；先保存 Feishu `shadow`、Qwen `bulk` 和 `thinking_budget`，再在客户端检查状态。
5. 只在导入 plan 不超过 `import.max_usd` 时运行 `sbot import`；超出就停，不提高上限、不使用 `--accept-cost`。
6. 用客户端和测试 home 验收：`/tasks`、设备、状态、消息读取；检查 `outbox` 和 `push_queue` 均为 0。
7. **确认**：如需上线，才把 Feishu 从 `shadow` 改为 `live`；`relay.enabled`、`fcm.enabled`、`mcp_open` 仍分别单独确认。
8. 回滚：停止新 hub，保留新目录供排查；恢复到上一个已验证的 unit/config。若旧实例已经被明确删除，则没有旧实例可自动回滚，只能停止新服务并按备份/重新初始化处理。
