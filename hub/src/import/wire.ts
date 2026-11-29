// What a real `sbot import` reads with (main.ts): lark-cli as me cut to the read list, a bot client of its own cut to
// two GETs (never the live plugin's, and never start(): no long connection competing with the live instance), and the
// hub's proxy for model calls, labelled so the spend is findable in `usage` and counted against the usual budgets.
import type { Db } from "../db/db.ts";
import { secret } from "../secrets.ts";
import { log } from "../log.ts";
import { larkCli, userIdentityReady } from "../channels/feishu/user.ts";
import { SdkBackend } from "../channels/feishu/sdk.ts";
import { proxyCall } from "../triage/complete.ts";
import { IMPORT_RUN, readOnlyBot, readOnlyLark } from "./quiet.ts";
import { botReader, mailReader, userReader, type Pace } from "./feishu-read.ts";
import type { ImportDeps } from "./run.ts";

/** Feishu's per-app limits are well above this; one call at a time, a quarter second apart ※ */
const PACE: Pace = { delayMs: 250 };

export function liveImportDeps(db: Db, proxyBase: string): () => Promise<Pick<ImportDeps, "user" | "bot" | "mail" | "call">> {
  let bot: SdkBackend | undefined;
  return async () => {
    const lark = readOnlyLark(larkCli());
    const userOk = await userIdentityReady(lark);
    const appId = secret("FEISHU_APP_ID"), appSecret = secret("FEISHU_APP_SECRET");
    if (appId && appSecret) bot ??= new SdkBackend({ appId, appSecret, say: (m) => log("import", "feishu sdk", { m: String(m).slice(0, 160) }) });
    return {
      user: userOk ? userReader(lark, PACE) : undefined,
      mail: userOk ? mailReader(lark, PACE) : undefined,
      bot: bot ? botReader(readOnlyBot((m, p, d, q) => bot!.api(m, p, d, q)), PACE) : undefined,
      call: proxyCall(db, proxyBase, 180_000, IMPORT_RUN),
    };
  };
}
