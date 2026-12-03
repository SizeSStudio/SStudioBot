// What a refused config write means (protocol/api/itself.ts ConfigRefused) and the widening rule (§底3, DESIGN §进2):
// a save that loosens a limit comes back 409 with `need_ack`; the screen shows exactly those keys as a warning and only
// an explicit tick of 「我知道这是放宽」 resends it, with `ack` = the same keys, nothing more. Raw editor, form, rollback
// and self.yaml (the birth-info form) all go through this. Plain TS (tests).
import { ConfigRefused, GroupModeRes } from "../../../../protocol/api/itself.ts";
import type { FormFieldError } from "../../../../protocol/api/config-form.ts";
import type { WriteResult } from "../conn/writes.ts";

export type SaveOutcome =
  | { kind: "saved"; body: unknown }
  /** the file moved since I opened it: reload (my edits stay on screen) */
  | { kind: "stale"; hash: string | null; error: string }
  /** loosens these limits: warn, and resend with exactly these keys only after the explicit acknowledgement */
  | { kind: "need_ack"; keys: string[]; error: string }
  | { kind: "invalid"; errors: FormFieldError[]; error: string }
  | { kind: "failed"; status: number; error: string };

export function outcomeOf(r: WriteResult): SaveOutcome {
  if (r.ok) return { kind: "saved", body: r.body };
  const p = ConfigRefused.safeParse(r.body);
  const b = p.success ? p.data : null;
  if (r.status === 409 && b?.need_ack?.length) return { kind: "need_ack", keys: [...new Set(b.need_ack)], error: b.error };
  if (r.status === 409) return { kind: "stale", hash: b?.hash ?? r.conflict?.hash ?? null, error: b?.error ?? r.error };
  if (r.status === 422 || (b?.errors?.length ?? 0) > 0) return { kind: "invalid", errors: b?.errors ?? [], error: b?.error ?? r.error };
  return { kind: "failed", status: r.status, error: r.error };
}

/**
 * The ack to resend with: the keys the hub asked about, and only if I ticked the box for exactly this set. A changed
 * set (the hub asked again about something else) needs a new tick.
 */
export function ackFor(asked: readonly string[], ticked: readonly string[] | null): string[] | null {
  if (!ticked || asked.length === 0) return null;
  const a = [...new Set(asked)].sort(), t = [...new Set(ticked)].sort();
  return a.length === t.length && a.every((k, i) => k === t[i]) ? a : null;
}

/** 群 mode: listening more is widening too; that route's ack is a boolean (itself.ts GroupModeReq). */
export function groupOutcome(r: WriteResult): { kind: "saved"; widened: boolean } | { kind: "need_ack"; keys: string[] } | { kind: "failed"; status: number; error: string } {
  if (r.ok) { const p = GroupModeRes.safeParse(r.body); return { kind: "saved", widened: p.success ? p.data.widened : false }; }
  const p = ConfigRefused.safeParse(r.body);
  if (r.status === 409 && p.success && p.data.need_ack) return { kind: "need_ack", keys: p.data.need_ack.length ? p.data.need_ack : ["mode"] };
  return { kind: "failed", status: r.status, error: r.error };
}

/** One line per refused field (labels and messages are the hub's: plain text). */
export const errorLines = (errors: readonly FormFieldError[]): string[] =>
  errors.map((e) => `${e.label || e.path.join(".")}：${e.message}`.slice(0, 300));
