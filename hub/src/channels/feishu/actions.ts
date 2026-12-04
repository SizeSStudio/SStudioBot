// Feishu-only card clicks and admin-chat commands: the group switches (`k: group`), the first-run review
// (`k: review`), triage notice actions (`k: notice`, #164) and `/group <词>`. The inbox (W1d) calls handleCardRow()
// for card rows whose value.k it doesn't own (approvals `appr` stay with approvals). Notice actions verify the
// operator against people.yaml again inside this file (defense in depth).
// Config changes go through the one write path (config/write.ts), with source "card".
import { randomBytes } from "node:crypto";
import { parseDocument } from "yaml";
import type { Activation } from "../../config/load.ts";
import { channelsConf, groupsConf } from "../../config/load.ts";
import { readConfigFile, saveConfigText } from "../../config/write.ts";
import { invalidateForOwnerMessage } from "../../approvals.ts";
import { db, all, kvGet, kvSet, one, run } from "../../db/ambient.ts";
import { home } from "../../home.ts";
import { recordCorrection } from "../../improve/corrections.ts";
import { eventAction } from "../../ledgers/matter-ops.ts";
import { log } from "../../log.ts";
import { noticeCounts, type NoticeBatch, type NoticeItem } from "../../triage/prompts.ts";
import { card, md, triageNoticeCard } from "./cards.ts";
import { ACT_LABEL, confirmGroupsReview, groupCard } from "./observer.ts";
import { ownerFeishu, type FeishuChannel } from "./plugin.ts";

export const NOTICE_CARD_PREFIX = "noticecard:";
const MAX_NOTICE_CARDS = 120;
const inFlightNoticeActions = new Set<string>();

export interface NoticeActionDeps {
  blobs?: string;
  draftMessage?: (msg: Record<string, any>, why: string) => Promise<{ approvalId?: number; skippedReason?: string } | void>;
}

/** Persist a triage notice batch for in-place patchCard updates on button clicks; keeps the newest 120 batches. */
export function saveNoticeCardState(batch: NoticeBatch): string {
  const batchId = batch.batchId || `n_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
  const state: NoticeBatch = {
    ...batch,
    batchId,
    counts: noticeCounts(batch.items),
  };
  kvSet(`${NOTICE_CARD_PREFIX}${batchId}`, JSON.stringify(state));
  try {
    const keys = all("SELECT k FROM kv WHERE k LIKE ? ORDER BY k DESC", `${NOTICE_CARD_PREFIX}%`).map((r) => String(r.k));
    if (keys.length > MAX_NOTICE_CARDS) {
      for (const k of keys.slice(MAX_NOTICE_CARDS)) run("DELETE FROM kv WHERE k=?", k);
    }
  } catch { /* best-effort retention */ }
  return batchId;
}

export function loadNoticeCardState(batchId: string): NoticeBatch | undefined {
  const raw = kvGet(`${NOTICE_CARD_PREFIX}${batchId}`);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as NoticeBatch;
    if (!parsed || !Array.isArray(parsed.items)) return undefined;
    return { ...parsed, batchId: parsed.batchId || batchId, counts: noticeCounts(parsed.items) };
  } catch {
    return undefined;
  }
}

function updateNoticeItem(batchId: string, itemKey: string, patch: (it: NoticeItem) => void): NoticeBatch | undefined {
  const latest = loadNoticeCardState(batchId);
  if (!latest) return undefined;
  const target = latest.items.find((x) => x.key === itemKey);
  if (!target) return undefined;
  patch(target);
  latest.counts = noticeCounts(latest.items);
  kvSet(`${NOTICE_CARD_PREFIX}${batchId}`, JSON.stringify(latest));
  return latest;
}

function eventMsgIds(item: NoticeItem): string[] {
  const out = new Set<string>();
  if (item.msgId) out.add(item.msgId);
  if (item.eventId != null) {
    const ev = one("SELECT msg_ids_json FROM events WHERE id=?", item.eventId);
    if (ev?.msg_ids_json) {
      try {
        const ids = JSON.parse(String(ev.msg_ids_json));
        if (Array.isArray(ids)) for (const id of ids) if (typeof id === "string" && id) out.add(id);
      } catch { /* ignore */ }
    }
  }
  return [...out];
}

function closeItemMessages(item: NoticeItem) {
  const mids = eventMsgIds(item);
  for (const mid of mids) {
    run("UPDATE messages SET attn='answered' WHERE id=?", mid);
    invalidateForOwnerMessage(db(), { trigger_msg_id: mid });
  }
}

function triggerMessageFor(item: NoticeItem): Record<string, any> | undefined {
  if (item.msgId) {
    const direct = one("SELECT * FROM messages WHERE id=?", item.msgId);
    if (direct) return direct;
  }
  const mids = eventMsgIds(item);
  if (!mids.length) return undefined;
  return one(
    `SELECT * FROM messages WHERE id IN (${mids.map(() => "?").join(",")}) AND sender_kind<>'owner' ORDER BY ts DESC, id DESC LIMIT 1`,
    ...mids,
  ) ?? one(
    `SELECT * FROM messages WHERE id IN (${mids.map(() => "?").join(",")}) ORDER BY ts DESC, id DESC LIMIT 1`,
    ...mids,
  );
}

async function editGroups(edit: (doc: ReturnType<typeof parseDocument>) => string | undefined) {
  const cur = readConfigFile("groups.yaml");
  const doc = parseDocument(cur.exists ? cur.text : "");
  const what = edit(doc);
  if (!what) return false;
  await saveConfigText(db(), "groups.yaml", doc.toString(), cur.hash, { source: "card", actor: "feishu", what });
  return true;
}

export async function onGroupClick(p: FeishuChannel, v: { chat?: string; a?: Activation }, cardMsgId?: string) {
  if (!v.chat || !v.a || !ACT_LABEL[v.a]) return;
  const chat = v.chat, a = v.a;
  const name = one("SELECT name FROM chats WHERE chat_id=?", chat)?.name ?? "";
  await editGroups((doc) => {
    if (doc.getIn(["groups", chat, "activation"]) === a) return undefined;
    doc.setIn(["groups", chat], doc.createNode({ name, activation: a }));
    return `群开关 → ${a}`;
  });
  if (!cardMsgId) return;
  const ids = JSON.parse(kvGet(`groupcard:${cardMsgId}`) ?? JSON.stringify([chat])) as string[];
  await p.patchCard(cardMsgId, groupCard(ids));
}

export async function onReviewClick(p: FeishuChannel, v: { d?: Activation }, cardMsgId?: string) {
  if (groupsConf().reviewed) return;
  const d = v.d === "when_mentioned" ? "when_mentioned" : "always";
  await confirmGroupsReview(db(), d, "feishu");
  if (cardMsgId) await p.patchCard(cardMsgId, card({ title: "群观察已开始", color: "green", elements: [md(`默认：${ACT_LABEL[d]}。从现在起的消息才会读（不回填历史）。`)] }));
}

/**
 * Handle interactive buttons on a triage notice card (`k: "notice"`, #164):
 * - `draft`: trigger an on-demand triage.draft() L2 send approval card (deduped against repeat clicks)
 * - `done`: mark event done via eventAction (writes matter_ops audit) and patchCard in place
 * - `drop`: mark event dropped via eventAction + recordCorrection (#161 learning loop) and patchCard in place
 * Strictly rejects non-owner operators (defense in depth alongside FeishuChannel.onCard).
 */
export async function onNoticeClick(
  p: FeishuChannel,
  v: { b?: unknown; i?: unknown; a?: unknown },
  o: { cardMsgId?: string; operator?: string; deps?: NoticeActionDeps } = {},
): Promise<boolean> {
  const owner = ownerFeishu();
  if (!owner || !o.operator || o.operator !== owner) {
    log("feishu", "notice card action refused: not owner", { has_operator: !!o.operator });
    return false;
  }
  const batchId = typeof v.b === "string" ? v.b : "";
  const itemKey = typeof v.i === "string" ? v.i : "";
  const action = v.a === "draft" || v.a === "done" || v.a === "drop" ? v.a : undefined;
  if (!batchId || !itemKey || !action) return false;

  const lockKey = `${batchId}:${itemKey}`;
  if (inFlightNoticeActions.has(lockKey)) return true;
  inFlightNoticeActions.add(lockKey);

  const patch = async (state: NoticeBatch | undefined) => {
    if (state && o.cardMsgId) await p.patchCard(o.cardMsgId, triageNoticeCard(state));
  };

  try {
    const state = loadNoticeCardState(batchId);
    const item = state?.items.find((x) => x.key === itemKey);
    if (!state || !item) {
      log("feishu", "notice card item not found", { batch: batchId, item: itemKey });
      return true;
    }

    if (action === "done") {
      if (item.status === "done" || item.status === "dropped") {
        await patch(state);
        return true;
      }
      let opId: number | undefined;
      if (item.eventId != null) {
        opId = eventAction(item.eventId, { state: "done" }, { by: "feishu:card", why: "分拣提醒卡片点击「已回复」" });
      }
      closeItemMessages(item);
      const next = updateNoticeItem(batchId, itemKey, (it) => {
        it.status = "done";
        it.opId = opId;
        it.statusNote = undefined;
      });
      await patch(next);
      return true;
    }

    if (action === "drop") {
      if (item.status === "done" || item.status === "dropped") {
        await patch(state);
        return true;
      }
      let opId: number | undefined;
      if (item.eventId != null) {
        opId = eventAction(item.eventId, { state: "dropped" }, { by: "feishu:card", why: "分拣提醒卡片点击「不是事 / 忽略」" });
        const blobs = o.deps?.blobs ?? home().blobs;
        try {
          recordCorrection(db(), blobs, {
            verdict: "ignore",
            eventIds: [item.eventId],
            matterId: item.matterId ?? null,
            quote: "分拣提醒卡片点击「不是事 / 忽略」",
            opIds: [opId],
          });
        } catch (e) {
          log("feishu", "notice drop recordCorrection failed", { event: item.eventId, err: String((e as Error)?.message ?? e).slice(0, 200) });
        }
      }
      closeItemMessages(item);
      const next = updateNoticeItem(batchId, itemKey, (it) => {
        it.status = "dropped";
        it.opId = opId;
        it.statusNote = undefined;
      });
      await patch(next);
      return true;
    }

    // action === "draft"
    if (item.status === "drafted" || item.status === "drafting" || item.status === "done" || item.status === "dropped") {
      await patch(state);
      return true;
    }
    const surface = String(item.surface ?? "");
    if (!item.canDraft || (surface !== "feishu:group" && surface !== "feishu:p2p")) {
      const next = updateNoticeItem(batchId, itemKey, (it) => {
        it.status = "skipped";
        it.statusNote = "该来源不支持自动起草回复";
      });
      await patch(next);
      return true;
    }
    const msgRow = triggerMessageFor(item);
    if (!msgRow) {
      const next = updateNoticeItem(batchId, itemKey, (it) => {
        it.statusNote = "找不到原始消息，请直接打开原对话回复";
      });
      await patch(next);
      return true;
    }
    const existing = one(
      "SELECT id FROM approvals WHERE kind='send' AND trigger_msg_id=? AND status IN ('pending','approved') ORDER BY id DESC LIMIT 1",
      msgRow.id,
    );
    if (existing) {
      const next = updateNoticeItem(batchId, itemKey, (it) => {
        it.status = "drafted";
        it.approvalId = Number(existing.id);
        it.statusNote = undefined;
      });
      await patch(next);
      return true;
    }
    if (!o.deps?.draftMessage) {
      const next = updateNoticeItem(batchId, itemKey, (it) => {
        it.statusNote = "起草通道尚未接通";
      });
      await patch(next);
      return true;
    }

    const drafting = updateNoticeItem(batchId, itemKey, (it) => {
      it.status = "drafting";
      it.statusNote = undefined;
    });
    await patch(drafting);

    try {
      const res = await o.deps.draftMessage(msgRow, item.summary || "提醒卡片按需起草");
      const foundId = res?.approvalId ?? (() => {
        const hit = one("SELECT id FROM approvals WHERE kind='send' AND trigger_msg_id=? AND status IN ('pending','approved') ORDER BY id DESC LIMIT 1", msgRow.id);
        return hit ? Number(hit.id) : undefined;
      })();
      if (foundId != null) {
        const next = updateNoticeItem(batchId, itemKey, (it) => {
          it.status = "drafted";
          it.approvalId = foundId;
          it.statusNote = undefined;
        });
        await patch(next);
      } else {
        const reason = res?.skippedReason || "起草未生成新草稿";
        const next = updateNoticeItem(batchId, itemKey, (it) => {
          it.status = "skipped";
          it.statusNote = reason;
        });
        await patch(next);
      }
    } catch (e) {
      const errMsg = String((e as Error)?.message ?? e).slice(0, 120);
      log("feishu", "notice on-demand draft failed", { batch: batchId, item: itemKey, err: errMsg });
      const next = updateNoticeItem(batchId, itemKey, (it) => {
        it.status = "open";
        it.statusNote = `起草失败：${errMsg}`;
      });
      await patch(next);
    }
    return true;
  } finally {
    inFlightNoticeActions.delete(lockKey);
  }
}

/** `/group <词>` in the admin chat or my DM: a switch card for matching groups; returns the reply text */
export async function groupCommand(p: FeishuChannel, query: string): Promise<string> {
  const admin = channelsConf().feishu.admin_chat;
  if (!admin) return "管理群还没配置（channels.yaml 的 feishu.admin_chat）。";
  const rows = all("SELECT chat_id FROM chats WHERE name LIKE ? OR chat_id=? ORDER BY name LIMIT 8", `%${query}%`, query);
  const id = await p.sendCardTo(admin, groupCard(rows.map((r) => r.chat_id), `群开关：${query}`));
  if (id) kvSet(`groupcard:${id}`, JSON.stringify(rows.map((r) => r.chat_id)));
  return rows.length ? `找到 ${rows.length} 个群，开关卡片发在管理群了。` : "没找到名字里有这个词的群。";
}

/** true when this card row was a Feishu-only one and has been handled */
export async function handleCardRow(
  p: FeishuChannel,
  payload: { value?: any; msg?: string; operator?: string },
  deps?: NoticeActionDeps,
): Promise<boolean> {
  const v = payload.value;
  try {
    if (v?.k === "group") { await onGroupClick(p, v, payload.msg); return true; }
    if (v?.k === "review") { await onReviewClick(p, v, payload.msg); return true; }
    if (v?.k === "notice") {
      await onNoticeClick(p, v, { cardMsgId: payload.msg, operator: payload.operator, deps });
      return true;
    }
  } catch (e) { log("feishu", "card action failed", { k: v?.k, err: String((e as Error)?.message ?? e).slice(0, 300) }); return true; }
  return false;
}
