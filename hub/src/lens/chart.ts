// 确定性脚本排盘 (DESIGN §参3): the chart / cast scripts of the read-only lens plugin (deploy/lens) run here as child
// processes before the lens session, so no model computes a chart and the session needs no shell. Birth data reaches
// a script on stdin — a small wrapper sets argv inside the child — never on a command line that other accounts on the
// machine can read in /proc ※. The child gets a bare environment (PATH, a scratch HOME) and a scratch cwd.
// No plugin, or a script that fails: the reading fails with that reason (a model never stands in for the script).
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { localStamp } from "../time.ts";
import type { LensJob } from "./lens.ts";

const SCRIPTS = {
  liuyao: "skills/liuyao-guanxiang/scripts/qigua.mjs",
  ziwei: "skills/ziwei-chart/dist/src/cli/ziwei-chart.js",
} as const;
const USER_SKILL_ROOTS = [".agents", ".claude", ".gemini", ".codex"] as const;
const TIMEOUT_MS = 60_000;
const FILE_MAX = 2_000_000;
const KB_FILE_LIMIT = 120;

const hasAnyLensScript = (dir: string): boolean => Object.values(SCRIPTS).some((rel) => existsSync(join(dir, rel)));

/**
 * Candidate plugin / local skill roots in priority order:
 *   1) Explicit UT_LENS_PLUGIN / SBOT_LENS_PLUGIN
 *   2) Read-only system plugin dirs (/opt/ut/plugins/ut-lens, /opt/sbot/plugins/sbot-lens)
 *   3) Hub home plugin dirs ($UT_HOME/plugins/ut-lens, $SBOT_HOME/plugins/sbot-lens)
 *   4) User-installed local agent skill roots (~/.agents, ~/.claude, ~/.gemini, ~/.codex)
 */
export function pluginCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  const add = (p?: string) => { if (p && !out.includes(p)) out.push(p); };
  add(env.UT_LENS_PLUGIN);
  add(env.SBOT_LENS_PLUGIN);
  add("/opt/ut/plugins/ut-lens");
  add("/opt/sbot/plugins/sbot-lens");
  if (env.UT_HOME) add(join(env.UT_HOME, "plugins", "ut-lens"));
  if (env.SBOT_HOME) add(join(env.SBOT_HOME, "plugins", "sbot-lens"));
  const userHome = env.HOME || (env === process.env ? homedir() : "");
  if (userHome) {
    for (const sub of USER_SKILL_ROOTS) add(join(userHome, sub));
  }
  return out;
}

export const pluginDir = (env: NodeJS.ProcessEnv = process.env): string => {
  if (env.UT_LENS_PLUGIN) return env.UT_LENS_PLUGIN;
  if (env.SBOT_LENS_PLUGIN) return env.SBOT_LENS_PLUGIN;
  for (const dir of pluginCandidates(env)) {
    if (hasAnyLensScript(dir)) return dir;
  }
  return existsSync("/opt/ut/plugins/ut-lens") ? "/opt/ut/plugins/ut-lens" : "/opt/sbot/plugins/sbot-lens";
};

export function pluginVersion(dir = pluginDir()): string {
  try {
    const v = JSON.parse(readFileSync(join(dir, ".claude-plugin", "plugin.json"), "utf8")).version;
    if (v) return String(v);
  } catch {}
  try {
    const v = JSON.parse(readFileSync(join(dir, "skills", "ziwei-chart", "package.json"), "utf8")).version;
    if (v) return `local-${v}`;
  } catch {}
  return hasAnyLensScript(dir) ? "local" : "?";
}

function resolveScript(lens: keyof typeof SCRIPTS, explicitPlugin?: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const rel = SCRIPTS[lens];
  const roots = explicitPlugin ? [explicitPlugin] : pluginCandidates(env);
  for (const root of roots) {
    const p = join(root, rel);
    if (existsSync(p)) return p;
  }
  return null;
}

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
export async function chartFiles(
  job: LensJob,
  o: { plugin?: string; cast?: string; now?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<{ files: Record<string, string>; charts: Record<string, string> }> {
  const lens = job.lens as keyof typeof SCRIPTS;
  const rel = SCRIPTS[lens];
  if (!rel) return { files: {}, charts: {} };
  const found = resolveScript(lens, o.plugin, o.env);
  if (!found) {
    throw new ChartError(`这台主上没有排盘脚本（${rel}）：未找到镜头插件（deploy/lens / UT_LENS_PLUGIN）或本机 ~/.agents/skills/`);
  }
  // Resolve symlinks so ESM CLI guards (`fileURLToPath(import.meta.url) === process.argv[1]`) match under ~/.agents/skills/*.
  const script = realpathSync(found);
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
export function skillFiles(skills: string[], explicitPlugin?: string, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  const roots = explicitPlugin ? [explicitPlugin] : pluginCandidates(env);
  for (const s of skills) {
    const name = s.split(":").pop()!;
    let base: string | null = null;
    for (const root of roots) {
      const cand = join(root, "skills", name);
      if (existsSync(cand)) { base = cand; break; }
    }
    if (!base) continue;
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

/**
 * Optional read-only KB markdown files (`kb/...`) exposed to offline `kb_read` sessions for lenses that consult
 * reference pages (e.g. ziwei star/palace/method docs). Skips dotfiles and `_reference`; stays isolated when
 * `explicitPlugin` is supplied.
 */
export function kbFiles(lens: string, explicitPlugin?: string, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  if (lens !== "ziwei") return {};
  const kbRoots: string[] = [];
  const add = (p?: string) => { if (p && !kbRoots.includes(p)) kbRoots.push(p); };
  if (explicitPlugin) {
    add(join(explicitPlugin, "kb"));
  } else {
    add(env.UT_LENS_KB);
    add(env.SBOT_LENS_KB);
    for (const root of pluginCandidates(env)) add(join(root, "kb"));
  }
  const base = kbRoots.find((d) => existsSync(d));
  if (!base) return {};
  const out: Record<string, string> = {};
  let count = 0;
  const walk = (dir: string, rel: string, depth: number) => {
    if (count >= KB_FILE_LIMIT) return;
    for (const f of readdirSync(dir)) {
      if (count >= KB_FILE_LIMIT) return;
      if (f.startsWith(".") || f === "_reference") continue;
      const p = join(dir, f), r = rel ? `${rel}/${f}` : f;
      const st = statSync(p);
      if (st.isDirectory()) { if (depth < 4) walk(p, r, depth + 1); continue; }
      if (/\.(md|txt)$/i.test(f) && st.size <= 200_000) {
        out[`kb/${r}`] = readFileSync(p, "utf8");
        count++;
      }
    }
  };
  walk(base, "", 0);
  return out;
}
