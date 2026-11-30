// Pre-flight (docs/tech/11 P3): does each tier's model answer right now? One tiny request per tier through a running
// home's own proxy, so the key stays inside the proxy. Run as sbot with SBOT_HOME (and SBOT_PORT) of that home:
//   node hub/test/w7-gw.ts [tier…]        default: every tier in models.yaml
// Prints only tier, up/down, HTTP status and the error type; never a key, a URL or a response body. Each request asks
// for at most 16 tokens (bulk adds its thinking budget), well under a cent.
import { openDb } from "../src/db/db.ts";
import { home } from "../src/home.ts";
import { issueToken, proxyPort, revokeToken } from "../src/proxy.ts";
import { loadAll, modelsConf, useConfigDir } from "../src/config/load.ts";

const h = home();
useConfigDir(h.config);
loadAll();
const tiers = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(modelsConf().tiers ?? {});
const db = openDb(h.db);
let down = 0;
for (const tier of tiers) {
  const token = issueToken(db, { run_id: `preflight:${tier}`, tier: tier as never, requester: "system@preflight" });
  const t0 = Date.now();
  try {
    const r = await fetch(`http://127.0.0.1:${proxyPort()}/llm/v1/messages`, {
      method: "POST", signal: AbortSignal.timeout(120_000),
      headers: { "x-api-key": token, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: `sbot-${tier}`, max_tokens: 16, messages: [{ role: "user", content: "Reply with the word ok." }] }),
    });
    const j: any = await r.json().catch(() => ({}));
    const ok = r.ok && Array.isArray(j.content);
    if (!ok) down++;
    console.log(JSON.stringify({ tier, up: ok, http: r.status, ms: Date.now() - t0, ...(ok ? {} : { error: String(j.error?.type ?? j.type ?? "").slice(0, 60), ...(process.env.W7_GW_WHY ? { why: String(j.error?.message ?? "").replace(/https?:\/\/\S+/g, "<url>").replace(/[A-Za-z0-9_-]{24,}/g, "<long>").slice(0, 160) } : {}) }) }));
  } catch (e) {
    down++;
    console.log(JSON.stringify({ tier, up: false, http: 0, ms: Date.now() - t0, error: String((e as Error).name).slice(0, 60) }));
  } finally { revokeToken(db, token); }
}
db.close();
process.exit(down ? 1 : 0);
