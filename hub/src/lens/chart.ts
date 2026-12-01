// 确定性脚本排盘 (DESIGN §参3): the chart / cast scripts of the read-only lens plugin (deploy/lens) run here as child
// processes before the lens session, so no model computes a chart and the session needs no shell. Birth data reaches
// a script on stdin — a small wrapper sets argv inside the child — never on a command line that other accounts on the
// machine can read in /proc ※. The child gets a bare environment (PATH, a scratch HOME) and a scratch cwd.
// No plugin, or a script that fails: the reading fails with that reason (a model never stands in for the script).
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localStamp } from "../time.ts";
import type { LensJob } from "./lens.ts";

export const pluginDir = (env: NodeJS.ProcessEnv = process.env): string =>
  env.UT_LENS_PLUGIN ?? env.SBOT_LENS_PLUGIN ?? (existsSync("/opt/ut/plugins/ut-lens") ? "/opt/ut/plugins/ut-lens" : "/opt/sbot/plugins/sbot-lens");
export function pluginVersion(dir = pluginDir()): string {
  try { return String(JSON.parse(readFileSync(join(dir, ".claude-plugin", "plugin.json"), "utf8")).version ?? "?"); } catch { return "?"; }
}

const SCRIPTS = {
  liuyao: "skills/liuyao-guanxiang/scripts/qigua.mjs",
  ziwei: "skills/ziwei-chart/dist/src/cli/ziwei-chart.js",
} as const;
const TIMEOUT_MS = 60_000;
const FILE_MAX = 2_000_000;

// reads {script, args} from stdin, then runs the script as if started with those args. An ES module script (qigua.mjs)
// runs on import; a CommonJS one (ziwei-chart.js) only runs under `require.main === module`, so its runCli is called.
const WRAP = `const c=[];for await(const x of process.stdin)c.push(x);const{script,args}=JSON.parse(Buffer.concat(c).toString("utf8"));`
  + `process.argv=[process.argv[0],script,...args];const{pathToFileURL}=await import("node:url");const m=await import(pathToFileURL(script).href);`
  + `const cli=m.runCli??m.default?.runCli;if(typeof cli==="function"){try{process.exitCode=(await cli(args))??0}catch(e){console.error(String(e?.message??e));process.exitCode=1}}`;

export class ChartError extends Error {}

function runScript(script: string, args: string[], cwd: string): Promise<string> {
  return new Promise((ok, bad) => {
    const child = execFile(process.execPath, ["--input-type=module", "-e", WRAP], {
      cwd, timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, encoding: "utf8",
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: cwd, LANG: "C.UTF-8", TZ: process.env.TZ ?? "Asia/Shanghai" },
    }, (err, stdout, stderr) => {
      if (err) return bad(new ChartError(`排盘脚本出错：${String(stderr || err.message).trim().slice(0, 300)}`));
      ok(stdout);
    });
    child.stdin?.end(JSON.stringify({ script, args }));
  });
}

/** text files the script left in its out dir (charts), plain names only */
function outFiles(dir: string, prefix: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    // text and json only: the html rendering is for people, the session reads chart.txt / chart.json
    if (!statSync(p).isFile() || statSync(p).size > FILE_MAX || !/\.(json|md|txt)$/i.test(f)) continue;
    out[`${prefix}${f.replace(/[\/\\]/g, "_")}`] = readFileSync(p, "utf8");
  }
  return out;
}

/**
 * The deterministic part of one lens job: what the scripts computed, as kb files.
 *   liuyao (every method)        → cast.txt (the cast, its 互卦 and the reading material, from qigua.mjs)
 *   ziwei with birth, no frozen  → charts/* (ziwei-chart build from chart_input; frozen by lens.ts for this version)
 *   ziwei zhanbu                 → event/* (an event chart for this moment)
 */
export async function chartFiles(job: LensJob, o: { plugin?: string; cast?: string; now?: number } = {}): Promise<{ files: Record<string, string>; charts: Record<string, string> }> {
  const plugin = o.plugin ?? pluginDir();
  const lens = job.lens as keyof typeof SCRIPTS;
  const rel = SCRIPTS[lens];
  if (!rel) return { files: {}, charts: {} };
  const script = join(plugin, rel);
  if (!existsSync(script)) throw new ChartError(`这台主上没有排盘脚本（${rel}）：镜头插件没装（deploy/lens）`);
  const scratch = mkdtempSync(join(tmpdir(), "sbot-chart-"));
  try {
    if (lens === "liuyao") {
      const cast = o.cast ?? job.cast ?? "dayan";
      const text = await runScript(script, [cast, "--q", String(job.reading.question ?? "").slice(0, 500), "--hu", "--text"], scratch);
      if (!text.trim()) throw new ChartError("起卦脚本没有输出");
      return { files: { "cast.txt": text }, charts: {} };
    }
    const hasFrozen = Object.keys(job.files).some((k) => k.startsWith("charts/"));
    if (job.method === "zhanbu") {
      const out = join(scratch, "event");
      await runScript(script, ["build", "--datetime", localStamp(o.now).slice(0, 16), "--profile", "random-event", "--gender", "male", "--out-dir", out], scratch);
      const files = outFiles(out, "event/");
      if (!Object.keys(files).length) throw new ChartError("紫占的盘没排出来");
      return { files, charts: {} };
    }
    if (hasFrozen) return { files: {}, charts: {} };
    const self = JSON.parse(job.files["self.yaml"] ?? "null") as { chart_input?: { datetime: string; longitude: number; gender: string; timezone?: number } } | null;
    const ci = self?.chart_input;
    if (!ci) throw new ChartError("出生信息不全，排不了盘");
    const out = join(scratch, "charts");
    await runScript(script, ["build", "--datetime", ci.datetime, "--longitude", String(ci.longitude), "--gender", ci.gender,
      ...(ci.timezone != null && ci.timezone !== 8 ? ["--timezone", String(ci.timezone)] : []), "--out-dir", out], scratch);
    const charts = outFiles(out, "");
    if (!Object.keys(charts).length) throw new ChartError("命盘没排出来");
    return { files: Object.fromEntries(Object.entries(charts).map(([k, v]) => [`charts/${k}`, v])), charts };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** the lens skills' own text (SKILL.md, references, templates) as kb files skills/<name>/… — read-only, small text only */
export function skillFiles(skills: string[], plugin = pluginDir()): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of skills) {
    const name = s.split(":").pop()!;
    const base = join(plugin, "skills", name);
    if (!existsSync(base)) continue;
    const walk = (dir: string, rel: string, depth: number) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f), r = rel ? `${rel}/${f}` : f;
        const st = statSync(p);
        if (st.isDirectory()) { if (depth < 2 && ["references", "templates"].includes(rel ? rel.split("/")[0]! : f)) walk(p, r, depth + 1); continue; }
        if (/\.(md|txt)$/i.test(f) && st.size <= 200_000) out[`skills/${name}/${r}`] = readFileSync(p, "utf8");
      }
    };
    walk(base, "", 0);
  }
  return out;
}
