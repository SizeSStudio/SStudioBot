// The client side of hub/test/smoke-w3.ts (09 「W3」 验收), as a child process since hub/ may not import clients/.
// Each device is the app's own wiring (conn/client.ts): Connection + Store + Writes + makeActions + Presence +
// PushRegistrar, over Node's WebSocket to the real relay. Only the platform parts are stand-ins: a node:crypto Ed25519
// key for the Keystore / safeStorage one, and a TokenSource for Android's FCM (a token needs a phone). The socket is
// the real one, wrapped so the smoke can cut it right after a write went out (the answer is lost) or keep it from
// opening (the network is off).
//
// stdin / stdout: one JSON per line. In: { id, cmd, ... }; out: { id, ok: true, ... } or { id, ok: false, error }.
// Every wait here is time-boxed; stdin closing ends the process.
import { createInterface } from "node:readline";
import { generateKeyPairSync, sign as edSign } from "node:crypto";
import { AUTH_PREFIX, PAIR_PREFIX, b64u, fromB64u, signedBytes } from "../../../protocol/pair.ts";
import type { Approval, Thread } from "../../../protocol/api/entities.ts";
import { ENTITY_NAMES, type EntityName } from "../../../protocol/api/entities.ts";
import { Connection, type Pairing, type Signer, type SocketLike } from "../src/conn/machine.ts";
import { readPairCode } from "../src/conn/pairCode.ts";
import { Writes, type WriteResult } from "../src/conn/writes.ts";
import { makeActions } from "../src/conn/actions.ts";
import { Presence } from "../src/conn/presence.ts";
import { PushRegistrar, presentation, type TokenSource } from "../src/push/push.ts";
import { Store } from "../src/store/store.ts";
// W5 (hub/test/smoke-w5.ts): the 读参觉改 / 它自己 modules the pages use
import * as LedgerApi from "../../../protocol/api/ledgers.ts";
import * as ItselfApi from "../../../protocol/api/itself.ts";
import * as ReadApi from "../../../protocol/api/read.ts";
import * as TaskApi from "../../../protocol/api/tasks.ts";
import { StatusRes } from "../../../protocol/api/status.ts";
import { makeW5Actions } from "../src/w5/actions.ts";
import { getParsed, intoStore, postParsed } from "../src/w5/fetch.ts";
import { b64Source, uploadReport } from "../src/w5/upload.ts";
import { HealthSync, type DaySummary } from "../src/w5/healthSync.ts";
import { BodyRes } from "../../../protocol/api/ledgers.ts";
import { addDays, daysBetween, localDate } from "../src/w5/dates.ts";
import { outcomeOf, ackFor } from "../src/w5/config.ts";
import { pullBlob } from "../src/html/pull.ts";
import type { z } from "zod";

const SCHEMAS: Record<string, z.ZodType> = Object.fromEntries(
  Object.entries({ ...LedgerApi, ...ItselfApi, ...ReadApi, ...TaskApi, StatusRes }).filter(([k, v]) => /Res$/.test(k) && typeof (v as { safeParse?: unknown })?.safeParse === "function"),
) as Record<string, z.ZodType>;

const out =(v: Record<string, unknown>) => process.stdout.write(JSON.stringify(v) + "\n");

function nodeSigner(): Signer {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pk = String(publicKey.export({ format: "jwk" }).x);
  return {
    publicKey: async () => pk,
    sign: async (h, c, purpose) => b64u(edSign(null, signedBytes(purpose === "auth" ? AUTH_PREFIX : PAIR_PREFIX, fromB64u(h), fromB64u(c)), privateKey)),
  };
}

/** a real WebSocket behind the SocketLike the machine takes; `cutAfterSend` drops what comes back and closes */
class Sock implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  readonly ws: WebSocket;
  #deaf = false;
  readonly dev: Dev;
  constructor(url: string, dev: Dev) {
    this.dev = dev;
    this.ws = new WebSocket(url);
    this.ws.binaryType = "arraybuffer";
    this.ws.onopen = () => this.onopen?.();
    this.ws.onmessage = (e) => { if (!this.#deaf) this.onmessage?.({ data: e.data }); };
    this.ws.onclose = (e) => this.onclose?.({ code: e.code, reason: e.reason });
    this.ws.onerror = (e) => this.onerror?.(e);
  }
  get binaryType() { return this.ws.binaryType; }
  set binaryType(v: string) { this.ws.binaryType = v as "arraybuffer"; }
  send(d: Uint8Array) {
    this.ws.send(d);
    this.dev.sent++;
    if (this.dev.cutAfterSend) { this.dev.cutAfterSend = false; this.cut(); }
  }
  /** the line goes: nothing more is read from it */
  cut() { this.#deaf = true; try { this.ws.close(); } catch { /* already going */ } }
  close(code?: number, reason?: string) { this.ws.close(code, reason); }
}

class Dev {
  readonly store = new Store();
  readonly signer = nodeSigner();
  readonly conn: Connection;
  readonly writes: Writes;
  readonly actions: ReturnType<typeof makeActions>;
  readonly presence: Presence;
  readonly push: PushRegistrar;
  readonly w5: ReturnType<typeof makeW5Actions>;
  /** Health Connect: a stand-in for modules/body-input that counts every call (P6: none while the hub says off) */
  readonly hcCalls = { permission: 0, readDays: 0 };
  hubSync: z.infer<typeof LedgerApi.BodySync> | null = null;
  readonly health: HealthSync;
  pairing: Pairing | null = null;
  sockets: Sock[] = [];
  sent = 0;
  cutAfterSend = false;
  online = true;
  /** a lane being watched: every change of its live text, and when its rows came */
  watch = new Map<string, { t: number; run: string; len: number }[]>();
  /** the most tries each op went out with (the op is gone once it settles) */
  tries = new Map<string, number>();
  tokenAt = 0;
  tokenSubs = new Set<(t: string) => void>();
  tokens: string[] = [];

  readonly name: string;
  constructor(name: string, tokens: string[] | null) {
    this.name = name;
    this.tokens = tokens ?? [];
    this.conn = new Connection({
      openSocket: (url) => {
        if (!this.online) throw new Error("network is off");
        const s = new Sock(url, this);
        this.sockets.push(s);
        return s;
      },
      signer: this.signer, store: this.store,
      onPaired: (p) => { this.pairing = p; },
    });
    this.writes = new Writes({ conn: this.conn, store: this.store });
    this.writes.subscribe(() => { for (const o of this.writes.ops()) this.tries.set(o.id, Math.max(o.tries, this.tries.get(o.id) ?? 0)); });
    this.actions = makeActions(this.writes, this.store, () => this.pairing?.device_id ?? null);
    this.w5 = makeW5Actions(this.writes, this.store);
    const calls = this.hcCalls;
    this.health = new HealthSync({
      reader: {
        available: true,
        permission: async () => { calls.permission++; return true; },
        readDays: async (from, to): Promise<DaySummary[]> => {
          calls.readDays++;
          const days: DaySummary[] = [];
          for (let d = from; daysBetween(d, to) >= 0; d = addDays(d, 1)) days.push({ date: d, metrics: { steps: 5000 + daysBetween(from, d) * 100, sleep_min: 420 } });
          return days;
        },
      },
      hubSync: () => this.hubSync,
      setHub: async (on) => {
        const r = await this.w5.setBodySync(on);
        if (r.ok) { const p = LedgerApi.BodySyncRes.safeParse(r.body); if (p.success) this.hubSync = p.data.sync; }
        return r;
      },
      sendDays: (days) => this.w5.bodySyncDays({ days }),
      today: () => localDate(Date.now()),
    });
    this.presence = new Presence({ send: (p) => { void this.actions.presence(p); } });
    // like Firebase: the same token every time until it rotates (`rotate`), then onToken tells the app
    const source: TokenSource = tokens
      ? { available: true, permission: async () => true, token: async () => tokens[this.tokenAt]!,
          onToken: (cb) => { this.tokenSubs.add(cb); return () => this.tokenSubs.delete(cb); } }
      : { available: false, permission: async () => false, token: async () => "", onToken: () => () => {} };
    let pref = true;
    this.push = new PushRegistrar({
      source, pref: { get: async () => pref, set: async (on) => { pref = on; } },
      send: async (token) => { const r = await this.actions.setPushToken(token); return r.ok ? { ok: true, body: r.body } : { ok: false, error: r.error }; },
      hasToken: () => (this.pairing ? this.store.get("device", this.pairing.device_id)?.data.push === true : false),
    });
    // as conn/client.ts: back on a connection, say where we are and hand over the token
    this.conn.subscribe((s) => { if (s.s === "live") { this.presence.reconnected(); void this.push.sync(); } });
    this.store.subscribe(() => {
      for (const [lane, log] of this.watch) {
        for (const l of this.store.liveOn(lane)) {
          let last: { len: number } | undefined;
          for (const x of log) if (x.run === l.run) last = x;
          if (!last || last.len !== l.text.length) log.push({ t: Date.now(), run: l.run, len: l.text.length });
        }
      }
    });
  }
}

const devs = new Map<string, Dev>();
const handles = new Map<number, { r: WriteResult | null; dev: Dev }>();
let nextH = 0;
const dev = (name: unknown): Dev => { const d = devs.get(String(name)); if (!d) throw new Error(`no device ${String(name)}`); return d; };
const until = async (what: string, f: () => boolean, ms: number) => {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 10)); }
};
const track = (d: Dev, p: Promise<WriteResult>): number => {
  const h = ++nextH;
  handles.set(h, { r: null, dev: d });
  void p.then((r) => { handles.get(h)!.r = r; });
  return h;
};
const resultOf = (h: number) => {
  const e = handles.get(h);
  if (!e?.r) return null;
  return { ...e.r, tries: e.r.op !== "-" ? (e.dev.tries.get(e.r.op) ?? 0) : 0 };
};
const awaitH = async (h: number, ms: number) => { await until(`write ${h}`, () => !!handles.get(h)?.r, ms); return resultOf(h); };

type Cmd = Record<string, any>;
const CMDS: Record<string, (c: Cmd) => Promise<Record<string, unknown>> | Record<string, unknown>> = {
  async add(c) {
    const d = new Dev(String(c.dev), Array.isArray(c.tokens) ? c.tokens : null);
    devs.set(d.name, d);
    const p = readPairCode(String(c.link));
    if (!p.ok) throw new Error(`pair code: ${p.error}`);
    d.conn.start({ pair: { code: p.code, name: String(c.name), platform: String(c.platform ?? "linux") } });
    await until(`${d.name} live`, () => d.conn.state.s === "live", 20_000);
    return { device_id: d.pairing?.device_id ?? null };
  },
  state(c) {
    const d = dev(c.dev);
    return { s: d.conn.state.s, push: d.push.state.s, sockets: d.sockets.length, sent: d.sent, seq: d.store.seq,
      ops: d.writes.ops().map((o) => ({ id: o.id, route: o.route, state: o.state, tries: o.tries })) };
  },
  /** one of makeActions' writes; `wait` ms: answer with its result, else a handle for `result` */
  async act(c) {
    const d = dev(c.dev);
    const fn = (d.actions as Record<string, (...a: any[]) => Promise<WriteResult> | null>)[String(c.fn)];
    if (!fn) throw new Error(`no action ${String(c.fn)}`);
    const p = fn(...(c.args ?? []));
    if (!p) return { skipped: true };
    const h = track(d, p);
    return c.wait ? { h, result: await awaitH(h, Number(c.wait)) } : { h };
  },
  /** sendMessage needs the thread as the store has it, as the screen passes it */
  async send(c) {
    const d = dev(c.dev);
    const th = d.store.get("thread", String(c.thread))?.data as Thread | undefined;
    if (!th) throw new Error(`no thread ${String(c.thread)} in the store`);
    const h = track(d, d.actions.sendMessage(th, String(c.text)));
    return c.wait ? { h, result: await awaitH(h, Number(c.wait)) } : { h };
  },
  /** decide with the draft_version on screen (the store's) */
  async decide(c) {
    const d = dev(c.dev);
    const a = d.store.get("approval", String(c.approval))?.data as Approval | undefined;
    if (!a) throw new Error(`no approval ${String(c.approval)} in the store`);
    const h = track(d, d.actions.decide(a, a.draft_version, { action: c.action }));
    return c.wait ? { h, result: await awaitH(h, Number(c.wait)) } : { h };
  },
  result(c) { return { result: resultOf(Number(c.h)) }; },
  async wait(c) { return { result: await awaitH(Number(c.h), Number(c.ms ?? 15_000)) }; },
  /** `key`, not `id`: `id` is the command's own */
  get(c) {
    const d = dev(c.dev);
    const r = c.base ? d.store.base(c.entity as EntityName, String(c.key)) : d.store.get(c.entity as EntityName, String(c.key));
    return { data: r?.data ?? null, pending: r?.pending ?? null };
  },
  list(c) { return { rows: dev(c.dev).store.list(c.entity as EntityName).map((r) => r.data) }; },
  live(c) { return { live: dev(c.dev).store.liveOn(String(c.lane)).map((l) => ({ run: l.run, text: l.text })) }; },
  timeline(c) {
    return { rows: dev(c.dev).store.timeline(String(c.lane)).map((r) => {
      const x = r.rec.data as { text?: string | null; body?: { text?: string }; status?: string; kind?: string };
      return { entity: r.entity, id: r.id, kind: x.kind ?? null, status: x.status ?? null, text: x.text ?? x.body?.text ?? null, pending: r.rec.pending ?? null };
    }) };
  },
  watch(c) { dev(c.dev).watch.set(String(c.lane), []); return {}; },
  watched(c) { return { log: dev(c.dev).watch.get(String(c.lane)) ?? [] }; },
  presence(c) {
    const p = dev(c.dev).presence;
    if (c.do === "view") p.view(c.ref ?? null);
    else if (c.do === "fg") p.foreground(!!c.on);
    else p.activity();
    return {};
  },
  /** cut: `after-send` arms the next frame out; `now` drops the line at once */
  cut(c) {
    const d = dev(c.dev);
    if (c.mode === "after-send") d.cutAfterSend = true;
    else d.sockets.at(-1)?.cut();
    return {};
  },
  net(c) {
    const d = dev(c.dev);
    d.online = !!c.on;
    if (!d.online) d.sockets.at(-1)?.cut();
    else d.conn.retryNow();
    return {};
  },
  async live_again(c) { const d = dev(c.dev); await until(`${d.name} live`, () => d.conn.state.s === "live", Number(c.ms ?? 20_000)); return {}; },
  /** what this phone would show for an FCM message (push.ts presentation) */
  shows(c) { return { shown: presentation(c.data, c.title ?? null, c.body ?? null) }; },
  /** the FCM SDK hands the app a new token (onNewToken) */
  rotate(c) {
    const d = dev(c.dev);
    d.tokenAt = Math.min(d.tokenAt + 1, d.tokens.length - 1);
    for (const cb of d.tokenSubs) cb(d.tokens[d.tokenAt]!);
    return {};
  },
  async push_sync(c) { const d = dev(c.dev); await d.push.sync(); return { push: d.push.state.s }; },
  stop(c) { dev(c.dev).conn.stop(); return {}; },

  // ── W5 (hub/test/smoke-w5.ts) ──
  /** one of makeW5Actions' writes, like `act` */
  async w5(c) {
    const d = dev(c.dev);
    const fn = (d.w5 as Record<string, (...a: any[]) => Promise<WriteResult>>)[String(c.fn)];
    if (!fn) throw new Error(`no W5 action ${String(c.fn)}`);
    const h = track(d, fn(...(c.args ?? [])));
    return c.wait ? { h, result: await awaitH(h, Number(c.wait)) } : { h };
  },
  /** a page's read (w5/fetch.ts getParsed: the contract's schema or a refusal); `into` puts its rows in the store */
  async get5(c) {
    const d = dev(c.dev);
    const schema = SCHEMAS[String(c.schema)];
    if (!schema) throw new Error(`no schema ${String(c.schema)}`);
    const r = await getParsed(d.conn, String(c.path), schema, c.query);
    if (r.ok) {
      const data = r.data as Record<string, unknown>;
      if (c.into) intoStore(d.store, c.into.entity as EntityName, (data[String(c.into.key)] as unknown[]) ?? [], typeof data.seq === "number" ? data.seq : undefined);
      if (c.path === "/api/v1/body") d.hubSync = (data as z.infer<typeof BodyRes>).sync;
    }
    return { r };
  },
  /** a POST that writes nothing (imports/preview, config form/preview) */
  async post5(c) {
    const d = dev(c.dev);
    const schema = SCHEMAS[String(c.schema)];
    if (!schema) throw new Error(`no schema ${String(c.schema)}`);
    return { r: await postParsed(d.conn, String(c.path), c.body, schema) };
  },
  /** a checkup report in chunks (w5/upload.ts), from a whole-file base64 like a camera photo */
  async upload(c) {
    const d = dev(c.dev);
    let chunks = 0;
    const r = await uploadReport(b64Source(String(c.name), String(c.mime), String(c.b64)), (req) => { chunks++; return d.w5.bodyUploadChunk(req); }, undefined, c.upload_id);
    return { r, chunks };
  },
  /** Health Connect (w5/healthSync.ts) behind the counting reader: on | off | sync */
  async hc(c) {
    const d = dev(c.dev);
    const r = c.do === "on" ? await d.health.turnOn() : c.do === "off" ? await d.health.turnOff() : await d.health.syncNow();
    return { r, calls: { ...d.hcCalls } };
  },
  /** a config save as the editor does it (w5/config.ts): refused for widening → tick exactly those keys → resend */
  async cfgsave(c) {
    const d = dev(c.dev);
    const send = (ack?: string[]) => c.form
      ? d.w5.saveConfigForm(String(c.file), c.values, String(c.hash), ack)
      : d.w5.saveConfigRaw(String(c.file), String(c.yaml), String(c.hash), ack);
    const first = outcomeOf(await send());
    if (first.kind !== "need_ack" || !c.tick) return { first };
    const ack = ackFor(first.keys, first.keys);
    return { first, second: outcomeOf(await send(ack ?? undefined)) };
  },
  /** a blob as the 链路 page pulls it (html/pull.ts) */
  async blob(c) {
    const d = dev(c.dev);
    const r = await pullBlob(String(c.sha), Number(c.max ?? 4 * 1024 * 1024), { request: (m, p, o) => d.conn.request(m, p, o) });
    return r.ok ? { ok_: true, text: new TextDecoder().decode(r.bytes) } : { ok_: false, error: r.error };
  },
  /** everything this device holds: every store row of every entity, every op in the write layer (bodies included) */
  dump(c) {
    const d = dev(c.dev);
    const store: Record<string, unknown[]> = {};
    for (const e of ENTITY_NAMES) store[e] = d.store.list(e as EntityName).map((r) => r.data);
    return { text: JSON.stringify({ store, ops: d.writes.ops(), live: [...d.watch.keys()].map((l) => d.store.liveOn(l)) }) };
  },
};

createInterface({ input: process.stdin }).on("line", async (line) => {
  let c: Cmd;
  try { c = JSON.parse(line); } catch { return; }
  if (process.env.SMOKE_DEBUG) process.stderr.write(`client ${Date.now()} got ${c.id} ${c.cmd}\n`);
  try { out({ id: c.id, ok: true, ...(await CMDS[String(c.cmd)]!(c)) }); }
  catch (e) { out({ id: c.id, ok: false, error: String((e as Error)?.message ?? e) }); }
}).on("close", () => { for (const d of devs.values()) d.conn.stop(); setTimeout(() => process.exit(0), 200).unref(); });
out({ ready: true });
