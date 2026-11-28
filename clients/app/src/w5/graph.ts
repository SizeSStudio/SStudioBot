// The 因缘 graph drawn with plain Views (the old console's force layout in lib/graph.js, replaced): the focus in the
// middle, its neighbours on a ring, theirs on the next ring, by BFS depth; order on a ring by edge weight, then id, so
// the same graph always lands the same way. Labels are untrusted text (shown as Text). Plain TS (tests).
import type { z } from "zod";
import type { GraphEdge, GraphNode } from "../../../../protocol/api/ledgers.ts";

type N = z.infer<typeof GraphNode>;
type E = z.infer<typeof GraphEdge>;
export type Placed = { node: N; x: number; y: number; depth: number };

export function layout(nodes: readonly N[], edges: readonly E[], focus: string | null, size: number): { placed: Placed[]; edges: { a: Placed; b: Placed; e: E }[] } {
  if (!nodes.length) return { placed: [], edges: [] };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, { id: string; w: number }[]>();
  for (const e of edges) {
    if (!byId.has(e.a) || !byId.has(e.b)) continue;
    (adj.get(e.a) ?? adj.set(e.a, []).get(e.a)!).push({ id: e.b, w: e.weight });
    (adj.get(e.b) ?? adj.set(e.b, []).get(e.b)!).push({ id: e.a, w: e.weight });
  }
  const root = focus && byId.has(focus) ? focus : [...nodes].sort((a, b) => (adj.get(b.id)?.length ?? 0) - (adj.get(a.id)?.length ?? 0) || (a.id < b.id ? -1 : 1))[0]!.id;
  const depth = new Map<string, number>([[root, 0]]);
  const rings: string[][] = [[root]];
  for (let d = 0; rings[d]?.length; d++) {
    const next: { id: string; w: number }[] = [];
    for (const id of rings[d]!) for (const nb of adj.get(id) ?? []) if (!depth.has(nb.id)) { depth.set(nb.id, d + 1); next.push(nb); }
    if (next.length) rings.push(next.sort((a, b) => b.w - a.w || (a.id < b.id ? -1 : 1)).map((x) => x.id));
  }
  // what isn't connected to the focus goes on an outer ring
  const loose = nodes.filter((n) => !depth.has(n.id)).map((n) => n.id).sort();
  if (loose.length) { for (const id of loose) depth.set(id, rings.length); rings.push(loose); }
  const c = size / 2, step = rings.length > 1 ? (size / 2 - 40) / (rings.length - 1) : 0;
  const pos = new Map<string, Placed>();
  rings.forEach((ring, d) => ring.forEach((id, i) => {
    const a = (2 * Math.PI * i) / ring.length - Math.PI / 2 + d * 0.4;
    const r = d * step;
    pos.set(id, { node: byId.get(id)!, x: Math.round(c + r * Math.cos(a)), y: Math.round(c + r * Math.sin(a)), depth: d });
  }));
  const out: { a: Placed; b: Placed; e: E }[] = [];
  for (const e of edges) { const a = pos.get(e.a), b = pos.get(e.b); if (a && b) out.push({ a, b, e }); }
  return { placed: [...pos.values()], edges: out };
}

/** A straight line between two points as a rotated thin View: left/top/width/angle. */
export function segment(x1: number, y1: number, x2: number, y2: number): { left: number; top: number; width: number; deg: number } {
  const dx = x2 - x1, dy = y2 - y1;
  const width = Math.sqrt(dx * dx + dy * dy);
  return { left: (x1 + x2) / 2 - width / 2, top: (y1 + y2) / 2, width, deg: (Math.atan2(dy, dx) * 180) / Math.PI };
}
