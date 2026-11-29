// Reading Feishu history for `sbot import` (09 step 2), read only. Two identities, the hub's existing ones:
//   bot   the SDK backend's REST, cut to two GETs (quiet.ts readOnlyBot): the bot↔me DM, the admin chat, the
//         workbench, and groups the bot is in that I'm not
//   user  lark-cli as me (feishu/user.ts), cut to the read list (quiet.ts readOnlyLark): groups and DMs I'm in, mail
// Counting for the plan goes through lark-cli's --jq, so no message body enters this process; the bot path has no
// such filter: its pages pass through memory and only the count is kept ※.
// Every call waits `delayMs` after the last one and retries three times with backoff (Feishu's rate limits).
import { searchTime } from "../channels/feishu/observer.ts";
import { contentText } from "../channels/feishu/cards.ts";
import type { Lark } from "../channels/feishu/user.ts";
import { log } from "../log.ts";

export interface Conv {
  chat_id: string; name: string; p2p: boolean; via: "user" | "bot";
  external?: boolean; muted?: boolean; chat_mode?: string;
}
export interface FMsg {
  message_id: string; chat_id: string; ts: number; sender_id?: string; sender_name?: string; sender_type?: string;
  msg_type?: string; text: string; deleted: boolean; mentions: { id: string; name?: string }[]; thread_id?: string;
  reply_to?: string; link?: string; pos?: number;
}
export interface Page { items: FMsg[]; next?: string }
export interface Reader {
  readonly via: "user" | "bot";
  chats(): Promise<Conv[]>;
  /** how many (not deleted) messages, without bodies where the identity allows it */
  count(chat: string, from: number, to: number): Promise<number>;
  page(chat: string, from: number, to: number, token?: string): Promise<Page>;
}

export interface Pace { delayMs: number; retries?: number; sleep?: (ms: number) => Promise<void> }
const nap = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** one call at a time per reader, `delayMs` apart, three retries with doubling waits */
function paced(p: Pace) {
  const sleep = p.sleep ?? nap;
  let last = 0;
  return async <T>(what: string, fn: () => Promise<T>): Promise<T> => {
    for (let i = 0; ; i++) {
      const wait = last + p.delayMs - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      try { return await fn(); } catch (e) {
        if (i >= (p.retries ?? 3) || (e as Error)?.name === "QuietViolation") throw e;
        log("import", "feishu read failed, retrying", { what, try: i + 1, err: String((e as Error)?.message ?? e).slice(0, 160) });
        await sleep(p.delayMs * 2 ** (i + 2));
      }
    }
  };
}

// lark-cli and the REST API give times as ms, seconds, or "YYYY-MM-DD HH:mm" in UTC+8 (search rows)
const timeOf = (v: unknown): number => {
  const s = String(v ?? "");
  if (/^\d+$/.test(s)) { const n = Number(s); return n < 1e12 ? n * 1000 : n; }
  return searchTime(s);
};
const iso = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, "+00:00");
const stripMentions = (s: string) => s.replace(/@_user_\d+\s*/g, "").trim();

// ───────── user identity (lark-cli) ─────────

export function userReader(lark: Lark, pace: Pace): Reader {
  const call = paced(pace);
  const listArgs = (chat: string, from: number, to: number, token?: string) => ["im", "+chat-messages-list", "--as", "user", "--chat-id", chat,
    "--start", iso(from), "--end", iso(to), "--order", "asc", "--page-size", "50", "--no-reactions", "--json", ...(token ? ["--page-token", token] : [])];
  return {
    via: "user",
    async chats() {
      const list = async (muted: boolean) => {
        const out = await call("chat-list", () => lark(["im", "+chat-list", "--as", "user", "--types", "group,p2p", "--page-all", "--page-size", "100",
          "--page-limit", "200", "--page-delay", String(pace.delayMs), ...(muted ? ["--exclude-muted"] : []), "--json"], undefined, 300_000));
        const d = JSON.parse(out);
        return ((d.data ?? d).chats ?? []) as any[];
      };
      const all = await list(false);
      const unmuted = new Set((await list(true)).map((c) => c.chat_id));
      return all.filter((c) => typeof c?.chat_id === "string").map((c) => ({
        chat_id: c.chat_id, name: String(c.name ?? ""), p2p: c.chat_mode === "p2p" || c.chat_type === "p2p", via: "user" as const,
        external: !!c.external, muted: !unmuted.has(c.chat_id), chat_mode: c.chat_mode ?? "",
      }));
    },
    async count(chat, from, to) {
      // jq keeps the bodies inside lark-cli: only three numbers come back
      const q = "{n: ([((.data.messages // .messages) // [])[] | select(.deleted != true)] | length), more: (.data.has_more // .has_more // false), tok: (.data.page_token // .page_token // \"\")}";
      let n = 0, token: string | undefined;
      for (let i = 0; i < 10_000; i++) {
        const out = JSON.parse(await call(`count ${chat.slice(0, 8)}`, () => lark([...listArgs(chat, from, to, token), "-q", q], undefined, 120_000)));
        n += Number(out.n ?? 0);
        if (!out.more || !out.tok) break;
        token = String(out.tok);
      }
      return n;
    },
    async page(chat, from, to, token) {
      const d = JSON.parse(await call(`read ${chat.slice(0, 8)}`, () => lark(listArgs(chat, from, to, token), undefined, 120_000)));
      const x = d.data ?? d;
      const items = ((x.messages ?? []) as any[]).filter((m) => typeof m?.message_id === "string").map((m): FMsg => {
        const s = m.sender ?? {};
        return {
          message_id: m.message_id, chat_id: chat, ts: timeOf(m.create_time), sender_id: s.id ?? undefined, sender_name: s.name ?? undefined,
          sender_type: s.sender_type ?? undefined, msg_type: m.msg_type, text: String(m.content ?? ""), deleted: m.deleted === true,
          mentions: ((m.mentions ?? []) as any[]).map((x) => ({ id: String(x?.id ?? ""), name: x?.name })).filter((x) => x.id),
          thread_id: m.thread_id ?? undefined, reply_to: m.reply_to ?? m.parent_id ?? undefined, link: m.message_app_link ?? undefined,
          pos: Number(m.message_position) || undefined,
        };
      });
      return { items, next: x.has_more && x.page_token ? String(x.page_token) : undefined };
    },
  };
}

// ───────── bot identity (SDK REST, GET only) ─────────

export type BotGet = (method: string, path: string, data?: unknown, params?: Record<string, string>) => Promise<any>;

export function botReader(api: BotGet, pace: Pace): Reader {
  const call = paced(pace);
  const page = async (chat: string, from: number, to: number, token?: string): Promise<Page> => {
    const d = await call(`bot read ${chat.slice(0, 8)}`, () => api("GET", "/open-apis/im/v1/messages", undefined, {
      container_id_type: "chat", container_id: chat, start_time: String(Math.floor(from / 1000)), end_time: String(Math.ceil(to / 1000)),
      sort_type: "ByCreateTimeAsc", page_size: "50", ...(token ? { page_token: token } : {}),
    }));
    const items = ((d.items ?? []) as any[]).filter((m) => typeof m?.message_id === "string").map((m): FMsg => ({
      message_id: m.message_id, chat_id: m.chat_id ?? chat, ts: timeOf(m.create_time), sender_id: m.sender?.id ?? undefined,
      sender_type: m.sender?.sender_type ?? undefined, msg_type: m.msg_type, text: stripMentions(contentText(m.msg_type, m.body?.content)),
      deleted: m.deleted === true, mentions: ((m.mentions ?? []) as any[]).map((x) => ({ id: String(x?.id ?? ""), name: x?.name })).filter((x) => x.id),
      thread_id: m.thread_id ?? undefined, reply_to: m.parent_id ?? undefined,
    }));
    return { items, next: d.has_more && d.page_token ? String(d.page_token) : undefined };
  };
  return {
    via: "bot",
    async chats() {
      const out: Conv[] = [];
      let token: string | undefined;
      for (let i = 0; i < 200; i++) {
        const d = await call("bot chats", () => api("GET", "/open-apis/im/v1/chats", undefined, { page_size: "100", ...(token ? { page_token: token } : {}) }));
        for (const c of (d.items ?? []) as any[]) if (typeof c?.chat_id === "string") out.push({ chat_id: c.chat_id, name: String(c.name ?? ""), p2p: false, via: "bot", external: !!c.external, chat_mode: c.chat_mode ?? "" });
        if (!d.has_more || !d.page_token) break;
        token = String(d.page_token);
      }
      return out;
    },
    async count(chat, from, to) {
      let n = 0, token: string | undefined;
      for (let i = 0; i < 10_000; i++) {
        const p = await page(chat, from, to, token);
        n += p.items.filter((m) => !m.deleted).length;   // only the number is kept
        if (!p.next) break;
        token = p.next;
      }
      return n;
    },
    page,
  };
}

// ───────── mail (user identity) ─────────

type MailApi = (resource: string, method: string, params: Record<string, unknown>, data?: unknown) => Promise<any>;

export interface MailReader {
  mine(): Promise<Set<string>>;
  /** one page of ids, newest first */
  ids(folder: string, token?: string): Promise<{ ids: string[]; next?: string }>;
  get(ids: string[], format: "metadata" | "plain_text_full"): Promise<any[]>;
}

/** the same three calls the live mail source makes (sources/mail.ts), through the read-only lark */
export function mailReader(lark: Lark, pace: Pace): MailReader {
  const call = paced(pace);
  const api: MailApi = async (resource, method, params, data) => {
    const args = ["mail", resource, method, "--params", JSON.stringify({ user_mailbox_id: "me", ...params }), "--as", "user"];
    if (data !== undefined) args.push("--data", JSON.stringify(data));
    const j = JSON.parse(await call(`mail ${method}`, () => lark(args, undefined, 90_000)));
    if (j.ok === false) throw new Error(`邮箱接口 ${method} 失败：${String(j.error?.message ?? j.error?.code ?? "").slice(0, 200)}`);
    return j.data ?? {};
  };
  return {
    async mine() {
      const rows: any[] = (await api("user_mailbox.settings", "send_as", {})).sendable_addresses ?? [];
      const addrs = new Set(rows.filter((r) => r.email_type === "USER_PRIMARY" || r.email_type === "USER_ALIAS")
        .map((r) => String(r.email_address ?? "").trim().toLowerCase()).filter(Boolean));
      if (!addrs.size) throw new Error("没拿到自己的邮箱地址");
      return addrs;
    },
    async ids(folder, token) {
      const p = await api("user_mailbox.messages", "list", { folder_id: folder, page_size: 20, ...(token ? { page_token: token } : {}) });
      return { ids: ((p.items ?? []) as unknown[]).map(String), next: p.has_more && p.page_token ? String(p.page_token) : undefined };
    },
    async get(ids, format) {
      if (!ids.length) return [];
      return (await api("user_mailbox.messages", "batch_get", {}, { format, message_ids: ids })).messages ?? [];
    },
  };
}
