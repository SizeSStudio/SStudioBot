// Self-contained single-file HTML renderer for UnTread Reality Architecture Workbench.
// Visual tokens match docs/brand/VISUAL-SPEC.md (P3 素瓷靛水 / 深色 B 寒山银墨).

import type { ArchSnapshot } from "../arch-scan.ts";

function serializeForScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

export function renderArchHtml(snapshot: ArchSnapshot): string {
  const embedded = serializeForScript(snapshot);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <script>
    try {
      const s = localStorage.getItem("ut-living-color-scheme");
      document.querySelector('meta[name="color-scheme"]').content = (s === "light" || s === "dark") ? s : "light dark";
    } catch (_) {}
  </script>
  <title>UnTread 现实架构工作台 · ${snapshot.git.branch}@${snapshot.git.shortSha}</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg-page: light-dark(#f4f6f8, #0e1115);
      --bg-surface: light-dark(#ffffff, #151a20);
      --bg-subtle: light-dark(#eef2f5, #1b222a);
      --bg-track: light-dark(#e6ecf0, #12171d);
      --ink-primary: light-dark(#111e28, #eef2f6);
      --ink-secondary: light-dark(#526474, #8b99a7);
      --ink-tertiary: light-dark(#7c8d9c, #5f6e7d);
      --border: light-dark(rgba(20, 36, 48, 0.10), rgba(255, 255, 255, 0.09));
      --border-strong: light-dark(rgba(20, 36, 48, 0.20), rgba(255, 255, 255, 0.18));
      --accent: light-dark(#1b4b6b, #63ace0);
      --accent-soft: light-dark(rgba(27, 75, 107, 0.09), rgba(99, 172, 224, 0.14));
      --accent-ink: light-dark(#f7fafc, #0b1218);
      --ok: light-dark(#2e7d63, #4da88a);
      --ok-soft: light-dark(rgba(46, 125, 99, 0.11), rgba(77, 168, 138, 0.15));
      --warn: light-dark(#c27a38, #dfa05a);
      --warn-soft: light-dark(rgba(194, 122, 56, 0.12), rgba(223, 160, 90, 0.15));
      --danger: light-dark(#b94a48, #d96b68);
      --danger-soft: light-dark(rgba(185, 74, 72, 0.11), rgba(217, 107, 104, 0.16));
      --r-shell: 15px;
      --r-card: 12px;
      --r-inset: 8px;
      --r-badge: 6px;
      --shadow: light-dark(0 1px 2px rgba(17, 30, 40, 0.05), 0 1px 3px rgba(0, 0, 0, 0.35));
      --specular: light-dark(inset 0 1px 0 rgba(255, 255, 255, 0.85), inset 0 1px 0 rgba(255, 255, 255, 0.05));
      --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", "PingFang SC", "Noto Sans SC", sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

      &:has(> head > meta[name="color-scheme"][content="dark"]) { color-scheme: dark; }
      &:has(> head > meta[name="color-scheme"][content="light"]) { color-scheme: light; }
    }

    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg-page);
      color: var(--ink-primary);
      font-family: var(--font-sans);
      font-size: 14px;
      line-height: 1.55;
      -webkit-font-smoothing: antialiased;
    }

    .shell {
      max-width: 1380px;
      margin: 0 auto;
      padding: 20px 24px 64px;
    }

    /* Topbar */
    .topbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding-bottom: 16px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 16px;
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .brand-mark {
      width: 36px; height: 36px; border-radius: 10px;
      background: var(--accent); color: var(--accent-ink);
      display: grid; place-items: center;
      font-weight: 700; font-size: 13px; letter-spacing: -0.02em;
      flex-shrink: 0;
    }
    .brand h1 { margin: 0; font-size: 17px; font-weight: 650; letter-spacing: -0.01em; }
    .brand .sub { font-size: 12px; color: var(--ink-secondary); margin-top: 2px; }
    .topbar-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }

    button, input, select, textarea { font: inherit; color: inherit; }
    .btn {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 6px 12px; border-radius: var(--r-inset);
      border: 1px solid var(--border); background: var(--bg-surface);
      font-size: 12.5px; font-weight: 500; cursor: pointer;
      transition: background 0.12s, border-color 0.12s;
    }
    .btn:hover { background: var(--bg-subtle); border-color: var(--border-strong); }
    .btn-primary { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
    .btn-primary:hover { opacity: 0.92; background: var(--accent); }
    .btn-sm { padding: 4px 9px; font-size: 12px; border-radius: var(--r-badge); }

    .storage-banner {
      display: none;
      margin-bottom: 14px;
      padding: 10px 14px;
      border-radius: var(--r-inset);
      border: 1px solid var(--danger);
      background: var(--danger-soft);
      color: var(--danger);
      font-size: 13px;
      font-weight: 500;
    }
    .storage-banner.visible { display: block; }

    /* Provenance strip */
    .provenance {
      display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
      padding: 10px 14px;
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: var(--r-card);
      box-shadow: var(--shadow), var(--specular);
      margin-bottom: 18px;
      font-size: 12px;
      color: var(--ink-secondary);
    }
    .chip {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 2px 8px; border-radius: var(--r-badge);
      background: var(--bg-subtle); color: var(--ink-primary);
      font-family: var(--font-mono); font-size: 11.5px;
      font-variant-numeric: tabular-nums;
    }
    .chip.ok { background: var(--ok-soft); color: var(--ok); }
    .chip.warn { background: var(--warn-soft); color: var(--warn); }
    .chip.danger { background: var(--danger-soft); color: var(--danger); }
    .chip.accent { background: var(--accent-soft); color: var(--accent); }

    /* Hero section: KPIs + Live Topology SVG */
    .hero-grid {
      display: grid;
      grid-template-columns: 320px 1fr;
      gap: 16px;
      margin-bottom: 20px;
    }
    @media (max-width: 1040px) {
      .hero-grid { grid-template-columns: 1fr; }
    }
    .kpi-stack { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; align-content: start; }
    .kpi {
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: var(--r-card);
      padding: 13px 14px;
      box-shadow: var(--shadow), var(--specular);
    }
    .kpi .k-label { font-size: 11.5px; color: var(--ink-secondary); }
    .kpi .k-val {
      font-size: 23px; font-weight: 700; letter-spacing: -0.02em;
      font-variant-numeric: tabular-nums; margin: 3px 0 2px;
    }
    .kpi .k-meta { font-size: 11.5px; color: var(--ink-tertiary); font-variant-numeric: tabular-nums; }
    .kpi.span2 { grid-column: span 2; }

    .topo-card {
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: var(--r-shell);
      padding: 16px 18px 14px;
      box-shadow: var(--shadow), var(--specular);
      display: flex; flex-direction: column; gap: 10px;
    }
    .topo-head {
      display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px;
    }
    .topo-head h2 { margin: 0; font-size: 14.5px; font-weight: 650; }
    .topo-head .hint { font-size: 12px; color: var(--ink-secondary); }
    .topo-svg { width: 100%; height: auto; display: block; }
    .svg-node { cursor: pointer; transition: opacity 0.15s; }
    .svg-node:hover { opacity: 0.88; }

    /* Tabs (modern-web-guidance: focusgroup + shape underline + inner wrapper) */
    .tablist-wrap {
      border-bottom: 1px solid var(--border);
      margin-bottom: 16px;
    }
    .tablist {
      display: flex;
      overflow-x: auto;
      gap: 4px;
      scrollbar-width: none;
    }
    .tablist::-webkit-scrollbar { display: none; }
    .tablist [role="tab"] {
      position: relative;
      flex: none;
      border: none;
      background: transparent;
      padding: 10px 14px 11px;
      font-size: 13.5px;
      font-weight: 500;
      color: var(--ink-secondary);
      cursor: pointer;
      white-space: nowrap;
    }
    .tablist [role="tab"]:hover { color: var(--ink-primary); }
    .tablist [role="tab"][aria-selected="true"] {
      color: var(--accent);
    }
    .tablist [role="tab"][aria-selected="true"]::after {
      content: "";
      position: absolute;
      inset: auto 8px 0;
      border-block-end: 3px solid var(--accent);
      border-radius: 3px 3px 0 0;
    }
    .tab-count {
      display: inline-block;
      margin-left: 5px;
      padding: 0 6px;
      border-radius: 99px;
      background: var(--bg-subtle);
      color: var(--ink-secondary);
      font-size: 11px;
      font-family: var(--font-mono);
      font-variant-numeric: tabular-nums;
    }
    /* No padding/margin/border on panel itself (hidden=until-found gotcha) */
    [role="tabpanel"] { margin: 0; padding: 0; border: none; }
    .panel-inner { display: flex; flex-direction: column; gap: 16px; }

    /* Cards & Grids */
    .card {
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: var(--r-card);
      padding: 16px 18px;
      box-shadow: var(--shadow), var(--specular);
    }
    .card h3 { margin: 0 0 4px; font-size: 14.5px; font-weight: 650; }
    .card .desc { margin: 0 0 12px; font-size: 12.5px; color: var(--ink-secondary); }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
    @media (max-width: 960px) {
      .grid-2, .grid-3 { grid-template-columns: 1fr; }
    }

    /* Responsive Table (modern-web-guidance: container query + sticky headers) */
    .table-wrapper {
      overflow: auto;
      max-inline-size: 100%;
      max-block-size: min(520px, 72vh);
      container-type: inline-size;
      border: 1px solid var(--border);
      border-radius: var(--r-inset);
    }
    table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 0;
      font-size: 13px;
    }
    thead {
      position: sticky;
      inset-block-start: 0;
      z-index: 2;
    }
    th {
      text-align: left;
      padding: 9px 12px;
      background: var(--bg-subtle);
      color: var(--ink-secondary);
      font-weight: 600;
      font-size: 12px;
      border-bottom: 1px solid var(--border);
      white-space: nowrap;
    }
    td {
      padding: 8px 12px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    tbody tr:last-child td, tbody tr:last-child th { border-bottom: none; }
    tbody th {
      position: sticky;
      inset-inline-start: 0;
      z-index: 1;
      background: var(--bg-surface);
      color: var(--ink-primary);
      font-weight: 600;
    }
    .num { text-align: right; font-family: var(--font-mono); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .mono { font-family: var(--font-mono); font-size: 12px; }

    @container (width < 580px) {
      table, thead, tbody, tr, th, td { display: block; }
      thead { display: none; }
      tr { border-bottom: 1px solid var(--border-strong); padding: 8px 0; }
      tbody th { position: static; background: var(--bg-subtle); border-bottom: none; }
      td { border-bottom: none; padding: 4px 12px; text-align: left !important; }
      td[data-label]::before {
        content: attr(data-label) "：";
        color: var(--ink-secondary);
        font-weight: 500;
      }
    }

    /* Hotspot bars */
    .bar-row {
      display: grid;
      grid-template-columns: minmax(0, 1.55fr) 1fr 72px;
      align-items: center;
      gap: 10px;
      padding: 5px 0;
      border-bottom: 1px dashed var(--border);
      font-size: 12.5px;
    }
    .bar-row > .mono {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .hot-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-width: 0;
    }
    .hot-item .mono {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .hot-item strong { flex-shrink: 0; }
    .bar-row:last-child { border-bottom: none; }
    .bar-track { height: 8px; background: var(--bg-track); border-radius: 99px; overflow: hidden; }
    .bar-fill { height: 100%; border-radius: 99px; background: var(--accent); }
    .bar-fill.hot { background: var(--warn); }
    .bar-fill.frozen { background: var(--ink-tertiary); }

    /* Module cards */
    .mod-card {
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      border-radius: var(--r-inset);
      padding: 11px 12px;
      display: flex; flex-direction: column; gap: 6px;
    }
    .mod-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .mod-name { font-family: var(--font-mono); font-weight: 650; font-size: 13px; color: var(--accent); }
    .mod-files { font-size: 11.5px; color: var(--ink-secondary); font-family: var(--font-mono); }

    /* Filters */
    .filter-bar {
      display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px;
    }
    .input {
      padding: 6px 10px;
      border-radius: var(--r-inset);
      border: 1px solid var(--border);
      background: var(--bg-page);
      font-size: 13px;
      min-width: 220px;
    }
    .input:focus { outline: 2px solid var(--accent); outline-offset: -1px; }
    .method {
      display: inline-block; padding: 1px 6px; border-radius: 5px;
      font-family: var(--font-mono); font-size: 11px; font-weight: 700;
    }
    .m-GET { background: var(--ok-soft); color: var(--ok); }
    .m-POST { background: var(--accent-soft); color: var(--accent); }
    .m-PUT, .m-PATCH { background: var(--warn-soft); color: var(--warn); }
    .m-DELETE { background: var(--danger-soft); color: var(--danger); }

    /* Accordion (<details>, modern-web-guidance: no headings in summary) */
    .acc-group { display: flex; flex-direction: column; gap: 8px; }
    details.acc {
      border: 1px solid var(--border);
      border-radius: var(--r-inset);
      background: var(--bg-surface);
      overflow: hidden;
    }
    details.acc > summary {
      list-style: none;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 14px;
      cursor: pointer;
      font-weight: 600;
      font-size: 13.5px;
      background: var(--bg-subtle);
    }
    details.acc > summary::-webkit-details-marker { display: none; }
    details.acc > summary::before {
      content: "";
      inline-size: 0.75em;
      block-size: 0.75em;
      flex-shrink: 0;
      border-right: 2px solid currentColor;
      border-bottom: 2px solid currentColor;
      transform: rotate(-45deg);
      margin-right: 2px;
      transition: transform 0.18s;
    }
    details.acc[open] > summary::before { transform: rotate(45deg); }
    details.acc::details-content {
      interpolate-size: allow-keywords;
      overflow: clip;
      contain: layout;
    }
    details.acc:not([open])::details-content { block-size: 0; }
    @media (prefers-reduced-motion: no-preference) {
      details.acc::details-content {
        transition: block-size 0.24s ease, content-visibility 0.24s ease;
        transition-behavior: allow-discrete;
      }
    }
    .acc-body { padding: 12px 14px; }

    /* Debt note cards */
    .note-card {
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-left: 3px solid var(--accent);
      border-radius: var(--r-card);
      padding: 14px 16px;
      display: flex; flex-direction: column; gap: 8px;
    }
    .note-card.sev-P0 { border-left-color: var(--danger); }
    .note-card.sev-P1 { border-left-color: var(--warn); }
    .note-card.sev-P2 { border-left-color: var(--accent); }
    .note-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
    .note-title { font-weight: 650; font-size: 14px; }
    .note-files { display: flex; flex-wrap: wrap; gap: 6px; }
    .note-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-top: 4px; }

    /* Native Modal Dialog (modern-web-guidance: no role/aria-modal, overscroll contain) */
    dialog {
      border: 1px solid var(--border-strong);
      border-radius: var(--r-shell);
      background: var(--bg-surface);
      color: var(--ink-primary);
      padding: 20px 22px;
      max-width: 560px;
      width: calc(100vw - 32px);
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.28);
    }
    dialog:modal { overscroll-behavior: contain; }
    dialog::backdrop {
      background: rgba(10, 16, 22, 0.45);
      backdrop-filter: blur(2px);
      overflow: hidden;
      overscroll-behavior: contain;
    }
    dialog h1 { margin: 0 0 12px; font-size: 16px; }
    .field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
    .field label { font-size: 12px; font-weight: 600; color: var(--ink-secondary); }
    .field input, .field select, .field textarea {
      padding: 7px 10px; border-radius: var(--r-inset);
      border: 1px solid var(--border-strong); background: var(--bg-page);
    }
    .dialog-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }

    .toast {
      position: fixed; right: 20px; bottom: 20px;
      padding: 9px 14px; border-radius: var(--r-inset);
      background: var(--ink-primary); color: var(--bg-page);
      font-size: 12.5px; font-weight: 500;
      opacity: 0; pointer-events: none; transition: opacity 0.18s;
      z-index: 99;
    }
    .toast.show { opacity: 1; }
  </style>
</head>
<body>
  <div class="shell">
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">UT</div>
        <div>
          <h1>UnTread 现实架构工作台</h1>
          <div class="sub">Pin 1 · 代码即事实，零梦想蓝图 · 由 <code>scripts/arch-scan.ts</code> 确定性扫描</div>
        </div>
      </div>
      <div class="topbar-actions">
        <button type="button" class="btn" id="btn-theme">切换深/浅色</button>
        <button type="button" class="btn" id="btn-export-notes">导出 arch-notes.json</button>
        <button type="button" class="btn btn-primary" id="btn-add-note">+ 记录架构债 / 优化</button>
      </div>
    </header>

    <div id="storage-banner" class="storage-banner" role="alert">
      本地存储（localStorage）写入失败，你在页面里做的架构债新增或状态变更仅在当前会话有效；请点右上角「导出 arch-notes.json」手动保存。
    </div>

    <div class="provenance" id="provenance"></div>

    <section class="hero-grid" aria-label="实时总览与拓扑">
      <div class="kpi-stack" id="kpi-stack"></div>
      <div class="topo-card">
        <div class="topo-head">
          <h2>真实代码分层拓扑（点击任意模块跳转明细）</h2>
          <span class="hint">仅渲染扫描到的活跃单元、依赖边与实盘体量；顶部事实层与 Tab 5 人工债务层严格隔离</span>
        </div>
        <div id="topo-mount"></div>
      </div>
    </section>

    <div class="tablist-wrap">
      <div class="tablist" focusgroup="tablist nomemory" role="tablist" aria-label="现实架构分面" id="arch-tablist">
        <button type="button" role="tab" id="tab-topo" aria-selected="true" focusgroupstart>单元、依赖与巨石热点</button>
        <button type="button" role="tab" id="tab-hub">Hub 子系统与运行引擎</button>
        <button type="button" role="tab" id="tab-api">实盘 API 与数据表</button>
        <button type="button" role="tab" id="tab-clients">客户端 4 分区实况</button>
        <button type="button" role="tab" id="tab-debt">人工研判：债务与优化</button>
      </div>
    </div>

    <div role="tabpanel" aria-labelledby="tab-topo" id="panel-topo" tabindex="0">
      <div class="panel-inner" id="mount-topo"></div>
    </div>
    <div role="tabpanel" aria-labelledby="tab-hub" id="panel-hub" hidden="until-found">
      <div class="panel-inner" id="mount-hub"></div>
    </div>
    <div role="tabpanel" aria-labelledby="tab-api" id="panel-api" hidden="until-found">
      <div class="panel-inner" id="mount-api"></div>
    </div>
    <div role="tabpanel" aria-labelledby="tab-clients" id="panel-clients" hidden="until-found">
      <div class="panel-inner" id="mount-clients"></div>
    </div>
    <div role="tabpanel" aria-labelledby="tab-debt" id="panel-debt" hidden="until-found">
      <div class="panel-inner" id="mount-debt"></div>
    </div>
  </div>

  <dialog id="note-dialog" closedby="any" aria-labelledby="note-dialog-title">
    <h1 id="note-dialog-title">记录架构债 / 优化提案</h1>
    <form method="dialog" id="note-form">
      <div class="field">
        <label for="f-title">标题（一句话说清架构问题）</label>
        <input id="f-title" required placeholder="例如：拆解 kb/src/ingest.ts 解析管道">
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="f-sev">优先级</label>
          <select id="f-sev">
            <option value="P0">P0 · 阻塞/高风险</option>
            <option value="P1" selected>P1 · 近期治理</option>
            <option value="P2">P2 · 演进优化</option>
          </select>
        </div>
        <div class="field">
          <label for="f-cat">分类</label>
          <input id="f-cat" value="架构优化" required>
        </div>
      </div>
      <div class="field">
        <label for="f-files">关联真实文件路径（逗号分隔）</label>
        <input id="f-files" placeholder="hub/src/tasks/engine.ts, kb/src/ingest.ts">
      </div>
      <div class="field">
        <label for="f-summary">现状与问题依据</label>
        <textarea id="f-summary" rows="2" required placeholder="实盘观察到的耦合/性能/复杂度问题"></textarea>
      </div>
      <div class="field">
        <label for="f-dir">建议优化方向</label>
        <textarea id="f-dir" rows="2" required placeholder="建议怎么拆、怎么验证不回归"></textarea>
      </div>
      <div class="dialog-foot">
        <button type="submit" value="cancel" class="btn" formnovalidate>取消</button>
        <button type="submit" value="save" class="btn btn-primary" autofocus>保存到工作台</button>
      </div>
    </form>
  </dialog>

  <div class="toast" id="toast" role="status" aria-live="polite"></div>

  <script>
    const DATA = ${embedded};
    const STORAGE_KEY = "ut-living-arch-notes-v1";
    const THEME_KEY = "ut-living-color-scheme";

    const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const fmt = (n) => Number(n || 0).toLocaleString("zh-CN");

    function showToast(msg) {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.classList.add("show");
      clearTimeout(showToast._t);
      showToast._t = setTimeout(() => el.classList.remove("show"), 2200);
    }

    function markStorageError() {
      document.getElementById("storage-banner").classList.add("visible");
    }

    // Two-state color-scheme toggle (modern-web-guidance: dark-mode-toggle)
    function initTheme() {
      const meta = document.querySelector('meta[name="color-scheme"]');
      const btn = document.getElementById("btn-theme");
      const sysDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;
      const currentRendered = () => {
        let saved = null;
        try { saved = localStorage.getItem(THEME_KEY); } catch (_) {}
        if (saved === "light" || saved === "dark") return saved;
        return sysDark() ? "dark" : "light";
      };
      const syncLabel = () => {
        const cur = currentRendered();
        btn.textContent = cur === "dark" ? "切至日间 · 素瓷靛水" : "切至夜间 · 寒山银墨";
      };
      btn.addEventListener("click", () => {
        const target = currentRendered() === "dark" ? "light" : "dark";
        const matchesSys = (target === "dark") === sysDark();
        try {
          if (matchesSys) localStorage.removeItem(THEME_KEY);
          else localStorage.setItem(THEME_KEY, target);
        } catch (_) {
          markStorageError();
        }
        meta.content = matchesSys ? "light dark" : target;
        syncLabel();
      });
      window.addEventListener("storage", (e) => {
        if (e.key !== THEME_KEY) return;
        meta.content = (e.newValue === "light" || e.newValue === "dark") ? e.newValue : "light dark";
        syncLabel();
      });
      syncLabel();
    }

    // Tabs controller (modern-web-guidance: tabs + beforematch)
    const tabs = [...document.querySelectorAll('#arch-tablist [role="tab"]')];
    const panels = tabs.map((t) => document.getElementById(t.id.replace("tab-", "panel-")));
    function selectTab(index, focus = false) {
      tabs.forEach((t, i) => {
        const on = i === index;
        t.setAttribute("aria-selected", String(on));
        t.toggleAttribute("focusgroupstart", on);
        if (on) {
          panels[i].hidden = false;
          panels[i].setAttribute("tabindex", "0");
        } else {
          panels[i].hidden = "until-found";
          panels[i].removeAttribute("tabindex");
        }
      });
      if (focus) tabs[index].focus();
      tabs[index].scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    tabs.forEach((t, i) => {
      t.addEventListener("click", () => selectTab(i));
      t.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight") { e.preventDefault(); selectTab((i + 1) % tabs.length, true); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); selectTab((i - 1 + tabs.length) % tabs.length, true); }
        else if (e.key === "Home") { e.preventDefault(); selectTab(0, true); }
        else if (e.key === "End") { e.preventDefault(); selectTab(tabs.length - 1, true); }
      });
    });
    panels.forEach((p, i) => {
      p.addEventListener("beforematch", () => selectTab(i));
    });

    // Local notes state merged with snapshot notes
    function loadNotes() {
      const base = Array.isArray(DATA.notes) ? DATA.notes : [];
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return base;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return base;
        // Merge by id: keep local overrides & additions, preserve scanner missingFiles
        const byId = new Map(base.map((n) => [n.id, n]));
        const merged = parsed.map((n) => ({ ...n, missingFiles: byId.get(n.id)?.missingFiles ?? [] }));
        for (const b of base) {
          if (!merged.some((m) => m.id === b.id)) merged.push(b);
        }
        return merged;
      } catch (_) {
        markStorageError();
        return base;
      }
    }
    let notes = loadNotes();
    function saveNotes() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
      } catch (_) {
        markStorageError();
      }
    }

    function renderProvenance() {
      const g = DATA.git;
      const t = DATA.totals;
      const el = document.getElementById("provenance");
      const impCls = t.importViolations === 0 ? "ok" : "danger";
      const dirtyChip = g.dirtyCount > 0 ? \`<span class="chip warn">工作树未提交 \${g.dirtyCount} 项</span>\` : \`<span class="chip ok">工作树干净</span>\`;
      const aheadChip = g.aheadOfMain !== null ? \`<span class="chip \${g.aheadOfMain > 0 ? "warn" : "ok"}">领先 origin/main +\${g.aheadOfMain}</span>\` : "";
      el.innerHTML = \`
        <span class="chip accent">分支 \${esc(g.branch)}</span>
        <span class="chip">HEAD \${esc(g.shortSha)}</span>
        \${dirtyChip}
        \${aheadChip}
        <span class="chip \${impCls}">依赖边界 \${t.importViolations === 0 ? "0 违规" : t.importViolations + " 违规"}</span>
        <span>最近提交：\${esc(g.commitSubject)}（\${esc(g.commitDate.slice(0, 16))}）</span>
        <span style="margin-left:auto">扫描时间：\${esc(DATA.generatedAt.replace("T", " ").slice(0, 19))} UTC</span>
      \`;
    }

    function renderKpis() {
      const t = DATA.totals;
      const openNotes = notes.filter((n) => n.status === "open" || n.status === "in_progress").length;
      document.getElementById("kpi-stack").innerHTML = \`
        <div class="kpi">
          <div class="k-label">活跃源码体量（不含冻结 core）</div>
          <div class="k-val">\${fmt(t.activeSrcLines)}</div>
          <div class="k-meta">\${fmt(t.activeSrcFiles)} 个文件 · 冻结 core \${fmt(t.frozenLines)} 行</div>
        </div>
        <div class="kpi">
          <div class="k-label">自动化测试资产</div>
          <div class="k-val">\${fmt(t.testFiles)}</div>
          <div class="k-meta">共 \${fmt(t.testLines)} 行测试代码</div>
        </div>
        <div class="kpi">
          <div class="k-label">实盘接口 / SQLite 表</div>
          <div class="k-val">\${fmt(t.apiRoutes)} / \${fmt(t.sqlTables)}</div>
          <div class="k-meta">Hub \${DATA.tables.filter((x) => x.db === "hub").length} 表 + KB \${DATA.tables.filter((x) => x.db === "kb").length} 表</div>
        </div>
        <div class="kpi">
          <div class="k-label">依赖违规 / 待治架构债</div>
          <div class="k-val" style="color:\${t.importViolations ? "var(--danger)" : "var(--ok)"}">\${t.importViolations} <span style="color:var(--ink-tertiary);font-weight:400">/</span> <span style="color:var(--warn)">\${openNotes}</span></div>
          <div class="k-meta">import-check 实测结果</div>
        </div>
        <div class="kpi span2">
          <div class="k-label">当前最大 3 个单文件热点</div>
          <div class="k-meta" style="margin-top:6px;display:flex;flex-direction:column;gap:4px;color:var(--ink-primary)">
            \${DATA.hotspots.slice(0, 3).map((h) => \`<div class="hot-item"><span class="mono" title="\${esc(h.path)}">\${esc(h.path)}</span><strong>\${fmt(h.lines)} 行</strong></div>\`).join("")}
          </div>
        </div>
      \`;
    }

    function renderTopologySvg() {
      const u = Object.fromEntries(DATA.units.map((x) => [x.name, x]));
      const edge = (a, b) => DATA.edges.find((e) => e.from === a && e.to === b)?.count ?? 0;
      const clientsWeb = DATA.clientSurfaces.filter((c) => c.area.startsWith("web-")).length;
      const clientsDesk = DATA.clientSurfaces.filter((c) => c.area === "desktop").length;
      const runners = DATA.runtime.filter((r) => r.kind === "runner").length;
      const adapters = DATA.runtime.filter((r) => r.kind === "adapter").length;
      const launchds = DATA.runtime.filter((r) => r.kind === "launchd").length;

      document.getElementById("topo-mount").innerHTML = \`
        <svg class="topo-svg" viewBox="0 0 920 310" role="img" aria-label="UnTread 真实代码分层拓扑图">
          <defs>
            <marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 8 5 L 0 9 z" fill="currentColor" opacity="0.55"/>
            </marker>
          </defs>

          <!-- Connectors -->
          <g stroke="currentColor" stroke-width="1.4" opacity="0.45" fill="none">
            <path d="M 248 92 L 308 92" marker-end="url(#arr)"/>
            <path d="M 488 92 L 548 92" marker-end="url(#arr)"/>
            <path d="M 548 168 L 488 168" stroke-dasharray="4 3" marker-end="url(#arr)"/>
            <path d="M 732 146 L 732 178" marker-end="url(#arr)"/>
            <path d="M 775 178 L 775 146" marker-end="url(#arr)"/>
            <path d="M 400 132 L 400 180" stroke-dasharray="3 3" marker-end="url(#arr)"/>
          </g>

          <!-- Clients -->
          <g class="svg-node" data-jump="3">
            <rect x="14" y="20" width="234" height="148" rx="12" fill="var(--bg-subtle)" stroke="var(--accent)" stroke-width="1.4"/>
            <text x="28" y="44" font-size="13" font-weight="700" fill="var(--accent)">clients/ 触点与桌面端</text>
            <text x="28" y="64" font-size="11.5" fill="var(--ink-secondary)">\${fmt(u.clients?.srcFiles)} 文件 · \${fmt(u.clients?.srcLines)} 行 · 测试 \${fmt(u.clients?.testFiles)}</text>
            <text x="28" y="88" font-size="11.5" fill="var(--ink-primary)">• Web 4 分区：对话/办事/回看/自己 (\${clientsWeb})</text>
            <text x="28" y="108" font-size="11.5" fill="var(--ink-primary)">• Electron 桌面端 + 本地 Hub (\${clientsDesk})</text>
            <text x="28" y="128" font-size="11.5" fill="var(--ink-primary)">• Expo 移动端 clients/app/</text>
            <text x="28" y="150" font-size="11" fill="var(--ink-tertiary)">依赖 protocol/ (\${edge("clients", "protocol")} 处 import)</text>
          </g>

          <!-- Protocol & Relay -->
          <g class="svg-node" data-jump="0">
            <rect x="308" y="20" width="180" height="112" rx="12" fill="var(--bg-subtle)" stroke="var(--border-strong)" stroke-width="1.2"/>
            <text x="322" y="44" font-size="13" font-weight="700" fill="var(--ink-primary)">protocol/ 线协议</text>
            <text x="322" y="64" font-size="11.5" fill="var(--ink-secondary)">\${fmt(u.protocol?.srcFiles)} 文件 · \${fmt(u.protocol?.srcLines)} 行</text>
            <text x="322" y="86" font-size="11.5" fill="var(--ink-primary)">Noise 加密 · 帧 · API Schema</text>
            <text x="322" y="106" font-size="11" fill="var(--ok)">零运行态 · 被所有活跃单元引用</text>
          </g>
          <g class="svg-node" data-jump="1">
            <rect x="308" y="180" width="180" height="66" rx="10" fill="var(--bg-subtle)" stroke="var(--border)" stroke-width="1.2"/>
            <text x="322" y="202" font-size="12.5" font-weight="650" fill="var(--ink-primary)">relay/ + launchd</text>
            <text x="322" y="220" font-size="11" fill="var(--ink-secondary)">密文中继 \${fmt(u.relay?.srcLines)} 行 · \${launchds} 个 macOS plist</text>
            <text x="322" y="236" font-size="10.5" fill="var(--ink-tertiary)">仅引用 protocol/envelope.ts</text>
          </g>

          <!-- Hub -->
          <g class="svg-node" data-jump="1">
            <rect x="548" y="20" width="358" height="126" rx="12" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1.5"/>
            <text x="564" y="44" font-size="13.5" font-weight="700" fill="var(--accent)">hub/ 单用户控制面</text>
            <text x="564" y="64" font-size="11.5" fill="var(--ink-secondary)">\${fmt(u.hub?.srcFiles)} 文件 · \${fmt(u.hub?.srcLines)} 行 · 测试 \${fmt(u.hub?.testFiles)} · 依赖 protocol (\${edge("hub", "protocol")})</text>
            <text x="564" y="88" font-size="11.5" fill="var(--ink-primary)">• \${DATA.hubModules.length} 个子系统 · \${runners} 个 Runner 文件（agy acp + pi）</text>
            <text x="564" y="108" font-size="11.5" fill="var(--ink-primary)">• \${fmt(DATA.totals.apiRoutes)} 条实盘 API 路由 · SQLite \${DATA.tables.filter((x) => x.db === "hub").length} 张账本表</text>
            <text x="564" y="128" font-size="11.5" fill="var(--ink-primary)">• 飞书渠道 + L2 审批闸门 + Dream / Reflect / RSI</text>
          </g>

          <!-- Node + KB -->
          <g class="svg-node" data-jump="1">
            <rect x="548" y="178" width="194" height="72" rx="10" fill="var(--bg-subtle)" stroke="var(--ok)" stroke-width="1.2"/>
            <text x="560" y="200" font-size="12.5" font-weight="700" fill="var(--ok)">node/ 执行节点</text>
            <text x="560" y="218" font-size="11" fill="var(--ink-secondary)">\${fmt(u.node?.srcFiles)} 文件 · \${fmt(u.node?.srcLines)} 行</text>
            <text x="560" y="236" font-size="10.2" fill="var(--ink-primary)">\${adapters} 模块 · claude/codex/pi/acp</text>
          </g>
          <g class="svg-node" data-jump="2">
            <rect x="752" y="178" width="154" height="72" rx="10" fill="var(--bg-subtle)" stroke="var(--ok)" stroke-width="1.2"/>
            <text x="764" y="200" font-size="12.5" font-weight="700" fill="var(--ok)">kb/ 联邦知识库</text>
            <text x="764" y="218" font-size="11" fill="var(--ink-secondary)">\${fmt(u.kb?.srcFiles)} 文件 · \${fmt(u.kb?.srcLines)} 行</text>
            <text x="764" y="236" font-size="10.5" fill="var(--ink-primary)">5 原语 · \${DATA.tables.filter((x) => x.db === "kb").length} 表 · MCP</text>
          </g>

          <!-- Frozen core -->
          <g class="svg-node" data-jump="4">
            <rect x="14" y="264" width="892" height="34" rx="8" fill="var(--bg-track)" stroke="var(--border)" stroke-dasharray="5 4"/>
            <text x="28" y="285" font-size="11.5" fill="var(--ink-secondary)">
              FROZEN 历史内核 core/：\${fmt(u.core?.srcFiles)} 源码文件 + \${fmt(u.core?.testFiles)} 测试文件（共 \${fmt(DATA.totals.frozenLines)} 行）· 与新目录零互相引用 · 待 W7 切换后整目录清退
            </text>
          </g>
        </svg>
      \`;
      document.querySelectorAll(".svg-node[data-jump]").forEach((el) => {
        el.addEventListener("click", () => selectTab(Number(el.dataset.jump), true));
      });
    }

    function renderTopoTab() {
      const maxHot = Math.max(1, ...DATA.hotspots.map((h) => h.lines));
      const unitRows = DATA.units.map((u) => {
        const st = u.status === "active" ? '<span class="chip ok">活跃</span>' : u.status === "frozen" ? '<span class="chip warn">冻结待退</span>' : '<span class="chip">工具</span>';
        return \`<tr>
          <th class="mono">\${esc(u.name)}/</th>
          <td data-label="状态">\${st}</td>
          <td data-label="职责">\${esc(u.role)}</td>
          <td data-label="源码文件" class="num">\${fmt(u.srcFiles)}</td>
          <td data-label="源码行数" class="num">\${fmt(u.srcLines)}</td>
          <td data-label="测试文件" class="num">\${fmt(u.testFiles)}</td>
          <td data-label="测试行数" class="num">\${fmt(u.testLines)}</td>
        </tr>\`;
      }).join("");

      const edgeRows = DATA.edges.map((e) => \`<tr>
        <th class="mono">\${esc(e.from)}/</th>
        <td data-label="依赖目标" class="mono">→ \${esc(e.to)}/</td>
        <td data-label="引用边数" class="num">\${fmt(e.count)}</td>
      </tr>\`).join("");

      const hotRows = DATA.hotspots.map((h) => {
        const pct = Math.round((h.lines / maxHot) * 100);
        const cls = h.unit === "core" ? "frozen" : h.lines >= 900 ? "hot" : "";
        return \`<div class="bar-row">
          <div class="mono" title="\${esc(h.path)}">\${esc(h.path)}</div>
          <div class="bar-track"><div class="bar-fill \${cls}" style="width:\${pct}%"></div></div>
          <div class="num">\${fmt(h.lines)} 行</div>
        </div>\`;
      }).join("");

      const violations = DATA.importProblems.length === 0
        ? '<p class="desc" style="color:var(--ok);margin:0">import-check 实测通过：0 条越界依赖。</p>'
        : \`<ul>\${DATA.importProblems.map((p) => \`<li class="mono" style="color:var(--danger)">\${esc(p.file)} → \${esc(p.spec)} (\${esc(p.why)})</li>\`).join("")}</ul>\`;

      document.getElementById("mount-topo").innerHTML = \`
        <div class="card">
          <h3>工作区单元实况</h3>
          <p class="desc">基于真实文件树统计（已剔除 node_modules / dist / stage / 构建产物）。</p>
          <div tabindex="0" role="region" aria-labelledby="cap-units" class="table-wrapper">
            <table>
              <caption id="cap-units" style="position:absolute;clip:rect(0,0,0,0)">工作区单元统计</caption>
              <thead><tr><th>单元</th><th>状态</th><th>真实职责</th><th class="num">源码文件</th><th class="num">源码行数</th><th class="num">测试文件</th><th class="num">测试行数</th></tr></thead>
              <tbody>\${unitRows}</tbody>
            </table>
          </div>
        </div>
        <div class="grid-2">
          <div class="card">
            <h3>跨单元真实依赖边</h3>
            <p class="desc">按源码 import 语句实扫，验证“只依赖 protocol/、互不耦合”原则。</p>
            <div style="margin-bottom:10px">\${violations}</div>
            <div tabindex="0" role="region" aria-labelledby="cap-edges" class="table-wrapper">
              <table>
                <caption id="cap-edges" style="position:absolute;clip:rect(0,0,0,0)">跨单元依赖边</caption>
                <thead><tr><th>源单元</th><th>目标单元</th><th class="num">import 数</th></tr></thead>
                <tbody>\${edgeRows}</tbody>
              </table>
            </div>
          </div>
          <div class="card">
            <h3>巨石文件热点 Top 18（按源码行数）</h3>
            <p class="desc">琥珀色表示超过 900 行的重点拆分候选；灰色为已冻结 core/。</p>
            <div>\${hotRows}</div>
          </div>
        </div>
      \`;
    }

    function renderHubTab() {
      const mods = DATA.hubModules.map((m) => \`
        <div class="mod-card">
          <div class="mod-head">
            <span class="mod-name">hub/src/\${esc(m.name)}</span>
            <span class="chip">\${fmt(m.files)} 文件 · \${fmt(m.lines)} 行</span>
          </div>
          <div class="mod-files">\${m.topFiles.map(esc).join(" · ")}</div>
        </div>
      \`).join("");

      const groupLabels = {
        runner: "主 Agent Runner (hub/src/runner/)",
        adapter: "Node 执行适配器 (node/src/adapters/)",
        channel: "外部渠道 (hub/src/channels/)",
        launchd: "macOS 常驻服务 (deploy/macos/)",
        deploy: "其余部署模板 (deploy/)",
      };
      const runtimeHtml = Object.entries(groupLabels).map(([kind, label]) => {
        const items = DATA.runtime.filter((r) => r.kind === kind);
        return \`<div class="card">
          <h3>\${esc(label)} <span class="tab-count">\${items.length}</span></h3>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px">
            \${items.map((r) => \`<div class="mod-card">
              <div class="mod-head">
                <span class="mono" style="font-weight:600">\${esc(r.name)}</span>
                <span class="chip">\${r.lines ? fmt(r.lines) + " 行" : "模板目录"}</span>
              </div>
              <div class="mod-files">\${esc(r.path)}\${r.exports.length ? " · 导出: " + r.exports.map(esc).join(", ") : ""}</div>
            </div>\`).join("")}
          </div>
        </div>\`;
      }).join("");

      document.getElementById("mount-hub").innerHTML = \`
        <div class="card">
          <h3>Hub 子系统分布（\${DATA.hubModules.length} 组）</h3>
          <p class="desc">直接扫描 hub/src/ 子目录真实体量与核心文件。</p>
          <div class="grid-3">\${mods}</div>
        </div>
        <div class="grid-2">\${runtimeHtml}</div>
      \`;
    }

    function renderApiTab() {
      const domains = ["全部", ...new Set(DATA.routes.map((r) => r.domain))];
      const tableDomains = new Map();
      for (const tb of DATA.tables) {
        if (!tableDomains.has(tb.domain)) tableDomains.set(tb.domain, []);
        tableDomains.get(tb.domain).push(tb);
      }

      document.getElementById("mount-api").innerHTML = \`
        <div class="card">
          <h3>实盘 API 路由清单（共 \${fmt(DATA.routes.length)} 条）</h3>
          <p class="desc">直接解析 hub/src/api/、hub/src/tasks/node-api.ts 与 node/src/ 中的真实路由注册表。</p>
          <div class="filter-bar">
            <input type="search" class="input" id="api-search" placeholder="搜索路径或文件名，如 /kb-query /approvals ...">
            <select class="btn" id="api-domain">\${domains.map((d) => \`<option value="\${esc(d)}">\${esc(d)}</option>\`).join("")}</select>
            <select class="btn" id="api-method">
              <option value="ALL">全部方法</option>
              <option value="GET">GET</option>
              <option value="POST">POST</option>
              <option value="PUT">PUT</option>
              <option value="PATCH">PATCH</option>
              <option value="DELETE">DELETE</option>
            </select>
            <span class="chip" id="api-count"></span>
          </div>
          <div tabindex="0" role="region" aria-labelledby="cap-routes" class="table-wrapper">
            <table>
              <caption id="cap-routes" style="position:absolute;clip:rect(0,0,0,0)">实盘 API 路由</caption>
              <thead><tr><th>方法</th><th>路径</th><th>归属域</th><th>真实源码位置</th></tr></thead>
              <tbody id="api-tbody"></tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <h3>SQLite 真实数据表（共 \${fmt(DATA.tables.length)} 张）</h3>
          <p class="desc">直接解析 hub/src/db/v1.sql 与 kb/src/db.ts 中的 CREATE TABLE 语句。</p>
          <div class="acc-group">
            \${[...tableDomains.entries()].map(([dom, list], idx) => \`
              <details class="acc"\${idx === 0 ? " open" : ""}>
                <summary>\${esc(dom)} <span class="tab-count">\${list.length} 张表</span></summary>
                <div class="acc-body">
                  <div class="grid-3">
                    \${list.map((t) => \`<div class="mod-card">
                      <div class="mod-head">
                        <span class="mono" style="font-weight:650">\${esc(t.name)}</span>
                        <span class="chip">\${t.columns} 列</span>
                      </div>
                      <div class="mod-files">\${esc(t.file)}:\${t.line} · \${t.db === "kb" ? "KB DB" : "Hub DB"}</div>
                    </div>\`).join("")}
                  </div>
                </div>
              </details>
            \`).join("")}
          </div>
        </div>
      \`;

      const qEl = document.getElementById("api-search");
      const dEl = document.getElementById("api-domain");
      const mEl = document.getElementById("api-method");
      const tbEl = document.getElementById("api-tbody");
      const cntEl = document.getElementById("api-count");
      const updateRoutes = () => {
        const q = qEl.value.trim().toLowerCase();
        const dom = dEl.value;
        const met = mEl.value;
        const filtered = DATA.routes.filter((r) => {
          if (dom !== "全部" && r.domain !== dom) return false;
          if (met !== "ALL" && r.method !== met) return false;
          if (q && !r.path.toLowerCase().includes(q) && !r.file.toLowerCase().includes(q) && !r.domain.toLowerCase().includes(q)) return false;
          return true;
        });
        cntEl.textContent = \`显示 \${filtered.length} / \${DATA.routes.length}\`;
        tbEl.innerHTML = filtered.map((r) => \`<tr>
          <th><span class="method m-\${esc(r.method)}">\${esc(r.method)}</span></th>
          <td data-label="路径" class="mono" title="\${esc(r.rawPath)}">\${esc(r.path)}</td>
          <td data-label="归属域">\${esc(r.domain)}</td>
          <td data-label="源码" class="mono">\${esc(r.file)}:\${r.line}</td>
        </tr>\`).join("");
      };
      qEl.addEventListener("input", updateRoutes);
      dEl.addEventListener("change", updateRoutes);
      mEl.addEventListener("change", updateRoutes);
      updateRoutes();
    }

    function renderClientsTab() {
      const areas = [
        ["web-view", "桌面/Web 视图与设置页 (clients/web/src/views/)"],
        ["web-shell", "工作台骨架 (clients/web/src/shell/)"],
        ["web-component", "核心交互组件 (clients/web/src/components/)"],
        ["desktop", "Electron 壳与本地 Hub 托管 (clients/desktop/)"],
        ["app", "移动端核心模块 ≥80 行 (clients/app/src/)"],
      ];
      document.getElementById("mount-clients").innerHTML = areas.map(([key, title]) => {
        const list = DATA.clientSurfaces.filter((c) => c.area === key);
        return \`<div class="card">
          <h3>\${esc(title)} <span class="tab-count">\${list.length}</span></h3>
          <div tabindex="0" role="region" aria-labelledby="cap-\${key}" class="table-wrapper" style="margin-top:10px">
            <table>
              <caption id="cap-\${key}" style="position:absolute;clip:rect(0,0,0,0)">\${esc(title)}</caption>
              <thead><tr><th>模块</th><th>真实路径</th><th class="num">行数</th><th>主要导出符号</th></tr></thead>
              <tbody>
                \${list.map((c) => \`<tr>
                  <th class="mono">\${esc(c.name)}</th>
                  <td data-label="路径" class="mono">\${esc(c.path)}</td>
                  <td data-label="行数" class="num">\${fmt(c.lines)}</td>
                  <td data-label="导出" class="mono">\${c.exports.length ? c.exports.map(esc).join(", ") : "—"}</td>
                </tr>\`).join("")}
              </tbody>
            </table>
          </div>
        </div>\`;
      }).join("");
    }

    function buildIssueCommand(n) {
      const title = \`[arch] \${n.id}: \${n.title}\`;
      const body = [
        \`## 背景与实盘依据（\${DATA.git.branch}@\${DATA.git.shortSha}）\`,
        n.summary,
        "",
        "## 涉及文件",
        ...(n.files || []).map((f) => \`- \\\`\${f}\\\`\`),
        "",
        "## 优化方向",
        n.direction,
        "",
        "## 验收标准",
        "- [ ] 独立 worktree 实现，不破环 protocol/import-check/leak-guard",
        "- [ ] 合并后重跑 scripts/arch-scan.ts 与 scripts/stories-check.ts",
      ].join("\\n");
      const sq = (s) => "'" + s.replace(/'/g, "'\\\\''") + "'";
      return \`gh issue create --title \${sq(title)} --label arch-debt --body \${sq(body)}\`;
    }

    function renderDebtTab() {
      const tabBtn = document.getElementById("tab-debt");
      const openCount = notes.filter((n) => n.status === "open" || n.status === "in_progress").length;
      tabBtn.innerHTML = \`人工研判：债务与优化 <span class="tab-count">\${openCount}</span>\`;

      const cards = notes.map((n, idx) => {
        const missing = (n.missingFiles || []).length
          ? \`<span class="chip danger">路径失效：\${n.missingFiles.map(esc).join(", ")}</span>\`
          : "";
        return \`<article class="note-card sev-\${esc(n.severity)}">
          <div class="note-head">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="chip \${n.severity === "P0" ? "danger" : n.severity === "P1" ? "warn" : "accent"}">\${esc(n.severity)}</span>
              <span class="mono" style="color:var(--ink-secondary)">\${esc(n.id)}</span>
              <span class="note-title">\${esc(n.title)}</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px">
              <span class="chip">\${esc(n.category)}</span>
              <select class="btn btn-sm note-status" data-idx="\${idx}" aria-label="状态">
                <option value="open"\${n.status === "open" ? " selected" : ""}>待治理</option>
                <option value="in_progress"\${n.status === "in_progress" ? " selected" : ""}>处理中</option>
                <option value="done"\${n.status === "done" ? " selected" : ""}>已解决</option>
                <option value="wontfix"\${n.status === "wontfix" ? " selected" : ""}>暂不做</option>
              </select>
            </div>
          </div>
          <div style="font-size:13px;color:var(--ink-primary)">\${esc(n.summary)}</div>
          <div style="font-size:12.5px;color:var(--ink-secondary)"><strong>优化方向：</strong>\${esc(n.direction)}</div>
          <div class="note-files">
            \${(n.files || []).map((f) => \`<span class="chip">\${esc(f)}</span>\`).join("")}
            \${missing}
          </div>
          <div class="note-actions">
            <button type="button" class="btn btn-sm copy-issue" data-idx="\${idx}">复制 gh issue create 命令</button>
          </div>
        </article>\`;
      }).join("");

      document.getElementById("mount-debt").innerHTML = \`
        <div class="card">
          <h3>人工研判台账（与客观代码扫描严格隔离）</h3>
          <p class="desc">改动自动保存在浏览器 localStorage；随时点右上角「导出 arch-notes.json」回写到 <code>.ut-work/living/arch-notes.json</code>。</p>
          <div style="display:flex;flex-direction:column;gap:12px">\${cards || '<p class="desc">暂无记录。</p>'}</div>
        </div>
      \`;

      document.querySelectorAll(".note-status").forEach((sel) => {
        sel.addEventListener("change", () => {
          const i = Number(sel.dataset.idx);
          notes[i].status = sel.value;
          saveNotes();
          renderKpis();
          renderDebtTab();
          showToast(\`已更新 \${notes[i].id} 状态\`);
        });
      });
      document.querySelectorAll(".copy-issue").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const cmd = buildIssueCommand(notes[Number(btn.dataset.idx)]);
          try {
            await navigator.clipboard.writeText(cmd);
            showToast("已复制 gh issue create 命令");
          } catch (_) {
            prompt("请复制以下命令：", cmd);
          }
        });
      });
    }

    // Native <dialog> + Safari closedby="any" fallback (modern-web-guidance: dialog)
    function initDialog() {
      const dlg = document.getElementById("note-dialog");
      const form = document.getElementById("note-form");
      document.getElementById("btn-add-note").addEventListener("click", () => {
        form.reset();
        dlg.showModal();
      });
      dlg.addEventListener("close", () => {
        const val = dlg.returnValue;
        dlg.returnValue = "";
        if (val !== "save") return;
        const nextNum = String(notes.length + 1).padStart(2, "0");
        const files = document.getElementById("f-files").value.split(",").map((s) => s.trim()).filter(Boolean);
        notes.unshift({
          id: \`ARCH-\${nextNum}\`,
          severity: document.getElementById("f-sev").value,
          category: document.getElementById("f-cat").value.trim() || "架构优化",
          status: "open",
          title: document.getElementById("f-title").value.trim(),
          summary: document.getElementById("f-summary").value.trim(),
          files,
          direction: document.getElementById("f-dir").value.trim(),
          issue: "",
          missingFiles: [],
        });
        saveNotes();
        renderKpis();
        renderDebtTab();
        selectTab(4);
        showToast("已新增架构债并保存至 localStorage");
      });
      if (!("closedBy" in HTMLDialogElement.prototype)) {
        const outside = (e) => {
          const r = dlg.getBoundingClientRect();
          return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        };
        let downOut = false;
        dlg.addEventListener("pointerdown", (e) => { downOut = outside(e); });
        dlg.addEventListener("pointerup", (e) => { if (downOut && outside(e)) dlg.close(); });
      }
    }

    document.getElementById("btn-export-notes").addEventListener("click", () => {
      const payload = {
        version: 1,
        updatedAt: new Date().toISOString().slice(0, 10),
        notes: notes.map(({ missingFiles, ...rest }) => rest),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2) + "\\n"], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "arch-notes.json";
      a.click();
      URL.revokeObjectURL(a.href);
      showToast("已导出 arch-notes.json");
    });

    initTheme();
    initDialog();
    renderProvenance();
    renderKpis();
    renderTopologySvg();
    renderTopoTab();
    renderHubTab();
    renderApiTab();
    renderClientsTab();
    renderDebtTab();
  </script>
</body>
</html>
`;
}
