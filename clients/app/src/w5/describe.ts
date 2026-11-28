// Free-shaped fields (Tidy.data, ImportRow.summary, Crosscheck.disputes, quotas…) as a few lines of plain text: the
// titles and summaries in them if there are any, else a short JSON. Never markup. Plain TS (tests).

const TEXT_KEYS = ["title", "summary", "text", "topic", "name", "question", "claim"] as const;

function lineOf(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    for (const k of TEXT_KEYS) if (typeof o[k] === "string" && o[k]) return `${typeof o.id === "string" || typeof o.id === "number" ? `#${o.id} ` : ""}${o[k] as string}`;
  }
  return null;
}

/** At most `max` lines, each at most 200 chars. */
export function describe(data: unknown, max = 8): string[] {
  const out: string[] = [];
  const push = (s: string) => { if (out.length < max) out.push(s.length > 200 ? `${s.slice(0, 199)}…` : s); };
  const one = lineOf(data);
  if (one !== null) { push(one); return out; }
  if (Array.isArray(data)) { for (const x of data) push(lineOf(x) ?? short(x)); return out; }
  if (data && typeof data === "object") {
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      if (Array.isArray(v)) { for (const x of v) push(`${k}：${lineOf(x) ?? short(x)}`); }
      else push(`${k}：${lineOf(v) ?? short(v)}`);
    }
    return out;
  }
  return out;
}

function short(v: unknown): string {
  let s: string;
  try { s = JSON.stringify(v) ?? String(v); } catch { s = String(v); }
  return s.length > 200 ? `${s.slice(0, 199)}…` : s;
}
