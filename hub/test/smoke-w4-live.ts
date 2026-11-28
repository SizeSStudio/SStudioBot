// W4 with a real agent (09 「W4」: Mac 上的 Claude Code), the hub's half: hub/test/test-home.sh hub/test/smoke-w4-live.ts 7831.
// A fresh home, the relay on 127.0.0.1:<port> (no tap: links point at the port itself, so a machine with
// `ssh -L <port>:127.0.0.1:<port>` reaches it as loopback too — no public entry), the hub with relay on. It writes a node
// invite and a client invite into <home>/live/ (0600, one use each; never printed), then waits for a remote node to
// pair and a client (clients/app/test/w4-live-driver.ts) to run a Claude Code task on it to the end, and checks what the
// hub recorded: the steps, the permission card and its answer, the final diff, usage.source = node, no secret on the
// wire it can see. Every wait is time-boxed (the whole run: 25 min).
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { InviteRes } from "../../protocol/api/devices.ts";
import { useCrypto } from "../../protocol/noise/crypto.ts";
import { nodeAead, nodeDh } from "../../protocol/noise/node-crypto.ts";
import { home } from "../src/home.ts";
import { boot } from "../src/main.ts";
import { adminRequest } from "../src/admin-socket.ts";
import { setQuiet } from "../src/log.ts";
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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (cond: () => boolean, ms: number, what: string) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) ok(false, `timed out after ${ms} ms: ${what}`); await sleep(200); }
};

setQuiet(true);
useCrypto({ aead: nodeAead, dh: nodeDh });
const PORT = Number(process.env.SBOT_PORT ?? 7831);
const APP = join(import.meta.dirname, "..", "..");
setTimeout(() => ok(false, "the live run took over 25 minutes"), 25 * 60_000).unref();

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
  "",
].join("\n"));
const relayLog: string[] = [];
const relay: ChildProcess = spawn(process.execPath, [join(APP, "relay/src/main.ts")], { env: { PATH: process.env.PATH ?? "", RELAY_CONFIG: relayConf }, stdio: ["ignore", "pipe", "pipe"] });
cleanup.push(() => relay.kill("SIGKILL"));
relay.stdout!.on("data", (d: Buffer) => relayLog.push(...d.toString().split("\n").filter(Boolean)));
relay.stderr!.on("data", (d: Buffer) => relayLog.push(`stderr: ${d.toString()}`));
await until(() => relayLog.some((l) => l.includes('"ev":"listening"')), 10_000, "relay listening");
writeFileSync(join(h.config, "console.yaml"), `relay:\n  enabled: true\n  url: ws://127.0.0.1:${PORT}/v1/hub\n`);
writeFileSync(join(h.config, "people.yaml"), "owner:\n  name: 小测\n");
writeFileSync(h.secrets, `RELAY_TOKEN=${token}\n`, { mode: 0o600 });
const hub = await boot(h, { proxyPort: 0 });
cleanup.push(() => { void hub.close(); });
const db = hub.db;
await until(() => hub.link.relay?.connected === true, 10_000, "hub registered");
ok(true, `relay on 127.0.0.1:${PORT} (loopback; reach it with ssh -L), hub registered`);

// the two invites, for whoever runs the other half; files only (an invite is a one-use credential)
const live = join(h.root, "live");
mkdirSync(live, { recursive: true, mode: 0o700 });
for (const role of ["node", "client"] as const) {
  const link = InviteRes.parse((await adminRequest(h.run, "POST", "/api/v1/devices/invites", { role })).body).link;
  writeFileSync(join(live, `${role}.link`), `${link}\n`, { mode: 0o600 });
}
ok(true, `invites written: ${live}/{node,client}.link (0600, not printed)`);
console.log(`READY ${h.root}`);

// the other half: a node with Claude Code pairs, a client starts a task on it and sees it through
const node = () => db.one<{ device_id: string; caps_json: string; extra_json: string }>("SELECT n.device_id, n.caps_json, n.extra_json FROM nodes n JOIN devices d ON d.id = n.device_id WHERE d.role = 'node'");
await until(() => !!node() && hub.nodes.online(node()!.device_id), 15 * 60_000, "a node paired and online");
const N = node()!;
const caps = JSON.parse(N.caps_json);
ok(!!caps.claude, `node ${N.device_id.slice(0, 12)} online, agents: ${Object.keys(caps).join(", ")}; claude ${JSON.stringify(caps.claude)}`);
const task = () => db.one<Record<string, any>>("SELECT * FROM tasks WHERE node = ? AND agent = 'claude' ORDER BY ts DESC", N.device_id);
await until(() => !!task(), 10 * 60_000, "a claude task from the client");
const T = task()!;
ok(true, `task ${T.id} from the client: ${String(T.goal).slice(0, 40)}`);
await until(() => ["done", "failed", "cancelled", "interrupted"].includes(String(task()!.status)), 15 * 60_000, "the task ended");
await sleep(3000);   // the last usage row and the diff come with the final event
const t = task()!;
ok(t.status === "done", `the task ended: ${t.status}${t.error ? ` (${String(t.error).slice(0, 200)})` : ""}`);
const items = db.all<{ kind: string; name: string | null; status: string }>("SELECT kind, name, status FROM run_items WHERE lane = ? ORDER BY id", `task:${t.id}`);
const tools = items.filter((i) => i.kind === "tool");
ok(tools.length >= 1, `steps recorded: ${items.length} items, ${tools.length} tool step(s): ${[...new Set(tools.map((i) => i.name))].join(", ")}`);
const cards = db.all<{ kind: string; status: string; decided_by: string | null; options_json: string; request_json: string }>("SELECT kind, status, decided_by, options_json, request_json FROM approvals WHERE task_id = ? ORDER BY id", t.id);
ok(cards.length >= 1 && cards.every((c) => c.kind === "glance" && !/always/.test(c.options_json)) && cards.some((c) => c.status === "approved"),
  `permission card(s): ${cards.map((c) => `${String(JSON.parse(c.request_json).title ?? "?").slice(0, 60)} → ${c.status}`).join(", ")}; options once only`);
ok(cards.every((c) => c.status !== "pending") && items.every((i) => i.status !== "running"), "nothing left open after done: no pending card, no running step");
ok(/^blob:[0-9a-f]{64}$/.test(String(t.diff_ref ?? "")), `the final diff stored (${t.diff_ref ? String(t.diff_ref).slice(0, 17) : "none"}…)`);
const diff = readFileSync(join(h.blobs, String(t.diff_ref).slice(5)), "utf8");
const changed = diff.split("\n").filter((l) => /^[+-][^+-]/.test(l)).length;
ok(changed >= 1 && changed <= 40, `…a small change: ${changed} changed line(s) in ${(diff.match(/^diff --git/gm) ?? []).length} file(s)`);
const usage = db.all<{ source: string; device_id: string; input_tokens: number; output_tokens: number; cost: number | null }>("SELECT source, device_id, input_tokens, output_tokens, cost FROM usage WHERE task_id = ?", t.id);
ok(usage.length >= 1 && usage.every((u) => u.source === "node" && u.device_id === N.device_id),
  `usage: ${usage.length} row(s), source node; tokens in ${usage.reduce((a, u) => a + (u.input_tokens ?? 0), 0)} out ${usage.reduce((a, u) => a + (u.output_tokens ?? 0), 0)}, cost ${usage.reduce((a, u) => a + (u.cost ?? 0), 0).toFixed(3)} USD`);
const steers = db.all<{ n: number }>("SELECT COUNT(*) AS n FROM inbox WHERE lane = ? AND kind = 'user'", `task:${t.id}`)[0]?.n ?? 0;
ok(true, `steers sent to it: ${steers}; runs: ${db.one<{ n: number }>("SELECT COUNT(*) AS n FROM runs WHERE task_id = ?", t.id)!.n}`);
ok(!relayLog.some((l) => l.includes(String(t.goal)) || l.includes("/api/v1") || l.includes("/node/v1")), "relay log: metadata only");

await hub.close();
relay.kill("SIGTERM");
ok(true, `hub and relay stopped; ${step} checks in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(0);
