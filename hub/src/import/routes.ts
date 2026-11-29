// `sbot import` over hub-admin.sock only. main.ts router() answers these before the api dispatcher, so the relay
// (which goes straight to the dispatcher) can never reach them, and they are not part of the /api/v1 protocol.
// The path keeps the /api/v1 prefix because the frame schema requires one; `admin/` marks it as socket-only.
import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { Req } from "../../../protocol/frames.ts";
import type { Db } from "../db/db.ts";
import type { Home } from "../home.ts";
import { ConfigError, saveConfigText } from "../config/write.ts";
import { log } from "../log.ts";
import { scanConfig } from "./config-pick.ts";
import { heldNotices, runQuiet } from "./quiet.ts";
import { ImportRefused, plan, runInProgress, runState, startRun, verify, type ImportDeps } from "./run.ts";

export const IMPORT_PREFIX = "/api/v1/admin/import";

export interface ImportCtx {
  db: Db; h: Home;
  /** readers and the model call for one request; main.ts builds them from lark-cli, the bot secrets and the proxy */
  deps(): Promise<Pick<ImportDeps, "user" | "bot" | "mail" | "call">>;
  now?: () => number;
}

type Out = { status: number; body?: unknown };
const bad = (error: string, status = 400): Out => ({ status, body: { error } });

const same = (a: string, b: string) => { try { return realpathSync(a) === realpathSync(b); } catch { return false; } };

/** the old db copy and home: absolute, existing, and never this hub's own db or home */
function paths(ctx: ImportCtx, b: Record<string, unknown>, needDb = true): { oldDb: string; oldHome?: string } | string {
  const oldDb = typeof b.old_db === "string" ? b.old_db : "";
  const oldHome = typeof b.old_home === "string" && b.old_home ? b.old_home : undefined;
  if (needDb) {
    if (!oldDb || !isAbsolute(oldDb)) return "--old-db 要给旧库副本的绝对路径";
    if (!existsSync(oldDb) || !statSync(oldDb).isFile()) return `旧库副本不在：${oldDb}`;
    if (same(oldDb, ctx.h.db)) return "--old-db 指向的是这个 hub 自己的库";
  }
  if (oldHome) {
    if (!isAbsolute(oldHome) || !existsSync(oldHome)) return `旧 home 不在：${oldHome}`;
    if (same(oldHome, ctx.h.root)) return "--old-home 指向的是这个 hub 自己的 home";
  }
  return { oldDb, oldHome };
}

const daysOf = (v: unknown): number | null | string => {
  if (v === undefined || v === null) return null;
  return typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 3650 ? v : "--days 要是 1～3650 的整数";
};

export function importRoutes(ctx: ImportCtx): (req: Req) => Promise<Out | undefined> {
  return async (req) => {
    if (req.path !== IMPORT_PREFIX && !req.path.startsWith(`${IMPORT_PREFIX}/`)) return undefined;
    const sub = req.path.slice(IMPORT_PREFIX.length) || "/";
    const b = (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {}) as Record<string, unknown>;
    try {
      // POST although it only reads: the admin frame carries a path, not a query string
      if (req.method === "POST" && sub === "/config") {
        const p = paths(ctx, { old_home: b.old_home }, false);
        if (typeof p === "string") return bad(p);
        if (!p.oldHome) return bad("--old-home 要给旧 home 的绝对路径");
        return { status: 200, body: { entries: scanConfig(p.oldHome) } };
      }
      if (req.method === "POST" && sub === "/config/take") {
        if (typeof b.file !== "string" || typeof b.text !== "string" || typeof b.hash !== "string") return bad("要 file、text、hash");
        if (b.file === "node.yaml") return bad("node.yaml 在节点机器上，hub 不写");
        // part of the import: the change and widening notices are held (quiet.ts holdNotice), not sent. A rehearsal
        // home's --pick sent 10 of them to the admin outlet before the run had even started (W6b). The widening is
        // still detected and shown: in the CLI's answer below, in config_changes, and in `import status`.
        const r = await runQuiet(() => saveConfigText(ctx.db, b.file as string, b.text as string, b.hash as string, { source: "manual", actor: "cli", what: "sbot import config --pick" }));
        return { status: 200, body: { file: b.file, changed: r.changed, widened: r.widened, held: heldNotices().n } };
      }
      if (req.method === "GET" && sub === "/status") {
        return { status: 200, body: { running: runInProgress(), run: runState(ctx.db), plan: !!ctx.db.kvGet("import.plan"), held: heldNotices() } };
      }
      if (req.method === "POST" && (sub === "/plan" || sub === "/run" || sub === "/verify")) {
        const p = paths(ctx, b);
        if (typeof p === "string") return bad(p);
        const days = daysOf(b.days);
        if (typeof days === "string") return bad(days);
        const d: ImportDeps = { db: ctx.db, h: ctx.h, oldDb: p.oldDb, oldHome: p.oldHome, now: ctx.now };
        if (sub === "/verify") return { status: 200, body: verify(d) };
        Object.assign(d, await ctx.deps());
        if (sub === "/plan") {
          if (runInProgress()) return bad("导入正在跑：等它跑完再估", 409);
          return { status: 200, body: await plan(d, { days }) };
        }
        const accept = b.accept_cost;
        if (accept !== undefined && (typeof accept !== "number" || !(accept >= 0))) return bad("--accept-cost 要是美元数");
        return { status: 200, body: startRun(d, { days, acceptCost: accept as number | undefined }) };
      }
      return bad("不认识的 import 请求", 404);
    } catch (e) {
      if (e instanceof ImportRefused) return bad(e.message, e.status);
      if (e instanceof ConfigError) return bad(e.message, (e as ConfigError & { status?: number }).status ?? 400);
      log("import", "request failed", { path: sub, err: String((e as Error)?.message ?? e).slice(0, 200) });
      return bad(String((e as Error)?.message ?? e).slice(0, 300), 500);
    }
  };
}
