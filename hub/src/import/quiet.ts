// `sbot import` must never say anything to anyone (09 「sbot import」): the whole run is `system@import`, and while it
// runs nothing may reach outbox, push_queue, an approval card, the inbox (a run that could answer), or Feishu except
// reads. This file is the one place that rule lives; the choke points call assertLoud() and fail closed.
//
//   context    runQuiet(fn) puts the import's label on everything fn starts (AsyncLocalStorage follows awaits,
//              timers and promise chains started inside). Code outside — the live hub, an HTTP request into the
//              proxy — is not in it.
//   label      a write that carries the import's label (run_id / requester `import:…` or `system@import`) is refused
//              too, even if it somehow escaped the context.
//   lark       inside the context lark-cli only runs the read commands listed below; anything else throws.
//   bot REST   readOnlyBot(): GET, two paths. The importer never gets the full bot client.
//   live loops importActive(): live triage and source polls wait while an import runs in this process, so an
//              escalation or a draft can't be cut from history while it is being replayed.
import { AsyncLocalStorage } from "node:async_hooks";
import { kvGet, kvSet } from "../db/ambient.ts";
import { log } from "../log.ts";

export const IMPORT_SRC = "system@import";
/** run ids and token labels the importer uses start with this */
export const IMPORT_RUN = "import:";

const ctx = new AsyncLocalStorage<{ src: string }>();
let active = 0;

/** inside an import run (this async context) */
export const isQuiet = (): boolean => ctx.getStore()?.src === IMPORT_SRC;
/** an import run is going on in this process */
export const importActive = (): boolean => active > 0;

/** run fn as `system@import`: every send path refuses while it (and whatever it started) runs */
export async function runQuiet<T>(fn: () => Promise<T>): Promise<T> {
  active++;
  try { return await ctx.run({ src: IMPORT_SRC }, fn); } finally { active--; }
}

export class QuietViolation extends Error {}

const labelled = (labels: unknown[]) => labels.some((l) => typeof l === "string" && (l === IMPORT_SRC || l.startsWith(IMPORT_RUN)));

/**
 * A send path. Throws inside an import run, or when any label is the import's. `what` names the choke point for the
 * log; nothing of the payload is logged.
 */
export function assertLoud(what: string, ...labels: unknown[]): void {
  if (!isQuiet() && !labelled(labels)) return;
  log("import", "send refused: system@import never sends", { what });
  throw new QuietViolation(`${what}: system@import 不发任何东西`);
}

// ───────── admin notices, held ─────────

/** kv key of the notices an import held back (notify.admin inside runQuiet); `sbot import status` shows them */
export const HELD_KEY = "import.held";
const HELD_KEEP = 100, HELD_CHARS = 1000;
export interface Held { n: number; items: { at: number; text: string }[] }

export const heldNotices = (): Held => {
  try { return JSON.parse(kvGet(HELD_KEY) ?? "null") ?? { n: 0, items: [] }; } catch { return { n: 0, items: [] }; }
};

/**
 * A notice notify.admin would have sent while an import runs (a config file taken by `config --pick` and what it
 * widened, mostly). Nothing goes out, but it isn't lost either: it's kept in this hub's own kv, next to
 * config_changes, for `sbot import status`. Never throws.
 */
export function holdNotice(text: string): void {
  try {
    const h = heldNotices();
    h.n += 1;
    h.items = [...h.items, { at: Date.now(), text: text.slice(0, HELD_CHARS) }].slice(-HELD_KEEP);
    kvSet(HELD_KEY, JSON.stringify(h));
  } catch (e) { log("import", "held notice not kept", { err: String((e as Error)?.message ?? e).slice(0, 120) }); }
}

// ───────── Feishu, read only ─────────

/** lark-cli commands an import may run (prefixes of argv). Everything here is a read; reading a mail body doesn't mark it read. */
const LARK_READ: string[][] = [
  ["auth", "status"],
  ["im", "+chat-list"],
  ["im", "+chat-messages-list"],
  ["mail", "user_mailbox.messages", "list"],
  ["mail", "user_mailbox.messages", "batch_get"],
  ["mail", "user_mailbox.settings", "send_as"],   // only lists my own addresses (to tell my mail from others')
];
/** flags that would make a read command write somewhere */
const LARK_NEVER = ["--download-resources", "--data-file"];

export const larkReadAllowed = (args: string[]): boolean =>
  LARK_READ.some((p) => p.every((x, i) => args[i] === x)) && !args.some((a) => LARK_NEVER.includes(a))
  // batch_get takes --data (the ids to read); no other command here may carry a body
  && (!args.includes("--data") || (args[1] === "user_mailbox.messages" && args[2] === "batch_get"));

/** lark-cli's choke point (feishu/user.ts) calls this before every command */
export function assertLarkAllowed(args: string[]): void {
  if (!isQuiet() || larkReadAllowed(args)) return;
  log("import", "lark-cli command refused during import", { cmd: args.slice(0, 2).join(" ") });
  throw new QuietViolation(`lark-cli ${args.slice(0, 2).join(" ")}: 导入时只许读`);
}

type LarkFn = (args: string[], stdin?: string, timeoutMs?: number) => Promise<string>;
/** what the importer holds instead of lark-cli: the read list, always (not only inside the context), and no stdin */
export function readOnlyLark(lark: LarkFn): LarkFn {
  return (args, stdin, timeoutMs) => {
    if (!larkReadAllowed(args) || stdin !== undefined) {
      log("import", "lark-cli command refused during import", { cmd: args.slice(0, 2).join(" ") });
      return Promise.reject(new QuietViolation(`lark-cli ${args.slice(0, 2).join(" ")}: 导入时只许读`));
    }
    return lark(args, undefined, timeoutMs);
  };
}

// ───────── delivery ─────────

/** an outbox row the import wrote can't exist (enqueue refuses); if one ever does, the outbox fails it instead of sending */
export const isImportRow = (...labels: unknown[]): boolean => labelled(labels);

/** run fn outside any import context: the live outbox drain, kicked from wherever, must not inherit the label */
export const outsideQuiet = <T>(fn: () => T): T => ctx.exit(fn);

type BotApi = (method: string, path: string, data?: unknown, params?: Record<string, string>) => Promise<any>;
const BOT_READ = ["/open-apis/im/v1/chats", "/open-apis/im/v1/messages"];

/** the bot client cut down to two GETs; no body is ever sent */
export function readOnlyBot(api: BotApi): BotApi {
  return (method, path, data, params) => {
    if (method !== "GET" || !BOT_READ.includes(path) || data !== undefined) {
      log("import", "bot call refused during import", { method, path: path.slice(0, 60) });
      return Promise.reject(new QuietViolation(`${method} ${path.slice(0, 60)}: 导入时只许读`));
    }
    return api(method, path, undefined, params);
  };
}
