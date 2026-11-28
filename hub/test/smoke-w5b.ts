// W5b smoke on a fresh home (hub/test/test-home.sh hub/test/smoke-w5b.ts <port>): boots the hub and, over hub-admin.sock
// the way the CLI does, checks 它自己's writes end to end on the real process: a learned item vetoed leaves the prompt
// section for good; a proposal card approved goes live in agent-home (a commit), its two-week look-back card comes
// out (clock passed in), and the one-click rollback restores the file; a secret PUT lands in secrets.env 0600 and
// nowhere in the db files (main, WAL), DELETE clears it. Fictional data only. Prints names and counts.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { home } from "../src/home.ts";
import { boot } from "../src/main.ts";
import { adminRequest } from "../src/admin-socket.ts";
import { setQuiet } from "../src/log.ts";
import { addLearned, learnedSection } from "../src/improve/learned.ts";
import { file, review, REVIEW_AFTER } from "../src/improve/proposals.ts";
import { tunedRaw } from "../src/memory/tuning.ts";
import type { Row } from "../src/db/db.ts";

let step = 0;
function ok(cond: unknown, what: string): asserts cond {
  step++;
  if (!cond) { console.log(`✗ ${step}. ${what}`); process.exit(1); }
  console.log(`✓ ${step}. ${what}`);
}
const until = async (f: () => boolean, ms = 8000) => { const t = Date.now(); while (!f() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 50)); return f(); };

const h = home();
ok(!existsSync(h.db), `fresh home ${h.root}`);
mkdirSync(h.config, { recursive: true });
writeFileSync(join(h.config, "channels.yaml"), "feishu:\n  mode: shadow\n");
setQuiet(true);
const hub = await boot(h);
const db = hub.db;
const call = async (method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown) => {
  const r = await adminRequest(h.run, method, path, body);
  return { status: r.status, body: r.body as Record<string, unknown> };
};

// ── learned → veto ──
const NOTE = "虚构心得：周四上午适合写长文";
const lid = addLearned(db, { kind: "insight", text: NOTE, src: ["smoke"], visibility: "shared" })!;
ok(learnedSection(db, { personal: true, mine: true }).includes(NOTE), "a learned item is in the prompt section");
const v = await call("POST", `/api/v1/learned/${lid}/veto`, { reason: "虚构理由" });
ok(v.status === 200 && (v.body.learned as { status: string }).status === "vetoed", "veto over hub-admin.sock");
ok(!learnedSection(db, { personal: true, mine: true }).includes(NOTE), "gone from the prompt section");
ok(addLearned(db, { kind: "insight", text: NOTE, src: ["smoke-again"], visibility: "shared" }) === null, "the same item can't be written back");
const ls = await call("GET", "/api/v1/learned?status=vetoed");
ok(ls.status === 200 && (ls.body.items as unknown[]).length === 1, "GET learned?status=vetoed");

// ── proposal → live → look-back → rollback ──
const T = "tuning/triage.md";
const before = tunedRaw(T);
const NEW = `${before}虚构规则：周报群只起草不提醒\n`;
const { ids, cards } = file(db, "r_smoke_w5b", [{ tier: "B", target: T, problem: "周报群提醒太多", change: "周报群改成只起草", evidence: ["s1"], new_content: NEW }]);
ok(ids.length === 1 && cards.length === 1, `proposal #${ids[0]} on card #${cards[0]}`);
const d = await call("POST", `/api/v1/proposals/${ids[0]}/decide`, { action: "approve" });
ok(d.status === 200, "approved from the client path");
const p = () => db.one<Row>("SELECT * FROM proposals WHERE id = ?", ids[0]!)!;
ok(await until(() => p().status === "live"), "live after commit (the tick applied it)");
ok(tunedRaw(T) === NEW && !!p().applied_sha, `agent-home has it at ${String(p().applied_sha).slice(0, 8)}`);
ok(review(db, Number(p().applied_at) + REVIEW_AFTER - 60_000) === 0, "no look-back before two weeks");
ok(review(db, Number(p().applied_at) + REVIEW_AFTER) === 1, "the two-week look-back card comes out");
const rb = db.one<Row>("SELECT * FROM approvals WHERE id = ?", Number(p().rollback_approval_id))!;
ok(rb.kind === "rollback" && String(rb.draft).includes(String(p().applied_sha).slice(0, 8)), "it names the applied sha");
const r = await call("POST", `/api/v1/approvals/${rb.id}/decide`, { action: "approve", draft_version: Number(rb.draft_version ?? 1) });
ok(r.status === 200, `rollback card approved (${r.status})`);
ok(await until(() => p().status === "rolled_back"), "rolled back");
ok(tunedRaw(T) === before, "the file is as it was");

// ── secrets: write-only ──
const VALUE = `fictional-smoke-${Date.now().toString(36)}-QzW`;
const put = await call("PUT", "/api/v1/secrets/SMOKE_W5B_KEY", { value: VALUE });
ok(put.status === 200 && put.body.set === true && !JSON.stringify(put.body).includes(VALUE), "PUT secret: 200, the answer has no value");
const env = readFileSync(h.secrets, "utf8");
ok(env.includes(VALUE) && env.includes("SMOKE_FAKE="), "secrets.env has it, other lines kept");
ok((statSync(h.secrets).mode & 0o777) === 0o600, "secrets.env is 0600");
// the db, its WAL and shm, as bytes: nothing of the value in any of them
const scanned = readdirSync(dirname(h.db)).filter((f) => f.startsWith(basename(h.db))).map((f) => join(dirname(h.db), f));
ok(scanned.length >= 1 && scanned.every((f) => !readFileSync(f).includes(Buffer.from(VALUE))), `value in none of ${scanned.length} db files`);
ok(!!db.one("SELECT 1 FROM config_changes WHERE diff = 'added SMOKE_W5B_KEY'"), "config_changes says only the name");
const list = await call("GET", "/api/v1/secrets");
ok(!JSON.stringify(list.body).includes(VALUE) && (list.body.secrets as { name: string; set: boolean }[]).some((s) => s.name === "SMOKE_W5B_KEY" && s.set), "GET secrets: name and set, no value");
const del = await call("DELETE", "/api/v1/secrets/SMOKE_W5B_KEY");
ok(del.status === 200 && !readFileSync(h.secrets, "utf8").includes("SMOKE_W5B_KEY"), "DELETE clears it");
ok((await call("PUT", "/api/v1/secrets/RELAY_TOKEN", { value: "x".repeat(20) })).status === 403, "the relay token isn't settable from a client");

await hub.close();
ok(true, "hub closed");
process.exit(0);
