// Self-contained single-file HTML renderer for UnTread User Stories & Tone Workbench (Pin 2).
// Modeled after the 5-tab interactive Architecture Review workbench (arch-html.ts):
//   Tab 1: Five-Ring Loop × Four-Surface Experience Overview (interactive SVG + surface cards)
//   Tab 2: Surface × Ring Coverage & Health Matrix (interactive heatmap SVG + focus drill-down)
//   Tab 3: End-to-End Core User Journeys (interactive step pipeline SVG + tone/code inspector)
//   Tab 4: Full Story Ledger & Live Feedback (searchable/filterable cards, localStorage notes, gh issue copy)
//   Tab 5: Vision Anchors, Red Lines & Curated Decisions (live-parsed from decisions.md)

import type { StoriesReport } from "../stories-check.ts";
import { renderJourneySvg, renderStoryMatrixSvg, renderStoryOverviewSvg } from "./stories-diagrams.ts";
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
  const matrixSvg = renderStoryMatrixSvg(report);
  const journeySvgs: Record<string, string> = {};
  for (const j of report.model.journeys) {
    journeySvgs[j.id] = renderJourneySvg(j);
  }

  const embedded = serializeForScript({ report, journeySvgs });
  const s = report.summary;
  const dec = report.model.decisions;
  const decisionTotal = dec.productDecisions.length + dec.workflowDecisions.length + dec.redLines.length;
  const healthTone = s.broken > 0 ? "danger" : s.drifted > 0 ? "warn" : "ok";
  const healthChipText = s.broken > 0
    ? `${s.broken} 断裂 · ${s.drifted} 待复核`
    : s.drifted > 0
      ? `${s.fresh} 鲜 · ${s.drifted} 待复核 · 0 断裂`
      : `映射全鲜 ${s.fresh}/${s.total}`;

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
  <title>UnTread 用户故事与调性工作台 · ${esc(report.git.branch)}@${esc(report.git.shortSha)}</title>
  <style>${STORIES_STYLES}</style>
</head>
<body>
  <div class="shell">
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">US</div>
        <div>
          <div class="brand-text">
            <h1>UnTread 用户故事与调性工作台</h1>
            <div class="topbar-meta" id="topbar-meta">
              <span class="chip accent">${esc(report.git.branch)}@${esc(report.git.shortSha)}</span>
              <span class="chip ok" id="chip-closed">已闭环 ${s.verified}/${s.total}</span>
              <span class="chip ${healthTone}" id="chip-health">${esc(healthChipText)}</span>
              <span class="chip ${s.gap > 0 ? "danger" : "ok"}" id="chip-gap">${s.gap} 缺口 · ${s.partial} 部分</span>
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
      <h3>机械校验溯源（Pin 2 · 故事映射真实代码）</h3>
      <div class="popover-meta">
        <span>校验基线：<code>${esc(report.git.branch)}@${esc(report.git.shortSha)}</code>（${esc(report.git.commitDate.slice(0, 16))}）</span>
        <span>扫描时间：${esc(report.generatedAt.replace("T", " ").slice(0, 19))} UTC</span>
        <span>旅程挂接核验：${report.model.verification.linkedJourneySteps}/${report.model.verification.totalJourneySteps} 步已关联真实故事</span>
        <span>批注与状态修改自动存于本机 localStorage，导出后可写回 <code>.ut-work/living/stories.json</code></span>
      </div>
      <div class="popover-actions">
        <button type="button" class="btn btn-sm btn-primary" id="btn-export">导出 stories.json</button>
        <button type="button" class="btn btn-sm" id="btn-clear-drafts">清空本地草稿</button>
      </div>
    </div>

    <div id="storage-banner" class="storage-banner" role="alert">
      本地存储（localStorage）写入失败，你的批注和状态修改仅在当前会话有效；请点右上角「溯源与导出 → 导出 stories.json」手动保存。
    </div>

    <div class="tablist-wrap">
      <div class="tablist" focusgroup="tablist nomemory" role="tablist" aria-label="产品故事检视视图" id="story-tablist">
        <button type="button" role="tab" id="tab-overview" aria-selected="true" focusgroupstart>五环体验全景<span class="tab-count">${report.model.surfaces.length}</span></button>
        <button type="button" role="tab" id="tab-matrix">分区 × 五环矩阵<span class="tab-count" id="tc-matrix">${s.total}</span></button>
        <button type="button" role="tab" id="tab-journeys">核心用户旅程<span class="tab-count">${report.model.journeys.length}</span></button>
        <button type="button" role="tab" id="tab-ledger">故事全账本与批注<span class="tab-count" id="tc-ledger">${s.total}</span></button>
        <button type="button" role="tab" id="tab-decisions">愿景、红线与拍板决策<span class="tab-count">${report.visionAnchors.length + decisionTotal}</span></button>
      </div>
    </div>

    <div role="tabpanel" aria-labelledby="tab-overview" id="panel-overview" tabindex="0">
      <div class="panel-inner">
        <section class="card">
          <div class="card-head">
            <h2>五环闭环 × 四分区体验全景</h2>
            <span class="hint">点击任意一环或前台触点直接下钻到对应故事与代码映射 · 所有状态与映射均由 scripts/stories-check.ts 实时核验</span>
          </div>
          <div class="diagram-frame" id="overview-svg-host">${overviewSvg}</div>
        </section>
        <section class="sf-grid-wrap" aria-label="五大触点分区覆盖总览">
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
            <h2>触点分区 × 五环覆盖与漂移热力矩阵</h2>
            <span class="hint">点击任意故事胶囊（US-XX）、分区行头或环列头，下方即时联动聚焦（右上橙/红圆点表示代码已变待复核或断裂）</span>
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
          <div class="pill-bar" id="mount-ledger-quick" role="group" aria-label="快速聚焦筛选"></div>
          <div class="filter-bar">
            <input type="search" class="input" id="f-search" placeholder="搜故事编号、场景、期望响应、调性红线、批注或代码文件…">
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
            <select class="btn" id="f-status" aria-label="按实现状态筛选">
              <option value="ALL">全部状态</option>
              <option value="verified">已验证闭环</option>
              <option value="partial">部分实现</option>
              <option value="gap">明确缺口</option>
              <option value="idea">构想中</option>
            </select>
            <select class="btn" id="f-health" aria-label="按代码映射健康度筛选">
              <option value="ALL">全部映射状态</option>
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

    /* Dark mode two-state toggle (modern-web-guidance: dark-mode-toggle) */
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

    /* Tabs controller (modern-web-guidance: focusgroup + hidden="until-found" + beforematch) */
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
    let matrixFilter = { mode: "ALL", value: "" };
    let activeMatrixStoryId = null;
    let activeJourneyId = DATA.model.journeys[0]?.id || "daily-work-loop";
    let activeStepIdx = 0;
    let quickPreset = "ALL";

    function persistState() {
      const baseIds = new Set(DATA.stories.map((s) => s.id));
      const edits = {};
      const added = [];
      for (const s of stories) {
        if (baseIds.has(s.id)) edits[s.id] = { feedback: s.feedback, status: s.status };
        else added.push(s);
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ edits, added }));
      } catch (_) {
        markStorageError();
      }
    }

    function statusChip(status) {
      if (status === "verified") return '<span class="chip ok">已验证闭环</span>';
      if (status === "partial") return '<span class="chip warn">部分实现</span>';
      if (status === "gap") return '<span class="chip danger">明确缺口</span>';
      if (status === "idea") return '<span class="chip">构想中</span>';
      return '<span class="chip">未建档</span>';
    }

    function healthChip(s) {
      if (s.health === "fresh") return '<span class="chip ok">代码一致</span>';
      if (s.health === "drifted") return '<span class="chip warn" title="' + esc(s.driftSummary) + '">代码已变 · 待复核</span>';
      if (s.health === "broken") return '<span class="chip danger" title="' + esc(s.driftSummary) + '">映射断裂</span>';
      return '<span class="chip">待绑定代码</span>';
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
      const title = "[story] " + s.id + ": " + s.title;
      const body = [
        "## 用户故事（" + s.id + " · " + s.surface + " / " + s.ring + "环）",
        "**场景**：" + s.scenario,
        "**期望响应**：" + s.expectedResponse,
        "",
        "## 调性与分寸红线（不可违背）",
        s.toneAndMeasure,
        "",
        "## 当前体验批注 / 改动诉求",
        (s.feedback || "").trim() || "（请补充具体体验问题与期望改动）",
        "",
        "## 关联代码",
        ...(s.codeRefs || []).map((r) => "- \`" + r.file + "\`" + (r.symbol ? " (" + r.symbol + ")" : "") + " — " + r.note),
        "",
        "## 验收要求",
        "- [ ] 独立 worktree 开发并跑通门禁（typecheck / test / import-check / leak-guard）",
        "- [ ] 合并后重跑 scripts/stories-check.ts 更新 verifiedSha 并确认映射健康",
      ].join("\\n");
      const sq = (x) => "'" + x.replace(/'/g, "'\\\\''") + "'";
      return "gh issue create --title " + sq(title) + " --label user-story --body " + sq(body);
    }

    function syncTopbarMetrics() {
      const cnt = (fn) => stories.filter(fn).length;
      const v = cnt((s) => s.status === "verified");
      const p = cnt((s) => s.status === "partial");
      const g = cnt((s) => s.status === "gap");
      const fresh = cnt((s) => s.health === "fresh");
      const drifted = cnt((s) => s.health === "drifted");
      const broken = cnt((s) => s.health === "broken");
      document.getElementById("chip-closed").textContent = "已闭环 " + v + "/" + stories.length;
      const gapEl = document.getElementById("chip-gap");
      gapEl.textContent = g + " 缺口 · " + p + " 部分";
      gapEl.className = "chip " + (g > 0 ? "danger" : "ok");
      const hlEl = document.getElementById("chip-health");
      hlEl.textContent = broken > 0
        ? broken + " 断裂 · " + drifted + " 待复核"
        : drifted > 0
          ? fresh + " 鲜 · " + drifted + " 待复核 · 0 断裂"
          : "映射全鲜 " + fresh + "/" + stories.length;
      hlEl.className = "chip " + (broken > 0 ? "danger" : drifted > 0 ? "warn" : "ok");
      document.getElementById("tc-matrix").textContent = String(stories.length);
      document.getElementById("tc-ledger").textContent = String(stories.length);
    }

    function openStoryInLedger(storyId) {
      quickPreset = "ALL";
      document.getElementById("f-search").value = storyId;
      document.getElementById("f-surface").value = "ALL";
      document.getElementById("f-ring").value = "ALL";
      document.getElementById("f-status").value = "ALL";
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

    function jumpToMatrix(mode, value, storyId = null) {
      matrixFilter = { mode, value };
      activeMatrixStoryId = storyId;
      renderMatrixPanel();
      selectTab("tab-matrix");
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    /* Tab 1: Overview */
    function renderOverview() {
      const host = document.getElementById("mount-overview-surfaces");
      host.innerHTML = DATA.model.surfaces.map((sf) => {
        const list = stories.filter((s) => s.surface === sf.id);
        const n = Math.max(1, list.length);
        const v = list.filter((s) => s.status === "verified").length;
        const p = list.filter((s) => s.status === "partial").length;
        const g = list.filter((s) => s.status === "gap").length;
        const id = list.filter((s) => s.status === "idea").length;
        const dr = list.filter((s) => s.health === "drifted").length;
        return \`<article class="sf-card">
          <div class="sf-head">
            <div>
              <h3 class="sf-title">\${esc(sf.id)}</h3>
              <div class="sf-sub">\${esc(sf.tagline)}</div>
            </div>
            <span class="chip accent">\${list.length} 故事</span>
          </div>
          <p class="sf-role">\${esc(sf.role)}</p>
          <div class="sf-guard"><strong>守门分寸：</strong>\${esc(sf.guardrail)}</div>
          <div class="cov-bar" title="已验证 \${v} / 部分 \${p} / 缺口 \${g} / 构想 \${id}">
            <div class="seg-v" style="width:\${(v / n) * 100}%"></div>
            <div class="seg-p" style="width:\${(p / n) * 100}%"></div>
            <div class="seg-g" style="width:\${(g / n) * 100}%"></div>
            <div class="seg-i" style="width:\${(id / n) * 100}%"></div>
          </div>
          <div class="sf-foot">
            <span class="chip \${g > 0 ? "danger" : p > 0 ? "warn" : "ok"}">\${v} 闭环 · \${p} 半 · \${g} 缺\${dr ? " · " + dr + " 待复核" : ""}</span>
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
        { mode: "gap", value: "gap", label: "明确缺口", count: stories.filter((s) => s.status === "gap").length },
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
            <div style="display:flex;flex-wrap:wrap;gap:5px">\${statusChip(s.status)}\${healthChip(s)}</div>
          </div>
          <div class="story-title">\${esc(s.title)}</div>
          <div style="font-size:12.5px;color:var(--ink-secondary)"><strong>期望：</strong>\${esc(s.expectedResponse)}</div>
          <div class="mod-gate">分寸红线：\${esc(s.toneAndMeasure)}</div>
          \${s.feedback ? '<div style="font-size:12px;color:var(--ink-primary)"><strong>批注：</strong>' + esc(s.feedback) + '</div>' : ""}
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
        const liveGaps = j.steps.filter((st) => {
          const live = byId.get(st.storyId);
          return live ? live.status === "gap" : st.status === "gap";
        }).length;
        return \`<button type="button" class="pill-btn" data-select-journey="\${esc(j.id)}" aria-pressed="\${j.id === journey.id ? "true" : "false"}">
          <span>\${i + 1}. \${esc(j.title)}</span>
          <span class="pill-sub">\${j.steps.length} 步\${liveGaps ? " · " + liveGaps + " 缺" : ""}</span>
        </button>\`;
      }).join("");

      const stepCards = journey.steps.map((st, idx) => {
        const live = byId.get(st.storyId);
        const curStatus = live ? live.status : st.status;
        const curRefs = live ? live.checkedCodeRefs : [];
        return \`<article class="flow-step-card\${idx === activeStepIdx ? " is-selected" : ""}" data-step-card="\${idx}">
          <div class="step-head">
            <span class="step-num">\${String(idx + 1).padStart(2, "0")}</span>
            <span class="chip accent">\${esc(st.surface)} · \${esc(st.ring)}环</span>
            <span class="story-id">\${esc(st.storyId)}</span>
            \${statusChip(curStatus)}
            \${live ? healthChip(live) : ""}
          </div>
          <div class="step-title">\${esc(st.title)}</div>
          <p class="step-action"><strong>用户此刻：</strong>\${esc(st.userMoment)}</p>
          <p class="step-action"><strong>UT 响应：</strong>\${esc(st.utAction)}</p>
          <div class="mod-gate">调性红线：\${esc(st.guardrail)}</div>
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;margin-top:auto">
            <div class="anchor-list">\${curRefs.length ? curRefs.map(refChip).join("") : '<span class="chip">待绑定代码</span>'}</div>
            \${live ? '<button type="button" class="btn btn-sm" data-j-open="' + esc(st.storyId) + '">在账本中批注 →</button>' : ""}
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

    /* Tab 4: Full Story Ledger & Feedback */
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

    function renderLedgerQuickBar() {
      const mount = document.getElementById("mount-ledger-quick");
      const items = [
        { id: "ALL", label: "全部", n: stories.length },
        { id: "GAP", label: "明确缺口", n: stories.filter((s) => s.status === "gap").length },
        { id: "DRIFTED", label: "代码已变 · 待复核", n: stories.filter((s) => s.health === "drifted").length },
        { id: "PARTIAL", label: "部分实现", n: stories.filter((s) => s.status === "partial").length },
        { id: "BROKEN", label: "映射断裂", n: stories.filter((s) => s.health === "broken").length },
        { id: "FEEDBACK", label: "带体验批注", n: stories.filter((s) => (s.feedback || "").trim().length > 0).length },
      ];
      mount.innerHTML = items.map((it) => \`
        <button type="button" class="pill-btn" data-qp="\${it.id}" aria-pressed="\${quickPreset === it.id ? "true" : "false"}">
          <span>\${esc(it.label)}</span><span class="pill-sub">\${it.n}</span>
        </button>\`).join("");
      mount.querySelectorAll("[data-qp]").forEach((btn) => {
        btn.addEventListener("click", () => {
          quickPreset = btn.getAttribute("data-qp");
          document.getElementById("f-status").value = quickPreset === "GAP" ? "gap" : quickPreset === "PARTIAL" ? "partial" : "ALL";
          document.getElementById("f-health").value = quickPreset === "DRIFTED" ? "drifted" : quickPreset === "BROKEN" ? "broken" : "ALL";
          renderLedger();
        });
      });
    }

    function renderLedger() {
      renderLedgerQuickBar();
      const q = document.getElementById("f-search").value.trim().toLowerCase();
      const sf = document.getElementById("f-surface").value;
      const rg = document.getElementById("f-ring").value;
      const st = document.getElementById("f-status").value;
      const hl = document.getElementById("f-health").value;

      const list = stories.filter((s) => {
        if (quickPreset === "FEEDBACK" && !(s.feedback || "").trim()) return false;
        if (sf !== "ALL" && s.surface !== sf) return false;
        if (rg !== "ALL" && s.ring !== rg) return false;
        if (st !== "ALL" && s.status !== st) return false;
        if (hl !== "ALL" && s.health !== hl) return false;
        if (q) {
          const hay = [
            s.id, s.title, s.scenario, s.expectedResponse, s.toneAndMeasure, s.feedback, s.issue,
            ...(s.codeRefs || []).map((r) => r.file + " " + (r.symbol || "") + " " + r.note),
          ].join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      document.getElementById("filter-count").textContent = "显示 " + list.length + " / " + stories.length;
      const mount = document.getElementById("story-list");
      mount.innerHTML = list.map((s) => {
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
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              \${(s.platforms || []).map((p) => '<span class="chip">' + esc(p) + '</span>').join("")}
              \${healthChip(s)}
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
              <label for="fb-\${esc(s.id)}" style="display:block;font-size:11.5px;color:var(--ink-secondary);margin-bottom:4px;font-weight:600">实时体验批注（边用边记，自动保存至 localStorage）</label>
              <textarea id="fb-\${esc(s.id)}" class="fb-input" data-id="\${esc(s.id)}" rows="1" placeholder="写下真实体验哪里别扭、该怎么改，然后点右侧复制 Issue 命令…">\${esc(s.feedback || "")}</textarea>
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
          renderOverview();
          renderMatrixPanel();
          renderJourneysPanel();
          renderLedgerQuickBar();
          showToast("已更新 " + item.id + " 状态");
        });
      });
      mount.querySelectorAll(".fb-input").forEach((el) => {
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
        renderOverview();
        renderMatrixPanel();
        renderJourneysPanel();
        renderLedger();
        selectTab("tab-ledger");
        showToast("已新增 US-" + nextNum + " 并保存至 localStorage");
      });

      /* Mandatory light-dismiss fallback for browsers without closedby (Safari) */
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

      document.getElementById("btn-clear-drafts").addEventListener("click", () => {
        try { localStorage.removeItem(STORAGE_KEY); } catch (_) { markStorageError(); }
        stories = DATA.stories.map((s) => ({ ...s }));
        syncTopbarMetrics();
        renderOverview();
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
    document.getElementById("f-health").addEventListener("change", () => { quickPreset = "ALL"; renderLedger(); });

    initTheme();
    syncTopbarMetrics();
    renderOverview();
    bindOverviewSvg();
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
