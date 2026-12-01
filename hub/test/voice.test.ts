// VOICE.md (DESIGN §寸7, issue #92): the seed ships the default voice, the prompt carries it into my own turns only,
// the client and self_page read / write / roll it back as the one root file next to self/, and dream and others'
// conversations can't touch it. Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Req } from "../../protocol/frames.ts";
import { SelfPageHistoryRes, SelfPagePutRes } from "../../protocol/api/ledgers.ts";
import { ambientHome } from "./helpers.ts";
import { ensureAgentHome, ensureConfigRepo, seedAsks } from "../src/config/seed.ts";
import { loadAll } from "../src/config/load.ts";
import { createApi, type DispatchCaller } from "../src/api/index.ts";
import type { Db } from "../src/db/db.ts";
import type { Home } from "../src/home.ts";
import { callTool, toolNamed, type ToolCtx } from "../src/tools/registry.ts";
import { registerLedgerTools } from "../src/ledgers/tools.ts";
import { registerBuiltinTools } from "../src/tools/builtin.ts";
import { selfPath, VOICE_MAX } from "../src/ledgers/self.ts";
import { isPrivatePath } from "../src/memory/self-guard.ts";
import { dreamTools, type DreamState } from "../src/memory/dream.ts";
import { LIMITS, promptFiles, systemPrompt } from "../src/runner/prompt.ts";
import { colOf } from "../src/turn.ts";

const PHONE = "e".repeat(64);
const CLIENT: DispatchCaller = { device_id: PHONE, role: "client" };
let n = 0;
const req = (method: Req["method"], path: string, body?: unknown): Req =>
  ({ t: "req", id: ++n, method, path, ...(body !== undefined ? { body } : {}), ...(method !== "GET" ? { client_op_id: `op_${randomBytes(8).toString("hex")}` } : {}) });

async function setup(tag: string) {
  const { h, db } = await ambientHome(tag, { "people.yaml": "owner:\n  name: 小测\n" });
  await ensureConfigRepo(h.config);
  loadAll();
  await ensureAgentHome(db, h.agentHome, undefined, "test");
  mkdirSync(join(h.agentHome, "self"), { recursive: true });
  registerLedgerTools();
  registerBuiltinTools();
  db.run("INSERT INTO devices(id, role, name, public_key, created_at) VALUES (?, 'client', 'phone', ?, ?)", PHONE, Buffer.alloc(32, 5), Date.now());
  const api = createApi({ db, blobs: h.blobs, hubSha: () => "testsha", pump: { beatMs: 0 } });
  const call = async (m: Req["method"], p: string, b?: unknown) => (await api.dispatch(req(m, p, b), CLIENT)) as { status: number; body: any };
  return { h, db, call };
}

function ctxFor(db: Db, h: Home, src: string, lane: string): ToolCtx {
  const run_id = `r_voice_${++n}`;
  db.run("INSERT INTO runs(id, lane, session_key, role, tier, status, started) VALUES (?, ?, ?, 'main', 'chat', 'running', ?)", run_id, lane, lane, Date.now());
  return { db, h, run_id, lane, src, col: colOf(src), turn: { channel: "client", surface: "client", src }, replies: 0 };
}
const tool = (name: string) => { const t = toolNamed(name); assert.ok(t, name); return t; };

test("seed: VOICE.md carries the default voice (说透); SOUL keeps stance and 分寸 only; an older instance gets VOICE.md added", async () => {
  const { h, db } = await setup("voice-seed");
  const voice = readFileSync(join(h.agentHome, "VOICE.md"), "utf8");
  assert.match(voice, /说就说透/);
  assert.match(voice, /先说差在哪，再说推荐哪个/);
  assert.match(voice, /还没和他一起定过/, "marks itself as the default until it is set together");
  const soul = readFileSync(join(h.agentHome, "SOUL.md"), "utf8");
  assert.doesNotMatch(soul, /说就说透/, "the voice moved out of SOUL");
  assert.match(soul, /VOICE\.md/);
  assert.match(soul, /## 分寸/);
  assert.ok(voice.length <= LIMITS["VOICE.md"]!, "the default fits the prompt");
  assert.equal(VOICE_MAX, LIMITS["VOICE.md"], "writes are refused where the prompt would cut");
  assert.equal(seedAsks("VOICE.md"), true, "a new seed waits for my nod");

  // an instance from before this seed has no VOICE.md: the next start copies the default in
  rmSync(join(h.agentHome, "VOICE.md"));
  const rep = await ensureAgentHome(db, h.agentHome, undefined, "test2");
  assert.ok(rep.added.includes("VOICE.md"), JSON.stringify(rep));
  assert.ok(existsSync(join(h.agentHome, "VOICE.md")));

  // review skill: the month's ≤1 voice change, only with my nod
  const skill = readFileSync(join(h.agentHome, "skills", "review", "SKILL.md"), "utf8");
  assert.match(skill, /≤1 条对 VOICE\.md 的调整/);
  assert.match(skill, /他点头才用 self_page 改 VOICE\.md/);
});

test("prompt: VOICE.md loads in a turn I typed; not in others' conversations, not in timer / system runs", async () => {
  const { h } = await setup("voice-prompt");
  const mine = promptFiles(h.agentHome, "typed", "console:main");
  assert.ok(mine.some((f) => f.name === "VOICE.md" && /说就说透/.test(f.text)));
  const turn = { channel: "client", surface: "client" };
  assert.match(systemPrompt({ files: mine, turn, src: "owner@client", col: "typed", lane: "console:main" }), /# 说话的方式（VOICE\.md）[\s\S]*说就说透/);
  for (const col of ["others", "system"] as const) {
    const files = promptFiles(h.agentHome, col, "feishu:group:fake");
    assert.ok(!files.some((f) => f.name === "VOICE.md"), col);
    // even if a caller passed my files, another person's turn doesn't put VOICE.md in the prompt
    assert.doesNotMatch(systemPrompt({ files: mine, turn, src: "feishu:ou_fake", col, lane: "feishu:group:fake" }), /说话的方式/, col);
  }
});

test("selfPath: VOICE.md is the one root file let in; the rest of the root, traversal and links stay out", async () => {
  const { h } = await setup("voice-path");
  assert.equal(selfPath("VOICE.md").rel, "VOICE.md");
  assert.equal(selfPath("/VOICE.md").rel, "VOICE.md");
  assert.equal(selfPath("self/practice.md").rel, "self/practice.md");
  for (const p of ["AGENTS.md", "SOUL.md", "USER.md", "MEMORY.md", "voice.md", "VOICE.md/../SOUL.md", "../VOICE.md", "journal/VOICE.md", ".git/config", "skills/review/SKILL.md"])
    assert.throws(() => selfPath(p), /路径/, p);
  // a link put in VOICE.md's place must not lead anywhere
  rmSync(join(h.agentHome, "VOICE.md"));
  writeFileSync(join(h.root, "outside.md"), "外面的文件（虚构）\n");
  symlinkSync(join(h.root, "outside.md"), join(h.agentHome, "VOICE.md"));
  assert.throws(() => selfPath("VOICE.md"));
  assert.equal(isPrivatePath("VOICE.md"), true, "the file guard treats it as mine");
  assert.equal(isPrivatePath("AGENTS.md"), false);
});

test("API: read, hash-locked write with a receipt sha, config_changes, history, rollback; other root files refused", async () => {
  const { db, call } = await setup("voice-api");
  let r = await call("GET", "/api/v1/self/page?path=VOICE.md");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.text, /说就说透/);
  const seedText = r.body.text as string;

  let hist = await call("GET", "/api/v1/self/page/history?path=VOICE.md");
  assert.equal(hist.status, 200, JSON.stringify(hist.body));
  assert.ok(SelfPageHistoryRes.safeParse(hist.body).success);
  assert.ok(hist.body.entries.length >= 1);
  assert.ok(hist.body.entries.every((e: { via: string | null }) => e.via === null), "only the seed so far: not set by me yet");
  const seedSha = hist.body.entries[0].sha as string;

  const draft = "# VOICE\n\n## 口吻\n- 先说结论，一两句说透（虚构）。\n\n## 依据\n- 原话：2026-11-30 桌面端初始化\n";
  r = await call("PUT", "/api/v1/self/page", { path: "VOICE.md", text: draft, hash: r.body.hash });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(SelfPagePutRes.safeParse(r.body).success);
  assert.equal(r.body.changed, true);
  assert.match(r.body.sha, /^[0-9a-f]{6,}$/, "a version for the receipt");
  const row = db.one<{ file: string; diff: string; source: string }>("SELECT file, diff, source FROM config_changes ORDER BY id DESC LIMIT 1")!;
  assert.equal(row.file, "VOICE.md");
  assert.equal(row.source, "console");
  assert.ok(row.diff.startsWith(r.body.sha), row.diff);
  assert.doesNotMatch(row.diff, /说透/, "the ledger notes version and length, not the text");

  // stale hash: 409 with the page as it is now
  const stale = await call("PUT", "/api/v1/self/page", { path: "VOICE.md", text: "别的", hash: "0000000000000000" });
  assert.equal(stale.status, 409);

  hist = await call("GET", "/api/v1/self/page/history?path=VOICE.md");
  assert.equal(hist.body.entries[0].via, "console", "now set by me");
  assert.equal(hist.body.entries[0].sha, r.body.sha);

  // one click back to the seed's version, as a new commit
  const back = await call("POST", "/api/v1/self/page/rollback", { path: "VOICE.md", sha: seedSha });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.changed, true);
  assert.equal(back.body.page.text, seedText);
  assert.equal((await call("GET", "/api/v1/self/page/history?path=VOICE.md")).body.entries.length, hist.body.entries.length + 1);
  assert.equal((await call("POST", "/api/v1/self/page/rollback", { path: "VOICE.md", sha: "zzzz" })).status, 400);

  // too long for the prompt: refused, not cut later
  const cur = await call("GET", "/api/v1/self/page?path=VOICE.md");
  assert.equal((await call("PUT", "/api/v1/self/page", { path: "VOICE.md", text: "说".repeat(VOICE_MAX + 1), hash: cur.body.hash })).status, 400);

  // the rest of the root stays out, for every route
  for (const p of ["AGENTS.md", "SOUL.md", "USER.md"]) {
    assert.equal((await call("GET", `/api/v1/self/page?path=${p}`)).status, 400, p);
    assert.equal((await call("PUT", "/api/v1/self/page", { path: p, text: "x", hash: "e3b0c44298fc1c14" })).status, 400, p);
    assert.equal((await call("GET", `/api/v1/self/page/history?path=${p}`)).status, 400, p);
    assert.equal((await call("POST", "/api/v1/self/page/rollback", { path: p, sha: seedSha })).status, 400, p);
  }
  // self/ pages get history too
  assert.equal((await call("GET", "/api/v1/self/page/history?path=self/practice.md")).status, 200);
});

test("self_page: I change VOICE.md in my DM or the client; timer runs, shared places and others can't read or write it", async () => {
  const { h, db } = await setup("voice-tool");
  const me = ctxFor(db, h, "owner@client", "console:main");
  assert.match(await callTool(tool("self_page"), { action: "read", path: "VOICE.md" }, me), /说就说透/);
  const out = await callTool(tool("self_page"), { action: "write", path: "VOICE.md", text: "# VOICE\n\n## 口吻\n- 说话直接点（虚构）。\n" }, me);
  assert.match(out, /^写好了 VOICE\.md（版本 [0-9a-f]+/, out);
  assert.match(await callTool(tool("self_page"), { action: "history", path: "VOICE.md" }, ctxFor(db, h, "owner@feishu", "feishu:dm:owner")), /VOICE\.md: edit \(via chat\)/);
  assert.match(await callTool(tool("self_page"), { action: "write", path: "SOUL.md", text: "x" }, me), /^error: /, "SOUL.md stays out");

  const now = readFileSync(join(h.agentHome, "VOICE.md"), "utf8");
  for (const [src, lane] of [["job@review_month", "console:main"], ["owner@feishu", "feishu:wb:fake_thread"], ["feishu:ou_fake_other", "feishu:group:fake"]] as const) {
    const ctx = ctxFor(db, h, src, lane);
    const w = await callTool(tool("self_page"), { action: "write", path: "VOICE.md", text: "改掉（虚构）" }, ctx);
    assert.match(w, /^error: /, `${src} write`);
    const rd = await callTool(tool("self_page"), { action: "read", path: "VOICE.md" }, ctx);
    assert.match(rd, /^error: /, `${src} read`);
    const mr = await callTool(tool("memory_read"), { path: "VOICE.md" }, ctx);
    assert.doesNotMatch(mr, /说话直接点/, `${src} memory_read`);
  }
  assert.equal(readFileSync(join(h.agentHome, "VOICE.md"), "utf8"), now, "nothing changed it");
});

test("dream: can't read or write VOICE.md; it may only propose with dream_note", async () => {
  const { h, db } = await setup("voice-dream");
  const st: DreamState = { runId: "dream_test", commits: [], notes: [], candidates: [], learned: 0, added: 0, deleted: 0, archived: 0, pages: new Map() };
  const tools = dreamTools(st, { db, h });
  const def = (name: string) => { const t = tools.find((x) => x.name === name); assert.ok(t, name); return t; };
  const ctx: ToolCtx = { db, h, run_id: "dream_test", lane: "system:dream", src: "system@dream", col: "system", turn: { channel: "system", surface: "system", src: "system@dream" }, replies: 0 };
  db.run("INSERT INTO runs(id, lane, role, tier, status, started) VALUES (?, ?, 'dream', 'work', 'running', ?)", "dream_test", "system:dream", Date.now());
  const before = readFileSync(join(h.agentHome, "VOICE.md"), "utf8");
  const w = await callTool(def("memory_patch"), { path: "VOICE.md", op: "append", text: "- 更软一点", cites: ["journal/2026-11-30.md:3"], reason: "试" }, ctx);
  assert.match(w, /^error: /, w);
  assert.match(await callTool(def("memory_read"), { path: "VOICE.md" }, ctx), /^error: /);
  assert.match(def("dream_note").description, /VOICE\.md/, "it is told to propose instead");
  assert.equal(readFileSync(join(h.agentHome, "VOICE.md"), "utf8"), before);
});
