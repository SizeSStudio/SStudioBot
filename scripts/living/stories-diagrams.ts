// Server-side deterministic SVG diagram generators for UnTread User Stories & Tone Workbench (Pin 2).
// Produces zero-overflow interactive SVGs anchored to docs/design/00-why.md (PD-03):
//   1. Five-Ring Dual-Track Overview SVG (code readiness vs. real-life lived status + gravity balance)
//   2. §0.3 Five Understanding Sources Flow SVG (work traces / daily+body / others / offline lens / my words)
//   3. Surface × Ring Coverage & Dual-Track Matrix SVG (Tab 2)
//   4. End-to-End User Journey Step Pipelines SVG (Tab 3)

import type { CheckedStory, LivedStatus, StoriesReport, StoryEntry } from "../stories-check.ts";
import { RING_ORDER, SURFACE_ORDER } from "./stories-model.ts";
import type { RingId, SourceCodeState, SourceLivedState, SurfaceId, UserJourney } from "./stories-model.ts";

function esc(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

function wrapUnits(text: string, maxUnits: number, maxLines: number): string[] {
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
      lines.push(truncateUnits(`${cur}${tok}`.trimEnd(), maxUnits));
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

function statusPalette(status: StoryEntry["status"] | "missing"): { bg: string; fg: string; label: string } {
  switch (status) {
    case "verified":
      return { bg: "var(--ok-soft)", fg: "var(--ok)", label: "代码齐" };
    case "partial":
      return { bg: "var(--warn-soft)", fg: "var(--warn)", label: "代码半" };
    case "gap":
      return { bg: "var(--danger-soft)", fg: "var(--danger)", label: "缺口" };
    case "idea":
      return { bg: "var(--bg-subtle)", fg: "var(--ink-secondary)", label: "构想" };
    default:
      return { bg: "var(--bg-subtle)", fg: "var(--ink-tertiary)", label: "未建档" };
  }
}

function livedPalette(lived: LivedStatus | "missing"): { bg: string; fg: string; label: string; dot: string } {
  switch (lived) {
    case "lived":
      return { bg: "var(--ok-soft)", fg: "var(--ok)", label: "已跑通", dot: "var(--ok)" };
    case "friction":
      return { bg: "var(--danger-soft)", fg: "var(--danger)", label: "真用别扭", dot: "var(--danger)" };
    case "untested":
      return { bg: "var(--warn-soft)", fg: "var(--warn)", label: "未真跑", dot: "var(--warn)" };
    default:
      return { bg: "var(--bg-subtle)", fg: "var(--ink-tertiary)", label: "未知", dot: "var(--ink-tertiary)" };
  }
}

function surfacePalette(surface: SurfaceId): { bg: string; fg: string } {
  switch (surface) {
    case "对话":
      return { bg: "var(--accent-soft)", fg: "var(--accent)" };
    case "办事":
      return { bg: "var(--warn-soft)", fg: "var(--warn)" };
    case "回看":
      return { bg: "var(--ok-soft)", fg: "var(--ok)" };
    case "自己":
      return { bg: "var(--accent-soft)", fg: "var(--accent)" };
    default:
      return { bg: "var(--bg-subtle)", fg: "var(--ink-secondary)" };
  }
}

function sourceCodeBadge(state: SourceCodeState, verified: number, total: number): { bg: string; fg: string; label: string } {
  if (state === "ready") return { bg: "var(--ok-soft)", fg: "var(--ok)", label: `代码齐 ${verified}/${total}` };
  if (state === "partial") return { bg: "var(--warn-soft)", fg: "var(--warn)", label: `代码半通 ${verified}/${total}` };
  return { bg: "var(--danger-soft)", fg: "var(--danger)", label: `代码未通 ${verified}/${total}` };
}

function sourceLivedBadge(
  state: SourceLivedState,
  lived: number,
  friction: number,
  total: number,
): { bg: string; fg: string; label: string } {
  if (state === "flowing") return { bg: "var(--ok-soft)", fg: "var(--ok)", label: `生活已通 ${lived}/${total}` };
  if (state === "partial") return { bg: "var(--accent-soft)", fg: "var(--accent)", label: `生活部分 ${lived}/${total}` };
  if (state === "friction") return { bg: "var(--danger-soft)", fg: "var(--danger)", label: `真用别扭 ${friction} · 通 ${lived}/${total}` };
  return { bg: "var(--warn-soft)", fg: "var(--warn)", label: `未真用验 ${lived}/${total}` };
}

/** 1. Five-Ring Dual-Track Overview SVG (Tab 1 Primary Diagram 1) */
export function renderStoryOverviewSvg(report: StoriesReport): string {
  const { model, summary, stories } = report;
  const byId = new Map(stories.map((s) => [s.id, s]));
  const ringMap = new Map(model.rings.map((r) => [r.id, r]));

  const measureRing = ringMap.get("分寸");
  const baseRing = ringMap.get("底座");
  const cycleRings: RingId[] = ["办", "读", "参", "觉", "改"];

  const empty = {
    total: 0,
    verified: 0,
    partial: 0,
    gap: 0,
    idea: 0,
    lived: 0,
    untested: 0,
    friction: 0,
    fresh: 0,
    drifted: 0,
    broken: 0,
    unmapped: 0,
  };
  const mCounts = measureRing?.counts ?? empty;
  const bCounts = baseRing?.counts ?? empty;
  const healthOk = summary.broken === 0;

  // Center 5 cycle ring cards: 5 × 198 + 4 × 27 = 1098, x starts at 31 -> 1129
  const cardW = 198;
  const cardH = 198;
  const gapX = 27;
  const startX = 31;
  const cardY = 140;

  let cycleEdges = "";
  let cycleNodes = "";

  cycleRings.forEach((rid, i) => {
    const r = ringMap.get(rid);
    const x = startX + i * (cardW + gapX);
    const c = r?.counts ?? empty;
    const n = Math.max(1, c.total);

    // Honest dual-track border: green only when code has no gaps AND at least half are lived without friction.
    const hasRed = c.gap > 0 || c.broken > 0 || c.friction > 0;
    const isTrulyLived = c.total > 0 && !hasRed && c.partial === 0 && c.lived >= Math.ceil(c.total / 2);
    const border = hasRed ? "var(--danger)" : isTrulyLived ? "var(--ok)" : "var(--warn)";
    const subLines = wrapUnits(r?.subtitle ?? "", 24, 2);

    const ringStories = (r?.storyIds ?? []).map((id) => byId.get(id)).filter((x): x is CheckedStory => Boolean(x));
    const shownPills = ringStories.slice(0, 3);
    const extraCount = Math.max(0, ringStories.length - shownPills.length);

    let pillsSvg = "";
    const pillW = extraCount > 0 ? 48 : 54;
    const pillStep = extraCount > 0 ? 51 : 58;
    shownPills.forEach((st, pIdx) => {
      const pal = statusPalette(st.status);
      const lPal = livedPalette(st.livedStatus);
      const px = x + 12 + pIdx * pillStep;
      const py = cardY + 86;
      pillsSvg += `<rect x="${px}" y="${py}" width="${pillW}" height="20" rx="5" fill="${pal.bg}"/>
        <text x="${px + pillW / 2 - 3}" y="${py + 13.5}" text-anchor="middle" font-size="9.2" font-family="var(--font-mono)" font-weight="650" fill="${pal.fg}">${esc(st.id)}</text>
        <circle cx="${px + pillW - 6}" cy="${py + 10}" r="2.8" fill="${lPal.dot}"/>`;
    });
    if (extraCount > 0) {
      pillsSvg += `<rect x="${x + cardW - 31}" y="${cardY + 86}" width="19" height="20" rx="5" fill="var(--bg-subtle)"/>
        <text x="${x + cardW - 21.5}" y="${cardY + 99.5}" text-anchor="middle" font-size="9" font-family="var(--font-mono)" font-weight="650" fill="var(--ink-secondary)">+${extraCount}</text>`;
    } else if (ringStories.length === 0) {
      pillsSvg += `<text x="${x + 12}" y="${cardY + 100}" font-size="10" fill="var(--ink-tertiary)">暂无挂接故事</text>`;
    }

    // Dual-track progress bars inside each ring card
    const barX = x + 46;
    const barW = 92;
    const codeBarY = cardY + 125;
    const livedBarY = cardY + 157;

    const codeVerW = Math.round((c.verified / n) * barW);
    const codePartW = Math.round((c.partial / n) * barW);
    const codeGapW = Math.max(0, Math.min(barW - codeVerW - codePartW, Math.round((c.gap / n) * barW)));

    const livedOkW = Math.round((c.lived / n) * barW);
    const livedFricW = Math.max(0, Math.min(barW - livedOkW, Math.round((c.friction / n) * barW)));

    const codeNumColor = c.gap > 0 ? "var(--danger)" : c.partial > 0 ? "var(--warn)" : "var(--ok)";
    const livedNumColor = c.friction > 0 ? "var(--danger)" : c.lived === 0 && c.total > 0 ? "var(--warn)" : "var(--ok)";
    const livedTail = c.friction > 0 ? `${c.lived}/${c.total}!` : `${c.lived}/${c.total}`;

    cycleNodes += `<g class="svg-click" data-jump-ring="${esc(rid)}" role="button" tabindex="0" aria-label="下钻查看 ${esc(rid)} 环故事">
      <rect x="${x}" y="${cardY}" width="${cardW}" height="${cardH}" rx="12" fill="var(--bg-surface)" stroke="${border}" stroke-width="1.6"/>
      <rect x="${x + 12}" y="${cardY + 12}" width="28" height="24" rx="6" fill="var(--accent)"/>
      <text x="${x + 26}" y="${cardY + 28.5}" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-ink)">${esc(rid)}</text>
      <text x="${x + 48}" y="${cardY + 28}" font-size="12.5" font-weight="700" fill="var(--ink-primary)">${esc((r?.title ?? rid).replace(/^.+?·\s*/, ""))}</text>
      <text x="${x + 12}" y="${cardY + 52}" font-size="10.2" fill="var(--ink-secondary)">${esc(subLines[0] ?? "")}</text>
      ${subLines[1] ? `<text x="${x + 12}" y="${cardY + 67}" font-size="10.2" fill="var(--ink-secondary)">${esc(subLines[1])}</text>` : ""}
      ${pillsSvg}

      <!-- Track 1: Code readiness -->
      <text x="${x + 12}" y="${codeBarY + 9}" font-size="10" font-weight="650" fill="var(--ink-secondary)">代码</text>
      <rect x="${barX}" y="${codeBarY + 1}" width="${barW}" height="9" rx="4.5" fill="var(--bg-track)"/>
      ${codeVerW > 0 ? `<rect x="${barX}" y="${codeBarY + 1}" width="${codeVerW}" height="9" rx="4.5" fill="var(--ok)"/>` : ""}
      ${codePartW > 0 ? `<rect x="${barX + codeVerW}" y="${codeBarY + 1}" width="${codePartW}" height="9" rx="2" fill="var(--warn)"/>` : ""}
      ${codeGapW > 0 ? `<rect x="${barX + codeVerW + codePartW}" y="${codeBarY + 1}" width="${codeGapW}" height="9" rx="2" fill="var(--danger)" fill-opacity="0.85"/>` : ""}
      <text x="${x + cardW - 12}" y="${codeBarY + 9}" text-anchor="end" font-size="10" font-family="var(--font-mono)" font-weight="700" fill="${codeNumColor}">${c.verified}/${c.total}</text>

      <!-- Track 2: Real-life lived status -->
      <text x="${x + 12}" y="${livedBarY + 9}" font-size="10" font-weight="650" fill="var(--ink-secondary)">生活</text>
      <rect x="${barX}" y="${livedBarY + 1}" width="${barW}" height="9" rx="4.5" fill="var(--bg-track)" stroke="var(--border)" stroke-width="0.6"/>
      ${livedOkW > 0 ? `<rect x="${barX}" y="${livedBarY + 1}" width="${livedOkW}" height="9" rx="4.5" fill="var(--ok)"/>` : ""}
      ${livedFricW > 0 ? `<rect x="${barX + livedOkW}" y="${livedBarY + 1}" width="${livedFricW}" height="9" rx="2" fill="var(--danger)"/>` : ""}
      <text x="${x + cardW - 12}" y="${livedBarY + 9}" text-anchor="end" font-size="10" font-family="var(--font-mono)" font-weight="700" fill="${livedNumColor}">${esc(livedTail)}</text>

      <text x="${x + 12}" y="${cardY + cardH - 12}" font-size="9.5" fill="var(--ink-tertiary)">${c.lived === 0 && c.total > 0 ? "尚未真用跑通 · 点击下钻 →" : c.friction > 0 ? `${c.friction} 条真用别扭 · 点击下钻 →` : "点击下钻查故事 →"}</text>
    </g>`;

    if (i < cycleRings.length - 1) {
      const x1 = x + cardW;
      const x2 = x + cardW + gapX - 2;
      const midY = cardY + cardH / 2;
      cycleEdges += `<line x1="${x1}" y1="${midY}" x2="${x2}" y2="${midY}" stroke="var(--accent)" stroke-width="1.8" marker-end="url(#st-arr-main)"/>`;
    }
  });

  // Return loop from 改 back to 办
  const firstCx = startX + cardW / 2;
  const lastCx = startX + 4 * (cardW + gapX) + cardW / 2;
  const loopY = cardY + cardH + 24;

  // Gravity balance banner (y=402, h=58)
  const g = model.gravity;
  const gY = 402;
  const gTone =
    g.level === "skewed"
      ? { bg: "var(--danger-soft)", fg: "var(--danger)", badge: "重心偏移" }
      : g.level === "watch"
        ? { bg: "var(--warn-soft)", fg: "var(--warn)", badge: "重心观察" }
        : { bg: "var(--ok-soft)", fg: "var(--ok)", badge: "重心均衡" };

  // Bottom foundation bar (y=474, h=58)
  const baseY = 474;
  const mBadgeTone = mCounts.gap > 0 || mCounts.friction > 0 ? "danger" : mCounts.lived > 0 ? "ok" : "warn";

  return `<svg class="story-svg" viewBox="0 0 1160 546" role="img" aria-label="UnTread 五环双轨全景与重心偏移监测图">
  <defs>
    <marker id="st-arr-main" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--accent)"/>
    </marker>
    <marker id="st-arr-ok" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--ok)"/>
    </marker>
  </defs>

  <!-- Top Crosscut Band: Measure & Tone (分寸) -->
  <g class="svg-click" data-jump-ring="分寸" role="button" tabindex="0" aria-label="查看分寸横切守门故事">
    <rect x="14" y="14" width="1132" height="74" rx="13" fill="var(--warn-soft)" fill-opacity="0.45" stroke="var(--warn)" stroke-opacity="0.55" stroke-dasharray="5 4"/>
    <rect x="24" y="22" width="1112" height="58" rx="10" fill="var(--bg-surface)" stroke="var(--warn)" stroke-width="1.3"/>
    <rect x="38" y="32" width="44" height="22" rx="6" fill="var(--warn-soft)"/>
    <text x="60" y="47" text-anchor="middle" font-size="11" font-weight="700" fill="var(--warn)">分寸</text>
    <text x="92" y="47" font-size="13.5" font-weight="700" fill="var(--ink-primary)">横切守门 · 先安静、不绕着苦转、两段式惯性、口吻按人调、称谓用「用户」</text>
    <text x="38" y="68" font-size="10.8" fill="var(--ink-secondary)">00-why.md §0.4 + PD-01/PD-02/PD-03：主动看、克制说；不把单测绿当体验成</text>
    <rect x="814" y="35" width="308" height="30" rx="7" fill="var(--${mBadgeTone}-soft)"/>
    <text x="968" y="54" text-anchor="middle" font-size="10.8" font-family="var(--font-mono)" font-weight="650" fill="var(--${mBadgeTone})">代码 ${mCounts.verified}/${mCounts.total} · 生活 ${mCounts.lived}/${mCounts.total} · 点击下钻 →</text>
  </g>

  <!-- Center Zone: 5-Ring Core Life Loop (Dual Track) -->
  <rect x="14" y="102" width="1132" height="286" rx="14" fill="var(--accent-soft)" fill-opacity="0.30" stroke="var(--accent)" stroke-opacity="0.45"/>
  <text x="31" y="125" font-size="11.5" font-weight="700" fill="var(--accent)">五环双轨全景 · 办 → 读 → 参 → 觉 → 改（上轨=代码就绪 · 下轨=生活跑通 · 胶囊右点：绿=已跑通 / 橙=未真跑 / 红=别扭）</text>
  ${cycleEdges}
  ${cycleNodes}

  <!-- Return loop: 改 -> 办 -->
  <path d="M ${lastCx} ${cardY + cardH} L ${lastCx} ${loopY} L ${firstCx} ${loopY} L ${firstCx} ${cardY + cardH + 2}" fill="none" stroke="var(--ok)" stroke-width="1.6" stroke-dasharray="5 3" marker-end="url(#st-arr-ok)"/>
  <rect x="448" y="${loopY - 12}" width="264" height="24" rx="12" fill="var(--bg-surface)" stroke="var(--ok)" stroke-opacity="0.55"/>
  <text x="580" y="${loopY + 4}" text-anchor="middle" font-size="11" font-weight="650" fill="var(--ok)">红尘里修 · 回到办事验证改得怎样</text>

  <!-- Dynamic Gravity Balance Alert Band -->
  <rect x="14" y="${gY}" width="1132" height="58" rx="12" fill="${gTone.bg}" stroke="${gTone.fg}" stroke-width="1.4"/>
  <rect x="28" y="${gY + 11}" width="72" height="22" rx="6" fill="${gTone.fg}"/>
  <text x="64" y="${gY + 26}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-ink)">${esc(gTone.badge)}</text>
  <text x="112" y="${gY + 26}" font-size="12.5" font-weight="700" fill="var(--ink-primary)">${esc(truncateUnits(g.headline, 128))}</text>
  <text x="28" y="${gY + 47}" font-size="10.8" fill="var(--ink-secondary)">${esc(truncateUnits(g.detail, 146))}</text>

  <!-- Bottom Foundation Bar -->
  <g class="svg-click" data-jump-surface="系统与渠道" role="button" tabindex="0" aria-label="查看系统与渠道底座故事">
    <rect x="14" y="${baseY}" width="1132" height="58" rx="12" fill="var(--bg-surface)" stroke="${healthOk ? "var(--border-strong)" : "var(--danger)"}" stroke-width="1.4"/>
    <text x="32" y="${baseY + 24}" font-size="13" font-weight="700" fill="var(--ink-primary)">系统与安全底座（底座环：代码 ${bCounts.verified}/${bCounts.total} · 生活 ${bCounts.lived}/${bCounts.total}）</text>
    <text x="32" y="${baseY + 44}" font-size="10.8" fill="var(--ink-secondary)">7×24 launchd 常驻 · 胶水全审计 · 密钥只写不读 · self/ 硬隔离 · 对外发信 L2 审批 · D 级红线用户亲批</text>
    <rect x="742" y="${baseY + 15}" width="388" height="28" rx="7" fill="${healthOk ? "var(--bg-subtle)" : "var(--danger-soft)"}"/>
    <text x="936" y="${baseY + 33}" text-anchor="middle" font-size="10.8" font-family="var(--font-mono)" font-weight="650" fill="${healthOk ? "var(--ink-primary)" : "var(--danger)"}">全局 代码 ${summary.verified}/${summary.total} · 生活 ${summary.lived}/${summary.total} · ${summary.drifted} 待复核 · ${summary.broken} 断裂</text>
  </g>
</svg>`;
}

/** 2. 00-why.md §0.3 Five Understanding Sources Flow SVG (Tab 1 Primary Diagram 2) */
export function renderUnderstandingSourcesSvg(report: StoriesReport): string {
  const { model, stories } = report;
  const byId = new Map(stories.map((s) => [s.id, s]));
  const sources = model.understandingSources;

  const svgW = 1160;
  const padX = 15;
  const gapX = 15;
  const cardW = 214; // 5 * 214 + 4 * 15 = 1130, 15 + 1130 + 15 = 1160
  const cardY = 44;
  const cardH = 228;

  let cards = "";
  let arrows = "";

  const codeReadySources = sources.filter((s) => s.codeState === "ready").length;
  const livedFlowSources = sources.filter((s) => s.livedState === "flowing" || s.livedState === "partial").length;

  sources.forEach((src, idx) => {
    const x = padX + idx * (cardW + gapX);
    const cx = x + cardW / 2;
    const cBadge = sourceCodeBadge(src.codeState, src.counts.verified, src.counts.total);
    const lBadge = sourceLivedBadge(src.livedState, src.counts.lived, src.counts.friction, src.counts.total);

    const border =
      src.livedState === "friction" || src.codeState === "blocked"
        ? "var(--danger)"
        : src.livedState === "flowing"
          ? "var(--ok)"
          : "var(--warn)";

    const watchLines = wrapUnits(src.watches, 27, 2);
    const mechLine = truncateUnits(src.mechanism, 27);

    // Story pills: up to 2 rows × 3 pills (width 58, gap 6 -> 186px inside 190px inner width)
    const maxSlots = 6;
    const hasExtra = src.storyIds.length > maxSlots;
    const shownIds = hasExtra ? src.storyIds.slice(0, maxSlots - 1) : src.storyIds.slice(0, maxSlots);
    const extraN = src.storyIds.length - shownIds.length;
    const pillW = 58;
    const pillH = 21;
    let pillsSvg = "";

    shownIds.forEach((sid, pIdx) => {
      const st = byId.get(sid);
      const pal = statusPalette(st?.status ?? "missing");
      const lPal = livedPalette(st?.livedStatus ?? "missing");
      const col = pIdx % 3;
      const row = Math.floor(pIdx / 3);
      const px = x + 12 + col * (pillW + 6);
      const py = cardY + 102 + row * (pillH + 6);
      pillsSvg += `<rect x="${px}" y="${py}" width="${pillW}" height="${pillH}" rx="5" fill="${pal.bg}"/>
        <text x="${px + pillW / 2 - 3}" y="${py + 14}" text-anchor="middle" font-size="9.5" font-family="var(--font-mono)" font-weight="700" fill="${pal.fg}">${esc(sid)}</text>
        <circle cx="${px + pillW - 6.5}" cy="${py + 10.5}" r="2.7" fill="${lPal.dot}"/>`;
    });
    if (hasExtra) {
      const px = x + 12 + 2 * (pillW + 6);
      const py = cardY + 102 + (pillH + 6);
      pillsSvg += `<rect x="${px}" y="${py}" width="${pillW}" height="${pillH}" rx="5" fill="var(--bg-subtle)"/>
        <text x="${px + pillW / 2}" y="${py + 14}" text-anchor="middle" font-size="9.5" font-family="var(--font-mono)" font-weight="700" fill="var(--ink-secondary)">+${extraN}</text>`;
    } else if (shownIds.length === 0) {
      pillsSvg += `<text x="${x + 12}" y="${cardY + 118}" font-size="10" fill="var(--ink-tertiary)">暂无挂接故事</text>`;
    }

    cards += `<g class="svg-click" data-jump-source="${esc(src.id)}" role="button" tabindex="0" aria-label="下钻查看 ${esc(src.title)} 关联故事">
      <rect x="${x}" y="${cardY}" width="${cardW}" height="${cardH}" rx="12" fill="var(--bg-surface)" stroke="${border}" stroke-width="1.5"/>
      <text x="${x + 12}" y="${cardY + 24}" font-size="13" font-weight="700" fill="var(--ink-primary)">${esc(src.title)}</text>
      <rect x="${x + cardW - 54}" y="${cardY + 10}" width="42" height="19" rx="5" fill="var(--bg-subtle)"/>
      <text x="${x + cardW - 33}" y="${cardY + 23}" text-anchor="middle" font-size="9.5" font-family="var(--font-mono)" font-weight="650" fill="var(--ink-secondary)">§0.3</text>

      <text x="${x + 12}" y="${cardY + 46}" font-size="10.2" fill="var(--ink-secondary)">${esc(watchLines[0] ?? "")}</text>
      ${watchLines[1] ? `<text x="${x + 12}" y="${cardY + 61}" font-size="10.2" fill="var(--ink-secondary)">${esc(watchLines[1])}</text>` : ""}
      <text x="${x + 12}" y="${cardY + 84}" font-size="9.8" fill="var(--ink-tertiary)">通道：${esc(mechLine)}</text>

      ${pillsSvg}

      <rect x="${x + 12}" y="${cardY + 162}" width="${cardW - 24}" height="22" rx="6" fill="${cBadge.bg}"/>
      <text x="${x + cardW / 2}" y="${cardY + 176.5}" text-anchor="middle" font-size="10.2" font-family="var(--font-mono)" font-weight="650" fill="${cBadge.fg}">${esc(cBadge.label)}</text>

      <rect x="${x + 12}" y="${cardY + 190}" width="${cardW - 24}" height="24" rx="6" fill="${lBadge.bg}"/>
      <text x="${x + cardW / 2}" y="${cardY + 205.5}" text-anchor="middle" font-size="10.2" font-family="var(--font-mono)" font-weight="700" fill="${lBadge.fg}">${esc(lBadge.label)}</text>
    </g>`;

    const arrowStroke =
      src.livedState === "flowing" || src.livedState === "partial"
        ? "var(--ok)"
        : src.livedState === "friction"
          ? "var(--danger)"
          : "var(--ink-tertiary)";
    const dash = src.livedState === "flowing" ? "" : ' stroke-dasharray="4 3"';
    arrows += `<line x1="${cx}" y1="${cardY + cardH}" x2="${cx}" y2="296" stroke="${arrowStroke}" stroke-width="1.6"${dash} marker-end="url(#src-arr)"/>`;
  });

  const busY = 298;
  return `<svg class="story-svg" viewBox="0 0 ${svgW} 364" role="img" aria-label="00-why.md §0.3 五类读懂我来源通断盘">
  <defs>
    <marker id="src-arr" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--accent)"/>
    </marker>
  </defs>

  <text x="16" y="27" font-size="12" font-weight="700" fill="var(--accent)">00-why.md §0.3 五类「读懂我」来源通断盘（点击任意通道下钻对应故事 · 实线=生活已通 / 虚线=未真跑或别扭）</text>
  ${cards}
  ${arrows}

  <rect x="15" y="${busY}" width="1130" height="52" rx="11" fill="var(--accent-soft)" fill-opacity="0.42" stroke="var(--accent)" stroke-opacity="0.5"/>
  <text x="32" y="${busY + 22}" font-size="12.5" font-weight="700" fill="var(--ink-primary)">汇入「带证据的理解」（§0.3：不等你开口主动看 · 说要克制 · 来源默认关由你开 · 知足不贪多）</text>
  <text x="32" y="${busY + 40}" font-size="10.8" fill="var(--ink-secondary)">每一条理解都说得出原始出处，看得见、改得了、删得掉、随时放下；不借分析他人评判亲友</text>
  <rect x="854" y="${busY + 12}" width="276" height="28" rx="7" fill="var(--bg-surface)" stroke="var(--border-strong)"/>
  <text x="992" y="${busY + 30}" text-anchor="middle" font-size="10.8" font-family="var(--font-mono)" font-weight="700" fill="var(--accent)">5 通道：代码齐 ${codeReadySources}/5 · 生活有通 ${livedFlowSources}/5</text>
</svg>`;
}

/** 3. Surface × Ring Coverage & Dual-Track Matrix SVG (Tab 2) */
export function renderStoryMatrixSvg(report: StoriesReport): string {
  const byId = new Map(report.stories.map((s) => [s.id, s]));
  const cellMap = new Map(report.model.matrix.map((c) => [`${c.surface}::${c.ring}`, c]));

  const svgW = 1160;
  const padX = 14;
  const labelW = 148;
  const colGap = 6;
  const colW = 134; // 14 + 148 + 7*(6+134) = 1142
  const headerH = 44;
  const rowH = 76;
  const rowGap = 8;
  const svgH = headerH + 14 + SURFACE_ORDER.length * rowH + (SURFACE_ORDER.length - 1) * rowGap + 16;

  let markup = "";

  markup += `<rect x="${padX}" y="12" width="${labelW}" height="${headerH - 8}" rx="8" fill="var(--bg-subtle)"/>
    <text x="${padX + labelW / 2}" y="35" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--ink-secondary)">触点分区 \\ 五环</text>`;

  RING_ORDER.forEach((ring, cIdx) => {
    const cx = padX + labelW + colGap + cIdx * (colW + colGap);
    const ringSpec = report.model.rings.find((r) => r.id === ring);
    const total = ringSpec?.counts.total ?? 0;
    const isCross = ring === "分寸" || ring === "底座";
    markup += `<g class="svg-click matrix-col-head" data-matrix-ring="${esc(ring)}" role="button" tabindex="0" aria-label="按 ${esc(ring)} 环筛选">
      <rect x="${cx}" y="12" width="${colW}" height="${headerH - 8}" rx="8" fill="${isCross ? "var(--warn-soft)" : "var(--accent-soft)"}" stroke="${isCross ? "var(--warn)" : "var(--accent)"}" stroke-opacity="0.35"/>
      <text x="${cx + colW / 2}" y="34" text-anchor="middle" font-size="12" font-weight="700" fill="${isCross ? "var(--warn)" : "var(--accent)"}">${esc(ring)}环 (${total})</text>
    </g>`;
  });

  SURFACE_ORDER.forEach((surface, rIdx) => {
    const ry = headerH + 14 + rIdx * (rowH + rowGap);
    const sfSpec = report.model.surfaces.find((s) => s.id === surface);
    const sfTotal = sfSpec?.counts.total ?? 0;
    const sfVer = sfSpec?.counts.verified ?? 0;
    const sfLived = sfSpec?.counts.lived ?? 0;

    markup += `<g class="svg-click matrix-row-head" data-matrix-surface="${esc(surface)}" role="button" tabindex="0" aria-label="按 ${esc(surface)} 分区筛选">
      <rect x="${padX}" y="${ry}" width="${labelW}" height="${rowH}" rx="10" fill="var(--bg-surface)" stroke="var(--border-strong)"/>
      <text x="${padX + 11}" y="${ry + 27}" font-size="13" font-weight="700" fill="var(--ink-primary)">${esc(surface)}</text>
      <text x="${padX + 11}" y="${ry + 46}" font-size="10" font-family="var(--font-mono)" fill="var(--ink-secondary)">代码 ${sfVer}/${sfTotal}</text>
      <text x="${padX + 11}" y="${ry + 62}" font-size="10" font-family="var(--font-mono)" fill="${sfLived > 0 ? "var(--ok)" : "var(--warn)"}">生活 ${sfLived}/${sfTotal}</text>
    </g>`;

    RING_ORDER.forEach((ring, cIdx) => {
      const cx = padX + labelW + colGap + cIdx * (colW + colGap);
      const cell = cellMap.get(`${surface}::${ring}`);
      const ids = cell?.storyIds ?? [];

      if (ids.length === 0) {
        markup += `<rect x="${cx}" y="${ry}" width="${colW}" height="${rowH}" rx="10" fill="var(--bg-subtle)" fill-opacity="0.36" stroke="var(--border)" stroke-dasharray="3 3"/>
          <text x="${cx + colW / 2}" y="${ry + rowH / 2 + 4}" text-anchor="middle" font-size="12" fill="var(--ink-tertiary)">—</text>`;
        return;
      }

      const hasRed = (cell?.counts.gap ?? 0) > 0 || (cell?.counts.broken ?? 0) > 0 || (cell?.counts.friction ?? 0) > 0;
      const allLived = (cell?.counts.total ?? 0) > 0 && cell?.counts.lived === cell?.counts.total;
      const cellStroke = hasRed ? "var(--danger)" : allLived ? "var(--ok)" : "var(--warn)";

      markup += `<rect class="matrix-cell-box" data-cell-sf="${esc(surface)}" data-cell-ring="${esc(ring)}" x="${cx}" y="${ry}" width="${colW}" height="${rowH}" rx="10" fill="var(--bg-surface)" stroke="${cellStroke}" stroke-opacity="0.55" stroke-width="1.3"/>`;

      const shown = ids.slice(0, 4);
      const pillW = 57;
      const pillH = 24;
      shown.forEach((sid, pIdx) => {
        const st = byId.get(sid);
        if (!st) return;
        const pal = statusPalette(st.status);
        const lPal = livedPalette(st.livedStatus);
        const col = pIdx % 2;
        const row = Math.floor(pIdx / 2);
        const px = cx + 8 + col * (pillW + 4);
        const py = ry + (shown.length <= 2 ? 26 : 10 + row * (pillH + 6));
        const driftDot = st.health === "broken" ? "var(--danger)" : st.health === "drifted" ? "var(--warn)" : "";

        markup += `<g class="svg-click matrix-story-pill" data-story-id="${esc(sid)}" data-surface="${esc(surface)}" data-ring="${esc(ring)}" role="button" tabindex="0" aria-label="查看 ${esc(sid)} ${esc(st.title)}">
          <rect class="pill-rect" x="${px}" y="${py}" width="${pillW}" height="${pillH}" rx="6" fill="${pal.bg}" stroke="${pal.fg}" stroke-opacity="0.45"/>
          <circle cx="${px + 7.5}" cy="${py + 12}" r="2.8" fill="${lPal.dot}"><title>生活态：${esc(lPal.label)}</title></circle>
          <text x="${px + (driftDot ? 29 : 32)}" y="${py + 15.5}" text-anchor="middle" font-size="10" font-family="var(--font-mono)" font-weight="700" fill="${pal.fg}">${esc(sid)}</text>
          ${driftDot ? `<circle cx="${px + pillW - 6.5}" cy="${py + 7}" r="2.7" fill="${driftDot}"><title>${esc(st.driftSummary)}</title></circle>` : ""}
        </g>`;
      });

      if (ids.length > 4) {
        markup += `<text x="${cx + colW - 8}" y="${ry + rowH - 6}" text-anchor="end" font-size="9.5" font-family="var(--font-mono)" fill="var(--ink-tertiary)">+${ids.length - 4}</text>`;
      }
    });
  });

  return `<svg class="story-svg" viewBox="0 0 ${svgW} ${svgH}" role="img" aria-label="UnTread 四分区与五环双轨覆盖矩阵">
  ${markup}
</svg>`;
}

/** 4. End-to-End User Journey Step Pipeline SVG (Tab 3) */
export function renderJourneySvg(journey: UserJourney): string {
  const steps = journey.steps;
  const cols = steps.length <= 4 ? Math.max(1, steps.length) : Math.ceil(steps.length / 2);
  const rows = Math.ceil(steps.length / cols);
  const svgW = 1120;
  const padX = 18;
  const gapX = 32;
  const gapY = 44;
  const cardW = Math.floor((svgW - padX * 2 - gapX * (cols - 1)) / cols);
  const cardH = 142;
  const svgH = 20 + rows * cardH + Math.max(0, rows - 1) * gapY + 20;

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
      edges += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y1}" stroke="var(--accent)" stroke-width="1.8" marker-end="url(#j-arr)"/>`;
    } else {
      const x1 = p1.x + cardW / 2;
      const y1 = p1.y + cardH;
      const midY = y1 + gapY / 2;
      const x2 = p2.x + cardW / 2;
      const y2 = p2.y - 2;
      edges += `<path d="M ${x1} ${y1} L ${x1} ${midY} L ${x2} ${midY} L ${x2} ${y2}" fill="none" stroke="var(--accent)" stroke-width="1.6" stroke-dasharray="5 3" marker-end="url(#j-arr)"/>`;
    }
  }

  let nodes = "";
  steps.forEach((step, idx) => {
    const pos = positions[idx]!;
    const sfPal = surfacePalette(step.surface);
    const stPal = statusPalette(step.status);
    const lvPal = livedPalette(step.livedStatus);
    const maxTitleU = Math.floor((cardW - 26) / 6.9);
    const maxNoteU = Math.floor((cardW - 34) / 6.0);
    const titleLines = wrapUnits(step.title, maxTitleU, 2);
    const guardLine = truncateUnits(step.guardrail, maxNoteU);
    const stepNum = String(idx + 1).padStart(2, "0");
    const isRed = step.status === "gap" || step.livedStatus === "friction";
    const isWarn = !isRed && (step.status === "partial" || step.livedStatus === "untested");
    const stroke = isRed ? "var(--danger)" : isWarn ? "var(--warn)" : "var(--ok)";
    const metaLabel = `${step.storyId} · ${step.ring}环${step.issue ? ` · ${step.issue}` : ""}`;

    nodes += `<g class="svg-click journey-step-node${idx === 0 ? " is-selected" : ""}" data-journey-id="${esc(journey.id)}" data-step-idx="${idx}" role="button" tabindex="0" aria-label="步骤 ${stepNum} ${esc(step.title)}">
      <rect class="step-rect" x="${pos.x}" y="${pos.y}" width="${cardW}" height="${cardH}" rx="11" fill="var(--bg-surface)" stroke="${stroke}" stroke-width="${idx === 0 ? "2" : isRed ? "1.6" : "1.25"}"/>
      <rect x="${pos.x + 11}" y="${pos.y + 11}" width="26" height="19" rx="5" fill="var(--accent)"/>
      <text x="${pos.x + 24}" y="${pos.y + 24}" text-anchor="middle" font-size="10.5" font-weight="700" font-family="var(--font-mono)" fill="var(--accent-ink)">${stepNum}</text>
      <rect x="${pos.x + 42}" y="${pos.y + 11}" width="54" height="19" rx="5" fill="${sfPal.bg}"/>
      <text x="${pos.x + 69}" y="${pos.y + 24}" text-anchor="middle" font-size="9.8" font-weight="650" fill="${sfPal.fg}">${esc(truncateUnits(step.surface, 8))}</text>

      <!-- Dual-track badges: Code + Lived -->
      <rect x="${pos.x + cardW - 118}" y="${pos.y + 11}" width="48" height="19" rx="5" fill="${stPal.bg}"/>
      <text x="${pos.x + cardW - 94}" y="${pos.y + 24}" text-anchor="middle" font-size="9.2" font-weight="650" fill="${stPal.fg}">${esc(stPal.label)}</text>
      <rect x="${pos.x + cardW - 65}" y="${pos.y + 11}" width="54" height="19" rx="5" fill="${lvPal.bg}"/>
      <text x="${pos.x + cardW - 38}" y="${pos.y + 24}" text-anchor="middle" font-size="9.2" font-weight="650" fill="${lvPal.fg}">${esc(lvPal.label)}</text>

      <text x="${pos.x + 11}" y="${pos.y + 52}" font-size="12.2" font-weight="700" fill="var(--ink-primary)">${esc(titleLines[0] ?? "")}</text>
      ${titleLines[1] ? `<text x="${pos.x + 11}" y="${pos.y + 68}" font-size="12.2" font-weight="700" fill="var(--ink-primary)">${esc(titleLines[1])}</text>` : ""}
      <text x="${pos.x + 11}" y="${pos.y + 94}" font-size="10.2" font-family="var(--font-mono)" fill="var(--ink-secondary)">${esc(truncateUnits(metaLabel, Math.floor((cardW - 24) / 6.4)))}</text>
      <rect x="${pos.x + 10}" y="${pos.y + cardH - 30}" width="${cardW - 20}" height="21" rx="5" fill="${isRed ? "var(--danger-soft)" : isWarn ? "var(--warn-soft)" : "var(--bg-subtle)"}"/>
      <text x="${pos.x + 16}" y="${pos.y + cardH - 16}" font-size="9.8" fill="${isRed ? "var(--danger)" : isWarn ? "var(--warn)" : "var(--ink-secondary)"}">${esc(guardLine)}</text>
    </g>`;
  });

  return `<svg class="story-svg" viewBox="0 0 ${svgW} ${svgH}" role="img" aria-label="${esc(journey.title)} 用户旅程分镜图">
  <defs>
    <marker id="j-arr" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--accent)"/>
    </marker>
  </defs>
  ${edges}
  ${nodes}
</svg>`;
}
