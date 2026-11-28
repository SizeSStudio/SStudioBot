// W3 acceptance smoke (09 「W3」 验收, §触6.9 P3 P4) on a fresh home: hub/test/test-home.sh hub/test/smoke-w3.ts <port>.
// The relay as its own process on 127.0.0.1:<port>, the hub booted with relay on (ws:// loopback), Feishu in shadow
// mode with dummy credentials (sends land in outbox and the plugin's 「shadow: not sent」 log line), FCM on in this home
// only, through the real HTTP v1 sender (push/fcm.ts: JWT, error codes) talking to a fake fetch. The clients are
// clients/app/test/smoke-client.ts in a child process (hub/ may not import clients/): the app's own Connection, Store,
// Writes, actions, Presence and PushRegistrar over a real WebSocket to the relay. Walks, in order:
//   streaming, a line steered into a running run, stop (the steer the model never saw is dropped) · a write whose answer is lost to a cut line, and one made
//   offline: each applied once · Feishu and the phone on the same card at the same moment, six rounds: one wins, every
//   end shows the winner · looking: no ring · present elsewhere: counted · walked away: the phone, not Feishu ·
//   urgent: FCM and Feishu both (a personal one says nothing) · read on any end: the 「N 条」 follows · token dead →
//   Feishu, a new token from Firebase is handed over · proactive_daily_cap from push_queue · night: kept, not sent · 省心 ·
//   the morning report takes what the night and the cap kept · tokens in no log.
// Loopback only; fictional data; nothing installed. Prints steps; exits non-zero on the first failure.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, createVerify, generateKeyPairSync, randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeLlm, fakeModelsYaml, FAKE_KEY, type Step } from "./fake-llm.ts";
import { useCrypto } from "../../protocol/noise/crypto.ts";
import { nodeAead, nodeDh } from "../../protocol/noise/node-crypto.ts";
import { InviteRes } from "../../protocol/api/devices.ts";
import { home } from "../src/home.ts";
import { boot, sentinelAlert } from "../src/main.ts";
import { run as cli } from "../src/cli.ts";
import { setAdminSink } from "../src/notify.ts";
import { setQuiet } from "../src/log.ts";
import { channel } from "../src/channels/registry.ts";
import type { FeishuChannel } from "../src/channels/feishu/plugin.ts";
import { submitApproval, type ApprovalSpec } from "../src/approvals.ts";
import { enqueue, openCount, usedToday } from "../src/push/queue.ts";
import { loadOrCreateHubKey } from "../src/link/keys.ts";
import { localStamp } from "../src/time.ts";

// ── the hub's log, kept in memory (the shadow plugin's lines are checked; nothing is printed unless a step fails) ──
const logLines: string[] = [];
const rawErr = process.stderr.write.bind(process.stderr);
process.stderr.write = ((chunk: string | Uint8Array) => { logLines.push(...String(chunk).split("\n").filter(Boolean)); if (logLines.length > 20_000) logLines.splice(0, 5000); return true; }) as typeof process.stderr.write;

let step = 0;
let cleanup: () => void = () => {};
function ok(cond: unknown, what: string): asserts cond {
  step++;
  if (!cond) {
    console.log(`✗ ${step}. ${what}`);
    rawErr(logLines.slice(-30).join("\n") + "\n");
    cleanup();
    process.exit(1);
  }
  console.log(`✓ ${step}. ${what}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (cond: () => boolean | Promise<boolean>, ms: number, what: string) => {
  const end = Date.now() + ms;
  while (!(await cond())) { if (Date.now() > end) ok(false, `timed out: ${what}`); await sleep(25); }
};
// the whole walk is boxed too: a hang anywhere fails instead of holding CI
setTimeout(() => ok(false, "the smoke took over 8 minutes"), 8 * 60_000).unref();

setQuiet(false);   // into logLines above, not the terminal
useCrypto({ aead: nodeAead, dh: nodeDh });
const PORT = Number(process.env.SBOT_PORT ?? 7829);
const MIN = 60_000;
const OWNER = "ou_smkw3cowner001", ADMIN = "oc_smkw3cadmin001", DM = "oc_smkw3cdm000001", PEER_CHAT = "oc_smkw3cpeer0001";
const TOK1 = `fake-fcm-a-${randomBytes(10).toString("hex")}`, TOK2 = `fake-fcm-b-${randomBytes(10).toString("hex")}`;
const STOP_ASK = "把秋季样稿的修改意见从头到尾念一遍";
const LONG = "第一条，封面的浅灰色再淡一点；第二条，目录页的页码对齐右边；第三条，第五页的图注换成宋体；第四条，第七页的表格去掉竖线；第五条，封底的地址改成新办公室；第六条，所有日期统一成年月日。";
const QUEUED_ASK = "顺便问一句，打样什么时候到";
const QUEUED_REPLY = "打样周四下午到，送到前台。";
const DROPPED = "这句停了就不用回了（虚构）";
const FIRST_ASK = "样稿的封面定了吗";
const FIRST_REPLY = "封面定了，用浅灰底加白字，周二发你看最终版。";
const RESEND_ASK = "第三节的数据图谁在做";
const RESEND_REPLY = "第三节的数据图在小林那里，周三给初稿。";
const MORNING_REPLY = "早。夜里来了两件事，都在下面。";

// ── the fake upstream ──
const lastUser = (b: any): string => JSON.stringify((b.messages ?? []).filter((m: { role: string }) => m.role === "user").slice(-1));
const llm = await fakeLlm((b): Step => {
  const u = lastUser(b);
  if (u.includes("【早报")) return { text: MORNING_REPLY };
  if (u.includes(STOP_ASK)) return { text: LONG, pace: 70 };
  if (u.includes(FIRST_ASK)) return { text: FIRST_REPLY, pace: 60 };
  if (u.includes(QUEUED_ASK)) return { text: QUEUED_REPLY, pace: 40 };
  if (u.includes(RESEND_ASK)) return { text: RESEND_REPLY, pace: 15 };
  return { text: "好。" };
});

// ── a fake FCM behind the real sender: OAuth answers, messages:send records; TOK in `dead` is UNREGISTERED ──
const sa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SA_KEY = sa.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const fcmSent: { token: string; title: string; body: string; data: Record<string, string>; channel: string }[] = [];
const dead = new Set<string>();
let jwtOk = 0, jwtBad = 0, otherHosts = 0;
const json = (status: number, v: unknown) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const fcmFetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  if (u === "https://oauth2.googleapis.com/token") {
    const jwt = new URLSearchParams(String(init?.body)).get("assertion") ?? "";
    const [h, c, s] = jwt.split(".");
    const good = !!s && createVerify("RSA-SHA256").update(`${h}.${c}`).verify(sa.publicKey, Buffer.from(s, "base64url"));
    if (good) jwtOk++; else jwtBad++;
    return good ? json(200, { access_token: "fake-access-token", expires_in: 3600 }) : json(400, { error: "invalid_grant" });
  }
  if (u.startsWith("https://fcm.googleapis.com/v1/projects/sbot-smoke-fake/messages:send")) {
    const m = JSON.parse(String(init?.body)).message;
    fcmSent.push({ token: m.token, title: m.notification.title, body: m.notification.body, data: m.data, channel: m.android.notification.channel_id });
    if (dead.has(m.token)) return json(404, { error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } });
    return json(200, { name: `projects/sbot-smoke-fake/messages/${fcmSent.length}` });
  }
  otherHosts++;
  return json(599, {});
}) as typeof fetch;

// ── the home ──
const h = home();
ok(!existsSync(h.db), `fresh home ${h.root}`);
mkdirSync(h.config, { recursive: true });
const hubKey = loadOrCreateHubKey(h.keys);
const relayToken = randomBytes(24).toString("base64url");
const relayConf = join(h.root, "relay.yaml");
writeFileSync(relayConf, [
  `listen: { host: 127.0.0.1, port: ${PORT} }`, "hubs:",
  `  - { hub_pk: "${hubKey.publicB64u}", token_hash: "${createHash("sha256").update(relayToken).digest("hex")}" }`,
  "limits: { conn_per_min: 100000, auth_fail_max: 100000 }", "",
].join("\n"));
const relayLog: string[] = [];
const relay: ChildProcess = spawn(process.execPath, [join(import.meta.dirname, "../../relay/src/main.ts")], { env: { PATH: process.env.PATH ?? "", RELAY_CONFIG: relayConf }, stdio: ["ignore", "pipe", "pipe"] });
relay.stdout!.on("data", (d: Buffer) => relayLog.push(...d.toString().split("\n").filter(Boolean)));
await until(() => relayLog.some((l) => l.includes('"ev":"listening"')), 10_000, "relay listening");

// gate.yaml: 对话中先等 off (the walk types a lot and would wait 5 minutes each time); the night far from now until the
// night step moves it here; awake_minutes 0 so my lines a moment ago don't make the night day
const hm = (t: number) => localStamp(t).slice(11, 16);
let gateN = 0;
const gate = (o: { cap?: number; night?: [number, number] } = {}) => {
  const [from, to] = o.night ?? [Date.now() + 10 * 60 * MIN, Date.now() + 10 * 60 * MIN + MIN];
  writeFileSync(join(h.config, "gate.yaml"), [
    `# smoke-w3 gate ${++gateN}`, `proactive_daily_cap: ${o.cap ?? 50}`, "push:", "  quiet_minutes: 0",
    `  night: { from: "${hm(from)}", to: "${hm(to)}", awake_minutes: 0 }`, "",
  ].join("\n"));
};
const cfg: Record<string, string> = {
  "console.yaml": `relay:\n  enabled: true\n  url: ws://127.0.0.1:${PORT}/v1/hub\nfcm:\n  enabled: true\n`,
  "models.yaml": fakeModelsYaml(llm.port),
  "channels.yaml": `feishu:\n  mode: shadow\n  admin_chat: ${ADMIN}\n`,
  "people.yaml": `owner:\n  name: 小测\n  ids:\n    feishu: ${OWNER}\n`,
  "groups.yaml": "reviewed: true\n",
};
for (const [f, t] of Object.entries(cfg)) writeFileSync(join(h.config, f), t);
gate();
writeFileSync(h.secrets, [
  `RELAY_TOKEN=${relayToken}`, `FAKE_KEY=${FAKE_KEY}`, "FEISHU_APP_ID=cli_smkw3cfake001", "FEISHU_APP_SECRET=smoke-w3-fake-secret-0000",
  "FCM_PROJECT_ID=sbot-smoke-fake", "FCM_CLIENT_EMAIL=sbot@localhost", `FCM_PRIVATE_KEY=${SA_KEY.trim().replace(/\n/g, "\\n")}`, "",
].join("\n"), { mode: 0o600 });
const lark = join(h.root, "fake-lark-cli");
writeFileSync(lark, `#!/bin/sh\ncase "$1 $2" in "auth status") echo '{"identities":{}}' ;; *) echo '{"data":{}}' ;; esac\n`, { mode: 0o755 });
process.env.SBOT_LARK_CLI = lark;

const hub = await boot(h, { proxyPort: 0, fcmFetch });
const db = hub.db;
setAdminSink(() => {});
await until(() => hub.link.relay?.connected === true, 10_000, "hub registered");
const f = channel("feishu") as FeishuChannel | undefined;
ok(f?.state() === "shadow", "hub up, registered with the relay, Feishu in shadow mode, FCM on in this home (fake upstream)");

// ── the clients' process ──
const client = spawn(process.execPath, [join(import.meta.dirname, "../../clients/app/test/smoke-client.ts")], { stdio: ["pipe", "pipe", "pipe"] });
const clientErr: string[] = [];
client.stderr!.on("data", (d: Buffer) => { clientErr.push(d.toString()); if (clientErr.length > 40) clientErr.shift(); });
let ending = false;
cleanup = () => { ending = true; try { client.kill(); relay.kill("SIGTERM"); } catch { /* going anyway */ } };
// the client process dying is a failure now, not a 30 s timeout later
client.on("exit", (code) => { if (!ending) ok(false, `the client process exited (${code}): ${clientErr.join("").slice(-2000)}`); });
let clientReady: () => void;
const ready = new Promise<void>((r) => { clientReady = r; });
const waiters = new Map<number, (v: any) => void>();
createInterface({ input: client.stdout! }).on("line", (line) => {
  let v: any;
  try { v = JSON.parse(line); } catch { return; }
  if (v.ready) clientReady();
  else if (typeof v.id === "number") { if (process.env.SMOKE_DEBUG) rawErr(`${Date.now()} ← ${v.id}\n`); waiters.get(v.id)?.(v); waiters.delete(v.id); }
});
let ctlN = 0;
const ctl = (cmd: string, args: Record<string, unknown> = {}, ms = 30_000): Promise<any> => new Promise((resolve) => {
  const id = ++ctlN;
  const t = setTimeout(() => { waiters.delete(id); ok(false, `the client process didn't answer ${cmd} in ${ms} ms ${clientErr.join("")}`); }, ms);
  waiters.set(id, (v) => { clearTimeout(t); if (!v.ok) ok(false, `client ${cmd}: ${v.error}`); resolve(v); });
  if (process.env.SMOKE_DEBUG) rawErr(`${Date.now()} → ${id} ${cmd}\n`);
  client.stdin!.write(JSON.stringify({ cmd, ...args, id }) + "\n");
});
let isReady = false;
void ready.then(() => { isReady = true; });
await until(() => isReady, 15_000, "the client process ready");

const count = (sql: string, ...a: (string | number | null)[]) => db.one<{ n: number }>(sql, ...a)!.n;
const pq = (cat: string, ref: string) => db.one<{ id: number; state: string; sent_json: string | null }>("SELECT id, state, sent_json FROM push_queue WHERE cat = ? AND ref = ?", cat, ref);
const pushOut = (id: number) => db.all<{ id: number; channel: string; payload: string; target_json: string }>("SELECT id, channel, payload, target_json FROM outbox WHERE idem_key LIKE ?", `push:${id}:%`);
const fcmFor = (id: number) => fcmSent.filter((m) => m.data.push_id === String(id));
const linkIn = (s: string) => /sstudiobot:\/\/pair#\S+/.exec(s)?.[0];
let dmN = 0;
const dm = (text: string) => f!.onMessage({ kind: "message", eventId: "", messageId: `om_smkw3cdm${String(++dmN).padStart(4, "0")}`, chatId: DM, chatType: "p2p",
  operatorId: OWNER, senderType: "user", messageType: "text", content: JSON.stringify({ text }), createTime: Date.now() } as any, "event");
const get = async (dev: string, entity: string, id: string) => (await ctl("get", { dev, entity, key: id })).data;

// ── 0 Feishu knows my DM; two clients: the phone (sbot pair, FCM token) and the desktop (an invite from the phone) ──
dm("早，今天先看样稿");
await until(() => count("SELECT COUNT(*) AS n FROM outbox WHERE channel = 'feishu' AND payload = '好。'") > 0, 20_000, "the DM reply");
ok(logLines.some((l) => l.includes('"shadow: not sent"')), "my Feishu DM answered (outbox, the plugin logs 「shadow: not sent」)");
const out: string[] = [];
ok(await cli(["pair"], (x) => out.push(x), () => {}) === 0, "sbot pair");
const phoneId = (await ctl("add", { dev: "phone", name: "冒烟手机", platform: "android", link: linkIn(out.join("\n")), tokens: [TOK1, TOK2] })).device_id;
ok(typeof phoneId === "string", `phone (the app's Connection) paired through the relay: ${String(phoneId).slice(0, 8)}`);
await until(async () => (await ctl("state", { dev: "phone" })).push === "on", 10_000, "push on");
ok(db.one<{ t: string }>("SELECT push_token AS t FROM devices WHERE id = ?", phoneId)?.t === TOK1, "…its PushRegistrar probed, saw fcm_enabled, gave its token (stored)");
const inv = await ctl("act", { dev: "phone", fn: "invite", args: [], wait: 15_000 });
ok(inv.result?.ok, "the phone made an invite (a confirmed write)");
const deskId = (await ctl("add", { dev: "desk", name: "冒烟桌面", platform: "macos", link: InviteRes.parse(inv.result.body).link })).device_id;
ok(typeof deskId === "string" && (await ctl("state", { dev: "desk" })).push === "unavailable", "desktop paired with it; no FCM on a desktop");

// ── 1 streaming, stop, queue (P4) ──
const thr = await ctl("act", { dev: "desk", fn: "createThread", args: [{ title: "秋季样稿" }], wait: 15_000 });
ok(thr.result?.ok, "desktop made a thread (optimistic, confirmed by the stream)");
const th = thr.result.body.thread as { id: string; lane: string };
await until(async () => !!(await get("phone", "thread", th.id)), 5000, "thread on the phone");
await ctl("watch", { dev: "desk", lane: th.lane });
const runOf = async (dev: string, status: string) => ((await ctl("list", { dev, entity: "run" })).rows as { id: string; lane: string; status: string }[]).find((r) => r.lane === th.lane && r.status === status);
const inboxOf = (text: string) => db.one<{ id: number; status: string; run_id: string | null }>("SELECT id, status, run_id FROM inbox WHERE lane = ? AND json_extract(payload_json, '$.text') = ?", th.lane, text);
const tlHas = async (text: string) => ((await ctl("timeline", { dev: "desk", lane: th.lane })).rows as { text: string | null }[]).some((r) => r.text === text);
const streamed = async (min: number) => { let n = 0; await until(async () => { n = (await ctl("live", { dev: "desk", lane: th.lane })).live[0]?.text.length ?? 0; return n >= min; }, 20_000, "the reply streaming on the desktop"); return n; };
// 1a a line typed while a run goes: the lane is busy (queued), and 03 「插话」 steers it into that run
const a1 = await ctl("send", { dev: "phone", thread: th.id, text: FIRST_ASK, wait: 15_000 });
ok(a1.result?.ok && a1.result.body.queued === false, "phone: the first line, nothing ahead of it");
const sn1 = await streamed(10);
const b1 = await ctl("send", { dev: "phone", thread: th.id, text: QUEUED_ASK, wait: 15_000 });
ok(b1.result?.ok && b1.result.body.queued === true, `while it streams (${sn1} chars so far), a second line: the lane is busy, queued`);
await until(() => inboxOf(QUEUED_ASK)?.status === "processing", 5000, "steered");
const run1 = inboxOf(QUEUED_ASK)!.run_id!;
ok(run1 === inboxOf(FIRST_ASK)?.run_id, "…steered into the running run (03 插话), not left for a new one");
const wd = await ctl("act", { dev: "phone", fn: "withdrawInput", args: [b1.result.body.input.id], wait: 15_000 });
ok(!wd.result?.ok && wd.result?.status === 409 && wd.result.conflict?.input?.status === "processing", "withdrawing it now: 409 「已经在处理了；要停就停这一轮」, the phone gets the hub's copy (03: only `received` lines go back)");
await until(() => tlHas(QUEUED_REPLY), 20_000, "the steered line's answer");
ok(await tlHas(FIRST_REPLY) && count("SELECT COUNT(*) AS n FROM runs WHERE lane = ?", th.lane) === 1, "the first reply finished, then the same run answered the second line; one run");
const log1 = ((await ctl("watched", { dev: "desk", lane: th.lane })).log as { t: number; run: string; len: number }[]).filter((x) => x.run === run1);
ok(log1.length >= 10, `…streamed on the desktop in ${log1.length} pieces over ${log1.at(-1)!.t - log1[0]!.t} ms`);
await until(async () => (await get("desk", "run", run1))?.status === "done", 10_000, "run 1 done");
// 1b stop: a long reply cut off; a line steered into it that the model never saw is dropped with it
const s1 = await ctl("send", { dev: "phone", thread: th.id, text: STOP_ASK, wait: 15_000 });
ok(s1.result?.ok && s1.result.body.queued === false, "phone: a line asking for a long answer");
const sn2 = await streamed(20);
const c1 = await ctl("send", { dev: "phone", thread: th.id, text: DROPPED, wait: 15_000 });
await until(() => inboxOf(DROPPED)?.status === "processing", 5000, "steered");
const running = await runOf("phone", "running");
ok(!!running && running.id === inboxOf(DROPPED)?.run_id && c1.result?.body.queued === true, `${sn2} chars in, another line steered into the running run ${running?.id}`);
const st = await ctl("act", { dev: "phone", fn: "stopRun", args: [running!.id], wait: 15_000 });
ok(st.result?.ok && st.result.body.stopped === true, "phone: 停止 → stopped");
await until(async () => (await get("desk", "run", running!.id))?.status === "aborted", 10_000, "run aborted on the desktop");
const log2 = ((await ctl("watched", { dev: "desk", lane: th.lane })).log as { t: number; run: string; len: number }[]).filter((x) => x.run === running!.id);
const lenAtStop = Math.max(0, ...log2.map((x) => x.len));
await sleep(1000);
const after = Math.max(0, ...((await ctl("watched", { dev: "desk", lane: th.lane })).log as { run: string; len: number }[]).filter((x) => x.run === running!.id).map((x) => x.len));
ok(lenAtStop < LONG.length && after === lenAtStop && !(await tlHas(LONG)), `…the desktop shows it aborted at ${lenAtStop}/${LONG.length} chars, nothing more came, the full reply never appears`);
await until(() => inboxOf(DROPPED)?.status === "dropped", 5000, "the steered line dropped");
ok(!llm.seen.some((x) => JSON.stringify(x.body).includes(DROPPED)) && count("SELECT COUNT(*) AS n FROM runs WHERE lane = ?", th.lane) === 2,
  "the line steered into the stopped run never reached the model and is dropped (03 停); two runs on the lane");

// ── 2 retries don't repeat (P3): the answer lost to a cut line; a write made offline ──
await ctl("cut", { dev: "phone", mode: "after-send" });
const r1 = await ctl("send", { dev: "phone", thread: th.id, text: RESEND_ASK });
const rr = await ctl("wait", { h: r1.h, ms: 30_000 }, 35_000);
ok(rr.result?.ok && rr.result.tries === 2, "phone: the line cut right after the message went out; reconnected, the same client_op_id sent again (2 tries)");
await until(async () => ((await ctl("timeline", { dev: "desk", lane: th.lane })).rows as { text: string | null }[]).some((r) => r.text === RESEND_REPLY), 20_000, "the reply");
await sleep(800);
const tl2 = (await ctl("timeline", { dev: "desk", lane: th.lane })).rows as { text: string | null }[];
ok(count("SELECT COUNT(*) AS n FROM inbox WHERE lane = ? AND json_extract(payload_json, '$.text') = ?", th.lane, RESEND_ASK) === 1
  && tl2.filter((r) => r.text === RESEND_ASK).length === 1 && tl2.filter((r) => r.text === RESEND_REPLY).length === 1
  && count("SELECT COUNT(*) AS n FROM run_items WHERE lane = ? AND kind = 'assistant' AND json_extract(body_json, '$.text') = ?", th.lane, RESEND_REPLY) === 1,
  "…one input, one run, one reply, on the hub and on the desktop");
await ctl("net", { dev: "phone", on: false });
await until(async () => (await ctl("state", { dev: "phone" })).s !== "live", 5000, "phone offline");
const p1 = await ctl("act", { dev: "phone", fn: "patchThread", args: [th.id, { title: "秋季样稿（第二版）" }] });
await sleep(300);
const offState = await ctl("state", { dev: "phone" });
ok((await get("phone", "thread", th.id))?.title === "秋季样稿（第二版）" && offState.ops.some((o: { state: string }) => o.state === "queued")
  && db.one<{ t: string }>("SELECT title AS t FROM threads WHERE id = ?", th.id)?.t === "秋季样稿",
  "network off: the rename shows on the phone at once (optimistic), waits queued, the hub hasn't got it");
await ctl("net", { dev: "phone", on: true });
await ctl("live_again", { dev: "phone" });
const pr = await ctl("wait", { h: p1.h, ms: 20_000 }, 25_000);
await until(async () => (await get("desk", "thread", th.id))?.title === "秋季样稿（第二版）", 5000, "desktop sees the rename");
ok(pr.result?.ok && pr.result.tries === 1 && count("SELECT COUNT(*) AS n FROM client_ops WHERE client_op_id = ?", pr.result.op) === 1,
  "network back: it went once, applied once; the desktop has it");

// ── 3 Feishu and the phone on the same card at the same moment (P3) ──
const spec = (n: number): ApprovalSpec => ({
  kind: "send", title: `发给 ${PEER_CHAT}`, draft: `第${n}稿：打样周四到`, channel: "feishu", target: { chat: PEER_CHAT }, as_identity: "user",
  origin_lane: "triage", trigger: { chat: PEER_CHAT, msg_id: `om_smkw3ctrig${n}`, ts: Date.now() },
});
const appr = (id: number) => db.one<{ s: string; by: string | null }>("SELECT status AS s, decided_by AS by FROM approvals WHERE id = ?", id)!;
const sends = (id: number) => count("SELECT COUNT(*) AS n FROM outbox WHERE approval_id = ? AND kind = 'text'", id);
let races = 0, phoneWon = 0, feishuWon = 0;
for (let i = 1; i <= 6; i++) {
  const id = submitApproval(db, spec(i));
  db.run("UPDATE approvals SET cards_json = ? WHERE id = ?", JSON.stringify([{ channel: "feishu", chat: ADMIN, msg_id: `om_smkw3ccard${i}` }]), id);
  await until(async () => !!(await get("phone", "approval", String(id))), 5000, "the card on the phone");
  const choice = i % 2 ? "approve" : "reject";
  const click = () => f!.onCard({ kind: "card", eventId: `ev_smkw3c_${i}`, operatorId: OWNER, messageId: `om_smkw3ccard${i}`, chatId: ADMIN, value: { k: "appr", id, o: "approve", v: 1 } } as any);
  // odd rounds: the click as the phone's request leaves (Feishu usually first); even: the click the moment the hub has
  // the phone's decision (the click loses). Both ends' losing paths get walked.
  const pending = ctl("decide", { dev: "phone", approval: String(id), action: choice });
  if (i % 2) click();
  const hd = await pending;
  if (!(i % 2)) { const end = Date.now() + 3000; while (appr(id).s === "pending" && Date.now() < end) await sleep(1); click(); }
  const res = (await ctl("wait", { h: hd.h, ms: 15_000 }, 20_000)).result;
  await until(() => count("SELECT COUNT(*) AS n FROM inbox WHERE source_msg_id = ? AND status != 'received'", `ev_smkw3c_${i}`) === 1, 5000, "the click handled");
  const a = appr(id);
  if (res.ok) phoneWon++; else feishuWon++;
  const one = res.ok ? a.by === `device:${phoneId}` && a.s === (choice === "approve" ? "approved" : "rejected") : res.status === 409 && a.by === "feishu";
  await until(async () => (await get("desk", "approval", String(id)))?.status === a.s, 5000, "the desktop shows the decision");
  const onPhone = (await get("phone", "approval", String(id)))?.status;
  const card = db.all<{ payload: string }>("SELECT payload FROM outbox WHERE kind = 'card' AND json_extract(target_json, '$.replace') = ?", `om_smkw3ccard${i}`);
  if (one && onPhone === a.s && sends(id) === (a.s === "approved" ? 1 : 0) && card.length === 1 && JSON.parse(card[0]!.payload).status === a.s) races++;
}
ok(races === 6, `6 races, Feishu click vs the phone's decide: each time one decision (${phoneWon} phone, ${feishuWon} Feishu), at most one send; the phone (409 → the hub's copy), the desktop and the Feishu card all show the winner`);
const lost = submitApproval(db, spec(7));
await until(async () => !!(await get("phone", "approval", String(lost))), 5000, "card 7 on the phone");
await ctl("cut", { dev: "phone", mode: "after-send" });
const ld = await ctl("decide", { dev: "phone", approval: String(lost), action: "approve" });
const ldr = (await ctl("wait", { h: ld.h, ms: 30_000 }, 35_000)).result;
ok(ldr?.ok && ldr.tries === 2 && appr(lost).s === "approved" && sends(lost) === 1, "approve, the answer lost to a cut line, resent on reconnect: the stored 200, one send");

// ── 4 presence (P4): looking → no ring; here elsewhere → counted; walked away → the phone, Feishu quiet ──
await ctl("presence", { dev: "desk", do: "view", ref: `thread:${th.id}` });
await sleep(300);
const fcm0 = fcmSent.length;
db.tx(() => enqueue(db, { cat: "task_end", ref: "task:smk1:done", lane: th.lane, text: "虚构任务 smk1 完成" }));
await until(() => pq("task_end", "task:smk1:done")?.state === "done", 5000, "closed as viewed");
ok(pushOut(pq("task_end", "task:smk1:done")!.id).length === 0 && fcmSent.length === fcm0, "the desktop on that thread: its push closes as viewed, no Feishu, no FCM");
const av = submitApproval(db, { kind: "plan", title: "虚构计划：周会挪到周四", origin_lane: "feishu:wb:th_smk1" });
await ctl("presence", { dev: "desk", do: "view", ref: `approval:${av}` });
await until(() => pq("approval", `approval:${av}`)?.state === "done", 5000, "the card closed as viewed");
ok(pushOut(pq("approval", `approval:${av}`)!.id).length === 0 && fcmSent.length === fcm0, "the desktop on a card (urgent): not pushed either");
await ctl("presence", { dev: "desk", do: "view", ref: null });
await sleep(2200);   // the client sends a new viewing at most every 2 s
db.tx(() => enqueue(db, { cat: "task_end", ref: "task:smk2:done", lane: "task:smk2", text: "虚构任务 smk2 完成" }));
await until(() => pq("task_end", "task:smk2:done")?.state === "counted", 5000, "counted");
ok(pushOut(pq("task_end", "task:smk2:done")!.id).length === 0 && fcmSent.length === fcm0, "here, looking elsewhere: only counted");
await ctl("presence", { dev: "desk", do: "fg", on: false });
await ctl("presence", { dev: "phone", do: "fg", on: false });
await until(() => pq("task_end", "task:smk2:done")?.state === "sent", 5000, "sent when I walked away");
const w2 = pq("task_end", "task:smk2:done")!;
const shown = (await ctl("shows", { dev: "phone", ...fcmFor(w2.id)[0] })).shown;
ok(fcmFor(w2.id).length === 1 && fcmFor(w2.id)[0]!.token === TOK1 && pushOut(w2.id).length === 0 && shown.title === "虚构任务 smk2 完成" && shown.ref === "task:smk2",
  "walked away (both in the background): the phone pops it (FCM took it), Feishu doesn't ring (D15)");

// ── 5 urgent: FCM and Feishu both (D1); a personal one says nothing ──
const au = submitApproval(db, { kind: "plan", title: "虚构计划：换会议室", origin_lane: "feishu:wb:th_smk1" });
await until(() => pq("approval", `approval:${au}`)?.state === "sent", 5000, "the card pushed");
const u1 = pushOut(pq("approval", `approval:${au}`)!.id);
ok(fcmFor(pq("approval", `approval:${au}`)!.id).length === 1 && u1.length === 1 && u1[0]!.channel === "feishu" && u1[0]!.payload.includes("换会议室"),
  "an approval while away: FCM (channel approval) and the Feishu DM line both, FCM's ok notwithstanding");
db.tx(() => enqueue(db, { cat: "ask", ref: "approval:smk_ask1", lane: "feishu:wb:th_smk1", text: "等你回：虚构的问题" }));
await until(() => pq("ask", "approval:smk_ask1")?.state === "sent", 5000, "ask pushed");
ok(fcmFor(pq("ask", "approval:smk_ask1")!.id).length === 1 && pushOut(pq("ask", "approval:smk_ask1")!.id).length === 1, "等你回: FCM and Feishu both");
const ap = submitApproval(db, { kind: "plan", title: "虚构的体检改期", origin_lane: "console:main" });
await until(() => pq("approval", `approval:${ap}`)?.state === "sent", 5000, "personal pushed");
const pf = fcmFor(pq("approval", `approval:${ap}`)!.id)[0]!, po = pushOut(pq("approval", `approval:${ap}`)!.id);
const pshown = (await ctl("shows", { dev: "phone", ...pf })).shown;
ok(pf.title === "有一条私人的" && pf.body === "" && pf.data.personal === "1" && pshown.title === "有一条私人的" && po.length === 1 && po[0]!.payload === "客户端有新消息",
  "a personal card: the phone shows only 「有一条私人的」, Feishu only 「客户端有新消息」");
for (const id of [au, ap]) await ctl("decide", { dev: "phone", approval: String(id), action: "reject", wait: 15_000 });
await ctl("act", { dev: "desk", fn: "markRead", args: ["approval", "smk_ask1"], wait: 15_000 });
await ctl("act", { dev: "desk", fn: "markRead", args: ["task", "smk2"], wait: 15_000 });
ok(openCount(db) === 0, "decided and read on the clients: nothing open");

// ── 6 read on any end: 「N 条」 follows ──
const nOf = (id: number) => { const m = /等你的共 (\d+) 条/.exec(pushOut(id)[0]?.payload ?? ""); return m ? Number(m[1]) : 1; };
const fcmN = (id: number) => { const m = /等你的共 (\d+) 条/.exec(fcmFor(id)[0]?.body ?? ""); return m ? Number(m[1]) : 1; };
db.tx(() => enqueue(db, { cat: "ask", ref: "approval:smkN1", lane: "feishu:wb:th_smk2", text: "等你回：虚构问题一" }));
await until(() => pq("ask", "approval:smkN1")?.state === "sent", 5000, "N1");
const n2 = submitApproval(db, { kind: "plan", title: "虚构计划二", origin_lane: "feishu:wb:th_smk2" });
db.run("UPDATE approvals SET cards_json = ? WHERE id = ?", JSON.stringify([{ channel: "feishu", chat: ADMIN, msg_id: "om_smkw3cN2" }]), n2);
await until(() => pq("approval", `approval:${n2}`)?.state === "sent", 5000, "N2");
db.tx(() => enqueue(db, { cat: "ask", ref: "approval:smkN3", lane: "feishu:wb:th_smk2", text: "等你回：虚构问题三" }));
await until(() => pq("ask", "approval:smkN3")?.state === "sent", 5000, "N3");
const id3 = pq("ask", "approval:smkN3")!.id;
ok(nOf(id3) === 3 && fcmN(id3) === 3, "three open: the third push says 「等你的共 3 条」 on Feishu and in the phone's body");
await ctl("act", { dev: "desk", fn: "markRead", args: ["approval", "smkN1"], wait: 15_000 });
await until(async () => !!(await get("phone", "read", "approval:smkN1")), 5000, "the read on the phone");
f!.onCard({ kind: "card", eventId: "ev_smkw3c_N2", operatorId: OWNER, messageId: "om_smkw3cN2", chatId: ADMIN, value: { k: "appr", id: n2, o: "reject", v: 1 } } as any);
await until(() => pq("approval", `approval:${n2}`)?.state === "done", 5000, "N2 closed by the Feishu click");
ok(pq("ask", "approval:smkN1")?.state === "done", "read on the desktop (the phone's store gets the read), decided in Feishu: both close");
db.tx(() => enqueue(db, { cat: "ask", ref: "approval:smkN4", lane: "feishu:wb:th_smk2", text: "等你回：虚构问题四" }));
await until(() => pq("ask", "approval:smkN4")?.state === "sent", 5000, "N4");
const id4 = pq("ask", "approval:smkN4")!.id;
ok(nOf(id4) === 2 && fcmN(id4) === 2, "one more: 「等你的共 2 条」 (3 − 2 seen + 1), not 4");
for (const r of ["smkN3", "smkN4"]) await ctl("act", { dev: "phone", fn: "markRead", args: ["approval", r], wait: 15_000 });

// ── 7 the token dies → Feishu; the next connection gives a new one ──
dead.add(TOK1);
db.tx(() => enqueue(db, { cat: "task_end", ref: "task:smk3:done", lane: "task:smk3", text: "虚构任务 smk3 完成" }));
await until(() => pq("task_end", "task:smk3:done")?.state === "sent", 5000, "smk3");
const t3 = pq("task_end", "task:smk3:done")!;
await until(async () => (await get("phone", "device", phoneId))?.push === false, 5000, "the phone sees push: false");
ok(fcmFor(t3.id).length === 1 && pushOut(t3.id).length === 1 && pushOut(t3.id)[0]!.channel === "feishu"
  && db.one<{ t: string | null }>("SELECT push_token AS t FROM devices WHERE id = ?", phoneId)?.t === null
  && count("SELECT COUNT(*) AS n FROM device_audit WHERE device_id = ? AND action = 'token_cleared' AND actor = 'code'", phoneId) === 1,
  "FCM says UNREGISTERED: the token is cleared (audited), this push goes to Feishu instead, the phone's store has push: false");
db.tx(() => enqueue(db, { cat: "task_end", ref: "task:smk4:done", lane: "task:smk4", text: "虚构任务 smk4 完成" }));
await until(() => pq("task_end", "task:smk4:done")?.state === "sent", 5000, "smk4");
ok(fcmFor(pq("task_end", "task:smk4:done")!.id).length === 0 && pushOut(pq("task_end", "task:smk4:done")!.id).length === 1, "no token: the next one goes straight to Feishu");
await ctl("rotate", { dev: "phone" });
await until(() => db.one<{ t: string | null }>("SELECT push_token AS t FROM devices WHERE id = ?", phoneId)?.t === TOK2, 10_000, "a new token");
await sleep(2200);
db.tx(() => enqueue(db, { cat: "task_end", ref: "task:smk5:done", lane: "task:smk5", text: "虚构任务 smk5 完成" }));
await until(() => pq("task_end", "task:smk5:done")?.state === "sent", 5000, "smk5");
ok(fcmFor(pq("task_end", "task:smk5:done")!.id)[0]?.token === TOK2 && pushOut(pq("task_end", "task:smk5:done")!.id).length === 0,
  "Firebase gave the phone a new token (onNewToken): the app handed it over, FCM again, Feishu quiet");
for (const t of ["smk3", "smk4", "smk5"]) await ctl("act", { dev: "desk", fn: "markRead", args: ["task", t], wait: 15_000 });

// ── 8 proactive_daily_cap, from push_queue ──
const used = usedToday(db);
const outboxToday = count("SELECT COUNT(*) AS n FROM outbox WHERE ts >= ?", Date.now() - 24 * 60 * MIN);
gate({ cap: used + 2 });
await sleep(50);
db.tx(() => { for (const k of [1, 2, 3]) enqueue(db, { cat: "notice", ref: `notice:smkcap${k}`, lane: "task:smk6", text: `虚构通知 ${k}：派到了别的机器` }); });
await until(() => ["notice:smkcap1", "notice:smkcap2", "notice:smkcap3"].every((r) => pq("notice", r)?.state !== "wait"), 5000, "the three judged");
const capStates = [1, 2, 3].map((k) => pq("notice", `notice:smkcap${k}`)!.state);
ok(capStates.join(",") === "sent,sent,night" && usedToday(db) === used + 2,
  `cap ${used + 2} (${used} quota rows sent today in push_queue; outbox has ${outboxToday} rows, they don't count): two notices go, the third waits for the morning`);
const ax = submitApproval(db, { kind: "plan", title: "虚构计划：上限之后的卡", origin_lane: "feishu:wb:th_smk3" });
await until(() => pq("approval", `approval:${ax}`)?.state === "sent", 5000, "approval past the cap");
ok(true, "…an approval (not quota) still goes past the cap");
await ctl("decide", { dev: "phone", approval: String(ax), action: "reject", wait: 15_000 });
for (const k of [1, 2]) await ctl("act", { dev: "desk", fn: "markRead", args: ["notice", `smkcap${k}`], wait: 15_000 });
gate({ cap: 50 });

// ── 9 night: kept, not sent; what night_allow names still goes ──
gate({ night: [Date.now() - 2 * MIN, Date.now() + 30 * MIN] });
await sleep(50);
const fcmN0 = fcmSent.length, outN0 = count("SELECT COUNT(*) AS n FROM outbox WHERE idem_key LIKE 'push:%'");
const an = submitApproval(db, { kind: "plan", title: "虚构计划：明早再说的卡", origin_lane: "feishu:wb:th_smk4" });
db.tx(() => {
  enqueue(db, { cat: "notice", ref: "notice:smknight1", lane: "task:smk7", text: "虚构通知：夜里 CI 第 3 次红" });
  enqueue(db, { cat: "owner_followup", ref: "timer:smknight", lane: "feishu:dm:owner", text: "到点了：虚构的吃药提醒" });
});
await until(() => pq("approval", `approval:${an}`)?.state === "night" && pq("notice", "notice:smknight1")?.state === "night" && pq("owner_followup", "timer:smknight")?.state === "sent", 5000, "night judged");
const of = pq("owner_followup", "timer:smknight")!;
ok(fcmFor(of.id).length === 1 && pushOut(of.id).length === 1 && fcmSent.length === fcmN0 + 1 && count("SELECT COUNT(*) AS n FROM outbox WHERE idem_key LIKE 'push:%'") === outN0 + 1,
  "night: a card and a notice only recorded (state night); my own follow-up (night_allow) still goes, FCM and Feishu");
gate();
await sleep(50);
db.tx(() => enqueue(db, { cat: "task_end", ref: "task:smk8:done", lane: "task:smk8", text: "虚构任务 smk8 完成" }));
await until(() => pq("task_end", "task:smk8:done")?.state === "sent", 5000, "day again");
ok(pq("approval", `approval:${an}`)?.state === "night" && pq("notice", "notice:smknight1")?.state === "night", "the night is over: what it kept still waits for the morning report, not pushed by day");
await ctl("act", { dev: "desk", fn: "markRead", args: ["task", "smk8"], wait: 15_000 });

// ── 10 省心 ──
// 5 s, not 15: the write settles when the stream reaches its seq, and its last row (config_changes) isn't streamed —
// the pump now says so with a beat at once instead of at the next 20 s one
const es = await ctl("act", { dev: "phone", fn: "setEase", args: [true], wait: 5000 });
await until(async () => (await get("desk", "ease", "ease"))?.on === true, 5000, "ease on the desktop");
ok(es.result?.ok && count("SELECT COUNT(*) AS n FROM config_changes WHERE file = 'ease'") === 1, "省心 on from the phone; the desktop's store has it; one config_changes row");
db.tx(() => {
  enqueue(db, { cat: "tidy", ref: "matter_review:smk1", lane: "feishu:dm:owner", text: "今天的整理：3 条（虚构）" });
  enqueue(db, { cat: "ask", ref: "approval:smk_ease_ask", lane: "feishu:wb:th_smk5", text: "等你回：省心时的虚构问题" });
});
await until(() => pq("ask", "approval:smk_ease_ask")?.state === "sent" && pq("tidy", "matter_review:smk1")?.state !== "wait", 5000, "ease judged");
ok(pq("tidy", "matter_review:smk1")?.state === "void" && pushOut(pq("tidy", "matter_review:smk1")!.id).length === 0 && fcmFor(pq("tidy", "matter_review:smk1")!.id).length === 0,
  "省心: the tidy card isn't pushed anywhere");
ok(pushOut(pq("ask", "approval:smk_ease_ask")!.id).length === 1 && fcmFor(pq("ask", "approval:smk_ease_ask")!.id).length === 1, "…等你回 still is (FCM and Feishu)");

// ── 11 the morning report takes what the night and the cap kept ──
const seen0 = llm.seen.length;
const moved = db.run("UPDATE timers SET due_at = ? WHERE kind = 'schedule' AND job = 'morning' AND status = 'pending'", Date.now() - 1000).changes;
ok(moved === 1, "the morning job's time moved to now (the seeded jobs.yaml has do: morning)");
await until(() => count("SELECT COUNT(*) AS n FROM inbox WHERE source = 'job' AND source_msg_id LIKE 'morning:%'") === 1, 45_000, "the morning job fired (scheduler tick ≤ 30 s)");
await until(() => llm.seen.slice(seen0).some((s) => lastUser(s.body).includes("【早报")), 20_000, "the morning run asked the model");
const morningIn = lastUser(llm.seen.slice(seen0).find((s) => lastUser(s.body).includes("【早报"))!.body);
ok(morningIn.includes("省心中 · 第 1 天") && morningIn.includes("有 1 条待整理") && morningIn.includes("夜里来的（3 条")
  && morningIn.includes("明早再说的卡") && morningIn.includes("夜里 CI 第 3 次红") && morningIn.includes("虚构通知 3"),
  "the morning report's facts: 省心中 · 第 1 天 on top, the held tidy card counted, 夜里来的 (the night's card and notice, the notice over the cap)");
await until(() => count("SELECT COUNT(*) AS n FROM outbox WHERE channel = 'feishu' AND payload = ?", MORNING_REPLY) === 1, 20_000, "the morning report in my DM");
ok(["notice:smkcap3", "notice:smknight1", `approval:${an}`].every((r) => { const row = db.one<{ state: string; sent_json: string }>("SELECT state, sent_json FROM push_queue WHERE ref = ?", r); return row?.state === "done" && row.sent_json.includes('"morning"'); })
  && [pq("notice", "notice:smkcap3")!.id, pq("notice", "notice:smknight1")!.id, pq("approval", `approval:${an}`)!.id].every((id) => pushOut(id).length === 0 && fcmFor(id).length === 0),
  "the report went to my DM; the rows it took are done (via morning), never pushed on their own");
await ctl("act", { dev: "phone", fn: "setEase", args: [false], wait: 15_000 });

// ── 12 alerts, tokens, the log ──
// Sentinel's own finding needs a broken host; its sink (main.ts sentinelAlert, the function Sentinel is built with) gets one
const fcmA = fcmSent.length, open0 = openCount(db);
sentinelAlert(db)("alert_security", "虚构告警：有人用旧设备的钥匙连了三次");
await until(() => db.one<{ s: string }>("SELECT state AS s FROM push_queue WHERE cat = 'alert_security' ORDER BY id DESC LIMIT 1")?.s === "done", 5000, "the alert sent");
const al = db.one<{ id: number }>("SELECT id FROM push_queue WHERE cat = 'alert_security' ORDER BY id DESC LIMIT 1")!;
const alOut = pushOut(al.id);
ok(fcmSent.length === fcmA + 1 && fcmFor(al.id).length === 1 && alOut.some((o) => o.channel === "feishu" && JSON.parse(o.target_json).outlet === "admin")
  && alOut.some((o) => o.channel === "client") && openCount(db) === open0 && !alOut.some((o) => o.payload.includes("等你的共")),
  "a security alert while away: through push_queue to FCM and the admin chat (D1), the client copy too; done at once, not one of 「N 条」");
const alerts = db.all<{ id: number; state: string }>("SELECT id, state FROM push_queue WHERE cat LIKE 'alert_%'");
ok(alerts.every((a) => a.state === "done" && pushOut(a.id).some((o) => o.channel === "feishu" && JSON.parse(o.target_json).outlet === "admin")),
  `every alert in push_queue (${alerts.length}) went to the admin chat`);
const everything = logLines.join("\n") + JSON.stringify(db.all("SELECT * FROM change_log")) + JSON.stringify(db.all("SELECT * FROM client_ops")) + JSON.stringify(db.all("SELECT * FROM outbox"));
ok(!everything.includes(TOK1) && !everything.includes(TOK2) && !everything.includes("fake-access-token"), "the FCM tokens are in no log line, change_log, client_ops or outbox row");
ok(jwtOk >= 1 && jwtBad === 0 && otherHosts === 0, `the real FCM sender signed its JWT with the service account (${jwtOk} exchange, verified), called nothing else; ${fcmSent.length} FCM messages in all`);

ending = true;
client.stdin!.end();
await sleep(300);
client.kill();
await hub.close();
relay.kill("SIGTERM");
await llm.close();
ok(true, "hub, relay and clients stopped");
process.exit(0);
