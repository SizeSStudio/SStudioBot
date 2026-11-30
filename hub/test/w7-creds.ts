// Run as root by w7-dress.sh only: the secrets a dress-rehearsal home needs, copied by name inside this one process,
// file to file. Values are never printed, logged or put on a command line (底线: 密钥只写不读); live files are only read.
//   FEISHU_APP_ID                          the app of the live lark-cli login
//   FEISHU_APP_SECRET, UPSTREAM_BASE_URL, UPSTREAM_AUTH    from the live secrets.env
//   BULK_BASE_URL, BULK_AUTH               from the live secrets.env when it has them, else from --bulk-from <file>
//                                          (an earlier rehearsal home's secrets.env; tiers.bulk, 08 「W6 导入演练」)
// Prints the names it wrote and whether BULK_BASE_URL is the same endpoint as UPSTREAM_BASE_URL (yes/no only).
import { readFileSync, writeFileSync, chmodSync } from "node:fs";
import { parseEnv } from "../src/secrets.ts";

const TESTHOMES = "/srv/data/sbot/testhomes/";
const args = process.argv.slice(2);
const home = args[0];
const bi = args.indexOf("--bulk-from"), bulkFrom = bi > 0 ? args[bi + 1] : undefined;
if (!home || !home.startsWith(TESTHOMES) || home.includes("..")) { console.error("usage: w7-creds.ts <home under testhomes> [--bulk-from <secrets file>]"); process.exit(64); }
if (bulkFrom && (!bulkFrom.startsWith(TESTHOMES) || bulkFrom.includes(".."))) { console.error("--bulk-from must be a rehearsal home's secrets.env"); process.exit(64); }

const live = parseEnv(readFileSync("/srv/data/sbot/secrets.env", "utf8"));
const appId: string | undefined = JSON.parse(readFileSync("/srv/data/sbot/lark/.lark-cli/config.json", "utf8")).apps?.[0]?.appId;
const out = new Map<string, string>();
if (appId) out.set("FEISHU_APP_ID", appId);
for (const n of ["FEISHU_APP_SECRET", "UPSTREAM_BASE_URL", "UPSTREAM_AUTH"]) { const v = live.get(n); if (v) out.set(n, v); }
const bulkSrc = live.get("BULK_AUTH") ? live : bulkFrom ? parseEnv(readFileSync(bulkFrom, "utf8")) : undefined;
for (const n of ["BULK_BASE_URL", "BULK_AUTH"]) { const v = bulkSrc?.get(n); if (v) out.set(n, v); }
const missing = ["FEISHU_APP_ID", "FEISHU_APP_SECRET", "UPSTREAM_BASE_URL", "UPSTREAM_AUTH"].filter((n) => !out.has(n));
if (missing.length) { console.error(`missing: ${missing.join(", ")}`); process.exit(1); }

// double-quoted like secrets-edit.ts writes them: parseEnv strips exactly one pair, no unescaping
const line = (k: string, v: string) => `${k}="${v}"`;
writeFileSync(`${home}/secrets.env`, [...out].map(([k, v]) => line(k, v)).join("\n") + "\n", { mode: 0o600 });
chmodSync(`${home}/secrets.env`, 0o600);
const same = out.has("BULK_BASE_URL") ? (out.get("BULK_BASE_URL") === out.get("UPSTREAM_BASE_URL") ? "yes" : "no") : "-";
console.log(`wrote ${[...out.keys()].join(" ")}; bulk from ${live.get("BULK_AUTH") ? "live" : bulkFrom ? "rehearsal home" : "nowhere"}; bulk endpoint = main endpoint: ${same}`);
