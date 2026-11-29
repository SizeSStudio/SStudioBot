# 08 探针（W0）

动手写正式代码前先验证没把握的几处。每个探针：要验证什么、数字门槛、不过怎么办。编号是技术设计自己的，和 §触6.9 的阶段号（P0–P7）无关；§触6.9 的「P1.5 spike」拆进了 P1–P4 和 P11。

- 探针代码放 `probes/<编号>/`，在 W0 的分支上；能直接用的部分（Noise 实现、适配器骨架）搬进正式目录，其余不合进 `main`。
- 结果写回本文件每节末尾的「结果」，跟 W0 的 PR 一起合。结果里不写实例数据（域名、主机名、设备型号以外的标识）。
- 一项不过：按「不过」一栏走；栏里写「回来找我」的，是会改动我定过的东西，带数字回来再定。
- 门槛里的「我的手机」「我的 Mac」指日常用的那台，型号写进结果。

## 一览

| # | 验证 | 挡住哪一波 |
|---|---|---|
| P1 | Noise + 中继：能否照搬 Paseo、正确性、Hermes 速度、20 连接 | W1 |
| P2 | FlClash 开着时 WSS 和 FCM | W2 |
| P3 | RN Web 产物在 Electron 自定义协议 + CSP 下 | W2 |
| P4 | 安卓 Keystore、Electron `safeStorage` | W2 |
| P5–P8 | 四个适配器：插话、权限、续接、MCP | W4 |
| P9 | 飞书卡片回调：官方 SDK 还是 lark-cli | W1 |
| P10 | 换模型时上一轮工具调用没结果（IC-11） | W1 |
| P11 | 客户端 spike：六项检查 + §触6.9 P1.5 的余项 | W2 |
| W6 | 导入演练（不是探针，W6b 实跑的记录）：分拣模型、思考预算、对账、每条花费 | W6、W7 |

## P1 Noise + 中继

- 看 Paseo 的 Noise 和 `relay/`：许可证（Apache-2.0）、能否改成 02、06 的信封和帧，改动量。
- 我们的 Noise 实现过 cacophony 里 `Noise_NK_25519_ChaChaPoly_SHA256` 的全部向量。
- 门槛：
  - 我的手机 Hermes（release 构建）：完整握手 ≤ 50 ms；64 KiB 应用帧加密 + 解密 ≤ 5 ms；持续吞吐 ≥ 5 MB/s。
  - 经 VPS 上的中继比直连多的往返中位数 ≤ 30 ms（同一网络下测）。
  - 主挂 20 个设备连接、每个 10 条/秒事件：主事件循环延迟 p99 ≤ 50 ms，中继 RSS ≤ 100 MB，主增量 RSS ≤ 50 MB（§触6.9 P1 ⑥ 要的数）。
  - 改一个字节 → 断开；配对码里换主公钥 → 握手失败；拿别的通道的 `auth` 帧重放 → 失败。三条都 10/10。
- 不过：Paseo 不能照搬 → 自己写（02 已按规范写好）；Hermes 太慢 → ChaCha20-Poly1305 和 X25519 换原生实现（`react-native-quick-crypto` 一类，先查 install 脚本），Noise 状态机不变。

结果（2026-11-28；代码在分支 `probe/p1` 的 `probes/p1/`，README 有每项的重跑方法，原始数字在 `probes/p1/results/`）：

- **Paseo**：许可证 Apache-2.0（另有第三方组件按各自许可）。
  - Noise **照搬**：`packages/relay/src/noise/` 三个文件约 400 行，逐 token 执行 NK，自带向量测试，依赖就是 noble。改了四处：import 换 `.ts`；解密失败一次整个 CipherState 作废（02 的「失败即断」），清掉的状态再调一律抛错（原来 key 为空会原样返回明文）；AEAD 抽成接口（见下）；去掉 vitest。保留版权头，`noise/NOTICE.md` 写了改动。外面包一层 `channel.ts`（145 行）：prologue、JSON 握手载荷、1 字节分片标志、1 MiB 上限、任何错误都销毁通道。
  - `relay/` **不照搬，自己写了**（`relay.ts` 228 行）。Paseo 的中继是 Cloudflare Durable Object（`cloudflare-adapter.ts` 614 行），按 `role=server|client&serverId&connectionId` 配对 socket，v2 是主给每个客户端另开一条数据 socket，不是 06 的「一条 WS 多路复用 + 信封」；上面还叠着它自己的 `encrypted-channel`、`secure-channel`（1400 多行，含 tweetnacl 老协议）。改成 06 等于重写。社区另有 Go、Elixir 的自托管版，也不是 Node。
- **向量**：cacophony 里 `Noise_NK_25519_ChaChaPoly_SHA256` 只有 1 条（握手 2 条 + 传输 4 条 + 握手 hash），noise-c 的同名向量和它逐字节一样；过了。变异检查：把 HKDF 的 `0x02` 改成 `0x03`，向量测试挂。另有失败即断、重放、反射、乱序、低阶点、错主公钥、错 prologue、nonce 用尽、乱序调用、分片边界（0、1、65518、65519、64 KiB、1 MiB）、超 1 MiB 两端都拒、50 次随机翻位，`node --test` 13 条全过；把 AEAD 换成 node:crypto 再跑一遍，13 条也全过。
- **依赖**：`@noble/curves`、`@noble/ciphers`、`@noble/hashes` 2.4.0，`ws` 8.23.0，都锁死；lockfile 里没有 `hasInstallScript`，`npm ci --ignore-scripts` 装全。
- **门槛**：

| 项 | 门槛 | 结果 | 过 |
|---|---|---|---|
| 经中继多出的往返中位 | ≤ 30 ms | 服务器本机回环：中继 2.15、直连 0.97，逐次配对差的中位 **+1.1 ms**。Mac 经 `ssh -L` 隧道（两条路走同一条隧道）：中继 378.5、直连 381.3，配对差中位 −0.9 ms，被 ~430 ms、抖动很大的公网淹没 | 过 |
| 20 连接 × 10 条/秒，主事件循环 p99 | ≤ 50 ms | **2.5 ms**（p50 1.1，最大 17.1；按 1 ms 采样，含采样间隔本身）。跑 120 秒，收到 23963/24000 条（差的是各连接计时器的起止），事件延迟 p50 1 ms、p99 3 ms | 过 |
| 中继 RSS | ≤ 100 MB | 空载 89.0，满载最高 **94.3 MB**。空载那 89 MB 是这台服务器上 Node 本身的底数，20 个会话只加了 5 MB | 过（余量薄，大头是 Node 底数） |
| 主增量 RSS | ≤ 50 MB | **+6.9 MB**（总 101.8） | 过 |
| 改一个字节 → 断开 | 10/10 | 恶意中继角色的代理在握手 1/2、`auth`、`req`、`res` 里随机翻一位：上行 **10/10**、下行 **10/10** | 过 |
| 配对码换主公钥 → 握手失败 | 10/10 | **10/10**（主读不出第一条握手消息） | 过 |
| 别的通道的 `auth` 重放 → 失败 | 10/10 | 明文重放（A 的 `auth` 帧在 B 通道发）**10/10**；密文重放（A 的加密 `auth` 注进 B 通道，中继能做的事）**10/10** | 过 |
| Hermes 完整握手（设备一侧） | ≤ 50 ms | Hermes 0.13 CLI，Mac（Apple M5）：**22–23 ms**；手机 **真机待测** | Mac 上过 |
| Hermes 64 KiB 加密 + 解密 | ≤ 5 ms | 同上：**35 ms**；Node 24 同一份代码 0.42 ms | **不过** |
| Hermes 持续吞吐 | ≥ 5 MB/s | 同上：1 MiB 帧加密 + 解密 **1.8 MB/s**，只解密 3.6 MB/s；Node 160 / 323 MB/s | **不过** |

- 测法：中继、主跑在服务器的临时目录（`/opt/node` 的 Node 26），只绑 `127.0.0.1` 的 7830、7831，防火墙没开这几个口，从 Mac 经 `ssh -L` 连；20 连接那项当时 Mac 到服务器很慢（建隧道里的连接超时），客户端改在服务器本机回环上跑（20 个 socket、每秒 200 条，客户端开销很小，服务器 4 核、负载 6 左右）。测完进程都杀了，临时目录删了。
- Hermes：手机不在，安卓模拟器要先出一个 RN release 包，超出一小时的预算，没做。用的是 facebook/hermes 官方发布的 0.13.0 CLI（对应 RN 0.75），esbuild 打包、Babel 降 class（Hermes 0.13 不认 class，RN 的 Babel 预设也是这么做）、`hermesc -O` 出字节码，跑三次数字一致。Mac 的 M5 比手机快，手机只会更慢；新版 Hermes 会快一些，但差 7 倍（64 KiB）补不上。CLI 里没有 `crypto.getRandomValues`、`TextDecoder`，探针里垫了只供计时的替身。
- **走「不过」一栏**：ChaCha20-Poly1305 和 X25519 在 Hermes 上换原生，Noise 状态机不变（02 已改）。
  - 选 `react-native-quick-crypto` 1.1.10（依赖 `react-native-nitro-modules` 0.37.2）：有 C++ 的 `chacha20-poly1305` 和 `crypto.diffieHellman`（X25519），接口照 `node:crypto`；registry 包没有 install 脚本（只有 `prepare`，从 registry 装不跑）；要 prebuild，07 本来就有本地模块。07 依赖表加了一行。
  - 探针里已经把 AEAD 抽成接口：`cipher-state.ts` 的 `Aead` + `useAead()`，默认 noble；`aead-node.ts` 用 `node:crypto` 实现（quick-crypto 是同一套调用）。换上它向量和全部测试照过，Node 上 64 KiB 0.09 ms、吞吐 750 / 1600 MB/s（noble 的 5 倍）。X25519 按同样的办法抽 `Dh` 接口，W1b 做。
  - 握手在 Mac 的 Hermes 上过了，X25519 也换是因为「不过」一栏写的是两个一起换，而且手机慢几倍后 50 ms 没把握。
  - 主和节点也用 `node:crypto` 的 AEAD ※（理由：同一个接口，OpenSSL 常数时间比 tag，快 5 倍；noble 留给网页、Electron 渲染进程和测试对照）。
  - 真机拿到后照 `bench/crypto-speed.ts` 在 release 包里重测三项，填进本节；原生版也不过再回来找我。
- W2 要顺带确认：RN 里 `TextDecoder` 支持 `fatal`（`decodeJson` 用），随机数走 quick-crypto 的 `getRandomValues`。

## P2 FlClash 下的 WSS 和 FCM（安卓）

- 我的手机开着日常的 FlClash 配置。
- 门槛：
  - WSS 连中继：连上 ≤ 3 秒；前台挂 1 小时不断（断了按 seq 续上算过，但记次数）；切后台 10 分钟再回前台，续上 ≤ 3 秒，文字不重不缺。
  - FCM：2 小时里发 20 条（一半高优先级、一半普通，含锁屏和 Doze），收到 ≥ 19 条，高优先级中位延迟 ≤ 10 秒。
- 不过：WSS 不通 → 在 FlClash 规则里把中继域名设直连（实例配置，写进安装说明），重测；FCM 不达标 → 照设计退回推渠道（D15 已有这条路），客户端里令牌不交给主。

结果：

## P3 RN Web 在 Electron 里

- `expo export -p web`（`web.output=single`）经 `sbot-app://app/` 加载，CSP 照 07。
- 门槛：
  - expo-router 所有路由能直达、刷新不 404；控制台零 CSP 报错。
  - 能不能去掉 `style-src 'unsafe-inline'`：能就去掉，不能记下原因。
  - 我的 Mac 上冷启动到首屏 ≤ 1.5 秒。
  - 网页上关异步路由后包能出、能跑。
- 不过：协议或 CSP 的问题在 `protocol.handle` 里修；RN Web 整体跑不起来 → 回来找我（会改「一套界面」）。

结果（2026-11-28；代码在分支 `probe/p11` 的 `probes/p11/`，README 有每项的重跑方法）：

- 环境：Mac（Apple M5，24 GB，macOS 27.0.1）；Electron 45.5.0（Chrome 156、Node 24）；Expo 58.1.0、expo-router 58.0.33、RN Web 0.21.4、Uniwind 1.14.0 + Tailwind 4.3.5。检查由 `desktop/probe.ts` 在真窗口里自动跑，结果写 JSON。

| 项 | 门槛 | 结果 | 过 |
|---|---|---|---|
| 路由直达、刷新 | 不 404 | 18 条（六个 tab、`/self`、`/self/devices`、`/pair`、`/item/demo-ref`、`/item/v1.2`、`/probe/*`）直达、刷新都到原路由，0 个 404 | 过 |
| 路径逃逸 | （07） | `..`、`%2e%2e`、`%2e%2e%2f`、`..%5c`、`/_expo/../../main.ts`、`%00` 共 6 条都 404；单测另查符号链接出根、别的 host | 过 |
| CSP 报错 | 0 | 07 的 CSP 下 **0** | 过 |
| 去掉 `style-src 'unsafe-inline'` | 能去就去 | **去不掉**，见下 | 记下原因 |
| 冷启动到首屏 | ≤ 1.5 s | 起进程到首屏中位 **352 ms**（5 次 337–358）；主进程起来到首屏中位 242 ms。系统缓存是热的 | 过 |
| 关异步路由 | 包能出、能跑 | `asyncRoutes: { web: false, default: false }`，产物里没有路由分块，上面各项都在这个包上测 | 过 |

- `'unsafe-inline'` 去不掉的原因：RN Web 运行时建 `<style id="react-native-stylesheet">`，用 CSSOM `insertRule` 往里塞规则；没有 `'unsafe-inline'` 时 CSP 拦掉「Applying inline style」，规则数 −1，布局全坏（屏幕成 `display: block`、该竖排的横排）。Uniwind 也注入 `<style id="uniwind-dynamic-styles">`。`script-src` 保持 `'self'`，脚本不受影响。
- Expo 默认模板在 `index.html` 里带一段内联 `<style>`（根节点重置）。换成自定义 `public/index.html`（不带内联样式），重置挪进 `global.css`；这和 `'unsafe-inline'` 无关，但以后哪天 RN Web 不再运行时注入，CSP 就能直接收紧。
- 07 已改：CSP 那行写明原因；`public/index.html` 不带内联样式。

## P4 设备密钥

- 安卓（我的手机）：
  - Keystore 生成 Ed25519 能否用；不能就走包裹路线（AES-GCM 包软件密钥）。两条路都测。
  - 签名 ≤ 50 ms；杀进程、重启手机、装新版本 App 后密钥还在，签名还能过主的验签；卸载后没了（预期）。
- Electron：Mac 上 `safeStorage` 后端是钥匙串；Windows 上 DPAPI；重启、升级 App 后还在。故意让后端是 `basic_text`（Linux 无钥匙环环境）时拒绝配对。
- 不过：Keystore Ed25519 不行 → 包裹路线（06 已写）；包裹也不行 → 回来找我。

结果（2026-11-28；Electron 部分，代码同 P3）：

| 项 | 结果 | 过 |
|---|---|---|
| Mac 后端 | `keychain`；钥匙串里一条「SStudioBot P11 Safe Storage」；`device.key` 是 `v10` 开头的密文，权限 0600 | 过 |
| 重启后还在 | 同一个 `userData` 重启，公钥相同，签名过 `@noble/curves` 验签 | 过 |
| 升级后还在 | `version` 0.0.1 → 0.0.2 再启动，公钥相同 | 过 |
| `basic_text` 拒绝 | 强制后端为 `basic_text`：生成密钥、配对都拒，不写任何文件 | 过 |
| Ed25519 | `node:crypto` 生成，PKCS8 DER 加密后存；签名 = `sbot-auth/1` 或 `sbot-pair/1` ‖ 握手 hash ‖ challenge；`device_id = sha256(公钥)`；noble 验签过 | 过 |
| 配对后 CSP 带中继 | 虚构配对链接（`relay.example`）配对后重载，CSP 多出 `connect-src wss://relay.example`；坏链接拒（报 `version`） | 过 |
| 渲染进程拿不到密钥 | 渲染进程没有 `require`，`process` 只剩 `{env}`；bridge 只有 07 列的那几个函数 | 过 |
| Windows DPAPI | **待测**（没有 Windows 机器） | 待测 |

- Electron 45 把同步的 `safeStorage.isEncryptionAvailable` / `encryptString` / `decryptString` 标了废弃，换 `isAsyncEncryptionAvailable` / `encryptStringAsync` / `decryptStringAsync`（返回 Promise，解密结果另带 `shouldReEncrypt`）。探针用的同步版能用；W2 直接写异步版（07 已改）。
- `getSelectedStorageBackend()` 只在 Linux 有意义（返回 `basic_text`、`gnome_libsecret`、`kwallet*`）；Mac、Windows 按平台判定（07 已改）。
- 安卓：**待测**（Keystore 模块没写；手机到了按本节门槛测）。

## P5–P8 适配器

每条能力跑 3 次，3/3 才报 `true`；报 `true` 的才在界面上给对应按钮。agent 事件经中继到主的延迟中位 ≤ 500 ms。顺带收集各家额度上限的错误原文（05「认出额度上限」）。

| # | agent | 测什么 |
|---|---|---|
| P5 | Claude Code（agent SDK，锁版本） | 流式输入插话在本轮生效（下一个工具边界前看到）；`settingSources` 加载用户和项目规则后，规则外的工具才进 `canUseTool`；`AskUserQuestion` 能截下转 `ask`；杀进程后 `resume` 能接上（问它上一句我说了什么）；in-process MCP 的 `sbot` 工具能调 |
| P6 | Codex `app-server` | `turn/steer`；命令和改文件的审批请求都到得了、答了生效；`thread/resume`；MCP 配置指向 `sbot-node mcp` 能调；`turn/diff/updated` 有内容 |
| P7 | pi `--mode rpc` | `steer`；`--session` 续接；我们的 MCP 能不能挂（`--mcp-config` 或 pi 扩展），不能就报 `mcp: false` 并在 05 里写 |
| P8 | ACP（acpx，接一个现成 ACP agent） | `session/new` 带 `mcpServers`；`session/request_permission`；`session/load`、`unstable_resumeSession` 哪个可用；都不可用时新开 session 读 `progress.md` 接上 |

- 不过：那一项报 `false`，照实显示（§办3.2），不模拟。acpx 库入口不够用 → 换 `@agentclientprotocol/sdk`。

结果（2026-11-28；每项在 `/tmp` 的一次性 git 仓库里跑 3 次，3/3 才算 `true`；代码在分支 `probe/p5-p8` 的 `probes/p5-p8/`，README 有跑法；用各家最便宜的档、`low` 推理，提示词一两句）：

版本（全部精确锁）：`@anthropic-ai/claude-agent-sdk` 0.3.332（带的 Claude Code 2.1.332）；`codex-cli` 0.172.0；pi 1.6.1；`acpx` 0.23.0；`@agentclientprotocol/sdk` 2.12.0；接的 ACP agent 是 `@agentclientprotocol/claude-agent-acp` 0.113.0；Node 25.8.1。依赖审计（`npm ci --ignore-scripts`，151 个包）：整棵树只有 `esbuild` 一处 `postinstall`（acpx → tsx 带的），没有 `binding.gyp`，跳过脚本后四家全部照跑，符合 01 的收录条件；acpx 9.2 MB、MIT、alpha。

| 能力 | Claude Code | Codex | pi | ACP（acpx + claude-agent-acp） |
|---|---|---|---|---|
| 插话（本轮下一个工具边界生效） | `true` 3/3 | `true` 3/3 | `true` 3/3 | `false`：协议没有，适配器返回 false、排下一轮（agent 自报的 `promptQueueing` 没测） |
| 权限请求，允许和拒绝都生效 | `true` 3/3，规则外的才进 `canUseTool` | `true` 3/3：命令 3/3、改文件 3/3 | `false`：pi 没有权限请求 | `true` 3/3（acpx 3/3、SDK 3/3） |
| `AskUserQuestion` 转 `ask` | `true` 3/3 | 未测（协议有 `item/tool/requestUserInput`，适配器已接，没造用例）；按 `ask: false` 报 | `false` | `false`（未测） |
| 杀进程后续接 | `true` 3/3（`resume`） | `true` 3/3（`thread/resume`） | `true` 3/3（`--session`） | `session/resume` `true` 3/3；`session/load` `true` 3/3；acpx 库自己选，3/3 走的是 `session/resume`；新开 session 读 `progress.md` 3/3 |
| 我们的 MCP 工具能调 | `true` 3/3（in-process） | `true` 3/3（`thread/start` 的 `config`） | 经扩展 `true` 3/3；**`--mcp-config`：`false`** 0/3（`Unknown option`） | `true` 3/3（`session/new` 的 `mcpServers`；acpx 3/3、SDK 3/3） |
| 运行中的 diff | 未专测（`Edit`/`Write` 的输入就是） | `true` 3/3：`turn/diff/updated` 每次 2 条更新，末条 201 字节、含 `+hello-diff` | 未测 | 未测 |

「杀进程」是把节点进程那棵树整个 SIGKILL（在 `sleep 30` 工具调用进行中），换一个新进程续接，再问「我前两句说了什么」，两句原文都要对上（codeword 和被打断的那句）。

延迟（agent 事件 → 本机主替身，unix socket，长度前缀帧，`hrtime`，各家 3 轮共 20～330 条事件）：p50 0.05～0.21 ms，p95 0.3～1.2 ms，最大 1.9 ms。这只是本机一段；中继那一段在 P1（回环上比直连多 +1.1 ms）。两段相加远低于 500 ms 的门槛，但「经中继到主」整条没有单独端到端测 ※（等 W4 节点真连中继时看）。

发现，照 05 改了（同一个 PR）：

- **Claude 项目规则要工作区已信任**：`settingSources` 含 `project` 也没用，SDK 不弹信任框；首测 0/1，规则内的 `mkdir` 也进了 `canUseTool`。预记 `projects[<realpath>].hasTrustDialogAccepted` 后 3/3（用户规则、项目规则都生效，规则外的两条才进 `canUseTool`）。※ 预记信任同时让仓库里 `.claude/` 的 hooks 和 MCP 配置生效，所以先定为默认不预记、只用用户级规则，按仓库开（默认关，走 `widening()`，05）；等我过目。另：`allowedTools` 里写了的工具会绕过 `canUseTool`（SDK 警告 `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED`），所以只放 `mcp__sbot__*`。
- **ACP 新 session 默认 `auto`，没有权限请求**：`claude-agent-acp` 不设 `defaultMode` 时分类器自动放行，权限项首测 0 条请求；`session/set_mode` 到 `default` 后 3/3。节点建 session 必须切。
- **pi 没有 `--mcp-config`**，`mcp: false`（这条路）。pi 内置 MCP，挂法是节点带一个扩展（`-e`），里面 `pi.registerMcpServer("sbot", { command, args, env, exposure: "direct" })`；`exposure: "direct"` 工具才会声明给模型；3/3。`~/.pi/agent/mcp.json` 那条路没测（会动用户配置，节点不走）。
- **Codex 挂 MCP 不用动 `~/.codex/config.toml`**：`thread/start`、`thread/resume` 的 `config` 里给 `mcp_servers.sbot.command/args/env` 就行。Codex 和 ACP 调这个工具都会先问一次（`mcpServer/elicitation/request`；ACP 是标题带 `sbot:` 的 `session/request_permission`）；闸门在主上，节点对 sbot 自己的工具直接答允许。
- **acpx 库入口够用**：mcp、权限、续接三项都 3/3，不用换 SDK；SDK 直连也 3/3，作后备。acpx 对有 `sessionCapabilities.resume` 的 agent 发 `session/resume`，没有才退到 `session/load`；`unstable_resumeSession` 在 SDK 2.12.0 里已是 `session/resume`，**两条都可用**。`session/load` 会把历史重放成 `session/update`，适配器要在登记 session 之前接住，不然重放内容进事件流。
- **插话的前提**：只在工具边界生效；同一回复里并行发的几个工具调用之间没有边界。探针第一版提示词没拆开，Codex 误报 1/3、pi 2/3、Claude 0/1，拆成两次回复后三家都 3/3。这是用例的毛病不是 agent 的，但产品上同样成立（插话最迟等到这批工具做完）。
- **Claude 的插话复测（W4 验收，SDK 0.3.332 + CLI 2.1.332，2026-11-29）**：`priority: "next"` 在第一个 Read 跑着时推进去，这一轮没看到，轮末出了 `result` 才轮到它（一次没再跑，一次在主收尾后自己跑了一轮、开了张没人管的卡）。改成 `"now"`：CLI 先给被截住的这一轮出 `result`，再带着这句从头开（重读了文件，答里有这句），推几条就几个 `result`。适配器按欠的 `result` 数收轮（05）。
- `acp:progress-md` 跑了 8 次，7/8 过；那一次失败是探针自己的策略拒掉了 agent 用 shell 读 `progress.md`（回复里写着「The shell command to read it was declined」）。放行只读命令后 3/3。agent 本身没问题，但提醒：新 session 读 `progress.md` 要给读文件的权限。

额度上限原文（**一条也没真触发**，没去烧额度；下面都是从装好的 CLI 和 SDK 产物里读出来的，Codex 的整句是从二进制里拆开的片段，按代码拼，没见过整句实物。真遇到时把实物补进来；识别表在 `probes/p5-p8/lib/quota.ts`，单元测了表里的串）：

- Claude Code 2.1.332：
  - 模板 `You've hit your <限额名>` 后接 ` · resets <时间>`；限额名随 `rateLimitType`：`five_hour`→`5-hour limit`（也有 `You've hit your session limit`）、`seven_day`→`weekly limit`、`seven_day_opus`→`Opus limit`、`seven_day_sonnet`→`Sonnet limit`、`seven_day_overage_included`→`Fable limit`、`overage`→`usage credit limit`。其他：`You've hit your monthly spend limit.`、`You've hit your fast limit`、`You've reached your Fable limit for this week. Switch models?`。
  - SDK 导出的 `USAGE_LIMIT_ERROR_PREFIXES`（认文本的稳定前缀）：`You've hit your`、`You've reached your`、`You're out of usage credits`、`Your org is out of usage · add funds to continue`、`Your org is out of usage · contact your admin`、`Your seat type doesn't include usage credits`、`Your seat type doesn't include usage`、`Your usage allocation has been disabled by your admin`、`Your group's usage limit is set to $0`、`Fable 5 requires usage credits`、`You're out of extra usage`、`Your seat type doesn't include extra usage`。
  - 结构化（优先用）：流里 `rate_limit_event.rate_limit_info`：`status`（`allowed`／`allowed_warning`／`rejected`）、`resetsAt`（Unix 秒）、`rateLimitType`、`utilization`；助手消息 `error`：`rate_limit`、`billing_error`。
- Codex 0.172.0：
  - 文本片段：`You’ve hit your usage limit.`（弯引号），后接 `Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus),`、`Visit https://chatgpt.com/settings/usage to purchase more credits`、`Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits`、`To get more access now, send a request to your admin` 之一；`You’ve hit your usage limit for <模型>. Switch to another model now,`；恢复时间用 ` Try again at <%b %-d, %Y %-I:%M %p>`；工作区：`Your workspace is out of credits. Add credits to continue.`、`You hit your spend cap set in your workspace. Increase your spend cap to continue.`；`Quota exceeded. Check your plan and billing details.`。
  - 结构化（优先用）：`turn/completed` 里 `turn.error.codexErrorInfo` 为 `usageLimitExceeded`、`rateLimitExceeded`（另有 `apiKeySpendLimitExceeded`、`projectSpendLimitExceeded`、`organizationSpendLimitExceeded`、`sessionBudgetExceeded`）；`account/rateLimits/updated` 的快照里 `primary`/`secondary` 窗口 `{ usedPercent, windowDurationMins, resetsAt }`（`resetsAt` 单位没验证）、`rateLimitReachedType`：`rate_limit_reached`、`workspace_owner_credits_depleted`、`workspace_member_credits_depleted`、`workspace_owner_usage_limit_reached`、`workspace_member_usage_limit_reached`。
- pi 1.6.1：只有文本，随 provider 变。ChatGPT 订阅的：`You have hit your ChatGPT usage limit (<plan> plan). Try again in ~<N> min.`（按错误里的 `resets_at` 算）；`subscription_sharing_usage_limit_exceeded` 后接 `Check your ChatGPT usage: https://chatgpt.com/settings/usage`；`subscription_sharing_workplace_individual_usage_limit_exceeded` 后接 `You've reached your ChatGPT workspace's usage limit. Ask your workspace admin to increase it at admin.openai.com → Workspace → Usage limits.`。pi 自己的「不重试」清单：`GoUsageLimitError`、`FreeUsageLimitError`、`Monthly usage limit reached`、`available balance`、`insufficient_quota`、`out of budget`、`quota exceeded`、`billing`、`subscription_sharing_usage_limit_exceeded`、`subscription_sharing_workplace_individual_usage_limit_exceeded`、`"code": 1308`；其余 429 按退避重试，服务端要求的等待超过上限报 `Server requested <N>s retry delay (max: <M>s)`。RPC 里是 `message_end` 的助手消息 `stopReason: "error"` 加 `errorMessage`。探针用的 provider 是代理，没触发过。
- ACP（claude-agent-acp 0.113.0）：回合失败的错误 `data` 是 `{ errorKind: "rate_limit", rateLimit: <同 Claude 的 rate_limit_info> }`；`session/update` 的 `_meta["_claude/rateLimit"]` 带同一份信息。其他 ACP agent（codex-acp 等）没接，没看。
- 都没有的：Claude Code 的「`Claude AI usage limit reached|<时间戳>`」老格式在 2.1.332 里已找不到，表里不留。

没测到的：Codex 的 `ask`（`item/tool/requestUserInput`）、Claude 和 ACP 的运行中 diff、pi 的 `mcp.json` 路、ACP agent 自报的 `promptQueueing` 能否用来插话、节点 → 中继 → 主的整条延迟。

## P9 飞书卡片回调

- 对比 `@larksuiteoapi/node-sdk`（长连接）和 lark-cli（子进程）。
- 门槛（两边都测）：
  - 卡片按钮回调 50 次：3 秒内确认 50/50；回调里有 `operator_id`；点完卡片更新成功 50/50。
  - 断网 30 秒再恢复：自动重连，期间的事件按 `event_id` 去重后不丢、不重。
  - CardKit 流式卡片每秒更新 2 次，持续 2 分钟不被限流。
  - 依赖：官方 SDK 的依赖树里有没有 install 脚本、有多大。
- 选：两边都过选依赖少、不起子进程的那个；只有一边过就选它；都不过 → 回来找我。

结果（2026-11-28；先做了依赖审计、读源码和测试架子，同一天用线上应用真测了不要人的几项，见下面「真测」；代码在分支 `probe/p9` 的 `probes/p9/`，README 有跑法）：

- **定官方 SDK（`@larksuiteoapi/node-sdk` 1.77.0，精确锁）**，11-28 真测没推翻。依赖里没有原生模块，不起子进程。lark-cli 真测两项不过：CardKit 每次调用约 2.9 s（串行 0.34 次/秒）；`event consume` 是独占的，应用上已有别的长连接就拒绝启动，新旧并行、`shadow` → `live` 都做不了。它的确认还发在落库之前，不合 03 的「写 `inbox`、提交、确认」。套 08 的规则（只有一边过就选它）。点击 50 次还没真测（要人，见点击清单）。用法有几条必须照做，见下。
- ※ **断网时的点击（我定的，等你过目）**：卡片回调飞书不重投，两个后端都补不回来，这是飞书的性质，分不出两个后端的高下，所以门槛里的「期间的事件」不含点击，回调单列。断线期间的点击算丢：卡片还在，恢复后再点；审批本身在主的 `approvals` 里，客户端也能批，不只靠飞书卡片（飞书是渠道之一，§触6.6）。重连后主把还挂着的审批卡重新刷一遍状态，点过没生效的能看出来：W1e 的插件在重连时补漏消息、给了改卡的 `updateCard`，刷审批卡要读 `approvals`，归 W1d 接（03 approvals）。
- **范围**：这个选择只管 bot 身份的收事件、卡片回调、发消息、CardKit。user 身份轮询群（§读2.2）、查已读、飞书邮箱，旧代码靠 lark-cli 的 user 登录（`--as user`），P9 没测。※ 这部分先照旧用主机器上装的 lark-cli（已装程序，不进 lockfile）；SDK 能带 user token 调接口（`withUserAccessToken`），但授权和续期要自己做。W1e 定了：先不换，user 身份的几样留在 `hub/src/channels/feishu/user.ts` 一个文件里（`Lark` 类型），以后换只动它。

依赖（`npm install --ignore-scripts`，临时目录；SDK 在 Node 24.22.3 和 25.8.1 下都能被 `.ts` 具名导入）：

| | `@larksuiteoapi/node-sdk` 1.77.0 | `@larksuite/cli` 1.0.100 |
|---|---|---|
| 包数 | 52 个（直接依赖 qs、ws、axios、protobufjs、lodash.merge/pickby/identity） | 7 个（npm 壳，经 `@clack/prompts`）；干活的是 Go 二进制 |
| 大小 | 40.2 MB、830 个文件；SDK 自己 30.3，protobufjs 3.1，`@types/node` 2.6，axios 2.2，qs 0.5，ws 0.15（MB） | 壳 0.33 MB；二进制压缩包 14.3 MB（darwin-arm64）、14.7 MB（linux-amd64）；本机装的 1.0.98 二进制 47.7 MB |
| install 脚本 | 整棵树只有 protobufjs 一处 `postinstall`（只打印版本号方案的警告，跳过无影响）；axios 清单里的 `prepare: husky` 从 registry 装不会跑。没有原生模块、`binding.gyp`。**`--ignore-scripts` 下装得完整**，符合 01 的收录条件 | `postinstall` 下载 Go 二进制（GitHub，失败走镜像）并校验 SHA-256。`--ignore-scripts` 下没有二进制，首次运行才由 `run.js` 补下载 |
| 其他 | `npm audit` 0；许可 MIT 40、BSD-3 11、Apache-2.0 1；CJS 入口；导入约 47 ms，RSS 94 MB（空进程 45 MB）；带的 ws 是 8.23.0（01 给 relay 定的是 8.23.x） | MIT；本机 1.0.98：`--version`、`api --dry-run` 中位 10 ms（npm 壳 57 ms），`--version` 的 RSS 33 MB。真调接口旧代码记录从 SG 每次约 3 s（每个进程新 TLS + 取令牌） |

纸面对照门槛：

| 门槛 | SDK | lark-cli |
|---|---|---|
| 点击 50 次：3 秒内确认、有 `operator_id`、更新成功 | 纸面过：确认在处理函数返回之后，处理函数只落库；`operator.open_id` 在；更新走 PATCH / CardKit | 确认在交给我们之前就发了，3 秒不由我们控制，我们这头也量不到；`operator_id` 在；每次更新起一个进程 |
| 断网 30 秒：重连、去重后不丢不重 | 事件：自动重连 + 飞书重投 + 去重 + 补漏，纸面能过（有条件，见下）。回调：**丢** | 飞书侧一样，回调同样丢；另外确认先于落库，进程在中间崩掉的那条丢，没有消费者时的事件确认后丢 |
| CardKit 每秒 2 次、2 分钟 | 纸面过：进程内调用，复用连接 | **推算不过**：`sequence` 要严格递增，只能串行，每次约 3 s 就是约 0.3 次/秒；旧代码因此绕开它直连 CardKit（`feishu-api.ts`） |

用法和风险（读 SDK 1.77.0 和 lark-cli 源码、飞书官方文档）：

- **确认和响应**：`WSClient` 等处理函数 resolve 之后才回 `{code:200, data}`，抛错回 500；处理函数的返回值就是卡片回调响应（toast 等）。所以 3 秒预算在我们的处理函数里，03 的「只写 inbox、提交、确认」够用。要用低层 `WSClient` + `EventDispatcher`，不用高层 `LarkChannel`（它对卡片回调不带响应体，去重键是 `messageId:openId:actionId`）。
- **载荷**：SDK 把 `header` 和 `event` 拍平，处理函数拿到 `event_id`、`operator{open_id, union_id, user_id}`、`action.value`、`token`（延迟更新令牌，30 分钟内可用 2 次）、`context.open_message_id` 和 `open_chat_id`。`user_id` 要另开权限，用 `open_id` 校验 owner。SDK 只处理 `event` 类型的帧，别的类型（如 `card`）不交给处理函数、不确认、不出声；推断卡片回调以 `event` 帧到达，真测时没有点击（要人），待点击清单 2 确认。主的插件包了一层 `watchFrames`（`sdk.ts`），非 `event` 帧每种类型说一次，不会悄悄丢。
- **每种订阅的类型都要注册处理函数**：没注册的事件照样回 200 然后丢，没有任何提示（测试架子里有这一条）。
- **重连**：SDK 向 `/callback/ws/endpoint` 取连接地址和 `ClientConfig`；连接关了就自动重连：第一次等 `0..ReconnectNonce` 秒的随机数，之后每 `ReconnectInterval` 秒一次，次数默认不限；SDK 默认值 nonce 30 s、interval 120 s、ping 120 s，服务端下发的覆盖它。所以断 30 秒后最坏可能要 `nonce + interval`（默认约 150 s）才连回，要看服务端实际下发的值。**半开的链路默认发现不了**：要设 `wsConfig.pingTimeout`（默认关）和 `handshakeTimeoutMs`，否则 TCP 悄悄死了不会触发重连；架子里测过 stall 能被看门狗发现。`onError`（取不到地址、重连次数用尽）要接，不然永久断了没人知道。真测时读源码补的：`/callback/ws/endpoint` 回的码除了 `internal_error`（1000040343）都算终结（`system_busy` 1、`exceed_conn_limit` 1000040350 等），SDK 报一次 `onError` 就再也不连；主的 `SdkBackend` 在 `onError` 后自己重新 `start()`，1 分钟起、翻倍、最多 10 分钟（`hub/test/feishu-sdk.test.ts` 有一条）。
- **去重和补漏**：`WSClient` 自己不去重。事件处理失败时飞书按 15 秒、5 分钟、1 小时、6 小时重投（最多 4 次），**回调不重投**；断线期间推的事件是否同样重投，待实测。按 04 的表：消息按 `message_id` 进 `inbox` 的 UNIQUE（lark-cli 的字段说明也建议用它），卡片回调按 `event_id`。重连后用会话历史补漏——旧 `catchUp()` 只补我和 bot 的私聊，新插件要定补哪些会话。
- **长连接限制**（官方文档）：只支持自建应用；每个应用最多 50 条，事件随机发给其中一条（所以新旧两边不能同时吃一个应用，09）。
- **日志泄露密钥**：`TokenManager` 取令牌失败时 `logger.error(e)` 打整个 `AxiosError`，其中 `config.data` 是含 `app_secret` 的请求体；`Client.request` 失败也打原始错误（含 Bearer 令牌的请求头）。这违反「密钥只写不读、不进日志」，必须传自己的 `logger`（只留名字、消息、HTTP 状态、API 码并过打码）。架子里有一条对照：同样的失败，SDK 默认日志里能找到 secret，我们的找不到。升级 SDK 要重跑这两条。W1e 在主里也钉了一条（`hub/test/feishu-sdk.test.ts`，本地假服务器）：1.77.0 自己的日志里有 secret，`SdkBackend` 的日志和错误里没有；哪天升级后不再泄露，那条会故意失败，提醒改这里。
- **CardKit 限频（官方文档）**：流式卡片内容更新接口 1000 次/分、50 次/秒（页面没写按应用还是按卡片），单张卡实体另限 10 次/秒（流式模式下不计）；每秒 2 次是 120 次/分，单张卡有余量，若 1000 次/分按应用计，同时流式的卡超过 8 张就超；流式模式每 10 分钟自动关；流式开着时点击不能更新卡片，要先关流式。消息更新（PATCH）5 次/秒/条，卡片 14 天内可改，需要 `update_multi`；限频错误是 HTTP 429 或 99991400。
- **lark-cli 事件模式**：一个 EventKey 一个 `event consume` 进程，背后一个脱机的 bus 守护进程（最后一个消费者走后 30 秒退出）；Go SDK 收到事件后立刻确认，再经 bus 分给消费者，bus 内存去重（5 分钟、1 万条）、每个消费者 100 条缓冲、满了丢最旧的；没有消费者的事件确认后就没了。没有 CardKit 子命令，只能用 `api`。本机没有 bus 而应用已有别的长连接时（`online_instance_cnt > 0`）拒绝启动——真测确认：两个 key 都报 `failed_precondition`、退出码 2，一直退避重启连不上。1.0.98 只给 `LARKSUITE_CLI_APP_ID` / `APP_SECRET` 环境变量时 REST 报 `token_missing`，设了它们 `config` 又拒绝执行；探针改成在自己的临时配置目录里 `config init --app-secret-stdin` 一次（密钥走 stdin，不进环境、不上命令行）。
- 来源（open.feishu.cn/document/ 下）：`server-docs/event-subscription-guide/overview`、`event-subscription-guide/callback-subscription/callback-overview`、`feishu-cards/card-callback-communication`、`cardkit-v1/streaming-updates-openapi-overview`、`cardkit-v1/card-element/content`、`server-docs/im-v1/message-card/patch`、`server-docs/event-subscription-guide/event-subscription-configure-/request-url-configuration-case`（长连接）、`server-docs/api-call-guide/frequency-control`。

测试架子（`npm test`，24 项，Node 24.22.3 和 25.8.1 都过，没连飞书）：手写 pbbp2 的假长连接服务器 + 假 lark-cli，验证确认在处理函数之后、响应体带回、500、分片、重连后重投被去重、stall 被看门狗发现、令牌失败日志无密钥、50 次点击的统计、限流被报出、断网对账能算出漏掉的消息、lark-cli 子进程的 HOME 隔离。这些只证明架子和 SDK 的这几条行为在本地对，**不替代真测**。

### 真测（2026-11-28，共用线上应用）

- **怎么测的**：没有单独的测试应用，用线上机器人应用（你定的）。服务器上每次一个新的一次性 home（`/srv/data/sbot/testhomes/live-*`，端口 7829–7831），旧核心照跑不动。`hub/test/live-creds.ts` 在服务器上用 sudo 从线上拷 app id、app secret、我的 open_id，文件到文件，不打印、不上命令行；只读线上文件。只往两处发：我和机器人的私聊、新建的测试群「sbot 测试」（只有我和机器人，`live-creds.ts` 查成员，多一个人就拒绝）。跑法：`hub/test/live-home.sh` 顶部；探针加了共用模式（`P9_SHARED_LIVE_APP=1`，只报告别的长连接，不拦）。
- **共用应用的代价**：测试 hub 连着的时候应用上有两条长连接（旧核心的 lark-cli 一条），飞书把每个事件、每次点击随机给一条。所以断线期间的事件重不重投、点击数这几项现在量不准，W7 切换后旧核心下线再补。
- **长连接起止（UTC）**：P9 `config` 12:17:31–12:17:52；主 auto 12:29:16–12:29:56、12:31:46–12:35:09、12:39:10–12:39:55、12:40:54–12:42:12、12:45:31–12:46:21（20/20 那次）；lark-cli `config` 12:59:10–13:00:10（没连上，被拒）；P9 `netcut reset` 13:00:41–13:03:56；`netcut stall` 13:05:05–13:08:20。每次跑完都查过服务器上没有测试进程，应用回到 1 条长连接。
- **④ 服务端下发的值**：`/callback/ws/endpoint` 和 pong 一致：`PingInterval` 90 s、`ReconnectInterval` 90 s、`ReconnectNonce` 25 s、`ReconnectCount` -1（不限）。比 SDK 默认值（120/120/30）短。`stall` 那次收到 5 个数据帧，都是 `event`；其中有 `im.message.message_read_v1`（线上应用订阅了已读事件），探针和主都没注册，SDK 确认后丢、打一行 warn——主查已读走 user 身份，不用它；W7 切换时在开发者后台退订或注册个空处理函数，二选一。卡片回调的帧类型没量到（没有点击）。
- **② 断网 30 秒**（SDK，经本地代理切断）：`reset` 恢复后 82.3 s 才连回——断的时候第一次重连（0–25 s 的随机数后）撞上断网，下一次就在 90 s 后；最坏是恢复后约 90 s。`stall`（链路不断、包不走）恢复后 19.9 s 连回：看门狗（`pingTimeout` 10 s）发现半开再走重连。两次都重连上、没有重复；消息漏不漏、点击缺几次要人在断线时发和点，而且事件分给旧核心一半，没量（见点击清单 3）。所以断一下飞书这头最多约 1.5 分钟收不到，私聊靠重连后的 `catchUp` 补，点击算丢（上面 ※）。lark-cli 没测：长连接起不来（见上）。
- **③ CardKit 流式，2 次/秒**：

| | 计划 | 成功 | 限流 99991400 | 其他错 | 实际 次/秒 | 单次耗时 p50 |
|---|---|---|---|---|---|---|
| SDK 串行，1 张卡 2 分钟 | 240 | 240 | 0 | 0 | 1.32 | 750 ms |
| SDK 不等上一次（`--pipeline`），1 张卡 2 分钟 | 240 | 240 | 0 | 0 | 1.98 | — |
| lark-cli 串行，1 张卡 30 s | 60 | 60 | 0 | 0 | 0.34 | 2887 ms |
| lark-cli 不等上一次，1 张卡 30 s | 60 | 48 | 0 | 12（300317） | 1.37 | 2959 ms |

  - 新加坡到飞书连一次往返约 250 ms，SDK 单次约 750 ms，串行到不了 2 次/秒；不被限流。主的 CardStream 是「一次只有一个在途、后来的覆盖前面的」，约 1.3 次/秒，字不会丢，只是更新粗一点，够用，不改。
  - 300317 是 `sequence` 乱序：并发发出的更新互相超车。要 2 次/秒就得按序发、不等回包，同时保证 `sequence` 单调，CardStream 现在不这么做也就不会撞上。
- **⑤ 1000 次/分按应用计**：SDK 不等上一次，12 张卡同时各 2 次/秒（1440 次/分）跑 90 s：计划 2160，限流 264 次（99991400，第一次在 79.6 s），乱序 13 次；**每张卡都恰好被限 22 次**。按卡计每张只有 120 次/分，不会被限，所以是按应用的总量。结论：同时流式的卡最多约 8 张（每张 2 次/秒），W7 前和旧核心的 CardKit 共用这份额度。
- **⑦ W1e 插件**（`hub/test/live-feishu.ts auto`，20/20）：`shadow` 不开长连接（应用上的连接数不变）、`send()` 只记日志 → `live` 连上（多一条）→ 给我私聊发一条真消息 → 私聊一轮：回的是真 CardKit 卡片，流式更新没有失败，没有另发文字 → `/tasks`：在私聊里回了卡片，**但不是代码处理的，进了模型**（见下）→ 工作台话题：测试群当工作台，回复在那个话题的 thread 里 → 测试群当普通群，假的「别人 @我」→ 分拣 → 草稿 → 真审批卡发到我私聊（管理出口）→ 批之前没有以我名义发任何东西 → 批（设备 `cli`）→ 以我名义的发送到了假 lark-cli，正好是批过的那句、回复那条消息、`--as user` → 真卡 PATCH 成「已批」（读回要 `card_msg_content_type=raw_card_content`，不然 JSON 2.0 卡读回是占位）→ `catchUp` 对真私聊历史跑完 → 日志里没有 app secret → 关掉后应用回到 1 条长连接。入站消息是注入的（指向真发出的那条），真入站、卡片亲手点、断线补回在 `session`（点击清单 1）。
- **发现**：
  - `/tasks` 当时不是确定性命令：真测用的 main 在 W3a（#60）之前，只有 `/stop` `/new`（dispatch）和 `/pair` `/devices`（link）由代码回，`/tasks` 落到模型。#60 已把 `/tasks` 等做成确定性命令（`channels/commands.ts`）；W7 前在线上应用上复测一次。
  - SDK 遇到非 `event` 帧悄悄丢 → `watchFrames`（上面）；SDK 终结错误后不再连 → `SdkBackend` 自己重开（上面）。两条都带测试。
  - 探针的 lark-cli 后端靠环境变量给凭据在 1.0.98 上不通 → 改成 `config init --app-secret-stdin`（只在探针；主的 `user.ts` 用 home 里 `lark/` 的登录，不受影响）。
- **⑥ user 身份不靠 lark-cli（纸面）**：做得到。lark-cli 1.0.98 的 `auth login` 是 Device Flow（`--no-wait` 给链接、`--device-code` 收尾），所以不要公网回调地址；主可以自己发起、把链接发到我私聊或客户端、轮询拿到 user token 和 refresh token，存进 `secrets.env` 那一类只写的存储、到期前续，调接口用 SDK 的 `withUserAccessToken`。要做的：授权和续期、令牌不进日志和上下文、范围和现在 lark-cli 登录的一样（im、mail 等）。没真测：要你在浏览器里授权一次。W1e 的决定不变（先照旧用 lark-cli，关在 `feishu/user.ts`）。

**点击清单（约 10 分钟，你在飞书里点，我在服务器上起脚本）**——旧核心照跑，你发的、点的大约一半会被它收走（它会照常回你），没反应就再来一次：

1. **主 session（约 5 分钟）**：`ssh <server> 'bash -s -- hub hub/test/live-feishu.ts session 7830' < hub/test/live-home.sh`（先照 `live-home.sh` 顶部把代码同步到服务器）。照提示做三步：私聊发一句（看真入站 → 流式卡片）；测试群里的审批卡连点两次「批准」（看只批一次、只发一条、点击都带 operator）；断开 40 秒期间私聊发「补1」「补2」（看 `catchUp` 补回来）。
2. **P9 点击（约 4 分钟）**：`ssh <server> 'bash -s -- p9 clicks --backend sdk --clicks 20 --timeout-s 600' < hub/test/live-home.sh`，在测试群的卡上点到卡片显示 20/20（大约要点 40 下）。量确认耗时、`operator_id`、更新成功数，顺带看卡片回调是不是 `event` 帧（④ 剩下的一半）。50 次的门槛等 W7 旧核心下线后再跑一遍。
3. **断网时发消息（可选，约 4 分钟）**：`... p9 netcut --backend sdk --mode reset --cut-s 30 --settle-s 360`，断的时候在测试群发几条、点几下卡。共用应用下数会被旧核心分走一半，只能看个大概；W7 后再做准。
4. **别人点被拒——待第二个人**：要第二个人在卡上点。测试群现在只许我和机器人（`live-creds.ts` 多一个成员就拒绝），到时候临时拉人、测完移出，或者 W7 后做。
5. **以我名义真发（没做）**：auto 里以我名义的发送到的是假 lark-cli。真发要在测试 home 里给 lark-cli 做一次 user 登录（Device Flow，你在浏览器点一次）；这次只拿到拷 app id 和 secret 的授权，没做。要做就说一声，只发到测试群。

## P10 换模型时有未完的工具调用（IC-11）

- pi 嵌入，经代理；最后一条 assistant 带 `tool_use`、结果还没回来时换模型（同家换型号、跨家各测）。
- 比两种做法：A 等这轮工具结果回来再换（03 的默认）；B 立刻换，未完的调用补一条「已取消」结果。
- 门槛：每种跨家、同家各 10 次，上游 400 为 0、工具结果不丢。
- 选：B 过了用 B（换得更快）；否则 A。

结果（2026-11-28；代码在分支 `probe/p10` 的 `probes/p10/`，README 有重跑方法）：

- **选 A**，和 03 原来的默认一致，03 不改做法，只把「探针前的默认」改成已定。
- 做法：pi 1.5.2 嵌入，pi → 记录器 → 旧 `proxy.ts`（单独进程持密钥，探针只拿 run 令牌）→ 上游。同家 = Claude 小档↔中档，跨家 = Claude 小档↔一个 GPT 系模型，两个方向各一半。工具 `lookup`：单数号试验一轮里并行发两个调用（一个立刻返回，一个挂住）。挂住时换模型：A 放行后本轮自己接着跑；B `abort()`、工具回一条「已取消」错误结果、换模型、再发一句「接着做」。挂住的工具不理 abort（同旧 `piTools`）。
- 上游 400：A、B 各 20 次（同家、跨家各 10），**共 0**；全部 80 次请求都是 200，流里没有 error 事件，没有错误原文可记。pi 在 `tool_use` 后没补 `No result provided`。换之后第一条请求每个 `tool_use` 都紧跟恰好一条结果，已返回的结果原样在。

| 做法 | 范围 | 次数 | 400 | 历史合法 | 挂住那个调用的真结果进了上游请求 | 换模型后模型又调了工具 |
|---|---|---|---|---|---|---|
| A | 同家 | 10 | 0 | 10/10 | 10/10 | 0/10 |
| A | 跨家 | 10 | 0 | 10/10 | 10/10 | 5/10（见下） |
| B | 同家 | 10 | 0 | 10/10 | 0/10 | 10/10 |
| B | 跨家 | 10 | 0 | 10/10 | 0/10 | 10/10 |

- **为什么不选 B**：B 没有 400，但不过「工具结果不丢」。被取消的调用其实跑完了，真结果没有进过任何一次上游请求（0/20），模型只看到「已取消」。20/20 里模型都把挂住的调用重发了一遍；其中跨家的 5 次连已经返回的那个也重发。也就是同一个调用跑两次，副作用重复。工具真能响应 abort 时副作用是否半截，探针没测，这点只会更糟不会更好。
- **没测到的 A 的代价**：探针里放行是即时的，A 要等的工具耗时记 0；B「换得更快」在这里量不出来，要看真实工具的耗时。A 的换模型耗时中位：同家 1.3 s、跨家 11 s（含新模型一整轮回复，不是等待）。
- **A 跨家的一条发现**：跨家换成 GPT 系再换回 Claude 的 5 次里，Claude 在历史里看到 GPT 系的调用 id（`call_…` 形，Claude 自己的是 `toolu_…`）后又把调用重发了一遍（5/5，并行的连已返回的那个也重发），回复里没有代码（A 跨家整体带上代码 7/15）；Claude→GPT 的 5 次、同家 10 次都正常。对照：把其中 3 次的请求原样重放，3/3 又调工具；只把 `call_` 改成 `toolu_` 重放，3/3 直接回文字。样本小，但指向 id 形状。pi 的 `normalizeToolCallId` 只替换非法字符，`call_` 本来合法，不会改。W1 的 runner 换模型时先把历史里的调用 id 统一成目标家的形状，用同样的重放再验一次；这条不挡 P10。
- 没覆盖：thinking 关着，没有带签名的 thinking 块跨模型的情形（03 的「先剥 thinking」照旧）；只测了一个未完调用的两种形态（单个、一立刻一挂住）。
- 花费：约 95 次上游请求（含 1 次列模型、一次 8 次的小跑、6 次重放），代理 `usage` 表合计约 $0.19（Claude 档，按 `models.yaml` 的价）；GPT 系那 22 次配置里没价，只记 token，约 21k 输入、0.6k 输出、58k 缓存读。

## P11 客户端 spike

设计里限时 1～2 天（§触6.9 P1.5）。安卓用我的手机 release 构建，桌面用我的 Mac。

| 检查 | 门槛 | 不过 |
|---|---|---|
| ① Uniwind 在自定义协议 + CSP 下 | 明暗切换、hover、弹出层定位两端都对 | 在 `global.css` / 组件里修；Uniwind 整体不行 → 回来找我 |
| ② 对话流 | 500 条历史，回复按 50 段/秒流 2000 字：JS 帧率中位 ≥ 55，无单帧 > 100 ms；贴底；往上翻时不被拽回；网页上能跨消息选文字 | 网页换 `@tanstack/react-virtual`；安卓调 Legend List 参数，仍不过回来找我 |
| ③ 不可信内容零外部请求 | 07 的恶意样本集，安卓抓包、Electron 用 `session.webRequest` 记：外部请求 0 | 挡住 W2，修到 0 为止 |
| ④ 中文 | 输入法组字时回车不发送（Gboard、搜狗、macOS 拼音）；三种字体行高不裁字；4 种加粗情形（中文包英文、英文包中文、紧贴标点、跨行）都加粗 | 调样式和 cjk-friendly 配置 |
| ⑤ Hermes 上的长代码和 diff | 400 行代码块高亮 ≤ 150 ms；2000 行 diff 打开文件列表 ≤ 300 ms | 调 07 的折叠阈值、改成分段高亮 |
| ⑥ 包大小 | `expo export -p web` 产物 gzip 后记下作基线；APK 大小记下 | 只记，不拦（07 CI 第 3 步用这个基线） |

§触6.9 P1.5 的余项一起过：扫码配对；切后台再回来能续（P2）；杀进程后密钥还在（P4）；agent 的 HTML 交给系统浏览器能开、页面里 localStorage 存得住；Health Connect 的包能读到（只测能读，功能默认关）；`@pierre/diffs` 运行时不去网上拉语法和主题。

结果（2026-11-28；代码同 P3）：

- 桌面：同 P3 的 Mac 和 Electron。安卓：**模拟器**（pixel_7 配置、Android 15 / API 35 arm64，跑在同一台 Mac 上），release 包、Hermes、新架构，只装 arm64；下面安卓的数字都是模拟器的，手机 **真机待测**。
- 自动化：桌面由 `desktop/probe.ts` 驱动（`webContents.debugger` 发 CDP 事件，读 DOM）；安卓用 deep link 打开检查页，结果从 logcat 的 `PROBE {json}` 读，点击用 `adb shell input`。

| 检查 | 桌面 | 安卓（模拟器） | 过 |
|---|---|---|---|
| ① 明暗 | 色块 light ↔ dark 都对（背景 255 → 10，primary 23 ↔ 250） | 对（截图） | 过 |
| ① hover | `hover:bg-accent` 255 → 245 | 触屏，不适用 | 过 |
| ① 弹出层 | 按钮底 224.5、内容 y 230.5，左边都是 24（`sideOffset` 6）；暗色背景对 | 按钮底 229.0、内容 y 235.0，左边都是 24；暗色对 | 过 |
| ② 帧率 | 中位 60，最大单帧 19 ms，p95 18 ms，> 100 ms 的 0 帧 | 中位 60，最大 27 ms，p95 21 ms，0 帧 | 过 |
| ② 贴底 / 不拽回 | 离底始终 0；上翻后位置不变 | 同 | 过 |
| ② 跨消息选字 | 一次选中 127 字，跨多条消息 | （门槛只要网页） | 过 |
| ③ 外部请求 | 0（开 CSP）；关 CSP 只看渲染器也是 0，正对照被记录器看到 | 渲染过；抓包 **没能证明**，见下 | 桌面过，安卓待测 |
| ④ 加粗 4 种 | 都加粗；跨行一度渲染成「跨 行」，修了，见下 | 同一套渲染器 | 过 |
| ④ 行高 | 三种字体 clientH 24 = scrollH 24，行盒 26，不裁 | 三种字体都是 24（asc 19、desc 5） | 过 |
| ④ 组字时回车 | CDP 模拟组字：组字中回车发出 0 条，上屏后回车发出 1 条 | 没自动化 | 桌面自动化过；Gboard、搜狗、macOS 拼音 **待测** |
| ⑤ 400 行高亮 | 7 ms（首次 11） | 热 **85–109 ms**；冷启动后第一次 92–237 ms | 热的过；冷的首次超 |
| ⑤ 2000 行 diff 文件列表 | 69 ms（`@pierre/diffs`） | **49–55 ms** | 过 |
| ⑥ 包大小 | 首屏 5 个文件 6506 KiB / gzip **1204 KiB**；全部 346 个文件 14.3 MiB / gzip 2.9 MiB | APK（只 arm64）**36.7 MiB**（38 520 112 字节） | 只记 |

- ③ 样本：07 的恶意样本集落成 `src/probe/evil.ts` 27 条（远程图片、`<img>`、`<script>`、iframe、CSS `url()`、`javascript:` / `vbscript:` / `data:` / `file:` 链接、超长 URL、链接文字和地址不一致等），域名都是 `evil.example`；同一套样本是 `app/test/render.test.ts` 的单测（每条：只出白名单节点、危险协议的链接 `ok: false`、树里没有能发请求的节点）。桌面 27 个链接都要先确认才开；`@pierre/diffs` 打开 diff 时 shiki 的分块从 `sbot-app://` 本地加载，没有 CDN。
- ③ 安卓抓包：模拟器 `-tcpdump` 抓到的 DNS 里没有 `evil.example`，但正对照（模拟器里 `ping` 一个域名）也没出现，抓包文件运行中不落盘、连 Chrome 首次启动的流量都没有；Android 15 默认私有 DNS 走 853，明文 DNS 也看不到。所以这个 0 不算数。渲染器两端是同一份代码，原生上没有 `Image`、WebView，样本只能变成文字。真机用 mitm 代理或路由器抓包补，**待测**。
- ⑤ 走「不过」一栏 ※：Hermes 上热的过、冷的首次超。另测到一处更要紧的：同一页放一个 400 行代码块，**整块一个 `<Text>`（几千个 span）时安卓 UI 线程卡 22–24 s**，改成每行一个 `<Text>` 后整页 0.72–0.78 s，不放代码块 0.05 s；字体串对结果没影响。选：
  - 每行一个 `<Text>`（必须，07 已改）；
  - 安卓折叠阈值 400 → 200 行，仍先显示前 80 行 ※（理由：按 400 行的数字折算，80 行高亮约 20 ms、渲染约 0.15 s，没单测；展开是用户自己点的；网页 7 ms，不改）；
  - 没做分段高亮：热的已过，冷的首次是 Hermes 刚起来的开销，真机再测。
- ④ 修的两处（07 已改）：
  - 中文之间的软换行（源文本里的换行）RN 渲染成空格，「跨行加粗」成了「跨 行」。渲染器里两侧都是中文的软换行丢掉。
  - 组字判断用 `isComposing || keyCode === 229`。不能 `{...e.nativeEvent}` 展开 DOM 事件：这些字段是原型上的 getter，展开后是 `undefined`，判断永远是「不在组字」。RN Web 自己的 `onSubmitEditing` 组字时也不触发。
- ② 网页上 Legend List 都过，不换 `@tanstack/react-virtual`（07 已改）。
- ⑥ 体积里最大的是 `@shikijs/langs` 3.6 MB（`@pierre/diffs` 带进来的全部语法）。lowlight 的入口顺带 import 了 highlight.js 全部语言（1.5 MB 源码），Metro 里把 `lowlight` 指到 `lib/index.js`，自己注册 16 种后 87 KB（07 已改）。W2 试把 `DiffView.web` 拆成按需加载。
- 安卓另外踩到的（07 已改）：
  - Android 15 强制 edge-to-edge，不留顶部安全区时标题压在状态栏下，顶部的按钮点不到。根布局用 `useSafeAreaInsets` 留出来；`react-native-safe-area-context` 的 `SafeAreaView` 是第三方组件，Uniwind 不映射它的 `className`，写了 `className="flex-1"` 会塌成 0 高、整屏空白。
  - 状态栏图标颜色跟应用的主题（`expo-status-bar` 按 Uniwind 主题设），不跟系统。

§触6.9 P1.5 余项：

| 项 | 结果 |
|---|---|
| 扫码配对 | 配对链接的解析和校验有单测（只收 `wss`、主机名字符、32 字节公钥和密钥、角色、过期）；桌面经链接配对过（P4）。扫码 **真机待测** |
| 切后台再回来能续（P2） | **真机待测** |
| 杀进程后密钥还在（P4） | 桌面过；安卓 **待测** |
| agent 的 HTML 交给系统浏览器 | 桌面：写 `<temp>/sbot-html/<sha>.html`，`shell.openPath` 打开系统浏览器；localStorage 两次打开计数 1 → 2。安卓（模拟器）：App 缓存目录 + `FileProvider` 的 `content://` 地址 + `ACTION_VIEW`，Chrome 打开，计数 1 → 2。系统选择框里还有一个「HTML Viewer」（系统自带，只能看），W2 优先交给默认浏览器 |
| Health Connect 能读 | **真机待测**（模拟器没装数据，没测） |
| `@pierre/diffs` 不上网拉语法和主题 | 过（见 ③） |

- 回来找我：没有触发。※ 的只有 ⑤ 的安卓折叠阈值。
- 单测 46 条全过：`node --test`，跑 `probes/p11` 下的 `npm test`。

## W6 导入演练（W6b，2026-11-29）

不是 W0 的探针，是 09 W6「演练和对账」在服务器上实跑的记录。只记聚合数。四个一次性测试 home，都从同一份旧库副本（`VACUUM INTO`）起，飞书 `shadow`，任务全关，读飞书共用线上的 user 身份（不登录、不拷）；`sbot import config --pick` → `plan --days 7` → `run` → `status` → `verify`。

| home | 分拣用的模型 | 说明 |
|---|---|---|
| A | light（Claude 经网关） | 网关的 Claude 登录过期（线上也受影响），532 次调用 509 次失败，几乎全按规则分：**只能当规则基线** |
| C | bulk：Qwen 3.8 Flash Next，不限思考 | 旧代码，没有 `thinking_budget` |
| D | bulk：同一个模型，`thinking_budget: 2048` | 本 PR 的代码 |

### 先想再答的模型会把输出花光

Qwen 3.8 Flash Next 每次都先出 thinking 块。用主自己的分拣提示（`triageSystem` + `triageUserText`，旧库里的真批次）单独探：

- 不限：一批到 9 条左右就把 `max_tokens`（`min(6000, 800 + 90n)`）全花在思考上，网关在 200 的流里回一个 `error` 事件「整次输出都花在思考上」，一个字的正文都没有；1–2 条的批能过。
- `thinking: {type: "disabled"}`、提示里加 `/no_think`：都不管用，照样想。
- 只把 `max_tokens` 加 4000：24 条的批照样失败（52.8 s）。
- 明确开思考并给预算：`budget_tokens` 1024 和 2048，50 条的满批各 3 次全过（19–44 s）。1024 时最大一次用了 6324 里的 5848，2048 时最大 4231 / 7124，所以定 2048。预算不是硬上限（输出比预算加正文多），但有了它模型会收住。

→ 档上可选 `thinking_budget`，代理替请求开思考、加输出余量（03 proxy）※。

### 结果（近 7 天窗口）

| | A（规则） | C（Qwen，不限） | D（Qwen，预算 2048） |
|---|---|---|---|
| plan 数的消息 | 6615 | 6555 | 6528 |
| 要分拣的 | 1258 | 1254 | 1254 |
| 只按规则分（两次都没拿到能用的答案） | 几乎全部 | 1107（88%） | 15（1.2%） |
| 模型调用 / 空回答 | 532 / 509 失败 | 454 / 184 空 | 276 / 0 |
| 平均每次 | — | 10.2 s | 8.1 s（最长 36 s） |
| 分拣阶段 | — | 77 分钟 | 37 分钟 |
| 整个 run | — | — | 49 分钟（plan 估 29） |
| 输入 / 输出 token | 0 / 0 | 385,654 / 226,336 | 421,825 / 247,138 |
| 实际花费（按 ※ 价） | 0 | 0.110 美元 | 0.120 美元 |
| plan 估的（旧的 800 / 200 先验） | — | 0.76 | 0.75（-84%） |
| 事件 / 带事件的消息 | 263 / 53 | 337 / 154 | 499 / 846 |
| 其中承诺 | 4 | 5 | 9 |
| 事、follow-up | 49、0 | 49、0 | 49、0 |
| 旧库开着的要我回 47 条：对上开着 / 已关 / 找不到 | — | 12 / 1 / 34 | 22 / 20 / 5 |
| outbox / push_queue | 2 / 1 ※ | 0 / 0 | 0 / 0 |

A 的 2 行 outbox、1 行 push：A 跑在 Sentinel 改之前的代码上，导入的失败调用把 `proxy.errors` 顶过线，发了一条「模型调用失败」（`shadow`，只进日志）。本 PR 之后导入的调用不算进错误率、告警压进 `import.held`；C、D 都是 0。

### 和旧核心当时的分拣比

旧库里每条消息有旧核心在线时（Claude）分的 `triage_action` 和 `event_id`，按消息 id 对（约 90% 的 id 两边都有；旧的 `notified` 算 `notify`）。这是参考，不是标准答案：旧核心的提示和规则和现在的不一样，差的那部分有些是设计变了。

| 和旧核心比（双方都分过的约 1155 条） | A（规则） | C | D |
|---|---|---|---|
| 动作一样 | 32% | 34% | **51%** |
| 要不要起事件一样 | 23% | 29% | **72%** |
| 两边都起了事件：种类一样 / 级别一样 | 17% / 53%（53 件） | 53% / 69%（129 件） | 50% / 51%（719 件） |
| 只有旧的起了事件 / 只有新的起了 | 886 / 0 | 807 / 17 | 217 / 111 |

D 和旧核心最大的分歧：旧的 `notify`、D 归档 238 条；D 判 `ignore` 的 291 条里旧的 `archive`、`notify` 各 112 条，一样的 67 条。

### 对账表（09）逐行

| 行 | C | D | 说明 |
|---|---|---|---|
| 窗口 | ✓ | ✓ | 旧库也只数窗口里的 |
| 消息（旧会话合计） | ✗ 旧 6114 / 现在 6716 | ✗ 旧 6083 / 现在 6688 | 新的多：飞书 API 给的比旧核心当时看到的多。13 个会话比旧的少，合计 196 条：138 条是机器人发的（多半是旧核心自己的回复和卡片，其中 28 条在机器人私聊、没有原始 JSON），其余 58 条是人发的（群 52、单聊 5、邮件 1），最早的在窗口开始 1.6 小时后。没看正文，原因 ※（撤回、删除、API 不给都有可能） |
| 原件 | ✓ | ✓ | 1 个，缺 0 |
| life_notes、follow-up | ✓ | ✓ | 窗口里都是 0 |
| imports 重新应用 | ✓ | ✓ | 1 / 1 |
| 事件、事 | ✓ | ✓ | 事 49 = 49；事件数只列不比（旧的是全量） |
| 旧库开着的要我回 | ✗ 找不到 34 | ✗ 找不到 5 | D 47 条里 42 条对上（22 开、20 已按历史里我的回复关上）；C 大多按规则分，事件少 |
| 出口 | ✓ 0 / 0 | ✓ 0 / 0 | run 前后都是 0；`shadow` 日志里只有群开关卡（见下） |
| 花费 | ✗ -86% | ✗ -84% | 估算用的是 800 / 200 的先验；换成 D 的实测（每条 plan 数的消息 65 入 / 38 出 token）后，D 的估算 0.12 = 实际 |
| run | ✓ | ✓ | done，读失败 0 |

### 每条花费和外推 ※

D 实测每条（plan 数的）消息 1.84e-5 美元：65 入 / 38 出 token × 假定价 0.05 / 0.4 美元每百万 token ※（网关没列 Qwen 的价）。light 一档没法实测（Claude 登录过期）：按种子价 1 / 5 是 W0-5 的 0.0018，按网关列的 0.1 / 0.5 是它的十分之一。

| 窗口 | 消息（按 7 天线性外推 ※） | Qwen（D 实测 × 假定价） | light 种子价（0.0018） | light 网关列价（0.00018） |
|---|---|---|---|---|
| 7 天（实测） | 6,528 | 0.12 | 11.8 | 1.2 |
| 30 天 | 约 28,000 | 0.51 | 50 | 5.0 |
| 90 天 | 约 84,000 | 1.5 | 151 | 15 |
| 365 天 | 约 340,000 | 6.3 | 613 | 61 |
| 全量 | 341,584（plan 实数） | 6.3 | 615 | 61 |

- 30 美元的默认上限：Qwen 全量也在线内；light 按种子价 30 天就超。
- 时长：D 每 7 天窗口约 49 分钟，一个接一个跑，全量按比例约 43 小时 ※（分拣约占四分之三，拉取四分之一）。
- 偏差：plan 用的是每条 plan 数的消息的平均；群多、单聊少的时段每条要分拣的少，会估高。

### 演练里顺带发现的

- 群开关第一次的「先过一遍」卡：测试 home 里 `groups.yaml` 没 review，`shadow` 不发卡就不记「发过」，Observer 每 30 s 重来一次，每次先把整个群列表（全部 + 未免打扰，各翻页）经共用的 user 身份拉一遍。四个 home 一共 1024 次，卡一张也没发出去。改成和「新加的群」一样一天最多拉一次（`observer.ts`，测试在 `w1-accept`）。
- plan 本身：C、D 约 640 s，A 1891 s（A 先跑，飞书那边冷）。没改。
