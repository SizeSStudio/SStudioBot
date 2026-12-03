// Self-contained single-file HTML renderer for UnTread User Stories & Tone Workbench (Pin 2).
// Anchored to docs/design/00-why.md (PD-03):
//   Tab 1: 00-why Vision Console (North Star + dual-track counts + Five-Ring dual-track SVG +
//          §0.3 five understanding sources SVG + compact 4-question anti-drift self-check + surface cards)
//   Tab 2: Surface × Ring Dual-Track Coverage & Health Matrix
//   Tab 3: End-to-End Core User Journeys (Self-Cultivation Mainline first, 100% US-01..US-27 mapped)
//   Tab 4: Full Story Ledger & Live Feedback (in-place livedStatus/livedNote editing, localStorage, export)
//   Tab 5: Vision Anchors, Red Lines & Curated Decisions (live-parsed from decisions.md)

import type { StoriesReport } from "../stories-check.ts";
import {
  renderJourneySvg,
  renderStoryMatrixSvg,
  renderStoryOverviewSvg,
  renderUnderstandingSourcesSvg,
} from "./stories-diagrams.ts";
import { STORIES_STYLES } from "./stories-styles.ts";

function serializeForScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

function esc(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderStoriesHtml(report: StoriesReport): string {
  const overviewSvg = renderStoryOverviewSvg(report);
  const sourcesSvg = renderUnderstandingSourcesSvg(report);
  const matrixSvg = renderStoryMatrixSvg(report);
  const journeySvgs: Record<string, string> = {};
  for (const j of report.model.journeys) {
    journeySvgs[j.id] = renderJourneySvg(j);
  }

  const embedded = serializeForScript({ report, journeySvgs });
  const s = report.summary;
  const ns = report.model.northStar;
  const dec = report.model.decisions;
  const decisionTotal = dec.productDecisions.length + dec.workflowDecisions.length + dec.redLines.length;
  const healthTone = s.broken > 0 ? "danger" : s.drifted > 0 ? "warn" : "ok";
  const healthChipText =
    s.broken > 0
      ? `${s.broken} 断裂 · ${s.drifted} 待复核`
      : s.drifted > 0
        ? `${s.fresh} 鲜 · ${s.drifted} 待复核 · 0 断裂`
        : `映射全鲜 ${s.fresh}/${s.total}`;
  const livedTone = s.friction > 0 ? "danger" : s.lived === 0 && s.total > 0 ? "warn" : s.lived === s.total ? "ok" : "accent";
  const codeTone = s.gap > 0 ? "warn" : "ok";
  const fakeGreenCount = report.stories.filter((x) => x.status === "verified" && x.livedStatus !== "lived").length;

  const ssrDriftCards = report.model.driftChecks
    .map(
      (dc) => `<article class="drift-card tone-${esc(dc.signalTone)}">
        <div class="drift-head">
          <span class="drift-title">${esc(dc.title)}</span>
          <span class="chip">${esc(dc.ref)}</span>
        </div>
        <p class="drift-q">${esc(dc.question)}</p>
        <div class="drift-sig"><span class="chip ${esc(dc.signalTone)}">${esc(dc.signalLabel)}</span></div>
      </article>`,
    )
    .join("");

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
  <title>UnTread 00-why 愿景与用户故事工作台 · ${esc(report.git.branch)}@${esc(report.git.shortSha)}</title>
  <style>${STORIES_STYLES}</style>
</head>
<body>
  <div class="shell">
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">UT</div>
        <div>
          <div class="brand-text">
            <h1>UnTread 用户故事与调性工作台</h1>
            <div class="topbar-meta" id="topbar-meta">
              <span class="chip accent">${esc(report.git.branch)}@${esc(report.git.shortSha)}</span>
              <span class="chip ${codeTone}" id="chip-code">代码就绪 ${s.verified}/${s.total}</span>
              <span class="chip ${livedTone}" id="chip-lived">生活跑通 ${s.lived}/${s.total}${s.friction ? ` · ${s.friction} 别扭` : ""}</span>
              <span class="chip ${healthTone}" id="chip-health">${esc(healthChipText)}</span>
            </div>
          </div>
        </div>
      </div>
      <div class="topbar-actions">
        <button type="button" class="btn" id="btn-theme">切至夜间</button>
        <button type="button" class="btn" popovertarget="more-actions">溯源与导出 ⋯</button>
        <button type="button" class="btn btn-primary" id="btn-add">+ 新增故事</button>
      </div>
    </header>

    <div id="more-actions" class="more-popover" popover>
      <h3>机械校验溯源（Pin 2 · 双轨诚实核验）</h3>
      <div class="popover-meta">
        <span>校验基线：<code>${esc(report.git.branch)}@${esc(report.git.shortSha)}</code>（${esc(report.git.commitDate.slice(0, 16))}）</span>
        <span>扫描时间：${esc(report.generatedAt.replace("T", " ").slice(0, 19))} UTC</span>
        <span>旅程挂接核验：${report.model.verification.linkedJourneySteps}/${report.model.verification.totalJourneySteps} 步关联真实故事（未覆盖 ${report.model.verification.uncoveredStoryIds.length} 条）</span>
        <span>批注、代码态与生活跑通（livedStatus / livedNote）自动存于本机 localStorage，导出后可写回 <code>.ut-work/living/stories.json</code></span>
      </div>
      <div class="popover-actions">
        <button type="button" class="btn btn-sm btn-primary" id="btn-export">导出 stories.json</button>
        <button type="button" class="btn btn-sm" id="btn-clear-drafts">清空本地草稿</button>
      </div>
    </div>

    <div id="storage-banner" class="storage-banner" role="alert">
      本地存储（localStorage）写入失败，你的批注与生活跑通状态修改仅在当前会话有效；请点右上角「溯源与导出 → 导出 stories.json」手动保存。
    </div>

    <div class="tablist-wrap">
      <div class="tablist" focusgroup="tablist nomemory" role="tablist" aria-label="产品故事检视视图" id="story-tablist">
        <button type="button" role="tab" id="tab-overview" aria-selected="true" focusgroupstart>00-why 愿景对照台<span class="tab-count">${report.model.understandingSources.length}</span></button>
        <button type="button" role="tab" id="tab-matrix">分区 × 五环矩阵<span class="tab-count" id="tc-matrix">${s.total}</span></button>
        <button type="button" role="tab" id="tab-journeys">核心用户旅程<span class="tab-count">${report.model.journeys.length}</span></button>
        <button type="button" role="tab" id="tab-ledger">故事全账本与批注<span class="tab-count" id="tc-ledger">${s.total}</span></button>
        <button type="button" role="tab" id="tab-decisions">愿景、红线与拍板决策<span class="tab-count">${report.visionAnchors.length + decisionTotal}</span></button>
      </div>
    </div>

    <div role="tabpanel" aria-labelledby="tab-overview" id="panel-overview" tabindex="0">
      <div class="panel-inner">
        <section class="northstar-hero" aria-label="UnTread 北极星与双轨诚实对照">
          <div>
            <div class="ns-eyebrow">
              <span>UnTread 北极星</span>
              <span class="chip accent">${esc(ns.sourceRef)}</span>
            </div>
            <h2 class="ns-motto">${esc(ns.motto)}</h2>
            <p class="ns-sub">${esc(ns.subtitle)}</p>
          </div>
          <div class="dual-track-cards" id="mount-dual-track-cards">
            <div class="track-card tone-${codeTone}">
              <div class="track-head"><span>代码就绪（机械校验）</span><span class="chip ${codeTone}">status</span></div>
              <div class="track-num">${s.verified}/${s.total}</div>
              <div class="track-sub">已验证 ${s.verified} · 部分 ${s.partial} · 缺口 ${s.gap}${s.idea ? ` · 构想 ${s.idea}` : ""}</div>
            </div>
            <div class="track-card tone-${livedTone === "accent" ? "warn" : livedTone}">
              <div class="track-head"><span>生活真跑通（真实体感）</span><span class="chip ${livedTone}">livedStatus</span></div>
              <div class="track-num">${s.lived}/${s.total}</div>
              <div class="track-sub">已跑通 ${s.lived} · 未真跑 ${s.untested} · 别扭 ${s.friction}${fakeGreenCount > 0 ? ` · 代码绿未真跑 ${fakeGreenCount}` : ""}</div>
            </div>
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <h2>主图 1 · 五环双轨全景与重心监测</h2>
            <span class="hint">上轨=代码就绪 · 下轨=生活跑通 · 点击任意环、分寸或底座直接下钻 · 绝不以单测绿掩盖体验断层</span>
          </div>
          <div class="diagram-frame" id="overview-svg-host">${overviewSvg}</div>
        </section>

        <section class="card">
          <div class="card-head">
            <h2>主图 2 · 00-why.md §0.3 五类「读懂我」来源通断盘</h2>
            <span class="hint">点击任意来源通道直接下钻到该通道挂接的 US-* 故事列表（并可就地标记生活跑通状态）</span>
          </div>
          <div class="diagram-frame" id="sources-svg-host">${sourcesSvg}</div>
        </section>

        <section class="card">
          <div class="card-head">
            <h2>防走偏 4 问自检（00-why.md §0.4 / §0.5 / §0.7 · 常驻对照）</h2>
            <span class="hint">每次立项、审 PR 或收口前逐问核对下方实时观测指标，严防滑向工程/办公工作台</span>
          </div>
          <div class="drift-grid-wrap">
            <div class="drift-grid" id="mount-drift-checks">${ssrDriftCards}</div>
          </div>
        </section>

        <section class="sf-grid-wrap" aria-label="五大触点分区双轨覆盖总览">
          <div class="sf-grid" id="mount-overview-surfaces"></div>
        </section>

        <details class="acc">
          <summary><span>愿景守门总锚点（V1–V5 · 立项与 PR 合入必过红线）</span><span class="chip accent">${report.visionAnchors.length} 条</span></summary>
          <div class="acc-body"><div class="vision-grid" id="mount-overview-vision"></div></div>
        </details>
      </div>
    </div>

    <div role="tabpanel" aria-labelledby="tab-matrix" id="panel-matrix" hidden="until-found">
      <div class="panel-inner">
        <section class="card">
          <div class="card-head">
            <h2>触点分区 × 五环双轨覆盖与漂移矩阵</h2>
            <span class="hint">胶囊底色=代码态，左侧圆点=生活态（绿已通/橙未真跑/红别扭），右上圆点=代码待复核或断裂</span>
          </div>
          <div class="diagram-frame" id="matrix-svg-host">${matrixSvg}</div>
        </section>
        <div class="pill-bar" id="mount-matrix-pills" role="group" aria-label="矩阵维度快筛"></div>
        <section class="focus-grid-wrap" aria-label="矩阵选中聚焦故事">
          <div class="focus-grid" id="mount-matrix-focus"></div>
        </section>
      </div>
    </div>

    <div role="tabpanel" aria-labelledby="tab-journeys" id="panel-journeys" hidden="until-found">
      <div class="panel-inner" id="mount-journeys"></div>
    </div>

    <div role="tabpanel" aria-labelledby="tab-ledger" id="panel-ledger" hidden="until-found">
      <div class="panel-inner">
        <section class="card" style="display:flex;flex-direction:column;gap:10px">
          <div id="mount-source-filter"></div>
          <div class="pill-bar" id="mount-ledger-quick" role="group" aria-label="快速聚焦筛选"></div>
          <div class="filter-bar">
            <input type="search" class="input" id="f-search" placeholder="搜故事编号、场景、期望、调性、生活体感、批注或代码文件…">
            <select class="btn" id="f-surface" aria-label="按界面分区筛选">
              <option value="ALL">全部分区</option>
              <option value="对话">对话</option>
              <option value="办事">办事</option>
              <option value="回看">回看</option>
              <option value="自己">自己</option>
              <option value="系统与渠道">系统与渠道</option>
            </select>
            <select class="btn" id="f-ring" aria-label="按五环筛选">
              <option value="ALL">全部五环</option>
              <option value="办">办环</option>
              <option value="读">读环</option>
              <option value="参">参环</option>
              <option value="觉">觉环</option>
              <option value="改">改环</option>
              <option value="分寸">分寸</option>
              <option value="底座">底座</option>
            </select>
            <select class="btn" id="f-status" aria-label="按代码就绪筛选">
              <option value="ALL">全部代码态</option>
              <option value="verified">代码已验证</option>
              <option value="partial">代码部分实现</option>
              <option value="gap">代码明确缺口</option>
              <option value="idea">构想中</option>
            </select>
            <select class="btn" id="f-lived" aria-label="按生活跑通筛选">
              <option value="ALL">全部生活态</option>
              <option value="lived">已真用跑通</option>
              <option value="untested">仅单测未真跑</option>
              <option value="friction">真用别扭有差距</option>
            </select>
            <select class="btn" id="f-health" aria-label="按代码映射健康度筛选">
              <option value="ALL">全部映射态</option>
              <option value="fresh">代码一致</option>
              <option value="drifted">代码已变 · 待复核</option>
              <option value="broken">映射断裂</option>
              <option value="unmapped">未绑定代码</option>
            </select>
            <span class="chip accent" id="filter-count"></span>
          </div>
        </section>
        <div class="story-list" id="story-list"></div>
      </div>
    </div>

    <div role="tabpanel" aria-labelledby="tab-decisions" id="panel-decisions" hidden="until-found">
      <div class="panel-inner" id="mount-decisions"></div>
    </div>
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
          <label for="s-surface">所属触点分区</label>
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
      <div class="grid-2">
        <div class="field">
          <label for="s-lived">当前生活跑通态</label>
          <select id="s-lived">
            <option value="untested" selected>仅单测未真跑（untested）</option>
            <option value="friction">真用别扭有差距（friction）</option>
            <option value="lived">已真用跑通（lived）</option>
          </select>
        </div>
        <div class="field">
          <label for="s-lived-note">真实生活体感备忘（选填）</label>
          <input id="s-lived-note" placeholder="记录真实使用里顺不顺手、卡在哪…">
        </div>
      </div>
      <div class="field">
        <label for="s-scenario">真实场景（当用户……时）</label>
        <textarea id="s-scenario" rows="2" required></textarea>
      </div>
      <div class="field">
        <label for="s-expected">期望 UT 如何响应和帮忙</label>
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
    const PAYLOAD = ${embedded};
    const DATA = PAYLOAD.report;
    const JOURNEY_SVGS = PAYLOAD.journeySvgs;
    const STORAGE_KEY = "ut-living-stories-overrides-v1";
    const THEME_KEY = "ut-living-color-scheme";

    const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const fmtInline = (s) => esc(s).replace(/\`([^\`]+)\`/g, '<code class="inline-code">$1</code>');
    const normLived = (v) => (v === "lived" || v === "untested" || v === "friction") ? v : "untested";

    function charUnits(ch) { return ch.charCodeAt(0) > 0x2e7f ? 2 : 1; }
    function textUnits(s) { let u = 0; for (const ch of String(s || "")) u += charUnits(ch); return u; }
    function truncateUnits(text, maxUnits) {
      const s = String(text || "");
      if (textUnits(s) <= maxUnits) return s;
      let u = 0, out = "";
      for (const ch of s) {
        const w = charUnits(ch);
        if (u + w > maxUnits - 1.5) return out.trimEnd() + "…";
        out += ch; u += w;
      }
      return out;
    }
    const NO_LINE_START = new Set(["、", "，", "。", "；", "：", "）", ")", "]", "》", "·"]);
    function wrapUnits(text, maxUnits, maxLines) {
      const tokens = String(text || "").match(/[A-Za-z0-9_./:-]+|\\s+|./gu) || [];
      const lines = [];
      let cur = "", curU = 0;
      for (const rawTok of tokens) {
        const tok = cur === "" ? rawTok.trimStart() : rawTok;
        if (!tok) continue;
        const tokU = textUnits(tok);
        if (curU + tokU <= maxUnits || (cur !== "" && NO_LINE_START.has(tok) && curU + tokU <= maxUnits + 4)) {
          cur += tok; curU += tokU; continue;
        }
        if (lines.length + 1 >= maxLines) {
          lines.push(truncateUnits((cur + tok).trimEnd(), maxUnits));
          return lines;
        }
        if (cur) lines.push(cur.trimEnd());
        const next = tok.trimStart();
        if (textUnits(next) > maxUnits) { cur = truncateUnits(next, maxUnits); curU = textUnits(cur); }
        else { cur = next; curU = textUnits(next); }
      }
      if (cur.trim()) lines.push(cur.trimEnd());
      return lines;
    }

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

    /* Dark mode two-state toggle */
    function initTheme() {
      const meta = document.querySelector('meta[name="color-scheme"]');
      const btn = document.getElementById("btn-theme");
      const sysDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;
      const curMode = () => {
        let saved = null;
        try { saved = localStorage.getItem(THEME_KEY); } catch (_) {}
        if (saved === "light" || saved === "dark") return saved;
        return sysDark() ? "dark" : "light";
      };
      const sync = () => { btn.textContent = curMode() === "dark" ? "切至日间" : "切至夜间"; };
      btn.addEventListener("click", () => {
        const next = curMode() === "dark" ? "light" : "dark";
        const matchesSys = (next === "dark") === sysDark();
        try {
          if (matchesSys) localStorage.removeItem(THEME_KEY);
          else localStorage.setItem(THEME_KEY, next);
        } catch (_) { markStorageError(); }
        meta.content = matchesSys ? "light dark" : next;
        sync();
      });
      window.addEventListener("storage", (e) => {
        if (e.key !== THEME_KEY) return;
        meta.content = (e.newValue === "light" || e.newValue === "dark") ? e.newValue : "light dark";
        sync();
      });
      sync();
    }

    /* Tabs controller */
    const tabs = [...document.querySelectorAll('#story-tablist [role="tab"]')];
    const panels = tabs.map((t) => document.getElementById(t.id.replace("tab-", "panel-")));

    function selectTab(tabId, focusTab = false) {
      tabs.forEach((t, idx) => {
        const active = t.id === tabId;
        t.setAttribute("aria-selected", active ? "true" : "false");
        t.toggleAttribute("focusgroupstart", active);
        const p = panels[idx];
        if (active) {
          p.removeAttribute("hidden");
          p.setAttribute("tabindex", "0");
          try { t.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" }); }
          catch (_) { t.scrollIntoView({ block: "nearest", inline: "nearest" }); }
          if (focusTab) t.focus();
        } else {
          p.setAttribute("hidden", "until-found");
          p.removeAttribute("tabindex");
        }
      });
    }

    tabs.forEach((t, idx) => {
      t.addEventListener("click", () => { selectTab(t.id); window.scrollTo({ top: 0 }); });
      t.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight") { e.preventDefault(); selectTab(tabs[(idx + 1) % tabs.length].id, true); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); selectTab(tabs[(idx - 1 + tabs.length) % tabs.length].id, true); }
        else if (e.key === "Home") { e.preventDefault(); selectTab(tabs[0].id, true); }
        else if (e.key === "End") { e.preventDefault(); selectTab(tabs[tabs.length - 1].id, true); }
      });
      panels[idx].addEventListener("beforematch", () => selectTab(t.id));
    });

    /* State & persistence */
    function loadState() {
      const base = DATA.stories.map((s) => ({
        ...s,
        livedStatus: normLived(s.livedStatus),
        livedNote: typeof s.livedNote === "string" ? s.livedNote : "",
      }));
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return base;
        const ov = JSON.parse(raw);
        if (ov && typeof ov === "object") {
          for (const s of base) {
            if (ov.edits && ov.edits[s.id]) {
              const ed = ov.edits[s.id];
              if (typeof ed.feedback === "string") s.feedback = ed.feedback;
              if (typeof ed.status === "string") s.status = ed.status;
              if (typeof ed.livedStatus === "string") s.livedStatus = normLived(ed.livedStatus);
              if (typeof ed.livedNote === "string") s.livedNote = ed.livedNote;
            }
          }
          if (Array.isArray(ov.added)) {
            for (const a of ov.added) {
              if (!base.some((x) => x.id === a.id)) {
                base.unshift({
                  ...a,
                  livedStatus: normLived(a.livedStatus),
                  livedNote: typeof a.livedNote === "string" ? a.livedNote : "",
                });
              }
            }
          }
        }
      } catch (_) {
        markStorageError();
      }
      return base;
    }

    let stories = loadState();
    let matrixFilter = { mode: "ALL", value: "" };
    let activeMatrixStoryId = null;
    let activeJourneyId = DATA.model.journeys[0]?.id || "self-cultivation-mainline";
    let activeStepIdx = 0;
    let quickPreset = "ALL";
    let activeSourceFilterId = null;

    function persistState() {
      const baseIds = new Set(DATA.stories.map((s) => s.id));
      const edits = {};
      const added = [];
      for (const s of stories) {
        if (baseIds.has(s.id)) {
          edits[s.id] = {
            feedback: s.feedback,
            status: s.status,
            livedStatus: normLived(s.livedStatus),
            livedNote: s.livedNote || "",
          };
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

    function summarizeList(list) {
      const c = { total: list.length, verified: 0, partial: 0, gap: 0, idea: 0, lived: 0, untested: 0, friction: 0, fresh: 0, drifted: 0, broken: 0, unmapped: 0 };
      for (const s of list) {
        if (s.status === "verified") c.verified++;
        else if (s.status === "partial") c.partial++;
        else if (s.status === "gap") c.gap++;
        else if (s.status === "idea") c.idea++;
        const lv = normLived(s.livedStatus);
        if (lv === "lived") c.lived++;
        else if (lv === "friction") c.friction++;
        else c.untested++;
        if (s.health === "fresh") c.fresh++;
        else if (s.health === "drifted") c.drifted++;
        else if (s.health === "broken") c.broken++;
        else if (s.health === "unmapped") c.unmapped++;
      }
      return c;
    }

    function computeLiveGravity() {
      const totalStories = stories.length;
      const workBase = stories.filter((s) => s.ring === "办" || s.ring === "底座");
      const innerRings = stories.filter((s) => s.ring === "读" || s.ring === "参" || s.ring === "觉" || s.ring === "改");
      const workBaseCount = workBase.length;
      const workBaseShare = totalStories > 0 ? workBaseCount / totalStories : 0;
      const innerRingsCount = innerRings.length;
      const innerRingsLived = innerRings.filter((s) => normLived(s.livedStatus) === "lived").length;
      const innerRingsLivedRate = innerRingsCount > 0 ? innerRingsLived / innerRingsCount : 0;
      const innerRingsFriction = innerRings.filter((s) => normLived(s.livedStatus) === "friction").length;
      const totalVerified = stories.filter((s) => s.status === "verified").length;
      const totalLived = stories.filter((s) => normLived(s.livedStatus) === "lived").length;
      const codeVsLivedGap = Math.max(0, totalVerified - totalLived);
      const pct = (n) => Math.round(n * 100);
      const workSkewed = totalStories > 0 && workBaseShare >= 0.4;
      const innerLow = innerRingsCount > 0 && innerRingsLivedRate < 0.35;
      const fakeGreenHigh = totalVerified > 0 && totalLived < totalVerified * 0.4;

      let level = "balanced", headline = "", detail = "";
      if ((workSkewed && innerLow) || (innerRingsCount > 0 && innerRingsLived === 0)) {
        level = "skewed";
        headline = "重心偏移提醒：「办+底座」占 " + pct(workBaseShare) + "%（" + workBaseCount + "/" + totalStories + "），「读/参/觉/改」生活跑通 " + innerRingsLived + "/" + innerRingsCount + "（" + pct(innerRingsLivedRate) + "%）";
        detail = codeVsLivedGap > 0
          ? "当前代码就绪 " + totalVerified + "/" + totalStories + "，但生活真跑通仅 " + totalLived + "/" + totalStories + "（落差 " + codeVsLivedGap + " 条）；谨防单测绿掩盖体验断层或滑向工程/办公工作台，优先跑通读/参/觉/改真实日常闭环。"
          : "「读/参/觉/改」核心自修环尚未在真实生活里跑通，请以 00-why.md 主线优先实测。";
      } else if (workSkewed || innerLow || innerRingsFriction > 0 || fakeGreenHigh) {
        level = "watch";
        headline = "重心观察：「办+底座」占 " + pct(workBaseShare) + "%（" + workBaseCount + "/" + totalStories + "），「读/参/觉/改」生活跑通 " + innerRingsLived + "/" + innerRingsCount + "（" + pct(innerRingsLivedRate) + "%）";
        detail = innerRingsFriction > 0
          ? "核心自修四环有 " + innerRingsFriction + " 条处于「真用别扭」，且代码就绪与生活跑通相差 " + codeVsLivedGap + " 条；下一轮优先消解真实体感摩擦。"
          : "代码就绪 " + totalVerified + "/" + totalStories + "，生活跑通 " + totalLived + "/" + totalStories + "；办事作为基本功已成形，注意把重心继续拉向真实自修体验。";
      } else {
        headline = "重心均衡：「办+底座」占 " + pct(workBaseShare) + "%（" + workBaseCount + "/" + totalStories + "），「读/参/觉/改」生活跑通 " + innerRingsLived + "/" + innerRingsCount + "（" + pct(innerRingsLivedRate) + "%）";
        detail = "代码就绪 " + totalVerified + "/" + totalStories + " 与生活真跑通 " + totalLived + "/" + totalStories + " 同步推进，持续以「谁先看见」检验是否真在帮人离苦增清明。";
      }
      return { totalStories, workBaseCount, workBaseShare, innerRingsCount, innerRingsLived, innerRingsLivedRate, innerRingsFriction, totalVerified, totalLived, codeVsLivedGap, level, headline, detail };
    }

    function statusChip(status) {
      if (status === "verified") return '<span class="chip ok">代码已验证</span>';
      if (status === "partial") return '<span class="chip warn">代码部分</span>';
      if (status === "gap") return '<span class="chip danger">代码缺口</span>';
      if (status === "idea") return '<span class="chip">构想中</span>';
      return '<span class="chip">未建档</span>';
    }

    function livedChip(lived) {
      const lv = normLived(lived);
      if (lv === "lived") return '<span class="chip ok">生活已跑通</span>';
      if (lv === "friction") return '<span class="chip danger">真用别扭</span>';
      return '<span class="chip warn">仅单测未真跑</span>';
    }

    function healthChip(s) {
      if (s.health === "fresh") return '<span class="chip ok">代码一致</span>';
      if (s.health === "drifted") return '<span class="chip warn" title="' + esc(s.driftSummary) + '">代码已变 · 待复核</span>';
      if (s.health === "broken") return '<span class="chip danger" title="' + esc(s.driftSummary) + '">映射断裂</span>';
      return '<span class="chip">待绑定代码</span>';
    }

    function statusPal(status) {
      if (status === "verified") return { bg: "var(--ok-soft)", fg: "var(--ok)" };
      if (status === "partial") return { bg: "var(--warn-soft)", fg: "var(--warn)" };
      if (status === "gap") return { bg: "var(--danger-soft)", fg: "var(--danger)" };
      return { bg: "var(--bg-subtle)", fg: "var(--ink-secondary)" };
    }

    function livedDot(lived) {
      const lv = normLived(lived);
      return lv === "lived" ? "var(--ok)" : lv === "friction" ? "var(--danger)" : "var(--warn)";
    }

    function refChip(r) {
      const ok = r.exists && r.symbolFound !== false;
      const cls = !ok ? "danger" : r.commitsSinceVerified > 0 ? "warn" : "ok";
      const loc = r.line ? r.file + ":" + r.line : r.file;
      const sym = r.symbol ? " · " + r.symbol : "";
      const tip = !r.exists
        ? "文件不存在"
        : r.symbolFound === false
          ? "文件存在但未找到符号 " + r.symbol
          : r.commitsSinceVerified > 0
            ? r.note + "（自校验后变动 " + r.commitsSinceVerified + " 次：" + r.lastCommitSubject + "）"
            : r.note;
      return '<button type="button" class="chip ' + cls + ' clickable copy-ref" data-loc="' + esc(loc) + '" title="' + esc(tip) + '">' + esc(loc + sym) + "</button>";
    }

    function buildStoryIssueCommand(s) {
      const lvLabel = normLived(s.livedStatus) === "lived" ? "已真用跑通 (lived)" : normLived(s.livedStatus) === "friction" ? "真用别扭 (friction)" : "仅单测未真跑 (untested)";
      const title = "[story] " + s.id + ": " + s.title;
      const body = [
        "## 用户故事（" + s.id + " · " + s.surface + " / " + s.ring + "环）",
        "- 代码就绪：" + s.status + " | 生活跑通：" + lvLabel,
        "**场景**：" + s.scenario,
        "**期望响应**：" + s.expectedResponse,
        "",
        "## 调性与分寸红线（不可违背）",
        s.toneAndMeasure,
        "",
        "## 真实生活体感（livedNote）",
        (s.livedNote || "").trim() || "（尚无真实生活体感记录）",
        "",
        "## 当前体验批注 / 改动诉求",
        (s.feedback || "").trim() || "（请补充具体体验问题与期望改动）",
        "",
        "## 关联代码",
        ...(s.codeRefs || []).map((r) => "- \`" + r.file + "\`" + (r.symbol ? " (" + r.symbol + ")" : "") + " — " + r.note),
        "",
        "## 验收要求",
        "- [ ] 独立 worktree 开发并跑通门禁（typecheck / test / import-check / leak-guard）",
        "- [ ] 合并后重跑 scripts/stories-check.ts 更新 verifiedSha 并复核真实生活跑通态",
      ].join("\\n");
      const sq = (x) => "'" + x.replace(/'/g, "'\\\\''") + "'";
      return "gh issue create --title " + sq(title) + " --label user-story --body " + sq(body);
    }

    function syncTopbarMetrics() {
      const c = summarizeList(stories);
      const codeEl = document.getElementById("chip-code");
      codeEl.textContent = "代码就绪 " + c.verified + "/" + c.total;
      codeEl.className = "chip " + (c.gap > 0 ? "warn" : "ok");

      const livedEl = document.getElementById("chip-lived");
      const lTone = c.friction > 0 ? "danger" : c.lived === 0 && c.total > 0 ? "warn" : c.lived === c.total ? "ok" : "accent";
      livedEl.textContent = "生活跑通 " + c.lived + "/" + c.total + (c.friction ? " · " + c.friction + " 别扭" : "");
      livedEl.className = "chip " + lTone;

      const hlEl = document.getElementById("chip-health");
      hlEl.textContent = c.broken > 0
        ? c.broken + " 断裂 · " + c.drifted + " 待复核"
        : c.drifted > 0
          ? c.fresh + " 鲜 · " + c.drifted + " 待复核 · 0 断裂"
          : "映射全鲜 " + c.fresh + "/" + c.total;
      hlEl.className = "chip " + (c.broken > 0 ? "danger" : c.drifted > 0 ? "warn" : "ok");

      document.getElementById("tc-matrix").textContent = String(c.total);
      document.getElementById("tc-ledger").textContent = String(c.total);
    }

    function openStoryInLedger(storyId) {
      activeSourceFilterId = null;
      quickPreset = "ALL";
      document.getElementById("f-search").value = storyId;
      document.getElementById("f-surface").value = "ALL";
      document.getElementById("f-ring").value = "ALL";
      document.getElementById("f-status").value = "ALL";
      document.getElementById("f-lived").value = "ALL";
      document.getElementById("f-health").value = "ALL";
      renderLedger();
      selectTab("tab-ledger");
      const card = document.querySelector('[data-ledger-story="' + CSS.escape(storyId) + '"]');
      if (card) {
        card.classList.add("is-flash");
        card.scrollIntoView({ behavior: "smooth", block: "center" });
        setTimeout(() => card.classList.remove("is-flash"), 1600);
      }
    }

    function jumpToSourceInLedger(sourceId) {
      activeSourceFilterId = sourceId;
      quickPreset = "ALL";
      document.getElementById("f-search").value = "";
      document.getElementById("f-surface").value = "ALL";
      document.getElementById("f-ring").value = "ALL";
      document.getElementById("f-status").value = "ALL";
      document.getElementById("f-lived").value = "ALL";
      document.getElementById("f-health").value = "ALL";
      renderLedger();
      selectTab("tab-ledger");
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    function jumpToMatrix(mode, value, storyId = null) {
      matrixFilter = { mode, value };
      activeMatrixStoryId = storyId;
      renderMatrixPanel();
      selectTab("tab-matrix");
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    /* Live SVG builders so editing livedStatus/status updates Tab 1 diagrams immediately */
    function buildLiveOverviewSvg() {
      const cAll = summarizeList(stories);
      const ringDefs = new Map(DATA.model.rings.map((r) => [r.id, r]));
      const byRing = (rid) => stories.filter((s) => s.ring === rid);
      const mCounts = summarizeList(byRing("分寸"));
      const bCounts = summarizeList(byRing("底座"));
      const cycleRings = ["办", "读", "参", "觉", "改"];
      const healthOk = cAll.broken === 0;

      const cardW = 198, cardH = 198, gapX = 27, startX = 31, cardY = 140;
      let cycleEdges = "", cycleNodes = "";

      cycleRings.forEach((rid, i) => {
        const def = ringDefs.get(rid);
        const list = byRing(rid);
        const c = summarizeList(list);
        const n = Math.max(1, c.total);
        const x = startX + i * (cardW + gapX);
        const hasRed = c.gap > 0 || c.broken > 0 || c.friction > 0;
        const isTrulyLived = c.total > 0 && !hasRed && c.partial === 0 && c.lived >= Math.ceil(c.total / 2);
        const border = hasRed ? "var(--danger)" : isTrulyLived ? "var(--ok)" : "var(--warn)";
        const subLines = wrapUnits(def ? def.subtitle : "", 24, 2);

        const shown = list.slice(0, 3);
        const extra = Math.max(0, list.length - shown.length);
        const pillW = extra > 0 ? 48 : 54;
        const pillStep = extra > 0 ? 51 : 58;
        let pills = "";
        shown.forEach((st, pIdx) => {
          const pal = statusPal(st.status);
          const px = x + 12 + pIdx * pillStep;
          const py = cardY + 86;
          pills += '<rect x="' + px + '" y="' + py + '" width="' + pillW + '" height="20" rx="5" fill="' + pal.bg + '"/>'
            + '<text x="' + (px + pillW / 2 - 3) + '" y="' + (py + 13.5) + '" text-anchor="middle" font-size="9.2" font-family="var(--font-mono)" font-weight="650" fill="' + pal.fg + '">' + esc(st.id) + '</text>'
            + '<circle cx="' + (px + pillW - 6) + '" cy="' + (py + 10) + '" r="2.8" fill="' + livedDot(st.livedStatus) + '"/>';
        });
        if (extra > 0) {
          pills += '<rect x="' + (x + cardW - 31) + '" y="' + (cardY + 86) + '" width="19" height="20" rx="5" fill="var(--bg-subtle)"/>'
            + '<text x="' + (x + cardW - 21.5) + '" y="' + (cardY + 99.5) + '" text-anchor="middle" font-size="9" font-family="var(--font-mono)" font-weight="650" fill="var(--ink-secondary)">+' + extra + '</text>';
        } else if (list.length === 0) {
          pills += '<text x="' + (x + 12) + '" y="' + (cardY + 100) + '" font-size="10" fill="var(--ink-tertiary)">暂无挂接故事</text>';
        }

        const barX = x + 46, barW = 92, codeBarY = cardY + 125, livedBarY = cardY + 157;
        const codeVerW = Math.round((c.verified / n) * barW);
        const codePartW = Math.round((c.partial / n) * barW);
        const codeGapW = Math.max(0, Math.min(barW - codeVerW - codePartW, Math.round((c.gap / n) * barW)));
        const livedOkW = Math.round((c.lived / n) * barW);
        const livedFricW = Math.max(0, Math.min(barW - livedOkW, Math.round((c.friction / n) * barW)));
        const codeNumColor = c.gap > 0 ? "var(--danger)" : c.partial > 0 ? "var(--warn)" : "var(--ok)";
        const livedNumColor = c.friction > 0 ? "var(--danger)" : c.lived === 0 && c.total > 0 ? "var(--warn)" : "var(--ok)";
        const livedTail = c.friction > 0 ? c.lived + "/" + c.total + "!" : c.lived + "/" + c.total;
        const footText = c.lived === 0 && c.total > 0 ? "尚未真用跑通 · 点击下钻 →" : c.friction > 0 ? c.friction + " 条真用别扭 · 点击下钻 →" : "点击下钻查故事 →";

        cycleNodes += '<g class="svg-click" data-jump-ring="' + esc(rid) + '" role="button" tabindex="0" aria-label="下钻查看 ' + esc(rid) + ' 环故事">'
          + '<rect x="' + x + '" y="' + cardY + '" width="' + cardW + '" height="' + cardH + '" rx="12" fill="var(--bg-surface)" stroke="' + border + '" stroke-width="1.6"/>'
          + '<rect x="' + (x + 12) + '" y="' + (cardY + 12) + '" width="28" height="24" rx="6" fill="var(--accent)"/>'
          + '<text x="' + (x + 26) + '" y="' + (cardY + 28.5) + '" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-ink)">' + esc(rid) + '</text>'
          + '<text x="' + (x + 48) + '" y="' + (cardY + 28) + '" font-size="12.5" font-weight="700" fill="var(--ink-primary)">' + esc((def ? def.title : rid).replace(/^.+?·\\s*/, "")) + '</text>'
          + '<text x="' + (x + 12) + '" y="' + (cardY + 52) + '" font-size="10.2" fill="var(--ink-secondary)">' + esc(subLines[0] || "") + '</text>'
          + (subLines[1] ? '<text x="' + (x + 12) + '" y="' + (cardY + 67) + '" font-size="10.2" fill="var(--ink-secondary)">' + esc(subLines[1]) + '</text>' : "")
          + pills
          + '<text x="' + (x + 12) + '" y="' + (codeBarY + 9) + '" font-size="10" font-weight="650" fill="var(--ink-secondary)">代码</text>'
          + '<rect x="' + barX + '" y="' + (codeBarY + 1) + '" width="' + barW + '" height="9" rx="4.5" fill="var(--bg-track)"/>'
          + (codeVerW > 0 ? '<rect x="' + barX + '" y="' + (codeBarY + 1) + '" width="' + codeVerW + '" height="9" rx="4.5" fill="var(--ok)"/>' : "")
          + (codePartW > 0 ? '<rect x="' + (barX + codeVerW) + '" y="' + (codeBarY + 1) + '" width="' + codePartW + '" height="9" rx="2" fill="var(--warn)"/>' : "")
          + (codeGapW > 0 ? '<rect x="' + (barX + codeVerW + codePartW) + '" y="' + (codeBarY + 1) + '" width="' + codeGapW + '" height="9" rx="2" fill="var(--danger)" fill-opacity="0.85"/>' : "")
          + '<text x="' + (x + cardW - 12) + '" y="' + (codeBarY + 9) + '" text-anchor="end" font-size="10" font-family="var(--font-mono)" font-weight="700" fill="' + codeNumColor + '">' + c.verified + '/' + c.total + '</text>'
          + '<text x="' + (x + 12) + '" y="' + (livedBarY + 9) + '" font-size="10" font-weight="650" fill="var(--ink-secondary)">生活</text>'
          + '<rect x="' + barX + '" y="' + (livedBarY + 1) + '" width="' + barW + '" height="9" rx="4.5" fill="var(--bg-track)" stroke="var(--border)" stroke-width="0.6"/>'
          + (livedOkW > 0 ? '<rect x="' + barX + '" y="' + (livedBarY + 1) + '" width="' + livedOkW + '" height="9" rx="4.5" fill="var(--ok)"/>' : "")
          + (livedFricW > 0 ? '<rect x="' + (barX + livedOkW) + '" y="' + (livedBarY + 1) + '" width="' + livedFricW + '" height="9" rx="2" fill="var(--danger)"/>' : "")
          + '<text x="' + (x + cardW - 12) + '" y="' + (livedBarY + 9) + '" text-anchor="end" font-size="10" font-family="var(--font-mono)" font-weight="700" fill="' + livedNumColor + '">' + esc(livedTail) + '</text>'
          + '<text x="' + (x + 12) + '" y="' + (cardY + cardH - 12) + '" font-size="9.5" fill="var(--ink-tertiary)">' + esc(footText) + '</text>'
          + '</g>';

        if (i < cycleRings.length - 1) {
          const midY = cardY + cardH / 2;
          cycleEdges += '<line x1="' + (x + cardW) + '" y1="' + midY + '" x2="' + (x + cardW + gapX - 2) + '" y2="' + midY + '" stroke="var(--accent)" stroke-width="1.8" marker-end="url(#st-arr-main)"/>';
        }
      });

      const firstCx = startX + cardW / 2;
      const lastCx = startX + 4 * (cardW + gapX) + cardW / 2;
      const loopY = cardY + cardH + 24;
      const g = computeLiveGravity();
      const gY = 402, baseY = 474;
      const gTone = g.level === "skewed"
        ? { bg: "var(--danger-soft)", fg: "var(--danger)", badge: "重心偏移" }
        : g.level === "watch"
          ? { bg: "var(--warn-soft)", fg: "var(--warn)", badge: "重心观察" }
          : { bg: "var(--ok-soft)", fg: "var(--ok)", badge: "重心均衡" };
      const mBadgeTone = mCounts.gap > 0 || mCounts.friction > 0 ? "danger" : mCounts.lived > 0 ? "ok" : "warn";

      return '<svg class="story-svg" viewBox="0 0 1160 546" role="img" aria-label="UnTread 五环双轨全景与重心偏移监测图">'
        + '<defs><marker id="st-arr-main" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto"><path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--accent)"/></marker>'
        + '<marker id="st-arr-ok" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto"><path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--ok)"/></marker></defs>'
        + '<g class="svg-click" data-jump-ring="分寸" role="button" tabindex="0" aria-label="查看分寸横切守门故事">'
        + '<rect x="14" y="14" width="1132" height="74" rx="13" fill="var(--warn-soft)" fill-opacity="0.45" stroke="var(--warn)" stroke-opacity="0.55" stroke-dasharray="5 4"/>'
        + '<rect x="24" y="22" width="1112" height="58" rx="10" fill="var(--bg-surface)" stroke="var(--warn)" stroke-width="1.3"/>'
        + '<rect x="38" y="32" width="44" height="22" rx="6" fill="var(--warn-soft)"/>'
        + '<text x="60" y="47" text-anchor="middle" font-size="11" font-weight="700" fill="var(--warn)">分寸</text>'
        + '<text x="92" y="47" font-size="13.5" font-weight="700" fill="var(--ink-primary)">横切守门 · 先安静、不绕着苦转、两段式惯性、口吻按人调、称谓用「用户」</text>'
        + '<text x="38" y="68" font-size="10.8" fill="var(--ink-secondary)">00-why.md §0.4 + PD-01/PD-02/PD-03：主动看、克制说；不把单测绿当体验成</text>'
        + '<rect x="814" y="35" width="308" height="30" rx="7" fill="var(--' + mBadgeTone + '-soft)"/>'
        + '<text x="968" y="54" text-anchor="middle" font-size="10.8" font-family="var(--font-mono)" font-weight="650" fill="var(--' + mBadgeTone + ')">代码 ' + mCounts.verified + '/' + mCounts.total + ' · 生活 ' + mCounts.lived + '/' + mCounts.total + ' · 点击下钻 →</text></g>'
        + '<rect x="14" y="102" width="1132" height="286" rx="14" fill="var(--accent-soft)" fill-opacity="0.30" stroke="var(--accent)" stroke-opacity="0.45"/>'
        + '<text x="31" y="125" font-size="11.5" font-weight="700" fill="var(--accent)">五环双轨全景 · 办 → 读 → 参 → 觉 → 改（上轨=代码就绪 · 下轨=生活跑通 · 胶囊右点：绿=已跑通 / 橙=未真跑 / 红=别扭）</text>'
        + cycleEdges + cycleNodes
        + '<path d="M ' + lastCx + ' ' + (cardY + cardH) + ' L ' + lastCx + ' ' + loopY + ' L ' + firstCx + ' ' + loopY + ' L ' + firstCx + ' ' + (cardY + cardH + 2) + '" fill="none" stroke="var(--ok)" stroke-width="1.6" stroke-dasharray="5 3" marker-end="url(#st-arr-ok)"/>'
        + '<rect x="448" y="' + (loopY - 12) + '" width="264" height="24" rx="12" fill="var(--bg-surface)" stroke="var(--ok)" stroke-opacity="0.55"/>'
        + '<text x="580" y="' + (loopY + 4) + '" text-anchor="middle" font-size="11" font-weight="650" fill="var(--ok)">红尘里修 · 回到办事验证改得怎样</text>'
        + '<rect x="14" y="' + gY + '" width="1132" height="58" rx="12" fill="' + gTone.bg + '" stroke="' + gTone.fg + '" stroke-width="1.4"/>'
        + '<rect x="28" y="' + (gY + 11) + '" width="72" height="22" rx="6" fill="' + gTone.fg + '"/>'
        + '<text x="64" y="' + (gY + 26) + '" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-ink)">' + esc(gTone.badge) + '</text>'
        + '<text x="112" y="' + (gY + 26) + '" font-size="12.5" font-weight="700" fill="var(--ink-primary)">' + esc(truncateUnits(g.headline, 128)) + '</text>'
        + '<text x="28" y="' + (gY + 47) + '" font-size="10.8" fill="var(--ink-secondary)">' + esc(truncateUnits(g.detail, 146)) + '</text>'
        + '<g class="svg-click" data-jump-surface="系统与渠道" role="button" tabindex="0" aria-label="查看系统与渠道底座故事">'
        + '<rect x="14" y="' + baseY + '" width="1132" height="58" rx="12" fill="var(--bg-surface)" stroke="' + (healthOk ? "var(--border-strong)" : "var(--danger)") + '" stroke-width="1.4"/>'
        + '<text x="32" y="' + (baseY + 24) + '" font-size="13" font-weight="700" fill="var(--ink-primary)">系统与安全底座（底座环：代码 ' + bCounts.verified + '/' + bCounts.total + ' · 生活 ' + bCounts.lived + '/' + bCounts.total + '）</text>'
        + '<text x="32" y="' + (baseY + 44) + '" font-size="10.8" fill="var(--ink-secondary)">7×24 launchd 常驻 · 胶水全审计 · 密钥只写不读 · self/ 硬隔离 · 对外发信 L2 审批 · D 级红线用户亲批</text>'
        + '<rect x="742" y="' + (baseY + 15) + '" width="388" height="28" rx="7" fill="' + (healthOk ? "var(--bg-subtle)" : "var(--danger-soft)") + '"/>'
        + '<text x="936" y="' + (baseY + 33) + '" text-anchor="middle" font-size="10.8" font-family="var(--font-mono)" font-weight="650" fill="' + (healthOk ? "var(--ink-primary)" : "var(--danger)") + '">全局 代码 ' + cAll.verified + '/' + cAll.total + ' · 生活 ' + cAll.lived + '/' + cAll.total + ' · ' + cAll.drifted + ' 待复核 · ' + cAll.broken + ' 断裂</text></g>'
        + '</svg>';
    }

    function buildLiveSourcesSvg() {
      const byId = new Map(stories.map((s) => [s.id, s]));
      const sources = DATA.model.understandingSources || [];
      const padX = 15, gapX = 15, cardW = 214, cardY = 44, cardH = 228;
      let cards = "", arrows = "";
      let codeReadySources = 0, livedFlowSources = 0;

      sources.forEach((src, idx) => {
        const x = padX + idx * (cardW + gapX);
        const cx = x + cardW / 2;
        const matched = src.declaredStoryIds.map((id) => byId.get(id)).filter(Boolean);
        const c = summarizeList(matched);
        const codeState = c.total === 0 ? "blocked" : c.verified === c.total ? "ready" : (c.verified > 0 || c.partial > 0) ? "partial" : "blocked";
        const livedState = c.total === 0 ? "untested" : c.friction > 0 ? "friction" : c.lived === c.total ? "flowing" : c.lived > 0 ? "partial" : "untested";
        if (codeState === "ready") codeReadySources++;
        if (livedState === "flowing" || livedState === "partial") livedFlowSources++;

        const cBadge = codeState === "ready"
          ? { bg: "var(--ok-soft)", fg: "var(--ok)", label: "代码齐 " + c.verified + "/" + c.total }
          : codeState === "partial"
            ? { bg: "var(--warn-soft)", fg: "var(--warn)", label: "代码半通 " + c.verified + "/" + c.total }
            : { bg: "var(--danger-soft)", fg: "var(--danger)", label: "代码未通 " + c.verified + "/" + c.total };
        const lBadge = livedState === "flowing"
          ? { bg: "var(--ok-soft)", fg: "var(--ok)", label: "生活已通 " + c.lived + "/" + c.total }
          : livedState === "partial"
            ? { bg: "var(--accent-soft)", fg: "var(--accent)", label: "生活部分 " + c.lived + "/" + c.total }
            : livedState === "friction"
              ? { bg: "var(--danger-soft)", fg: "var(--danger)", label: "真用别扭 " + c.friction + " · 通 " + c.lived + "/" + c.total }
              : { bg: "var(--warn-soft)", fg: "var(--warn)", label: "未真用验 " + c.lived + "/" + c.total };
        const border = (livedState === "friction" || codeState === "blocked") ? "var(--danger)" : livedState === "flowing" ? "var(--ok)" : "var(--warn)";
        const watchLines = wrapUnits(src.watches, 27, 2);
        const mechLine = truncateUnits(src.mechanism, 27);

        const hasExtra = matched.length > 6;
        const shown = hasExtra ? matched.slice(0, 5) : matched.slice(0, 6);
        const extraN = matched.length - shown.length;
        const pillW = 58, pillH = 21;
        let pills = "";
        shown.forEach((st, pIdx) => {
          const pal = statusPal(st.status);
          const col = pIdx % 3, row = Math.floor(pIdx / 3);
          const px = x + 12 + col * (pillW + 6);
          const py = cardY + 102 + row * (pillH + 6);
          pills += '<rect x="' + px + '" y="' + py + '" width="' + pillW + '" height="' + pillH + '" rx="5" fill="' + pal.bg + '"/>'
            + '<text x="' + (px + pillW / 2 - 3) + '" y="' + (py + 14) + '" text-anchor="middle" font-size="9.5" font-family="var(--font-mono)" font-weight="700" fill="' + pal.fg + '">' + esc(st.id) + '</text>'
            + '<circle cx="' + (px + pillW - 6.5) + '" cy="' + (py + 10.5) + '" r="2.7" fill="' + livedDot(st.livedStatus) + '"/>';
        });
        if (hasExtra) {
          const px = x + 12 + 2 * (pillW + 6), py = cardY + 102 + (pillH + 6);
          pills += '<rect x="' + px + '" y="' + py + '" width="' + pillW + '" height="' + pillH + '" rx="5" fill="var(--bg-subtle)"/>'
            + '<text x="' + (px + pillW / 2) + '" y="' + (py + 14) + '" text-anchor="middle" font-size="9.5" font-family="var(--font-mono)" font-weight="700" fill="var(--ink-secondary)">+' + extraN + '</text>';
        } else if (shown.length === 0) {
          pills += '<text x="' + (x + 12) + '" y="' + (cardY + 118) + '" font-size="10" fill="var(--ink-tertiary)">暂无挂接故事</text>';
        }

        cards += '<g class="svg-click" data-jump-source="' + esc(src.id) + '" role="button" tabindex="0" aria-label="下钻查看 ' + esc(src.title) + ' 关联故事">'
          + '<rect x="' + x + '" y="' + cardY + '" width="' + cardW + '" height="' + cardH + '" rx="12" fill="var(--bg-surface)" stroke="' + border + '" stroke-width="1.5"/>'
          + '<text x="' + (x + 12) + '" y="' + (cardY + 24) + '" font-size="13" font-weight="700" fill="var(--ink-primary)">' + esc(src.title) + '</text>'
          + '<rect x="' + (x + cardW - 54) + '" y="' + (cardY + 10) + '" width="42" height="19" rx="5" fill="var(--bg-subtle)"/>'
          + '<text x="' + (x + cardW - 33) + '" y="' + (cardY + 23) + '" text-anchor="middle" font-size="9.5" font-family="var(--font-mono)" font-weight="650" fill="var(--ink-secondary)">§0.3</text>'
          + '<text x="' + (x + 12) + '" y="' + (cardY + 46) + '" font-size="10.2" fill="var(--ink-secondary)">' + esc(watchLines[0] || "") + '</text>'
          + (watchLines[1] ? '<text x="' + (x + 12) + '" y="' + (cardY + 61) + '" font-size="10.2" fill="var(--ink-secondary)">' + esc(watchLines[1]) + '</text>' : "")
          + '<text x="' + (x + 12) + '" y="' + (cardY + 84) + '" font-size="9.8" fill="var(--ink-tertiary)">通道：' + esc(mechLine) + '</text>'
          + pills
          + '<rect x="' + (x + 12) + '" y="' + (cardY + 162) + '" width="' + (cardW - 24) + '" height="22" rx="6" fill="' + cBadge.bg + '"/>'
          + '<text x="' + (x + cardW / 2) + '" y="' + (cardY + 176.5) + '" text-anchor="middle" font-size="10.2" font-family="var(--font-mono)" font-weight="650" fill="' + cBadge.fg + '">' + esc(cBadge.label) + '</text>'
          + '<rect x="' + (x + 12) + '" y="' + (cardY + 190) + '" width="' + (cardW - 24) + '" height="24" rx="6" fill="' + lBadge.bg + '"/>'
          + '<text x="' + (x + cardW / 2) + '" y="' + (cardY + 205.5) + '" text-anchor="middle" font-size="10.2" font-family="var(--font-mono)" font-weight="700" fill="' + lBadge.fg + '">' + esc(lBadge.label) + '</text>'
          + '</g>';

        const arrowStroke = (livedState === "flowing" || livedState === "partial") ? "var(--ok)" : livedState === "friction" ? "var(--danger)" : "var(--ink-tertiary)";
        const dash = livedState === "flowing" ? "" : ' stroke-dasharray="4 3"';
        arrows += '<line x1="' + cx + '" y1="' + (cardY + cardH) + '" x2="' + cx + '" y2="296" stroke="' + arrowStroke + '" stroke-width="1.6"' + dash + ' marker-end="url(#src-arr)"/>';
      });

      const busY = 298;
      return '<svg class="story-svg" viewBox="0 0 1160 364" role="img" aria-label="00-why.md §0.3 五类读懂我来源通断盘">'
        + '<defs><marker id="src-arr" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--accent)"/></marker></defs>'
        + '<text x="16" y="27" font-size="12" font-weight="700" fill="var(--accent)">00-why.md §0.3 五类「读懂我」来源通断盘（点击任意通道下钻对应故事 · 实线=生活已通 / 虚线=未真跑或别扭）</text>'
        + cards + arrows
        + '<rect x="15" y="' + busY + '" width="1130" height="52" rx="11" fill="var(--accent-soft)" fill-opacity="0.42" stroke="var(--accent)" stroke-opacity="0.5"/>'
        + '<text x="32" y="' + (busY + 22) + '" font-size="12.5" font-weight="700" fill="var(--ink-primary)">汇入「带证据的理解」（§0.3：不等你开口主动看 · 说要克制 · 来源默认关由你开 · 知足不贪多）</text>'
        + '<text x="32" y="' + (busY + 40) + '" font-size="10.8" fill="var(--ink-secondary)">每一条理解都说得出原始出处，看得见、改得了、删得掉、随时放下；不借分析他人评判亲友</text>'
        + '<rect x="854" y="' + (busY + 12) + '" width="276" height="28" rx="7" fill="var(--bg-surface)" stroke="var(--border-strong)"/>'
        + '<text x="992" y="' + (busY + 30) + '" text-anchor="middle" font-size="10.8" font-family="var(--font-mono)" font-weight="700" fill="var(--accent)">5 通道：代码齐 ' + codeReadySources + '/5 · 生活有通 ' + livedFlowSources + '/5</text>'
        + '</svg>';
    }

    /* Tab 1: 00-why Vision Console */
    function renderOverview(refreshSvgs = false) {
      const cAll = summarizeList(stories);
      const codeTone = cAll.gap > 0 ? "warn" : "ok";
      const livedTone = cAll.friction > 0 ? "danger" : cAll.lived === 0 && cAll.total > 0 ? "warn" : cAll.lived === cAll.total ? "ok" : "accent";
      const fakeGreen = stories.filter((x) => x.status === "verified" && normLived(x.livedStatus) !== "lived").length;

      document.getElementById("mount-dual-track-cards").innerHTML = \`
        <div class="track-card tone-\${codeTone}">
          <div class="track-head"><span>代码就绪（机械校验）</span><span class="chip \${codeTone}">status</span></div>
          <div class="track-num">\${cAll.verified}/\${cAll.total}</div>
          <div class="track-sub">已验证 \${cAll.verified} · 部分 \${cAll.partial} · 缺口 \${cAll.gap}\${cAll.idea ? " · 构想 " + cAll.idea : ""}</div>
        </div>
        <div class="track-card tone-\${livedTone === "accent" ? "warn" : livedTone}">
          <div class="track-head"><span>生活真跑通（真实体感）</span><span class="chip \${livedTone}">livedStatus</span></div>
          <div class="track-num">\${cAll.lived}/\${cAll.total}</div>
          <div class="track-sub">已跑通 \${cAll.lived} · 未真跑 \${cAll.untested} · 别扭 \${cAll.friction}\${fakeGreen > 0 ? " · 代码绿未真跑 " + fakeGreen : ""}</div>
        </div>
      \`;

      if (refreshSvgs) {
        document.getElementById("overview-svg-host").innerHTML = buildLiveOverviewSvg();
        document.getElementById("sources-svg-host").innerHTML = buildLiveSourcesSvg();
        bindOverviewSvg();
        bindSourcesSvg();
      }

      // Live 4-question anti-drift self-check cards
      const g = computeLiveGravity();
      const byId = new Map(stories.map((s) => [s.id, s]));
      const antiKpi = ["US-03", "US-11", "US-26"].map((id) => byId.get(id)).filter(Boolean);
      const antiReady = antiKpi.filter((x) => x.status === "verified").length;
      const antiLived = antiKpi.filter((x) => normLived(x.livedStatus) === "lived").length;
      const stepBack = stories.filter((x) => x.ring === "觉" || x.ring === "改");
      const sbLived = stepBack.filter((x) => normLived(x.livedStatus) === "lived").length;
      const sbFric = stepBack.filter((x) => normLived(x.livedStatus) === "friction").length;
      const liveSignals = [
        {
          label: "办+底座占比 " + Math.round(g.workBaseShare * 100) + "%（" + g.workBaseCount + "/" + g.totalStories + "）",
          tone: g.workBaseShare >= 0.45 ? "danger" : g.workBaseShare >= 0.38 ? "warn" : "ok",
        },
        {
          label: antiKpi.length ? "守门故事代码齐 " + antiReady + "/" + antiKpi.length + " · 生活通 " + antiLived + "/" + antiKpi.length : "按 §0.5 / §0.7 逐条核对",
          tone: antiKpi.length && antiLived === antiKpi.length ? "ok" : "warn",
        },
        {
          label: "觉/改环生活跑通 " + sbLived + "/" + stepBack.length + (sbFric ? " · " + sbFric + " 别扭" : ""),
          tone: stepBack.length && sbLived === stepBack.length ? "ok" : (sbFric > 0 || sbLived === 0) ? "danger" : "warn",
        },
        {
          label: "代码绿未真跑 " + fakeGreen + " 条 · 真用别扭 " + cAll.friction + " 条",
          tone: cAll.friction > 0 ? "danger" : fakeGreen > 0 ? "warn" : "ok",
        },
      ];
      document.getElementById("mount-drift-checks").innerHTML = (DATA.model.driftChecks || []).map((dc, i) => {
        const sig = liveSignals[i] || { label: dc.signalLabel, tone: dc.signalTone };
        return \`<article class="drift-card tone-\${esc(sig.tone)}">
          <div class="drift-head">
            <span class="drift-title">\${esc(dc.title)}</span>
            <span class="chip">\${esc(dc.ref)}</span>
          </div>
          <p class="drift-q">\${esc(dc.question)}</p>
          <div class="drift-sig"><span class="chip \${esc(sig.tone)}">\${esc(sig.label)}</span></div>
        </article>\`;
      }).join("");

      const host = document.getElementById("mount-overview-surfaces");
      host.innerHTML = DATA.model.surfaces.map((sf) => {
        const list = stories.filter((s) => s.surface === sf.id);
        const c = summarizeList(list);
        const n = Math.max(1, c.total);
        return \`<article class="sf-card">
          <div class="sf-head">
            <div>
              <h3 class="sf-title">\${esc(sf.id)}</h3>
              <div class="sf-sub">\${esc(sf.tagline)}</div>
            </div>
            <span class="chip accent">\${c.total} 故事</span>
          </div>
          <p class="sf-role">\${esc(sf.role)}</p>
          <div class="sf-guard"><strong>守门分寸：</strong>\${esc(sf.guardrail)}</div>
          <div class="dual-bars">
            <div class="dual-bar-row">
              <span class="dual-bar-label">代码</span>
              <div class="cov-bar" title="代码已验证 \${c.verified} / 部分 \${c.partial} / 缺口 \${c.gap} / 构想 \${c.idea}">
                <div class="seg-v" style="width:\${(c.verified / n) * 100}%"></div>
                <div class="seg-p" style="width:\${(c.partial / n) * 100}%"></div>
                <div class="seg-g" style="width:\${(c.gap / n) * 100}%"></div>
                <div class="seg-i" style="width:\${(c.idea / n) * 100}%"></div>
              </div>
              <span class="dual-bar-val">\${c.verified}/\${c.total}</span>
            </div>
            <div class="dual-bar-row">
              <span class="dual-bar-label">生活</span>
              <div class="cov-bar" title="生活已跑通 \${c.lived} / 真用别扭 \${c.friction} / 未真跑 \${c.untested}">
                <div class="seg-lived" style="width:\${(c.lived / n) * 100}%"></div>
                <div class="seg-fric" style="width:\${(c.friction / n) * 100}%"></div>
                <div class="seg-untest" style="width:\${(c.untested / n) * 100}%"></div>
              </div>
              <span class="dual-bar-val">\${c.lived}/\${c.total}</span>
            </div>
          </div>
          <div class="sf-foot">
            <span class="chip \${c.friction > 0 ? "danger" : c.lived === 0 && c.total > 0 ? "warn" : "ok"}">生活 \${c.lived} 通 · \${c.untested} 未跑\${c.friction ? " · " + c.friction + " 别扭" : ""}</span>
            <button type="button" class="btn btn-sm" data-ov-surface="\${esc(sf.id)}">看矩阵与故事 →</button>
          </div>
        </article>\`;
      }).join("");

      document.getElementById("mount-overview-vision").innerHTML = DATA.visionAnchors.map((v) => \`
        <div class="vision-item">
          <strong>\${esc(v.id)} · \${esc(v.title)}</strong>
          <div>\${esc(v.rule)}</div>
        </div>\`).join("");

      host.querySelectorAll("[data-ov-surface]").forEach((btn) => {
        btn.addEventListener("click", () => jumpToMatrix("surface", btn.getAttribute("data-ov-surface")));
      });
    }

    function bindOverviewSvg() {
      const svgHost = document.getElementById("overview-svg-host");
      svgHost.querySelectorAll("[data-jump-ring]").forEach((el) => {
        const go = () => jumpToMatrix("ring", el.getAttribute("data-jump-ring"));
        el.addEventListener("click", go);
        el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
      });
      svgHost.querySelectorAll("[data-jump-surface]").forEach((el) => {
        const go = () => jumpToMatrix("surface", el.getAttribute("data-jump-surface"));
        el.addEventListener("click", go);
        el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
      });
    }

    function bindSourcesSvg() {
      const svgHost = document.getElementById("sources-svg-host");
      svgHost.querySelectorAll("[data-jump-source]").forEach((el) => {
        const go = () => jumpToSourceInLedger(el.getAttribute("data-jump-source"));
        el.addEventListener("click", go);
        el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
      });
    }

    /* Tab 2: Matrix & Focus Drill-down */
    function bindMatrixSvg() {
      const svgHost = document.getElementById("matrix-svg-host");
      svgHost.querySelectorAll("[data-matrix-surface]").forEach((el) => {
        const go = () => {
          matrixFilter = { mode: "surface", value: el.getAttribute("data-matrix-surface") };
          activeMatrixStoryId = null;
          renderMatrixPanel();
        };
        el.addEventListener("click", go);
        el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
      });
      svgHost.querySelectorAll("[data-matrix-ring]").forEach((el) => {
        const go = () => {
          matrixFilter = { mode: "ring", value: el.getAttribute("data-matrix-ring") };
          activeMatrixStoryId = null;
          renderMatrixPanel();
        };
        el.addEventListener("click", go);
        el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
      });
      svgHost.querySelectorAll(".matrix-story-pill").forEach((el) => {
        const go = () => {
          const sid = el.getAttribute("data-story-id");
          const sf = el.getAttribute("data-surface");
          matrixFilter = { mode: "surface", value: sf };
          activeMatrixStoryId = sid;
          renderMatrixPanel(true);
        };
        el.addEventListener("click", go);
        el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
      });
    }

    function renderMatrixPanel(scrollHit = false) {
      const svgHost = document.getElementById("matrix-svg-host");
      svgHost.querySelectorAll(".matrix-story-pill").forEach((p) => {
        p.classList.toggle("is-active", p.getAttribute("data-story-id") === activeMatrixStoryId);
      });

      const pillsMount = document.getElementById("mount-matrix-pills");
      const presets = [
        { mode: "ALL", value: "", label: "全部", count: stories.length },
        { mode: "lived", value: "lived", label: "生活已跑通", count: stories.filter((s) => normLived(s.livedStatus) === "lived").length },
        { mode: "friction", value: "friction", label: "真用别扭", count: stories.filter((s) => normLived(s.livedStatus) === "friction").length },
        { mode: "untested", value: "untested", label: "未真跑", count: stories.filter((s) => normLived(s.livedStatus) === "untested").length },
        { mode: "gap", value: "gap", label: "代码缺口", count: stories.filter((s) => s.status === "gap").length },
        { mode: "drifted", value: "drifted", label: "待复核", count: stories.filter((s) => s.health === "drifted").length },
        ...DATA.model.surfaces.map((sf) => ({ mode: "surface", value: sf.id, label: sf.id, count: stories.filter((s) => s.surface === sf.id).length })),
      ];
      const activeRingChip = matrixFilter.mode === "ring"
        ? \`<button type="button" class="pill-btn" data-mp-mode="ALL" data-mp-val="" aria-pressed="true"><span>已选：\${esc(matrixFilter.value)}环</span><span class="pill-sub">× 清除</span></button>\`
        : "";

      pillsMount.innerHTML = presets.map((p) => {
        const on = matrixFilter.mode === p.mode && matrixFilter.value === p.value;
        return \`<button type="button" class="pill-btn" data-mp-mode="\${esc(p.mode)}" data-mp-val="\${esc(p.value)}" aria-pressed="\${on ? "true" : "false"}">
          <span>\${esc(p.label)}</span><span class="pill-sub">\${p.count}</span>
        </button>\`;
      }).join("") + activeRingChip;

      pillsMount.querySelectorAll("[data-mp-mode]").forEach((btn) => {
        btn.addEventListener("click", () => {
          matrixFilter = { mode: btn.getAttribute("data-mp-mode"), value: btn.getAttribute("data-mp-val") };
          activeMatrixStoryId = null;
          renderMatrixPanel();
        });
      });

      const list = stories.filter((s) => {
        if (matrixFilter.mode === "surface") return s.surface === matrixFilter.value;
        if (matrixFilter.mode === "ring") return s.ring === matrixFilter.value;
        if (matrixFilter.mode === "gap") return s.status === "gap";
        if (matrixFilter.mode === "drifted") return s.health === "drifted";
        if (matrixFilter.mode === "lived") return normLived(s.livedStatus) === "lived";
        if (matrixFilter.mode === "friction") return normLived(s.livedStatus) === "friction";
        if (matrixFilter.mode === "untested") return normLived(s.livedStatus) === "untested";
        return true;
      });

      const focusMount = document.getElementById("mount-matrix-focus");
      focusMount.innerHTML = list.map((s) => \`
        <article class="focus-card st-\${esc(s.status)}\${s.id === activeMatrixStoryId ? " is-highlighted" : ""}" data-focus-story="\${esc(s.id)}">
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px">
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
              <span class="story-id">\${esc(s.id)}</span>
              <span class="chip accent">\${esc(s.surface)}</span>
              <span class="chip">\${esc(s.ring)}环</span>
              \${s.issue ? '<span class="chip accent">' + esc(s.issue) + '</span>' : ""}
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:5px">\${statusChip(s.status)}\${livedChip(s.livedStatus)}\${healthChip(s)}</div>
          </div>
          <div class="story-title">\${esc(s.title)}</div>
          <div style="font-size:12.5px;color:var(--ink-secondary)"><strong>期望：</strong>\${esc(s.expectedResponse)}</div>
          <div class="mod-gate">分寸红线：\${esc(s.toneAndMeasure)}</div>
          \${s.livedNote ? '<div style="font-size:12px;color:var(--ink-primary)"><strong>生活体感：</strong>' + esc(s.livedNote) + '</div>' : ""}
          \${s.feedback ? '<div style="font-size:12px;color:var(--ink-secondary)"><strong>批注：</strong>' + esc(s.feedback) + '</div>' : ""}
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;margin-top:auto;padding-top:6px;border-top:1px solid var(--border)">
            <div class="anchor-list">\${(s.checkedCodeRefs || []).slice(0, 2).map(refChip).join("") || '<span class="chip">待绑定代码</span>'}</div>
            <button type="button" class="btn btn-sm" data-open-ledger="\${esc(s.id)}">去全账本批注 →</button>
          </div>
        </article>\`).join("") || '<p style="color:var(--ink-secondary)">当前筛选下暂无故事。</p>';

      focusMount.querySelectorAll("[data-open-ledger]").forEach((btn) => {
        btn.addEventListener("click", () => openStoryInLedger(btn.getAttribute("data-open-ledger")));
      });
      bindCopyRefs(focusMount);

      if (scrollHit && activeMatrixStoryId) {
        const hit = focusMount.querySelector('[data-focus-story="' + CSS.escape(activeMatrixStoryId) + '"]');
        if (hit) hit.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }

    /* Tab 3: Core User Journeys */
    function selectJourneyStep(idx) {
      activeStepIdx = idx;
      const mount = document.getElementById("mount-journeys");
      mount.querySelectorAll(".journey-step-node").forEach((n) => {
        n.classList.toggle("is-selected", Number(n.getAttribute("data-step-idx")) === idx);
      });
      mount.querySelectorAll(".flow-step-card").forEach((c) => {
        c.classList.toggle("is-selected", Number(c.getAttribute("data-step-card")) === idx);
      });
    }

    function renderJourneysPanel() {
      const mount = document.getElementById("mount-journeys");
      const journeys = DATA.model.journeys || [];
      const journey = journeys.find((j) => j.id === activeJourneyId) || journeys[0];
      if (!journey) return;

      const byId = new Map(stories.map((s) => [s.id, s]));
      const pills = journeys.map((j, i) => {
        const liveLived = j.steps.filter((st) => {
          const live = byId.get(st.storyId);
          return live ? normLived(live.livedStatus) === "lived" : st.livedStatus === "lived";
        }).length;
        const liveGaps = j.steps.filter((st) => {
          const live = byId.get(st.storyId);
          return live ? live.status === "gap" : st.status === "gap";
        }).length;
        return \`<button type="button" class="pill-btn" data-select-journey="\${esc(j.id)}" aria-pressed="\${j.id === journey.id ? "true" : "false"}">
          <span>\${i + 1}. \${esc(j.title)}</span>
          <span class="pill-sub">\${j.steps.length} 步 · 生活 \${liveLived}/\${j.steps.length}\${liveGaps ? " · " + liveGaps + " 缺" : ""}</span>
        </button>\`;
      }).join("");

      const stepCards = journey.steps.map((st, idx) => {
        const live = byId.get(st.storyId);
        const curStatus = live ? live.status : st.status;
        const curLived = live ? normLived(live.livedStatus) : st.livedStatus;
        const curRefs = live ? live.checkedCodeRefs : [];
        return \`<article class="flow-step-card\${idx === activeStepIdx ? " is-selected" : ""}" data-step-card="\${idx}">
          <div class="step-head">
            <span class="step-num">\${String(idx + 1).padStart(2, "0")}</span>
            <span class="chip accent">\${esc(st.surface)} · \${esc(st.ring)}环</span>
            <span class="story-id">\${esc(st.storyId)}</span>
            \${statusChip(curStatus)}
            \${livedChip(curLived)}
            \${live ? healthChip(live) : ""}
          </div>
          <div class="step-title">\${esc(st.title)}</div>
          <p class="step-action"><strong>用户此刻：</strong>\${esc(st.userMoment)}</p>
          <p class="step-action"><strong>UT 响应：</strong>\${esc(st.utAction)}</p>
          <div class="mod-gate">调性红线：\${esc(st.guardrail)}</div>
          \${live && live.livedNote ? '<div style="font-size:12px;color:var(--ink-primary)"><strong>生活体感：</strong>' + esc(live.livedNote) + '</div>' : ""}
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;margin-top:auto">
            <div class="anchor-list">\${curRefs.length ? curRefs.map(refChip).join("") : '<span class="chip">待绑定代码</span>'}</div>
            \${live ? '<button type="button" class="btn btn-sm" data-j-open="' + esc(st.storyId) + '">在账本中标记体感 →</button>' : ""}
          </div>
        </article>\`;
      }).join("");

      mount.innerHTML = \`
        <div class="pill-bar" role="group" aria-label="选择核心用户旅程">\${pills}</div>
        <section class="card">
          <div class="card-head">
            <h2>\${esc(journey.title)}</h2>
            <span class="hint">\${esc(journey.subtitle)}</span>
          </div>
          <div class="flow-meta-grid" style="margin-bottom:12px">
            <div class="flow-meta-box"><div class="fm-k">触发时刻</div><div>\${esc(journey.trigger)}</div></div>
            <div class="flow-meta-box"><div class="fm-k">预期离苦体验</div><div>\${esc(journey.outcome)}</div></div>
            <div class="flow-meta-box" style="background:var(--warn-soft)"><div class="fm-k" style="color:var(--warn)">调性与红线关键点</div><div>\${esc(journey.toneHighlight)}</div></div>
          </div>
          <div class="diagram-frame">\${JOURNEY_SVGS[journey.id] || ""}</div>
        </section>
        <section class="flow-step-list" aria-label="旅程逐步解剖">\${stepCards}</section>
      \`;

      mount.querySelectorAll("[data-select-journey]").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeJourneyId = btn.getAttribute("data-select-journey");
          activeStepIdx = 0;
          renderJourneysPanel();
        });
      });
      mount.querySelectorAll(".journey-step-node").forEach((n) => {
        const hit = () => {
          const idx = Number(n.getAttribute("data-step-idx"));
          selectJourneyStep(idx);
          const card = mount.querySelector('[data-step-card="' + idx + '"]');
          if (card) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
        };
        n.addEventListener("click", hit);
        n.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); hit(); } });
      });
      mount.querySelectorAll(".flow-step-card").forEach((c) => {
        c.addEventListener("click", (e) => {
          if (e.target.closest("button")) return;
          selectJourneyStep(Number(c.getAttribute("data-step-card")));
        });
      });
      mount.querySelectorAll("[data-j-open]").forEach((btn) => {
        btn.addEventListener("click", () => openStoryInLedger(btn.getAttribute("data-j-open")));
      });
      bindCopyRefs(mount);
    }

    /* Tab 4: Full Story Ledger & Live Feedback */
    function bindCopyRefs(root) {
      root.querySelectorAll(".copy-ref").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          try {
            await navigator.clipboard.writeText(btn.dataset.loc);
            showToast("已复制路径 " + btn.dataset.loc);
          } catch (_) {
            showToast("复制失败，请检查剪贴板权限");
          }
        });
      });
    }

    function renderSourceFilterBanner() {
      const mount = document.getElementById("mount-source-filter");
      if (!activeSourceFilterId) {
        mount.innerHTML = "";
        return;
      }
      const src = (DATA.model.understandingSources || []).find((x) => x.id === activeSourceFilterId);
      if (!src) {
        mount.innerHTML = "";
        return;
      }
      mount.innerHTML = \`<div class="source-filter-banner">
        <div><strong>已按 §0.3 读懂来源下钻：</strong>\${esc(src.title)}（\${esc(src.section)}）— \${esc(src.watches)}</div>
        <button type="button" class="btn btn-sm" id="btn-clear-source-filter">清除来源筛选 ×</button>
      </div>\`;
      document.getElementById("btn-clear-source-filter").addEventListener("click", () => {
        activeSourceFilterId = null;
        renderLedger();
      });
    }

    function renderLedgerQuickBar() {
      const mount = document.getElementById("mount-ledger-quick");
      const items = [
        { id: "ALL", label: "全部", n: stories.length },
        { id: "FAKE_GREEN", label: "代码绿但未真跑", n: stories.filter((s) => s.status === "verified" && normLived(s.livedStatus) !== "lived").length },
        { id: "LIVED", label: "生活已跑通", n: stories.filter((s) => normLived(s.livedStatus) === "lived").length },
        { id: "FRICTION", label: "真用别扭", n: stories.filter((s) => normLived(s.livedStatus) === "friction").length },
        { id: "UNTESTED", label: "仅单测未真跑", n: stories.filter((s) => normLived(s.livedStatus) === "untested").length },
        { id: "GAP", label: "代码缺口", n: stories.filter((s) => s.status === "gap").length },
        { id: "DRIFTED", label: "待复核", n: stories.filter((s) => s.health === "drifted").length },
        { id: "FEEDBACK", label: "带体感/批注", n: stories.filter((s) => ((s.feedback || "").trim() || (s.livedNote || "").trim()).length > 0).length },
      ];
      mount.innerHTML = items.map((it) => \`
        <button type="button" class="pill-btn" data-qp="\${it.id}" aria-pressed="\${quickPreset === it.id ? "true" : "false"}">
          <span>\${esc(it.label)}</span><span class="pill-sub">\${it.n}</span>
        </button>\`).join("");
      mount.querySelectorAll("[data-qp]").forEach((btn) => {
        btn.addEventListener("click", () => {
          quickPreset = btn.getAttribute("data-qp");
          document.getElementById("f-status").value = quickPreset === "GAP" ? "gap" : quickPreset === "FAKE_GREEN" ? "verified" : "ALL";
          document.getElementById("f-lived").value = quickPreset === "LIVED" ? "lived" : quickPreset === "FRICTION" ? "friction" : quickPreset === "UNTESTED" ? "untested" : "ALL";
          document.getElementById("f-health").value = quickPreset === "DRIFTED" ? "drifted" : "ALL";
          renderLedger();
        });
      });
    }

    function renderLedger() {
      renderSourceFilterBanner();
      renderLedgerQuickBar();
      const q = document.getElementById("f-search").value.trim().toLowerCase();
      const sf = document.getElementById("f-surface").value;
      const rg = document.getElementById("f-ring").value;
      const st = document.getElementById("f-status").value;
      const lv = document.getElementById("f-lived").value;
      const hl = document.getElementById("f-health").value;

      const activeSource = activeSourceFilterId
        ? (DATA.model.understandingSources || []).find((x) => x.id === activeSourceFilterId)
        : null;
      const sourceIdSet = activeSource ? new Set(activeSource.declaredStoryIds) : null;

      const list = stories.filter((s) => {
        if (sourceIdSet && !sourceIdSet.has(s.id)) return false;
        if (quickPreset === "FAKE_GREEN" && !(s.status === "verified" && normLived(s.livedStatus) !== "lived")) return false;
        if (quickPreset === "FEEDBACK" && !((s.feedback || "").trim() || (s.livedNote || "").trim())) return false;
        if (sf !== "ALL" && s.surface !== sf) return false;
        if (rg !== "ALL" && s.ring !== rg) return false;
        if (st !== "ALL" && s.status !== st) return false;
        if (lv !== "ALL" && normLived(s.livedStatus) !== lv) return false;
        if (hl !== "ALL" && s.health !== hl) return false;
        if (q) {
          const hay = [
            s.id, s.title, s.scenario, s.expectedResponse, s.toneAndMeasure, s.feedback, s.livedNote, s.issue,
            ...(s.codeRefs || []).map((r) => r.file + " " + (r.symbol || "") + " " + r.note),
          ].join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      document.getElementById("filter-count").textContent = "显示 " + list.length + " / " + stories.length;
      const mount = document.getElementById("story-list");
      mount.innerHTML = list.map((s) => {
        const curLived = normLived(s.livedStatus);
        const codeHtml = (s.checkedCodeRefs || []).length
          ? s.checkedCodeRefs.map(refChip).join("")
          : '<span class="chip">尚未绑定实现代码</span>';
        const testHtml = (s.checkedTestRefs || []).length
          ? s.checkedTestRefs.map(refChip).join("")
          : '<span class="chip warn">暂无关联自动化测试</span>';
        const driftNote = s.health === "broken" || s.health === "drifted"
          ? '<div style="font-size:12px;color:' + (s.health === "broken" ? "var(--danger)" : "var(--warn)") + '">' + esc(s.driftSummary) + "</div>"
          : "";
        return \`<article class="story-card health-\${esc(s.health)}" data-ledger-story="\${esc(s.id)}">
          <div class="story-head">
            <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
              <span class="story-id">\${esc(s.id)}</span>
              <span class="chip accent">\${esc(s.surface)}</span>
              <span class="chip">\${esc(s.ring)}环</span>
              \${s.issue ? '<span class="chip accent">' + esc(s.issue) + '</span>' : ""}
              <span class="story-title">\${esc(s.title)}</span>
            </div>
            <div class="dual-selects">
              \${(s.platforms || []).map((p) => '<span class="chip">' + esc(p) + '</span>').join("")}
              \${healthChip(s)}
              <label class="select-labeled">代码
                <select class="btn btn-sm st-select" data-id="\${esc(s.id)}" aria-label="代码就绪状态">
                  <option value="verified"\${s.status === "verified" ? " selected" : ""}>已验证</option>
                  <option value="partial"\${s.status === "partial" ? " selected" : ""}>部分实现</option>
                  <option value="gap"\${s.status === "gap" ? " selected" : ""}>明确缺口</option>
                  <option value="idea"\${s.status === "idea" ? " selected" : ""}>构想中</option>
                </select>
              </label>
              <label class="select-labeled">生活
                <select class="btn btn-sm lived-select val-\${esc(curLived)}" data-id="\${esc(s.id)}" aria-label="生活跑通状态">
                  <option value="lived"\${curLived === "lived" ? " selected" : ""}>已真用跑通</option>
                  <option value="untested"\${curLived === "untested" ? " selected" : ""}>仅单测未真跑</option>
                  <option value="friction"\${curLived === "friction" ? " selected" : ""}>真用别扭</option>
                </select>
              </label>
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
              <label for="ln-\${esc(s.id)}" style="display:block;font-size:11.5px;color:var(--ink-secondary);margin-bottom:4px;font-weight:600">真实生活体感（livedNote · 跑通场景或真用卡点）</label>
              <textarea id="ln-\${esc(s.id)}" class="fb-input lived-note-input" data-id="\${esc(s.id)}" rows="1" placeholder="写下真实生活里用起来的体感（如：哪次真用跑顺了，或哪里卡住/别扭）…">\${esc(s.livedNote || "")}</textarea>
            </div>
            <div>
              <label for="fb-\${esc(s.id)}" style="display:block;font-size:11.5px;color:var(--ink-secondary);margin-bottom:4px;font-weight:600">工程与体验批注（feedback · 自动保存至 localStorage）</label>
              <textarea id="fb-\${esc(s.id)}" class="fb-input" data-id="\${esc(s.id)}" rows="1" placeholder="写下改动诉求或 PR 验收记录，点右侧复制 Issue 命令…">\${esc(s.feedback || "")}</textarea>
            </div>
            <button type="button" class="btn btn-sm copy-issue" data-id="\${esc(s.id)}">复制 gh issue create 命令</button>
          </div>
        </article>\`;
      }).join("") || '<p style="color:var(--ink-secondary)">没有匹配的用户故事。</p>';

      mount.querySelectorAll(".st-select").forEach((el) => {
        el.addEventListener("change", () => {
          const item = stories.find((x) => x.id === el.dataset.id);
          if (!item) return;
          item.status = el.value;
          persistState();
          syncTopbarMetrics();
          renderOverview(true);
          renderMatrixPanel();
          renderJourneysPanel();
          renderLedgerQuickBar();
          showToast("已更新 " + item.id + " 代码就绪状态");
        });
      });
      mount.querySelectorAll(".lived-select").forEach((el) => {
        el.addEventListener("change", () => {
          const item = stories.find((x) => x.id === el.dataset.id);
          if (!item) return;
          item.livedStatus = normLived(el.value);
          el.className = "btn btn-sm lived-select val-" + item.livedStatus;
          persistState();
          syncTopbarMetrics();
          renderOverview(true);
          renderMatrixPanel();
          renderJourneysPanel();
          renderLedgerQuickBar();
          showToast("已更新 " + item.id + " 生活跑通状态");
        });
      });
      mount.querySelectorAll(".lived-note-input").forEach((el) => {
        el.addEventListener("input", () => {
          const item = stories.find((x) => x.id === el.dataset.id);
          if (!item) return;
          item.livedNote = el.value;
          persistState();
          renderLedgerQuickBar();
        });
      });
      mount.querySelectorAll(".fb-input:not(.lived-note-input)").forEach((el) => {
        el.addEventListener("input", () => {
          const item = stories.find((x) => x.id === el.dataset.id);
          if (!item) return;
          item.feedback = el.value;
          persistState();
          renderLedgerQuickBar();
        });
      });
      mount.querySelectorAll(".copy-issue").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const item = stories.find((x) => x.id === btn.dataset.id);
          if (!item) return;
          const cmd = buildStoryIssueCommand(item);
          try {
            await navigator.clipboard.writeText(cmd);
            showToast("已复制 " + item.id + " 的 gh issue create 命令");
          } catch (_) {
            prompt("请复制以下命令：", cmd);
          }
        });
      });
      bindCopyRefs(mount);
    }

    /* Tab 5: Vision Anchors, Red Lines & Decisions */
    function renderDecisionsPanel() {
      const mount = document.getElementById("mount-decisions");
      const dec = DATA.model.decisions || { sourceExists: false, productDecisions: [], workflowDecisions: [], redLines: [] };

      const pdHtml = dec.productDecisions.length
        ? dec.productDecisions.map((d) => \`
          <article class="dec-card kind-product">
            <div class="dec-head">
              <span class="chip ok">\${esc(d.id)}</span>
              <span class="chip">\${esc(d.date)}</span>
              <span class="chip accent">产品与执行策略</span>
            </div>
            <div>\${fmtInline(d.decision)}</div>
            <div style="color:var(--ink-secondary)"><strong>边界与根因：</strong>\${fmtInline(d.rationale)}</div>
          </article>\`).join("")
        : '<p style="color:var(--ink-secondary);margin:0">当前 living 目录尚未检测到产品策略拍板条目。</p>';

      const rlHtml = dec.redLines.length
        ? dec.redLines.map((r) => \`
          <div class="redline-item">
            <strong>\${r.index}. \${esc(r.title)}</strong>
            <div>\${fmtInline(r.detail)}</div>
          </div>\`).join("")
        : '<p style="color:var(--ink-secondary);margin:0">未从 decisions.md 检测到红线列表。</p>';

      const wfHtml = dec.workflowDecisions.length
        ? dec.workflowDecisions.map((d) => \`
          <article class="dec-card">
            <div class="dec-head">
              <span class="chip accent">\${esc(d.id)}</span>
              <span class="chip">\${esc(d.date)}</span>
              <span class="chip">迭代工作流</span>
            </div>
            <div>\${fmtInline(d.decision)}</div>
            <div style="color:var(--ink-secondary)"><strong>解决根问题：</strong>\${fmtInline(d.rationale)}</div>
          </article>\`).join("")
        : '<p style="color:var(--ink-secondary);margin:0">未从 decisions.md 检测到工作流决策。</p>';

      mount.innerHTML = \`
        <section class="card">
          <div class="card-head">
            <h2>五条愿景总锚点（stories.json · V1–V5）</h2>
            <span class="hint">源自 docs/design/00-why.md，任何功能立项或交互改版不得违背</span>
          </div>
          <div class="vision-grid">
            \${DATA.visionAnchors.map((v) => '<div class="vision-item"><strong>' + esc(v.id) + ' · ' + esc(v.title) + '</strong><div>' + esc(v.rule) + '</div></div>').join("")}
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <h2>产品与执行策略拍板清单（\${dec.productDecisions.length} 条）</h2>
            <span class="hint">实时解析自 .ut-work/living/decisions.md，更新后随 living-refresh 自动同步</span>
          </div>
          <div class="dec-list">\${pdHtml}</div>
        </section>

        <section class="card">
          <div class="card-head">
            <h2>不可突破的产品红线（\${dec.redLines.length} 条守门锚点）</h2>
            <span class="hint">Pin 1 / Pin 2 / Pin 3 立项与 PR 合并前逐条核对</span>
          </div>
          <div class="redline-grid">\${rlHtml}</div>
        </section>

        <details class="acc">
          <summary><span>迭代工作流已拍板决定（WF-01 ~ WF-0\${dec.workflowDecisions.length}）</span><span class="chip">\${dec.workflowDecisions.length} 条</span></summary>
          <div class="acc-body"><div class="dec-list">\${wfHtml}</div></div>
        </details>
      \`;
    }

    /* Dialog & Export */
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
          id: "US-" + nextNum,
          surface: document.getElementById("s-surface").value,
          ring: document.getElementById("s-ring").value,
          title: document.getElementById("s-title").value.trim(),
          scenario: document.getElementById("s-scenario").value.trim(),
          expectedResponse: document.getElementById("s-expected").value.trim(),
          toneAndMeasure: document.getElementById("s-tone").value.trim(),
          status: files.length ? "partial" : "gap",
          livedStatus: normLived(document.getElementById("s-lived").value),
          livedNote: document.getElementById("s-lived-note").value.trim(),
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
        syncTopbarMetrics();
        renderOverview(true);
        renderMatrixPanel();
        renderJourneysPanel();
        renderLedger();
        selectTab("tab-ledger");
        showToast("已新增 US-" + nextNum + " 并保存至 localStorage");
      });

      /* Light-dismiss fallback for browsers without closedby */
      if (!("closedBy" in HTMLDialogElement.prototype)) {
        dlg.addEventListener("click", (event) => {
          if (event.target !== dlg) return;
          const rect = dlg.getBoundingClientRect();
          const inside = rect.top <= event.clientY && event.clientY <= rect.top + rect.height &&
            rect.left <= event.clientX && event.clientX <= rect.left + rect.width;
          if (!inside) dlg.close();
        });
      }

      document.getElementById("btn-export").addEventListener("click", () => {
        const cleanStories = stories.map(({ health, checkedCodeRefs, checkedTestRefs, driftSummary, ...rest }) => ({
          ...rest,
          livedStatus: normLived(rest.livedStatus),
          livedNote: typeof rest.livedNote === "string" ? rest.livedNote : "",
        }));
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
        showToast("已导出含 livedStatus / livedNote 的 stories.json");
      });

      document.getElementById("btn-clear-drafts").addEventListener("click", () => {
        try { localStorage.removeItem(STORAGE_KEY); } catch (_) { markStorageError(); }
        stories = DATA.stories.map((s) => ({
          ...s,
          livedStatus: normLived(s.livedStatus),
          livedNote: typeof s.livedNote === "string" ? s.livedNote : "",
        }));
        syncTopbarMetrics();
        renderOverview(true);
        renderMatrixPanel();
        renderJourneysPanel();
        renderLedger();
        showToast("已重置为磁盘基线 stories.json");
      });
    }

    document.getElementById("f-search").addEventListener("input", renderLedger);
    document.getElementById("f-surface").addEventListener("change", () => { quickPreset = "ALL"; renderLedger(); });
    document.getElementById("f-ring").addEventListener("change", () => { quickPreset = "ALL"; renderLedger(); });
    document.getElementById("f-status").addEventListener("change", () => { quickPreset = "ALL"; renderLedger(); });
    document.getElementById("f-lived").addEventListener("change", () => { quickPreset = "ALL"; renderLedger(); });
    document.getElementById("f-health").addEventListener("change", () => { quickPreset = "ALL"; renderLedger(); });

    initTheme();
    syncTopbarMetrics();
    renderOverview(stories.some((s, i) => {
      const base = DATA.stories[i];
      return !base || s.id !== base.id || s.status !== base.status || s.livedStatus !== base.livedStatus;
    }));
    bindOverviewSvg();
    bindSourcesSvg();
    bindMatrixSvg();
    renderMatrixPanel();
    renderJourneysPanel();
    renderLedger();
    renderDecisionsPanel();
    initDialog();
  </script>
</body>
</html>
`;
}
