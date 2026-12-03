// Server-side deterministic SVG diagram generators for UnTread Reality Architecture Workbench.
// Produces clean, zero-overflow interactive SVGs for:
//   1. Overall System Architecture & Trust Boundaries
//   2. Per-Subsystem Layered Internal Architecture (with bottom return-channel routing)
//   3. End-to-End Dataflow Step Pipelines

import type { ArchSnapshot } from "../arch-scan.ts";
import type { ActiveSubsystemId, VerifiedDataFlow, VerifiedSubModule, VerifiedSubsystemArch } from "./arch-model.ts";

function esc(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmt(n: number): string {
  return Number(n || 0).toLocaleString("zh-CN");
}

function charUnits(ch: string): number {
  const code = ch.charCodeAt(0);
  return code > 0x2e7f ? 2 : 1;
}

function textUnits(s: string): number {
  let u = 0;
  for (const ch of s) u += charUnits(ch);
  return u;
}

function truncateUnits(text: string, maxUnits: number): string {
  if (textUnits(text) <= maxUnits) return text;
  let u = 0;
  let out = "";
  for (const ch of text) {
    const w = charUnits(ch);
    if (u + w > maxUnits - 1.5) return `${out.trimEnd()}…`;
    out += ch;
    u += w;
  }
  return out;
}

const NO_LINE_START = new Set(["、", "，", "。", "；", "：", "）", ")", "]", "》", "·"]);

/** Wraps CJK + Latin text without splitting ASCII words mid-token or starting lines with punctuation. */
function wrapUnits(text: string, maxUnits: number, maxLines: number): string[] {
  // Tokenize into ASCII words/identifiers vs individual CJK/punctuation chars
  const tokens = text.match(/[A-Za-z0-9_./:-]+|\s+|./gu) ?? [];
  const lines: string[] = [];
  let cur = "";
  let curU = 0;

  for (const rawTok of tokens) {
    const tok = cur === "" ? rawTok.trimStart() : rawTok;
    if (!tok) continue;
    const tokU = textUnits(tok);

    if (curU + tokU <= maxUnits || (cur !== "" && NO_LINE_START.has(tok) && curU + tokU <= maxUnits + 4)) {
      cur += tok;
      curU += tokU;
      continue;
    }

    if (lines.length + 1 >= maxLines) {
      const merged = `${cur}${tok}`.trimEnd();
      lines.push(truncateUnits(merged, maxUnits));
      return lines;
    }

    if (cur) lines.push(cur.trimEnd());
    const next = tok.trimStart();
    if (textUnits(next) > maxUnits) {
      cur = truncateUnits(next, maxUnits);
      curU = textUnits(cur);
    } else {
      cur = next;
      curU = textUnits(next);
    }
  }
  if (cur.trim()) lines.push(cur.trimEnd());
  return lines;
}

function unitMetricLine(snap: ArchSnapshot, id: ActiveSubsystemId): string {
  const u = snap.units.find((x) => x.name === id);
  if (!u) return "";
  return `${u.srcFiles} 文件 · ${fmt(u.srcLines)} 行`;
}

function edgeTotal(snap: ArchSnapshot, to: ActiveSubsystemId): number {
  return snap.edges.filter((e) => e.to === to).reduce((acc, e) => acc + e.count, 0);
}

/** 1. Overall System Context & Trust Boundary Architecture SVG */
export function renderSystemOverviewSvg(snap: ArchSnapshot): string {
  const hubSub = snap.architecture.subsystems.find((s) => s.id === "hub");
  const kbSub = snap.architecture.subsystems.find((s) => s.id === "kb");
  const hubRoutes = hubSub?.apiRoutes ?? snap.totals.apiRoutes;
  const hubTables = hubSub?.sqlTables ?? 59;
  const kbTables = kbSub?.sqlTables ?? 12;
  const protoIn = edgeTotal(snap, "protocol");
  const violOk = snap.totals.importViolations === 0;

  return `<svg class="arch-svg" viewBox="0 0 1160 584" role="img" aria-label="UnTread 整体系统架构与信任边界图">
  <defs>
    <marker id="arr-main" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--accent)"/>
    </marker>
    <marker id="arr-gate" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--warn)"/>
    </marker>
    <marker id="arr-ok" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--ok)"/>
    </marker>
  </defs>

  <!-- Zone 1: User Edge & External -->
  <rect x="14" y="14" width="242" height="422" rx="14" fill="var(--bg-subtle)" fill-opacity="0.45" stroke="var(--border)" stroke-dasharray="5 4"/>
  <text x="28" y="34" font-size="11" font-weight="650" fill="var(--ink-secondary)">用户触达与外部边界</text>

  <!-- Zone 2 (Scoped strictly to Relay zero-trust transit — excludes local loopback & direct Hub channel/egress) -->
  <rect x="272" y="14" width="174" height="202" rx="14" fill="var(--warn-soft)" fill-opacity="0.48" stroke="var(--warn)" stroke-opacity="0.6" stroke-dasharray="5 4"/>
  <text x="286" y="34" font-size="11" font-weight="650" fill="var(--warn)">零信任密文边界</text>

  <!-- Zone 3: Single-User Control Plane -->
  <rect x="462" y="14" width="400" height="422" rx="14" fill="var(--accent-soft)" fill-opacity="0.42" stroke="var(--accent)" stroke-opacity="0.45"/>
  <text x="476" y="34" font-size="11" font-weight="650" fill="var(--accent)">受信任控制面 · 单用户大脑（唯一持密钥与账本）</text>

  <!-- Zone 4: Local Execution & Knowledge -->
  <rect x="888" y="14" width="258" height="422" rx="14" fill="var(--ok-soft)" fill-opacity="0.42" stroke="var(--ok)" stroke-opacity="0.5" stroke-dasharray="5 4"/>
  <text x="902" y="34" font-size="11" font-weight="650" fill="var(--ok)">本机执行与联邦知识域</text>

  <!-- Clients Node -->
  <g class="svg-click" data-jump-sub="clients" role="button" tabindex="0" aria-label="查看 Clients 子模块架构">
    <rect x="26" y="48" width="218" height="168" rx="12" fill="var(--bg-surface)" stroke="var(--accent)" stroke-width="1.6"/>
    <text x="40" y="72" font-size="14" font-weight="700" fill="var(--ink-primary)">Clients 双端工作台</text>
    <text x="40" y="90" font-size="10.5" font-family="var(--font-mono)" fill="var(--accent)">clients/ · ${esc(unitMetricLine(snap, "clients"))}</text>
    <rect x="40" y="102" width="190" height="25" rx="6" fill="var(--bg-subtle)"/>
    <text x="49" y="118.5" font-size="11" fill="var(--ink-primary)">四分区：对话 · 办事 · 回看 · 自己</text>
    <rect x="40" y="133" width="190" height="25" rx="6" fill="var(--bg-subtle)"/>
    <text x="49" y="149.5" font-size="10.5" fill="var(--ink-secondary)">web/app/desktop → clients/shared</text>
    <rect x="40" y="164" width="190" height="40" rx="6" fill="var(--warn-soft)"/>
    <text x="49" y="180" font-size="10.5" font-weight="600" fill="var(--warn)">Electron CSP + Expo 极薄伴侣</text>
    <text x="49" y="196" font-size="10" fill="var(--warn)">私钥锁钥匙串不出端 · 禁原始 HTML</text>
  </g>

  <!-- External Channels Card -->
  <g>
    <rect x="26" y="234" width="218" height="90" rx="11" fill="var(--bg-surface)" stroke="var(--border-strong)"/>
    <text x="40" y="257" font-size="13" font-weight="650" fill="var(--ink-primary)">外部渠道（飞书 / 邮件 / Git）</text>
    <text x="40" y="276" font-size="11" fill="var(--ink-secondary)">群消息长连接收口 · 管理群审批卡</text>
    <text x="40" y="294" font-size="11" fill="var(--ink-secondary)">others 严禁隔离 · 外发强制 L2 审批</text>
    <text x="40" y="312" font-size="10" font-family="var(--font-mono)" fill="var(--ink-tertiary)">channels/feishu · sources/*</text>
  </g>

  <!-- Upstream LLM & Egress Card -->
  <g>
    <rect x="26" y="340" width="218" height="80" rx="11" fill="var(--bg-surface)" stroke="var(--border-strong)"/>
    <text x="40" y="363" font-size="13" font-weight="650" fill="var(--ink-primary)">上游模型 &amp; 白名单公网</text>
    <text x="40" y="382" font-size="11" fill="var(--ink-secondary)">Anthropic / OpenAI / 兼容端点</text>
    <text x="40" y="400" font-size="10" font-family="var(--font-mono)" fill="var(--warn)">proxy.ts 注密钥 · own-secrets 隔离</text>
  </g>

  <!-- Relay Node (wider box, crisp zero-overflow metrics) -->
  <g class="svg-click" data-jump-sub="relay" role="button" tabindex="0" aria-label="查看 Relay 子模块架构">
    <rect x="284" y="48" width="150" height="154" rx="12" fill="var(--bg-surface)" stroke="var(--warn)" stroke-width="1.5"/>
    <text x="297" y="72" font-size="13.5" font-weight="700" fill="var(--ink-primary)">Relay 中继</text>
    <text x="297" y="90" font-size="10.5" font-family="var(--font-mono)" fill="var(--warn)">${esc(unitMetricLine(snap, "relay"))}</text>
    <text x="297" y="112" font-size="11" fill="var(--ink-secondary)">/v1/peer ↔ /v1/hub</text>
    <text x="297" y="130" font-size="11" fill="var(--ink-secondary)">按 sid 盲转密文</text>
    <text x="297" y="148" font-size="11" fill="var(--ink-secondary)">零解密 · 零落盘</text>
    <rect x="296" y="162" width="126" height="24" rx="6" fill="var(--bg-subtle)"/>
    <text x="359" y="178" text-anchor="middle" font-size="10" fill="var(--ink-secondary)">IP 限流 / 背压 4429</text>
  </g>

  <!-- Local Direct Channel Info (cleanly OUTSIDE zero-trust Relay box) -->
  <g>
    <rect x="284" y="226" width="150" height="58" rx="10" fill="var(--bg-surface)" stroke="var(--border-strong)" stroke-dasharray="4 3"/>
    <text x="297" y="246" font-size="11.5" font-weight="650" fill="var(--ink-primary)">本机直连（无中继）</text>
    <text x="297" y="263" font-size="10" font-family="var(--font-mono)" fill="var(--ink-secondary)">loopback / hub.sock</text>
    <text x="297" y="276" font-size="9.5" fill="var(--ink-tertiary)">单机模式零 VPS 依赖</text>
  </g>

  <!-- Hub Big Control Plane Node -->
  <g class="svg-click" data-jump-sub="hub" role="button" tabindex="0" aria-label="查看 Hub 控制面内部架构">
    <rect x="476" y="48" width="372" height="376" rx="13" fill="var(--bg-surface)" stroke="var(--accent)" stroke-width="1.8"/>
    <text x="492" y="73" font-size="15" font-weight="700" fill="var(--ink-primary)">Hub 控制面 (hub/)</text>
    <text x="492" y="91" font-size="10.5" font-family="var(--font-mono)" fill="var(--accent)">${esc(unitMetricLine(snap, "hub"))} · ${hubRoutes} 路由 · ${hubTables} 表</text>
    <rect x="758" y="59" width="76" height="22" rx="6" fill="var(--accent-soft)"/>
    <text x="796" y="74" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--accent)">点击下钻 →</text>

    <!-- Internal Layer 1 inside Hub -->
    <rect x="490" y="104" width="344" height="60" rx="9" fill="var(--bg-subtle)"/>
    <text x="502" y="121" font-size="11" font-weight="700" fill="var(--accent)">① 入口、链路与分诊</text>
    <text x="502" y="138" font-size="10.5" fill="var(--ink-primary)">link(Noise/配对) · api(${hubRoutes} 路由/流) · channels(飞书)</text>
    <text x="502" y="154" font-size="10.5" fill="var(--ink-secondary)">inbox 幂等 → triage 45s 分拣 (draft:* work_only KB)</text>

    <!-- Internal Layer 2 inside Hub -->
    <rect x="490" y="172" width="344" height="74" rx="9" fill="var(--bg-subtle)"/>
    <text x="502" y="189" font-size="11" font-weight="700" fill="var(--accent)">② 调度、对话引擎、MCP 下发与 AR-07 三层权限</text>
    <text x="502" y="206" font-size="10.5" fill="var(--ink-primary)">dispatch → Pi / Agy-ACP · mcp-inject.ts (mcp.yaml 跨引擎)</text>
    <text x="502" y="222" font-size="10.5" fill="var(--warn)">AR-07：typed / system只读+allow_in_jobs MCP / others隔离</text>
    <text x="502" y="238" font-size="10" fill="var(--ink-tertiary)">proxy.ts 单次 run_token · own-secrets.ts · tasks/engine</text>

    <!-- Internal Layer 3 inside Hub -->
    <rect x="490" y="254" width="344" height="64" rx="9" fill="var(--warn-soft)" fill-opacity="0.7"/>
    <text x="502" y="271" font-size="11" font-weight="700" fill="var(--warn)">③ 安全闸门与可靠外发</text>
    <text x="502" y="288" font-size="10.5" fill="var(--ink-primary)">approvals (L2 审批 + draft_version 锁) · egress 白名单</text>
    <text x="502" y="305" font-size="10.5" fill="var(--ink-secondary)">outbox (idem_key 幂等外发) · push/presence 离线推送</text>

    <!-- Internal Layer 4 inside Hub -->
    <rect x="490" y="326" width="344" height="86" rx="9" fill="var(--bg-subtle)"/>
    <text x="502" y="343" font-size="11" font-weight="700" fill="var(--ok)">④ 五环账本、物理双库直连与存储观测清理</text>
    <text x="502" y="360" font-size="10.5" fill="var(--ink-primary)">ut.db (${hubTables} 表) · local-transport.ts 只读直连 kb.sqlite</text>
    <text x="502" y="377" font-size="10.5" fill="var(--ink-secondary)">storage.ts：/system/storage 观测 + 5类 Hub 白名单清理</text>
    <text x="502" y="394" font-size="10" fill="var(--ink-tertiary)">五环账本 · 断网 Lens · 夜间 Dream (self-guard) · RSI</text>
  </g>

  <!-- Node Daemon -->
  <g class="svg-click" data-jump-sub="node" role="button" tabindex="0" aria-label="查看 Node 执行节点内部架构">
    <rect x="902" y="48" width="230" height="172" rx="12" fill="var(--bg-surface)" stroke="var(--ok)" stroke-width="1.6"/>
    <text x="916" y="72" font-size="14" font-weight="700" fill="var(--ink-primary)">Node 执行节点</text>
    <text x="916" y="90" font-size="10.5" font-family="var(--font-mono)" fill="var(--ok)">node/ · ${esc(unitMetricLine(snap, "node"))}</text>
    <rect x="916" y="102" width="202" height="25" rx="6" fill="var(--bg-subtle)"/>
    <text x="924" y="118.5" font-size="10.5" fill="var(--ink-primary)">Agy / Claude / Codex / Pi / ACP</text>
    <rect x="916" y="133" width="202" height="25" rx="6" fill="var(--bg-subtle)"/>
    <text x="924" y="149.5" font-size="10.5" fill="var(--ink-secondary)">mcp-translate + 独立 Worktree</text>
    <rect x="916" y="164" width="202" height="40" rx="6" fill="var(--ok-soft)"/>
    <text x="924" y="180" font-size="10.5" fill="var(--ok)">双模连 Hub (hub.sock / Relay)</text>
    <text x="924" y="196" font-size="10" fill="var(--ink-secondary)">不持 Hub 密钥 · 仅走 /node/v1</text>
  </g>

  <!-- KB Federated Engine -->
  <g class="svg-click" data-jump-sub="kb" role="button" tabindex="0" aria-label="查看 KB 联邦知识库内部架构">
    <rect x="902" y="240" width="230" height="184" rx="12" fill="var(--bg-surface)" stroke="var(--ok)" stroke-width="1.6"/>
    <text x="916" y="264" font-size="14" font-weight="700" fill="var(--ink-primary)">KB 本地联邦知识库</text>
    <text x="916" y="282" font-size="10.5" font-family="var(--font-mono)" fill="var(--ok)">kb/ · ${esc(unitMetricLine(snap, "kb"))} · ${kbTables} 表</text>
    <rect x="916" y="294" width="202" height="25" rx="6" fill="var(--bg-subtle)"/>
    <text x="924" y="310.5" font-size="10.5" fill="var(--ink-primary)">4 源摄取：Repos / Mounts / Sessions</text>
    <rect x="916" y="325" width="202" height="25" rx="6" fill="var(--bg-subtle)"/>
    <text x="924" y="341.5" font-size="10.5" fill="var(--ink-secondary)">AR-02 独立 kb.sqlite + FTS5/Claims</text>
    <rect x="916" y="356" width="202" height="52" rx="6" fill="var(--bg-subtle)"/>
    <text x="924" y="373" font-size="10.5" fill="var(--ok)">优先：Hub local-transport 只读直查</text>
    <text x="924" y="391" font-size="10" fill="var(--ink-secondary)">回落：/node/v1/kb/query + stdio MCP</text>
  </g>

  <!-- Primary Dataflow Arrows -->
  <!-- Clients <-> Relay <-> Hub -->
  <line x1="244" y1="126" x2="282" y2="126" stroke="var(--accent)" stroke-width="1.8" marker-start="url(#arr-main)" marker-end="url(#arr-main)"/>
  <line x1="434" y1="126" x2="474" y2="126" stroke="var(--accent)" stroke-width="1.8" marker-start="url(#arr-main)" marker-end="url(#arr-main)"/>

  <!-- Direct Channels <-> Hub (cleanly below Relay zero-trust zone) -->
  <path d="M 244 306 L 474 306" fill="none" stroke="var(--warn)" stroke-width="1.5" stroke-dasharray="4 3" marker-start="url(#arr-gate)" marker-end="url(#arr-gate)"/>
  <rect x="284" y="295" width="150" height="22" rx="6" fill="var(--bg-surface)" stroke="var(--warn)" stroke-opacity="0.5"/>
  <text x="359" y="309.5" text-anchor="middle" font-size="10" fill="var(--warn)">消息收口 / L2 批后外发</text>

  <!-- Direct Hub -> Upstream LLM & Egress -->
  <path d="M 476 379 L 246 379" fill="none" stroke="var(--warn)" stroke-width="1.5" marker-end="url(#arr-gate)"/>
  <rect x="284" y="368" width="150" height="22" rx="6" fill="var(--bg-surface)" stroke="var(--warn)" stroke-opacity="0.5"/>
  <text x="359" y="382.5" text-anchor="middle" font-size="10" fill="var(--warn)">仅 proxy/egress 出站</text>

  <!-- Hub <-> Node with crisp pill above line -->
  <line x1="848" y1="136" x2="900" y2="136" stroke="var(--accent)" stroke-width="1.8" marker-start="url(#arr-main)" marker-end="url(#arr-main)"/>
  <rect x="852" y="109" width="44" height="18" rx="5" fill="var(--bg-surface)" stroke="var(--accent)" stroke-opacity="0.4"/>
  <text x="874" y="121.5" text-anchor="middle" font-size="9.5" font-family="var(--font-mono)" fill="var(--accent)">/node</text>

  <!-- Hub -> KB Direct Read-Only Local Transport -->
  <line x1="848" y1="358" x2="900" y2="358" stroke="var(--ok)" stroke-width="1.8" marker-end="url(#arr-ok)"/>
  <rect x="850" y="331" width="48" height="18" rx="5" fill="var(--bg-surface)" stroke="var(--ok)" stroke-opacity="0.5"/>
  <text x="874" y="343.5" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--ok)">只读直查</text>

  <!-- Node -> KB (remote fallback) -->
  <line x1="1017" y1="220" x2="1017" y2="238" stroke="var(--ok)" stroke-width="1.6" stroke-dasharray="3 2" marker-end="url(#arr-ok)"/>
  <text x="1032" y="233" font-size="9.5" fill="var(--ok)">远端回落</text>

  <!-- Mid Shared Layer: clients/shared (left) & executors (right, shared strictly by hub & node) -->
  <g class="svg-click" data-jump-sub="clients" role="button" tabindex="0" aria-label="查看 Clients 跨端共享层">
    <rect x="14" y="450" width="432" height="52" rx="11" fill="var(--bg-surface)" stroke="var(--accent)" stroke-width="1.4"/>
    <text x="30" y="472" font-size="12.5" font-weight="700" fill="var(--ink-primary)">Clients 零框架跨端共享层 (clients/shared/)</text>
    <text x="30" y="490" font-size="10.5" fill="var(--ink-secondary)">web / app / desktop 单向依赖 clients/shared → protocol · 零框架耦合</text>
  </g>

  <g class="svg-click" data-jump-sub="executors" role="button" tabindex="0" aria-label="查看 Executors 共享执行器协议">
    <rect x="462" y="450" width="684" height="52" rx="11" fill="var(--bg-surface)" stroke="var(--ok)" stroke-width="1.5"/>
    <text x="478" y="472" font-size="12.5" font-weight="700" fill="var(--ink-primary)">Executors 共享执行器协议 (executors/)</text>
    <text x="478" y="490" font-size="10.5" fill="var(--ink-secondary)">acp-wire.ts (AcpRpcClient) · isOwnAcpToolTitle · buildAgyChildEnv · Hub &amp; Node 共用</text>
    <rect x="974" y="463" width="158" height="26" rx="7" fill="var(--ok-soft)"/>
    <text x="1053" y="480" text-anchor="middle" font-size="10.5" font-family="var(--font-mono)" font-weight="600" fill="var(--ok)">${esc(unitMetricLine(snap, "executors"))}</text>
  </g>

  <!-- Dependency ticks into mid shared layer -->
  <line x1="135" y1="450" x2="135" y2="436" stroke="var(--ink-tertiary)" stroke-width="1.1" stroke-dasharray="3 3"/>
  <line x1="662" y1="450" x2="662" y2="436" stroke="var(--ok)" stroke-width="1.2" stroke-dasharray="3 3"/>
  <line x1="1017" y1="450" x2="1017" y2="436" stroke="var(--ok)" stroke-width="1.2" stroke-dasharray="3 3"/>

  <!-- Protocol Foundation Bar -->
  <g class="svg-click" data-jump-sub="protocol" role="button" tabindex="0" aria-label="查看 Protocol 线协议底座">
    <rect x="14" y="514" width="1132" height="56" rx="12" fill="var(--bg-surface)" stroke="${violOk ? "var(--accent)" : "var(--danger)"}" stroke-width="1.6"/>
    <text x="32" y="538" font-size="13.5" font-weight="700" fill="var(--ink-primary)">Protocol 共享线协议底座 (protocol/)</text>
    <text x="32" y="557" font-size="11" fill="var(--ink-secondary)">Noise NK（Noise_NK_25519_ChaChaPoly_SHA256）· Envelope · 512KiB 分片 · 350+ /api/v1 &amp; /node/v1 只增 Schema (snapshot.json)</text>
    <rect x="816" y="528" width="314" height="28" rx="7" fill="${violOk ? "var(--ok-soft)" : "var(--danger-soft)"}"/>
    <text x="973" y="546" text-anchor="middle" font-size="11" font-family="var(--font-mono)" font-weight="600" fill="${violOk ? "var(--ok)" : "var(--danger)"}">${esc(unitMetricLine(snap, "protocol"))} · ${protoIn} 条单向依赖 · ${snap.totals.importViolations} 违规</text>
  </g>

  <!-- Subtle dependency ticks up from protocol -->
  <line x1="230" y1="514" x2="230" y2="502" stroke="var(--ink-tertiary)" stroke-width="1.1" stroke-dasharray="3 3"/>
  <line x1="662" y1="514" x2="662" y2="502" stroke="var(--ink-tertiary)" stroke-width="1.1" stroke-dasharray="3 3"/>
  <line x1="1017" y1="514" x2="1017" y2="502" stroke="var(--ink-tertiary)" stroke-width="1.1" stroke-dasharray="3 3"/>
</svg>`;
}

/** 2. Per-Subsystem Layered Internal Architecture SVG */
export function renderSubsystemInternalSvg(sub: VerifiedSubsystemArch): string {
  const numCols = Math.max(1, sub.layerNames.length);
  const svgW = 1120;
  const padX = 16;
  const colGap = 20;
  const colW = Math.floor((svgW - padX * 2 - colGap * (numCols - 1)) / numCols);

  const byLayer: VerifiedSubModule[][] = Array.from({ length: numCols }, () => []);
  for (const mod of sub.modules) {
    const idx = Math.min(numCols - 1, Math.max(0, mod.layer));
    byLayer[idx]!.push(mod);
  }

  const cardH = 104;
  const cardGap = 16;
  const headerH = 44;
  const maxRows = Math.max(1, ...byLayer.map((arr) => arr.length));
  const contentBottom = headerH + 10 + maxRows * cardH + Math.max(0, maxRows - 1) * cardGap + 18;

  type Box = { x: number; y: number; w: number; h: number; layer: number; mod: VerifiedSubModule };
  const boxes = new Map<string, Box>();

  for (let c = 0; c < numCols; c++) {
    const cx = padX + c * (colW + colGap);
    const mods = byLayer[c]!;
    mods.forEach((mod, r) => {
      const mx = cx + 10;
      const mw = colW - 20;
      const my = headerH + 8 + r * (cardH + cardGap);
      boxes.set(mod.id, { x: mx, y: my, w: mw, h: cardH, layer: c, mod });
    });
  }

  // Reserve a clean bottom return bus when any edge jumps right-to-left across columns
  const longBackEdges = sub.internalEdges.filter((e) => {
    const a = boxes.get(e.from);
    const b = boxes.get(e.to);
    return Boolean(a && b && a.layer > b.layer);
  });
  const busHeight = longBackEdges.length > 0 ? 18 + longBackEdges.length * 14 : 0;
  const svgH = Math.max(210, contentBottom + busHeight + 12);

  let colMarkup = "";
  for (let c = 0; c < numCols; c++) {
    const cx = padX + c * (colW + colGap);
    colMarkup += `<rect x="${cx}" y="10" width="${colW}" height="${contentBottom - 16}" rx="12" fill="var(--bg-subtle)" fill-opacity="0.45" stroke="var(--border)"/>`;
    colMarkup += `<text x="${cx + 12}" y="32" font-size="11.5" font-weight="700" fill="var(--accent)">${esc(truncateUnits(sub.layerNames[c] ?? `Layer ${c + 1}`, Math.floor((colW - 24) / 6.4)))}</text>`;
  }

  let backIdx = 0;
  let edgeMarkup = "";
  for (const edge of sub.internalEdges) {
    const a = boxes.get(edge.from);
    const b = boxes.get(edge.to);
    if (!a || !b) continue;
    const isGate = edge.kind === "gate";
    const stroke = isGate ? "var(--warn)" : "var(--accent)";
    const dash = isGate ? ' stroke-dasharray="4 3"' : "";
    let d = "";
    if (a.layer < b.layer) {
      // Forward left-to-right curve
      const x1 = a.x + a.w;
      const y1 = a.y + a.h / 2;
      const x2 = b.x - 2;
      const y2 = b.y + b.h / 2;
      const midX = (x1 + x2) / 2;
      d = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
    } else if (a.layer > b.layer) {
      // Backward return edge routed cleanly through bottom bus channel (never crosses middle cards!)
      const busY = contentBottom + 4 + backIdx * 14;
      backIdx++;
      const x1 = a.x + a.w * 0.5;
      const y1 = a.y + a.h;
      const x2 = b.x + b.w * 0.5;
      const y2 = b.y + b.h + 2;
      d = `M ${x1} ${y1} L ${x1} ${busY} L ${x2} ${busY} L ${x2} ${y2}`;
    } else if (a.y < b.y) {
      // Same-column downward edge
      const x = a.x + a.w - 22;
      d = `M ${x} ${a.y + a.h} L ${x} ${b.y - 2}`;
    } else {
      // Same-column upward edge (clearly visible with arrowhead!)
      const x = a.x + a.w - 22;
      d = `M ${x} ${a.y} L ${x} ${b.y + b.h + 2}`;
    }
    edgeMarkup += `<path class="sub-edge" data-from="${esc(edge.from)}" data-to="${esc(edge.to)}" d="${d}" fill="none" stroke="${stroke}" stroke-opacity="0.52" stroke-width="1.6"${dash} marker-end="url(#sub-arr-${isGate ? "gate" : "main"})"><title>${esc(edge.label)}</title></path>`;
  }

  let nodeMarkup = "";
  for (const box of boxes.values()) {
    const { x, y, w, h, mod } = box;
    const maxTitleUnits = Math.floor((w - 26) / 6.9);
    const maxRoleUnits = Math.floor((w - 26) / 6.0);
    const roleLines = wrapUnits(mod.role, maxRoleUnits, 2);
    const hasMissing = mod.missingAnchors.length > 0;
    const stroke = hasMissing ? "var(--danger)" : mod.gate ? "var(--warn)" : "var(--border-strong)";
    const metricsText = `${mod.srcFiles} 文件 · ${fmt(mod.srcLines)} 行`;

    nodeMarkup += `<g class="svg-click sub-node" data-sub="${esc(sub.id)}" data-mod-id="${esc(mod.id)}" role="button" tabindex="0" aria-label="查看模块 ${esc(mod.name)} 能力">
      <rect class="node-rect" x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="var(--bg-surface)" stroke="${stroke}" stroke-width="${mod.gate || hasMissing ? "1.5" : "1.1"}"/>
      <text x="${x + 11}" y="${y + 22}" font-size="12.5" font-weight="700" fill="var(--ink-primary)">${esc(truncateUnits(mod.name, maxTitleUnits))}</text>
      <text x="${x + 11}" y="${y + 40}" font-size="10.5" fill="var(--ink-secondary)">${esc(roleLines[0] ?? "")}</text>
      ${roleLines[1] ? `<text x="${x + 11}" y="${y + 55}" font-size="10.5" fill="var(--ink-secondary)">${esc(roleLines[1])}</text>` : ""}
      <text x="${x + 11}" y="${y + h - 12}" font-size="10" font-family="var(--font-mono)" fill="var(--ink-tertiary)">${esc(metricsText)}</text>
      ${
        mod.gate
          ? `<rect x="${x + w - 58}" y="${y + h - 25}" width="48" height="17" rx="5" fill="var(--warn-soft)"/>
             <text x="${x + w - 34}" y="${y + h - 13}" text-anchor="middle" font-size="9.5" font-weight="650" fill="var(--warn)">闸门</text>`
          : ""
      }
    </g>`;
  }

  return `<svg class="arch-svg" viewBox="0 0 ${svgW} ${svgH}" role="img" aria-label="${esc(sub.title)} 内部架构图">
  <defs>
    <marker id="sub-arr-main" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--accent)"/>
    </marker>
    <marker id="sub-arr-gate" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--warn)"/>
    </marker>
  </defs>
  ${colMarkup}
  ${edgeMarkup}
  ${nodeMarkup}
</svg>`;
}

function zoneStyle(zone: string): { bg: string; fg: string } {
  switch (zone) {
    case "客户端":
      return { bg: "var(--accent-soft)", fg: "var(--accent)" };
    case "密文中继":
    case "上游模型":
    case "外部渠道":
      return { bg: "var(--warn-soft)", fg: "var(--warn)" };
    case "执行节点":
    case "联邦 KB":
      return { bg: "var(--ok-soft)", fg: "var(--ok)" };
    default:
      return { bg: "var(--bg-subtle)", fg: "var(--ink-primary)" };
  }
}

/** 3. End-to-End Dataflow Step Pipeline SVG */
export function renderDataFlowSvg(flow: VerifiedDataFlow): string {
  const steps = flow.steps;
  const cols = steps.length <= 4 ? steps.length : Math.ceil(steps.length / 2);
  const rows = Math.ceil(steps.length / cols);
  const svgW = 1120;
  const padX = 18;
  const gapX = 34;
  const gapY = 44;
  const cardW = Math.floor((svgW - padX * 2 - gapX * (cols - 1)) / cols);
  const cardH = 124;
  const svgH = 22 + rows * cardH + Math.max(0, rows - 1) * gapY + 22;

  type Pos = { x: number; y: number; row: number; col: number };
  const positions: Pos[] = steps.map((_, idx) => {
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    return {
      x: padX + col * (cardW + gapX),
      y: 18 + row * (cardH + gapY),
      row,
      col,
    };
  });

  let edges = "";
  for (let i = 0; i < steps.length - 1; i++) {
    const p1 = positions[i]!;
    const p2 = positions[i + 1]!;
    if (p1.row === p2.row) {
      const x1 = p1.x + cardW;
      const y1 = p1.y + cardH / 2;
      const x2 = p2.x - 2;
      edges += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y1}" stroke="var(--accent)" stroke-width="1.8" marker-end="url(#flow-arr)"/>`;
    } else {
      const x1 = p1.x + cardW / 2;
      const y1 = p1.y + cardH;
      const midY = y1 + gapY / 2;
      const x2 = p2.x + cardW / 2;
      const y2 = p2.y - 2;
      edges += `<path d="M ${x1} ${y1} L ${x1} ${midY} L ${x2} ${midY} L ${x2} ${y2}" fill="none" stroke="var(--accent)" stroke-width="1.6" stroke-dasharray="5 3" marker-end="url(#flow-arr)"/>`;
    }
  }

  let nodes = "";
  steps.forEach((step, idx) => {
    const pos = positions[idx]!;
    const zs = zoneStyle(step.zone);
    const maxTitleU = Math.floor((cardW - 26) / 6.9);
    // Monospace 10px glyphs take ~6.5px per ASCII unit; leave ample right padding inside pill
    const maxMonoU = Math.floor((cardW - 36) / 6.7);
    const titleLines = wrapUnits(step.title, maxTitleU, 2);
    const payloadLine = truncateUnits(step.payload, maxMonoU);
    const actorLine = truncateUnits(step.actor, maxMonoU);
    const stepNum = String(idx + 1).padStart(2, "0");

    nodes += `<g class="svg-click flow-step-node${idx === 0 ? " is-selected" : ""}" data-flow-id="${esc(flow.id)}" data-step-idx="${idx}" role="button" tabindex="0" aria-label="步骤 ${stepNum} ${esc(step.title)}">
      <rect class="step-rect" x="${pos.x}" y="${pos.y}" width="${cardW}" height="${cardH}" rx="11" fill="var(--bg-surface)" stroke="${step.gate ? "var(--warn)" : "var(--border-strong)"}" stroke-width="${idx === 0 ? "2" : "1.2"}"/>
      <rect x="${pos.x + 11}" y="${pos.y + 11}" width="26" height="19" rx="5" fill="var(--accent)"/>
      <text x="${pos.x + 24}" y="${pos.y + 24}" text-anchor="middle" font-size="10.5" font-weight="700" font-family="var(--font-mono)" fill="var(--accent-ink)">${stepNum}</text>
      <rect x="${pos.x + 43}" y="${pos.y + 11}" width="72" height="19" rx="5" fill="${zs.bg}"/>
      <text x="${pos.x + 79}" y="${pos.y + 24}" text-anchor="middle" font-size="10" font-weight="650" fill="${zs.fg}">${esc(step.zone)}</text>
      ${
        step.gate
          ? `<rect x="${pos.x + cardW - 56}" y="${pos.y + 11}" width="45" height="19" rx="5" fill="var(--warn-soft)"/>
             <text x="${pos.x + cardW - 33.5}" y="${pos.y + 24}" text-anchor="middle" font-size="9.5" font-weight="650" fill="var(--warn)">闸门</text>`
          : ""
      }
      <text x="${pos.x + 11}" y="${pos.y + 49}" font-size="12.5" font-weight="700" fill="var(--ink-primary)">${esc(titleLines[0] ?? "")}</text>
      ${titleLines[1] ? `<text x="${pos.x + 11}" y="${pos.y + 65}" font-size="12.5" font-weight="700" fill="var(--ink-primary)">${esc(titleLines[1])}</text>` : ""}
      <text x="${pos.x + 11}" y="${pos.y + 87}" font-size="10" font-family="var(--font-mono)" fill="var(--ink-secondary)">${esc(actorLine)}</text>
      <rect x="${pos.x + 10}" y="${pos.y + cardH - 27}" width="${cardW - 20}" height="19" rx="5" fill="var(--bg-subtle)"/>
      <text x="${pos.x + 16}" y="${pos.y + cardH - 14}" font-size="10" font-family="var(--font-mono)" fill="var(--accent)">${esc(payloadLine)}</text>
    </g>`;
  });

  return `<svg class="arch-svg" viewBox="0 0 ${svgW} ${svgH}" role="img" aria-label="${esc(flow.title)} 数据流转图">
  <defs>
    <marker id="flow-arr" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--accent)"/>
    </marker>
  </defs>
  ${edges}
  ${nodes}
</svg>`;
}
