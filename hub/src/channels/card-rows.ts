// Card clicks in the inbox (kind `card`): code answers them, never the model. The plugin only let my own clicks in
// (and stamped the operator); approvals.decide and actions.onNoticeClick check the operator against people.yaml again.
//   {k:"appr", id, o, v?}            → approvals.decide (or `o:"revise"` hint refresh on send cards); `v` is the
//                                      draft_version the card showed, so a click on a stale draft is refused
//   {k:"group" | "review" | "notice"} → Feishu-only interactive cards (feishu/actions.ts)
import type { Db, Row } from "../db/db.ts";
import { cardOf, choose, decide, isMe } from "../approvals.ts";
import { payloadOf } from "../turn.ts";
import { log } from "../log.ts";
import { handleCardRow, type NoticeActionDeps } from "./feishu/actions.ts";
import { renderSendApprovalCard } from "./feishu/cards.ts";
import type { FeishuChannel } from "./feishu/plugin.ts";

export function cardRows(
  db: Db,
  feishu?: () => FeishuChannel | undefined,
  deps?: NoticeActionDeps,
): (r: Row) => Promise<void> {
  return async (r) => {
    const p = payloadOf(r), v = (p.value ?? {}) as Record<string, unknown>;
    const channel = String(r.source ?? "").split(":")[0] || "unknown";
    const operator = typeof p.operator === "string" ? p.operator : "";
    const f = channel === "feishu" ? feishu?.() : undefined;
    if (v.k === "appr") {
      const id = Number(v.id), o = String(v.o ?? "");
      if (o === "revise") {
        if (!isMe(db, { kind: "channel", channel, operator })) {
          log("cards", "approval revise click refused: not owner", { id });
          return;
        }
        const a = db.one("SELECT * FROM approvals WHERE id = ?", id);
        if (!a || a.status !== "pending" || a.kind !== "send") return;
        const msgId = typeof p.msg === "string" ? p.msg : undefined;
        if (f && msgId) {
          const c = cardOf(a);
          await f.patchCard(msgId, renderSendApprovalCard({
            approval_id: c.approval_id,
            title: c.title,
            draft_version: c.draft_version,
            status: "pending",
            lines: c.lines,
            send_meta: { ...(c.send_meta ?? {}), revise_hint: true },
          })).catch((e) => log("cards", "revise hint patchCard failed", { id, err: String((e as Error)?.message ?? e).slice(0, 200) }));
        }
        return;
      }
      const a = db.one("SELECT * FROM approvals WHERE id = ?", id);
      const c = a ? choose(a, { option_id: o }) : undefined;
      if (!c || "ok" in c) { log("cards", "approval click not taken", { id, err: c?.error ?? "no such approval" }); return; }
      const res = decide(db, id, {
        decision: c.decision, by: { kind: "channel", channel, operator },
        ...(typeof v.v === "number" ? { draft_version: v.v } : {}), ...(c.answer ? { answer: c.answer } : {}),
      });
      // the first decision on any end wins; the cards were already re-rendered with it, so nothing to say here
      if (!res.ok) log("cards", "approval click not taken", { id, err: res.error });
      return;
    }
    if (f && (v.k === "group" || v.k === "review" || v.k === "notice")) {
      await handleCardRow(f, { value: v, msg: p.msg as string | undefined, operator: operator || undefined }, deps);
      return;
    }
    log("cards", "card click nobody handles", { k: String(v.k ?? ""), channel });
  };
}
