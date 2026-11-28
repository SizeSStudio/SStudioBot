// Local dates (YYYY-MM-DD) the W5 reads take (protocol/api/ledgers.ts LOCAL_DATE). Arithmetic goes through UTC so a
// DST change can't skip or repeat a day. Plain TS (tests).

const pad = (n: number) => String(n).padStart(2, "0");

/** the local date of a timestamp (this device's zone) */
export function localDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const utc = (date: string) => { const [y, m, d] = date.split("-").map(Number) as [number, number, number]; return Date.UTC(y, m - 1, d); };
const fromUtc = (t: number) => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };

export const addDays = (date: string, n: number): string => fromUtc(utc(date) + n * 86_400_000);
/** to − from in days */
export const daysBetween = (from: string, to: string): number => Math.round((utc(to) - utc(from)) / 86_400_000);

/** the timeline takes at most 93 days a call (ledgers.ts TimelineQuery ※) */
export const TIMELINE_MAX_DAYS = 93;

/** A [from, to] the hub accepts: ordered, at most 93 days (the start moves, `to` stays). */
export function clampRange(from: string, to: string): { from: string; to: string } {
  const [a, b] = daysBetween(from, to) < 0 ? [to, from] : [from, to];
  return daysBetween(a, b) > TIMELINE_MAX_DAYS - 1 ? { from: addDays(b, -(TIMELINE_MAX_DAYS - 1)), to: b } : { from: a, to: b };
}

/** Lines grouped by local day, newest day first, oldest line first within a day. */
export function byDay<T extends { ts: number }>(rows: readonly T[]): { date: string; rows: T[] }[] {
  const m = new Map<string, T[]>();
  for (const r of [...rows].sort((a, b) => a.ts - b.ts)) {
    const k = localDate(r.ts);
    let l = m.get(k);
    if (!l) m.set(k, (l = []));
    l.push(r);
  }
  return [...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([date, rows]) => ({ date, rows }));
}

export const hhmm = (ts: number) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
/** 11-28 14:05; with the year when it isn't this year */
export function when(ts: number | null | undefined, now = Date.now()): string {
  if (ts === null || ts === undefined) return "";
  const d = new Date(ts), n = new Date(now);
  const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hhmm(ts)}`;
  return d.getFullYear() === n.getFullYear() ? md : `${d.getFullYear()}-${md}`;
}
