// §读5.1 on this device (protocol/api/ledgers.ts PRIVACY). Inside the app a paired client sees everything in full;
// what changes is any text that leaves the app's own screens — a notification, a desktop notice — which says only
// 「有一条私人的」 for owner and personal things, whatever the payload carried. Plain TS (tests).
import { PRIVACY } from "../../../../protocol/api/ledgers.ts";

export const PRIVATE_TEXT = "有一条私人的";

/** owner / personal by entity (reading:12, self_item:3, note:9, body:4, timeline:…) */
export function privateRef(ref: string): boolean {
  const i = ref.indexOf(":");
  const p = i > 0 ? PRIVACY[ref.slice(0, i)] : undefined;
  return p === "owner" || p === "personal";
}

/** row-level entities decided by the row (§读5.1 notes): personal domain, owner-only visibility or route */
export function privateRow(entity: string, data: unknown): boolean {
  const p = PRIVACY[entity];
  if (p === "owner" || p === "personal") return true;
  const d = (data ?? {}) as Record<string, unknown>;
  if (d.domain === "personal") return true;
  if (entity === "learned" && d.visibility === "owner") return true;
  if (entity === "proposal" && d.route === "owner") return true;
  if (entity === "thread" && d.domain === "personal") return true;
  return false;
}

/** The title and body a notice about this row may carry. */
export function noticeText(entity: string, data: unknown, title: string, body: string): { title: string; body: string } {
  return privateRow(entity, data) ? { title: PRIVATE_TEXT, body: "" } : { title, body };
}
