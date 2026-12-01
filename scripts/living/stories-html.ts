// Self-contained single-file HTML renderer for UnTread User Stories & Tone Workbench (Pin 2).
// Visual tokens match docs/brand/VISUAL-SPEC.md (P3 素瓷靛水 / 深色 B 寒山银墨).

import type { StoriesReport } from "../stories-check.ts";

function serializeForScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

export function renderStoriesHtml(report: StoriesReport): string {
  const embedded = serializeForScript(report);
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
  <title>UnTread 用户故事与调性工作台 · ${report.git.branch}@${report.git.shortSha}</title>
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
      margin: 0; padding: 0;
      background: var(--bg-page); color: var(--ink-primary);
      font-family: var(--font-sans); font-size: 14px; line-height: 1.55;
      -webkit-font-smoothing: antialiased;
    }

    .shell { max-width: 1380px; margin: 0 auto; padding: 20px 24px 64px; }

    .topbar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 12px; padding-bottom: 16px; border-bottom: 1px solid var(--border); margin-bottom: 16px;
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .brand-mark {
      width: 36px; height: 36px; border-radius: 10px;
      background: var(--ok); color: var(--accent-ink);
      display: grid; place-items: center; font-weight: 700; font-size: 13px; flex-shrink: 0;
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
      display: none; margin-bottom: 14px; padding: 10px 14px;
      border-radius: var(--r-inset); border: 1px solid var(--danger);
      background: var(--danger-soft); color: var(--danger); font-size: 13px; font-weight: 500;
    }
    .storage-banner.visible { display: block; }

    .chip {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 2px 8px; border-radius: var(--r-badge);
      background: var(--bg-subtle); color: var(--ink-primary);
      font-family: var(--font-mono); font-size: 11.5px; font-variant-numeric: tabular-nums;
    }
    .chip.ok { background: var(--ok-soft); color: var(--ok); }
    .chip.warn { background: var(--warn-soft); color: var(--warn); }
    .chip.danger { background: var(--danger-soft); color: var(--danger); }
    .chip.accent { background: var(--accent-soft); color: var(--accent); }
    .chip.clickable { cursor: pointer; border: 1px solid transparent; }
    .chip.clickable:hover { border-color: var(--border-strong); }

    /* Hero: KPIs + Surface coverage */
    .hero-grid {
      display: grid; grid-template-columns: 360px 1fr; gap: 16px; margin-bottom: 16px;
    }
    @media (max-width: 1020px) { .hero-grid { grid-template-columns: 1fr; } }

    .kpi-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .kpi {
      background: var(--bg-surface); border: 1px solid var(--border);
      border-radius: var(--r-card); padding: 13px 14px;
      box-shadow: var(--shadow), var(--specular);
    }
    .kpi .k-label { font-size: 11.5px; color: var(--ink-secondary); }
    .kpi .k-val { font-size: 23px; font-weight: 700; font-variant-numeric: tabular-nums; margin: 2px 0; }
    .kpi .k-meta { font-size: 11.5px; color: var(--ink-tertiary); }

    .cov-card {
      background: var(--bg-surface); border: 1px solid var(--border);
      border-radius: var(--r-shell); padding: 15px 18px;
      box-shadow: var(--shadow), var(--specular);
      display: flex; flex-direction: column; gap: 10px;
    }
    .cov-card h2 { margin: 0; font-size: 14.5px; font-weight: 650; }
    .cov-row {
      display: grid; grid-template-columns: 92px 1fr 150px; align-items: center; gap: 10px;
      font-size: 12.5px;
    }
    .cov-bar {
      height: 10px; background: var(--bg-track); border-radius: 99px;
      overflow: hidden; display: flex;
    }
    .seg-v { background: var(--ok); }
    .seg-p { background: var(--warn); }
    .seg-g { background: var(--danger); opacity: 0.78; }
    .seg-i { background: var(--ink-tertiary); opacity: 0.5; }
    .legend { display: flex; flex-wrap: wrap; gap: 12px; font-size: 11.5px; color: var(--ink-secondary); margin-top: 2px; }
    .dot { display: inline-block; width: 8px; height: 8px; border-radius: 99px; margin-right: 4px; vertical-align: middle; }

    /* Vision anchor accordion */
    details.vision-acc {
      border: 1px solid var(--border); border-radius: var(--r-card);
      background: var(--bg-surface); box-shadow: var(--shadow), var(--specular);
      margin-bottom: 18px; overflow: hidden;
    }
    details.vision-acc > summary {
      list-style: none; display: flex; align-items: center; gap: 8px;
      padding: 11px 16px; cursor: pointer; font-weight: 650; font-size: 13.5px;
      background: var(--bg-subtle);
    }
    details.vision-acc > summary::-webkit-details-marker { display: none; }
    details.vision-acc > summary::before {
      content: ""; inline-size: 0.65em; block-size: 0.65em; flex-shrink: 0;
      border-right: 2px solid currentColor; border-bottom: 2px solid currentColor;
      transform: rotate(-45deg); transition: transform 0.18s;
    }
    details.vision-acc[open] > summary::before { transform: rotate(45deg); }
    details.vision-acc::details-content { interpolate-size: allow-keywords; overflow: clip; contain: layout; }
    details.vision-acc:not([open])::details-content { block-size: 0; }
    @media (prefers-reduced-motion: no-preference) {
      details.vision-acc::details-content {
        transition: block-size 0.24s ease, content-visibility 0.24s ease;
        transition-behavior: allow-discrete;
      }
    }
    .vision-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
      gap: 10px; padding: 14px 16px;
    }
    .vision-item {
      background: var(--bg-page); border: 1px solid var(--border);
      border-radius: var(--r-inset); padding: 10px 12px; font-size: 12.5px;
    }
    .vision-item strong { display: block; color: var(--accent); margin-bottom: 4px; font-size: 13px; }

    /* Surface Tabs */
    .tablist-wrap { border-bottom: 1px solid var(--border); margin-bottom: 14px; }
    .tablist { display: flex; overflow-x: auto; gap: 4px; scrollbar-width: none; }
    .tablist::-webkit-scrollbar { display: none; }
    .tablist [role="tab"] {
      position: relative; flex: none; border: none; background: transparent;
      padding: 10px 14px 11px; font-size: 13.5px; font-weight: 500;
      color: var(--ink-secondary); cursor: pointer; white-space: nowrap;
    }
    .tablist [role="tab"]:hover { color: var(--ink-primary); }
    .tablist [role="tab"][aria-selected="true"] { color: var(--accent); }
    .tablist [role="tab"][aria-selected="true"]::after {
      content: ""; position: absolute; inset: auto 8px 0;
      border-block-end: 3px solid var(--accent); border-radius: 3px 3px 0 0;
    }
    .tab-count {
      display: inline-block; margin-left: 5px; padding: 0 6px; border-radius: 99px;
      background: var(--bg-subtle); color: var(--ink-secondary);
      font-size: 11px; font-family: var(--font-mono); font-variant-numeric: tabular-nums;
    }

    /* Filter toolbar */
    .filter-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 16px; }
    .input {
      padding: 6px 10px; border-radius: var(--r-inset);
      border: 1px solid var(--border); background: var(--bg-surface);
      font-size: 13px; min-width: 240px; flex: 1; max-width: 380px;
    }
    .input:focus { outline: 2px solid var(--accent); outline-offset: -1px; }

    /* Story Cards */
    .story-list { display: flex; flex-direction: column; gap: 14px; }
    .story-card {
      background: var(--bg-surface); border: 1px solid var(--border);
      border-radius: var(--r-shell); padding: 16px 18px;
      box-shadow: var(--shadow), var(--specular);
      display: flex; flex-direction: column; gap: 12px;
    }
    .story-card.health-broken { border-left: 4px solid var(--danger); }
    .story-card.health-drifted { border-left: 4px solid var(--warn); }
    .story-card.health-fresh { border-left: 4px solid var(--ok); }
    .story-card.health-unmapped { border-left: 4px solid var(--ink-tertiary); }

    .story-head {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
    }
    .story-id { font-family: var(--font-mono); font-weight: 700; color: var(--accent); font-size: 13px; }
    .story-title { font-size: 15px; font-weight: 650; }

    .story-body {
      display: grid; grid-template-columns: 1.35fr 1fr; gap: 14px;
    }
    @media (max-width: 860px) { .story-body { grid-template-columns: 1fr; } }
    .box {
      background: var(--bg-subtle); border-radius: var(--r-inset); padding: 11px 13px; font-size: 13px;
    }
    .box.tone { border-left: 3px solid var(--accent); }
    .box-label { font-size: 11.5px; font-weight: 650; color: var(--ink-secondary); margin-bottom: 4px; }
    .box p { margin: 0 0 6px; }
    .box p:last-child { margin-bottom: 0; }

    .refs-wrap { display: flex; flex-direction: column; gap: 6px; }
    .refs-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; }
    .refs-label { font-size: 11.5px; color: var(--ink-secondary); font-weight: 600; min-width: 62px; }

    .feedback-row {
      display: grid; grid-template-columns: 1fr auto; gap: 10px; align-items: end;
      padding-top: 8px; border-top: 1px dashed var(--border);
    }
    @media (max-width: 720px) { .feedback-row { grid-template-columns: 1fr; } }
    .fb-input {
      width: 100%; padding: 7px 10px; border-radius: var(--r-inset);
      border: 1px solid var(--border); background: var(--bg-page);
      font-size: 12.5px; resize: vertical; min-height: 38px;
    }
    .fb-input:focus { outline: 2px solid var(--accent); outline-offset: -1px; }

    /* Native modal dialog */
    dialog {
      border: 1px solid var(--border-strong); border-radius: var(--r-shell);
      background: var(--bg-surface); color: var(--ink-primary);
      padding: 20px 22px; max-width: 600px; width: calc(100vw - 32px);
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.28);
    }
    dialog:modal { overscroll-behavior: contain; }
    dialog::backdrop {
      background: rgba(10, 16, 22, 0.45); backdrop-filter: blur(2px);
      overflow: hidden; overscroll-behavior: contain;
    }
    dialog h1 { margin: 0 0 12px; font-size: 16px; }
    .field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
    .field label { font-size: 12px; font-weight: 600; color: var(--ink-secondary); }
    .field input, .field select, .field textarea {
      padding: 7px 10px; border-radius: var(--r-inset);
      border: 1px solid var(--border-strong); background: var(--bg-page);
    }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .dialog-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }

    .toast {
      position: fixed; right: 20px; bottom: 20px;
      padding: 9px 14px; border-radius: var(--r-inset);
      background: var(--ink-primary); color: var(--bg-page);
      font-size: 12.5px; font-weight: 500;
      opacity: 0; pointer-events: none; transition: opacity 0.18s; z-index: 99;
    }
    .toast.show { opacity: 1; }
  </style>
</head>
<body>
  <div class="shell">
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">US</div>
        <div>
          <h1>UnTread 用户故事与调性工作台</h1>
          <div class="sub">Pin 2 · 守愿景、定分寸、确保每条体验映射回真实代码 · <code>scripts/stories-check.ts</code> 机械校验</div>
        </div>
      </div>
      <div class="topbar-actions">
        <button type="button" class="btn" id="btn-theme">切换深/浅色</button>
        <button type="button" class="btn" id="btn-export">导出 stories.json</button>
        <button type="button" class="btn btn-primary" id="btn-add">+ 新增用户故事</button>
      </div>
    </header>

    <div id="storage-banner" class="storage-banner" role="alert">
      本地存储（localStorage）写入失败，你的批注和状态修改仅保留在当前页面；请及时点右上角「导出 stories.json」保存。
    </div>

    <section class="hero-grid" aria-label="故事覆盖与代码映射健康度">
      <div class="kpi-grid" id="kpi-grid"></div>
      <div class="cov-card">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap">
          <h2>4 分区与系统故事覆盖实况</h2>
          <span class="chip" id="git-stamp"></span>
        </div>
        <div id="cov-rows" style="display:flex;flex-direction:column;gap:8px"></div>
        <div class="legend">
          <span><i class="dot" style="background:var(--ok)"></i>已验证闭环</span>
          <span><i class="dot" style="background:var(--warn)"></i>部分实现/待实测手感</span>
          <span><i class="dot" style="background:var(--danger);opacity:.78"></i>明确缺口</span>
          <span><i class="dot" style="background:var(--ink-tertiary);opacity:.5"></i>构想中</span>
        </div>
      </div>
    </section>

    <details class="vision-acc" open>
      <summary>UnTread 愿景与调性铁律（每条故事与 Issue 立项必过红线）</summary>
      <div class="vision-grid" id="vision-grid"></div>
    </details>

    <div class="tablist-wrap">
      <div class="tablist" focusgroup="tablist nomemory" role="tablist" aria-label="按界面分区筛选故事" id="surface-tablist"></div>
    </div>

    <div class="filter-bar">
      <input type="search" class="input" id="f-search" placeholder="搜场景、期望响应、调性关键词或代码文件名...">
      <select class="btn" id="f-status" aria-label="按实现状态筛选">
        <option value="ALL">全部状态</option>
        <option value="verified">已验证</option>
        <option value="partial">部分实现</option>
        <option value="gap">缺口</option>
        <option value="idea">构想</option>
      </select>
      <select class="btn" id="f-health" aria-label="按代码映射健康度筛选">
        <option value="ALL">全部映射状态</option>
        <option value="fresh">代码一致</option>
        <option value="drifted">代码已变 · 待复核</option>
        <option value="broken">映射断裂</option>
        <option value="unmapped">未绑定代码</option>
      </select>
      <span class="chip" id="filter-count"></span>
    </div>

    <div class="story-list" id="story-list"></div>
  </div>

  <dialog id="story-dialog" closedby="any" aria-labelledby="story-dialog-title">
    <h1 id="story-dialog-title">新增用户故事</h1>
    <form method="dialog" id="story-form">
      <div class="field">
        <label for="s-title">故事标题</label>
        <input id="s-title" required placeholder="例如：深夜收到非紧急群消息时自动压入明早留意">
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="s-surface">所属界面分区</label>
          <select id="s-surface">
            <option value="对话">对话</option>
            <option value="办事">办事</option>
            <option value="回看">回看</option>
            <option value="自己">自己</option>
            <option value="系统与渠道">系统与渠道</option>
          </select>
        </div>
        <div class="field">
          <label for="s-ring">五环 / 分寸归属</label>
          <select id="s-ring">
            <option value="办">办</option>
            <option value="读">读</option>
            <option value="参">参</option>
            <option value="觉">觉</option>
            <option value="改">改</option>
            <option value="分寸">分寸</option>
            <option value="底座">底座</option>
          </select>
        </div>
      </div>
      <div class="field">
        <label for="s-scenario">真实场景（当我……时）</label>
        <textarea id="s-scenario" rows="2" required></textarea>
      </div>
      <div class="field">
        <label for="s-expected">期望 UT 如何响应和帮我</label>
        <textarea id="s-expected" rows="2" required></textarea>
      </div>
      <div class="field">
        <label for="s-tone">调性与分寸守则（对应哪条愿景红线）</label>
        <textarea id="s-tone" rows="2" required></textarea>
      </div>
      <div class="field">
        <label for="s-files">关联代码文件路径（逗号分隔，可留空作为 gap 立项）</label>
        <input id="s-files" placeholder="hub/src/ledgers/morning.ts, clients/web/src/views/ChatView.tsx">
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
    const STORAGE_KEY = "ut-living-stories-overrides-v1";
    const THEME_KEY = "ut-living-color-scheme";
    const SURFACES = ["全部", "对话", "办事", "回看", "自己", "系统与渠道"];

    const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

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
        btn.textContent = currentRendered() === "dark" ? "切至日间 · 素瓷靛水" : "切至夜间 · 寒山银墨";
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

    function loadState() {
      const base = DATA.stories.map((s) => ({ ...s }));
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return base;
        const ov = JSON.parse(raw);
        if (ov && typeof ov === "object") {
          for (const s of base) {
            if (ov.edits && ov.edits[s.id]) {
              if (typeof ov.edits[s.id].feedback === "string") s.feedback = ov.edits[s.id].feedback;
              if (typeof ov.edits[s.id].status === "string") s.status = ov.edits[s.id].status;
            }
          }
          if (Array.isArray(ov.added)) {
            for (const a of ov.added) {
              if (!base.some((x) => x.id === a.id)) base.unshift(a);
            }
          }
        }
      } catch (_) {
        markStorageError();
      }
      return base;
    }

    let stories = loadState();
    let activeSurface = "全部";

    function persistState() {
      const baseIds = new Set(DATA.stories.map((s) => s.id));
      const edits = {};
      const added = [];
      for (const s of stories) {
        if (baseIds.has(s.id)) {
          edits[s.id] = { feedback: s.feedback, status: s.status };
        } else {
          added.push(s);
        }
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ edits, added }));
      } catch (_) {
        markStorageError();
      }
    }

    function renderHero() {
      const cnt = (fn) => stories.filter(fn).length;
      const verified = cnt((s) => s.status === "verified");
      const partial = cnt((s) => s.status === "partial");
      const gap = cnt((s) => s.status === "gap" || s.status === "idea");
      const broken = cnt((s) => s.health === "broken");
      const drifted = cnt((s) => s.health === "drifted");
      const fresh = cnt((s) => s.health === "fresh");
      const withFb = cnt((s) => (s.feedback || "").trim().length > 0);

      document.getElementById("git-stamp").textContent = \`校验基线 \${DATA.git.branch}@\${DATA.git.shortSha}\`;
      document.getElementById("kpi-grid").innerHTML = \`
        <div class="kpi">
          <div class="k-label">故事总数 / 已闭环</div>
          <div class="k-val">\${stories.length} <span style="color:var(--ink-tertiary);font-weight:400">/</span> <span style="color:var(--ok)">\${verified}</span></div>
          <div class="k-meta">部分实现 \${partial} · 缺口/构想 \${gap}</div>
        </div>
        <div class="kpi">
          <div class="k-label">代码映射健康度</div>
          <div class="k-val" style="color:\${broken ? "var(--danger)" : drifted ? "var(--warn)" : "var(--ok)"}">\${fresh} 鲜</div>
          <div class="k-meta">待复核 \${drifted} · 断裂 \${broken}</div>
        </div>
        <div class="kpi">
          <div class="k-label">带体验批注故事</div>
          <div class="k-val">\${withFb}</div>
          <div class="k-meta">批注自动存 localStorage</div>
        </div>
        <div class="kpi">
          <div class="k-label">愿景守门锚点</div>
          <div class="k-val">\${DATA.visionAnchors.length}</div>
          <div class="k-meta">立项与合入双卡口</div>
        </div>
      \`;

      const surfaceList = SURFACES.slice(1);
      document.getElementById("cov-rows").innerHTML = surfaceList.map((sf) => {
        const list = stories.filter((s) => s.surface === sf);
        const n = Math.max(1, list.length);
        const v = list.filter((s) => s.status === "verified").length;
        const p = list.filter((s) => s.status === "partial").length;
        const g = list.filter((s) => s.status === "gap").length;
        const id = list.filter((s) => s.status === "idea").length;
        return \`<div class="cov-row">
          <strong>\${esc(sf)}</strong>
          <div class="cov-bar" title="已验证 \${v} / 部分 \${p} / 缺口 \${g} / 构想 \${id}">
            <div class="seg-v" style="width:\${(v / n) * 100}%"></div>
            <div class="seg-p" style="width:\${(p / n) * 100}%"></div>
            <div class="seg-g" style="width:\${(g / n) * 100}%"></div>
            <div class="seg-i" style="width:\${(id / n) * 100}%"></div>
          </div>
          <span style="color:var(--ink-secondary);font-family:var(--font-mono);font-size:11.5px;text-align:right">\${v} 闭环 · \${p} 半 · \${g + id} 缺</span>
        </div>\`;
      }).join("");
    }

    function renderVision() {
      document.getElementById("vision-grid").innerHTML = DATA.visionAnchors.map((v) => \`
        <div class="vision-item">
          <strong>\${esc(v.id)} · \${esc(v.title)}</strong>
          <div>\${esc(v.rule)}</div>
        </div>
      \`).join("");
    }

    function renderSurfaceTabs() {
      const mount = document.getElementById("surface-tablist");
      mount.innerHTML = SURFACES.map((sf) => {
        const count = sf === "全部" ? stories.length : stories.filter((s) => s.surface === sf).length;
        const on = sf === activeSurface;
        return \`<button type="button" role="tab" data-sf="\${esc(sf)}" aria-selected="\${on}"\${on ? " focusgroupstart" : ""}>\${esc(sf)}<span class="tab-count">\${count}</span></button>\`;
      }).join("");
      const tabEls = [...mount.querySelectorAll('[role="tab"]')];
      tabEls.forEach((btn, idx) => {
        btn.addEventListener("click", () => {
          activeSurface = btn.dataset.sf;
          renderSurfaceTabs();
          renderStories();
        });
        btn.addEventListener("keydown", (e) => {
          let next = null;
          if (e.key === "ArrowRight") next = (idx + 1) % tabEls.length;
          else if (e.key === "ArrowLeft") next = (idx - 1 + tabEls.length) % tabEls.length;
          else if (e.key === "Home") next = 0;
          else if (e.key === "End") next = tabEls.length - 1;
          if (next !== null) {
            e.preventDefault();
            activeSurface = tabEls[next].dataset.sf;
            renderSurfaceTabs();
            renderStories();
            document.querySelector(\`#surface-tablist [data-sf="\${CSS.escape(activeSurface)}"]\`)?.focus();
          }
        });
      });
    }

    function healthBadge(s) {
      if (s.health === "fresh") return '<span class="chip ok">代码一致</span>';
      if (s.health === "drifted") return \`<span class="chip warn" title="\${esc(s.driftSummary)}">代码已变 · 待复核</span>\`;
      if (s.health === "broken") return \`<span class="chip danger" title="\${esc(s.driftSummary)}">映射断裂</span>\`;
      return '<span class="chip">待绑定代码</span>';
    }

    function refChip(r) {
      const ok = r.exists && r.symbolFound !== false;
      const cls = !ok ? "danger" : r.commitsSinceVerified > 0 ? "warn" : "ok";
      const loc = r.line ? \`\${r.file}:\${r.line}\` : r.file;
      const sym = r.symbol ? \` · \${r.symbol}\` : "";
      const tip = !r.exists
        ? "文件不存在"
        : r.symbolFound === false
          ? \`文件存在但未找到符号 \${r.symbol}\`
          : r.commitsSinceVerified > 0
            ? \`\${r.note}（自校验后变动 \${r.commitsSinceVerified} 次：\${r.lastCommitSubject}）\`
            : r.note;
      return \`<button type="button" class="chip \${cls} clickable copy-ref" data-loc="\${esc(loc)}" title="\${esc(tip)}">\${esc(loc)}\${esc(sym)}</button>\`;
    }

    function buildStoryIssueCommand(s) {
      const title = \`[story] \${s.id}: \${s.title}\`;
      const body = [
        \`## 用户故事（\${s.id} · \${s.surface} / \${s.ring}环）\`,
        \`**场景**：\${s.scenario}\`,
        \`**期望响应**：\${s.expectedResponse}\`,
        "",
        "## 调性与分寸红线（不可违背）",
        s.toneAndMeasure,
        "",
        "## 当前体验批注 / 改动诉求",
        (s.feedback || "").trim() || "（请补充具体体验问题与期望改动）",
        "",
        "## 关联代码",
        ...(s.codeRefs || []).map((r) => \`- \\\`\${r.file}\\\`\${r.symbol ? \` (\\\${r.symbol})\` : ""} — \${r.note}\`),
        "",
        "## 验收要求",
        "- [ ] 独立 worktree 开发并跑通门禁（typecheck / test / import-check / leak-guard）",
        "- [ ] 合并后由调度官重跑 scripts/stories-check.ts 更新 verifiedSha 并确认映射健康",
      ].join("\\n");
      const sq = (x) => "'" + x.replace(/'/g, "'\\\\''") + "'";
      return \`gh issue create --title \${sq(title)} --label user-story --body \${sq(body)}\`;
    }

    function renderStories() {
      const q = document.getElementById("f-search").value.trim().toLowerCase();
      const st = document.getElementById("f-status").value;
      const hl = document.getElementById("f-health").value;
      const list = stories.filter((s) => {
        if (activeSurface !== "全部" && s.surface !== activeSurface) return false;
        if (st !== "ALL" && s.status !== st) return false;
        if (hl !== "ALL" && s.health !== hl) return false;
        if (q) {
          const hay = [
            s.id, s.title, s.scenario, s.expectedResponse, s.toneAndMeasure, s.feedback,
            ...(s.codeRefs || []).map((r) => \`\${r.file} \${r.symbol || ""} \${r.note}\`),
          ].join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      document.getElementById("filter-count").textContent = \`显示 \${list.length} / \${stories.length}\`;

      document.getElementById("story-list").innerHTML = list.map((s) => {
        const codeHtml = (s.checkedCodeRefs || []).length
          ? s.checkedCodeRefs.map(refChip).join("")
          : '<span class="chip">尚未绑定实现代码</span>';
        const testHtml = (s.checkedTestRefs || []).length
          ? s.checkedTestRefs.map(refChip).join("")
          : '<span class="chip warn">暂无关联自动化测试</span>';
        const driftNote = s.health === "broken" || s.health === "drifted"
          ? \`<div style="font-size:12px;color:\${s.health === "broken" ? "var(--danger)" : "var(--warn)"}">\${esc(s.driftSummary)}</div>\`
          : "";
        return \`<article class="story-card health-\${esc(s.health)}">
          <div class="story-head">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="story-id">\${esc(s.id)}</span>
              <span class="chip accent">\${esc(s.surface)}</span>
              <span class="chip">\${esc(s.ring)}环</span>
              <span class="story-title">\${esc(s.title)}</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              \${(s.platforms || []).map((p) => \`<span class="chip">\${esc(p)}</span>\`).join("")}
              \${healthBadge(s)}
              <select class="btn btn-sm st-select" data-id="\${esc(s.id)}" aria-label="实现状态">
                <option value="verified"\${s.status === "verified" ? " selected" : ""}>已验证</option>
                <option value="partial"\${s.status === "partial" ? " selected" : ""}>部分实现</option>
                <option value="gap"\${s.status === "gap" ? " selected" : ""}>明确缺口</option>
                <option value="idea"\${s.status === "idea" ? " selected" : ""}>构想中</option>
              </select>
            </div>
          </div>

          <div class="story-body">
            <div class="box">
              <div class="box-label">真实场景与期望响应</div>
              <p><strong>场景：</strong>\${esc(s.scenario)}</p>
              <p><strong>期望：</strong>\${esc(s.expectedResponse)}</p>
            </div>
            <div class="box tone">
              <div class="box-label">调性与分寸守则</div>
              <p>\${esc(s.toneAndMeasure)}</p>
            </div>
          </div>

          <div class="refs-wrap">
            <div class="refs-row"><span class="refs-label">代码映射</span>\${codeHtml}</div>
            <div class="refs-row"><span class="refs-label">测试映射</span>\${testHtml}</div>
            \${driftNote}
          </div>

          <div class="feedback-row">
            <div>
              <label for="fb-\${esc(s.id)}" style="display:block;font-size:11.5px;color:var(--ink-secondary);margin-bottom:4px;font-weight:600">我的实时体验批注（边用边记，自动保存）</label>
              <textarea id="fb-\${esc(s.id)}" class="fb-input" data-id="\${esc(s.id)}" rows="1" placeholder="写下真实体验哪里别扭、该怎么改，然后直接点右侧复制 Issue 命令...">\${esc(s.feedback || "")}</textarea>
            </div>
            <button type="button" class="btn btn-sm copy-issue" data-id="\${esc(s.id)}">复制 gh issue create 命令</button>
          </div>
        </article>\`;
      }).join("") || '<p style="color:var(--ink-secondary)">没有匹配的用户故事。</p>';

      document.querySelectorAll(".st-select").forEach((el) => {
        el.addEventListener("change", () => {
          const item = stories.find((x) => x.id === el.dataset.id);
          if (!item) return;
          item.status = el.value;
          persistState();
          renderHero();
          showToast(\`已更新 \${item.id} 状态\`);
        });
      });
      document.querySelectorAll(".fb-input").forEach((el) => {
        el.addEventListener("input", () => {
          const item = stories.find((x) => x.id === el.dataset.id);
          if (!item) return;
          item.feedback = el.value;
          persistState();
          renderHero();
        });
      });
      document.querySelectorAll(".copy-ref").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(btn.dataset.loc);
            showToast(\`已复制路径 \${btn.dataset.loc}\`);
          } catch (_) {}
        });
      });
      document.querySelectorAll(".copy-issue").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const item = stories.find((x) => x.id === btn.dataset.id);
          if (!item) return;
          const cmd = buildStoryIssueCommand(item);
          try {
            await navigator.clipboard.writeText(cmd);
            showToast(\`已复制 \${item.id} 的 gh issue create 命令\`);
          } catch (_) {
            prompt("请复制以下命令：", cmd);
          }
        });
      });
    }

    function initDialog() {
      const dlg = document.getElementById("story-dialog");
      const form = document.getElementById("story-form");
      document.getElementById("btn-add").addEventListener("click", () => {
        form.reset();
        dlg.showModal();
      });
      dlg.addEventListener("close", () => {
        const val = dlg.returnValue;
        dlg.returnValue = "";
        if (val !== "save") return;
        const nextNum = String(stories.length + 1).padStart(2, "0");
        const files = document.getElementById("s-files").value.split(",").map((s) => s.trim()).filter(Boolean);
        const codeRefs = files.map((file) => ({ file, note: "新增待校验" }));
        stories.unshift({
          id: \`US-\${nextNum}\`,
          surface: document.getElementById("s-surface").value,
          ring: document.getElementById("s-ring").value,
          title: document.getElementById("s-title").value.trim(),
          scenario: document.getElementById("s-scenario").value.trim(),
          expectedResponse: document.getElementById("s-expected").value.trim(),
          toneAndMeasure: document.getElementById("s-tone").value.trim(),
          status: files.length ? "partial" : "gap",
          platforms: ["desktop"],
          verifiedSha: DATA.git.shortSha,
          codeRefs,
          testRefs: [],
          checkedCodeRefs: codeRefs.map((r) => ({ ...r, exists: true, symbolFound: null, line: null, commitsSinceVerified: 0, lastCommitSubject: "" })),
          checkedTestRefs: [],
          health: files.length ? "fresh" : "unmapped",
          driftSummary: files.length ? "页面新增，导出后运行 stories-check.ts 校验" : "待绑定实现代码",
          feedback: "",
          issue: "",
        });
        persistState();
        renderHero();
        renderSurfaceTabs();
        renderStories();
        showToast("已新增用户故事并保存至 localStorage");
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

    document.getElementById("btn-export").addEventListener("click", () => {
      const cleanStories = stories.map(({ health, checkedCodeRefs, checkedTestRefs, driftSummary, ...rest }) => rest);
      const payload = {
        version: 1,
        updatedAt: new Date().toISOString().slice(0, 10),
        visionAnchors: DATA.visionAnchors,
        stories: cleanStories,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2) + "\\n"], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "stories.json";
      a.click();
      URL.revokeObjectURL(a.href);
      showToast("已导出 stories.json");
    });

    document.getElementById("f-search").addEventListener("input", renderStories);
    document.getElementById("f-status").addEventListener("change", renderStories);
    document.getElementById("f-health").addEventListener("change", renderStories);

    initTheme();
    initDialog();
    renderHero();
    renderVision();
    renderSurfaceTabs();
    renderStories();
  </script>
</body>
</html>
`;
}
