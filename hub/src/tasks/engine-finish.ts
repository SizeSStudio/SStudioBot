// Task turn completion, stop/cancel/worktree cleanup, CI checks, timers (resume/release/ci), and node presence reconcile.
import type { Db, Row } from "../db/db.ts";
import type { Hello } from "../../../protocol/node/hello.ts";
import { GitChecksRes, WorktreeCleanupRes } from "../../../protocol/node/v1.ts";
import { getBlob } from "../blobs.ts";
import { itemStart } from "../items.ts";
import { ingest, kickInbox } from "../inbox.ts";
import { voidTaskCards } from "../approvals.ts";
import { redact } from "../tools/redact.ts";
import type { TurnContext } from "../turn.ts";
import { log } from "../log.ts";
import { NodeOffline } from "./nodes.ts";
import { recordTrace } from "../audit/traces.ts";
import { pushNotice, refuseOpenCards } from "./engine-events.ts";
import {
  addTaskNotice, CI_RED_NOTIFY, errText, expectNodeResponse, FAILED_LOG_MAX, getTask, lane, mustTask, parseJson,
  profileOf, runId, scheduleTaskTimer, TaskError, TIMES, type EngineContext, type OpenSessionOpts,
} from "./engine-types.ts";

export interface TaskPrSummary {
  url: string;
  number: number | null;
  state: string;
  ci: string | null;
}

const SUMMARY_MAX = 1_500;
const ASSISTANT_FALLBACK_MAX = 1_200;
const ERROR_SUMMARY_MAX = 800;

/** Compact Chinese duration label (e.g. "12 秒", "3 分 20 秒", "1 小时 05 分"). */
export function formatTaskDuration(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec} 秒`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min < 60) return remSec ? `${min} 分 ${remSec} 秒` : `${min} 分`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return `${hr} 小时 ${String(remMin).padStart(2, "0")} 分`;
}

function readAssistantText(blobs: string, row: { body_json: string | null; body_ref: string | null }): string {
  const body = parseJson(row.body_json);
  if (typeof body.text === "string" && body.text.trim()) return body.text.trim();
  if (row.body_ref) {
    const raw = getBlob(blobs, row.body_ref);
    if (raw) {
      const full = parseJson(raw.toString("utf8"));
      if (typeof full.text === "string" && full.text.trim()) return full.text.trim();
    }
  }
  if (typeof body.preview === "string" && body.preview.trim()) return body.preview.trim();
  return "";
}

/**
 * Extract a redacted delivery summary + linked PRs for a task:
 * 1) `result_json.summary` (from `submit_report`) when present;
 * 2) for failed tasks: `tasks.error` (or fallbackError) plus optional last assistant line;
 * 3) otherwise fallback to the latest assistant run_item text on this task.
 */
export function extractTaskSummary(
  db: Db,
  blobs: string,
  task: Row,
  opts: { runId?: string; fallbackError?: string } = {},
): { summary: string; prs: TaskPrSummary[] } {
  const id = String(task.id);
  const status = String(task.status ?? "");
  const prs = db.all<{ url: string; number: number | null; state: string; ci: string | null }>(
    "SELECT url, number, state, ci FROM task_prs WHERE task_id = ? ORDER BY id",
    id,
  ).map((p) => ({
    url: String(p.url),
    number: p.number == null ? null : Number(p.number),
    state: String(p.state ?? "open"),
    ci: p.ci == null ? null : String(p.ci),
  }));

  const resObj = parseJson(task.result_json);
  const reportSummary = typeof resObj.summary === "string" ? resObj.summary.trim() : "";

  const latestAssistant = (): string => {
    const row = (opts.runId
      ? db.one<{ body_json: string | null; body_ref: string | null }>(
          "SELECT body_json, body_ref FROM run_items WHERE run_id = ? AND kind = 'assistant' ORDER BY id DESC LIMIT 1",
          opts.runId,
        )
      : undefined)
      ?? db.one<{ body_json: string | null; body_ref: string | null }>(
        "SELECT body_json, body_ref FROM run_items WHERE lane = ? AND kind = 'assistant' ORDER BY id DESC LIMIT 1",
        lane(id),
      );
    return row ? readAssistantText(blobs, row) : "";
  };

  if (status === "failed") {
    const rawErr = (typeof task.error === "string" && task.error.trim()) ? task.error.trim() : (opts.fallbackError?.trim() ?? "执行出错");
    const errPart = redact(rawErr).slice(0, ERROR_SUMMARY_MAX);
    const tail = reportSummary || latestAssistant();
    if (tail) {
      const cleanTail = redact(tail).slice(0, 400);
      if (!errPart.includes(cleanTail.slice(0, 60))) {
        return { summary: `${errPart}\n最近输出：${cleanTail}`, prs };
      }
    }
    return { summary: errPart, prs };
  }

  if (reportSummary) {
    return { summary: redact(reportSummary).slice(0, SUMMARY_MAX), prs };
  }

  const assistantText = latestAssistant();
  if (assistantText) {
    return { summary: redact(assistantText).slice(0, ASSISTANT_FALLBACK_MAX), prs };
  }

  if (prs.length) {
    return { summary: `已提交 ${prs.length} 个 PR（未调用 submit_report，详见任务记录）。`, prs };
  }
  return { summary: "任务已结束（未提交单独摘要，可查看任务记录确认细节）。", prs };
}

function parseTurnContext(raw: unknown): TurnContext | undefined {
  if (typeof raw !== "string" || !raw) return undefined;
  const o = parseJson(raw);
  if (typeof o.channel !== "string" || !o.channel) return undefined;
  return {
    channel: o.channel,
    surface: typeof o.surface === "string" && o.surface ? o.surface : o.channel,
    ...(typeof o.lane === "string" && o.lane ? { lane: o.lane } : {}),
    ...(typeof o.chat === "string" && o.chat ? { chat: o.chat } : {}),
    ...(typeof o.thread === "string" && o.thread ? { thread: o.thread } : {}),
    ...(typeof o.msg_id === "string" && o.msg_id ? { msg_id: o.msg_id } : {}),
    ...(typeof o.device_id === "string" && o.device_id ? { device_id: o.device_id } : {}),
  };
}

function resolveOriginTurn(db: Db, task: Row, originLane: string): TurnContext | undefined {
  const fromTask = parseTurnContext(task.origin_turn_json);
  if (fromTask) return fromTask;
  const recent = db.one<{ turn_ctx_json: string | null }>(
    "SELECT turn_ctx_json FROM inbox WHERE lane = ? AND turn_ctx_json IS NOT NULL ORDER BY id DESC LIMIT 1",
    originLane,
  );
  const fromInbox = parseTurnContext(recent?.turn_ctx_json);
  if (fromInbox) return fromInbox;
  if (originLane.startsWith("console:")) {
    return { channel: "client", surface: "client", lane: originLane };
  }
  return undefined;
}

/**
 * Wake the originating conversation's main agent when a non-lens task finishes (`done`) or fails (`failed`).
 * Strictly idempotent on `task:<id>:attempt:<attempt>:turn:<turn>:<status>` and skips `lens` / `task:*` / `draft:*` lanes.
 */
export function notifyOriginLaneOnTaskEnd(
  ctx: EngineContext,
  id: string,
  attempt: number,
  turn: number,
  status: "done" | "failed",
  error?: string,
): boolean {
  const { db, h, nodes } = ctx.d;
  if (db.kvGet(`task.profile:${id}`) === "lens") return false;
  const cur = getTask(db, id);
  if (!cur) return false;
  const originLane = typeof cur.origin_lane === "string" ? cur.origin_lane.trim() : "";
  if (!originLane || originLane.startsWith("task:") || originLane.startsWith("draft:")) return false;

  const now = Date.now();
  const sourceMsgId = `task:${id}:attempt:${attempt}:turn:${turn}:${status}`;
  const run = runId(id, attempt, turn);
  const { summary, prs } = extractTaskSummary(db, h.blobs, cur, { runId: run, fallbackError: error });
  const nodeId = String(cur.node ?? "local");
  const nodeLabel = nodes.name(nodeId);
  const agentLabel = cur.agent ? String(cur.agent) : "worker";
  const startAt = cur.started != null ? Number(cur.started) : Number(cur.ts ?? now);
  const endAt = cur.ended != null ? Number(cur.ended) : now;
  const elapsed = formatTaskDuration(Math.max(0, endAt - startAt));
  const goalText = redact(String(cur.goal ?? "")).replace(/\s+/g, " ").slice(0, 200);

  const lines: string[] = [
    status === "done"
      ? `【后台任务完成】任务 ${id}（${nodeLabel} · ${agentLabel}）已完成。`
      : `【后台任务失败】任务 ${id}（${nodeLabel} · ${agentLabel}）执行失败。`,
    `- 目标：${goalText}`,
    `- 耗时：${elapsed}`,
    status === "done" ? `- 交付摘要：\n${summary}` : `- 错误摘要：\n${summary}`,
  ];
  if (prs.length) {
    lines.push("- 关联 PR：");
    for (const p of prs) {
      const tag = [p.number != null ? `#${p.number}` : "", p.state, p.ci ? `CI:${p.ci}` : ""].filter(Boolean).join(" / ");
      lines.push(`  - ${p.url}${tag ? `（${tag}）` : ""}`);
    }
  }
  lines.push(
    status === "done"
      ? "请用简洁自然的人话向用户汇报这次任务的结论与交付物；如同一批还有其他并行任务在跑，可顺带用 task_list 核对后一并说明进展或下一步。"
      : "请用简洁自然的人话向用户说明失败原因，并给出下一步建议（例如补充信息后重试、切换执行器或排查）。",
  );

  const originTurn = resolveOriginTurn(db, cur, originLane);
  const res = ingest(db, {
    lane: originLane,
    kind: "task",
    source: "task_done",
    source_msg_id: sourceMsgId,
    ...(originTurn ? { turn: originTurn } : {}),
    payload: {
      text: redact(lines.join("\n")),
      ts: now,
      task_id: id,
      status,
      attempt,
      turn,
    },
    ts: now,
  });
  if (!res.dup) {
    queueMicrotask(() => kickInbox());
    log("tasks", "notified origin lane", { task: id, origin_lane: originLane, status, attempt, turn });
    return true;
  }
  return false;
}

/** Handle `turn_end` inside the events transaction: flush live text, finalize run & task status, schedule idle release. */
export function handleTurnEnd(ctx: EngineContext, t: Row, attempt: number, stop: string, error?: string) {
  const { db } = ctx.d;
  const id = String(t.id), cur = getTask(db, id)!, now = Date.now();
  const run = runId(id, attempt, Number(cur.turn));
  for (const [k, s] of ctx.text) {
    if (!k.startsWith(`${id}:${attempt}:`)) continue;
    s.red.flush();
    ctx.text.delete(k);
    if (s.text) itemStart(db, ctx.d.h.blobs, { lane: lane(id), run_id: run, kind: "assistant", body: { text: s.text }, status: "done" });
  }
  const mine = ctx.stopping.delete(id);
  const runStatus = stop === "done" ? "done" : stop === "interrupted" ? (mine ? "aborted" : "interrupted") : "failed";
  db.run("UPDATE runs SET status = ?, stop_reason = ?, error = ?, ended = ? WHERE id = ? AND status = 'running'", runStatus, stop.slice(0, 40), error ? redact(error).slice(0, 2000) : null, now, run);
  if (cur.status === "cancelled") return;
  if (cur.status === "queued" && cur.quota_until != null) return;   // a quota ended the turn: the timer resumes it
  const elapsed = cur.started ? Math.max(0, now - Number(cur.started)) : null;
  const actor = `${String(cur.agent ?? "worker")}@${String(cur.node ?? "")}`;
  if (stop === "interrupted" && !mine) {
    // the node or the agent restarted under it (05 权限和问我): cards are void, 「需要你处理」, next message resumes
    voidTaskCards(db, id, { attempt, status: "invalidated", by: "code:restart" });
    db.run("UPDATE tasks SET status = 'interrupted' WHERE id = ?", id);
    recordTrace(db, {
      trace_id: `task:${id}`,
      category: "task",
      actor,
      stage: "interrupted",
      status: "blocked",
      summary: `任务 ${id} 因节点或执行器重启中断`,
      blocker_reason: redact(error ?? "节点或执行器进程重启，任务停在半路等待用户发一句续接").slice(0, 300),
      action_hint: "settings:devices",
      duration_ms: elapsed,
      refs: [`task:${id}`],
      ts: now,
    });
    const p = profileOf(ctx, id);
    if (p) { const t2 = getTask(db, id)!; queueMicrotask(() => p.ended(t2, "interrupted", error ?? "节点或 agent 重启了")); return; }
    addTaskNotice(ctx.d, id, run, "task", "节点或 agent 重启了，这一轮断在半路；你说一句我就在同一个 session 里接着来");
    return;
  }
  if (stop === "error") {
    const errMsg = redact(error ?? "出错了").slice(0, 2000);
    db.run("UPDATE tasks SET status = 'failed', error = ?, ended = ? WHERE id = ?", errMsg, now, id);
    recordTrace(db, {
      trace_id: `task:${id}`,
      category: "task",
      actor,
      stage: "finish",
      status: "failed",
      summary: `任务 ${id} 执行失败`,
      blocker_reason: errMsg.slice(0, 300),
      action_hint: "settings:devices",
      duration_ms: elapsed,
      refs: [`task:${id}`],
      ts: now,
    });
  } else {
    db.run("UPDATE tasks SET status = 'done', ended = ?, error = NULL WHERE id = ?", now, id);
    const prRefs = db.all<{ url: string }>("SELECT url FROM task_prs WHERE task_id = ?", id).map((x) => `pr:${x.url}`);
    recordTrace(db, {
      trace_id: `task:${id}`,
      category: "task",
      actor,
      stage: "finish",
      status: "done",
      summary: `任务 ${id} 执行完成${prRefs.length ? `（关联 ${prRefs.length} 个 PR）` : ""}`,
      duration_ms: elapsed,
      refs: [`task:${id}`, ...prRefs],
      ts: now,
    });
  }
  const p = profileOf(ctx, id);
  if (p) { const t2 = getTask(db, id)!; queueMicrotask(() => p.ended(t2, stop, error)); }
  if (stop === "done" || stop === "error") {
    notifyOriginLaneOnTaskEnd(ctx, id, attempt, Number(cur.turn), stop === "error" ? "failed" : "done", error);
  }
  db.run("UPDATE timers SET status = 'cancelled' WHERE task_id = ? AND kind = 'task' AND status = 'pending' AND json_extract(payload_json, '$.op') = 'release'", id);
  scheduleTaskTimer(db, id, now + TIMES.releaseAfterMs, { op: "release", attempt });
}

/** 停: cancel this turn; messages not yet read go with it (§办3.4). The task stays. */
export async function stopTaskTurn(ctx: EngineContext, id: string): Promise<Row> {
  const { db, nodes } = ctx.d;
  const t = mustTask(db, id);
  db.tx(() => {
    db.run("UPDATE inbox SET status = 'dropped' WHERE lane = ? AND status = 'received' AND kind = 'user'", lane(id));
    db.emit("task", id);
  });
  if (["running", "waiting"].includes(String(t.status)) && t.session_ref && nodes.online(String(t.node))) {
    ctx.stopping.add(id);
    await refuseOpenCards(ctx, t, "stopped");
    try { await nodes.request(String(t.node), "POST", `/node/v1/sessions/${encodeURIComponent(String(t.session_ref))}/interrupt`, {}); }
    catch (e) { ctx.stopping.delete(id); throw new TaskError(502, `停不下来：${errText(e)}`); }
  }
  return mustTask(db, id);
}

/** 取消: the task is not wanted. Its worktree becomes cleanable (user still presses 清理, §0.7). */
export async function cancelTask(ctx: EngineContext, id: string): Promise<Row> {
  const { db, nodes } = ctx.d;
  const t = mustTask(db, id);
  if (t.status === "cancelled") return t;
  const live = ["running", "waiting"].includes(String(t.status)) && t.session_ref && nodes.online(String(t.node));
  voidTaskCards(db, id, { status: "invalidated", by: "code:cancel" });
  db.tx(() => {
    const now = Date.now();
    db.run("UPDATE tasks SET status = 'cancelled', ended = ?, quota_until = NULL WHERE id = ?", now, id);
    db.run("UPDATE inbox SET status = 'dropped' WHERE lane = ? AND status = 'received'", lane(id));
    db.run("UPDATE timers SET status = 'cancelled' WHERE task_id = ? AND kind = 'task' AND status = 'pending'", id);
    db.run("UPDATE worktrees SET state = 'cleanable', cleanable_at = ? WHERE task_id = ? AND state IN ('in_use','kept')", now, id);
    db.run("UPDATE runs SET status = 'aborted', stop_reason = 'cancelled', ended = ? WHERE task_id = ? AND status = 'running'", now, id);
  });
  if (live) {
    ctx.stopping.add(id);
    try { await nodes.request(String(t.node), "POST", `/node/v1/sessions/${encodeURIComponent(String(t.session_ref))}/interrupt`, {}); }
    catch (e) { log("tasks", "cancel: interrupt failed", { task: id, err: errText(e) }); }
  }
  profileOf(ctx, id)?.ended(mustTask(db, id), "interrupted", "cancelled");
  recordTrace(db, {
    trace_id: `task:${id}`,
    category: "task",
    actor: "user",
    stage: "cancel",
    status: "done",
    summary: `任务 ${id} 已取消`,
    reason: "任务已取消并标记工作树可清理",
    refs: [`task:${id}`],
  });
  return mustTask(db, id);
}

/** 清理 a worktree the user pressed (§0.7: never automatic). The branch stays (it may carry a PR) ※. */
export async function cleanupTaskWorktree(ctx: EngineContext, node: string, path: string, by: string): Promise<Row> {
  const { db, nodes } = ctx.d;
  const w = db.one<Row>("SELECT * FROM worktrees WHERE node = ? AND path = ?", node, path);
  if (!w) throw new TaskError(404, "没有这个 worktree");
  const prevState = String(w.state);
  if (prevState === "deleted") return w;
  if (prevState === "deleting") throw new TaskError(409, "这个 worktree 正在清理中");
  if (prevState !== "cleanable" && prevState !== "kept") throw new TaskError(409, "这个 worktree 还在用");
  const claimed = db.tx(() => {
    const res = db.run(
      "UPDATE worktrees SET state = 'deleting' WHERE node = ? AND path = ? AND state IN ('cleanable', 'kept')",
      node, path,
    );
    if (Number(res.changes) === 1) db.emit("task", String(w.task_id));
    return Number(res.changes);
  });
  if (claimed !== 1) throw new TaskError(409, "这个 worktree 正在清理中");
  try {
    const r = await expectNodeResponse(nodes.request(node, "POST", "/node/v1/worktrees/cleanup", { path }), WorktreeCleanupRes, "清理 worktree");
    if (!r.removed) throw new TaskError(502, `没删掉：${redact(r.error ?? "节点没说为什么").slice(0, 200)}`);
    db.tx(() => {
      db.run("UPDATE worktrees SET state = 'deleted', deleted_at = ?, deleted_by = ? WHERE node = ? AND path = ?", Date.now(), by, node, path);
      db.emit("task", String(w.task_id));
    });
  } catch (e) {
    // Restore to the pre-delete cleanable/kept state so failed cleanup never deadlocks in 'deleting' (BUG-03)
    db.tx(() => {
      db.run("UPDATE worktrees SET state = ? WHERE node = ? AND path = ? AND state = 'deleting'", prevState, node, path);
      db.emit("task", String(w.task_id));
    });
    throw e instanceof TaskError ? e : new TaskError(e instanceof NodeOffline ? 409 : 502, errText(e));
  }
  return db.one<Row>("SELECT * FROM worktrees WHERE node = ? AND path = ?", node, path)!;
}

/** The node is gone: its tasks wait for it (§办3.4 失联: no automatic move). Cards stay; the process may live. */
export function handleNodeOffline(ctx: EngineContext, device: string) {
  const { db, nodes } = ctx.d;
  db.tx(() => {
    for (const t of db.all<{ id: string }>("SELECT id FROM tasks WHERE node = ? AND status IN ('running','waiting')", device)) {
      db.kvSet(`task.was:${t.id}`, String(db.one<{ status: string }>("SELECT status FROM tasks WHERE id = ?", t.id)!.status));
      db.run("UPDATE tasks SET status = 'waiting_node' WHERE id = ?", t.id);
      recordTrace(db, {
        trace_id: `task:${t.id}`,
        category: "task",
        actor: device,
        stage: "waiting_node",
        status: "blocked",
        summary: `任务 ${t.id} 暂停：节点「${nodes.name(device)}」已离线`,
        blocker_reason: `目标节点「${nodes.name(device)}」连接断开，任务等待节点重连`,
        action_hint: "settings:devices",
        refs: [`task:${t.id}`],
      });
    }
  });
}

/**
 * The node said hello. With `sessions` (W4 nodes) the hub tells live sessions from lost ones: a task whose session
 * the node no longer holds was cut by a restart → interrupted (cards void, 「需要你处理」). Then whatever waited
 * for this node goes out: unopened tasks, answers, messages.
 */
export function handleNodeReconcile(ctx: EngineContext, device: string, hello: Hello) {
  const { db } = ctx.d;
  const held = hello.sessions ? new Map(hello.sessions.map((s) => [s.ref, s])) : undefined;
  const lost: Row[] = [];
  db.tx(() => {
    for (const t of db.all<Row>("SELECT * FROM tasks WHERE node = ? AND status IN ('running','waiting','waiting_node')", device)) {
      const id = String(t.id);
      // BUG-05B: skip tasks with an in-flight openSession/sendTurn RPC; let that RPC's commit/error path finalize state
      if (ctx.inFlightOps.has(id)) continue;
      const was = db.kvGet(`task.was:${id}`) ?? (t.status === "waiting_node" ? "running" : String(t.status));
      db.run("DELETE FROM kv WHERE k = ?", `task.was:${id}`);
      // a session that waited for this node to be opened (move, resume, quota): reopenPending does it
      if (db.kvGet(`task.reopen:${id}`) || !t.session_ref) { db.run("UPDATE tasks SET status = 'queued' WHERE id = ?", id); continue; }
      const s = held?.get(String(t.session_ref));
      if (held && (!s || s.state === "released")) { lost.push(t); continue; }
      // BUG-05A: when the node explicitly reports live session state, trust s.state over stale `was`
      const st = s ? (s.state === "waiting" ? "waiting" : s.state === "idle" ? "done" : "running") : was;
      db.run("UPDATE tasks SET status = ? WHERE id = ?", st, id);
    }
  });
  for (const t of lost) {
    const id = String(t.id);
    voidTaskCards(db, id, { attempt: Number(t.attempt), status: "invalidated", by: "code:restart" });
    db.tx(() => {
      db.run("UPDATE tasks SET status = 'interrupted' WHERE id = ?", id);
      db.run("UPDATE task_sessions SET proc = 'released', released_at = ? WHERE task_id = ? AND node = ? AND session_ref = ?", Date.now(), id, device, String(t.session_ref));
      db.run("UPDATE runs SET status = 'interrupted', stop_reason = 'node_restart', ended = ? WHERE task_id = ? AND status = 'running'", Date.now(), id);
      addTaskNotice(ctx.d, id, runId(id, Number(t.attempt), Number(t.turn)), "task", "节点重启过，这个 session 的进程没了；你说一句我就续上");
    });
    log("tasks", "interrupted by node restart", { task: id });
  }
}

export interface TimerSessionOps {
  openSession: (id: string, o?: OpenSessionOpts) => Promise<void>;
  sendTurn: (t: Row, text: string, opts?: { rollbackStatus?: string }) => Promise<boolean>;
}

/** Handle scheduled task timer ops: quota `resume`, idle `release`, and PR `ci` polling. */
export async function handleTimerOp(
  ctx: EngineContext,
  t: Row,
  op: string,
  p: Record<string, unknown>,
  done: (s?: string) => void,
  ops: TimerSessionOps,
) {
  const { db, nodes } = ctx.d;
  const id = String(t.id), node = String(t.node);
  if (op === "resume") {
    if (t.status !== "queued" || t.quota_until == null) return done("dropped");
    // the hub wakes it, not the node (§办3.4: an offline node doesn't wake up to run old tasks): wait for it
    if (!nodes.online(node)) {
      db.tx(() => db.run("UPDATE tasks SET status = 'waiting_node', quota_until = NULL WHERE id = ?", id));
      db.kvSet(`task.reopen:${id}`, JSON.stringify({ quota: true }));
      return done();
    }
    done();
    db.tx(() => db.run("UPDATE tasks SET quota_until = NULL WHERE id = ?", id));
    const cur = mustTask(db, id);
    if (cur.session_ref) await ops.sendTurn(cur, "（额度恢复了，接着做刚才没做完的）", { rollbackStatus: "interrupted" });
    else await ops.openSession(id);
    pushNotice(db, `task:${id}:resumed:${Number(t.quota_until)}`, lane(id), `任务 ${id} 额度恢复，接着跑了`);
    return;
  }
  if (op === "release") {
    // idle release (§办3.4): only a finished turn with no open card; the session stays
    if (!["done", "failed"].includes(String(t.status)) || !t.session_ref || Number(p.attempt) !== Number(t.attempt)) return done("dropped");
    if (!nodes.online(node)) return done("dropped");
    const r = await nodes.request(node, "DELETE", `/node/v1/sessions/${encodeURIComponent(String(t.session_ref))}`, undefined);
    done(r.status === 200 ? "done" : "dropped");
    if (r.status === 200) db.tx(() => {
      db.run("UPDATE task_sessions SET proc = 'released', released_at = ? WHERE task_id = ? AND node = ? AND session_ref = ?", Date.now(), id, node, String(t.session_ref));
      db.emit("task", id);
    });
    return;
  }
  if (op === "ci") return handleCiCheck(ctx, t, Number(p.pr_id), done);
  done("dropped");
}

/** One CI look (§办3.4, 04 §14). Red on a new head → wake the same session with the log; the 3rd red → a notice. */
export async function handleCiCheck(ctx: EngineContext, t: Row, prId: number, done: (s?: string) => void) {
  const { db, nodes } = ctx.d;
  const pr = db.one<Row>("SELECT * FROM task_prs WHERE id = ? AND task_id = ?", prId, String(t.id));
  if (!pr || pr.state !== "open") return done("dropped");
  const node = String(pr.node), id = String(t.id);
  if (!nodes.online(node)) { done(); scheduleTaskTimer(db, id, Date.now() + TIMES.ciSettledMs, { op: "ci", pr_id: prId }); return; }
  const r = await expectNodeResponse(
    nodes.request(node, "POST", "/node/v1/git/checks", { ...(pr.repo ? { repo: String(pr.repo) } : {}), pr: String(pr.url) }),
    GitChecksRes,
    "查 CI",
  );
  done();
  const now = Date.now();
  const newRed = r.ci === "red" && (pr.ci !== "red" || r.head_sha !== pr.head_sha);
  const streak = r.ci === "green" ? 0 : newRed ? Number(pr.red_streak) + 1 : Number(pr.red_streak);
  db.tx(() => {
    db.run("UPDATE task_prs SET state = ?, ci = ?, head_sha = ?, red_streak = ?, checked_at = ?, closed_at = ? WHERE id = ?",
      r.state, r.ci, r.head_sha ?? null, streak, now, r.state === "open" ? null : now, prId);
    if (r.state === "merged") db.run("UPDATE worktrees SET state = 'cleanable', cleanable_at = ? WHERE task_id = ? AND node = ? AND state IN ('in_use','kept')", now, id, node);
    db.emit("task", id);
  });
  if (r.state === "open") scheduleTaskTimer(db, id, now + (r.ci === "pending" ? TIMES.ciPendingMs : TIMES.ciSettledMs), { op: "ci", pr_id: prId });
  if (r.ci === "green" || r.ci === "red" || r.state !== "open") {
    const failedNames = r.checks.filter((c) => c.state === "failure" || c.state === "fail" || c.state === "red").map((c) => c.name).join("、");
    recordTrace(db, {
      trace_id: `task:${id}`,
      category: "task",
      actor: "ci",
      stage: "gate",
      status: r.ci === "red" ? "blocked" : "running",
      summary: `PR ${pr.number ? `#${pr.number} ` : ""}CI 门禁：${r.ci}${r.state !== "open" ? `（${r.state}）` : ""}`,
      ...(r.ci === "red" ? { blocker_reason: `PR CI 未通过${failedNames ? `（${failedNames}）` : ""}，已唤醒任务继续修复` } : { reason: `PR 状态 ${r.state}` }),
      refs: [`task:${id}`, `pr:${String(pr.url)}`],
      detail: { ci: r.ci, state: r.state, red_streak: streak },
      ts: now,
    });
  }
  if (!newRed || r.state !== "open") return;
  const logTail = redact(r.failed_log ?? "").slice(-FAILED_LOG_MAX);
  const failed = r.checks.filter((c) => c.state === "failure" || c.state === "fail" || c.state === "red").map((c) => c.name).join("、");
  ingest(db, {
    lane: lane(id), kind: "task", source: "ci", source_msg_id: `${prId}:${r.head_sha ?? now}`,
    payload: { op: "turn", text: `PR ${String(pr.url)} 的 CI 红了${failed ? `（${failed}）` : ""}。修好再推。\n\n失败日志（末尾）：\n${logTail || "（节点没拿到日志）"}` },
  });
  // §办3.4: no limit on wake-ups; the 3rd red in a row is a notification, not a stop
  if (streak === CI_RED_NOTIFY) pushNotice(db, `task_pr:${prId}:red:${CI_RED_NOTIFY}`, lane(id), `任务 ${id} 的 PR 连着红了 ${CI_RED_NOTIFY} 次：${String(pr.url)}`, "notice");
}
