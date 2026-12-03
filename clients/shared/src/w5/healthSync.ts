// Health Connect daily summaries (§读5.2, §触6.9 P6; protocol/api/ledgers.ts BodySync). Off by default; the switch
// lives on the hub (a new source is mine to open, §0.3). While it is off — or until the hub has said it is on — the
// phone reads nothing: no permission prompt, no query, not even "is Health Connect installed". Only daily summaries go
// up, never raw tracks; at most 31 days per call. Plain TS behind HealthReader (the Android bridge is
// modules/body-input), so the "reads nothing while off" rule is tested here.
import type { z } from "zod";
import { BodySyncDaysRes, BodySyncRes, type BodySync as BodySyncSchema } from "../../../../protocol/api/ledgers.ts";
import type { WriteResult } from "../conn/writes.ts";
import { addDays, daysBetween } from "./dates.ts";

type BodySync = z.infer<typeof BodySyncSchema>;

export type DaySummary = { date: string; metrics: Record<string, number> };

/** The platform's Health Connect side (Android bridge; elsewhere `available` is false and nothing is called). */
export interface HealthReader {
  readonly available: boolean;
  /** asks for read permission on the daily aggregates only; true = granted */
  permission(): Promise<boolean>;
  /** one summary per local date in [from, to] (both inclusive), aggregates only */
  readDays(from: string, to: string): Promise<DaySummary[]>;
}

export type SyncDeps = {
  reader: HealthReader;
  /** the hub's switch as last heard (GET /body or a write's answer) */
  hubSync: () => BodySync | null;
  setHub: (on: boolean) => Promise<WriteResult>;
  sendDays: (days: DaySummary[]) => Promise<WriteResult>;
  today: () => string;
};

/** first sync reaches this many days back */
export const FIRST_DAYS = 14;
export const BATCH = 31;

export type SyncResult = { ok: true; saved: number; sync: BodySync | null } | { ok: false; why: string };

export class HealthSync {
  readonly #d: SyncDeps;
  #running: Promise<SyncResult> | null = null;
  /** the switch went off while a sync was out: stop before the next read or send */
  #gen = 0;
  constructor(d: SyncDeps) { this.#d = d; }

  /** Switch it on: the hub first; only once it says on do we ask Android for permission and read. */
  async turnOn(): Promise<SyncResult> {
    if (!this.#d.reader.available) return { ok: false, why: "这台设备没有 Health Connect" };
    const r = await this.#d.setHub(true);
    if (!r.ok) return { ok: false, why: r.error || "主没开" };
    const p = BodySyncRes.safeParse(r.body);
    if (!p.success || !p.data.sync.on) return { ok: false, why: "主那边还关着" };
    return this.syncNow(p.data.sync);
  }

  /** Switch it off: from here on nothing is read, even if a sync is half-way. */
  async turnOff(): Promise<WriteResult> {
    this.#gen++;
    return this.#d.setHub(false);
  }

  /** Read the days since the last one the hub has and send them up. Does nothing while the hub's switch is off. */
  syncNow(known?: BodySync): Promise<SyncResult> {
    this.#running ??= this.#sync(known).finally(() => { this.#running = null; });
    return this.#running;
  }

  async #sync(known?: BodySync): Promise<SyncResult> {
    const gen = this.#gen;
    const on = () => gen === this.#gen && (known ?? this.#d.hubSync())?.on === true;
    if (!on()) return { ok: false, why: "关着：一条不读" };
    if (!this.#d.reader.available) return { ok: false, why: "这台设备没有 Health Connect" };
    if (!(await this.#d.reader.permission())) return { ok: false, why: "系统没给读权限" };
    const sync = known ?? this.#d.hubSync();
    const today = this.#d.today();
    const from = sync?.last_date ? addDays(sync.last_date, 1) : addDays(today, -(FIRST_DAYS - 1));
    if (daysBetween(from, today) < 0) return { ok: true, saved: 0, sync: sync ?? null };
    let saved = 0, last: BodySync | null = sync ?? null;
    for (let start = from; daysBetween(start, today) >= 0; start = addDays(start, BATCH)) {
      if (!on()) return { ok: false, why: "中途关了：停下了" };
      const end = daysBetween(addDays(start, BATCH - 1), today) >= 0 ? addDays(start, BATCH - 1) : today;
      const days = (await this.#d.reader.readDays(start, end)).filter((d) => Object.keys(d.metrics).length > 0).slice(0, BATCH);
      if (!on()) return { ok: false, why: "中途关了：停下了" };
      if (!days.length) continue;
      const r = await this.#d.sendDays(days);
      if (!r.ok) return { ok: false, why: r.status === 409 ? "主那边关了" : r.error || "没传上" };
      const p = BodySyncDaysRes.safeParse(r.body);
      if (p.success) { saved += p.data.saved; last = p.data.sync; if (!p.data.sync.on) break; }
    }
    return { ok: true, saved, sync: last };
  }
}
