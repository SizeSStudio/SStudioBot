// W4 with a real agent, the client's half (not a *.test.ts: it needs a hub, a node and an agent that only a person sets
// up; hub/test/smoke-w4-live.ts is the hub's half). What the App does, with the App's own modules over the real relay:
// pair with an invite → live → 派活 to the node's Claude Code in a demo repo → watch the steps and diffs arrive → answer
// each 看一眼 card 「这次可以」 → one steer mid-turn → the final diff pulled as a blob → done.
//   node clients/app/test/w4-live-driver.ts <client invite file> <repo path on the node>
// The invite is read from a file and never printed. Every wait is time-boxed (12 min for the task).
import { readFileSync } from "node:fs";
import { ed25519 } from "@noble/curves/ed25519.js";
import { AUTH_PREFIX, b64u, fromB64u, PAIR_PREFIX, signedBytes } from "../../../protocol/pair.ts";
import { makeActions } from "../src/conn/actions.ts";
import { Connection, type Pairing, type Signer, type SocketLike } from "../src/conn/machine.ts";
import { readPairCode } from "../src/conn/pairCode.ts";
import { Writes } from "../src/conn/writes.ts";
import { pullBlob } from "../src/html/pull.ts";
import { decodeText, shaOf, splitDiff } from "../src/task/diff.ts";
import { steerOutcome, taskLine } from "../src/task/status.ts";
import { taskLane } from "../src/conn/actions.ts";
import type { Approval, Item, Task } from "../../../protocol/api/entities.ts";
import { Store } from "../src/store/store.ts";

const [inviteFile, repo] = process.argv.slice(2);
if (!inviteFile || !repo) { console.error("usage: w4-live-driver.ts <client invite file> <repo path on the node>"); process.exit(2); }
const t0 = Date.now();
const log = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${s}`);
function fail(s: string): never { log(`✗ ${s}`); process.exit(1); }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (what: string, cond: () => boolean, ms: number) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) fail(`timed out after ${ms} ms: ${what}`); await sleep(100); }
};
setTimeout(() => fail("the whole run took over 15 minutes"), 15 * 60_000).unref();

const pc = readPairCode(readFileSync(inviteFile, "utf8").trim());
if (!pc.ok) fail("the invite doesn't read as a pair code");
const sk = ed25519.utils.randomSecretKey();   // in memory only: this device is thrown away at the end
const signer: Signer = {
  publicKey: async () => b64u(ed25519.getPublicKey(sk)),
  sign: async (h, c, purpose) => b64u(ed25519.sign(signedBytes(purpose === "auth" ? AUTH_PREFIX : PAIR_PREFIX, fromB64u(h), fromB64u(c)), sk)),
};
const store = new Store();
let saved: Pairing | null = null;
const conn = new Connection({ openSocket: (u) => new WebSocket(u) as unknown as SocketLike, signer, store, onPaired: (p) => { saved = p; } });
conn.start({ pair: { code: pc.code, name: "W4 实测桌面", platform: "macos" } });
await until("live", () => conn.state.s === "live", 30_000);
log("✓ paired over the relay, live");

await until("a node with claude online", () => store.list("node").some((n) => n.data.status === "online" && JSON.stringify(n.data.agents).includes("claude")), 10 * 60_000);
const node = store.list("node").find((n) => n.data.status === "online" && JSON.stringify(n.data.agents).includes("claude"))!;
log(`✓ node ${node.data.id.slice(0, 12)} online: ${JSON.stringify(node.data.agents)}`);

const w = new Writes({ conn, store });
const act = makeActions(w, store, () => saved?.device_id ?? null);
const GOAL = "在 README.md 末尾加一节「## 用法」，下面一行写：运行 `node hello.js` 打印问候。只改 README.md，别的文件都不动，不要跑任何命令。改完用一句话说改了什么。";
const r = await act.startTask({ goal: GOAL, node: node.data.id, agent: "claude", repo });
if (!r.ok) fail(`派活 refused: ${JSON.stringify(r)}`);
const id = ((r as { body: { task: Task } }).body.task).id;
const lane = taskLane(id);
log(`✓ 派活: task ${id} on claude in ${repo}`);

const items = () => store.timeline(lane).filter((x) => x.entity === "item").map((x) => x.rec.data as Item);
const seen = new Set<string>();
const answered = new Set<string>();
let steered = false;
let lastStatus = "";
const end = Date.now() + 12 * 60_000;
for (;;) {
  const t = store.get("task", id)?.data as Task | undefined;
  if (t && t.status !== lastStatus) { lastStatus = t.status;
    { const l = taskLine(t); log(`  task: ${t.status} · ${l.label}${l.detail ? ` (${l.detail})` : ""}`); } }
  for (const i of items()) {
    const k = `${i.id}:${i.status}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (i.kind === "tool" || i.name === "diff") log(`  step: ${i.kind}${i.name ? ` ${i.name}` : ""} (${i.status})`);
  }
  for (const a of store.list("approval").map((x) => x.data as Approval)) {
    if (a.task_id !== id || a.status !== "pending" || answered.has(a.id)) continue;
    answered.add(a.id);
    log(`  看一眼 card ${a.id} (${a.kind}): ${String(a.title ?? "").slice(0, 80)} · options ${JSON.stringify((a.options as { id: string }[] | null)?.map((o) => o.id))}`);
    const d = await act.decide(a, a.draft_version, { action: "answer", option_id: "allow_once" });
    if (!d.ok) fail(`decide refused: ${JSON.stringify(d)}`);
    log("  → 这次可以");
    if (!steered) {
      steered = true;
      await sleep(500);
      const s = await act.steerTask(id, "另外在那一节最后再加一行：需要 Node 24 或更高。");
      log(`  steer: ${s.ok ? steerOutcome(s.body as { applied: boolean }) : `refused ${JSON.stringify(s)}`}`);
    }
  }
  if (t && ["done", "failed", "cancelled"].includes(t.status) && t.diff_blob !== undefined) break;
  if (t?.status === "interrupted") fail(`interrupted: ${t.error ?? ""}`);
  if (Date.now() > end) fail("the task didn't end in 12 minutes");
  await sleep(200);
}
const t = store.get("task", id)!.data as Task;
const said = items().filter((i) => i.kind === "assistant").map((i) => String((i.body as { text?: string })?.text ?? "")).join(" / ");
log(`✓ task ${t.status}; the agent: ${said.slice(0, 200)}`);
if (t.status !== "done") fail(`ended ${t.status}: ${t.error ?? ""}`);
const sha = shaOf(t.diff_blob?.ref);
if (!sha) fail("no final diff on the task");
const got = await pullBlob(sha!, 4 * 1024 * 1024, { request: (m, p, o) => conn.request(m, p, o) });
if (!got.ok) fail("couldn't pull the diff");
const diffText = decodeText((got as { bytes: Uint8Array }).bytes);
const d = splitDiff(diffText);
log(`✓ final diff pulled: ${d.files.map((f) => f.path).join(", ")} +${d.added} -${d.removed}`);
console.log(diffText.split("\n").slice(0, 30).join("\n"));
const STEER = "需要 Node 24 或更高";
if (steered) {
  if (!diffText.includes(STEER)) fail(`the steer was 「插进这一轮了」 but the final diff doesn't have it (${STEER})`);
  log(`✓ the steer went into this turn: the diff has 「${STEER}」`);
}
if (store.list("approval").some((x) => (x.data as Approval).task_id === id && (x.data as Approval).status === "pending")) fail("a card still pending after done");
if (items().some((i) => i.status === "running")) fail("a step still running after done");
log("✓ nothing left open: no pending card, no running step");
log(`DONE cards=${answered.size} steered=${steered} tools=${items().filter((i) => i.kind === "tool").length}`);
conn.stop();
process.exit(0);
