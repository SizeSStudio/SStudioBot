// W5 contract (读参觉改、它自己): registration, boundaries, privacy, and that no secret value can come back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { ENTITY_NAMES, Proposal, Reading, SelfItem, W5_ENTITY_DATA, W5_ENTITY_NAMES } from "../api/entities.ts";
import * as ledgers from "../api/ledgers.ts";
import * as itself from "../api/itself.ts";
import { Conflict, NO_BODY_DIGEST, WRITES } from "../api/write.ts";
import { SCHEMAS } from "../schemas.ts";

// fictional rows
const proposal = {
  id: "41", ts: 1_700_000_000_000, tier: "B", target: "skills/review/SKILL.md", route: "owner", problem: "周复盘问得太多",
  hypothesis: "少问两句", change: "删掉第三问", evidence: ["a12", "c3"], held: null, old_ref: null, new_ref: null,
  old_version: "r7", new_version: null, replay: null, status: "held", approval_id: null, decide_note: null, task_id: null,
  pr_url: null, applied_at: null, applied_sha: null, review_due: null, review: null, rollback_approval_id: null, rollback_of: null,
};
const selfItem = {
  id: "9", kind: "habit", side: "drain", text: "夜里刷手机到一点", status: "candidate", evidence: ["msg:om_fake1", "review:3"],
  owner_said: false, mismatch: [], first_seen: 1, last_seen: 2, updated_at: 2, note: null,
};
const reading = {
  id: "12", ts: 1, lens: "liuyao", method: "time", profile_version: null, question: "这周的事顺不顺", horizon: "week",
  period: "2030-W02", matter_id: null, outlook_id: null, reading: "先难后易", notice: ["周三少说"],
  claims: [{ claim: "周三有阻", revisit_at: "2030-01-09", look_for: "会议改期" }], chart_ref: null, frozen_hash: "ab",
  status: "done", error: null, requested_by: "job", done_at: 2, revisits: [],
};

test("W5 entities are registered for protocol-check, and kept apart from the streamed ones for now", () => {
  for (const e of W5_ENTITY_NAMES) assert.equal(SCHEMAS[`entity.${e}`], W5_ENTITY_DATA[e], e);
  // 04 §10.1 names
  assert.deepEqual([...W5_ENTITY_NAMES].sort(), ["body", "config", "crosscheck", "event", "learned", "matter", "matter_op", "note",
    "outlook", "proposal", "reading", "review", "self_item", "suggestion", "tidy", "timer"]);
  // W5b moved these three in with their hub views; the rest wait for theirs
  const moved = ["config", "learned", "proposal"];
  for (const e of W5_ENTITY_NAMES) assert.equal((ENTITY_NAMES as string[]).includes(e), moved.includes(e), `${e} waits for its hub view`);
});

test("every exported W5 schema is registered", () => {
  for (const [prefix, mod] of [["api.ledgers", ledgers], ["api.itself", itself]] as const) {
    for (const [k, v] of Object.entries(mod)) if (v instanceof z.ZodType) assert.equal(SCHEMAS[`${prefix}.${k}`], v, `${prefix}.${k}`);
  }
});

test("every W5 entity and private view has a §读5.1 level", () => {
  for (const e of W5_ENTITY_NAMES) assert.ok(ledgers.PRIVACY[e], e);
  for (const e of ["reading", "crosscheck", "outlook", "review", "self_item", "body", "self_page", "chart", "profile", "practice"]) {
    assert.equal(ledgers.PRIVACY[e], "owner", e);
  }
  assert.equal(ledgers.PRIVACY.timeline, "personal");
  assert.equal(ledgers.PRIVACY.note, "personal");
  for (const v of Object.values(ledgers.PRIVACY)) assert.ok(ledgers.Privacy.safeParse(v).success);
});

test("W5 writes: every one has a kind, locked ones say so", () => {
  const w5 = ["PATCH /api/v1/events/:id", "POST /api/v1/tidy/:id", "POST /api/v1/notes", "POST /api/v1/body", "POST /api/v1/body/uploads",
    "PUT /api/v1/body/sync", "POST /api/v1/body/sync/days", "POST /api/v1/self/items/:id/mark", "DELETE /api/v1/self/items/:id",
    "PUT /api/v1/self/page", "POST /api/v1/readings/:id/revisits", "POST /api/v1/dismissals", "POST /api/v1/learned/:id/veto",
    "POST /api/v1/proposals/:id/decide", "PUT /api/v1/config/:file", "PUT /api/v1/config/:file/form", "PUT /api/v1/secrets/:name",
    "DELETE /api/v1/secrets/:name"];
  for (const r of w5) assert.ok(WRITES[r], r);
  for (const [r, w] of Object.entries(WRITES)) if (w.kind === "locked") assert.equal(w.locked, true, r);
  assert.equal(WRITES["POST /api/v1/learned/:id/veto"]!.kind, "confirmed");
  assert.equal(WRITES["PUT /api/v1/secrets/:name"]!.kind, "confirmed");
  for (const r of NO_BODY_DIGEST) assert.ok(WRITES[r], r);
  assert.ok(NO_BODY_DIGEST.includes("PUT /api/v1/secrets/:name"));
  assert.equal(Conflict.parse({ error: "已经否掉了", proposal }).proposal?.status, "held");
});

// Walk a schema's object shape (through arrays, optionals, nullables, records, unions, extend) and list every key.
function keys(s: z.ZodType, out = new Set<string>(), seen = new Set<z.ZodType>()): Set<string> {
  if (seen.has(s)) return out;
  seen.add(s);
  const d = (s as any).def ?? (s as any)._def;
  if (s instanceof z.ZodObject) for (const [k, v] of Object.entries(s.shape)) out.add(k), keys(v as z.ZodType, out, seen);
  else if (d?.innerType) keys(d.innerType, out, seen);
  else if (d?.element) keys(d.element, out, seen);
  else if (d?.valueType) keys(d.valueType, out, seen);
  else if (d?.options) for (const o of d.options) keys(o, out, seen);
  return out;
}

test("secrets are write-only: no response carries a value", () => {
  assert.ok(keys(itself.SecretsRes).has("used_by"), "the walk reaches nested objects");
  assert.ok(keys(itself.ModelsRes).has("key_set"), "the walk reaches arrays of objects");
  for (const s of [itself.SecretsRes, itself.SecretRes, itself.SecretInfo, itself.ModelsRes, itself.ConfigRawRes, itself.ConfigListRes]) {
    const k = keys(s);
    for (const bad of ["value", "secret", "token", "key", "password"]) assert.equal(k.has(bad), false, `${bad} in a response`);
  }
  // a value that came back by mistake is stripped, not passed on
  const r = itself.SecretRes.parse({ name: "FAKE_API_KEY", set: true, replaced: false, value: "sk-not-real" });
  assert.equal("value" in r, false);
  assert.equal(itself.SECRET_NAME.safeParse("FAKE_API_KEY").success, true);
  assert.equal(itself.SECRET_NAME.safeParse("fake_api_key").success, false);
  assert.equal(itself.SecretPutReq.safeParse({ value: "abc\ndef" }).success, false, "one line only");
  assert.equal(itself.SecretPutReq.safeParse({ value: "" }).success, false);
  assert.equal(itself.SecretPutReq.safeParse({ value: "x".repeat(8193) }).success, false);
  assert.equal(itself.SecretPutReq.safeParse({ value: "sk-not-real-0000" }).success, true);
});

test("proposals: held is a status, dedupe key is target, decide has rollback", () => {
  const p = Proposal.parse({ ...proposal, held: { said: ["msg:om_fake2"], used: ["approval:7"] } });
  assert.equal(p.status, "held");
  assert.equal(p.target, "skills/review/SKILL.md");
  assert.equal(Proposal.safeParse({ ...proposal, target: undefined }).success, false);
  assert.equal(itself.ProposalDecideReq.safeParse({ action: "rollback" }).success, true);
  assert.equal(itself.ProposalDecideReq.safeParse({ action: "merge" }).success, false);
  assert.equal(itself.LearnedRes.parse({ seq: 3, items: [], live: [p] }).live.length, 1);
});

test("self items, readings, body: boundaries", () => {
  assert.equal(SelfItem.parse(selfItem).evidence.length, 2);
  assert.equal(ledgers.SelfMarkReq.safeParse({ status: "faded" }).success, false, "faded is the code's, not mine");
  assert.equal(ledgers.SelfMarkReq.safeParse({ status: "let_go", note: "放下了" }).success, true);
  assert.equal(ledgers.SelfItemPatchReq.safeParse({ side: null }).success, true);
  assert.equal(Reading.parse(reading).claims[0]!.claim, "周三有阻");
  assert.equal(ledgers.RevisitReq.safeParse({ claim_idx: 0, text: "确实改期了", feeling: "resonant" }).success, true);
  assert.equal(ledgers.RevisitReq.safeParse({ text: "", feeling: "resonant" }).success, false);
  assert.equal(ledgers.BodyNoteReq.safeParse({ kind: "checkup", summary: "x" }).success, false, "checkups come as uploads");
  assert.equal(ledgers.BodySyncDaysReq.safeParse({ days: [{ date: "2030-01-02", metrics: { steps: 8000 } }] }).success, true);
  assert.equal(ledgers.BodySyncDaysReq.safeParse({ days: [{ date: "2030-1-2", metrics: {} }] }).success, false);
  assert.equal(ledgers.TimelineQuery.safeParse({ from: "2030-01-01", to: "2030-01-31" }).success, true);
  assert.equal(ledgers.TimelineQuery.safeParse({ from: "2030-01-01" }).success, false);
  assert.equal(ledgers.DismissReq.safeParse({ ref: "suggestion:5" }).success, true);
  assert.equal(ledgers.DismissReq.safeParse({ ref: "not a ref" }).success, false);
});

test("config: form save, refusals, dream's three numbers", () => {
  assert.equal(itself.FormSaveReq.safeParse({ values: { a: 1 }, hash: "h1", ack: ["dream.max_delete"] }).success, true);
  assert.equal(itself.FormSaveReq.safeParse({ values: {} }).success, false, "hash is required");
  assert.deepEqual(itself.ConfigRefused.parse({ error: "这次改动放宽了限制，要先确认。", need_ack: ["dream.max_add"] }).need_ack, ["dream.max_add"]);
  assert.equal(itself.DreamRes.parse({ limits: { max_delete: 0.2, max_add: 6, archive_days: 90 }, last: null }).limits.max_add, 6);
  assert.equal(itself.TierModelReq.safeParse({ model: "fake model", hash: "h" }).success, false);
});

test("morning view parses with nothing in it yet", () => {
  const m = ledgers.MorningRes.parse({ seq: 0, date: "2030-01-02", brief: null, readings: [], outlooks: [], night: [], fyi: 0,
    tidy_pending: 0, suggestions_new: 0, timers: [] });
  assert.equal(m.brief, null);
  // unknown kinds and statuses from a newer hub still parse
  assert.equal(SelfItem.parse({ ...selfItem, status: "some_future_status", future: 1 }).status, "some_future_status");
});
