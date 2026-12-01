// Proactive scheduler console fallback tests (Wave 5 · Track 1):
// Verifies that when Feishu OWNER_DM_KEY is not set, morning & review_day jobs fall back to
// desktop main (`console:main`), run through Dispatcher, write assistant run_items + messages,
// and deliver cleanly via Outbox without `unrouted` failures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ambientHome } from "./helpers.ts";
import { all, kvGet, kvSet, run } from "../src/db/ambient.ts";
import { CONSOLE_MAIN_LANE, OWNER_LANE, ownerTurn, Scheduler } from "../src/timers/schedule.ts";
import { Dispatcher } from "../src/dispatch.ts";
import { Outbox } from "../src/outbox.ts";
import type { Runner, RunOpts, RunResult } from "../src/runner/types.ts";

class StubRunner implements Runner {
  calls: RunOpts[] = [];
  #reply: string;
  constructor(reply: string) { this.#reply = reply; }
  async run(o: RunOpts): Promise<RunResult> {
    this.calls.push(o);
    return {
      output: this.#reply,
      fullText: this.#reply,
      session_ref: "stub-sess",
      stop: "done",
      usage: { input: 10, output: 12, cacheRead: 0, cacheWrite: 0 },
      tools: [],
      undelivered: [],
    };
  }
  async steer() { return false; }
}

const JOBS_YAML = [
  'morning: { every: day, at: "08:30", do: morning }',
  'review_day: { every: day, at: "21:30", do: review_day }',
  "",
].join("\n");

test("ownerTurn falls back to console:main when OWNER_DM_KEY is absent and uses Feishu DM when set", async () => {
  await ambientHome("schedule-owner-turn", { "jobs.yaml": JOBS_YAML });
  const fallback = ownerTurn("job@morning");
  assert.deepEqual(fallback, {
    channel: "console",
    lane: CONSOLE_MAIN_LANE,
    surface: "console:chat",
    src: "job@morning",
  });

  kvSet("channels.feishu.owner_dm_chat", "oc_fake_dm_001");
  const feishu = ownerTurn("job@morning");
  assert.deepEqual(feishu, {
    channel: "feishu",
    lane: OWNER_LANE,
    surface: "feishu:dm",
    chat: "oc_fake_dm_001",
    src: "job@morning",
  });
});

test("morning and review_day fall back to console:main without Feishu DM and deliver cleanly via Outbox", async () => {
  const { h, db } = await ambientHome("schedule-console-fallback", {
    "jobs.yaml": JOBS_YAML,
    "channels.yaml": "feishu:\n  mode: shadow\n",
  });
  const s = new Scheduler({
    texts: {
      morning: () => "【早报事实】今日待办 2 件。",
      review_day: () => "【今日复盘事实】完成 2 件，未闭环 0 件。",
    },
  });
  s.syncJobs();
  run("UPDATE timers SET due_at = ? WHERE kind = 'schedule'", Date.now() - 1000);
  s.tick();

  const inboxRows = all("SELECT lane, source, turn_ctx_json, payload_json FROM inbox WHERE source = 'job' ORDER BY id");
  assert.equal(inboxRows.length, 2);
  for (const row of inboxRows) {
    assert.equal(row.lane, CONSOLE_MAIN_LANE);
    const turn = JSON.parse(String(row.turn_ctx_json));
    assert.equal(turn.channel, "console");
    assert.equal(turn.lane, CONSOLE_MAIN_LANE);
    assert.equal(turn.surface, "console:chat");
  }
  assert.equal(JSON.parse(kvGet("job.morning.last")!).outcome, "fired");
  assert.equal(JSON.parse(kvGet("job.review_day.last")!).outcome, "fired");

  const streamed: string[] = [];
  const runner = new StubRunner("早安，今天有两件重点事项。");
  const dispatcher = new Dispatcher({
    db,
    h,
    runner,
    onItem: (_run, lane, ev) => {
      if (ev.k === "message") streamed.push(`${lane}:${ev.text}`);
    },
  });
  const outbox = new Outbox(db);
  outbox.start(20);
  dispatcher.start(20);
  try {
    await dispatcher.idle();
    await outbox.drain();
  } finally {
    await dispatcher.stop();
    outbox.stop();
    await outbox.idle();
  }

  // Assistant reply persisted in run_items and streamed to clients on console:main
  const assistantItems = db.all<{ lane: string; kind: string; body_json: string }>(
    "SELECT lane, kind, body_json FROM run_items WHERE kind = 'assistant' ORDER BY id",
  );
  assert.ok(assistantItems.length >= 1, "must record assistant run_item for console:main");
  assert.equal(assistantItems[0]!.lane, CONSOLE_MAIN_LANE);
  assert.ok(streamed.some((x) => x.startsWith("console:main:早安")), "must stream assistant message event");

  // Outbox delivered cleanly through built-in `client` channel (ZERO unrouted rows!)
  const outboxRows = db.all<{ channel: string; status: string; lane: string }>(
    "SELECT channel, status, lane FROM outbox ORDER BY id",
  );
  assert.ok(outboxRows.length >= 1);
  for (const r of outboxRows) {
    assert.equal(r.channel, "client");
    assert.equal(r.status, "sent", `console fallback must never be unrouted, got ${r.status}`);
    assert.equal(r.lane, CONSOLE_MAIN_LANE);
  }
  const clientMsgs = db.all<{ lane: string; text: string }>("SELECT lane, text FROM messages WHERE lane = ?", CONSOLE_MAIN_LANE);
  assert.ok(clientMsgs.length >= 1);
  assert.match(clientMsgs[0]!.text, /早安/);
});
