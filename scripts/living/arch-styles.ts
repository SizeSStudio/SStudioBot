// Modular CSS stylesheet for UnTread Reality Architecture Workbench.
// Visual tokens match docs/brand/VISUAL-SPEC.md (P3 素瓷靛水 / 深色 B 寒山银墨).

export const ARCH_STYLES = `
@property --fade-start {
  syntax: "<length>";
  inherits: false;
  initial-value: 0px;
}
@property --fade-end {
  syntax: "<length>";
  inherits: false;
  initial-value: 0px;
}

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
  --border-strong: light-dark(rgba(20, 36, 48, 0.22), rgba(255, 255, 255, 0.20));
  --accent: light-dark(#1b4b6b, #63ace0);
  --accent-soft: light-dark(rgba(27, 75, 107, 0.09), rgba(99, 172, 224, 0.14));
  --accent-ink: light-dark(#f7fafc, #0b1218);
  --ok: light-dark(#246e56, #4da88a);
  --ok-soft: light-dark(rgba(36, 110, 86, 0.10), rgba(77, 168, 138, 0.15));
  --warn: light-dark(#b06520, #dfa05a);
  --warn-soft: light-dark(rgba(176, 101, 32, 0.11), rgba(223, 160, 90, 0.16));
  --danger: light-dark(#b94a48, #d96b68);
  --danger-soft: light-dark(rgba(185, 74, 72, 0.11), rgba(217, 107, 104, 0.16));
  --r-shell: 14px;
  --r-card: 11px;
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
  padding: 16px 24px 64px;
}

/* Compact single-row Topbar (content-first-noise-reduction) */
.topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 12px;
}
.brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
.brand-mark {
  width: 34px; height: 34px; border-radius: 9px;
  background: var(--accent); color: var(--accent-ink);
  display: grid; place-items: center;
  font-weight: 700; font-size: 12.5px; letter-spacing: -0.02em; flex-shrink: 0;
}
.brand-text { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
.brand h1 { margin: 0; font-size: 16.5px; font-weight: 700; letter-spacing: -0.01em; }
.topbar-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.topbar-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }

button, input, select, textarea { font: inherit; color: inherit; }
.btn {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 5px 11px; border-radius: var(--r-inset);
  border: 1px solid var(--border); background: var(--bg-surface);
  font-size: 12.5px; font-weight: 500; cursor: pointer;
  transition: background 0.12s, border-color 0.12s;
}
.btn:hover { background: var(--bg-subtle); border-color: var(--border-strong); }
.btn-primary { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
.btn-primary:hover { opacity: 0.92; background: var(--accent); }
.btn-sm { padding: 3px 8px; font-size: 11.5px; border-radius: var(--r-badge); }

/* Native popover for secondary workbench controls */
.more-popover[popover] {
  border: 1px solid var(--border-strong);
  border-radius: var(--r-card);
  background: var(--bg-surface);
  color: var(--ink-primary);
  padding: 14px 16px;
  width: min(360px, calc(100vw - 24px));
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.22);
}
.more-popover[popover]:is(:popover-open, .\\:popover-open) { display: flex; flex-direction: column; gap: 10px; }
.more-popover h3 { margin: 0; font-size: 13px; color: var(--ink-secondary); }
.popover-meta { display: flex; flex-wrap: wrap; gap: 6px; font-size: 12px; color: var(--ink-secondary); }
.popover-actions { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 6px; border-top: 1px solid var(--border); }

.storage-banner {
  display: none;
  margin-bottom: 12px;
  padding: 9px 13px;
  border-radius: var(--r-inset);
  border: 1px solid var(--danger);
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 12.5px;
  font-weight: 500;
}
.storage-banner.visible { display: block; }

.chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 7px; border-radius: var(--r-badge);
  background: var(--bg-subtle); color: var(--ink-primary);
  font-family: var(--font-mono); font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.chip.ok { background: var(--ok-soft); color: var(--ok); }
.chip.warn { background: var(--warn-soft); color: var(--warn); }
.chip.danger { background: var(--danger-soft); color: var(--danger); }
.chip.accent { background: var(--accent-soft); color: var(--accent); }

/* Primary Tabs (modern-web-guidance: focusgroup + border underline + scroll edge fades) */
.tablist-wrap {
  border-bottom: 1px solid var(--border);
  margin-bottom: 16px;
}
.tablist {
  display: flex;
  overflow-x: auto;
  gap: 2px;
  scrollbar-width: none;
  scroll-snap-type: inline proximity;
  --fade-size: 2.2rem;
  scroll-padding-inline: var(--fade-size);
  mask:
    linear-gradient(black, black) no-clip subtract,
    linear-gradient(to right, black, transparent) 0 0 / var(--fade-start) 100% no-repeat no-clip,
    linear-gradient(to right, transparent, black) 100% 0 / var(--fade-end) 100% no-repeat no-clip;
  animation: reveal-fade-start linear both, hide-fade-end linear both;
  animation-timeline: scroll(self inline);
  animation-range: 0 var(--fade-size), calc(100% - var(--fade-size)) 100%;
}
.tablist::-webkit-scrollbar { display: none; }
@keyframes reveal-fade-start { to { --fade-start: var(--fade-size); } }
@keyframes hide-fade-end { from { --fade-end: var(--fade-size); } }

.tablist [role="tab"] {
  position: relative;
  flex: none;
  scroll-snap-align: start;
  border: none;
  background: transparent;
  padding: 9px 14px 10px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--ink-secondary);
  cursor: pointer;
  white-space: nowrap;
}
.tablist [role="tab"]:hover { color: var(--ink-primary); }
.tablist [role="tab"][aria-selected="true"] { color: var(--accent); }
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

/* Mandatory hidden="until-found" rule: zero box chrome on tabpanel itself */
[role="tabpanel"] { margin: 0; padding: 0; border: none; }
.panel-inner { display: flex; flex-direction: column; gap: 16px; }

/* Cards & Diagram Frames */
.card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--r-card);
  padding: 15px 17px;
  box-shadow: var(--shadow), var(--specular);
}
.card-head {
  display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between;
  gap: 8px; margin-bottom: 12px;
}
.card-head h2 { margin: 0; font-size: 15px; font-weight: 700; letter-spacing: -0.01em; }
.card-head .hint { font-size: 12px; color: var(--ink-secondary); }

.diagram-frame {
  background: var(--bg-page);
  border: 1px solid var(--border);
  border-radius: var(--r-inset);
  padding: 10px;
  overflow-x: auto;
}
.arch-svg { width: 100%; height: auto; display: block; }
.svg-click { cursor: pointer; transition: opacity 0.14s ease; }
.svg-click:hover { opacity: 0.9; }
.svg-click:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.sub-node.is-active .node-rect { stroke: var(--accent) !important; stroke-width: 2.2px !important; }
.sub-edge.is-active { stroke-opacity: 1 !important; stroke-width: 2.4px !important; }
.sub-edge.is-dim { stroke-opacity: 0.15 !important; }
.flow-step-node.is-selected .step-rect { stroke: var(--accent) !important; stroke-width: 2.4px !important; }

/* Overview 6-Subsystem Capability Grid (size-aware container query) */
.sub-grid-wrap { container-type: inline-size; }
.sub-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}
@media (min-width: 720px) { .sub-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (min-width: 1120px) { .sub-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@supports (container-type: inline-size) {
  .sub-grid { grid-template-columns: 1fr; }
  @container (min-width: 640px) { .sub-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @container (min-width: 1040px) { .sub-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
}

.sub-overview-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--r-card);
  padding: 14px 16px;
  box-shadow: var(--shadow), var(--specular);
  display: flex; flex-direction: column; gap: 9px;
  transition: border-color 0.14s, transform 0.14s;
}
.sub-overview-card:hover { border-color: var(--accent); }
.sub-ov-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
.sub-ov-title { font-size: 14.5px; font-weight: 700; margin: 0; }
.sub-ov-sub { font-size: 11.5px; color: var(--ink-secondary); margin-top: 2px; }
.sub-ov-summary { font-size: 12.5px; color: var(--ink-secondary); margin: 0; }
.cap-list {
  margin: 0; padding-left: 16px;
  display: flex; flex-direction: column; gap: 3px;
  font-size: 12px; color: var(--ink-primary);
}
.sub-ov-foot {
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid var(--border);
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px;
}

/* Segmented Selector Pills (Subsystems / Dataflows) */
.pill-bar {
  display: flex; flex-wrap: wrap; gap: 7px;
  align-items: center;
}
.pill-btn {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 7px 12px;
  border-radius: var(--r-inset);
  border: 1px solid var(--border);
  background: var(--bg-surface);
  font-size: 12.5px; font-weight: 600; cursor: pointer;
  transition: background 0.12s, border-color 0.12s, color 0.12s;
}
.pill-btn:hover { background: var(--bg-subtle); border-color: var(--border-strong); }
.pill-btn[aria-pressed="true"] {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-ink);
}
.pill-btn[aria-pressed="true"] .pill-sub { color: var(--accent-ink); opacity: 0.85; }
.pill-sub { font-size: 11px; font-family: var(--font-mono); color: var(--ink-tertiary); font-weight: 500; }

/* Subsystem Header Banner */
.sub-banner {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr);
  gap: 14px;
  padding: 14px 16px;
  border-radius: var(--r-card);
  background: var(--bg-surface);
  border: 1px solid var(--border);
  box-shadow: var(--shadow), var(--specular);
}
@media (max-width: 880px) { .sub-banner { grid-template-columns: 1fr; } }
.io-box {
  display: flex; flex-direction: column; gap: 7px;
  padding: 10px 12px;
  border-radius: var(--r-inset);
  background: var(--bg-subtle);
  font-size: 12px;
}
.io-row { display: flex; flex-direction: column; gap: 3px; }
.io-label { font-size: 11px; font-weight: 700; color: var(--ink-secondary); }
.io-pills { display: flex; flex-wrap: wrap; gap: 5px; }
.io-box .chip:not(.accent) { background: var(--bg-surface); border: 1px solid var(--border); }

/* Subsystem Capability Cards (size-aware container query) */
.mod-grid-wrap { container-type: inline-size; }
.mod-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}
@supports (container-type: inline-size) {
  @container (min-width: 680px) { .mod-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
}
@media (min-width: 820px) { .mod-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }

.mod-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--r-card);
  padding: 14px 16px;
  display: flex; flex-direction: column; gap: 8px;
  transition: border-color 0.14s, box-shadow 0.14s;
}
.mod-card.is-highlighted {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}
.mod-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 6px; }
.mod-title { font-size: 14px; font-weight: 700; margin: 0; }
.mod-role { font-size: 12.5px; color: var(--ink-secondary); margin: 0; }
.mod-io {
  display: grid; grid-template-columns: 1fr 1fr; gap: 8px;
  padding: 8px 10px; border-radius: var(--r-inset);
  background: var(--bg-subtle); font-size: 11.5px;
}
@media (max-width: 560px) { .mod-io { grid-template-columns: 1fr; } }
.mod-gate {
  padding: 6px 10px; border-radius: var(--r-badge);
  background: var(--warn-soft); color: var(--warn);
  font-size: 11.5px; font-weight: 600;
}
.anchor-list { display: flex; flex-wrap: wrap; gap: 5px; }

/* Dataflow Inspector & Step Timeline */
.flow-meta-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
@media (max-width: 860px) { .flow-meta-grid { grid-template-columns: 1fr; } }
.flow-meta-box {
  padding: 10px 12px;
  border-radius: var(--r-inset);
  background: var(--bg-subtle);
  font-size: 12px;
}
.flow-meta-box .fm-k { font-size: 11px; font-weight: 700; color: var(--ink-secondary); margin-bottom: 3px; }

.flow-step-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 11px;
}
@media (max-width: 860px) { .flow-step-list { grid-template-columns: 1fr; } }
.flow-step-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--r-card);
  padding: 13px 15px;
  display: flex; flex-direction: column; gap: 7px;
  cursor: pointer;
  transition: border-color 0.14s, box-shadow 0.14s;
}
.flow-step-card.is-selected {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}
.step-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.step-num {
  padding: 1px 6px; border-radius: 5px;
  background: var(--accent); color: var(--accent-ink);
  font-family: var(--font-mono); font-size: 11px; font-weight: 700;
}
.step-title { font-size: 13.5px; font-weight: 700; }
.step-action { font-size: 12.5px; color: var(--ink-secondary); margin: 0; }
.step-payload {
  padding: 6px 9px; border-radius: var(--r-badge);
  background: var(--bg-subtle);
  font-family: var(--font-mono); font-size: 11.5px; color: var(--accent);
  overflow-wrap: anywhere;
}

/* Tab 4: Index (Hotspots, Edges, Routes, Tables) — fixed truncation & card balance */
.grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; }
@media (max-width: 920px) { .grid-2 { grid-template-columns: 1fr; } }

.hotspot-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 110px 64px;
  align-items: center;
  gap: 10px;
  padding: 6px 0;
  border-bottom: 1px dashed var(--border);
}
.hotspot-row:last-child { border-bottom: none; }
.hs-path-box { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.hs-name { font-family: var(--font-mono); font-size: 12.5px; font-weight: 650; color: var(--ink-primary); }
.hs-dir {
  font-family: var(--font-mono); font-size: 11px; color: var(--ink-tertiary);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.bar-track { height: 7px; border-radius: 99px; background: var(--bg-track); overflow: hidden; }
.bar-fill { height: 100%; border-radius: 99px; background: var(--accent); }
.bar-fill.warn { background: var(--warn); }
.bar-fill.danger { background: var(--danger); }
.bar-num {
  text-align: right; font-family: var(--font-mono); font-size: 11.5px;
  color: var(--ink-secondary); font-variant-numeric: tabular-nums;
}

.edge-list { display: flex; flex-direction: column; gap: 6px; }
.edge-row {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 7px 10px; border-radius: var(--r-inset); background: var(--bg-subtle);
  font-family: var(--font-mono); font-size: 12px;
}

.filter-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 10px; }
.filter-bar input, .filter-bar select {
  padding: 6px 10px; border-radius: var(--r-inset);
  border: 1px solid var(--border-strong); background: var(--bg-page);
  font-size: 12.5px;
}
.filter-bar input { flex: 1 1 200px; min-width: 160px; }

.table-scroll { overflow-x: auto; max-height: 460px; overflow-y: auto; }
table.data-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
table.data-table th {
  position: sticky; top: 0; z-index: 1;
  text-align: left; font-size: 11.5px; font-weight: 650; color: var(--ink-secondary);
  background: var(--bg-subtle); padding: 7px 10px; border-bottom: 1px solid var(--border);
}
table.data-table td {
  padding: 6px 10px; border-bottom: 1px solid var(--border);
  vertical-align: top;
}
.mono { font-family: var(--font-mono); font-size: 11.5px; }
.method {
  display: inline-block; min-width: 44px; text-align: center;
  padding: 1px 5px; border-radius: 4px;
  font-family: var(--font-mono); font-size: 10.5px; font-weight: 700;
  background: var(--bg-subtle); color: var(--ink-primary);
}
.method.GET { background: var(--ok-soft); color: var(--ok); }
.method.POST { background: var(--accent-soft); color: var(--accent); }
.method.PUT, .method.PATCH { background: var(--warn-soft); color: var(--warn); }
.method.DELETE { background: var(--danger-soft); color: var(--danger); }

/* Details disclosure (secondary reference) */
details.acc {
  border: 1px solid var(--border);
  border-radius: var(--r-card);
  background: var(--bg-surface);
  overflow: hidden;
}
details.acc > summary {
  list-style: none; cursor: pointer;
  padding: 11px 15px;
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  font-weight: 650; font-size: 13px;
}
details.acc > summary::-webkit-details-marker { display: none; }
details.acc[open] > summary { border-bottom: 1px solid var(--border); background: var(--bg-subtle); }
.acc-body { padding: 12px 15px; }

/* Tab 5: Debt note cards */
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

/* Native Modal Dialog */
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
`;
