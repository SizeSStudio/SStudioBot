# 11 首装与切换手册（W7）

09 W7 的展开：涵盖**空 VPS 从零首装 Beta**（当前主线）和**旧核心停机切换 / 回滚**（如仍保留旧库快照）。**👍 = 动线上或打开外发开关，等我点头再做**。

## 一、从零首装 Beta（空 VPS + Mac SSH 隧道）

适用于已清空的 Linux VPS（SSH 和系统保留，没有旧 `sbot-core`）。全程不暴露公网端口、不开启飞书外发、不开启公网中继或推送；所有外发开关默认关。

### 布局

| 项 | 路径 / 设置 |
|---|---|
| Hub 服务 | `sbot-hub.service`（`deploy/hub/`） |
| Hub home | `/srv/data/sbot-hub`（`sbot:sbot-h` `0710`） |
| Hub 代码 | `/srv/data/sbot-hub-app`（`sbot-deploy` workspace 布局，`deploy/hub/deploy-hub.env.in` → `/etc/sbot/deploy.env`） |
| LLM 代理 | `127.0.0.1:7811`（仅本机回环） |
| 中继（Beta 回环） | `sbot-relay.service` 监听 `127.0.0.1:7840`（经 Mac SSH 隧道转发，不暴露公网） |
| lark-cli 目录 | `/srv/data/sbot-hub/lark`（可选，开启飞书 user 读时才用到） |

### 步骤

1. **前置检查（VPS 上，只读）**：
   - 确认 `/opt/node/bin/node --version` ≥ 24、`systemctl`、`sudo -n true` 可用。
   - 确认旧 SStudioBot 目录已清空（`/srv/data/sbot-hub` 不存在）。
2. **👍 静默安装并启动 `sbot-hub`**（在 VPS 的仓库 `main` checkout 中执行）：
   ```bash
   sudo bash deploy/hub/install.sh --fresh
   sudo sbot status
   ```
   这一步会自动建 `sbot` 用户与 `sbot-h` 组、生成静默初始配置（飞书 `shadow`、全部定时任务关闭、`relay/fcm/mcp` 关闭）、创建空 `0600` `secrets.env`、拉取构建首个 release 并启动 `sbot-hub`（确认 `hub up`）。
3. **👍 安装本机回环 `sbot-relay`（零域名 / 零公网暴露）**：
   ```bash
   sudo bash deploy/relay/install.sh
   # 生成 RELAY_TOKEN（只写进 secrets.env，终端只打印其 sha256）
   t=$(openssl rand -base64 32 | tr -d '\n=')
   printf 'RELAY_TOKEN="%s"\n' "$t" | sudo -u sbot tee -a /srv/data/sbot-hub/secrets.env >/dev/null
   printf '%s' "$t" | sha256sum | cut -d' ' -f1
   unset t
   ```
   把 `sudo sbot status` 里的 `hub_pk` 和上面输出的 `token_hash` 写入 `/etc/sbot-relay/relay.yaml`，然后 `sudo systemctl reload sbot-relay`。
4. **👍 开启回环中继并配对 Mac 桌面客户端**：
   - 在 VPS 上 `sudo sbot config edit console.yaml`，设 `relay: { enabled: true, url: ws://127.0.0.1:7840/v1/hub }`，重启 `sudo systemctl restart sbot-hub`，确认 `sudo sbot status` 显示「中继：开，已连上」。
   - 在 Mac 终端开 SSH 隧道：`ssh -N -L 7840:127.0.0.1:7840 <vps-ssh-host>`。
   - 在 VPS 上执行 `sudo sbot pair`，把一次性链接贴进 Mac 桌面客户端完成 Noise 加密配对。
   - 配对成功后，在客户端「它自己 → 模型 / 密钥 / 配置」中填入模型端点、密钥和个人设置，即可跑通对话、工具和基础 Beta 验收。
5. **后续按需单独打开（每项单独确认 👍）**：
   - 本机节点：`sudo SBOT_NODE_SOCK=/srv/data/sbot-hub/node/hub.sock bash deploy/node/install.sh --server`
   - Mac 节点：在 Mac 上 `bash deploy/node/install.sh`，再按提示配对（`sudo sbot pair --node`）
   - 飞书上线：`sudo sbot config edit channels.yaml`（`mode: live`）并重启 `sbot-hub`
   - 公网中继（手机 / 离开 SSH 隧道）：配置域名 DNS + TLS + `deploy/relay/nginx-relay.conf.example`，将 `relay.url` 改为 `wss://<host>/v1/hub`

---

## 二、旧核心停机切换与迁移（如保留旧 `sbot-core`）

> 下面保留原 W7 旧库并存切换方案，供需要从旧 `/srv/data/sbot` 迁移数据或保留 `--rollback` 退回路径时使用。

### 布局 ※

| | 旧核心（不动） | 新主 |
|---|---|---|
| 单元 | `sbot-core.service` | `sbot-hub.service`（`deploy/hub/`，和旧的 `Conflicts=`） |
| home | `/srv/sbot` → `/srv/data/sbot` | `/srv/data/sbot-hub`（`sbot:sbot-h` 0710） |
| 代码 | `/srv/data/sbot-app` | `/srv/data/sbot-hub-app`（`sbot-deploy` 的 workspace 布局，`deploy/hub/deploy-hub.env.in`） |
| 代理 | 127.0.0.1:7811 | 7811（导入时的临时主 `sbot-hub-pre` 用 7812） |
| lark-cli 登录 | `/srv/data/sbot/lark` | 迁移时通过 drop-in 将 `SBOT_LARK_HOME` 指过去，不拷、不重新登录 |
| 部署设置 | 没有 `/etc/sbot/deploy.env`（默认 = 旧核心） | 切换时装上 `deploy/hub/deploy-hub.env.in` |

新 home 不放在 `/srv/sbot` 下：主的布局（`db/sbot.db`、`config/`、`agent-home/`）和旧 home 同名，放一起就会盖掉旧的。旧 home 原地不动，退回就是把旧单元开回来。

快照放 `/srv/data/sbot/rebuild/cutover/<名>`（`sbot` 的，不在新 home 里，不进新主的备份）。

## 先导后补

全量历史一次重读约 34 万条，按 W6b 的实测速度要一天多 ※（08「W6 导入演练」）。停着旧核心等它跑完不行，所以分两段：

1. **先导**（A 段，旧核心照跑）：从快照 S1 起全量导入，进新 home。导入在一个临时的主里跑（`install.sh --pre`：shadow、任务全关、另一个代理端口，和旧核心同时跑）。
2. **后补**（C 段，停机）：停旧核心，拍快照 S2，再来一遍 `plan` + `run`。上一次跑完了，这次就是增量（`hub/src/import/run.ts` 开头）：每个会话从自己的游标往后读，邮件读到第一页已有的就停，信息源接着自己的状态读；旧核心这期间新记的 life_notes、新定的 follow-up 带过来；它这期间已经发掉或取消的 follow-up，这边跟着取消，不会再发一次。停机时长大约等于 S2 的 `plan` 估的时长，只算 S1 之后的部分。

导入结束时，我和机器人私聊的游标、观察者的游标都设到这次导入读到的位置。切到 live 以后，补读私聊和观察者轮询都从那里接着往下读：导入读过的私聊不会再回一遍，两段之间的消息也不会漏（观察者最多往回补 6 小时 ※）。

## 0 预检（只读）

结果记在 `log.md`，只记数字。

| # | 查什么 | 怎么查 | 不过怎么办 |
|---|---|---|---|
| F1 | 网关：每个档都能答 | 测试 home 里跑 `hub/test/w7-gw.ts`（经 home 的代理，每档一个令牌、16 个 token；只出通 / 不通和 HTTP 码，不出密钥） | Claude 的档不通：我在 magpie 重新登录 Claude Code 👍 |
| F2 | 线上 `secrets.env` 的属主和权限 | `sudo stat -c '%U:%G %a' /srv/sbot/secrets.env`，要 `sbot:sbot 600` | A2 用 `install -o sbot -g sbot -m 0600` 拷；不要用 root 拷：拷成 root 的文件主读不了，客户端存密钥也会失败（`secrets-edit.ts` 在同目录写临时文件再改名） |
| F3 | 新 home 要的密钥名都在 | 只比名字：`sudo sed -n 's/=.*//p' /srv/sbot/secrets.env` | 缺 `BULK_BASE_URL`、`BULK_AUTH`（bulk 档的 Qwen）：A2 里我填 👍 |
| F4 | 切换用的 `models.yaml` | `tiers.bulk` 指 Qwen，带 `thinking_budget: 2048`；网关没列价的标 ※ | — |
| F5 | 主在测试 home 里能起来，`/tasks` 和客户端 API 都答 | 彩排（下面）里查 | 修了再来 |
| F6 | 磁盘 | `df -h /srv/data` | — |

## A 准备（旧核心照跑）

| # | 做什么 | 命令 | 退回 |
|---|---|---|---|
| A1 👍 | 装主的根级文件，建 home 和第一个版本，不启动 | `sudo bash deploy/hub/install.sh` | 删掉装的东西：`sudo rm -f /etc/systemd/system/sbot-hub.service /usr/local/bin/sbot /usr/local/lib/sbot/{deploy-hub.env,snapshot.ts}`；`sudo systemctl daemon-reload`；`sudo rm -r /srv/data/sbot-hub-app`；新 home 留着 |
| A2 👍 | 密钥：原样拷，再补 bulk 的两项 | `sudo install -o sbot -g sbot -m 0600 /srv/sbot/secrets.env /srv/data/sbot-hub/secrets.env`，然后每项跑一次 `sudo -u sbot bash -c 'read -rsp "BULK_AUTH: " v; echo; printf "BULK_AUTH=\"%s\"\n" "$v" >> /srv/data/sbot-hub/secrets.env'`（`BULK_BASE_URL` 同样） | 删掉新 home 的 `secrets.env` |
| A3 | 快照 S1 | `sudo -u sbot mkdir -p /srv/data/sbot/rebuild/cutover && sudo -u sbot /opt/node/bin/node /usr/local/lib/sbot/snapshot.ts /srv/data/sbot /srv/data/sbot/rebuild/cutover/s1` | 不用（只读旧库；`journal_mode` 不是 `wal`、`quick_check` 是 `ok` 才算拍成） |
| A4 👍 | 起临时主 | `sudo bash deploy/hub/install.sh --pre` | `sudo bash deploy/hub/install.sh --pre-stop` |
| A5 | 挑配置 | `sudo sbot import config --pick --old-home /srv/data/sbot/rebuild/cutover/s1`：`feishu.yaml` 带（转成 `channels.yaml`，保持 `mode: shadow`）；`groups.yaml` 选 `e`，`reviewed: true` 改成 `false`（旧核心还在读群，观察者先别动）；`people.yaml`、`self.yaml`、`sources.yaml` 带；`models.yaml` 选 `e`，加 `endpoints.bulk` 和 `tiers.bulk`（F4）；`jobs.yaml` 不带（C4 再开）；其余看差异定 | 再跑一次 `--pick`，或 `sudo sbot config edit <文件>` |
| A6 | 全量 plan | `sudo sbot import plan --old-db /srv/data/sbot/rebuild/cutover/s1/sbot.db --old-home /srv/data/sbot/rebuild/cutover/s1` | — |
| A7 👍 | 全量 run：估算 ≤ `import.max_usd`（30）才跑；**不调高上限，不加 `--accept-cost`** | `sudo sbot import run --old-db …/s1/sbot.db --old-home …/s1`；进度用 `sudo sbot import status` 看，断开不影响 | 停临时主就停了；再起来接着跑（每步可续） |
| A8 | 对账 | `sudo sbot import verify --old-db …/s1/sbot.db --old-home …/s1`：09「演练和对账」每一项；`outbox`、`push_queue` 0 行 | 不过就修，从 A3 再来（新 home 清掉重建） |

A7 跑的这一天里旧核心照常工作。A7 花的钱进新库的 `usage`，按 `system@import` 记。

## C 切换（停机，等我定时间）

切换前把旧系统里的待批卡、在跑的任务、`outbox` 里还在 `sending` 的收掉（04 §14：这三样不搬）。

| # | 做什么 | 命令 | 退回 |
|---|---|---|---|
| C1 👍 | 停旧核心，起新主（还是 shadow） | `sudo bash deploy/hub/install.sh --switch`：停 `sbot-hub-pre`；停用旧的部署和备份定时器；停用 `sbot-core`；装 `/etc/sbot/deploy.env`；启用并启动 `sbot-hub`，等它日志里出现 `hub up`、15 秒后还是同一个进程；再开部署定时器 | `sudo bash deploy/hub/install.sh --rollback`（下面「退回」） |
| C2 | 快照 S2（旧库这时不再变） | `sudo -u sbot /opt/node/bin/node /usr/local/lib/sbot/snapshot.ts /srv/data/sbot /srv/data/sbot/rebuild/cutover/s2` | 不用 |
| C3 👍 | 后补：`plan` → 看估算和时长 → `run` → `verify`（同 A6–A8，换成 S2 的路径） | `sudo sbot import plan --old-db …/s2/sbot.db --old-home …/s2`，然后 `run`、`verify` | 退回 |
| C4 👍 | 打开：任务、群、飞书 | `sudo sbot config edit jobs.yaml`（照旧核心开着的那些开）；`sudo sbot config edit groups.yaml`（`reviewed: true`）；`sudo sbot config edit channels.yaml`（`mode: live`，它会列出「飞书从 shadow 改成 live」这项放宽，问我确认）；`sudo systemctl restart sbot-hub`（mode 只在启动时读） | 把 `mode` 改回 `shadow` 再重启；或者整体退回 |
| C5 | 冒烟（30 分钟内） | 见下 | 任何一项不过就退回 |
| C6 👍 | 本机节点 | `sudo bash deploy/node/install.sh --server`，unit 里 `SBOT_NODE_SOCK=/srv/data/sbot-hub/node/hub.sock`；`sudo sbot pair --node` | 停节点单元 |
| C7 👍 | 中继和设备（09 W7 第 6 步） | `relay.yaml` 换成正式主的公钥；`console.yaml` 开 `relay.enabled`；手机、Mac 客户端、Mac 节点各 `sudo sbot pair [--node]` 一次 | 关 `relay.enabled`，重启 |
| C8 👍 | 备份 | `sudo sbot config edit backup.yaml`：`recipient` 填我的 age 公钥，`to_nodes` 填 Mac 节点 ※。旧核心推 rustfs 的备份定时器在 C1 停了，这一步之前只有 S2 和原地不动的旧 home 兜底 | — |

### C5 冒烟

| 项 | 怎么看 | 要求 |
|---|---|---|
| 主活着 | `sudo sbot status`；`journalctl -u sbot-hub -o cat \| grep -c '"msg":"hub up"'` | 起来了，没有反复重启 |
| 飞书长连接 | `journalctl -u sbot-hub -o cat \| grep -E 'long connection ready\|catch-up done'` | 都有；`catch-up done` 的 `recovered` 只算导入之后发的私聊 |
| 私聊能聊 | 我在私聊发一句 | 回了，只回一次 |
| 管理群 | 启动通知（`已部署 …` 或 `已切到 …`，`hub/src/release.ts`） | 收到 |
| 群消息进早报 | 一条要我回的群消息 | 客户端的事件列表里马上有，第二天早报里有 |
| 出口 | `outbox` 里 `failed` 的条数 | 0 |
| 客户端、Mac 节点 | C6、C7 做了才查 | 连上 |

## 退回

任何一步不过：

```
sudo bash deploy/hub/install.sh --rollback
```

停用 `sbot-hub` 和部署定时器，`/etc/sbot/deploy.env` 换回原来的（原来没有就删掉，`sbot-deploy` 回到默认的旧核心），启用并启动 `sbot-core`、它的备份和部署定时器。旧核心自己会补读停机期间的私聊（`catchUp()`），群消息靠观察者补。新 home 留着查原因；再切之前从 C2 重来（后补对一个已经导过的 home 是幂等的）。

切到 live 以后才退回，新主这段时间回过的话、发过的卡片，旧核心不知道 ※：退回后看一眼管理群。

## 彩排

上面不动线上的步骤，在一次性测试 home 里从新拍的快照跑一遍（`hub/test/w7-dress.sh`，home 在 `/srv/data/sbot/testhomes/w7-dress-<时间>`，端口 7829–7831，不删）。`install.sh` 用 `--prefix <目录>` 空跑：路径都放到那个目录下，`systemctl` 和 `sbot-deploy` 只打印。`sbot-deploy` 的 workspace 布局另外在一个临时 app 目录里真建一次，用 `--no-restart`，不碰任何单元。结果在 `log.md`「W7 准备」。
