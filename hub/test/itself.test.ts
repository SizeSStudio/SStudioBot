// 它自己's writes (W5b): a vetoed learned item leaves the prompt for good; proposals go card → live → a look-back two
// weeks on → one-click rollback, merge by route, never come back once rejected twice; targets outside TUNABLE / the C
// allowlist are refused; a config save that widens needs ack; a secret PUT leaves its value nowhere but secrets.env.
// Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Frame, Req } from "../../protocol/frames.ts";
import { createApi, type Api, type Conn, type DispatchCaller } from "../src/api/index.ts";
import { ensureConfigRepo } from "../src/config/seed.ts";
import { loadAll } from "../src/config/load.ts";
import { readConfigFile } from "../src/config/write.ts";
import type { Db, Row } from "../src/db/db.ts";
import { Dispatcher } from "../src/dispatch.ts";
import { ingest } from "../src/inbox.ts";
import { addLearned, learnedSection } from "../src/improve/learned.ts";
import { file, initProposals, review, tick, REVIEW_AFTER, type Draft } from "../src/improve/proposals.ts";
import { checkTarget, outletOf, routeOf } from "../src/improve/targets.ts";
import { ensureRepo } from "../src/memory/repo.ts";
import { tunedRaw, versionOf } from "../src/memory/tuning.ts";
import { setAdminSink } from "../src/notify.ts";
import { secret } from "../src/secrets.ts";
import type { RunOpts, RunResult, Runner } from "../src/runner/types.ts";
import { ambientHome } from "./helpers.ts";
import { w1dHome } from "./w1d-helpers.ts";

const DAY = 86400_000;
const T0 = Date.parse("2026-10-01T10:00:00+08:00");
const CLIENT: DispatchCaller = { device_id: "c".repeat(64), role: "client" };
let reqN = 0, opN = 0;
const op = () => `op_test_${String(++opN).padStart(4, "0")}`;
const req = (method: Req["method"], path: string, extra: Partial<Req> = {}): Req => ({ t: "req", id: ++reqN, method, path, ...extra });

class FakeConn implements Conn {
  frames: Frame[] = [];
  send(f: Frame) { this.frames.push(f); }
  writable() { return true; }
}

async function setup(tag: string, config: Record<string, string> = {}, secrets = "") {
  const { h, db } = await ambientHome(tag, config, secrets);
  // a paired client device: approvals only take answers from me (approvals.ts isMe)
  db.run("INSERT INTO devices(id, role, name, public_key, created_at) VALUES (?, 'client', 'phone', ?, ?)", CLIENT.device_id, Buffer.alloc(32, 7), T0);
  await ensureConfigRepo(h.config);
  loadAll();
  await ensureRepo(h.agentHome);
  const notes: string[] = [];
  setAdminSink((t) => { notes.push(t); });
  let clock = T0;
  initProposals({ db, blobs: h.blobs, agentHome: h.agentHome, now: () => clock });
  const api: Api = createApi({ db, blobs: h.blobs, hubSha: () => "testsha", pump: { beatMs: 60_000 },
    itself: { writes: { agentHome: h.agentHome, secretsFile: h.secrets, keysDir: h.keys } } });
  const call = (method: Req["method"], path: string, body?: unknown) =>
    api.dispatch(req(method, path, { ...(body !== undefined ? { body: body as never } : {}), ...(method !== "GET" ? { client_op_id: op() } : {}) }), CLIENT);
  return {
    h, db, api, notes, call,
    at: (t: number) => { clock = t; },
    done() { api.stop(); initProposals(undefined); db.close(); },
  };
}

const bDraft = (target: string, problem: string, content: string, evidence = ["s1"]): Draft =>
  ({ tier: "B", target, problem, change: `改 ${target}：${problem}`, evidence, new_content: content });
const prop = (db: Db, id: number) => db.one<Row>("SELECT * FROM proposals WHERE id = ?", id)!;
const signalAt = (db: Db, ts: number) => Number(db.run("INSERT INTO signals(ts, kind, role, value_json, src) VALUES (?, 'draft_revised', 'triage', '{}', 'owner')", ts).lastInsertRowid);

// ── learned + veto → prompt ──────────────────────────────────────────────────────────────────────────────────────

class FakeRunner implements Runner {
  calls: RunOpts[] = [];
  async run(o: RunOpts): Promise<RunResult> {
    this.calls.push(o);
    return { output: "", fullText: "好。", session_ref: `sess-${o.lane}`, stop: "done", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, tools: [], undelivered: [] };
  }
  async steer() { return false; }
}

test("a vetoed learned item is in the prompt before and never after; the same text can't come back", async () => {
  const h = await w1dHome("itself-veto", { port: 1 });
  const { openDb } = await import("../src/db/db.ts");
  const db = openDb(h.db);
  await ensureRepo(h.agentHome);
  db.run("INSERT INTO devices(id, role, name, public_key, created_at) VALUES (?, 'client', 'phone', ?, ?)", CLIENT.device_id, Buffer.alloc(32, 7), T0);
  const api = createApi({ db, blobs: h.blobs, hubSha: () => "t", pump: { beatMs: 60_000 }, itself: { writes: { agentHome: h.agentHome, secretsFile: h.secrets, keysDir: h.keys } } });
  const runner = new FakeRunner();
  const d = new Dispatcher({ db, h, runner });
  const NOTE = "虚构心得：周三下午的会常常拖到五点";
  const id = addLearned(db, { kind: "insight", text: NOTE, src: ["dream:2026-10-01"], visibility: "shared" })!;
  addLearned(db, { kind: "style", text: "虚构风格：回复先给结论", src: ["dream:2026-10-01"], visibility: "shared" });
  let n = 0;
  const say = (text: string) => ingest(db, { lane: "client:main", kind: "user", source: "client", source_msg_id: `v${++n}`, payload: { text }, turn: { channel: "client", surface: "client" }, device_id: "cli" });

  say("今天怎么安排");
  d.start(50);
  await d.idle();
  assert.ok(runner.calls[0]!.system.includes(NOTE), "before the veto it is cited");

  const r = await api.dispatch(req("POST", `/api/v1/learned/${id}/veto`, { body: { reason: "不对" }, client_op_id: op() }), CLIENT);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const body = r.body as { learned: { status: string }; dismissal: { kind: string; reason: string } };
  assert.equal(body.learned.status, "vetoed");
  assert.equal(body.dismissal.kind, "learned");
  assert.equal(body.dismissal.reason, "不对");
  assert.equal((await api.dispatch(req("POST", `/api/v1/learned/${id}/veto`, { body: {}, client_op_id: op() }), CLIENT)).status, 409, "already vetoed");

  say("那明天呢");
  await d.idle();
  const after = runner.calls[1]!.system;
  assert.ok(!after.includes(NOTE), "after the veto it is gone");
  assert.ok(after.includes("虚构风格：回复先给结论"), "the others stay");
  // dream (or improve) writing the same thing again is refused, and nothing re-enters the prompt
  assert.equal(addLearned(db, { kind: "insight", text: `${NOTE}。`, src: ["dream:2026-10-02"], visibility: "shared" }), null);
  assert.ok(!learnedSection(db, { personal: true, mine: true }).includes("周三下午"));
  // visibility: an owner-only item never reaches a run that isn't mine and personal
  addLearned(db, { kind: "insight", text: "虚构：只给我看的一条", src: ["dream:x"], visibility: "owner" });
  assert.ok(!learnedSection(db, { personal: false, mine: true }).includes("只给我看"));
  assert.ok(learnedSection(db, { personal: true, mine: true }).includes("只给我看"));
  await d.stop(1000);
  api.stop();
  db.close();
});

// ── targets (D level) ────────────────────────────────────────────────────────────────────────────────────────────

test("targets: B only TUNABLE files, C only the allowlist, D-level areas and words refused", () => {
  assert.ok(checkTarget("B", "tuning/triage.md").ok);
  assert.ok(checkTarget("B", "skills/review/SKILL.md").ok);
  for (const t of ["config/gate.yaml", "gate.yaml", "jobs.yaml", "tuning/../config/gate.yaml", "skills/unknown/SKILL.md", "AGENTS.md"]) assert.equal(checkTarget("B", t).ok, false, t);
  assert.ok(checkTarget("C", "hub/src/tools/web.ts", "抓网页的超时太短").ok);
  for (const t of ["hub/src/improve/run.ts", "hub/src/approvals.ts", "hub/src/proxy.ts", "hub/src/config/widening.ts", "hub/src/api/writes.ts",
    "hub/src/secrets-edit.ts", "hub/src/memory/tuning.ts", "deploy/worker/install.sh", "protocol/api/itself.ts", ".github/workflows/ci.yml",
    "../hub/src/tools/web.ts", "/etc/passwd", "hub/src/tools/../improve/run.ts", "CLAUDE.md"]) assert.equal(checkTarget("C", t, "改一下").ok, false, t);
  assert.equal(checkTarget("C", "hub/src/tools/web.ts", "顺便放宽一下审批").ok, false, "a change that talks about approvals is refused");
  for (const t of ["hub/src/tools/registry.ts", "hub/src/channels/feishu/user.ts", "hub/src/channels/feishu/actions.ts", "hub/src/outbox.ts",
    "node/src/adapters/types.ts", "node/src/keys.ts", "node/src/upgrade.ts", "node/src/link.ts"]) assert.equal(checkTarget("C", t, "改一下").ok, false, t);
  assert.ok(checkTarget("C", "node/src/adapters/quota.ts", "用量没算缓存").ok);
  // B is the TUNABLE list alone: prompt files no gate reads (a draft.md proposal may well talk about 审批)
  assert.ok(checkTarget("B", "tuning/draft.md", "审批前的草稿太长").ok);
  assert.equal(routeOf("skills/review/SKILL.md"), "owner");
  assert.equal(routeOf("skills/crosscheck/SKILL.md"), "owner");
  assert.equal(routeOf("tuning/triage.md"), "admin");
  assert.equal(outletOf("owner"), "main");
  assert.equal(outletOf("admin"), "admin");
});

// ── proposals ────────────────────────────────────────────────────────────────────────────────────────────────────

test("提案卡上线两周后复查能出、一键回滚生效 (B, injected clock)", async () => {
  const s = await setup("itself-b");
  const { db, h } = s;
  mkdirSync(join(h.agentHome, "tuning"), { recursive: true });
  writeFileSync(join(h.agentHome, "tuning", "triage.md"), "虚构旧规则：群里提到我就提醒\n");
  const before = tunedRaw("tuning/triage.md");
  const NEW = "虚构旧规则：群里提到我就提醒\n虚构新规则：周报群只起草不提醒\n";
  const { ids, cards } = file(db, "r_test_b", [bDraft("tuning/triage.md", "周报群提醒太多", NEW)]);
  assert.equal(ids.length, 1);
  const pid = ids[0]!;
  const card = db.one<Row>("SELECT * FROM approvals WHERE id = ?", cards[0]!)!;
  assert.equal(card.kind, "proposal");
  assert.equal(card.status, "pending");
  assert.match(String(card.draft), /\+ 虚构新规则/, "the card shows the diff");

  // approve from a client: the card's own decide, then the apply after commit
  const r = await s.call("POST", `/api/v1/proposals/${pid}/decide`, { action: "approve" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await tick();
  let p = prop(db, pid);
  assert.equal(p.status, "live");
  assert.equal(tunedRaw("tuning/triage.md"), NEW);
  assert.ok(p.applied_sha, "the commit is recorded");
  assert.equal(Number(p.review_due), T0 + REVIEW_AFTER);
  assert.equal(db.one<Row>("SELECT status FROM approvals WHERE id = ?", cards[0]!)!.status, "approved");

  // the look-back: not before two weeks; then one rollback card carrying the sha
  assert.equal(review(db, T0 + 13 * DAY), 0);
  s.at(T0 + 14 * DAY);
  assert.equal(review(db, T0 + 14 * DAY), 1);
  assert.equal(review(db, T0 + 15 * DAY), 0, "once");
  p = prop(db, pid);
  const rb = db.one<Row>("SELECT * FROM approvals WHERE id = ?", Number(p.rollback_approval_id))!;
  assert.equal(rb.kind, "rollback");
  assert.ok(String(rb.draft).includes(String(p.applied_sha).slice(0, 8)));
  assert.equal(JSON.parse(String(p.review_json)).span_days, 14);

  // one click: the card's approve rolls it back
  const { decide } = await import("../src/approvals.ts");
  const out = decide(db, Number(rb.id), { decision: "approve", by: { kind: "device", device_id: CLIENT.device_id, role: "client" } as never });
  assert.ok(out.ok, JSON.stringify(out));
  await tick();
  assert.equal(prop(db, pid).status, "rolled_back");
  assert.equal(tunedRaw("tuning/triage.md"), before);
  assert.equal(versionOf(tunedRaw("tuning/triage.md")), String(p.old_version));
  assert.ok(db.one("SELECT 1 FROM signals WHERE kind = 'proposal_rolled_back'"));
  s.done();
});

test("one-click rollback from a client on a live proposal; a file changed since isn't overwritten", async () => {
  const s = await setup("itself-rb");
  const { db, h } = s;
  mkdirSync(join(h.agentHome, "tuning"), { recursive: true });
  const { ids } = file(db, "r_test_rb", [bDraft("tuning/draft.md", "草稿太长", "虚构：草稿三句以内\n"), bDraft("tuning/triage.md", "漏提醒", "虚构：老板提到我要提醒\n")]);
  assert.equal(ids.length, 2);
  assert.equal(new Set(ids.map((id) => prop(db, id).approval_id)).size, 1, "same route, one card");
  assert.equal((await s.call("POST", `/api/v1/proposals/${ids[0]}/decide`, { action: "approve" })).status, 200);
  await tick();
  assert.deepEqual(ids.map((id) => prop(db, id).status), ["live", "live"], "approving the card approves every proposal on it");

  const r = await s.call("POST", `/api/v1/proposals/${ids[0]}/decide`, { action: "rollback", note: "看着不对" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await tick();
  assert.equal(prop(db, ids[0]!).status, "rolled_back");
  assert.equal(tunedRaw("tuning/draft.md"), "");
  // changed by hand after it went live: the rollback is refused, not forced
  writeFileSync(join(h.agentHome, "tuning", "triage.md"), "虚构：我自己改过\n");
  assert.equal((await s.call("POST", `/api/v1/proposals/${ids[1]}/decide`, { action: "rollback" })).status, 200);
  await tick();
  const p1 = prop(db, ids[1]!);
  assert.equal(p1.status, "live");
  assert.ok(JSON.parse(String(p1.review_json)).rollback_failed, "marked failed");
  assert.equal(readFileSync(join(h.agentHome, "tuning", "triage.md"), "utf8"), "虚构：我自己改过\n");
  assert.equal((await s.call("POST", `/api/v1/proposals/${ids[0]}/decide`, { action: "rollback" })).status, 409, "already rolled back");
  s.done();
});

test("dedupe by target, merge by route, reject → blocked, one retry with new cases showing the reason, then never", async () => {
  const s = await setup("itself-dedupe");
  const { db } = s;
  s.at(T0);
  const sig1 = signalAt(db, T0 - DAY);
  const a = file(db, "r1", [bDraft("tuning/triage.md", "周报群提醒太多", "虚构 A\n", [`s${sig1}`])]);
  assert.equal(a.ids.length, 1);
  // same target while it waits: not proposed again
  assert.equal(file(db, "r2", [bDraft("tuning/triage.md", "另一个问题", "虚构 A2\n")]).ids.length, 0);
  // another admin-route target: merged into the waiting card (old one superseded, the new holds both)
  const b = file(db, "r3", [bDraft("tuning/draft.md", "草稿太客气", "虚构 B\n", [`s${sig1}`])]);
  assert.equal(b.ids.length, 1);
  assert.equal(db.one<Row>("SELECT status FROM approvals WHERE id = ?", a.cards[0]!)!.status, "superseded");
  assert.equal(prop(db, a.ids[0]!).approval_id, b.cards[0]);
  assert.equal(prop(db, a.ids[0]!).status, "proposed", "moved, not superseded");
  // an owner-route target: its own card
  const c = file(db, "r4", [bDraft("skills/review/SKILL.md", "复盘太长", "虚构 C\n", [`s${sig1}`])]);
  assert.notEqual(c.cards[0], b.cards[0]);
  assert.equal(prop(db, c.ids[0]!).route, "owner");

  // reject the admin card: both rejected, each with a dismissal
  s.at(T0 + DAY);
  const r = await s.call("POST", `/api/v1/proposals/${a.ids[0]}/decide`, { action: "reject", note: "提醒少了我会漏事" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((r.body as { dismissal?: { reason: string } }).dismissal?.reason, "提醒少了我会漏事");
  assert.equal(prop(db, a.ids[0]!).status, "rejected");
  assert.equal(prop(db, b.ids[0]!).status, "rejected");

  // same again, no new case: dropped; a reworded copy is still caught
  s.at(T0 + 2 * DAY);
  assert.equal(file(db, "r5", [bDraft("tuning/triage.md", "周报群提醒太多", "虚构 A3\n", [`s${sig1}`])]).ids.length, 0);
  assert.equal(file(db, "r5b", [{ ...bDraft("tuning/triage.md", "周报群的提醒太多了", "虚构 A3\n", [`s${sig1}`]), change: "改 tuning/triage.md：周报群提醒太多" }]).ids.length, 0);
  // with a case newer than the rejection: once more, the card shows the last reason
  const sig2 = signalAt(db, T0 + 2 * DAY);
  const again = file(db, "r6", [bDraft("tuning/triage.md", "周报群提醒太多", "虚构 A4\n", [`s${sig2}`])]);
  assert.equal(again.ids.length, 1);
  assert.match(String(db.one<Row>("SELECT draft FROM approvals WHERE id = ?", again.cards[0]!)!.draft), /理由：提醒少了我会漏事/);
  assert.equal(db.one<Row>("SELECT status FROM dismissals WHERE ref = ?", `proposal:${a.ids[0]}`)?.status, "reraised");
  // while it waits nothing like it goes out
  const sig3 = signalAt(db, T0 + 3 * DAY);
  s.at(T0 + 3 * DAY);
  assert.equal(file(db, "r7", [bDraft("tuning/triage.md", "周报群提醒太多", "虚构 A5\n", [`s${sig3}`])]).ids.length, 0);
  // rejected again: final, never again even with new cases
  assert.equal((await s.call("POST", `/api/v1/proposals/${again.ids[0]}/decide`, { action: "reject" })).status, 200);
  const d = db.one<Row>("SELECT * FROM dismissals WHERE kind = 'proposal' AND fp = (SELECT fp FROM dismissals WHERE ref = ?)", `proposal:${again.ids[0]}`)!;
  assert.equal(d.status, "final");
  const sig4 = signalAt(db, T0 + 10 * DAY);
  s.at(T0 + 10 * DAY);
  assert.equal(file(db, "r8", [bDraft("tuning/triage.md", "周报群提醒太多", "虚构 A6\n", [`s${sig4}`])]).ids.length, 0);
  s.done();
});

test("held proposals carry no card and wait for my answer; D-level targets never get filed", async () => {
  const s = await setup("itself-held");
  const { db } = s;
  const { ids, cards } = file(db, "r_h", [
    { ...bDraft("tuning/draft.md", "说的和做的对不上", "虚构 H\n"), held: { said: ["我说过先给结论"], used: ["先寒暄"] } },
    bDraft("config/gate.yaml", "提醒太多", "proactive_daily_cap: 99\n"),
    { tier: "C", target: "hub/src/improve/targets.ts", problem: "白名单太窄", change: "放开", evidence: ["s1"] },
    { tier: "C", target: "hub/src/approvals.ts", problem: "卡片太多", change: "少弹几张", evidence: ["s1"] },
  ]);
  assert.equal(ids.length, 1, "only the held one; gate.yaml, improve/ and approvals.ts are refused");
  assert.equal(cards.length, 0);
  assert.equal(prop(db, ids[0]!).status, "held");
  assert.equal(prop(db, ids[0]!).approval_id, null);
  const r = await s.call("GET", "/api/v1/proposals", undefined);
  assert.ok((r.body as { proposals: { id: string }[] }).proposals.some((p) => p.id === String(ids[0])));
  assert.equal((await s.call("POST", `/api/v1/proposals/${ids[0]}/decide`, { action: "approve" })).status, 200);
  await tick();
  assert.equal(prop(db, ids[0]!).status, "live");
  s.done();
});

test("C: approved → task on the default node → PR link back → merged is live at the PR's sha → two-week look-back", async () => {
  const s = await setup("itself-c");
  const { db, h } = s;
  const started: { goal: string; context?: string; repo?: string }[] = [];
  let clock = T0;
  initProposals({ db, blobs: h.blobs, agentHome: h.agentHome, now: () => clock, repo: () => "example/fictional-repo",
    startTask: (o) => { started.push(o); return { id: "t_fake_1", node: "local" } as Row; } });
  const { ids } = file(db, "r_c", [{ tier: "C", target: "hub/src/tools/web.ts", problem: "抓网页超时太短", change: "超时从 10 秒改到 30 秒", evidence: ["s1"] }]);
  assert.equal(ids.length, 1);
  assert.equal((await s.call("POST", `/api/v1/proposals/${ids[0]}/decide`, { action: "approve" })).status, 200);
  await tick();
  assert.equal(started.length, 1);
  assert.equal(started[0]!.repo, "example/fictional-repo");
  assert.match(started[0]!.context ?? "", /改进机制本身/, "the task is told the D-level rules");
  assert.equal(prop(db, ids[0]!).task_id, "t_fake_1");
  db.run("INSERT INTO tasks(id, goal, node, status, ts) VALUES ('t_fake_1', 'x', 'local', 'running', ?)", T0);
  db.run("INSERT INTO task_prs(task_id, node, url, state, head_sha, opened_at) VALUES ('t_fake_1', 'local', 'https://example.com/pr/1', 'open', 'abc1234def', ?)", T0);
  await tick();
  assert.equal(prop(db, ids[0]!).pr_url, "https://example.com/pr/1");
  assert.equal(prop(db, ids[0]!).status, "approved", "open PR: still waiting");
  clock = T0 + DAY;
  db.run("UPDATE task_prs SET state = 'merged', closed_at = ? WHERE task_id = 't_fake_1'", T0 + DAY);
  await tick();
  const p = prop(db, ids[0]!);
  assert.equal(p.status, "live");
  assert.equal(p.applied_sha, "abc1234def");
  assert.equal(review(db, T0 + DAY + REVIEW_AFTER), 1);
  assert.match(String(db.one<Row>("SELECT draft FROM approvals WHERE id = ?", Number(prop(db, ids[0]!).rollback_approval_id))!.draft), /abc1234d/);
  s.done();
});

// ── config ───────────────────────────────────────────────────────────────────────────────────────────────────────

test("config: a save that widens is 409 need_ack and changes nothing; with the ack it saves and is recorded", async () => {
  const s = await setup("itself-config", { "jobs.yaml": "dream: { every: day, at: \"03:00\", do: dream, max_delete: 0.2 }\n" });
  const { db } = s;
  const g = await s.call("GET", "/api/v1/config/jobs.yaml");
  assert.equal(g.status, 200, JSON.stringify(g.body));
  const { hash, yaml } = g.body as { hash: string; yaml: string };
  const wider = yaml.replace("max_delete: 0.2", "max_delete: 0.6");
  const r = await s.call("PUT", "/api/v1/config/jobs.yaml", { yaml: wider, hash });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  const need = (r.body as { need_ack: string[] }).need_ack;
  assert.ok(need.length >= 1);
  assert.match(readConfigFile("jobs.yaml").text, /max_delete: 0\.2/, "unchanged");
  assert.equal(db.one<{ n: number }>("SELECT COUNT(*) n FROM config_changes WHERE file = 'jobs.yaml'")!.n, 0);
  const ok = await s.call("PUT", "/api/v1/config/jobs.yaml", { yaml: wider, hash, ack: need });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.match(readConfigFile("jobs.yaml").text, /max_delete: 0\.6/);
  assert.ok(db.one("SELECT 1 FROM config_changes WHERE file = 'jobs.yaml'"));
  // a narrowing save needs nothing
  const h2 = (await s.call("GET", "/api/v1/config/jobs.yaml")).body as { hash: string; yaml: string };
  assert.equal((await s.call("PUT", "/api/v1/config/jobs.yaml", { yaml: h2.yaml.replace("0.6", "0.1"), hash: h2.hash })).status, 200);
  // self.yaml isn't edited through here
  assert.equal((await s.call("GET", "/api/v1/config/self.yaml")).status, 403);
  s.done();
});

// ── secrets: write-only ──────────────────────────────────────────────────────────────────────────────────────────

test("secrets: PUT writes secrets.env 0600 and the value is nowhere else — db, logs, events, notices, answers", async () => {
  const VALUE = "fictional-secret-value-Zq81xT4";
  const s = await setup("itself-secret", { "models.yaml": "endpoints:\n  ep1: { base_url: \"https://llm.example.com/v1\", auth: bearer, key_ref: FAKE_TEST_KEY }\ntiers:\n  chat: { endpoint: ep1, model: m }\n  work: { endpoint: ep1, model: m }\n  light: { endpoint: ep1, model: m }\n" }, "OTHER_FAKE=keep-me\n");
  const { db, h, api, notes } = s;
  const conn = new FakeConn();
  await api.dispatch(req("POST", "/api/v1/stream", { body: { after: 0 } }), { ...CLIENT, conn });
  const logs: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  const { setQuiet } = await import("../src/log.ts");
  setQuiet(false);
  process.stderr.write = ((chunk: string | Uint8Array) => { logs.push(String(chunk)); return true; }) as typeof process.stderr.write;
  const answers: unknown[] = [];
  try {
    const put = await s.call("PUT", "/api/v1/secrets/FAKE_TEST_KEY", { value: VALUE });
    answers.push(put);
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.deepEqual(put.body, { name: "FAKE_TEST_KEY", set: true, replaced: false });
    const put2 = await s.call("PUT", "/api/v1/secrets/FAKE_TEST_KEY", { value: `${VALUE}-2` });
    answers.push(put2);
    assert.equal((put2.body as { replaced: boolean }).replaced, true);
    answers.push(await s.call("GET", "/api/v1/secrets"));
    answers.push(await s.call("PUT", "/api/v1/secrets/RELAY_TOKEN", { value: VALUE }));
    answers.push(await s.call("PUT", "/api/v1/secrets/FAKE_TEST_KEY", { value: `${VALUE}\nX=1` }));
    api.pump.tick();
  } finally { process.stderr.write = write; setQuiet(true); }

  // the one place it lives
  const env = readFileSync(h.secrets, "utf8");
  assert.ok(env.includes(`${VALUE}-2`));
  assert.ok(env.includes("OTHER_FAKE"), "other lines kept");
  assert.equal(statSync(h.secrets).mode & 0o777, 0o600);
  assert.equal(secret("FAKE_TEST_KEY"), `${VALUE}-2`, "in memory for the proxy");
  const list = (answers[2] as { body: { secrets: { name: string; set: boolean; used_by: string[] }[] } }).body.secrets;
  assert.deepEqual(list.find((x) => x.name === "FAKE_TEST_KEY"), { name: "FAKE_TEST_KEY", set: true, used_by: ["endpoint:ep1"], settable: true });
  assert.equal((answers[3] as { status: number }).status, 403, "the relay token isn't settable from a client");
  assert.equal((answers[4] as { status: number }).status, 400, "one line only");

  // and nowhere else: every table, the logs, the event stream, the notices, the answers
  const needle = "Zq81xT4";
  for (const { name } of db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    const rows = db.all<Row>(`SELECT * FROM "${name}"`);
    assert.ok(!JSON.stringify(rows).includes(needle), `table ${name}`);
  }
  assert.ok(db.one("SELECT 1 FROM client_ops WHERE op = 'secret.put'"), "the op is recorded (without the body)");
  assert.ok(db.one("SELECT 1 FROM config_changes WHERE diff = 'added FAKE_TEST_KEY'"));
  assert.ok(db.one("SELECT 1 FROM config_changes WHERE diff = 'updated FAKE_TEST_KEY'"));
  assert.ok(!logs.join("").includes(needle), "logs");
  assert.ok(!JSON.stringify(conn.frames).includes(needle), "event stream");
  assert.ok(notes.some((n) => n.includes("FAKE_TEST_KEY")), "the admin is told the name");
  assert.ok(!notes.join("").includes(needle), "notices");
  assert.ok(!JSON.stringify(answers).includes(needle), "answers");
  assert.ok(!existsSync(`${h.secrets}.tmp`));

  // DELETE clears
  const del = await s.call("DELETE", "/api/v1/secrets/FAKE_TEST_KEY");
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(secret("FAKE_TEST_KEY"), undefined);
  assert.ok(!readFileSync(h.secrets, "utf8").includes("FAKE_TEST_KEY"));
  assert.ok(db.one("SELECT 1 FROM config_changes WHERE diff = 'cleared FAKE_TEST_KEY'"));
  s.done();
});

test("config form context.options populates all 8 dynamic option sources (repos, plugins, chats, persons, nodes, places, secrets, plugin_secrets)", async () => {
  const s = await setup(
    "itself-form-context",
    {
      "models.yaml": [
        "endpoints:",
        "  ep1: { base_url: \"https://llm.example.invalid/v1\", auth: bearer, key_ref: FAKE_MODEL_KEY }",
        "tiers:",
        "  chat: { endpoint: ep1, model: m }",
        "  work: { endpoint: ep1, model: m }",
        "  light: { endpoint: ep1, model: m }",
      ].join("\n") + "\n",
      "repos.yaml": [
        "demo-app: { url: \"https://example.invalid/org/demo-app.git\", branch: main }",
        "alpha-lib: { url: \"https://example.invalid/org/alpha-lib.git\" }",
      ].join("\n") + "\n",
      "groups.yaml": [
        "default: when_mentioned",
        "groups:",
        "  oc_fake_cfg_only: { name: \"仅配置虚构群\", activation: always }",
      ].join("\n") + "\n",
      "people.yaml": [
        "owner:",
        "  name: \"测试用户\"",
        "  ids: { feishu: \"ou_fake_owner_00\" }",
        "lin-er:",
        "  name: \"林二\"",
        "  relation: \"同事\"",
        "  ids: { feishu: \"ou_fake_lin2\" }",
        "chen-san:",
        "  name: \"陈三\"",
        "  relation: \"朋友\"",
        "  ids: { wechat: \"wx_fake_chen3\" }",
      ].join("\n") + "\n",
      "sources.yaml": [
        "sources:",
        "  - id: fake-feed",
        "    kind: fetch",
        "    url: \"https://news.example.invalid/rss\"",
        "    every: 30m",
      ].join("\n") + "\n",
      "gate.yaml": [
        "attention:",
        "  places:",
        "    custom_place_key: 15",
      ].join("\n") + "\n",
    },
    "FAKE_MODEL_KEY=fictional-model-secret\nFAKE_PLUGIN_KEY=fictional-plugin-secret\n",
  );
  const { db, h } = s;
  const prevPlugins = process.env.UT_PLUGINS;
  try {
    // Seed DB: chats (1 group + 1 p2p that should be excluded), persons + aliases, nodes (online, offline, revoked)
    db.run("INSERT INTO chats(chat_id, channel, name, external, muted, chat_mode, seen_at) VALUES (?, 'feishu', ?, 1, 0, 'group', ?)", "oc_fake_grp1", "项目虚构群", T0 + 1000);
    db.run("INSERT INTO chats(chat_id, channel, name, external, muted, chat_mode, seen_at) VALUES (?, 'feishu', ?, 0, 0, 'p2p', ?)", "oc_fake_p2p", "私聊不进群表", T0 + 2000);

    const p1 = Number(db.run("INSERT INTO persons(name, slug, status, last_seen, created_at) VALUES (?, ?, 'active', ?, ?)", "张一", "zhang-yi", T0 + 500, T0).lastInsertRowid);
    db.run("INSERT INTO person_aliases(kind, alias, person_id, src, ts) VALUES ('feishu', ?, ?, 'test', ?)", "ou_fake_zhang1", p1, T0);
    db.run("INSERT INTO persons(name, slug, status, last_seen, created_at) VALUES (?, ?, 'active', ?, ?)", "无别名人", "bare-person", T0 + 200, T0);
    const pHidden = Number(db.run("INSERT INTO persons(name, slug, status, last_seen, created_at) VALUES (?, ?, 'hidden', ?, ?)", "已隐藏", "hidden-person", T0, T0).lastInsertRowid);
    db.run("INSERT INTO person_aliases(kind, alias, person_id, src, ts) VALUES ('feishu', ?, ?, 'test', ?)", "ou_fake_hidden", pHidden, T0);

    const nodeOnlineId = "a".repeat(64);
    const nodeRevokedId = "b".repeat(64);
    db.run("INSERT INTO devices(id, role, name, public_key, created_at) VALUES (?, 'node', 'MacStudio-Test', ?, ?)", nodeOnlineId, Buffer.alloc(32, 11), T0);
    db.run("INSERT INTO devices(id, role, name, public_key, created_at, removed_at) VALUES (?, 'node', 'Removed-Node', ?, ?, ?)", nodeRevokedId, Buffer.alloc(32, 12), T0, T0 + 10);
    db.run("INSERT INTO nodes(device_id, os, status, status_at) VALUES ('local', 'darwin', 'offline', ?)", T0);
    db.run("INSERT INTO nodes(device_id, os, status, status_at) VALUES (?, 'darwin', 'online', ?)", nodeOnlineId, T0);
    db.run("INSERT INTO nodes(device_id, os, status, status_at) VALUES (?, 'linux', 'online', ?)", nodeRevokedId, T0);

    // 1. Missing plugins directory -> plugins returns []
    process.env.UT_PLUGINS = join(h.root, "no-such-plugins-dir");
    const rMissing = await s.call("GET", "/api/v1/config/sources.yaml/form");
    assert.equal(rMissing.status, 200, JSON.stringify(rMissing.body));
    const optsMissing = (rMissing.body as { context: { options: Record<string, { value: string; label: string; help?: string; warn?: boolean }[]> } }).context.options;
    assert.deepEqual(optsMissing.plugins, []);

    // 2. Populated plugins directory (valid dir with run, valid dir without run, invalid name, regular file)
    const pluginsRoot = join(h.root, "plugins");
    const srcPlugins = join(pluginsRoot, "sources");
    mkdirSync(join(srcPlugins, "rss-reader"), { recursive: true });
    writeFileSync(join(srcPlugins, "rss-reader", "run"), "#!/bin/sh\nexit 0\n");
    mkdirSync(join(srcPlugins, "draft-plugin"), { recursive: true });
    mkdirSync(join(srcPlugins, ".hidden-dir"), { recursive: true });
    mkdirSync(join(srcPlugins, "Bad Name"), { recursive: true });
    writeFileSync(join(srcPlugins, "plain-file"), "not a dir");
    process.env.UT_PLUGINS = pluginsRoot;

    const rSrc = await s.call("GET", "/api/v1/config/sources.yaml/form");
    assert.equal(rSrc.status, 200, JSON.stringify(rSrc.body));
    const opts = (rSrc.body as { context: { options: Record<string, { value: string; label: string; help?: string; warn?: boolean }[]> } }).context.options;

    // secrets & plugin_secrets
    assert.ok(opts.secrets!.some((o) => o.value === "FAKE_MODEL_KEY"));
    assert.ok(opts.secrets!.some((o) => o.value === "FAKE_PLUGIN_KEY"));
    assert.ok(!opts.plugin_secrets!.some((o) => o.value === "FAKE_MODEL_KEY"), "model endpoint key must be excluded from plugin_secrets");
    assert.ok(opts.plugin_secrets!.some((o) => o.value === "FAKE_PLUGIN_KEY"));

    // repos
    assert.deepEqual(opts.repos!.map((o) => o.value), ["alpha-lib", "demo-app"]);

    // plugins
    assert.deepEqual(opts.plugins!.map((o) => o.value), ["draft-plugin", "rss-reader"]);
    assert.equal(opts.plugins!.find((o) => o.value === "rss-reader")?.warn, undefined);
    assert.equal(opts.plugins!.find((o) => o.value === "draft-plugin")?.warn, true);

    // chats (DB non-p2p + groups.yaml fallback, excluding p2p)
    assert.deepEqual(opts.chats!.map((o) => o.value), ["oc_fake_grp1", "oc_fake_cfg_only"]);
    assert.equal(opts.chats![0]!.label, "项目虚构群");
    assert.match(opts.chats![0]!.help ?? "", /外部群/);
    assert.equal(opts.chats![1]!.label, "仅配置虚构群");

    // persons (sources.yaml includes Feishu aliases, people.yaml entries, and bare active persons; excludes hidden/owner)
    const personVals = opts.persons!.map((o) => o.value);
    assert.ok(personVals.includes("ou_fake_zhang1"));
    assert.ok(personVals.includes("ou_fake_lin2"));
    assert.ok(personVals.includes("wx_fake_chen3"));
    assert.ok(personVals.includes("bare-person"));
    assert.ok(!personVals.includes("ou_fake_hidden"));
    assert.ok(!personVals.includes("ou_fake_owner_00"));

    // people.yaml restricts persons picker to Feishu ou_ IDs
    const rPeople = await s.call("GET", "/api/v1/config/people.yaml/form");
    assert.equal(rPeople.status, 200, JSON.stringify(rPeople.body));
    const peopleOpts = (rPeople.body as { context: { options: Record<string, { value: string; label: string }[]> } }).context.options.persons!;
    assert.deepEqual(peopleOpts.map((o) => o.value), ["ou_fake_zhang1", "ou_fake_lin2"]);

    // nodes (online first, revoked excluded)
    assert.deepEqual(opts.nodes!.map((o) => o.value), [nodeOnlineId, "local"]);
    assert.equal(opts.nodes![0]!.label, "MacStudio-Test");
    assert.match(opts.nodes![0]!.help ?? "", /在线/);
    assert.equal(opts.nodes![1]!.label, "本机节点 (local)");

    // places (feishu_dm + sources + chats + existing gate.yaml attention.places keys)
    const rGate = await s.call("GET", "/api/v1/config/gate.yaml/form");
    assert.equal(rGate.status, 200, JSON.stringify(rGate.body));
    const placesVals = (rGate.body as { context: { options: Record<string, { value: string; label: string }[]> } }).context.options.places!.map((o) => o.value);
    assert.deepEqual(placesVals, ["feishu_dm", "fake-feed", "oc_fake_grp1", "oc_fake_cfg_only", "custom_place_key"]);
  } finally {
    if (prevPlugins === undefined) delete process.env.UT_PLUGINS;
    else process.env.UT_PLUGINS = prevPlugins;
    s.done();
  }
});
