// Modular CSS stylesheet for UnTread User Stories & Tone Workbench (Pin 2).
// Harmonized with scripts/living/arch-styles.ts (P3 素瓷靛水 / 深色 B 寒山银墨).

export const STORIES_STYLES = `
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
  background: var(--ok); color: var(--accent-ink);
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
@supports not selector(:popover-open) {
  [popover]:not(.\\:popover-open) { display: none; }
}
.more-popover[popover] {
  border: 1px solid var(--border-strong);
  border-radius: var(--r-card);
  background: var(--bg-surface);
  color: var(--ink-primary);
  padding: 14px 16px;
  width: min(380px, calc(100vw - 24px));
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.22);
}
.more-popover[popover]:is(:popover-open, .\\:popover-open) { display: flex; flex-direction: column; gap: 10px; }
.more-popover h3 { margin: 0; font-size: 13px; color: var(--ink-secondary); }
.popover-meta { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-secondary); }
.popover-actions { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 8px; border-top: 1px solid var(--border); }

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
.chip.clickable { cursor: pointer; border: 1px solid transparent; }
.chip.clickable:hover { border-color: var(--border-strong); }

.mono { font-family: var(--font-mono); font-size: 12px; }
code.inline-code {
  font-family: var(--font-mono);
  font-size: 0.9em;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--bg-subtle);
  color: var(--accent);
}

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
.story-svg { width: 100%; height: auto; display: block; }
.svg-click { cursor: pointer; transition: opacity 0.14s ease; }
.svg-click:hover { opacity: 0.88; }
.svg-click:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.matrix-story-pill.is-active .pill-rect { stroke: var(--accent) !important; stroke-width: 2.2px !important; stroke-opacity: 1 !important; }
.journey-step-node.is-selected .step-rect { stroke: var(--accent) !important; stroke-width: 2.4px !important; }

/* North Star Vision Hero & Dual-Track Metrics (Tab 1) */
.northstar-hero {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-top: 3px solid var(--accent);
  border-radius: var(--r-card);
  padding: 15px 18px;
  box-shadow: var(--shadow), var(--specular);
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  gap: 14px;
  align-items: center;
}
@media (max-width: 960px) { .northstar-hero { grid-template-columns: 1fr; } }
.ns-eyebrow {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 11px; font-weight: 700; color: var(--accent);
  letter-spacing: 0.02em; margin-bottom: 4px;
}
.ns-motto {
  margin: 0;
  font-size: 20px;
  font-weight: 750;
  letter-spacing: -0.015em;
  line-height: 1.3;
  color: var(--ink-primary);
}
.ns-sub {
  margin: 6px 0 0;
  font-size: 12.5px;
  color: var(--ink-secondary);
}
.dual-track-cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
@media (max-width: 560px) { .dual-track-cards { grid-template-columns: 1fr; } }
.track-card {
  background: var(--bg-page);
  border: 1px solid var(--border);
  border-radius: var(--r-inset);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.track-card.tone-ok { border-left: 3px solid var(--ok); }
.track-card.tone-warn { border-left: 3px solid var(--warn); }
.track-card.tone-danger { border-left: 3px solid var(--danger); }
.track-head {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  font-size: 11.5px; font-weight: 700; color: var(--ink-secondary);
}
.track-num {
  font-family: var(--font-mono);
  font-size: 21px;
  font-weight: 750;
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
}
.track-sub {
  font-size: 11.2px;
  color: var(--ink-secondary);
  line-height: 1.4;
}

/* Compact 4-Question Anti-Drift Self-Check Grid (Tab 1) */
.drift-grid-wrap { container-type: inline-size; }
.drift-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 10px;
}
@media (min-width: 720px) { .drift-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (min-width: 1140px) { .drift-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@supports (container-type: inline-size) {
  .drift-grid { grid-template-columns: 1fr; }
  @container (min-width: 600px) { .drift-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @container (min-width: 1020px) { .drift-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
}
.drift-card {
  background: var(--bg-page);
  border: 1px solid var(--border);
  border-radius: var(--r-inset);
  padding: 11px 13px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.drift-card.tone-ok { border-top: 2.5px solid var(--ok); }
.drift-card.tone-warn { border-top: 2.5px solid var(--warn); }
.drift-card.tone-danger { border-top: 2.5px solid var(--danger); }
.drift-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.drift-title { font-size: 12.5px; font-weight: 700; color: var(--ink-primary); }
.drift-q { font-size: 12px; color: var(--ink-secondary); margin: 0; line-height: 1.5; }
.drift-sig { margin-top: auto; padding-top: 4px; }

/* Dual-Track Progress Bars inside Surface Cards */
.dual-bars { display: flex; flex-direction: column; gap: 5px; }
.dual-bar-row {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr) 44px;
  gap: 8px;
  align-items: center;
  font-size: 11px;
}
.dual-bar-label { color: var(--ink-secondary); font-weight: 650; }
.dual-bar-val { font-family: var(--font-mono); font-weight: 650; text-align: right; font-variant-numeric: tabular-nums; }
.seg-lived { background: var(--ok); }
.seg-fric { background: var(--danger); }
.seg-untest { background: var(--warn); opacity: 0.42; }

/* Overview Surface Capability Grid (size-aware container query) */
.sf-grid-wrap { container-type: inline-size; }
.sf-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}
@media (min-width: 720px) { .sf-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (min-width: 1120px) { .sf-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@supports (container-type: inline-size) {
  .sf-grid { grid-template-columns: 1fr; }
  @container (min-width: 640px) { .sf-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @container (min-width: 1040px) { .sf-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
}

.sf-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--r-card);
  padding: 14px 16px;
  box-shadow: var(--shadow), var(--specular);
  display: flex; flex-direction: column; gap: 9px;
  transition: border-color 0.14s;
}
.sf-card:hover { border-color: var(--accent); }
.sf-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
.sf-title { font-size: 14.5px; font-weight: 700; margin: 0; }
.sf-sub { font-size: 11.5px; color: var(--ink-secondary); margin-top: 2px; }
.sf-role { font-size: 12.5px; color: var(--ink-secondary); margin: 0; }
.sf-guard {
  padding: 7px 10px;
  border-radius: var(--r-inset);
  background: var(--bg-subtle);
  border-left: 3px solid var(--warn);
  font-size: 12px;
  color: var(--ink-primary);
}
.cov-bar {
  height: 8px;
  background: var(--bg-track);
  border-radius: 99px;
  overflow: hidden;
  display: flex;
}
.seg-v { background: var(--ok); }
.seg-p { background: var(--warn); }
.seg-g { background: var(--danger); opacity: 0.82; }
.seg-i { background: var(--ink-tertiary); opacity: 0.45; }
.sf-foot {
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid var(--border);
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px;
}

/* Segmented Selector Pills (Matrix / Journeys / Quick Filters) */
.pill-bar {
  display: flex; flex-wrap: wrap; gap: 7px;
  align-items: center;
}
.pill-btn {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 6px 11px;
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

/* Matrix focus grid (Tab 2) */
.focus-grid-wrap { container-type: inline-size; }
.focus-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}
@media (min-width: 820px) { .focus-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@supports (container-type: inline-size) {
  .focus-grid { grid-template-columns: 1fr; }
  @container (min-width: 680px) { .focus-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
}

.focus-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--r-card);
  padding: 13px 15px;
  display: flex; flex-direction: column; gap: 8px;
  transition: border-color 0.14s, box-shadow 0.14s;
}
.focus-card.is-highlighted {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}
.focus-card.st-gap { border-left: 4px solid var(--danger); }
.focus-card.st-partial { border-left: 4px solid var(--warn); }
.focus-card.st-verified { border-left: 4px solid var(--ok); }
.focus-card.st-idea { border-left: 4px solid var(--ink-tertiary); }

/* Journey Meta & Step Cards (Tab 3, mirrors Arch Dataflow) */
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
  gap: 12px;
}
@media (max-width: 860px) { .flow-step-list { grid-template-columns: 1fr; } }
.flow-step-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--r-card);
  padding: 13px 15px;
  display: flex; flex-direction: column; gap: 8px;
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
.mod-gate {
  padding: 6px 10px; border-radius: var(--r-badge);
  background: var(--warn-soft); color: var(--warn);
  font-size: 11.5px; font-weight: 600;
}
.anchor-list { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }

/* Tab 4: Story Ledger & Feedback */
.filter-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.input {
  padding: 6px 10px; border-radius: var(--r-inset);
  border: 1px solid var(--border); background: var(--bg-surface);
  font-size: 13px; min-width: 220px; flex: 1; max-width: 380px;
}
.input:focus { outline: 2px solid var(--accent); outline-offset: -1px; }

.story-list { display: flex; flex-direction: column; gap: 12px; }
.story-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--r-card);
  padding: 15px 17px;
  box-shadow: var(--shadow), var(--specular);
  display: flex; flex-direction: column; gap: 11px;
}
.story-card.health-broken { border-left: 4px solid var(--danger); }
.story-card.health-drifted { border-left: 4px solid var(--warn); }
.story-card.health-fresh { border-left: 4px solid var(--ok); }
.story-card.health-unmapped { border-left: 4px solid var(--ink-tertiary); }
.story-card.is-flash { box-shadow: 0 0 0 2px var(--accent); }

.story-head {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
}
.story-id { font-family: var(--font-mono); font-weight: 700; color: var(--accent); font-size: 13px; }
.story-title { font-size: 14.5px; font-weight: 700; }

.story-body {
  display: grid; grid-template-columns: 1.35fr 1fr; gap: 12px;
}
@media (max-width: 860px) { .story-body { grid-template-columns: 1fr; } }
.box {
  background: var(--bg-subtle); border-radius: var(--r-inset); padding: 10px 12px; font-size: 12.5px;
}
.box.tone { border-left: 3px solid var(--accent); }
.box-label { font-size: 11px; font-weight: 700; color: var(--ink-secondary); margin-bottom: 4px; }
.box p { margin: 0 0 5px; }
.box p:last-child { margin-bottom: 0; }

.refs-wrap { display: flex; flex-direction: column; gap: 5px; }
.refs-row { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; font-size: 12px; }
.refs-label { font-size: 11px; color: var(--ink-secondary); font-weight: 650; min-width: 58px; }

.feedback-row {
  display: grid; grid-template-columns: 1fr 1fr auto; gap: 10px; align-items: end;
  padding-top: 8px; border-top: 1px dashed var(--border);
}
@media (max-width: 920px) { .feedback-row { grid-template-columns: 1fr; } }
.fb-input {
  width: 100%; padding: 6px 10px; border-radius: var(--r-inset);
  border: 1px solid var(--border); background: var(--bg-page);
  font-size: 12.5px; resize: vertical; min-height: 36px;
}
.fb-input:focus { outline: 2px solid var(--accent); outline-offset: -1px; }
.source-filter-banner {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
  padding: 8px 12px; border-radius: var(--r-inset);
  background: var(--accent-soft); border: 1px solid var(--accent);
  font-size: 12px; color: var(--ink-primary);
}
.dual-selects { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.select-labeled {
  display: inline-flex; align-items: center; gap: 4px;
  font-size: 11px; color: var(--ink-secondary); font-weight: 600;
}
.lived-select.val-lived { border-color: var(--ok); color: var(--ok); background: var(--ok-soft); }
.lived-select.val-friction { border-color: var(--danger); color: var(--danger); background: var(--danger-soft); }
.lived-select.val-untested { border-color: var(--warn); color: var(--warn); background: var(--warn-soft); }

/* Tab 5: Vision Anchors, Red Lines & Decisions */
.vision-grid {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 10px;
}
.vision-item {
  background: var(--bg-page);
  border: 1px solid var(--border);
  border-radius: var(--r-inset);
  padding: 11px 13px;
  font-size: 12.5px;
}
.vision-item strong { display: block; color: var(--accent); margin-bottom: 4px; font-size: 13px; }

.redline-grid {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px;
}
@media (max-width: 820px) { .redline-grid { grid-template-columns: 1fr; } }
.redline-item {
  background: var(--bg-subtle);
  border-left: 3px solid var(--warn);
  border-radius: var(--r-inset);
  padding: 10px 12px;
  font-size: 12.5px;
}
.redline-item strong { color: var(--ink-primary); display: block; margin-bottom: 3px; font-size: 13px; }

.dec-list { display: flex; flex-direction: column; gap: 10px; }
.dec-card {
  background: var(--bg-page);
  border: 1px solid var(--border);
  border-left: 4px solid var(--accent);
  border-radius: var(--r-inset);
  padding: 12px 14px;
  display: flex; flex-direction: column; gap: 6px;
  font-size: 12.5px;
}
.dec-card.kind-product { border-left-color: var(--ok); }
.dec-head { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }

/* Details accordion */
details.acc {
  border: 1px solid var(--border);
  border-radius: var(--r-card);
  background: var(--bg-surface);
  box-shadow: var(--shadow), var(--specular);
  overflow: hidden;
}
details.acc > summary {
  list-style: none;
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 10px 15px;
  cursor: pointer;
  font-size: 13px; font-weight: 650;
  background: var(--bg-subtle);
}
details.acc > summary::-webkit-details-marker { display: none; }
details.acc .acc-body { padding: 12px 15px; }

/* Native modal dialog (light-dismiss-a-dialog) */
dialog {
  border: 1px solid var(--border-strong); border-radius: var(--r-shell);
  background: var(--bg-surface); color: var(--ink-primary);
  padding: 18px 20px; max-width: 580px; width: calc(100vw - 32px);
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
@media (max-width: 640px) { .grid-2 { grid-template-columns: 1fr; } }
.dialog-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }

.toast {
  position: fixed; right: 20px; bottom: 20px;
  padding: 9px 14px; border-radius: var(--r-inset);
  background: var(--ink-primary); color: var(--bg-page);
  font-size: 12.5px; font-weight: 500;
  opacity: 0; pointer-events: none; transition: opacity 0.18s; z-index: 99;
}
.toast.show { opacity: 1; }
`;
