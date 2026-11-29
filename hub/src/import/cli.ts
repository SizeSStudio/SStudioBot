// The `sbot import …` half of the CLI (09 「sbot import」). Only talks to the hub over hub-admin.sock; the hub does the
// reading and writing. `run` starts the import and follows its progress; stopping the CLI does not stop the import.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import type { PickEntry } from "./config-pick.ts";
import type { Plan, RunState, Verify } from "./run.ts";
import type { Held } from "./quiet.ts";

const P = "/api/v1/admin/import";

export type ImportCmd =
  | { cmd: "import"; sub: "config"; oldHome: string }
  | { cmd: "import"; sub: "plan" | "verify"; oldDb: string; oldHome?: string; days?: number }
  | { cmd: "import"; sub: "run"; oldDb: string; oldHome: string; days?: number; acceptCost?: number; wait: boolean }
  | { cmd: "import"; sub: "status" };

export function parseImport(rest: string[], usage: (m: string) => Error): ImportCmd {
  const [sub, ...args] = rest;
  const o: { oldDb?: string; oldHome?: string; days?: number; acceptCost?: number; pick?: boolean; wait: boolean } = { wait: true };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!, v = () => { const x = args[++i]; if (!x) throw usage(`${a} 后面要跟值`); return x; };
    if (a === "--old-db") o.oldDb = resolve(v());
    else if (a === "--old-home") o.oldHome = resolve(v());
    else if (a === "--days") { const n = Number(v()); if (!Number.isInteger(n) || n < 1 || n > 3650) throw usage("--days 要是 1～3650 的整数"); o.days = n; }
    else if (a === "--accept-cost") { const n = Number(v()); if (!(n >= 0)) throw usage("--accept-cost 要是美元数"); o.acceptCost = n; }
    else if (a === "--pick") o.pick = true;
    else if (a === "--no-wait") o.wait = false;
    else throw usage(`import 不认识 ${a}`);
  }
  if (sub === "status") return { cmd: "import", sub };
  if (sub === "config") {
    if (!o.pick) throw usage("import config 要带 --pick");
    if (!o.oldHome) throw usage("import config --pick 要 --old-home <旧 home>");
    return { cmd: "import", sub, oldHome: o.oldHome };
  }
  if (sub === "plan" || sub === "verify" || sub === "run") {
    if (!o.oldDb) throw usage(`import ${sub} 要 --old-db <旧库副本>`);
    if (sub === "run") {
      if (!o.oldHome) throw usage("import run 要 --old-home <旧 home>（旧 import 的原件在里面）");
      return { cmd: "import", sub, oldDb: o.oldDb, oldHome: o.oldHome, days: o.days, acceptCost: o.acceptCost, wait: o.wait };
    }
    return { cmd: "import", sub, oldDb: o.oldDb, oldHome: o.oldHome, days: sub === "plan" ? o.days : undefined };
  }
  throw usage("import config --pick | plan | run | status | verify");
}

/** the terminal side of --pick: tests replace both */
export interface ImportIo {
  ask(q: string): Promise<string>;
  edit(text: string): Promise<string>;
  sleep?(ms: number): Promise<void>;
}

const ttyIo = (): ImportIo => ({
  async ask(q) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try { return (await rl.question(q)).trim(); } finally { rl.close(); }
  },
  async edit(text) {
    // a private temp dir, gone right after: the file may hold self.yaml
    const dir = mkdtempSync(join(tmpdir(), "sbot-pick-"));
    const f = join(dir, "edit.yaml");
    try {
      writeFileSync(f, text, { mode: 0o600 });
      const r = spawnSync(process.env.VISUAL || process.env.EDITOR || "vi", [f], { stdio: "inherit" });
      if (r.status !== 0) throw new Error("编辑器没正常退出，这个文件不带");
      return readFileSync(f, "utf8");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
});

type Print = (s: string) => unknown;
type Admin = (method: "GET" | "POST", path: string, body?: unknown) => Promise<unknown>;

export async function importCmd(c: ImportCmd, x: { out: Print; err: Print; admin: Admin; io?: ImportIo }): Promise<number> {
  const { out, admin } = x;
  const io = x.io ?? ttyIo();
  if (c.sub === "config") {
    const r = await admin("POST", `${P}/config`, { old_home: c.oldHome }) as { entries: PickEntry[] } | undefined;
    if (!r) return 1;
    let taken = 0, held = 0;
    for (const e of r.entries) {
      out(`\n━━ ${e.from}${e.file && e.file !== e.from ? ` → ${e.file}` : ""}${e.note ? `（${e.note}）` : ""}`);
      if (!e.file) { if (e.text) out(e.text); continue; }
      if (e.same) { out("和这里一样，跳过。"); continue; }
      out(e.diff || "（没有差异）");
      let text = e.text;
      for (;;) {
        const a = (await io.ask("带过来？[t]带 [s]不带 [e]改了再带 > ")).toLowerCase();
        if (a === "s" || a === "") { text = ""; break; }
        if (a === "e") { try { text = await io.edit(text); } catch (er) { x.err(String((er as Error).message)); text = ""; } break; }
        if (a === "t") break;
      }
      if (!text) { out("不带。"); continue; }
      const w = await admin("POST", `${P}/config/take`, { file: e.file, text, hash: e.current?.hash ?? "" }) as { changed: boolean; widened: string[]; held?: number } | undefined;
      if (!w) continue;
      held = w.held ?? held;
      taken += w.changed ? 1 : 0;
      out(w.changed ? `带了 ${e.file}。` : "内容一样，没改。");
      if (w.widened.length) out(`注意，放宽了：\n${w.widened.map((l) => `  - ${l}`).join("\n")}`);
    }
    out(`\n带了 ${taken} 个文件。${held ? `管理通知压下了 ${held} 条，没发（sbot import status 看）。` : ""}`);
    return 0;
  }
  if (c.sub === "status") {
    const r = await admin("GET", `${P}/status`) as { running: boolean; run: RunState | null; plan: boolean; held?: Held } | undefined;
    if (!r) return 1;
    out(r.run ? stateLine(r.run) : r.plan ? "还没跑过 run（有 plan）。" : "还没跑过 plan。");
    if (r.held?.n) out(heldText(r.held));
    return 0;
  }
  if (c.sub === "plan") {
    const p = await admin("POST", `${P}/plan`, { old_db: c.oldDb, old_home: c.oldHome, days: c.days }) as Plan | undefined;
    if (!p) return 1;
    out(planText(p));
    return 0;
  }
  if (c.sub === "verify") {
    const v = await admin("POST", `${P}/verify`, { old_db: c.oldDb, old_home: c.oldHome }) as Verify | undefined;
    if (!v) return 1;
    const { text, ok } = verifyText(v);
    out(text);
    return ok ? 0 : 1;
  }
  if (c.sub !== "run") return 2;
  const s = await admin("POST", `${P}/run`, { old_db: c.oldDb, old_home: c.oldHome, days: c.days, accept_cost: c.acceptCost }) as RunState | undefined;
  if (!s) return 1;
  out(`导入开始了（${c.days ? `近 ${c.days} 天` : "全部"}）。停掉这个命令不会停导入；sbot import status 看进度。`);
  if (!c.wait) return 0;
  const sleep = io.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let last = "";
  for (;;) {
    await sleep(2000);
    const r = await admin("GET", `${P}/status`) as { running: boolean; run: RunState | null } | undefined;
    if (!r?.run) return 1;
    const line = stateLine(r.run);
    if (line !== last) { out(line); last = line; }
    if (r.run.state === "done") return 0;
    if (r.run.state === "failed") return 1;
  }
}

/** what the import held back instead of telling the admin outlet: each notice's first line, the widening ones whole */
export function heldText(h: Held): string {
  const lines = h.items.map((x) => {
    const [head = "", ...rest] = x.text.split("\n");
    return /放宽/.test(head) ? [head, ...rest.map((l) => `    ${l}`)].join("\n") : head;
  });
  return [`管理通知压下了 ${h.n} 条，没发${h.n > h.items.length ? `（只留了最近 ${h.items.length} 条）` : ""}：`, ...lines.map((l) => `  ${l}`)].join("\n");
}

const STEP: Record<string, string> = { carry: "1 带过去", pull: "2 拉消息", triage: "3 分拣归事", reapply: "4 重新应用 imports", rebuild: "4 重算 pages 和图谱" };

function stateLine(s: RunState): string {
  const p = s.progress;
  const bits = [
    p.carried ? `带过去 ${Object.entries(p.carried).map(([k, v]) => `${k} ${v}`).join("、")}` : "",
    p.read !== undefined ? `会话 ${p.chats_done ?? 0}/${p.chats ?? 0}、消息 ${p.read}` : "",
    p.mail ? `邮件 ${p.mail}` : "", p.sources ? `信息源 ${p.sources}` : "",
    p.sorted !== undefined ? `分拣 ${p.sorted}${p.rules_only ? `（只按规则 ${p.rules_only}）` : ""}` : "",
    p.reapplied !== undefined ? `imports ${p.reapplied}` : "",
    p.read_errors?.length ? `读失败 ${p.read_errors.length}` : "",
  ].filter(Boolean).join("；");
  const head = s.state === "running" ? `在跑：${s.step ? STEP[s.step] : "准备"}` : s.state === "done" ? "跑完了" : `停在 ${s.step ? STEP[s.step] : "?"}：${s.error ?? ""}（再跑 run 接着来）`;
  return `${head}。${bits}`;
}

export function planText(p: Plan): string {
  const by = new Map<string, { n: number; convs: number }>();
  for (const c of p.convs) if (!c.skip) { const x = by.get(c.surface) ?? { n: 0, convs: 0 }; x.n += c.n; x.convs++; by.set(c.surface, x); }
  const skipped = p.convs.filter((c) => c.skip);
  return [
    `窗口      ${p.days ? `近 ${p.days} 天` : "全部（飞书给多少读多少）"}`,
    `会话      ${p.convs.length - skipped.length} 个要读${skipped.length ? `，${skipped.length} 个不读（${[...new Set(skipped.map((c) => c.skip))].join("、")}）` : ""}`,
    ...[...by].map(([s, x]) => `  ${s.padEnd(18)} ${String(x.convs).padStart(4)} 个  ${String(x.n).padStart(7)} 条`),
    `邮件      ${p.mail.reduce((a, m) => a + m.n, 0)} 封${p.mail.length ? `（${p.mail.map((m) => `${m.source}/${m.folder} ${m.n}`).join("、")}）` : ""}`,
    `信息源    ${p.sources.length} 个（各拉一次，不进估算）`,
    `imports   ${p.imports.length} 个要重新应用${p.imports.some((i) => !i.found) ? `，${p.imports.filter((i) => !i.found).length} 个原件找不到` : ""}`,
    `消息      共 ${p.messages} 条；预计事件 ${p.events_expected} 件`,
    `成本      约 ${p.cost.total} 美元 = 分拣 ${p.cost.triage} + 归事 ${p.cost.events} + 重新整理 imports ${p.cost.imports}（每条 ${p.cost.per_message}）`,
    `上限      import.max_usd ${p.cost.max_usd}${p.cost.total > p.cost.max_usd ? ` → 超了：run 要加 --accept-cost ${Math.ceil(p.cost.total)}` : ""}`,
    `时长      约 ${p.duration_min} 分钟`,
    ...(p.errors.length ? ["", "问题：", ...p.errors.map((e) => `  - ${e}`)] : []),
  ].join("\n");
}

export function verifyText(v: Verify): { text: string; ok: boolean } {
  const rows: [string, string, boolean][] = [];
  const add = (k: string, val: string, good: boolean) => rows.push([k, val, good]);
  if (v.window?.days) add("窗口", `近 ${v.window.days} 天：旧库也只数这之后的消息和要我回的`, true);
  add("消息（旧会话合计）", `旧 ${v.totals.old}，现在 ${v.totals.now}；比旧少的会话 ${v.totals.fewer} 个`, v.totals.fewer === 0);
  add("原件", `旧 ${v.raw.old_files} 个（${v.raw.old_sha}），raw/ ${v.raw.files} 个（${v.raw.sha}）；旧的缺 ${v.raw.missing}`, v.raw.missing === 0);
  add("life_notes", `旧 ${v.carried.life_notes[0]}，现在 ${v.carried.life_notes[1]}`, v.carried.life_notes[0] === v.carried.life_notes[1]);
  add("follow-up", `旧 ${v.carried.followups[0]}，现在 ${v.carried.followups[1]}`, v.carried.followups[0] <= v.carried.followups[1]);
  add("imports 重新应用", `旧 ${v.imports.old_applied}，重新应用 ${v.imports.reapplied}`, v.imports.old_applied === v.imports.reapplied);
  add("事件、事", `事件 ${v.derived.events}（旧 ${v.derived.old_events}），事 ${v.derived.matters}（旧 ${v.derived.old_matters}），开着要我回的 ${v.derived.open_asks}`, true);
  add("旧库开着的要我回", `${v.old_open_asks.total} 条：对上开着的 ${v.old_open_asks.found_open}，对上已关的 ${v.old_open_asks.found_closed}，找不到 ${v.old_open_asks.missing.length}${v.old_open_asks.missing.length ? `（旧事件 #${v.old_open_asks.missing.slice(0, 30).join("、#")}${v.old_open_asks.missing.length > 30 ? "…" : ""}）` : ""}`, v.old_open_asks.missing.length === 0);
  add("出口", `outbox ${v.exits.outbox} 行（run 之后 ${v.exits.outbox_since_run}），push_queue ${v.exits.push_queue} 行（run 之后 ${v.exits.push_since_run}）`, v.exits.outbox_since_run === 0 && v.exits.push_since_run === 0);
  add("花费", `实际 ${v.cost.actual} 美元，估算 ${v.cost.estimate ?? "?"}${v.cost.diff_pct !== null ? `（${v.cost.diff_pct > 0 ? "+" : ""}${v.cost.diff_pct}%）` : ""}`, v.cost.diff_pct === null || Math.abs(v.cost.diff_pct) <= 30);
  add("run", `${v.run.state ?? "没跑过"}；只按规则分拣 ${v.run.rules_only} 条；读失败 ${v.run.read_errors} 处`, v.run.state === "done" && v.run.read_errors === 0);
  const fewer = v.conversations.filter((c) => c.now < c.old);
  const text = [
    ...rows.map(([k, val, good]) => `${good ? "✓" : "✗"} ${k.padEnd(14)} ${val}`),
    ...(fewer.length ? ["", "比旧少的会话：", ...fewer.slice(0, 50).map((c) => `  ${c.chat_id}  ${c.surface}  旧 ${c.old} → ${c.now}`)] : []),
  ].join("\n");
  return { text, ok: rows.every((r) => r[2]) };
}
