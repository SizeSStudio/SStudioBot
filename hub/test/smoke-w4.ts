// W4 acceptance smoke (09 「W4」 验收) on a fresh home: hub/test/test-home.sh hub/test/smoke-w4.ts <port>.
// The relay as its own process on 127.0.0.1:<port> behind a WS tap, the hub booted with relay on, a client device on
// the stream (fake-device.ts: what the App sends), and the real node (node/src/cli.ts) as a subprocess paired through
// the relay, with the scripted Codex, pi and ACP stand-ins (node/test/fakes/fake-agent.ts) and a fake `gh` on its
// PATH. Walks the W4 list item by item:
//   dispatch → steps, the running diff and the final diff reach the client while it runs · permission → 看一眼 card
//   → my answer takes effect (allow, a reject, a message alone counts as no) · steer: Codex and pi in the turn, ACP
//   next turn and the API says so · the node SIGKILLed (mid-turn, and on a card) → 「需要你处理」 → my message resumes
//   the same session · CI red on 3 heads → 3 wake-ups of the same session, a notice on the 3rd · quota → the hub's
//   own timer resumes it · usage.source = node · the node's key on /api/v1: 403 · the sbot MCP ad hoc: 403 · self-
//   upgrade from a local origin in this home: a good sha switches, a crashing one and one that can't reach the hub
//   roll back inside 30 s (+ the restart), a sha off main is refused · the relay saw no plaintext.
// Loopback only; fictional data; nothing installed (the "installed" node root is a directory in this home, run by a
// restart loop standing in for systemd / launchd). Every wait is time-boxed. The node is spawned, never imported.
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createHash, createPrivateKey, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { DeviceKey, auth, pair, settle, type Channel } from "./fake-device.ts";
import { startTap } from "./ws-tap.ts";
import { useCrypto } from "../../protocol/noise/crypto.ts";
import { nodeAead, nodeDh } from "../../protocol/noise/node-crypto.ts";
import { DATA, OPEN, decodeEnvelope } from "../../protocol/envelope.ts";
import { decodePairCode } from "../../protocol/pair.ts";
import { InviteRes } from "../../protocol/api/devices.ts";
import { home } from "../src/home.ts";
import { boot } from "../src/main.ts";
import { adminRequest } from "../src/admin-socket.ts";
import { setAdminSink } from "../src/notify.ts";
import { setQuiet } from "../src/log.ts";
import { Scheduler } from "../src/timers/schedule.ts";
import { loadOrCreateHubKey } from "../src/link/keys.ts";

let step = 0;
const cleanup: (() => void)[] = [];
const t0 = Date.now();
function ok(cond: unknown, what: string): asserts cond {
  step++;
  const s = ((Date.now() - t0) / 1000).toFixed(0).padStart(4);
  if (!cond) { console.log(`✗ ${step}. [${s}s] ${what}`); for (const c of cleanup) { try { c(); } catch { /* going anyway */ } } process.exit(1); }
  console.log(`✓ ${step}. [${s}s] ${what}`);
}
const until = async (cond: () => boolean, ms: number, what: string) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) ok(false, `timed out after ${ms} ms: ${what}`); await sleep(25); }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

setQuiet(true);
useCrypto({ aead: nodeAead, dh: nodeDh });
const PORT = Number(process.env.SBOT_PORT ?? 7831);
const GOAL = "把示例仓库 README 的第二段改通顺";
const APP = join(import.meta.dirname, "..", "..");
const CLI = join(APP, "node", "src", "cli.ts");
const FAKE = join(APP, "node", "test", "fakes", "fake-agent.ts");
chmodSync(FAKE, 0o755);
// global hard stop: a hang anywhere fails the run instead of holding the port
setTimeout(() => ok(false, "the whole smoke took over 20 minutes"), 20 * 60_000).unref();

// ── the home, the relay, the hub ──
const h = home();
ok(!existsSync(h.db), `fresh home ${h.root}`);
mkdirSync(h.config, { recursive: true });
const hubKey = loadOrCreateHubKey(h.keys);
const token = randomBytes(24).toString("base64url");
const relayConf = join(h.root, "relay.yaml");
writeFileSync(relayConf, [
  `listen: { host: 127.0.0.1, port: ${PORT} }`,
  "hubs:",
  `  - { hub_pk: "${hubKey.publicB64u}", token_hash: "${createHash("sha256").update(token).digest("hex")}" }`,
  "limits: { conn_per_min: 100000, auth_fail_max: 100000 }",
  "",
].join("\n"));
const relayLog: string[] = [];
const relay: ChildProcess = spawn(process.execPath, [join(APP, "relay/src/main.ts")], { env: { PATH: process.env.PATH ?? "", RELAY_CONFIG: relayConf }, stdio: ["ignore", "pipe", "pipe"] });
cleanup.push(() => relay.kill("SIGKILL"));
relay.stdout!.on("data", (d: Buffer) => relayLog.push(...d.toString().split("\n").filter(Boolean)));
relay.stderr!.on("data", (d: Buffer) => relayLog.push(`stderr: ${d.toString()}`));
await until(() => relayLog.some((l) => l.includes('"ev":"listening"')), 10_000, "relay listening");
const tap = await startTap(() => PORT);
writeFileSync(join(h.config, "console.yaml"), `relay:\n  enabled: true\n  url: ws://127.0.0.1:${tap.port}/v1/hub\n`);
writeFileSync(join(h.config, "people.yaml"), "owner:\n  name: 小测\n  ids:\n    github: smkw4-owner\n");
writeFileSync(h.secrets, `RELAY_TOKEN=${token}\n`, { mode: 0o600 });
const hub = await boot(h, { proxyPort: 0 });
cleanup.push(() => { void hub.close(); });
const db = hub.db;
const notices: string[] = [];
setAdminSink((t) => { notices.push(t); });
await until(() => hub.link.relay?.connected === true, 10_000, "hub registered");
ok(true, `relay on 127.0.0.1:${PORT}, hub registered through the tap`);
const peer = `ws://127.0.0.1:${tap.port}/v1/peer`;
const invite = async (role: "client" | "node") => InviteRes.parse((await adminRequest(h.run, "POST", "/api/v1/devices/invites", { role })).body).link;
const task = (id: string) => db.one<Record<string, any>>("SELECT * FROM tasks WHERE id = ?", id)!;
const items = (id: string) => db.all<{ kind: string; name: string | null; body_json: string | null; status: string }>("SELECT kind, name, body_json, status FROM run_items WHERE lane = ? ORDER BY id", `task:${id}`);
// what the agent said: its words reach the client as deltas of the task's runs (the stored message is the last one)
const said = (id: string, re: RegExp) => {
  const rs = new Set(db.all<{ id: unknown }>("SELECT id FROM runs WHERE task_id = ?", id).map((r) => String(r.id)));
  const live = (cl.frames as { t: string; run?: unknown; text?: string }[]).filter((f) => f.t === "delta" && rs.has(String(f.run))).map((f) => f.text ?? "").join("");
  return re.test(live) || items(id).some((i) => i.kind === "assistant" && re.test(i.body_json ?? ""));
};
const runs = (id: string) => db.one<{ n: number }>("SELECT COUNT(*) AS n FROM runs WHERE task_id = ?", id)!.n;

// the client (it starts tasks, answers cards and steers, like the App), on the stream
const ck = new DeviceKey();
const cp = await pair(decodePairCode(await invite("client")), ck, "冒烟手机");
ok((await settle(cp)) === "open", "client paired through the relay");
cp.close(); await cp.closed;
const cl: Channel = await auth(peer, hubKey.publicB64u, ck);
ok((await settle(cl)) === "open", "client reconnected");
const b0 = await cl.req("POST", "/api/v1/bootstrap", {});
ok((await cl.req("POST", "/api/v1/stream", { after: b0.body.seq })).status === 200, "client stream open");
let opN = 0;
const op = () => ({ client_op_id: `smkw4-op-${++opN}-${randomBytes(4).toString("hex")}` });

// ── the node machine: its own dirs, the fake agents, a fake gh, a demo repo ──
const nroot = join(h.root, "node-machine");
const conf = join(nroot, "conf"), state = join(nroot, "state"), fakeLog = join(nroot, "fake.log"), ghDir = join(nroot, "gh");
mkdirSync(conf, { recursive: true });
mkdirSync(join(nroot, "bin"), { recursive: true });
mkdirSync(ghDir, { recursive: true });
writeFileSync(join(conf, "node.yaml"), [
  `only: [codex, pi, "acp:fake"]`,
  "agents:",
  `  codex: { bin: ${JSON.stringify(FAKE)}, args: [codex] }`,
  `  pi: { bin: ${JSON.stringify(FAKE)}, args: [pi] }`,
  `  acp: [{ name: fake, cmd: [${JSON.stringify(FAKE)}, acp] }]`,
  "",
].join("\n"));
// the node's own `gh` (05: CI through the node's login): answers from files this smoke writes, logs every call
writeFileSync(join(nroot, "bin", "gh"), `#!/bin/sh
echo "gh $*" >> "$FAKE_GH/calls.log"
case "$1 $2" in
  "pr view") cat "$FAKE_GH/view.json" ;;
  "pr checks") cat "$FAKE_GH/checks.json"; exit "$(cat "$FAKE_GH/checks.code")" ;;
  "run view") cat "$FAKE_GH/run.log" ;;
  *) echo "fake gh: $*" >&2; exit 2 ;;
esac
`, { mode: 0o755 });
const repo = join(nroot, "repo");
mkdirSync(repo);
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=测试", "-c", "user.email=sbot@localhost", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...a], { cwd, encoding: "utf8" }).trim();
gitIn(repo, "init", "-q", "-b", "main");
writeFileSync(join(repo, "README.md"), "示例仓库\n\n第二段太长了，读着累。\n");
gitIn(repo, "add", "."); gitIn(repo, "commit", "-q", "-m", "初始");
// none of the hub's SBOT_* (SBOT_HOME would make it the local node): a remote machine's environment
const nenv: Record<string, string> = {
  PATH: `${join(nroot, "bin")}:${process.env.PATH ?? ""}`, HOME: nroot, LANG: "C.UTF-8", SBOT_NODE_CONFIG: conf, SBOT_NODE_STATE: state,
  SBOT_NODE_KEYSTORE: "file", SBOT_NODE_CWD: nroot, SBOT_LOG: "off", FAKE_LOG: fakeLog, FAKE_GH: ghDir,
};
const fakeLogText = () => (existsSync(fakeLog) ? readFileSync(fakeLog, "utf8") : "");
const cli = (args: string[]) => new Promise<{ code: number; out: string; err: string }>((done) => {
  const p = spawn(process.execPath, [CLI, ...args], { env: nenv, stdio: ["ignore", "pipe", "pipe"] });
  let out = "", err = "";
  p.stdout!.on("data", (d) => (out += d)); p.stderr!.on("data", (d) => (err += d));
  p.on("exit", (code) => done({ code: code ?? -1, out, err }));
});

// ── 1 pairing through the relay, hello ──
const pr = await cli(["pair", await invite("node"), "--name", "冒烟节点"]);
ok(pr.code === 0 && /配好了/.test(pr.out), `sbot-node pair: ${pr.out.split("\n")[0] || pr.err.trim()}`);
const NODE = String(JSON.parse(readFileSync(join(conf, "hub.json"), "utf8")).device_id);
let node: ChildProcess | undefined;
const startNode = () => {
  const c = spawn(process.execPath, [CLI, "run"], { env: nenv, stdio: ["ignore", "ignore", "pipe"] });
  c.stderr!.on("data", () => {});
  cleanup.push(() => c.kill("SIGKILL"));
  node = c;
};
const killNode = async () => { const c = node!; c.kill("SIGKILL"); await new Promise((r) => c.once("exit", r)); };
startNode();
await until(() => hub.nodes.online(NODE), 15_000, "node online");
const caps = JSON.parse(db.one<{ caps_json: string }>("SELECT caps_json FROM nodes WHERE device_id = ?", NODE)!.caps_json);
ok(caps.codex?.steer === true && caps.pi?.steer === true && caps["acp:fake"]?.steer === false && caps.pi?.permissions === false,
  `node online: agents ${Object.keys(caps).join(", ")}; steer codex/pi yes, ACP no; pi says it has no permissions (照实报)`);

// the client's stream from a mark on: [kind, data] in arrival order
type F = { t: string; entity?: string; id?: unknown; data?: any; text?: string };
const since = (mark: number) => (cl.frames as F[]).slice(mark);
const start = async (goal: string, agent: string) => {
  const r = await cl.req("POST", "/api/v1/tasks", { goal, node: NODE, agent, repo }, op());
  const id = (r.body as any)?.task?.id as string;
  ok(r.status === 200 && !!id, `task ${id} (${agent}) from the client: ${goal.slice(0, 30)}`);
  return id;
};
const pending = (id: string) => db.one<{ id: number; draft_version: number; request_json: string; options_json: string; status: string }>("SELECT id, draft_version, request_json, options_json, status FROM approvals WHERE task_id = ? AND status = 'pending' ORDER BY id DESC", id);
const decideOnClient = (a: { id: number; draft_version: number }, option_id: string) =>
  cl.req("POST", `/api/v1/approvals/${a.id}/decide`, { action: "answer", option_id, draft_version: a.draft_version }, op());

// ── 2 dispatch: steps and diffs live on the client; a permission card; my allow takes effect ──
const mark2 = cl.frames.length;
const t1 = await start(`EDIT ASK PR SLOW ${GOAL}`, "codex");
await until(() => !!pending(t1), 20_000, "permission card");
const card1 = pending(t1)!;
ok(task(t1).status === "waiting" && /rm -rf build/.test(card1.request_json) && !/always/.test(card1.options_json), "the agent asked → 看一眼 card with the full command (no 「always」), task waiting");
await until(() => since(mark2).some((f) => f.t === "ev" && f.entity === "approval" && String(f.id) === String(card1.id)), 5000, "card on the client");
const liveSteps = since(mark2).filter((f) => f.t === "ev" && f.entity === "item" && f.data?.kind === "tool");
const liveDiff = since(mark2).filter((f) => f.t === "ev" && f.entity === "item" && f.data?.name === "diff");
ok(liveSteps.some((f) => /rm -rf build/.test(JSON.stringify(f.data))) && liveDiff.length >= 1, `while it runs: ${liveSteps.length} tool step(s) and ${liveDiff.length} running diff on the client, before any answer`);
const dr = await decideOnClient(card1, "allow_once");
ok(dr.status === 200 && db.one<{ status: string }>("SELECT status FROM approvals WHERE id = ?", card1.id)?.status === "approved", "I answer 这次可以 on the client (POST decide over the relay)");
await until(() => said(t1, /allowed/), 10_000, "agent heard allow");
ok(true, "…the agent heard allow (its next words: allowed)");
await until(() => task(t1).status === "done", 20_000, "t1 done");
const sawDone = () => since(mark2).some((f) => f.t === "ev" && f.entity === "task" && f.data?.status === "done" && !!f.data?.diff_blob);
await until(sawDone, 5000, "the client got the done task");
const doneAt = since(mark2).findIndex((f) => f.t === "ev" && f.entity === "task" && f.data?.status === "done");
const firstStep = since(mark2).findIndex((f) => f.t === "ev" && f.entity === "item" && f.data?.kind === "tool");
const deltas = since(mark2).filter((f) => f.t === "delta").map((f) => f.text ?? "").join("");
ok(firstStep >= 0 && doneAt > firstStep && /完成了/.test(deltas), `live order on the client: first step at frame ${firstStep}, done at ${doneAt}; deltas joined: ${JSON.stringify(deltas.slice(0, 40))}`);
const ref1 = String(task(t1).diff_ref ?? "");
const blob = ref1.startsWith("blob:") ? await cl.req("GET", `/api/v1/blobs/${ref1.slice(5)}`, undefined) : undefined;
const blobText = blob?.status === 200 ? Buffer.from(String((blob.body as any)?.data_b64 ?? ""), "base64").toString("utf8") : "";
ok(/^blob:/.test(ref1) && /第二段改成了三句短句/.test(blobText) && /progress\.md/.test(blobText), `final diff (git, in the workdir) stored as ${ref1.slice(0, 17)}…, the client pulls it over the relay: ${blobText.split("\n").length} lines, README and progress.md`);
ok(since(mark2).some((f) => f.t === "ev" && f.entity === "task" && f.data?.diff_blob?.ref === ref1), "…and the task on the client carries it (diff_blob)");
const pr1 = db.one<{ id: number; number: number; url: string }>("SELECT id, number, url FROM task_prs WHERE task_id = ?", t1);
ok(pr1?.number === 42, "the PR the agent opened (gh pr create) is recorded: task_prs");
const u1 = db.one<{ source: string; device_id: string; input_tokens: number }>("SELECT * FROM usage WHERE task_id = ?", t1);
ok(u1?.source === "node" && u1.device_id === NODE && u1.input_tokens === 12, "usage recorded: source node, this device, the agent's tokens");

// ── 3 a reject ──
const t2 = await start(`ASK ${GOAL}`, "codex");
await until(() => !!pending(t2), 20_000, "card 2");
ok((await decideOnClient(pending(t2)!, "reject_once")).status === 200, "I answer 不行 on the client");
await until(() => said(t2, /denied/), 10_000, "agent heard no");
await until(() => task(t2).status === "done", 10_000, "t2 ends");
ok(db.one<{ status: string }>("SELECT status FROM approvals WHERE task_id = ?", t2)?.status === "rejected", "…the card is rejected and the agent heard no (denied), the turn ended");

// ── 4 a message alone while it waits: the card counts as a no, the words go into the same turn ──
const t3 = await start(`ASK SLOW ${GOAL}`, "codex");
await until(() => !!pending(t3), 20_000, "card 3");
const c3 = pending(t3)!;
const s3 = await cl.req("POST", `/api/v1/tasks/${t3}/steer`, { text: "别删 build，换个办法" }, op());
const a3 = db.one<{ status: string; decided_by: string }>("SELECT status, decided_by FROM approvals WHERE id = ?", c3.id)!;
ok(s3.status === 200 && (s3.body as any)?.applied === true && a3.status === "rejected" && /owner_message/.test(a3.decided_by), `my words with no answer: card rejected (${a3.decided_by}), the message steered into this turn (applied)`);
await until(() => said(t3, /denied/) && said(t3, /steered:别删 build/), 10_000, "agent heard no, then my words");
ok(true, "…the agent heard no first, then my words in the same turn");
await until(() => task(t3).status === "done", 10_000, "t3 done");

// ── 5 steer: Codex and pi in the turn; ACP next turn and the answer says so ──
const steerIn = async (id: string, text: string) => {
  await until(() => task(id).status === "running", 10_000, `${id} running`);
  await sleep(300);
  return cl.req("POST", `/api/v1/tasks/${id}/steer`, { text }, op());
};
const t4 = await start(`SLOW ${GOAL}`, "codex");
const s4 = await steerIn(t4, "顺便改标题");
await until(() => /codex steer true/.test(fakeLogText()), 10_000, "codex steer");
ok(s4.status === 200 && (s4.body as any).applied === true, "Codex: steer applied in the turn (turn/steer with the running turn's id)");
await until(() => task(t4).status === "done", 10_000, "t4 done");
const mark5 = cl.frames.length;
const t5 = await start(`SLOW ${GOAL}`, "pi");
const s5 = await steerIn(t5, "顺便改标题二");
await until(() => since(mark5).some((f) => f.t === "delta" && /steered:顺便改标题二/.test(f.text ?? "")), 10_000, "pi steered text on the client");
ok(s5.status === 200 && (s5.body as any).applied === true && /pi steer/.test(fakeLogText()), "pi: steer applied in the turn; the client saw the agent take it");
await until(() => task(t5).status === "done", 10_000, "t5 done");
const t6 = await start(`SLOW ${GOAL}`, "acp:fake");
const s6 = await steerIn(t6, "下一轮再看第三段");
const v6 = await cl.req("GET", `/api/v1/tasks/${t6}`, undefined);
const queued6 = (v6.body as any)?.task?.queued_steers ?? (v6.body as any)?.queued_steers;
ok(s6.status === 200 && (s6.body as any).applied === false && (s6.body as any).queued === true && queued6 === 1, `ACP: {applied:false, queued:true}, the task shows ${queued6} queued (the App says 「这一轮接不了，排到下一轮开头」)`);
await until(() => said(t6, /好的：下一轮再看第三段/), 15_000, "ACP took it next turn");
await until(() => task(t6).status === "done", 15_000, "t6 done");
ok(runs(t6) === 2, `…the next turn carried it (${runs(t6)} runs, the agent answered it), done`);

// ── 6 the node killed mid-turn → 「需要你处理」 → my message resumes the same session ──
const t7 = await start(`SLOW ${GOAL}`, "codex");
await until(() => task(t7).status === "running" && !!task(t7).session_ref, 10_000, "t7 running");
const ref7 = String(task(t7).session_ref);
await sleep(300);
await killNode();
await until(() => task(t7).status === "waiting_node", 10_000, "waiting_node");
ok(true, "node SIGKILLed mid-turn → 等这台机器 (waiting_node)");
startNode();
await until(() => hub.nodes.online(NODE), 20_000, "node back");
await until(() => task(t7).status === "interrupted", 10_000, "interrupted");
const v7 = await cl.req("GET", `/api/v1/tasks/${t7}`, undefined);
ok(((v7.body as any)?.task?.needs_you ?? (v7.body as any)?.needs_you) === true, "restarted; its hello holds the session as released → interrupted, 「需要你处理」 on the client");
await cl.req("POST", `/api/v1/tasks/${t7}/steer`, { text: "继续" }, op());
await until(() => fakeLogText().includes(`codex resume ${ref7}`), 15_000, "resume on the agent");
await until(() => task(t7).status === "done", 15_000, "t7 done");
ok(task(t7).session_ref === ref7 && Number(task(t7).attempt) === 2, `my message resumed the same session (thread/resume ${ref7.slice(0, 11)}), attempt 2, done`);

const t8 = await start(`ASK ${GOAL}`, "codex");
await until(() => !!pending(t8), 20_000, "card 8");
const c8 = pending(t8)!, ref8 = String(task(t8).session_ref);
await killNode();
startNode();
await until(() => hub.nodes.online(NODE), 20_000, "node back 2");
await until(() => task(t8).status === "interrupted", 10_000, "t8 interrupted");
ok(db.one<{ status: string }>("SELECT status FROM approvals WHERE id = ?", c8.id)?.status === "invalidated", "killed while a card was open: the card is void, the task needs me");
await cl.req("POST", `/api/v1/tasks/${t8}/steer`, { text: "可以，接着做" }, op());
await until(() => fakeLogText().includes(`codex resume ${ref8}`) && task(t8).status === "done", 15_000, "t8 resumed");
ok(task(t8).session_ref === ref8, "…my answer resumed the same session");

// ── 7 CI: red on three heads → three wake-ups of the same session, a notice on the third ──
// the hub's timer, due now: the hub's own scheduler (every 30 s) fires it, or a tick here when `now` is set
const fire = async (id: string, opName: string, now: boolean) => {
  db.run("UPDATE timers SET due_at = ? WHERE status = 'pending' AND kind = 'task' AND task_id = ? AND json_extract(payload_json, '$.op') = ?", Date.now() - 1, id, opName);
  if (now) new Scheduler().tick();
};
const ghCalls = () => (existsSync(join(ghDir, "calls.log")) ? readFileSync(join(ghDir, "calls.log"), "utf8") : "");
const ref1s = String(task(t1).session_ref);
const turnStarts = () => (fakeLogText().match(/^codex turn\/start$/gm) ?? []).length;
for (const [i, head] of ["r1", "r2", "r3"].entries()) {
  writeFileSync(join(ghDir, "view.json"), JSON.stringify({ state: "OPEN", headRefOid: head }));
  writeFileSync(join(ghDir, "checks.json"), JSON.stringify([{ name: "test", state: "FAILURE", bucket: "fail", link: `https://github.com/demo-org/demo-repo/actions/runs/10${i}/job/1` }]));
  writeFileSync(join(ghDir, "checks.code"), "1");
  writeFileSync(join(ghDir, "run.log"), `test\tcase ${i + 1} failed: expected 3 got 4\n`);
  const runsBefore = runs(t1), startsBefore = turnStarts();
  await fire(t1, "ci", i > 0);
  await until(() => runs(t1) === runsBefore + 1 && task(t1).status === "done" && turnStarts() > startsBefore, 45_000, `CI wake ${i + 1}`);
  ok(task(t1).session_ref === ref1s, `CI red on head ${head} → the node ran gh (pr view, checks, run view --log-failed), the hub woke the same session`);
}
ok(/gh pr checks .*pull\/42/.test(ghCalls()) && /gh run view 102 --log-failed/.test(ghCalls()), "…the node queried CI with its own gh, the failed log fetched by run id");
const lastCi = db.one<{ payload_json: string }>("SELECT payload_json FROM inbox WHERE lane = ? AND source = 'ci' ORDER BY id DESC", `task:${t1}`);
ok(/CI 红了（test）/.test(lastCi?.payload_json ?? "") && /case 3 failed/.test(lastCi?.payload_json ?? ""), "…the wake-up carries the failed check and the log's tail");
ok(db.one<{ cat: string }>("SELECT cat FROM push_queue WHERE ref = ?", `task_pr:${pr1!.id}:red:3`)?.cat === "notice" && !db.one("SELECT 1 FROM push_queue WHERE ref = ?", `task_pr:${pr1!.id}:red:2`), "…the third red in a row → a notice (push_queue), none on the first two");
const runs1 = runs(t1);
await fire(t1, "ci", true);
await sleep(1500);
ok(runs(t1) === runs1, "the same head still red: looked at, no fourth wake-up");

// ── 8 quota → queued until the reset → the hub's own timer resumes the same session ──
const t9 = await start(`QUOTA ${GOAL}`, "codex");
await until(() => task(t9).status === "queued" && !!task(t9).quota_until, 20_000, "queued on quota");
const until9 = Number(task(t9).quota_until), ref9 = String(task(t9).session_ref);
ok(until9 > Date.now() + 50 * 60_000 && until9 < Date.now() + 70 * 60_000, "quota → queued until the agent's reset time (≈ 1 h, its seconds → ms)");
await until(() => /codex/.test(db.one<{ quota_json: string }>("SELECT quota_json FROM nodes WHERE device_id = ?", NODE)?.quota_json ?? ""), 10_000, "node quotas");
const runs9 = runs(t9);
await fire(t9, "resume", false);
await until(() => runs(t9) === runs9 + 1 && task(t9).status === "done", 45_000, "the hub's timer resumed it");
ok(task(t9).session_ref === ref9 && !!db.one("SELECT 1 FROM push_queue WHERE ref = ?", `task:${t9}:resumed:${until9}`), "at the reset time the hub's scheduler gave the same session a turn, done, and told me");

// ── 9 usage ──
const usage = db.all<{ source: string; device_id: string }>("SELECT source, device_id FROM usage");
ok(usage.length >= 8 && usage.every((u) => u.source === "node" && u.device_id === NODE), `usage: ${usage.length} rows, every one source node, this device`);

// ── 10 the sbot MCP ad hoc (an agent I started myself): mcp_open is off → 403 ──
const mcp = spawn(process.execPath, [CLI, "mcp"], { env: { ...nenv, SBOT_NODE_CTL: join(state, "ctl.sock") }, stdio: ["pipe", "pipe", "ignore"] });
cleanup.push(() => mcp.kill("SIGKILL"));
let mout = "";
const mgot = new Map<number, (r: any) => void>();
mcp.stdout!.setEncoding("utf8");
mcp.stdout!.on("data", (c: string) => { mout += c; let i: number; while ((i = mout.indexOf("\n")) >= 0) { const l = JSON.parse(mout.slice(0, i)); mout = mout.slice(i + 1); mgot.get(l.id)?.(l); } });
const mrpc = (id: number, method: string, params: unknown) => Promise.race([
  new Promise<any>((r) => { mgot.set(id, r); mcp.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); }),
  sleep(15_000).then(() => ({ timeout: true })),
]);
await mrpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } });
const mlist = await mrpc(2, "tools/list", {});
const mcall = await mrpc(3, "tools/call", { name: "submit_report", arguments: { summary: "冒烟" } });
mcp.stdin!.end();
ok(Array.isArray(mlist.result?.tools) && mcall.result?.isError === true && /403|MCP 入口没开/.test(mcall.result.content[0].text), `sbot-node mcp without a session key: tools listed (${mlist.result?.tools?.length}), the call → ${mcall.result?.content?.[0]?.text}`);

// ── 11 the node's own key on /api/v1: 403 (node stopped first, so its connection isn't replaced) ──
node!.kill("SIGTERM");
await new Promise((r) => node!.once("exit", r));
await until(() => !hub.nodes.online(NODE), 10_000, "node offline");
const nodeKey = new DeviceKey(createPrivateKey({ key: Buffer.from(readFileSync(join(conf, "device.key"), "utf8").trim(), "base64"), format: "der", type: "pkcs8" }));
ok(nodeKey.id === NODE, "the smoke speaks as the node (its key file in this home)");
const nd = await auth(peer, hubKey.publicB64u, nodeKey, "node");
ok((await settle(nd)) === "open", "…authenticated as role node");
const walls = await Promise.all([
  nd.req("GET", "/api/v1/tasks", undefined), nd.req("POST", "/api/v1/bootstrap", {}), nd.req("POST", `/api/v1/tasks/${t1}/steer`, { text: "x" }, op()),
  nd.req("POST", `/api/v1/approvals/${card1.id}/decide`, { action: "answer", option_id: "allow_once", draft_version: 1 }, op()),
  nd.req("GET", "/api/v1/nodes", undefined), nd.req("POST", "/node/v1/../api/v1/tasks", {}),
]);
ok(walls.every((r) => r.status === 403), `node → /api/v1 (tasks, bootstrap, steer, decide, nodes, a ../ path): ${walls.map((r) => r.status).join(" ")}`);
nd.close(); await nd.closed;
const asClient = await auth(peer, hubKey.publicB64u, nodeKey, "client");
const asClientState = await settle(asClient);
const asClientReq = asClientState === "open" ? (await asClient.req("GET", "/api/v1/tasks", undefined)).status : 0;
ok(asClientState !== "open" || asClientReq === 403, `…the node's key claiming role client: ${asClientState === "open" ? `channel open, /api/v1 ${asClientReq}` : `refused (${JSON.stringify(asClientState)})`}`);
asClient.close();

// ── 12 self-upgrade: an installed root in this home, a local origin, a restart loop standing in for systemd ──
const up = join(h.root, "upgrade"), origin = join(up, "origin.git"), work = join(up, "work"), root = join(nroot, "inst");
mkdirSync(work, { recursive: true });
execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
// this app's tree as the "repo" (no node_modules, no REVISION): A, B good; C crashes at start; D can't say hello
execFileSync("sh", ["-c", 'tar -C "$1" --exclude=node_modules --exclude=./REVISION -cf - . | tar -C "$2" -xf -', "sh", APP, work]);
gitIn(work, "init", "-q", "-b", "main");
gitIn(work, "add", "-A"); gitIn(work, "commit", "-q", "-m", "A");
const shaA = gitIn(work, "rev-parse", "HEAD");
writeFileSync(join(work, "node", "UPGRADE-SMOKE.md"), "B\n");
gitIn(work, "add", "-A"); gitIn(work, "commit", "-q", "-m", "B");
const shaB = gitIn(work, "rev-parse", "HEAD");
const mainTs = join(work, "node", "src", "main.ts");
const orig = readFileSync(mainTs, "utf8");
const ROLLBACK_LINE = 'if (boot.rollback) { log("upgrade trial failed: rolled back"); process.exit(up.EXIT_RESTART); }';
ok(orig.includes(ROLLBACK_LINE) && orig.includes('"/node/v1/hello", hello()'), "the lines the bad releases change are there");
writeFileSync(mainTs, orig.replace(ROLLBACK_LINE, `${ROLLBACK_LINE}\n  throw new Error("smoke-w4: a release that crashes after startup");`));
gitIn(work, "add", "-A"); gitIn(work, "commit", "-q", "-m", "C crashes");
const shaC = gitIn(work, "rev-parse", "HEAD");
writeFileSync(mainTs, orig.replace('"/node/v1/hello", hello()', '"/node/v1/hellx", hello()'));
gitIn(work, "add", "-A"); gitIn(work, "commit", "-q", "-m", "D never says hello");
const shaD = gitIn(work, "rev-parse", "HEAD");
gitIn(work, "checkout", "-q", "-b", "side", shaB);
writeFileSync(join(work, "node", "UPGRADE-SMOKE.md"), "E, never merged\n");
gitIn(work, "add", "-A"); gitIn(work, "commit", "-q", "-m", "E off main");
const shaE = gitIn(work, "rev-parse", "HEAD");
gitIn(work, "push", "-q", origin, "main", "side");
ok(true, `local origin: A ${shaA.slice(0, 8)} · B ${shaB.slice(0, 8)} · C ${shaC.slice(0, 8)} (crashes) · D ${shaD.slice(0, 8)} (no hello) on main, E ${shaE.slice(0, 8)} off main`);

// release A the way deploy/node/install.sh makes the first one (clone, archive, REVISION, npm ci, selftest, swap)
gitIn(up, "clone", "-q", origin, join(root, "repo"));
const relA = join(root, "releases", shaA), tmpA = join(root, "releases", `.tmp-${shaA}`);
mkdirSync(tmpA, { recursive: true });
execFileSync("sh", ["-c", 'git -C "$1" -c core.hooksPath=/dev/null archive "$2" | tar -x -C "$3"', "sh", join(root, "repo"), shaA, tmpA]);
writeFileSync(join(tmpA, "REVISION"), `${shaA}\n`);
const npmT = Date.now();
execFileSync("npm", ["ci", "--ignore-scripts", "--omit=dev", "--no-audit", "--no-fund", "-w", "node", "-w", "protocol"], { cwd: tmpA, env: nenv, stdio: "ignore", timeout: 900_000 });
ok(execFileSync(process.execPath, [join(tmpA, "node", "src", "cli.ts"), "selftest"], { cwd: tmpA, encoding: "utf8" }).includes("selftest ok"), `release A installed (npm ci ${((Date.now() - npmT) / 1000).toFixed(0)} s), self-check ok`);
renameSync(tmpA, relA);
writeFileSync(join(relA, ".ok"), `${Date.now()}\n`);
symlinkSync(relA, join(root, "current"));

const current = () => basename(readlinkSync(join(root, "current")));
const marker = () => { try { return JSON.parse(readFileSync(join(root, "upgrade.json"), "utf8")); } catch { return undefined; } };
const nodeSha = () => String(JSON.parse(db.one<{ extra_json: string }>("SELECT extra_json FROM nodes WHERE device_id = ?", NODE)?.extra_json ?? "{}").sha ?? "");
const extra = () => JSON.parse(db.one<{ extra_json: string }>("SELECT extra_json FROM nodes WHERE device_id = ?", NODE)?.extra_json ?? "{}");
const nodeLog: string[] = [];
// the restart loop: Restart=always, RestartSec=1 (deploy/node/sbot-node.service); each start runs whatever current is
const sup = { stop: false, child: undefined as ChildProcess | undefined, starts: [] as { sha: string; at: number; code?: number | null }[] };
const supervise = () => {
  if (sup.stop) return;
  const rec: { sha: string; at: number; code?: number | null } = { sha: current(), at: Date.now() };
  sup.starts.push(rec);
  const c = spawn(process.execPath, [join(root, "current", "node", "src", "cli.ts"), "run"], { env: { ...nenv, SBOT_LOG: "", SBOT_NODE_ROOT: root }, stdio: ["ignore", "ignore", "pipe"] });
  c.stderr!.on("data", (d: Buffer) => nodeLog.push(...d.toString().split("\n").filter(Boolean)));
  sup.child = c;
  c.on("exit", (code) => { rec.code = code; if (!sup.stop) setTimeout(supervise, 1000); });
};
cleanup.push(() => { sup.stop = true; sup.child?.kill("SIGKILL"); });
// the hub's sha is its REVISION (deploy writes it); a new one reaches the node in the next hello (the hub restarts on
// deploy, every node reconnects): here the hub's side of the relay is cut, as a restart would
const target = (sha: string | null) => {
  if (sha) writeFileSync(join(APP, "REVISION"), `${sha}\nsmoke-w4\n`); else rmSync(join(APP, "REVISION"), { force: true });
  tap.drop("hub");
};
cl.close();
supervise();
await until(() => hub.nodes.online(NODE) && nodeSha() === shaA, 30_000, "installed node A online");
ok(true, "installed node (release A) online through the relay, hello sha A");

target(shaB);
await until(() => hub.nodes.online(NODE) && nodeSha() === shaB, 600_000, "upgraded to B");
ok(current() === shaB && sup.starts.at(-2)?.code === 75 && marker()?.phase === "trial", `hub at B → the node fetched, checked it is on main, built and self-checked B, drained, swapped, exit 75 → B up (${sup.starts.length} starts)`);
await until(() => marker()?.phase === "ok", 40_000, "B trial passed");
ok(true, "…B stayed up 30 s with the hub: trial passed");

const startsC = sup.starts.length;
target(shaC);
await until(() => sup.starts.slice(startsC).some((s) => s.sha === shaC), 600_000, "C started");
const cAt = sup.starts.slice(startsC).find((s) => s.sha === shaC)!.at;
await until(() => hub.nodes.online(NODE) && nodeSha() === shaB && sup.starts.length > startsC + 2, 60_000, "back on B after C");
const backC = Date.now() - cAt;
ok(backC < 30_000 && current() === shaB, `C crashed at start → started again inside its trial → swapped back → B up again ${(backC / 1000).toFixed(1)} s after C first started`);
await until(() => notices.some((n) => n.includes(shaC.slice(0, 12)) && /失败，已退回/.test(n)), 10_000, "upgrade failure notice");
ok(extra().upgrade_failed?.to === shaC && (marker()?.failed ?? []).includes(shaC), "…B's hello said upgrade {from B, to C, ok: false}: a notice to the admin, the node row keeps it, C is on the node's never-again list");
const startsAfterC = sup.starts.length;
tap.drop("hub");
await until(() => hub.nodes.online(NODE), 30_000, "online again");
await sleep(5000);
ok(sup.starts.length === startsAfterC && current() === shaB && !existsSync(join(root, "releases", `.tmp-${shaC}`)), "the hub still says C: the node stays on B, never tries C again");

const startsD = sup.starts.length;
target(shaD);
await until(() => sup.starts.slice(startsD).some((s) => s.sha === shaD), 600_000, "D started");
const dAt = sup.starts.slice(startsD).find((s) => s.sha === shaD)!.at;
await until(() => hub.nodes.online(NODE) && nodeSha() === shaB && sup.starts.length > startsD + 1, 90_000, "back on B after D");
const backD = Date.now() - dAt;
ok(backD < 30_000 + 10_000 && current() === shaB && extra().upgrade_failed?.to === shaD, `D up but no hello for 30 s → swapped back itself → B up again ${(backD / 1000).toFixed(1)} s after D started (30 s trial + restart)`);

target(shaE);
await until(() => nodeLog.some((l) => l.includes("upgrade failed, staying") && l.includes(shaE.slice(0, 12))), 120_000, "E refused");
ok(current() === shaB && !existsSync(join(root, "releases", shaE)) && nodeLog.some((l) => /不在 main 上/.test(l) && l.includes(shaE.slice(0, 12))), "a sha off main (E): refused before anything is built (「这个提交不在 main 上，不升」), still B");
target(null);
sup.stop = true;
sup.child?.kill("SIGTERM");
await sleep(500);

// ── 13 the relay saw nothing ──
const needles = ["/node/v1", "/api/v1", GOAL, "rm -rf build", "顺便改标题", "别删 build", "demo-org/demo-repo", "smkw4-owner", "case 2 failed", shaB];
const leaks = tap.wire.filter(([side, b]) => {
  const env = side === "hub" ? decodeEnvelope(b) : null;
  if (env?.type === OPEN) return false;
  const body = env && env.type === DATA ? Buffer.from(env.payload) : b;
  return needles.some((x) => body.toString("utf8").includes(x) || body.toString("latin1").includes(x));
});
ok(leaks.length === 0, `the tap saw ${tap.wire.length} messages; none carries any of ${needles.length} plaintexts`);
ok(!needles.some((x) => relayLog.join("\n").includes(x)), "relay log: metadata only");

await hub.close();
await tap.close();
relay.kill("SIGTERM");
ok(true, `hub, tap and relay stopped; ${step} checks in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(0);
