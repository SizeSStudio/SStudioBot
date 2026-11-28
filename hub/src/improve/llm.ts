// improve's model calls through our own proxy (like triage/complete.ts, but any tier and a run id the cost sums under):
// a token issued for this one call and revoked after, so the upstream key never leaves the proxy and every replay
// is metered as `<run>_<n>` (run.ts spent()).
import type { Db } from "../db/db.ts";
import { answerText } from "../commit-check.ts";
import { issueToken, revokeToken } from "../proxy.ts";
import { jsonOf } from "../triage/complete.ts";
import type { Llm } from "./run.ts";

export function proxyLlm(db: Db, proxyBase: string, timeoutMs = 300_000): Llm {
  return async (o) => {
    const token = issueToken(db, { run_id: o.runId, tier: o.tier, requester: "improve" });
    try {
      const res = await fetch(`${proxyBase}/v1/messages`, {
        method: "POST", signal: AbortSignal.timeout(timeoutMs),
        headers: { "x-api-key": token, "content-type": "application/json", "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: `sbot-${o.tier}`, max_tokens: o.maxTokens, stream: true, system: o.system, messages: [{ role: "user", content: o.user }] }),
      });
      const raw = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = answerText(raw);
      return o.json ? jsonOf(text) : text;
    } finally {
      revokeToken(db, token);
    }
  };
}
