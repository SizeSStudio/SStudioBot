// The admin notification outlet (03 「outbox 和出口组」, 10 R3): config writes, seed sync, release notices and backup
// call notify.admin(text) and never name a channel. Until outbox lands (W1d) the sink only logs; W1d swaps in the
// outlet group with setAdminSink().
import { log } from "./log.ts";
import { holdNotice, isQuiet } from "./import/quiet.ts";

export type Sink = (text: string) => void | Promise<void>;
let adminSink: Sink = (text) => log("notify", "admin (no outlet yet)", { chars: text.length });

export function setAdminSink(fn: Sink) { adminSink = fn; }

/** Never throws: a failed notice must not undo the write it reports. */
export async function admin(text: string) {
  // `sbot import` says nothing, not even to the admin outlet; the notice is kept for `sbot import status` instead
  if (isQuiet()) { log("notify", "admin notice held back during import", { chars: text.length }); holdNotice(text); return; }
  try { await adminSink(text); } catch (e) { log("notify", "admin notice failed", { err: String((e as Error)?.message ?? e).slice(0, 200) }); }
}
