// The model call the ledgers make (每日整理's second look, checkup extraction): core imported proxy.ts's complete()
// directly; here main.ts hands one in (triage's proxyComplete), so tests can pass a fake and nothing here knows the
// proxy. Not set → a rejected promise, and every caller already has a code-only path for that.
/** tier: light, or work for a second look (body extraction); user: text or content blocks (an image, a PDF) */
export type LedgerComplete = (o: { tier: string; system: string; user: string | unknown[]; maxTokens: number; json: true; requester: string }) => Promise<any>;

let fn: LedgerComplete | undefined;
export function setLedgerComplete(c: LedgerComplete | undefined) { fn = c; }
export function complete(o: Parameters<LedgerComplete>[0]): Promise<any> {
  if (!fn) return Promise.reject(new Error("no model here (setLedgerComplete not called)"));
  return fn(o);
}
export const hasModel = () => !!fn;
