// W5 client logic (读参觉改、它自己): typed actions and their optimistic patches, the write-only secret path, config
// widening outcomes, chunked uploads, Health Connect's "reads nothing while off", dates, privacy of notices, forms,
// graph layout, ref routes, gunzip. Runs against a fake connection (the W5a/W5b hub routes merge separately).
// Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import type { Req, Res } from "../../../protocol/frames.ts";
import type { SelfItem, Suggestion } from "../../../protocol/api/entities.ts";
import type { FormField, FormSpec } from "../../../protocol/api/config-form.ts";
import type { BootstrapRes } from "../../../protocol/api/stream.ts";
import { Store } from "../src/store/store.ts";
import { routeOf, Writes, type WriteConn, type WriteResult } from "../src/conn/writes.ts";
import { makeW5Actions } from "../src/w5/actions.ts";
import { ackFor, groupOutcome, outcomeOf } from "../src/w5/config.ts";
import { b64Source, CHUNK, checkSource, toB64, uploadReport } from "../src/w5/upload.ts";
import { FIRST_DAYS, HealthSync, type DaySummary, type HealthReader } from "../src/w5/healthSync.ts";
import { addDays, clampRange, daysBetween, TIMELINE_MAX_DAYS } from "../src/w5/dates.ts";
import { noticeText, PRIVATE_TEXT, privateRef } from "../src/w5/privacy.ts";
import { display, flatFields, getAt, parseInput, setAt, visible } from "../src/w5/form.ts";
import { layout, segment } from "../src/w5/graph.ts";
import { describe } from "../src/w5/describe.ts";
import { refRoute } from "../src/w5/refs.ts";
import { disagreementCount, disputeOf, sideLabel } from "../src/w5/disagree.ts";
import { gunzipText } from "../src/w5/gunzip.ts";
import { chartPages } from "../src/w5/charts.ts";

type SentReq = { method: Req["method"]; path: string; body?: unknown; client_op_id?: string; resolve: (r: Res) => void; reject: (e: Error) => void };

class FakeConn implements WriteConn {
  live = true;
  sent: SentReq[] = [];
  #subs = new Set<(s: { s: string }) => void>();
  #id = 1;
  request(method: Req["method"], path: string, opts?: { body?: unknown; client_op_id?: string }): Promise<Res> {
    if (!this.live) return Promise.reject(new Error("offline"));
    return new Promise<Res>((resolve, reject) => { this.sent.push({ method, path, body: opts?.body, client_op_id: opts?.client_op_id, resolve, reject }); });
  }
  subscribe(fn: (s: { s: string }) => void): () => void { this.#subs.add(fn); return () => this.#subs.delete(fn); }
  answer(i: number, status: number, body?: unknown, seq?: number): void {
    this.sent[i]!.resolve({ t: "res", id: this.#id++, status, ...(body !== undefined ? { body } : {}), ...(seq !== undefined ? { seq } : {}) });
  }
  drop(): void { this.live = false; for (const s of this.#subs) s({ s: "retry" }); for (const r of this.sent) r.reject(new Error("disconnected")); }
  reconnect(): void { this.live = true; for (const s of this.#subs) s({ s: "live" }); }
}
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const boot = (seq: number): BootstrapRes => ({
  seq, threads: [], runs: [], approvals: [], tasks: [], devices: [], timelines: {}, ease: { on: false, since: null, day: null }, reads: [],
});
const ITEM = (extra: Partial<SelfItem> = {}): SelfItem => ({
  id: "3", kind: "habit", side: "drain", text: "熬夜刷手机", status: "candidate", evidence: ["review:1"], owner_said: false,
  mismatch: [], first_seen: 1, last_seen: 2, updated_at: 2, note: null, ...extra,
});
const SUG: Suggestion = { id: "7", ts: 1, origin: "agent", text: "散步十分钟", why_now: null, opener: null, domain: "work", matter_id: null, refs: [], status: "new", decided_at: null };

function setup() {
  const store = new Store();
  store.bootstrap(boot(10));
  const conn = new FakeConn();
  let n = 0;
  const writes = new Writes({ conn, store, newId: () => `op_w5test_${String(++n).padStart(4, "0")}` });
  const a = makeW5Actions(writes, store, () => 5000);
  return { store, conn, writes, a };
}

// ── routes ─────────────────────────────────────────────────────────────────────────────────────────────────────

test("routeOf knows the W5 routes and their kinds", () => {
  assert.equal(routeOf("POST", "/api/v1/self/items/3/mark")?.kind, "optimistic");
  assert.equal(routeOf("PUT", "/api/v1/secrets/DEMO_KEY")?.kind, "confirmed");
  assert.equal(routeOf("DELETE", "/api/v1/secrets/DEMO_KEY")?.kind, "confirmed");
  assert.equal(routeOf("POST", "/api/v1/groups/g1")?.kind, "confirmed");
  assert.equal(routeOf("POST", "/api/v1/dismissals")?.kind, "optimistic");
});

// ── optimistic patches and rollback ─────────────────────────────────────────────────────────────────────────────

test("markSelfItem shows the new status at once and rolls back when refused", async () => {
  const { store, conn, a } = setup();
  store.current("self_item", ITEM(), 10);
  const p = a.markSelfItem("3", { status: "endorsed" });
  assert.equal((store.get("self_item", "3")?.data as SelfItem).status, "endorsed");
  conn.answer(0, 422, { error: "不行" });
  const r = await p;
  assert.equal(r.ok, false);
  assert.equal((store.get("self_item", "3")?.data as SelfItem).status, "candidate");
});

test("dismiss suggestion: dismissed at once, settles when the stream catches up", async () => {
  const { store, conn, a } = setup();
  store.current("suggestion", SUG, 10);
  const p = a.dismiss("suggestion:7", "不想");
  assert.equal((store.get("suggestion", "7")?.data as Suggestion).status, "dismissed");
  assert.deepEqual(conn.sent[0]!.body, { ref: "suggestion:7", reason: "不想" });
  conn.answer(0, 201, { id: "d1" }, 11);
  store.beat(11);
  assert.equal((await p).ok, true);
});

test("store.forget drops a row after a confirmed delete", () => {
  const { store } = setup();
  store.current("self_item", ITEM(), 10);
  store.forget("self_item", "3");
  assert.equal(store.get("self_item", "3"), undefined);
});

// ── secrets: write-only ─────────────────────────────────────────────────────────────────────────────────────────

test("setSecret is refused offline and never queued", async () => {
  const { conn, writes, a } = setup();
  conn.live = false;
  const r = await a.setSecret("DEMO_KEY", "fictional-value-1");
  assert.equal(r.ok, false);
  assert.equal(r.status, 0);
  assert.equal(conn.sent.length, 0);
  assert.equal(writes.busy("secret:DEMO_KEY"), undefined);
});

test("setSecret: the op forgets the value once the hub answered, refused or not", async () => {
  const { conn, writes, a } = setup();
  const p1 = a.setSecret("DEMO_KEY", "fictional-value-2");
  const id1 = conn.sent[0]!.client_op_id!;
  assert.equal(writes.op(id1)?.body !== null, true);
  conn.answer(0, 400, { error: "bad" });
  await p1;
  const o1 = writes.op(id1);
  assert.ok(!o1 || o1.body === null);
  assert.ok(!JSON.stringify(o1 ?? {}).includes("fictional-value-2"));

  const p2 = a.setSecret("DEMO_KEY", "fictional-value-3");
  const id2 = conn.sent[1]!.client_op_id!;
  conn.answer(1, 200, { name: "DEMO_KEY", set: true, replaced: true }, 11);
  await flush();
  assert.ok(!JSON.stringify(writes.op(id2) ?? {}).includes("fictional-value-3"));
  void p2;
});

test("setSecret dropped before an answer fails immediately, zeroes body, and never resends on reconnect", async () => {
  const { conn, writes, a } = setup();
  const p = a.setSecret("DEMO_KEY", "fictional-value-4");
  const id = conn.sent[0]!.client_op_id!;
  conn.drop();
  const out = await p;
  assert.equal(out.ok, false);
  assert.equal(out.status, 0);
  assert.equal(out.error, "disconnected");
  assert.equal(writes.op(id)?.state, "failed");
  assert.equal(writes.op(id)?.body, null);
  assert.ok(!JSON.stringify(writes.op(id) ?? {}).includes("fictional-value-4"));
  conn.reconnect();
  await flush();
  assert.equal(conn.sent.length, 1);
});

test("clear() (unpairing) leaves no secret body behind", async () => {
  const { conn, writes, a } = setup();
  const p = a.setSecret("DEMO_KEY", "fictional-value-5");
  const id = conn.sent[0]!.client_op_id!;
  writes.clear();
  assert.equal((await p).ok, false);
  assert.equal(writes.op(id), undefined);
});

// ── config widening ─────────────────────────────────────────────────────────────────────────────────────────────

const res = (ok: boolean, status: number, body: unknown): WriteResult =>
  ok ? { ok: true, status, body, op: "x" } : { ok: false, status, error: (body as { error?: string })?.error ?? "", body, op: "x" };

test("outcomeOf: saved, need_ack, stale, invalid, failed", () => {
  assert.equal(outcomeOf(res(true, 200, { hash: "h2" })).kind, "saved");
  assert.deepEqual(outcomeOf(res(false, 409, { error: "放宽", need_ack: ["budget.day", "budget.day"] })), { kind: "need_ack", keys: ["budget.day"], error: "放宽" });
  assert.deepEqual(outcomeOf(res(false, 409, { error: "变了", hash: "h9" })), { kind: "stale", hash: "h9", error: "变了" });
  const inv = outcomeOf(res(false, 422, { error: "没过", errors: [{ path: ["a"], label: "甲", message: "要数" }] }));
  assert.equal(inv.kind, "invalid");
  assert.equal(outcomeOf(res(false, 500, { error: "x" })).kind, "failed");
});

test("ackFor: only the exact set I ticked, never more", () => {
  assert.equal(ackFor(["a", "b"], null), null);
  assert.equal(ackFor([], ["a"]), null);
  assert.deepEqual(ackFor(["b", "a"], ["a", "b"]), ["a", "b"]);
  assert.equal(ackFor(["a", "b", "c"], ["a", "b"]), null);
});

test("groupOutcome: listening more needs a boolean ack", () => {
  assert.deepEqual(groupOutcome(res(false, 409, { error: "放宽", need_ack: [] })), { kind: "need_ack", keys: ["mode"] });
  assert.deepEqual(groupOutcome(res(true, 200, { id: "g1", mode: "always", widened: true })), { kind: "saved", widened: true });
});

test("setGroupMode sends ack:true only when asked", () => {
  const { conn, a } = setup();
  void a.setGroupMode("g1", "always");
  void a.setGroupMode("g1", "always", true);
  assert.deepEqual(conn.sent[0]!.body, { mode: "always" });
  assert.deepEqual(conn.sent[1]!.body, { mode: "always", ack: true });
});

// ── uploads ─────────────────────────────────────────────────────────────────────────────────────────────────────

test("b64Source slices whole-file base64 on chunk boundaries", async () => {
  const bytes = new Uint8Array(CHUNK + 1000).map((_, i) => i % 251);
  const src = b64Source("demo.jpg", "image/jpeg", toB64(bytes));
  assert.equal(src.size, bytes.length);
  const a = await src.readB64(0, CHUNK), b = await src.readB64(CHUNK, CHUNK);
  assert.equal(Buffer.from(a + b, "base64").equals(Buffer.from(bytes)), true);
  assert.equal(toB64(new Uint8Array([1, 2, 3, 4])), Buffer.from([1, 2, 3, 4]).toString("base64"));
});

test("uploadReport: chunks in order, stops at the first refusal", async () => {
  assert.equal(checkSource({ name: "x.exe", mime: "application/x-msdownload", size: 10 }) !== null, true);
  const src = b64Source("demo.png", "image/png", toB64(new Uint8Array(CHUNK * 2 + 3)));
  const offsets: number[] = [];
  const ok = await uploadReport(src, async (r) => { offsets.push(r.offset); return { ok: false, status: 413, error: "太大", op: "x" }; }, undefined, "upload_demo_1");
  assert.equal(ok.ok, false);
  assert.deepEqual(offsets, [0]);
});

// ── Health Connect: off reads nothing ───────────────────────────────────────────────────────────────────────────

function reader() {
  const calls: string[] = [];
  const r: HealthReader = {
    available: true,
    permission: async () => { calls.push("permission"); return true; },
    readDays: async (from: string, to: string): Promise<DaySummary[]> => { calls.push(`read ${from}..${to}`); return [{ date: to, metrics: { steps: 4000 } }]; },
  };
  return { r, calls };
}

test("HealthSync: while the hub says off, nothing is asked or read", async () => {
  const { r, calls } = reader();
  const hs = new HealthSync({ reader: r, hubSync: () => ({ on: false, last_date: null }) as never, setHub: async () => res(false, 500, { error: "x" }), sendDays: async () => res(true, 200, {}), today: () => "2026-03-10" });
  const out = await hs.syncNow();
  assert.equal(out.ok, false);
  assert.deepEqual(calls, []);
  const on = await hs.turnOn();
  assert.equal(on.ok, false);
  assert.deepEqual(calls, []);
});

test("HealthSync: turnOff mid-sync stops before the next send", async () => {
  const { r, calls } = reader();
  let sent = 0;
  let hs: HealthSync;
  const sync = { on: true, last_date: null };
  const slowReader: HealthReader = { ...r, readDays: async (f, t) => { const d = await r.readDays(f, t); await hs.turnOff(); return d; } };
  hs = new HealthSync({ reader: slowReader, hubSync: () => sync as never, setHub: async () => res(true, 200, {}), sendDays: async () => { sent++; return res(true, 200, {}); }, today: () => "2026-03-10" });
  const out = await hs.syncNow();
  assert.equal(out.ok, false);
  assert.equal(sent, 0);
  assert.equal(calls.filter((c) => c.startsWith("read")).length, 1);
  assert.equal(calls[1], `read ${addDays("2026-03-10", -(FIRST_DAYS - 1))}..2026-03-10`);
});

// ── dates, privacy, describe ────────────────────────────────────────────────────────────────────────────────────

test("dates: day arithmetic across month ends and the 93-day clamp", () => {
  assert.equal(addDays("2026-02-28", 1), "2026-03-01");
  assert.equal(daysBetween("2026-03-01", "2026-02-27"), -2);
  assert.deepEqual(clampRange("2026-03-10", "2026-03-01"), { from: "2026-03-01", to: "2026-03-10" });
  const c = clampRange("2025-01-01", "2026-01-01");
  assert.equal(daysBetween(c.from, c.to), TIMELINE_MAX_DAYS - 1);
  assert.equal(c.to, "2026-01-01");
});

test("notices say only 「有一条私人的」 for owner and personal things", () => {
  assert.equal(privateRef("reading:12"), true);
  assert.equal(privateRef("note:9"), true);
  assert.equal(privateRef("event:1"), false);
  assert.deepEqual(noticeText("self_item", {}, "熬夜", "又一次"), { title: PRIVATE_TEXT, body: "" });
  assert.deepEqual(noticeText("suggestion", { domain: "personal" }, "散步", "x"), { title: PRIVATE_TEXT, body: "" });
  assert.deepEqual(noticeText("suggestion", { domain: "work" }, "回信", "x"), { title: "回信", body: "x" });
  assert.deepEqual(noticeText("learned", { visibility: "owner" }, "a", "b").title, PRIVATE_TEXT);
});

test("describe turns free-shaped data into short plain lines", () => {
  assert.deepEqual(describe({ id: 3, title: "并两件事" }), ["#3 并两件事"]);
  assert.deepEqual(describe([{ summary: "甲" }, 2]), ["甲", "2"]);
  assert.equal(describe({ a: "x".repeat(500) })[0]!.length, 200);
  assert.equal(describe(Array.from({ length: 20 }, (_, i) => i), 5).length, 5);
});

test("对不上: a dispute reads as two sides with source and date, defensively, no verdict", () => {
  const d = disputeOf({ a: { ref: "matter:3", date: "2026-11-02" }, b: { ref: "msg:abc", date: null }, note: "两边各有道理" })!;
  assert.equal(sideLabel(d.a!), "matter:3（2026-11-02）");
  assert.deepEqual(d.a!.route, { pathname: "/ban/matter/[id]", params: { id: "3" } });
  assert.equal(sideLabel(d.b!), "msg:abc");
  assert.equal(d.b!.route, null, "a ref with no page stays text");
  assert.equal(d.note, "两边各有道理");
  assert.equal(disputeOf(null), null);
  assert.equal(disputeOf([1, 2]), null);
  assert.equal(disputeOf({ x: 1 }), null);
  const odd = disputeOf({ a: "reading:7", b: { ref: 5 }, note: "<img src=x>" + "长".repeat(400) })!;
  assert.equal(odd.a!.ref, "reading:7");
  assert.equal(odd.b!.ref, "5");
  assert.ok(odd.note!.startsWith("<img src=x>") && odd.note!.length === 300);
  assert.equal(disputeOf({ a: { ref: "" }, b: { date: "2026-01-01" } }), null, "no side, no note: nothing to show");
  assert.equal(disagreementCount(undefined), 0);
  assert.equal(disagreementCount({ self_items: [], held: [], disputes: [] }), 0);
  assert.equal(disagreementCount({ self_items: [1], held: [1, 2], disputes: [1] }), 4);
});

// ── forms ───────────────────────────────────────────────────────────────────────────────────────────────────────

test("form paths, parsing and showIf", () => {
  const v = { a: { b: [1, { c: "x" }] } };
  assert.equal(getAt(v, ["a", "b", 1, "c"]), "x");
  const v2 = setAt(v, ["a", "b", 1, "c"], "y") as typeof v;
  assert.equal(getAt(v2, ["a", "b", 1, "c"]), "y");
  assert.equal(getAt(v, ["a", "b", 1, "c"]), "x", "the original is untouched");
  assert.deepEqual(setAt({ k: 1, j: 2 }, ["k"], undefined), { j: 2 });
  const num: FormField = { key: "n", type: "number", label: "数", integer: true };
  assert.deepEqual(parseInput(num, "3"), { value: 3 });
  assert.ok("error" in parseInput(num, "3.5"));
  assert.deepEqual(parseInput({ key: "t", type: "tags", label: "t" }, "a，b, c"), { value: ["a", "b", "c"] });
  assert.deepEqual(parseInput(num, "  "), { value: undefined });
  assert.equal(display({ key: "t", type: "tags", label: "t" }, ["a", "b"]), "a, b");
  const shown: FormField = { key: "x", type: "text", label: "x", showIf: { key: "mode", in: ["on"] } };
  assert.equal(visible(shown, { mode: "on" }), true);
  assert.equal(visible(shown, {}, [{ key: "mode", type: "select", label: "m", default: "off" }]), false);
  const spec: FormSpec = { sections: [{ title: "甲", fields: [{ key: "g", type: "group", label: "g", fields: [{ key: "y", type: "text", label: "y" }, { key: "z", type: "text", label: "z", advanced: true }] }] }] } as FormSpec;
  assert.deepEqual(flatFields(spec).map((x) => x.path.join(".")), ["g", "g.y"]);
  assert.deepEqual(flatFields(spec, true).map((x) => x.path.join(".")), ["g", "g.y", "g.z"]);
});

// ── graph, refs, gunzip ─────────────────────────────────────────────────────────────────────────────────────────

test("graph layout: focus in the middle, rings by depth, loose nodes outside, stable", () => {
  const nodes = ["p1", "p2", "p3", "p4"].map((id) => ({ id, label: id, kind: "person" })) as never[];
  const edges = [{ a: "p1", b: "p2", weight: 2 }, { a: "p2", b: "p3", weight: 1 }] as never[];
  const l = layout(nodes, edges, "p1", 400);
  const at = (id: string) => l.placed.find((p) => (p.node as { id: string }).id === id)!;
  assert.deepEqual([at("p1").x, at("p1").y, at("p1").depth], [200, 200, 0]);
  assert.equal(at("p2").depth, 1);
  assert.equal(at("p3").depth, 2);
  assert.equal(at("p4").depth, 3);
  assert.equal(l.edges.length, 2);
  assert.deepEqual(layout(nodes, edges, "p1", 400), l);
  const s = segment(0, 0, 10, 0);
  assert.deepEqual([s.width, s.deg], [10, 0]);
});

test("refRoute: every W5 ref has a page", () => {
  assert.deepEqual(refRoute("reading:12"), { pathname: "/can/reading/[id]", params: { id: "12" } });
  assert.deepEqual(refRoute("proposal:4"), { pathname: "/self/proposal/[id]", params: { id: "4" } });
  assert.deepEqual(refRoute("self_item:3"), { pathname: "/du/self-items" });
  assert.deepEqual(refRoute("dismissal:2"), { pathname: "/self/proposals", params: { tab: "dismissed" } });
  assert.equal(refRoute("nope:1"), null);
  assert.equal(refRoute("reading:"), null);
});

test("chartPages: the files under that chart only, its README first", () => {
  const dir = "self/charts/ziwei/v1";
  const pages = [`${dir}/charts/chart.txt`, "self/charts/ziwei/v10/README.md", `${dir}/README.md`, "self/practice.md", `${dir}/birth.json`].map((path) => ({ path }));
  assert.deepEqual(chartPages(pages, dir).map((p) => p.path), [`${dir}/README.md`, `${dir}/birth.json`, `${dir}/charts/chart.txt`]);
});

test("gunzipText: a gzipped request comes back as pretty JSON text", async () => {
  const gz = new Uint8Array(gzipSync(Buffer.from(JSON.stringify({ model: "demo-model", messages: [] }))));
  const t = await gunzipText(gz);
  assert.equal(t, JSON.stringify({ model: "demo-model", messages: [] }, null, 2));
  assert.equal(await gunzipText(new Uint8Array([1, 2, 3])), null);
});
