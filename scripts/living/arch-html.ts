// Self-contained single-file HTML renderer for UnTread Reality Architecture Workbench.
// Organized around 4 Architecture Review questions:
//   Tab 1: Overall System Architecture & Trust Boundaries + Active Subsystem Capability Map
//   Tab 2: Subsystem Internal Architecture & Module Capabilities (interactive drill-down)
//   Tab 3: End-to-End Core Data Flows (interactive swimlane/step diagrams + gates)
//   Tab 4: Live Code Inventory (API routes, SQLite tables, import edges, hotspots)
//   Tab 5: Curated Architecture Debt & Optimization Notes (arch-notes.json)

import type { ArchSnapshot } from "../arch-scan.ts";
import { renderDataFlowSvg, renderSubsystemInternalSvg, renderSystemOverviewSvg } from "./arch-diagrams.ts";
import { ARCH_STYLES } from "./arch-styles.ts";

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

export function renderArchHtml(snapshot: ArchSnapshot): string {
  const overviewSvg = renderSystemOverviewSvg(snapshot);
  const subSvgs: Record<string, string> = {};
  for (const sub of snapshot.architecture.subsystems) {
    subSvgs[sub.id] = renderSubsystemInternalSvg(sub);
  }
  const flowSvgs: Record<string, string> = {};
  for (const flow of snapshot.architecture.dataFlows) {
    flowSvgs[flow.id] = renderDataFlowSvg(flow);
  }

  const embedded = serializeForScript({ snapshot, subSvgs, flowSvgs });
  const v = snapshot.architecture.verification;
  const anchorOk = v.missingAnchors.length === 0;
  const openDebtCount = snapshot.notes.filter((n) => n.status === "open" || n.status === "in_progress").length;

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
  <title>UnTread 现实架构工作台 · ${esc(snapshot.git.branch)}@${esc(snapshot.git.shortSha)}</title>
  <style>${ARCH_STYLES}</style>
</head>
<body>
  <div class="shell">
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">UT</div>
        <div>
          <div class="brand-text">
            <h1>UnTread 现实架构工作台</h1>
            <div class="topbar-meta">
              <span class="chip accent">${esc(snapshot.git.branch)}@${esc(snapshot.git.shortSha)}</span>
              <span class="chip ${snapshot.totals.importViolations === 0 ? "ok" : "danger"}">${snapshot.totals.importViolations} 依赖违规</span>
              <span class="chip ${anchorOk ? "ok" : "danger"}">代码锚点 ${v.verifiedAnchors}/${v.totalAnchors}</span>
              <span class="chip">${snapshot.totals.activeSrcFiles} 文件 · ${snapshot.totals.apiRoutes} 路由 · ${snapshot.totals.sqlTables} 表${snapshot.totals.ftsTables ? ` (+${snapshot.totals.ftsTables} FTS5)` : ""}</span>
            </div>
          </div>
        </div>
      </div>
      <div class="topbar-actions">
        <button type="button" class="btn" id="btn-theme">切换主题</button>
        <button type="button" class="btn" popovertarget="more-actions">溯源与导出 ⋯</button>
        <button type="button" class="btn btn-primary" id="btn-add-note">+ 记架构债</button>
      </div>
    </header>

    <div id="more-actions" class="more-popover" popover>
      <h3>扫描溯源（代码即事实）</h3>
      <div class="popover-meta">
        <span>提交：<code>${esc(snapshot.git.shortSha)}</code>（${esc(snapshot.git.commitDate.slice(0, 16))}）</span>
        <span>${esc(snapshot.git.commitSubject)}</span>
        <span>扫描时间：${esc(snapshot.generatedAt.replace("T", " ").slice(0, 19))} UTC</span>
        <span>活跃源码 ${snapshot.totals.activeSrcLines.toLocaleString("zh-CN")} 行 · 测试 ${snapshot.totals.testFiles} 文件 · 冻结 core/ ${snapshot.totals.frozenLines.toLocaleString("zh-CN")} 行</span>
      </div>
      <div class="popover-actions">
        <button type="button" class="btn btn-sm" id="btn-export-notes">导出 arch-notes.json</button>
      </div>
    </div>

    <div id="storage-banner" class="storage-banner" role="alert">
      本地存储（localStorage）写入失败，页面里新增或修改的架构债仅在当前会话有效；请点右上角「溯源与导出 → 导出 arch-notes.json」手动保存。
    </div>

    <div class="tablist-wrap">
      <div class="tablist" focusgroup="tablist nomemory" role="tablist" aria-label="架构检视视图" id="arch-tablist">
        <button type="button" role="tab" id="tab-overview" aria-selected="true" focusgroupstart>整体架构全景<span class="tab-count">${snapshot.architecture.subsystems.length}</span></button>
        <button type="button" role="tab" id="tab-subsystems">子模块架构与能力<span class="tab-count">${snapshot.architecture.subsystems.reduce((a, s) => a + s.modules.length, 0)}</span></button>
        <button type="button" role="tab" id="tab-flows">核心数据流转<span class="tab-count">${snapshot.architecture.dataFlows.length}</span></button>
        <button type="button" role="tab" id="tab-inventory">路由、数据表与热点<span class="tab-count">${snapshot.totals.apiRoutes + snapshot.totals.sqlTables}</span></button>
        <button type="button" role="tab" id="tab-debt">人工研判：架构债<span class="tab-count" id="debt-tab-count">${openDebtCount}</span></button>
      </div>
    </div>

    <div role="tabpanel" aria-labelledby="tab-overview" id="panel-overview" tabindex="0">
      <div class="panel-inner">
        <section class="card">
          <div class="card-head">
            <h2>系统整体架构与信任边界</h2>
            <span class="hint">点击任意子系统直接下钻查看其内部架构与能力清单 · 所有数字与代码锚点均由本次扫描实时核验</span>
          </div>
          <div class="diagram-frame" id="overview-svg-host">${overviewSvg}</div>
        </section>
        <section class="sub-grid-wrap" aria-label="${snapshot.architecture.subsystems.length} 大活跃子系统能力总览">
          <div class="sub-grid" id="mount-overview-cards"></div>
        </section>
        <details class="acc">
          <summary><span>辅助与遗产目录（scripts/ 工具链 &amp; 已冻结待退役 core/）</span><span class="chip">不参与核心运行拓扑</span></summary>
          <div class="acc-body" id="mount-aux-units"></div>
        </details>
      </div>
    </div>

    <div role="tabpanel" aria-labelledby="tab-subsystems" id="panel-subsystems" hidden="until-found">
      <div class="panel-inner" id="mount-subsystems"></div>
    </div>

    <div role="tabpanel" aria-labelledby="tab-flows" id="panel-flows" hidden="until-found">
      <div class="panel-inner" id="mount-flows"></div>
    </div>

    <div role="tabpanel" aria-labelledby="tab-inventory" id="panel-inventory" hidden="until-found">
      <div class="panel-inner" id="mount-inventory"></div>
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
        <input id="f-title" required placeholder="例如：拆解 ModelsPane.tsx 表单与探测逻辑">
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
        <input id="f-files" placeholder="clients/web/src/views/settings/ModelsPane.tsx">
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
    const PAYLOAD = ${embedded};
    const DATA = PAYLOAD.snapshot;
    const SUB_SVGS = PAYLOAD.subSvgs;
    const FLOW_SVGS = PAYLOAD.flowSvgs;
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
      sync();
    }

    /* Tabs controller (modern-web-guidance: focusgroup + hidden="until-found" + beforematch) */
    const tabs = [...document.querySelectorAll('#arch-tablist [role="tab"]')];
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
        } else {
          p.setAttribute("hidden", "until-found");
          p.removeAttribute("tabindex");
        }
        if (active) {
          try { t.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" }); }
          catch (_) { t.scrollIntoView({ block: "nearest", inline: "nearest" }); }
          if (focusTab) t.focus();
        }
      });
    }

    tabs.forEach((t, idx) => {
      t.addEventListener("click", () => selectTab(t.id));
      t.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight") { e.preventDefault(); selectTab(tabs[(idx + 1) % tabs.length].id, true); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); selectTab(tabs[(idx - 1 + tabs.length) % tabs.length].id, true); }
        else if (e.key === "Home") { e.preventDefault(); selectTab(tabs[0].id, true); }
        else if (e.key === "End") { e.preventDefault(); selectTab(tabs[tabs.length - 1].id, true); }
      });
      panels[idx].addEventListener("beforematch", () => selectTab(t.id));
    });

    /* Tab 1: Overview Cards & Aux units */
    let activeSubId = DATA.architecture.subsystems[0]?.id || "hub";
    let activeModId = null;
    let activeFlowId = DATA.architecture.dataFlows[0]?.id || "chat-roundtrip";
    let activeStepIdx = 0;

    function jumpToSubsystem(subId) {
      activeSubId = subId;
      activeModId = null;
      renderSubsystemsPanel();
      selectTab("tab-subsystems");
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    function renderOverview() {
      const host = document.getElementById("mount-overview-cards");
      host.innerHTML = DATA.architecture.subsystems.map((sub) => {
        const statText = sub.apiRoutes || sub.sqlTables
          ? [sub.srcFiles + " 文件", sub.apiRoutes ? sub.apiRoutes + " 路由" : "", sub.sqlTables ? sub.sqlTables + " 表" : ""].filter(Boolean).join(" · ")
          : sub.srcFiles + " 文件 · " + fmt(sub.srcLines) + " 行";
        return \`<article class="sub-overview-card">
          <div class="sub-ov-head">
            <div>
              <h3 class="sub-ov-title">\${esc(sub.title)}</h3>
              <div class="sub-ov-sub">\${esc(sub.subtitle)}</div>
            </div>
            <span class="chip accent">\${sub.modules.length} 子模块</span>
          </div>
          <p class="sub-ov-summary">\${esc(sub.summary)}</p>
          <ul class="cap-list">\${sub.keyCapabilities.map((c) => "<li>" + esc(c) + "</li>").join("")}</ul>
          <div class="sub-ov-foot">
            <span class="chip">\${statText}</span>
            <button type="button" class="btn btn-sm" data-jump-sub="\${esc(sub.id)}">看内部架构 →</button>
          </div>
        </article>\`;
      }).join("");

      const aux = DATA.units.filter((u) => u.status !== "active");
      document.getElementById("mount-aux-units").innerHTML = aux.map((u) => \`
        <div class="edge-row" style="margin-bottom:6px">
          <span><strong>\${esc(u.name)}/</strong> · \${esc(u.role)}</span>
          <span class="chip \${u.status === "frozen" ? "warn" : ""}">\${u.srcFiles} 源码 + \${u.testFiles} 测试 · \${fmt(u.srcLines + u.testLines)} 行</span>
        </div>\`).join("");

      document.querySelectorAll("[data-jump-sub]").forEach((el) => {
        const go = () => jumpToSubsystem(el.getAttribute("data-jump-sub"));
        el.addEventListener("click", go);
        if (el.getAttribute("role") === "button") {
          el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
        }
      });
    }

    /* Tab 2: Subsystem Internal Architecture & Capability Cards */
    function highlightSubModule(modId, scrollCard = false) {
      activeModId = modId;
      const mount = document.getElementById("mount-subsystems");
      mount.querySelectorAll(".sub-node").forEach((n) => {
        n.classList.toggle("is-active", n.getAttribute("data-mod-id") === modId);
      });
      mount.querySelectorAll(".sub-edge").forEach((e) => {
        const hit = !modId || e.getAttribute("data-from") === modId || e.getAttribute("data-to") === modId;
        e.classList.toggle("is-active", Boolean(modId) && hit);
        e.classList.toggle("is-dim", Boolean(modId) && !hit);
      });
      mount.querySelectorAll(".mod-card").forEach((c) => {
        const match = c.getAttribute("data-mod-card") === modId;
        c.classList.toggle("is-highlighted", match);
        if (match && scrollCard) c.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }

    function renderSubsystemsPanel() {
      const mount = document.getElementById("mount-subsystems");
      const sub = DATA.architecture.subsystems.find((s) => s.id === activeSubId) || DATA.architecture.subsystems[0];
      if (!sub) return;

      const pills = DATA.architecture.subsystems.map((s) => \`
        <button type="button" class="pill-btn" data-select-sub="\${esc(s.id)}" aria-pressed="\${s.id === sub.id ? "true" : "false"}">
          <span>\${esc(s.title)}</span>
          <span class="pill-sub">\${s.modules.length} 模块 · \${s.srcFiles} 文件</span>
        </button>\`).join("");

      const modCards = sub.modules.map((m) => \`
        <article class="mod-card\${m.id === activeModId ? " is-highlighted" : ""}" data-mod-card="\${esc(m.id)}">
          <div class="mod-head">
            <h3 class="mod-title">\${esc(m.name)}</h3>
            <span class="chip">\${esc(sub.layerNames[m.layer] || "")}</span>
            <span class="chip accent">\${m.srcFiles} 文件 · \${fmt(m.srcLines)} 行</span>
          </div>
          <p class="mod-role">\${esc(m.role)}</p>
          <ul class="cap-list">\${m.capabilities.map((c) => "<li>" + esc(c) + "</li>").join("")}</ul>
          <div class="mod-io">
            <div><div class="io-label">数据输入</div><div>\${esc(m.dataIn)}</div></div>
            <div><div class="io-label">数据输出</div><div>\${esc(m.dataOut)}</div></div>
          </div>
          \${m.stores && m.stores.length ? '<div class="anchor-list"><span class="io-label" style="align-self:center">存储/表：</span>' + m.stores.map((t) => '<span class="chip ok">' + esc(t) + '</span>').join("") + '</div>' : ""}
          \${m.gate ? '<div class="mod-gate">安全/信任闸门：' + esc(m.gate) + '</div>' : ""}
          <div class="anchor-list">
            \${m.anchors.map((a) => {
              const miss = m.missingAnchors.includes(a);
              return '<span class="chip ' + (miss ? "danger" : "") + '">' + esc(a) + (miss ? " (缺失)" : "") + '</span>';
            }).join("")}
          </div>
        </article>\`).join("");

      mount.innerHTML = \`
        <div class="pill-bar" role="group" aria-label="选择子系统">\${pills}</div>
        <section class="sub-banner">
          <div>
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:6px">
              <h2 style="margin:0;font-size:16px">\${esc(sub.title)}</h2>
              <span class="chip accent">\${sub.srcFiles} 源码 · \${fmt(sub.srcLines)} 行 · \${sub.testFiles} 测试</span>
              \${sub.apiRoutes ? '<span class="chip">' + sub.apiRoutes + ' 路由</span>' : ""}
              \${sub.sqlTables ? '<span class="chip ok">' + sub.sqlTables + ' 数据表</span>' : ""}
            </div>
            <p style="margin:0 0 8px;font-size:13px;color:var(--ink-secondary)">\${esc(sub.summary)}</p>
            <div class="mod-gate" style="display:inline-block">信任边界：\${esc(sub.trustBoundary)}</div>
          </div>
          <div class="io-box">
            <div class="io-row">
              <div class="io-label">外部输入 / 接入协议</div>
              <div class="io-pills">\${sub.protocolsIn.map((p) => '<span class="chip">' + esc(p) + '</span>').join("")}</div>
            </div>
            <div class="io-row">
              <div class="io-label">对外输出 / 下游调用</div>
              <div class="io-pills">\${sub.protocolsOut.map((p) => '<span class="chip accent">' + esc(p) + '</span>').join("")}</div>
            </div>
          </div>
        </section>
        <section class="card">
          <div class="card-head">
            <h2>\${esc(sub.title)} 内部架构分层图</h2>
            <span class="hint">点击图中任意模块高亮其连线并定位下方能力卡（实线为常规调用，橙色虚线为安全/权限闸门）</span>
          </div>
          <div class="diagram-frame">\${SUB_SVGS[sub.id] || ""}</div>
        </section>
        <section class="mod-grid-wrap" aria-label="子模块能力清单">
          <div class="mod-grid">\${modCards}</div>
        </section>
      \`;

      mount.querySelectorAll("[data-select-sub]").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeSubId = btn.getAttribute("data-select-sub");
          activeModId = null;
          renderSubsystemsPanel();
        });
      });

      mount.querySelectorAll(".sub-node").forEach((node) => {
        const hit = () => {
          const id = node.getAttribute("data-mod-id");
          highlightSubModule(activeModId === id ? null : id, true);
        };
        node.addEventListener("click", hit);
        node.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); hit(); } });
      });

      mount.querySelectorAll(".mod-card").forEach((card) => {
        card.addEventListener("click", () => highlightSubModule(card.getAttribute("data-mod-card"), false));
      });
    }

    /* Tab 3: End-to-End Core Dataflows */
    function selectFlowStep(idx) {
      activeStepIdx = idx;
      const mount = document.getElementById("mount-flows");
      mount.querySelectorAll(".flow-step-node").forEach((n) => {
        n.classList.toggle("is-selected", Number(n.getAttribute("data-step-idx")) === idx);
      });
      mount.querySelectorAll(".flow-step-card").forEach((c) => {
        c.classList.toggle("is-selected", Number(c.getAttribute("data-step-card")) === idx);
      });
    }

    function renderFlowsPanel() {
      const mount = document.getElementById("mount-flows");
      const flow = DATA.architecture.dataFlows.find((f) => f.id === activeFlowId) || DATA.architecture.dataFlows[0];
      if (!flow) return;

      const pills = DATA.architecture.dataFlows.map((f, i) => \`
        <button type="button" class="pill-btn" data-select-flow="\${esc(f.id)}" aria-pressed="\${f.id === flow.id ? "true" : "false"}">
          <span>\${i + 1}. \${esc(f.title)}</span>
          <span class="pill-sub">\${f.steps.length} 步</span>
        </button>\`).join("");

      const stepCards = flow.steps.map((s, idx) => \`
        <article class="flow-step-card\${idx === activeStepIdx ? " is-selected" : ""}" data-step-card="\${idx}">
          <div class="step-head">
            <span class="step-num">\${String(idx + 1).padStart(2, "0")}</span>
            <span class="chip accent">\${esc(s.zone)}</span>
            <span class="step-title">\${esc(s.title)}</span>
          </div>
          <div class="mono" style="color:var(--ink-secondary)">执行者：\${esc(s.actor)}</div>
          <p class="step-action">\${esc(s.action)}</p>
          <div class="step-payload">流转数据：\${esc(s.payload)}</div>
          \${s.stores && s.stores.length ? '<div class="anchor-list"><span class="io-label" style="align-self:center">落盘/表：</span>' + s.stores.map((t) => '<span class="chip ok">' + esc(t) + '</span>').join("") + '</div>' : ""}
          \${s.gate ? '<div class="mod-gate">闸门守卫：' + esc(s.gate) + '</div>' : ""}
          <div class="anchor-list">
            \${s.anchors.map((a) => {
              const miss = s.missingAnchors.includes(a);
              return '<span class="chip ' + (miss ? "danger" : "") + '">' + esc(a) + (miss ? " (缺失)" : "") + '</span>';
            }).join("")}
          </div>
        </article>\`).join("");

      mount.innerHTML = \`
        <div class="pill-bar" role="group" aria-label="选择数据链路">\${pills}</div>
        <section class="card">
          <div class="card-head">
            <h2>\${esc(flow.title)}</h2>
            <span class="hint">\${esc(flow.subtitle)}</span>
          </div>
          <div class="flow-meta-grid" style="margin-bottom:12px">
            <div class="flow-meta-box"><div class="fm-k">触发入口</div><div>\${esc(flow.trigger)}</div></div>
            <div class="flow-meta-box"><div class="fm-k">最终结果</div><div>\${esc(flow.outcome)}</div></div>
            <div class="flow-meta-box" style="background:var(--warn-soft)"><div class="fm-k" style="color:var(--warn)">信任与安全关键点</div><div>\${esc(flow.trustHighlight)}</div></div>
          </div>
          <div class="diagram-frame">\${FLOW_SVGS[flow.id] || ""}</div>
        </section>
        <section class="flow-step-list" aria-label="链路逐步解剖">\${stepCards}</section>
      \`;

      mount.querySelectorAll("[data-select-flow]").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeFlowId = btn.getAttribute("data-select-flow");
          activeStepIdx = 0;
          renderFlowsPanel();
        });
      });

      mount.querySelectorAll(".flow-step-node").forEach((n) => {
        const hit = () => {
          const idx = Number(n.getAttribute("data-step-idx"));
          selectFlowStep(idx);
          const card = mount.querySelector('[data-step-card="' + idx + '"]');
          if (card) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
        };
        n.addEventListener("click", hit);
        n.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); hit(); } });
      });

      mount.querySelectorAll(".flow-step-card").forEach((c) => {
        c.addEventListener("click", () => selectFlowStep(Number(c.getAttribute("data-step-card"))));
      });
    }

    /* Tab 4: Live Code Inventory (API Routes, SQLite Tables, Hotspots, Import Edges) */
    function renderInventoryPanel() {
      const mount = document.getElementById("mount-inventory");
      const maxLoc = Math.max(1, ...(DATA.hotspots.map((h) => h.lines)));
      const routeDomains = [...new Set(DATA.routes.map((r) => r.domain))];
      const tableDomains = [...new Set(DATA.tables.map((t) => t.domain))];

      const hotspotRows = DATA.hotspots.map((h) => {
        const idx = h.path.lastIndexOf("/");
        const name = idx >= 0 ? h.path.slice(idx + 1) : h.path;
        const dir = idx >= 0 ? h.path.slice(0, idx + 1) : "";
        const pct = Math.round((h.lines / maxLoc) * 100);
        const cls = h.lines >= 1400 ? "danger" : h.lines >= 900 ? "warn" : "";
        return \`<div class="hotspot-row">
          <div class="hs-path-box" title="\${esc(h.path)}">
            <span class="hs-name">\${esc(name)}</span>
            <span class="hs-dir">\${esc(dir)}</span>
          </div>
          <div class="bar-track"><div class="bar-fill \${cls}" style="width:\${pct}%"></div></div>
          <div class="bar-num">\${fmt(h.lines)} 行</div>
        </div>\`;
      }).join("");

      const edgeRows = DATA.edges.map((e) => \`
        <div class="edge-row">
          <span><strong>\${esc(e.from)}/</strong> → \${esc(e.to)}/</span>
          <span class="chip accent">\${e.count} 次 import</span>
        </div>\`).join("");

      mount.innerHTML = \`
        <div class="grid-2">
          <section class="card">
            <div class="card-head">
              <h2>单文件体量热点 Top \${DATA.hotspots.length}</h2>
              <span class="hint">文件名完整显示，&ge;1400 行标红，&ge;900 行标橙</span>
            </div>
            \${hotspotRows}
          </section>
          <section class="card">
            <div class="card-head">
              <h2>跨单元真实依赖边（import-check）</h2>
              <span class="chip \${DATA.totals.importViolations === 0 ? "ok" : "danger"}">\${DATA.totals.importViolations} 违规</span>
            </div>
            <div class="edge-list">\${edgeRows}</div>
            <p style="margin:12px 0 0;font-size:12px;color:var(--ink-secondary)">
              依赖方向铁律：hub / clients / kb 只依赖 protocol；node 依赖 protocol 与 kb；relay 只依赖 protocol/envelope.ts；core 与新目录完全隔离。
            </p>
          </section>
        </div>

        <section class="card">
          <div class="card-head">
            <h2>实盘 API 路由索引（\${DATA.routes.length} 条）</h2>
            <span class="hint">由 hub/src/api、hub/src/tasks/node-api.ts、node/src 直接扫描提取</span>
          </div>
          <div class="filter-bar">
            <input id="q-route" type="search" placeholder="搜索路由路径、方法或文件…">
            <select id="d-route"><option value="">全部领域（\${DATA.routes.length}）</option>\${routeDomains.map((d) => '<option value="' + esc(d) + '">' + esc(d) + '</option>').join("")}</select>
          </div>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>方法</th><th>路径</th><th>所属领域</th><th>定义位置</th></tr></thead>
              <tbody id="tb-routes"></tbody>
            </table>
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <h2>实盘 SQLite 数据表（\${DATA.totals.sqlTables} 常规表 + \${DATA.totals.ftsTables || 0} FTS5）</h2>
            <span class="hint">扫描自 hub/src/db/v*.sql 与 kb/src/db.ts</span>
          </div>
          <div class="filter-bar">
            <input id="q-table" type="search" placeholder="搜索表名或领域…">
            <select id="d-table"><option value="">全部领域（\${DATA.tables.length}）</option>\${tableDomains.map((d) => '<option value="' + esc(d) + '">' + esc(d) + '</option>').join("")}</select>
          </div>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>表名</th><th>库</th><th>领域</th><th>字段数</th><th>定义位置</th></tr></thead>
              <tbody id="tb-tables"></tbody>
            </table>
          </div>
        </section>
      \`;

      const paintRoutes = () => {
        const q = document.getElementById("q-route").value.trim().toLowerCase();
        const dom = document.getElementById("d-route").value;
        const rows = DATA.routes.filter((r) => (!dom || r.domain === dom) && (!q || (r.method + " " + r.path + " " + r.file).toLowerCase().includes(q)));
        document.getElementById("tb-routes").innerHTML = rows.map((r) => \`
          <tr>
            <td><span class="method \${esc(r.method)}">\${esc(r.method)}</span></td>
            <td class="mono">\${esc(r.path)}</td>
            <td>\${esc(r.domain)}</td>
            <td class="mono" style="color:var(--ink-secondary)">\${esc(r.file)}:\${r.line}</td>
          </tr>\`).join("");
      };

      const paintTables = () => {
        const q = document.getElementById("q-table").value.trim().toLowerCase();
        const dom = document.getElementById("d-table").value;
        const rows = DATA.tables.filter((t) => (!dom || t.domain === dom) && (!q || (t.name + " " + t.domain + " " + t.db).toLowerCase().includes(q)));
        document.getElementById("tb-tables").innerHTML = rows.map((t) => \`
          <tr>
            <td class="mono"><strong>\${esc(t.name)}</strong>\${t.kind === "fts5" ? ' <span class="chip warn">FTS5</span>' : ""}</td>
            <td><span class="chip \${t.db === "kb" ? "ok" : "accent"}">\${esc(t.db)}</span></td>
            <td>\${esc(t.domain)}</td>
            <td class="mono">\${t.columns}</td>
            <td class="mono" style="color:var(--ink-secondary)">\${esc(t.file)}:\${t.line}</td>
          </tr>\`).join("");
      };

      document.getElementById("q-route").addEventListener("input", paintRoutes);
      document.getElementById("d-route").addEventListener("change", paintRoutes);
      document.getElementById("q-table").addEventListener("input", paintTables);
      document.getElementById("d-table").addEventListener("change", paintTables);
      paintRoutes();
      paintTables();
    }

    /* Tab 5: Curated Debt Notes (arch-notes.json + localStorage persistence) */
    function loadNotesState() {
      const base = DATA.notes || [];
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return base;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return base;
        const byId = new Map(base.map((n) => [n.id, n]));
        for (const item of parsed) {
          if (item && item.id) byId.set(item.id, { ...(byId.get(item.id) || {}), ...item });
        }
        return [...byId.values()];
      } catch (_) {
        markStorageError();
        return base;
      }
    }

    let notesState = loadNotesState();

    function saveNotesState() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(notesState));
      } catch (_) {
        markStorageError();
      }
    }

    function buildIssueCmd(n) {
      const body = [
        "## 实盘基线",
        "- 分支与提交：\`" + DATA.git.branch + "@" + DATA.git.shortSha + "\`",
        "- 优先级 / 分类：" + n.severity + " / " + n.category,
        "",
        "## 现状与问题依据",
        n.summary,
        "",
        "## 涉及真实文件",
        ...(n.files || []).map((f) => "- \`" + f + "\`"),
        "",
        "## 拆分/优化方向",
        n.direction,
        "",
        "## 必须通过门禁",
        "- \`npm run typecheck\` / \`npm test\` / \`npm run import-check\` / \`npm run protocol-check\` / \`bash scripts/leak-guard.sh\`",
      ].join("\\n");
      return "gh issue create --label arch-debt --title " + JSON.stringify("[arch] " + n.id + ": " + n.title) + " --body " + JSON.stringify(body);
    }

    function renderDebtPanel() {
      const mount = document.getElementById("mount-debt");
      const openCnt = notesState.filter((n) => n.status === "open" || n.status === "in_progress").length;
      const badge = document.getElementById("debt-tab-count");
      if (badge) badge.textContent = String(openCnt);

      const statusLabels = { open: "待治理", in_progress: "处理中", done: "已解决", wontfix: "暂不做" };
      mount.innerHTML = \`
        <section class="card">
          <div class="card-head">
            <h2>人工研判台账（与客观代码扫描严格隔离）</h2>
            <span class="hint">改动自动存 localStorage；点右上角「溯源与导出」可导出覆盖 .ut-work/living/arch-notes.json</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:11px">
            \${notesState.map((n) => \`
              <article class="note-card sev-\${esc(n.severity)}">
                <div class="note-head">
                  <div style="display:flex;flex-wrap:wrap;align-items:center;gap:7px">
                    <span class="chip \${n.severity === "P0" ? "danger" : n.severity === "P1" ? "warn" : "accent"}">\${esc(n.severity)}</span>
                    <span class="mono" style="color:var(--ink-secondary)">\${esc(n.id)}</span>
                    <span class="note-title">\${esc(n.title)}</span>
                  </div>
                  <div style="display:flex;align-items:center;gap:7px">
                    <span class="chip">\${esc(n.category)}</span>
                    <select class="btn btn-sm" data-note-status="\${esc(n.id)}" aria-label="切换 \${esc(n.id)} 状态">
                      \${Object.entries(statusLabels).map(([k, v]) => '<option value="' + k + '"' + (n.status === k ? " selected" : "") + '>' + v + '</option>').join("")}
                    </select>
                  </div>
                </div>
                <div style="font-size:13px">\${esc(n.summary)}</div>
                <div style="font-size:12.5px;color:var(--ink-secondary)"><strong>优化方向：</strong>\${esc(n.direction)}</div>
                <div class="note-files">
                  \${(n.files || []).map((f) => {
                    const miss = (n.missingFiles || []).includes(f);
                    return '<span class="chip ' + (miss ? "danger" : "") + '">' + esc(f) + (miss ? " (缺失)" : "") + '</span>';
                  }).join("")}
                </div>
                <div class="note-actions">
                  <button type="button" class="btn btn-sm" data-copy-issue="\${esc(n.id)}">复制 gh issue create 命令</button>
                  \${n.issue ? '<span class="chip accent">关联 ' + esc(n.issue) + '</span>' : ""}
                </div>
              </article>\`).join("")}
          </div>
        </section>
      \`;

      mount.querySelectorAll("[data-note-status]").forEach((sel) => {
        sel.addEventListener("change", () => {
          const id = sel.getAttribute("data-note-status");
          const item = notesState.find((x) => x.id === id);
          if (item) { item.status = sel.value; saveNotesState(); renderDebtPanel(); showToast(id + " 状态已更新"); }
        });
      });
      mount.querySelectorAll("[data-copy-issue]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const item = notesState.find((x) => x.id === btn.getAttribute("data-copy-issue"));
          if (!item) return;
          try { await navigator.clipboard.writeText(buildIssueCmd(item)); showToast("已复制 gh issue create 命令"); }
          catch (_) { showToast("复制失败，请检查剪贴板权限"); }
        });
      });
    }

    function initNoteDialog() {
      const dlg = document.getElementById("note-dialog");
      const form = document.getElementById("note-form");
      document.getElementById("btn-add-note").addEventListener("click", () => { form.reset(); dlg.showModal(); });
      dlg.addEventListener("close", () => {
        if (dlg.returnValue !== "save") return;
        const nextNum = notesState.length + 1;
        const id = "ARCH-" + String(nextNum).padStart(2, "0");
        const files = document.getElementById("f-files").value.split(",").map((s) => s.trim()).filter(Boolean);
        notesState.unshift({
          id,
          severity: document.getElementById("f-sev").value,
          category: document.getElementById("f-cat").value.trim() || "架构优化",
          status: "open",
          title: document.getElementById("f-title").value.trim(),
          summary: document.getElementById("f-summary").value.trim(),
          files,
          missingFiles: [],
          direction: document.getElementById("f-dir").value.trim(),
          issue: "",
        });
        saveNotesState();
        renderDebtPanel();
        selectTab("tab-debt");
        showToast("已保存 " + id);
      });

      document.getElementById("btn-export-notes").addEventListener("click", () => {
        const clean = notesState.map(({ missingFiles, ...rest }) => rest);
        const blob = new Blob([JSON.stringify({ version: 1, updatedAt: new Date().toISOString().slice(0, 10), notes: clean }, null, 2) + "\\n"], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "arch-notes.json";
        a.click();
        URL.revokeObjectURL(a.href);
        showToast("已导出 arch-notes.json");
      });
    }

    initTheme();
    renderOverview();
    renderSubsystemsPanel();
    renderFlowsPanel();
    renderInventoryPanel();
    renderDebtPanel();
    initNoteDialog();
  </script>
</body>
</html>
`;
}
