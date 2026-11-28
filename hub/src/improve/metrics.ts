// The weekly 体检 numbers (§进2, §进2.5), ported from core/src/health.ts metricsWindow. Code only, no model. Several
// numbers side by side on purpose: approval rate alone would reward timid, empty drafts. improve's two-week look-back
// compares two windows of these around a change; GET /api/v1/health shows them per week.
// Changes from core/: the db is passed in; proactive comes from push_queue (quota rows sent, §寸2) and expert from
// usage rows of tier expert — the old kv day counters (proactive.<date>, expert.used.<date>) don't exist in the hub.
import type { Db } from "../db/db.ts";

export interface Metrics {
  /** drafts: approved as is, revised then approved, rejected, I replied myself, expired */
  approved: number; revised: number; rejected: number; mine: number; expired: number;
  /** average revise rounds of approved drafts */
  rounds: number;
  /** group messages by triage outcome (notify includes notified; answered / read override the action) */
  triage: Record<string, number>;
  /** filed ignore / archive, then I spoke in that chat within 2 h with nothing raised between */
  missed: number;
  tasksDone: number; tasksFailed: number; taskReplies: number;
  /** pushes that went out in the window */
  pushes: number;
  proactive: number;
  expert: number;
  failedRuns: number;
  reviews: Record<string, number>;
  cost: { who: string; c: number; n: number }[];
  total: number;
}

const n = (db: Db, sql: string, ...a: (string | number)[]) => Number(db.one<{ n: number }>(sql, ...a)?.n ?? 0);
const counts = (rows: { k: unknown; n: number }[]) => Object.fromEntries(rows.map((r) => [String(r.k), Number(r.n)]));

/** the 体检 numbers for [from, to) */
export function metricsWindow(db: Db, from: number, to: number): Metrics {
  const sig = (kind: string) => n(db, "SELECT COUNT(*) n FROM signals WHERE kind = ? AND ts >= ? AND ts < ?", kind, from, to);
  const triage = counts(db.all(`SELECT CASE WHEN attn IN ('answered','read') THEN attn ELSE COALESCE(triage_action,'none') END k, COUNT(*) n
    FROM messages WHERE surface = 'feishu:group' AND ts >= ? AND ts < ? GROUP BY 1`, from, to));
  // the outbox flush turns notify into notified once a batch went out; both mean "raised to me"
  triage.notify = (triage.notify ?? 0) + (triage.notified ?? 0);
  delete triage.notified;
  const missed = n(db, `SELECT COUNT(*) n FROM messages o WHERE o.surface = 'feishu:group' AND o.sender_kind = 'owner' AND o.ts >= ? AND o.ts < ?
    AND EXISTS (SELECT 1 FROM messages p WHERE p.chat_id = o.chat_id AND p.sender_kind = 'other' AND p.ts < o.ts AND p.ts >= o.ts - 7200000 AND p.triage_action IN ('ignore','archive'))
    AND NOT EXISTS (SELECT 1 FROM messages q WHERE q.chat_id = o.chat_id AND q.ts < o.ts AND q.ts >= o.ts - 7200000 AND q.triage_action IN ('notify','notified','draft','escalate'))`, from, to);
  const rounds = db.one<{ r: number | null }>("SELECT AVG(draft_version - 1) r FROM approvals WHERE kind = 'send' AND status = 'approved' AND decided_at >= ? AND decided_at < ?", from, to);
  const tasks = counts(db.all("SELECT status k, COUNT(*) n FROM tasks WHERE ended >= ? AND ended < ? GROUP BY status", from, to));
  const cost = db.all<{ who: string; c: number | null; n: number }>(
    "SELECT COALESCE(requester_id, '?') who, SUM(cost) c, COUNT(*) n FROM usage WHERE ts >= ? AND ts < ? GROUP BY 1 ORDER BY c DESC", from, to)
    .map((r) => ({ who: String(r.who), c: Number(r.c ?? 0), n: Number(r.n) }));
  return {
    approved: sig("draft_approved"), revised: sig("draft_revised"), rejected: sig("draft_rejected"), mine: sig("replied_myself"),
    expired: n(db, "SELECT COUNT(*) n FROM approvals WHERE kind = 'send' AND status = 'expired' AND COALESCE(decided_at, ts) >= ? AND COALESCE(decided_at, ts) < ?", from, to),
    rounds: Number(rounds?.r ?? 0), triage, missed,
    tasksDone: tasks.done ?? 0, tasksFailed: tasks.failed ?? 0, taskReplies: sig("task_reply"),
    pushes: n(db, "SELECT COUNT(*) n FROM push_queue WHERE sent_at >= ? AND sent_at < ?", from, to),
    proactive: n(db, "SELECT COUNT(*) n FROM push_queue WHERE quota = 1 AND sent_at >= ? AND sent_at < ?", from, to),
    expert: n(db, "SELECT COUNT(*) n FROM usage WHERE tier = 'expert' AND ts >= ? AND ts < ?", from, to),
    failedRuns: n(db, "SELECT COUNT(*) n FROM runs WHERE status = 'failed' AND started >= ? AND started < ?", from, to),
    reviews: counts(db.all("SELECT status k, COUNT(*) n FROM reviews WHERE ts >= ? AND ts < ? GROUP BY status", from, to)),
    cost, total: cost.reduce((s, r) => s + r.c, 0),
  };
}

/** The numbers GET /api/v1/health lists, flattened from Metrics; `better` says which way is good (null: neither). */
export const HEALTH_METRICS: { key: string; label: string; better: "up" | "down" | null; of: (m: Metrics) => number }[] = [
  { key: "approved", label: "草稿原样批准", better: "up", of: (m) => m.approved },
  { key: "revised", label: "草稿改了再批", better: "down", of: (m) => m.revised },
  { key: "rejected", label: "草稿被拒", better: "down", of: (m) => m.rejected },
  { key: "mine", label: "我自己回了（草稿作废）", better: "down", of: (m) => m.mine },
  { key: "expired", label: "草稿过期没理", better: "down", of: (m) => m.expired },
  { key: "rounds", label: "批准的平均改稿轮数", better: "down", of: (m) => Math.round(m.rounds * 10) / 10 },
  { key: "notify", label: "分拣：提醒我", better: null, of: (m) => m.triage.notify ?? 0 },
  { key: "draft", label: "分拣：起草", better: null, of: (m) => m.triage.draft ?? 0 },
  { key: "escalate", label: "分拣：急事", better: null, of: (m) => m.triage.escalate ?? 0 },
  { key: "filed", label: "分拣：归档或忽略", better: null, of: (m) => (m.triage.archive ?? 0) + (m.triage.ignore ?? 0) },
  { key: "missed", label: "分拣可能漏了", better: "down", of: (m) => m.missed },
  { key: "tasks_done", label: "任务完成", better: "up", of: (m) => m.tasksDone },
  { key: "tasks_failed", label: "任务失败", better: "down", of: (m) => m.tasksFailed },
  { key: "task_replies", label: "任务中途我回话", better: null, of: (m) => m.taskReplies },
  { key: "proactive", label: "主动消息", better: null, of: (m) => m.proactive },
  { key: "expert", label: "专家档调用", better: null, of: (m) => m.expert },
  { key: "failed_runs", label: "出错的 run", better: "down", of: (m) => m.failedRuns },
  { key: "reviews_chatted", label: "复盘聊了", better: "up", of: (m) => m.reviews.chatted ?? 0 },
  { key: "reviews_unchatted", label: "复盘没聊", better: "down", of: (m) => m.reviews.unchatted ?? 0 },
  { key: "cost", label: "花费（美元）", better: "down", of: (m) => Math.round(m.total * 100) / 100 },
];
