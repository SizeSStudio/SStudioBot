// W5a smoke on a fresh home (hub/test/test-home.sh hub/test/smoke-w5a.ts <port>): boots the hub and, over hub-admin.sock
// the way the CLI does, checks on the real process:
//   P6 — the three body inputs: a sentence is booked; a checkup uploaded in chunks waits unconfirmed (original in the
//        owner-only area, nothing in self/body/) until I confirm, then it is a commit in agent-home; Health Connect is
//        off by default and days are refused (no rows) until I switch it on.
//   R1 — a timer-started review run can't read or write self/ whole (tool refused, the week review prompt carries a
//        summary only); a turn I typed in the client or my DM gets the whole page.
// Fictional data only. Prints names and counts.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { home } from "../src/home.ts";
import { boot } from "../src/main.ts";
import { adminRequest } from "../src/admin-socket.ts";
import { setQuiet } from "../src/log.ts";
import { callTool, toolNamed, type ToolCtx } from "../src/tools/registry.ts";
import { colOf } from "../src/turn.ts";
import { reviewWeekText } from "../src/ledgers/reflect.ts";

let step = 0;
function ok(cond: unknown, what: string): asserts cond {
  step++;
  if (!cond) { console.log(`✗ ${step}. ${what}`); process.exit(1); }
  console.log(`✓ ${step}. ${what}`);
}

const h = home();
ok(!existsSync(h.db), `fresh home ${h.root}`);
mkdirSync(h.config, { recursive: true });
writeFileSync(join(h.config, "channels.yaml"), "feishu:\n  mode: shadow\n");
setQuiet(true);
const hub = await boot(h);
const db = hub.db;
type Method = "GET" | "POST" | "PUT" | "DELETE";
const call = async (method: Method, path: string, body?: unknown) => {
  const r = await adminRequest(h.run, method, path, body);
  return { status: r.status, body: r.body as any };
};
const bodyRows = (where = "1=1") => db.one<{ n: number }>(`SELECT COUNT(*) n FROM body_entries WHERE ${where}`)!.n;
const commits = () => execFileSync("git", ["-C", h.agentHome, "log", "--format=%s"], { encoding: "utf8" }).split("\n").filter(Boolean);

// ── P6: Health Connect off by default ──
let r = await call("GET", "/api/v1/body");
ok(r.status === 200 && r.body.sync.on === false, "Health Connect sync is off by default");
r = await call("POST", "/api/v1/body/sync/days", { days: [{ date: "2026-11-27", metrics: { steps: 6000, sleep_min: 420 } }] });
ok(r.status === 409, `days refused while off (${r.status})`);
ok(bodyRows() === 0, "nothing stored");

// ── P6: a sentence ──
r = await call("POST", "/api/v1/body", { kind: "symptom", summary: "虚构：这周肩颈一直发紧" });
ok(r.status === 200 && r.body.body.confirmed === true && r.body.body.source === "owner_chat", "a sentence is booked at once");

// ── P6: a checkup, in chunks, then my confirm ──
const file = Buffer.from("虚构体检报告\n日期 2026-11-20\n血压 118/76\n空腹血糖 5.1\n".repeat(40));
const upload_id = `up_smoke_${Date.now().toString(36)}`;
const cut = Math.floor(file.length / 3);
const chunk = (a: number, b: number) => ({ upload_id, name: "checkup.txt", mime: "text/plain", total: file.length, offset: a, data_b64: file.subarray(a, b).toString("base64") });
ok((await call("POST", "/api/v1/body/uploads", chunk(0, cut))).body.body === null, "first chunk: not finished");
ok((await call("POST", "/api/v1/body/uploads", chunk(0, cut))).status === 200, "a resent chunk is accepted");
r = await call("POST", "/api/v1/body/uploads", chunk(cut, file.length));
ok(r.status === 200 && r.body.body?.confirmed === false, "last chunk: an unconfirmed parse");
const entry = r.body.body;
const priv = join(h.root, "private", "body");
ok(readdirSync(priv).filter((f) => !f.startsWith(".")).length === 1, "the original is in the owner-only area");
ok((statSync(priv).mode & 0o777) === 0o700, "that area is 0700");
ok(!existsSync(join(h.agentHome, "self", "body")), "nothing in self/body/ before I confirm");
r = await call("POST", `/api/v1/body/${entry.id}/confirm`, { summary: "虚构：血压、血糖都在正常范围", metrics: { bp_sys: 118, glucose: 5.1 } });
ok(r.status === 200 && r.body.body.confirmed === true, "confirmed");
ok(readdirSync(join(h.agentHome, "self", "body")).length === 1, "booked into self/body/");
ok(commits().some((s) => s.startsWith("self/body:") && !s.includes("血压")), "one agent-home commit, no content in its message");
ok((await call("POST", `/api/v1/body/${entry.id}/confirm`, {})).status === 409, "confirmed only once");

// ── P6: Health Connect on → days → off ──
ok((await call("PUT", "/api/v1/body/sync", { on: true })).body.sync.on === true, "I switch Health Connect on");
r = await call("POST", "/api/v1/body/sync/days", { days: [{ date: "2026-11-27", metrics: { steps: 6000 } }, { date: "2026-11-28", metrics: { steps: 9100 } }] });
ok(r.status === 200 && r.body.saved === 2, "two days saved");
await call("POST", "/api/v1/body/sync/days", { days: [{ date: "2026-11-28", metrics: { steps: 9500 } }] });
ok(bodyRows("kind = 'daily_summary'") === 2, "one row per date (a resync replaces)");
await call("PUT", "/api/v1/body/sync", { on: false });
ok((await call("POST", "/api/v1/body/sync/days", { days: [{ date: "2026-11-29", metrics: { steps: 1 } }] })).status === 409, "off again: refused");
ok(bodyRows() === 4, "all three inputs booked: a sentence, a checkup, two days");

// ── R1 ──
mkdirSync(join(h.agentHome, "self"), { recursive: true });
writeFileSync(join(h.agentHome, "self", "practice.md"), "# 功课\n\n虚构：每天早上静坐十分钟。\n第二行。\n第三行：只在整份里看得到。\n");
writeFileSync(join(h.agentHome, "self", "guidance-notes.md"), `# 建议心得\n\n${Array.from({ length: 8 }, (_, i) => `虚构心得第${i + 1}条`).join("\n")}\n`);
let nrun = 0;
const ctx = (src: string, lane: string): ToolCtx => {
  const run_id = `r_smoke_w5a_${++nrun}`;
  db.run("INSERT INTO runs(id, lane, session_key, role, tier, status, started) VALUES (?, ?, ?, 'main', 'chat', 'running', ?)", run_id, lane, lane, Date.now());
  return { db, h, run_id, lane, src, col: colOf(src), turn: { channel: "client", surface: "client", src }, replies: 0 } as ToolCtx;
};
const tool = (n: string) => { const t = toolNamed(n); ok(t, `tool ${n} is registered`); return t; };
const page = { action: "read", path: "self/practice.md" };
const timer = ctx("job@review_week", "console:main");
for (const [n, args] of [["self_page", page], ["self_profile", { action: "get" }], ["body_note", { summary: "虚构" }]] as const) {
  const out = await callTool(tool(n), args, timer);
  ok(/^error: /.test(out) && !out.includes("静坐"), `review run: ${n} refused, nothing leaked`);
}
const prompt = reviewWeekText() ?? "";
ok(prompt.includes("建议心得") && !prompt.includes("虚构心得第5条"), "the week review prompt carries self/ only as a summary");
ok(/^error: /.test(await callTool(tool("self_page"), page, ctx("owner@feishu", "feishu:wb:fake"))), "workbench: whole refused");
ok(/^error: /.test(await callTool(tool("self_page"), page, ctx("feishu:ou_fake_other", "feishu:group:fake"))), "someone else's conversation: refused");
for (const lane of ["console:main", "feishu:dm:owner"]) {
  const out = await callTool(tool("self_page"), page, ctx("owner@client", lane));
  ok(out.includes("第三行：只在整份里看得到"), `${lane}: the whole page`);
}

await hub.close();
ok(true, "hub closed");
process.exit(0);
