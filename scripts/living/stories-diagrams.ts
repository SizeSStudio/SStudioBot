// Server-side deterministic SVG diagram generators for UnTread User Stories & Tone Workbench (Pin 2).
// Produces zero-overflow interactive SVGs matching the visual grammar of arch-diagrams.ts:
//   1. Five-Ring Loop × Four-Surface Experience Overview (Tab 1)
//   2. Surface × Ring Coverage & Health Matrix (Tab 2)
//   3. End-to-End User Journey Step Pipelines (Tab 3)

import type { CheckedStory, StoriesReport, StoryEntry } from "../stories-check.ts";
import { RING_ORDER, SURFACE_ORDER } from "./stories-model.ts";
import type { RingId, SurfaceId, UserJourney } from "./stories-model.ts";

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
      return { bg: "var(--ok-soft)", fg: "var(--ok)", label: "已闭环" };
    case "partial":
      return { bg: "var(--warn-soft)", fg: "var(--warn)", label: "部分" };
    case "gap":
      return { bg: "var(--danger-soft)", fg: "var(--danger)", label: "缺口" };
    case "idea":
      return { bg: "var(--bg-subtle)", fg: "var(--ink-secondary)", label: "构想" };
    default:
      return { bg: "var(--bg-subtle)", fg: "var(--ink-tertiary)", label: "未建档" };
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

/** 1. Five-Ring Loop × Four-Surface Experience Overview SVG (Tab 1 Hero) */
export function renderStoryOverviewSvg(report: StoriesReport): string {
  const { model, summary, stories } = report;
  const byId = new Map(stories.map((s) => [s.id, s]));
  const ringMap = new Map(model.rings.map((r) => [r.id, r]));
  const surfaceMap = new Map(model.surfaces.map((s) => [s.id, s]));

  const measureRing = ringMap.get("分寸");
  const baseRing = ringMap.get("底座");
  const cycleRings: RingId[] = ["办", "读", "参", "觉", "改"];
  const frontSurfaces: SurfaceId[] = ["对话", "办事", "回看", "自己"];

  const mCounts = measureRing?.counts ?? { total: 0, verified: 0, partial: 0, gap: 0, idea: 0, fresh: 0, drifted: 0, broken: 0, unmapped: 0 };
  const bCounts = baseRing?.counts ?? { total: 0, verified: 0, partial: 0, gap: 0, idea: 0, fresh: 0, drifted: 0, broken: 0, unmapped: 0 };
  const healthOk = summary.broken === 0;

  // Center 5 cycle ring cards: 5 × 198 + 4 × 27 = 1098, x starts at 31 -> 1129
  const cardW = 198;
  const cardH = 156;
  const gapX = 27;
  const startX = 31;
  const cardY = 144;

  let cycleEdges = "";
  let cycleNodes = "";

  cycleRings.forEach((rid, i) => {
    const r = ringMap.get(rid);
    const x = startX + i * (cardW + gapX);
    const c = r?.counts ?? { total: 0, verified: 0, partial: 0, gap: 0, idea: 0, fresh: 0, drifted: 0, broken: 0, unmapped: 0 };
    const hasGap = c.gap > 0 || c.broken > 0;
    const hasWarn = !hasGap && (c.partial > 0 || c.drifted > 0);
    const border = hasGap ? "var(--danger)" : hasWarn ? "var(--warn)" : "var(--ok)";
    const subLines = wrapUnits(r?.subtitle ?? "", 25, 2);

    const ringStories = (r?.storyIds ?? []).map((id) => byId.get(id)).filter((x): x is CheckedStory => Boolean(x));
    const shownPills = ringStories.slice(0, 3);
    const extraCount = Math.max(0, ringStories.length - shownPills.length);

    let pillsSvg = "";
    const pillW = extraCount > 0 ? 48 : 54;
    const pillStep = extraCount > 0 ? 52 : 58;
    shownPills.forEach((st, pIdx) => {
      const pal = statusPalette(st.status);
      const px = x + 12 + pIdx * pillStep;
      const py = cardY + 90;
      pillsSvg += `<rect x="${px}" y="${py}" width="${pillW}" height="20" rx="5" fill="${pal.bg}"/>
        <text x="${px + pillW / 2}" y="${py + 13.5}" text-anchor="middle" font-size="9.5" font-family="var(--font-mono)" font-weight="650" fill="${pal.fg}">${esc(st.id)}</text>`;
    });
    if (extraCount > 0) {
      pillsSvg += `<rect x="${x + cardW - 30}" y="${cardY + 90}" width="20" height="20" rx="5" fill="var(--bg-subtle)"/>
        <text x="${x + cardW - 20}" y="${cardY + 103.5}" text-anchor="middle" font-size="9.5" font-family="var(--font-mono)" font-weight="650" fill="var(--ink-secondary)">+${extraCount}</text>`;
    } else if (ringStories.length === 0) {
      pillsSvg += `<text x="${x + 12}" y="${cardY + 104}" font-size="10" fill="var(--ink-tertiary)">暂无挂接故事</text>`;
    }

    const tailLabel = c.gap
      ? ` · ${c.gap} 缺`
      : c.partial
        ? ` · ${c.partial} 半`
        : c.drifted
          ? ` · ${c.drifted} 待复核`
          : " · 齐";
    const statLabel = `${c.verified}/${c.total} 闭环${tailLabel}`;
    const statBg = hasGap ? "var(--danger-soft)" : hasWarn ? "var(--warn-soft)" : "var(--ok-soft)";
    const statFg = hasGap ? "var(--danger)" : hasWarn ? "var(--warn)" : "var(--ok)";

    cycleNodes += `<g class="svg-click" data-jump-ring="${esc(rid)}" role="button" tabindex="0" aria-label="下钻查看 ${esc(rid)} 环故事">
      <rect x="${x}" y="${cardY}" width="${cardW}" height="${cardH}" rx="12" fill="var(--bg-surface)" stroke="${border}" stroke-width="1.6"/>
      <rect x="${x + 12}" y="${cardY + 12}" width="28" height="24" rx="6" fill="var(--accent)"/>
      <text x="${x + 26}" y="${cardY + 28.5}" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-ink)">${esc(rid)}</text>
      <text x="${x + 48}" y="${cardY + 28}" font-size="12.5" font-weight="700" fill="var(--ink-primary)">${esc((r?.title ?? rid).replace(/^.+?·\s*/, ""))}</text>
      <text x="${x + 12}" y="${cardY + 54}" font-size="10.5" fill="var(--ink-secondary)">${esc(subLines[0] ?? "")}</text>
      ${subLines[1] ? `<text x="${x + 12}" y="${cardY + 70}" font-size="10.5" fill="var(--ink-secondary)">${esc(subLines[1])}</text>` : ""}
      ${pillsSvg}
      <rect x="${x + 12}" y="${cardY + cardH - 32}" width="${cardW - 24}" height="22" rx="6" fill="${statBg}"/>
      <text x="${x + cardW / 2}" y="${cardY + cardH - 17.5}" text-anchor="middle" font-size="10.5" font-family="var(--font-mono)" font-weight="650" fill="${statFg}">${esc(statLabel)}</text>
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
  const loopY = cardY + cardH + 26;

  // Four frontend surfaces row (y=364, h=66)
  const sfW = 271;
  const sfGap = 16;
  const sfY = 364;
  let surfaceCards = "";
  frontSurfaces.forEach((sfId, idx) => {
    const sf = surfaceMap.get(sfId);
    const sx = 14 + idx * (sfW + sfGap);
    const c = sf?.counts ?? { total: 0, verified: 0, partial: 0, gap: 0, idea: 0, fresh: 0, drifted: 0, broken: 0, unmapped: 0 };
    const n = Math.max(1, c.total);
    const barW = 104;
    const vW = Math.round((c.verified / n) * barW);
    const pW = Math.round((c.partial / n) * barW);
    const gW = Math.max(0, barW - vW - pW - (c.idea > 0 ? Math.round((c.idea / n) * barW) : 0));
    const ringsLabel = (sf?.primaryRings ?? []).join(" · ");
    const ringsBadgeW = Math.max(44, Math.round(textUnits(ringsLabel) * 5.6 + 16));

    surfaceCards += `<g class="svg-click" data-jump-surface="${esc(sfId)}" role="button" tabindex="0" aria-label="下钻查看 ${esc(sfId)} 分区故事">
      <rect x="${sx}" y="${sfY}" width="${sfW}" height="66" rx="11" fill="var(--bg-surface)" stroke="var(--border-strong)" stroke-width="1.2"/>
      <text x="${sx + 14}" y="${sfY + 24}" font-size="13.5" font-weight="700" fill="var(--ink-primary)">${esc(sfId)}</text>
      <rect x="${sx + 54}" y="${sfY + 10}" width="${ringsBadgeW}" height="19" rx="5" fill="var(--accent-soft)"/>
      <text x="${sx + 54 + ringsBadgeW / 2}" y="${sfY + 23}" text-anchor="middle" font-size="10" font-weight="600" fill="var(--accent)">${esc(ringsLabel)}</text>
      <text x="${sx + sfW - 14}" y="${sfY + 23}" text-anchor="end" font-size="10.5" font-weight="600" fill="var(--accent)">下钻 →</text>
      <text x="${sx + 14}" y="${sfY + 49}" font-size="11" font-family="var(--font-mono)" fill="var(--ink-secondary)">${c.verified} 闭环 · ${c.partial} 半 · ${c.gap} 缺</text>
      <rect x="${sx + sfW - 14 - barW}" y="${sfY + 41}" width="${barW}" height="8" rx="4" fill="var(--bg-track)"/>
      ${vW > 0 ? `<rect x="${sx + sfW - 14 - barW}" y="${sfY + 41}" width="${vW}" height="8" rx="4" fill="var(--ok)"/>` : ""}
      ${pW > 0 ? `<rect x="${sx + sfW - 14 - barW + vW}" y="${sfY + 41}" width="${pW}" height="8" rx="2" fill="var(--warn)"/>` : ""}
      ${gW > 0 ? `<rect x="${sx + sfW - 14 - barW + vW + pW}" y="${sfY + 41}" width="${gW}" height="8" rx="2" fill="var(--danger)" fill-opacity="0.82"/>` : ""}
    </g>`;
  });

  const baseY = 444;
  return `<svg class="story-svg" viewBox="0 0 1160 516" role="img" aria-label="UnTread 五环闭环与四分区用户体验全景图">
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
    <rect x="14" y="14" width="1132" height="78" rx="13" fill="var(--warn-soft)" fill-opacity="0.48" stroke="var(--warn)" stroke-opacity="0.6" stroke-dasharray="5 4"/>
    <rect x="24" y="23" width="1112" height="60" rx="10" fill="var(--bg-surface)" stroke="var(--warn)" stroke-width="1.3"/>
    <rect x="38" y="34" width="44" height="22" rx="6" fill="var(--warn-soft)"/>
    <text x="60" y="49" text-anchor="middle" font-size="11" font-weight="700" fill="var(--warn)">分寸</text>
    <text x="92" y="49" font-size="13.5" font-weight="700" fill="var(--ink-primary)">横切守门 · 先安静、不绕着苦转、两段式惯性、口吻按人调、称谓统一用「用户」</text>
    <text x="38" y="71" font-size="11" fill="var(--ink-secondary)">00-why.md §0.4 + PD-01/PD-02：看可以主动，说要克制；用户亲手轮次默认大胆干活，除非显式配置不做默认拦截</text>
    <rect x="866" y="37" width="256" height="30" rx="7" fill="${mCounts.gap > 0 ? "var(--danger-soft)" : "var(--ok-soft)"}"/>
    <text x="994" y="56" text-anchor="middle" font-size="11" font-family="var(--font-mono)" font-weight="650" fill="${mCounts.gap > 0 ? "var(--danger)" : "var(--ok)"}">${mCounts.verified}/${mCounts.total} 闭环 · ${mCounts.gap} 缺口 · 点击下钻 →</text>
  </g>

  <!-- Center Zone: 5-Ring Core Life Loop -->
  <rect x="14" y="106" width="1132" height="244" rx="14" fill="var(--accent-soft)" fill-opacity="0.34" stroke="var(--accent)" stroke-opacity="0.45"/>
  <text x="31" y="129" font-size="11.5" font-weight="700" fill="var(--accent)">五环体验闭环 · 办 → 读 → 参 → 觉 → 改（点击任意一环下钻查看故事；绿=齐 · 橙=待打磨 · 红=缺口）</text>
  ${cycleEdges}
  ${cycleNodes}

  <!-- Return loop: 改 -> 办 -->
  <path d="M ${lastCx} ${cardY + cardH} L ${lastCx} ${loopY} L ${firstCx} ${loopY} L ${firstCx} ${cardY + cardH + 2}" fill="none" stroke="var(--ok)" stroke-width="1.6" stroke-dasharray="5 3" marker-end="url(#st-arr-ok)"/>
  <rect x="448" y="${loopY - 12}" width="264" height="24" rx="12" fill="var(--bg-surface)" stroke="var(--ok)" stroke-opacity="0.55"/>
  <text x="580" y="${loopY + 4}" text-anchor="middle" font-size="11" font-weight="650" fill="var(--ok)">红尘里修 · 回到办事验证改得怎样</text>

  <!-- Four Frontend Surfaces Row -->
  ${surfaceCards}

  <!-- Bottom Foundation Bar: System, Channels & Red Lines -->
  <g class="svg-click" data-jump-surface="系统与渠道" role="button" tabindex="0" aria-label="查看系统与渠道底座故事">
    <rect x="14" y="${baseY}" width="1132" height="58" rx="12" fill="var(--bg-surface)" stroke="${healthOk ? "var(--ok)" : "var(--danger)"}" stroke-width="1.5"/>
    <text x="32" y="${baseY + 24}" font-size="13.5" font-weight="700" fill="var(--ink-primary)">系统与安全底座（系统与渠道 · 底座环 ${bCounts.verified}/${bCounts.total} 闭环）</text>
    <text x="32" y="${baseY + 44}" font-size="11" fill="var(--ink-secondary)">7×24 launchd 常驻 · 密钥只写不读 · self/ 硬隔离 · 对外发信 L2 审批 · D 级红线用户亲批 · 移动端齐步</text>
    <rect x="782" y="${baseY + 15}" width="348" height="28" rx="7" fill="${healthOk ? "var(--ok-soft)" : "var(--danger-soft)"}"/>
    <text x="956" y="${baseY + 33}" text-anchor="middle" font-size="11" font-family="var(--font-mono)" font-weight="650" fill="${healthOk ? "var(--ok)" : "var(--danger)"}">总计 ${summary.verified}/${summary.total} 闭环 · ${summary.fresh} 鲜 · ${summary.drifted} 待复核 · ${summary.broken} 断裂</text>
  </g>
</svg>`;
}

/** 2. Surface × Ring Coverage & Health Matrix SVG (Tab 2) */
export function renderStoryMatrixSvg(report: StoriesReport): string {
  const byId = new Map(report.stories.map((s) => [s.id, s]));
  const cellMap = new Map(report.model.matrix.map((c) => [`${c.surface}::${c.ring}`, c]));

  const svgW = 1160;
  const padX = 14;
  const labelW = 136;
  const colGap = 6;
  const colW = 136; // 14 + 136 + 7*(6+136) = 1144
  const headerH = 44;
  const rowH = 74;
  const rowGap = 8;
  const svgH = headerH + 14 + SURFACE_ORDER.length * rowH + (SURFACE_ORDER.length - 1) * rowGap + 16;

  let markup = "";

  // Top-left corner legend
  markup += `<rect x="${padX}" y="12" width="${labelW}" height="${headerH - 8}" rx="8" fill="var(--bg-subtle)"/>
    <text x="${padX + labelW / 2}" y="35" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--ink-secondary)">触点分区 \\ 五环</text>`;

  // Column headers (Rings)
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

  // Rows (Surfaces)
  SURFACE_ORDER.forEach((surface, rIdx) => {
    const ry = headerH + 14 + rIdx * (rowH + rowGap);
    const sfSpec = report.model.surfaces.find((s) => s.id === surface);
    const sfTotal = sfSpec?.counts.total ?? 0;
    const sfVer = sfSpec?.counts.verified ?? 0;

    markup += `<g class="svg-click matrix-row-head" data-matrix-surface="${esc(surface)}" role="button" tabindex="0" aria-label="按 ${esc(surface)} 分区筛选">
      <rect x="${padX}" y="${ry}" width="${labelW}" height="${rowH}" rx="10" fill="var(--bg-surface)" stroke="var(--border-strong)"/>
      <text x="${padX + 12}" y="${ry + 30}" font-size="13" font-weight="700" fill="var(--ink-primary)">${esc(surface)}</text>
      <text x="${padX + 12}" y="${ry + 50}" font-size="10.5" font-family="var(--font-mono)" fill="var(--ink-secondary)">${sfVer}/${sfTotal} 闭环</text>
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

      const hasGap = (cell?.counts.gap ?? 0) > 0 || (cell?.counts.broken ?? 0) > 0;
      const hasPart = !hasGap && (cell?.counts.partial ?? 0) > 0;
      const cellStroke = hasGap ? "var(--danger)" : hasPart ? "var(--warn)" : "var(--ok)";

      markup += `<rect class="matrix-cell-box" data-cell-sf="${esc(surface)}" data-cell-ring="${esc(ring)}" x="${cx}" y="${ry}" width="${colW}" height="${rowH}" rx="10" fill="var(--bg-surface)" stroke="${cellStroke}" stroke-opacity="0.55" stroke-width="1.3"/>`;

      const shown = ids.slice(0, 4);
      const pillW = 58;
      const pillH = 24;
      shown.forEach((sid, pIdx) => {
        const st = byId.get(sid);
        if (!st) return;
        const pal = statusPalette(st.status);
        const col = pIdx % 2;
        const row = Math.floor(pIdx / 2);
        const px = cx + 8 + col * (pillW + 4);
        const py = ry + (shown.length <= 2 ? 25 : 10 + row * (pillH + 6));
        const dotColor = st.health === "broken" ? "var(--danger)" : st.health === "drifted" ? "var(--warn)" : "";

        markup += `<g class="svg-click matrix-story-pill" data-story-id="${esc(sid)}" data-surface="${esc(surface)}" data-ring="${esc(ring)}" role="button" tabindex="0" aria-label="查看 ${esc(sid)} ${esc(st.title)}">
          <rect class="pill-rect" x="${px}" y="${py}" width="${pillW}" height="${pillH}" rx="6" fill="${pal.bg}" stroke="${pal.fg}" stroke-opacity="0.45"/>
          <text x="${px + (dotColor ? 24 : 29)}" y="${py + 15.5}" text-anchor="middle" font-size="10.5" font-family="var(--font-mono)" font-weight="700" fill="${pal.fg}">${esc(sid)}</text>
          ${dotColor ? `<circle cx="${px + pillW - 8}" cy="${py + 12}" r="3.2" fill="${dotColor}"><title>${esc(st.driftSummary)}</title></circle>` : ""}
        </g>`;
      });

      if (ids.length > 4) {
        markup += `<text x="${cx + colW - 8}" y="${ry + rowH - 6}" text-anchor="end" font-size="9.5" font-family="var(--font-mono)" fill="var(--ink-tertiary)">+${ids.length - 4}</text>`;
      }
    });
  });

  return `<svg class="story-svg" viewBox="0 0 ${svgW} ${svgH}" role="img" aria-label="UnTread 四分区与五环用户体验覆盖矩阵">
  ${markup}
</svg>`;
}

/** 3. End-to-End User Journey Step Pipeline SVG (Tab 3) */
export function renderJourneySvg(journey: UserJourney): string {
  const steps = journey.steps;
  const cols = steps.length <= 4 ? Math.max(1, steps.length) : Math.ceil(steps.length / 2);
  const rows = Math.ceil(steps.length / cols);
  const svgW = 1120;
  const padX = 18;
  const gapX = 32;
  const gapY = 44;
  const cardW = Math.floor((svgW - padX * 2 - gapX * (cols - 1)) / cols);
  const cardH = 132;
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
    const maxTitleU = Math.floor((cardW - 26) / 6.9);
    const maxNoteU = Math.floor((cardW - 34) / 6.0);
    const titleLines = wrapUnits(step.title, maxTitleU, 2);
    const guardLine = truncateUnits(step.guardrail, maxNoteU);
    const stepNum = String(idx + 1).padStart(2, "0");
    const isGapOrPart = step.status === "gap" || step.status === "partial";
    const stroke = step.status === "gap" ? "var(--danger)" : step.status === "partial" ? "var(--warn)" : "var(--border-strong)";
    const metaLabel = `${step.storyId} · ${step.ring}环${step.issue ? ` · ${step.issue}` : ""}`;

    nodes += `<g class="svg-click journey-step-node${idx === 0 ? " is-selected" : ""}" data-journey-id="${esc(journey.id)}" data-step-idx="${idx}" role="button" tabindex="0" aria-label="步骤 ${stepNum} ${esc(step.title)}">
      <rect class="step-rect" x="${pos.x}" y="${pos.y}" width="${cardW}" height="${cardH}" rx="11" fill="var(--bg-surface)" stroke="${stroke}" stroke-width="${idx === 0 ? "2" : isGapOrPart ? "1.5" : "1.2"}"/>
      <rect x="${pos.x + 11}" y="${pos.y + 11}" width="26" height="19" rx="5" fill="var(--accent)"/>
      <text x="${pos.x + 24}" y="${pos.y + 24}" text-anchor="middle" font-size="10.5" font-weight="700" font-family="var(--font-mono)" fill="var(--accent-ink)">${stepNum}</text>
      <rect x="${pos.x + 43}" y="${pos.y + 11}" width="58" height="19" rx="5" fill="${sfPal.bg}"/>
      <text x="${pos.x + 72}" y="${pos.y + 24}" text-anchor="middle" font-size="10" font-weight="650" fill="${sfPal.fg}">${esc(truncateUnits(step.surface, 8))}</text>
      <rect x="${pos.x + cardW - 60}" y="${pos.y + 11}" width="49" height="19" rx="5" fill="${stPal.bg}"/>
      <text x="${pos.x + cardW - 35.5}" y="${pos.y + 24}" text-anchor="middle" font-size="9.5" font-weight="650" fill="${stPal.fg}">${esc(stPal.label)}</text>
      <text x="${pos.x + 11}" y="${pos.y + 50}" font-size="12.5" font-weight="700" fill="var(--ink-primary)">${esc(titleLines[0] ?? "")}</text>
      ${titleLines[1] ? `<text x="${pos.x + 11}" y="${pos.y + 66}" font-size="12.5" font-weight="700" fill="var(--ink-primary)">${esc(titleLines[1])}</text>` : ""}
      <text x="${pos.x + 11}" y="${pos.y + 89}" font-size="10.5" font-family="var(--font-mono)" fill="var(--ink-secondary)">${esc(truncateUnits(metaLabel, Math.floor((cardW - 24) / 6.4)))}</text>
      <rect x="${pos.x + 10}" y="${pos.y + cardH - 29}" width="${cardW - 20}" height="20" rx="5" fill="${isGapOrPart ? "var(--warn-soft)" : "var(--bg-subtle)"}"/>
      <text x="${pos.x + 16}" y="${pos.y + cardH - 15.5}" font-size="10" fill="${isGapOrPart ? "var(--warn)" : "var(--ink-secondary)"}">${esc(guardLine)}</text>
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
