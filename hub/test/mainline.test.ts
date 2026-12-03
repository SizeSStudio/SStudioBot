// #160: 主线 as a Project — matters opened by hand (POST /api/v1/matters), threads moved between matters
// (PATCH /api/v1/threads/:id matter_id), and auto-tidy putting new matters under an existing mainline first.
// Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Req } from "../../protocol/frames.ts";
import { ambientHome } from "./helpers.ts";
import { ensureAgentHome, ensureConfigRepo } from "../src/config/seed.ts";
import { loadAll } from "../src/config/load.ts";
import { createApi, type DispatchCaller } from "../src/api/index.ts";
import type { Db } from "../src/db/db.ts";
import { addMatterKeys, recordEvent } from "../src/ledgers/events.ts";
import { setLedgerComplete } from "../src/ledgers/model.ts";
import { runTidy } from "../src/ledgers/tidy.ts";
import { authorize } from "../src/link/roles.ts";

const CLIENT_DEV = "c".repeat(64);
const CLIENT: DispatchCaller = { device_id: CLIENT_DEV, role: "client" };
let seqNum = 0;
const opId = () => `op_${randomBytes(8).toString("hex")}`;
const mkReq = (method: Req["method"], path: string, body?: unknown, client_op_id?: string | null): Req => ({
  t: "req", id: ++seqNum, method, path, ...(body !== undefined ? { body } : {}), ...(client_op_id ? { client_op_id } : {}),
});

async function setup(tag: string) {
  const { h, db } = await ambientHome(tag);
  await ensureConfigRepo(h.config);
  loadAll();
  await ensureAgentHome(db, h.agentHome, undefined, "test");
  db.run("INSERT INTO devices(id, role, name, public_key, created_at) VALUES (?, 'client', 'desk', ?, ?)", CLIENT_DEV, Buffer.alloc(32, 3), Date.now());
  const api = createApi({ db, blobs: h.blobs, hubSha: () => "testsha", authorize, pump: { beatMs: 0 } });
  const call = async (m: Req["method"], p: string, b?: unknown) =>
    (await api.dispatch(mkReq(m, p, b, m === "GET" ? null : opId()), CLIENT)) as { status: number; body: any };
  const newMatter = async (b: Record<string, unknown>) => {
    const r = await call("POST", "/api/v1/matters", b);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return Number(r.body.matter.id);
  };
  return { db, call, newMatter };
}

const parentOf = (db: Db, id: number) => db.one<{ parent_id: number | null }>("SELECT parent_id FROM matters WHERE id=?", id)?.parent_id ?? null;

test("POST /api/v1/matters opens a mainline or a 子事 under it (one level, parent's domain) and undo takes it back", async () => {
  const { db, call, newMatter } = await setup("mainline-create");
  const main = await newMatter({ title: "蓝鲸平台项目" });
  assert.equal(parentOf(db, main), null);

  const child = await newMatter({ title: "接口联调", parent_id: main, domain: "personal" });
  assert.equal(parentOf(db, child), main);
  assert.equal(db.one<{ domain: string }>("SELECT domain FROM matters WHERE id=?", child)!.domain, "work", "a 子事 takes its mainline's domain");

  // a 子事's id stands for its mainline: still one level
  const grandchild = await newMatter({ title: "鉴权字段", parent_id: child });
  assert.equal(parentOf(db, grandchild), main);

  const listed = await call("GET", `/api/v1/matters/${main}`);
  assert.deepEqual(listed.body.children.map((m: { id: string }) => Number(m.id)).sort(), [child, grandchild].sort());

  assert.equal((await call("POST", "/api/v1/matters", { title: "x", parent_id: 99999 })).status, 404);
  assert.equal((await call("POST", "/api/v1/matters", { title: "  " })).status, 400);

  // undo the 子事 we just opened: gone again
  const ops = await call("GET", `/api/v1/matters/${grandchild}`);
  const createOp = ops.body.ops.find((o: { kind: string }) => o.kind === "create");
  assert.ok(createOp, "create is logged in matter_ops");
  assert.equal((await call("POST", `/api/v1/matter-ops/${createOp.id}/undo`, {})).status, 200);
  assert.equal(db.one("SELECT 1 FROM matters WHERE id=?", grandchild), undefined);
});

test("PATCH /api/v1/threads/:id matter_id moves a console thread under a matter / mainline and back out", async () => {
  const { db, call, newMatter } = await setup("mainline-thread-patch");
  const main = await newMatter({ title: "秋季发布会" });
  const child = await newMatter({ title: "场地预订", parent_id: main });
  const personal = await newMatter({ title: "看房", domain: "personal" });

  const th = (await call("POST", "/api/v1/threads", { title: "场地报价对比" })).body.thread;
  assert.equal(th.matter_id, null);

  const bound = await call("PATCH", `/api/v1/threads/${th.id}`, { matter_id: child });
  assert.equal(bound.status, 200);
  assert.equal(bound.body.thread.matter_id, child);
  assert.equal(bound.body.thread.mainline_id, main, "the thread now folds under the mainline");
  assert.equal(bound.body.thread.kind, "matter");

  const unbound = await call("PATCH", `/api/v1/threads/${th.id}`, { matter_id: null });
  assert.equal(unbound.status, 200);
  assert.equal(unbound.body.thread.matter_id, null);
  assert.equal(unbound.body.thread.mainline_id, null);
  assert.equal(unbound.body.thread.kind, "general");

  // the domain can't widen: a work thread doesn't go under a personal matter
  const widen = await call("PATCH", `/api/v1/threads/${th.id}`, { matter_id: personal });
  assert.equal(widen.status, 409);
  assert.equal(db.one<{ matter_id: number | null }>("SELECT matter_id FROM threads WHERE id=?", th.id)!.matter_id, null);
  // …a personal thread may go under a work matter
  const pth = (await call("POST", "/api/v1/threads", { title: "私下记一笔", domain: "personal" })).body.thread;
  assert.equal((await call("PATCH", `/api/v1/threads/${pth.id}`, { matter_id: main })).status, 200);

  assert.equal((await call("PATCH", `/api/v1/threads/${th.id}`, { matter_id: 99999 })).status, 404);

  // Feishu mirrors and the main thread stay where they are
  const now = Date.now();
  db.run("INSERT INTO threads(id, lane, kind, domain, title, status, pinned, created_at, last_item_at) VALUES ('th_fs', 'feishu:wb:fake', 'feishu', 'work', '群', 'open', 0, ?, ?)", now, now);
  assert.equal((await call("PATCH", "/api/v1/threads/th_fs", { matter_id: main })).status, 409);
  db.run("INSERT INTO threads(id, lane, kind, domain, title, status, pinned, created_at, last_item_at) VALUES ('th_mainlane', 'console:main', 'general', 'personal', NULL, 'open', 1, ?, ?)", now, now);
  assert.equal((await call("PATCH", "/api/v1/threads/th_mainlane", { matter_id: main })).status, 409);
});

test("auto-tidy (model): a new matter with `parent` goes under that mainline; a parent it wasn't shown or of the other domain is ignored", async () => {
  const { db, newMatter } = await setup("mainline-tidy-model");
  const main = await newMatter({ title: "蓝鲸平台项目" });
  const privateMain = await newMatter({ title: "家里装修", domain: "personal" });
  const now = Date.now();
  const evApi = recordEvent({
    source: "feishu", ref: "om_fake_bj_1", ts: now - 3600_000, kind: "ask", level: "reply",
    summary: "接口联调的鉴权字段请确认", place: "研发联调群", place_id: "oc_fake_dev", actor: "后端同事", domain: "work", topic: "鉴权字段确认",
  });
  const evBudget = recordEvent({
    source: "feishu", ref: "om_fake_bj_2", ts: now - 2 * 3600_000, kind: "decision", level: "decide",
    summary: "新机房采购预算需要拍板", place: "基础设施群", place_id: "oc_fake_infra", actor: "老李", domain: "work", topic: "机房采购预算",
  });

  let shown = "";
  setLedgerComplete(async (o) => {
    shown = String(o.user);
    return {
      new_matters: [
        { title: "鉴权字段确认", domain: "work", events: [evApi], parent: main, why: "蓝鲸项目下的新子事" },
        { title: "机房采购预算拍板", domain: "work", events: [evBudget], parent: privateMain, why: "主线跨了工作和私事" },
      ],
      attach_events: [], thread_links: [], noise_events: [], groups: [], suspects: [],
    };
  });
  try {
    const res = await runTidy({ reason: "manual", windowDays: 14, forceModel: true });
    assert.equal(res.degraded_to_rules, false);
    assert.equal(res.created_matters, 2);
    assert.match(shown, /当前打开的主线/, "the model sees the mainlines first");
    assert.match(shown, new RegExp(`#${main} 蓝鲸平台项目`));

    const mApi = db.one<{ matter_id: number }>("SELECT matter_id FROM events WHERE id=?", evApi)!.matter_id;
    const mBudget = db.one<{ matter_id: number }>("SELECT matter_id FROM events WHERE id=?", evBudget)!.matter_id;
    assert.equal(parentOf(db, mApi), main, "went under the existing mainline");
    assert.equal(parentOf(db, mBudget), null, "a personal mainline can't take a work matter");
  } finally {
    setLedgerComplete(undefined);
  }
});

test("auto-tidy (rules fallback): a matter whose title carries a mainline's key opens as its 子事; unrelated ones stay loose", async () => {
  const { db, newMatter } = await setup("mainline-tidy-rules");
  const main = await newMatter({ title: "蓝鲸平台项目" });
  addMatterKeys(main, ["蓝鲸"]);
  const other = await newMatter({ title: "年会筹备" });
  const now = Date.now();
  const evApi = recordEvent({
    source: "feishu", ref: "om_fake_r_1", ts: now - 3600_000, kind: "ask", level: "reply",
    summary: "蓝鲸接口联调第二轮请确认时间", place: "研发联调群", place_id: "oc_fake_dev", actor: "后端同事", domain: "work", topic: "蓝鲸接口联调",
  });
  const evBudget = recordEvent({
    source: "feishu", ref: "om_fake_r_2", ts: now - 2 * 3600_000, kind: "decision", level: "decide",
    summary: "新机房采购预算需要拍板", place: "基础设施群", place_id: "oc_fake_infra", actor: "老李", domain: "work", topic: "机房采购预算",
  });
  setLedgerComplete(async () => { throw new Error("simulated model outage"); });
  try {
    const res = await runTidy({ reason: "manual", windowDays: 14, forceModel: true });
    assert.equal(res.degraded_to_rules, true);
    assert.equal(res.created_matters, 2);
    const mApi = db.one<{ matter_id: number }>("SELECT matter_id FROM events WHERE id=?", evApi)!.matter_id;
    const mBudget = db.one<{ matter_id: number }>("SELECT matter_id FROM events WHERE id=?", evBudget)!.matter_id;
    assert.notEqual(mApi, main, "not swallowed into the mainline itself: a 子事 of its own");
    assert.equal(parentOf(db, mApi), main);
    assert.equal(parentOf(db, mBudget), null);
    assert.equal(parentOf(db, other), null);
  } finally {
    setLedgerComplete(undefined);
  }
});
