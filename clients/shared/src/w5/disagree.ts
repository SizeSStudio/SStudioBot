// 对不上 (§0.2, §参2 取信): a crosscheck dispute is free-shaped JSON from an agent ({a: {ref, date}, b: {ref, date},
// note}); read it defensively into plain text so each side shows where it came from and when, never markup. No
// verdict here — both sides are shown as equals. Plain TS (tests).
import { refRoute } from "./refs.ts";

export type Side = { ref: string; date: string | null; route: ReturnType<typeof refRoute> };
export type Dispute = { a: Side | null; b: Side | null; note: string | null };

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const str = (v: unknown, n: number): string | null => (typeof v === "string" && v.trim() ? cut(v.trim(), n) : typeof v === "number" ? String(v) : null);

function sideOf(v: unknown): Side | null {
  if (typeof v === "string") { const ref = str(v, 120); return ref ? { ref, date: null, route: refRoute(ref) } : null; }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const ref = str(o.ref, 120);
  if (!ref) return null;
  return { ref, date: str(o.date, 40), route: refRoute(ref) };
}

/** One dispute, or null when it has neither side nor note (nothing to show). */
export function disputeOf(v: unknown): Dispute | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const d = { a: sideOf(o.a), b: sideOf(o.b), note: str(o.note, 300) };
  return d.a || d.b || d.note ? d : null;
}

/** "matter:3（2026-11-02）" */
export const sideLabel = (s: Side) => (s.date ? `${s.ref}（${s.date}）` : s.ref);

/** How many things are waiting across the three kinds; the 觉 entry shows only when this is > 0. */
export function disagreementCount(d: { self_items: unknown[]; held: unknown[]; disputes: unknown[] } | null | undefined): number {
  return d ? d.self_items.length + d.held.length + d.disputes.length : 0;
}
