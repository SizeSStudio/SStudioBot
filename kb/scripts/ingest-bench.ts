// Reproducible ingest performance benchmark on a synthetic, fully fictional corpus (no instance data).
// Measures cold / no-change / partial-change / forced re-index runs and prints a DB content fingerprint so two
// code versions can be checked for identical output, not just speed.
// Usage: node kb/scripts/ingest-bench.ts [--docs 2000] [--repos 12] [--sessions 150] [--runs 3] [--src <kb/src dir>] [--json]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { DatabaseSync } from "node:sqlite";
import type { IngestStats } from "../src/ingest.ts";
import type { KbConfig } from "../src/types.ts";

type RunIngest = (
  db: DatabaseSync,
  cfg: KbConfig,
  rootDir: string,
  opts?: { skipOnline?: boolean; forceReindex?: boolean },
) => Promise<IngestStats> | IngestStats;
type OpenDb = (path: string) => DatabaseSync;

interface Args {
  docs: number;
  repos: number;
  sessions: number;
  runs: number;
  src: string;
  json: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { docs: 2000, repos: 12, sessions: 150, runs: 3, src: resolve(import.meta.dirname, "../src"), json: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === "--json") a.json = true;
    else if (k === "--src" && v) (a.src = resolve(v)), i++;
    else if ((k === "--docs" || k === "--repos" || k === "--sessions" || k === "--runs") && v) {
      a[k.slice(2) as "docs" | "repos" | "sessions" | "runs"] = Math.max(1, Number(v) || 1);
      i++;
    }
  }
  return a;
}

// Deterministic PRNG so every run and every code version sees byte-identical input.
function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CN = "协议握手加密存储索引并发迁移切换节点中继网关缓存队列调度审批权限会话记忆检索主张视角回看整理发布联调".split("");
const EN = ["gateway", "relay", "noise", "sqlite", "index", "cache", "queue", "scheduler", "router", "ledger", "vector", "chunk"];
const TOPICS = ["SQLite 并发存储", "Noise 握手加密", "中继网关策略", "检索索引方案", "审批权限模型", "缓存失效策略", "调度队列设计", "会话记忆整理"];

function sentence(rnd: () => number, n: number): string {
  let out = "";
  for (let i = 0; i < n; i++) {
    out += rnd() < 0.7 ? CN[Math.floor(rnd() * CN.length)]! + CN[Math.floor(rnd() * CN.length)]! : ` ${EN[Math.floor(rnd() * EN.length)]!} `;
  }
  return out.trim();
}

function makeDoc(rnd: () => number, title: string, rev: number): string {
  const month = String(1 + Math.floor(rnd() * 9)).padStart(2, "0");
  const day = String(1 + Math.floor(rnd() * 27)).padStart(2, "0");
  const lines = [`# ${title}`, `Date: 2026-${month}-${day}`, sentence(rnd, 30), "## 核心原则"];
  const nClaims = 2 + Math.floor(rnd() * 3);
  for (let i = 0; i < nClaims; i++) {
    lines.push(`- **${TOPICS[Math.floor(rnd() * TOPICS.length)]!}**：${sentence(rnd, 18)}（rev ${rev}）。`);
  }
  const nSections = 2 + Math.floor(rnd() * 4);
  for (let s = 0; s < nSections; s++) {
    lines.push(`## 章节 ${s + 1} ${sentence(rnd, 3)}`);
    for (let p = 0; p < 3 + Math.floor(rnd() * 6); p++) lines.push(sentence(rnd, 40 + Math.floor(rnd() * 60)));
  }
  if (rnd() < 0.3) lines.push(`参见 [[doc-${Math.floor(rnd() * 50)}]]`);
  return lines.join("\n");
}

interface Corpus {
  root: string;
  cfg: KbConfig;
  docPaths: string[];
}

function buildCorpus(a: Args): Corpus {
  const root = mkdtempSync(join(tmpdir(), "kb-ingest-bench-"));
  const reposDir = join(root, "repos");
  const wikiDir = join(root, "wiki");
  const sessDir = join(root, "sessions", "proj-bench");
  const dataDir = join(root, "data");
  for (const d of [reposDir, wikiDir, sessDir, dataDir]) mkdirSync(d, { recursive: true });
  const rnd = prng(42);
  const docPaths: string[] = [];
  // Pin every timestamp (files, dirs, git) so artifact mtimes, commit shas and event ts are reproducible.
  // Day-aligned base keeps session logs inside the lookback window while staying stable within a day.
  const base = Math.floor(Date.now() / 86_400_000) * 86_400_000 - 3_600_000;
  const gitEnv = { ...process.env, GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z" };
  const repoDocs = Math.floor(a.docs * 0.6);
  for (let r = 0; r < a.repos; r++) {
    const repo = join(reposDir, `bench-repo-${r}`);
    mkdirSync(join(repo, "docs", "design"), { recursive: true });
    writeFileSync(join(repo, "README.md"), makeDoc(rnd, `Bench Repo ${r}`, 0));
    execFileSync("git", ["-C", repo, "init", "-q"]);
    const ident = ["-c", "user.name=Bench Dev", "-c", "user.email=bench@localhost"];
    execFileSync("git", ["-C", repo, ...ident, "add", "-A"], { env: gitEnv });
    execFileSync("git", ["-C", repo, ...ident, "commit", "-q", "-m", "init"], { env: gitEnv });
  }
  for (let i = 0; i < repoDocs; i++) {
    const fp = join(reposDir, `bench-repo-${i % a.repos}`, "docs", "design", `doc-${i}.md`);
    writeFileSync(fp, makeDoc(rnd, `Design ${i}`, 0));
    docPaths.push(fp);
  }
  for (let i = repoDocs; i < a.docs; i++) {
    const sub = join(wikiDir, `topic-${i % 20}`);
    mkdirSync(sub, { recursive: true });
    const fp = join(sub, `note-${i}.md`);
    writeFileSync(fp, makeDoc(rnd, `Wiki Note ${i}`, 0));
    docPaths.push(fp);
  }
  for (const fp of docPaths) utimesSync(fp, base / 1000, base / 1000);
  for (let r = 0; r < a.repos; r++) {
    utimesSync(join(reposDir, `bench-repo-${r}`, "README.md"), base / 1000, base / 1000);
    utimesSync(join(reposDir, `bench-repo-${r}`), base / 1000, base / 1000);
  }
  for (let s = 0; s < a.sessions; s++) {
    const fp = join(sessDir, `sess-${String(s).padStart(5, "0")}-bench.jsonl`);
    const lines: string[] = [];
    for (let t = 0; t < 6; t++) {
      lines.push(JSON.stringify({ type: "user", message: { content: `请调整 bench-repo-${s % a.repos} 的方案：${sentence(rnd, 20)}` } }));
      lines.push(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: `决定采用新的架构：${sentence(rnd, 40)}` }] } }));
    }
    writeFileSync(fp, lines.join("\n"));
    const ts = (base - s * 60_000) / 1000;
    utimesSync(fp, ts, ts);
  }
  const cfg: KbConfig = {
    dbPath: join(dataDir, "kb.sqlite"),
    snapshotHtmlPath: join(dataDir, "snapshot.html"),
    mcpLogPath: join(dataDir, "mcp.jsonl"),
    wikiViewDir: join(dataDir, "wiki-view"),
    sessionLookbackDays: 30,
    maxFileBytes: 5_000_000,
    excludePatterns: ["/(?:\\.git|node_modules)/"],
    owner: { name: "Bench Owner", aliases: ["Bench Dev"], defaultWorkDomain: "work:main", entityId: "ent:person:owner" },
    seedEntities: [{ id: "ent:org:bench", kind: "org", domain: "work:main", name: "Bench Org", summary: "fictional", aliases: ["Bench"] }],
    routingRules: { defaultWorkDomain: "work:main", defaultWorkEntityId: "ent:org:bench" },
    repoRoots: [{ path: reposDir, domain: "work:main", org: "Bench", parentEntityId: "ent:org:bench" }],
    wikiMounts: [{ id: "bench-wiki", path: wikiDir, defaultDomain: "study:ai", category: "wiki_note" }],
    agentLogSources: [{ kind: "claude", path: join(root, "sessions") }],
    onlineSources: [],
    benchCases: [],
  } as KbConfig;
  return { root, cfg, docPaths };
}

// Content fingerprint over every table ingest writes, minus per-run volatile columns (run id, wall-clock stamps,
// autoincrement ids, and the repo-card hash, which covers the random temp path). Equal fingerprints across code versions == identical ingest output.
function fingerprint(db: DatabaseSync, root: string): { hash: string; counts: Record<string, number>; tables: Record<string, string> } {
  const q: Record<string, string> = {
    entities: "SELECT id, kind, domain, name, summary, aliases_json, meta_json, source FROM entities ORDER BY id",
    artifacts:
      "SELECT id, kind, category, domain, entity_id, mount_id, uri, title, summary, mtime, bytes, parsed_chars, headings_json, parse_status, parse_note, CASE WHEN kind = 'repo_card' THEN '' ELSE content_sha256 END, duplicate_of, sensitivity FROM artifacts ORDER BY id",
    events: "SELECT event_key, kind, domain, entity_id, ts, agent, summary, artifact_id, decision_cues, sensitivity FROM events ORDER BY event_key",
    claims:
      "SELECT claim_key, domain, entity_id, topic, text, status, source_artifact, doc_date, confidence, human_locked, sensitivity, CASE WHEN superseded_by IS NULL THEN '' ELSE substr(superseded_by, 1, 5) END FROM claims ORDER BY claim_key",
    views: "SELECT view_key, domain, entity_id, observer, topic, text, source_artifact, sensitivity FROM views ORDER BY view_key",
    graph_edges: "SELECT src, dst, rel, weight FROM graph_edges ORDER BY src, dst, rel",
    chunks: "SELECT artifact_id, domain, entity_id, ord, heading, raw_text, est_tokens FROM chunks ORDER BY artifact_id, ord",
    parse_cache: "SELECT uri, mtime, bytes, parse_status FROM parse_cache ORDER BY uri",
  };
  const h = createHash("sha256");
  const counts: Record<string, number> = {};
  const tables: Record<string, string> = {};
  for (const [tbl, sql] of Object.entries(q)) {
    const rows = db.prepare(sql).all();
    counts[tbl] = rows.length;
    const th = createHash("sha256");
    // The corpus lives in a random temp dir; strip it so paths embedded in uris/meta/text compare equal.
    for (const r of rows) th.update(`${JSON.stringify(Object.values(r)).split(root).join("<root>")}\n`);
    tables[tbl] = th.digest("hex").slice(0, 12);
    h.update(`${tbl}:${tables[tbl]}\n`);
  }
  // FTS is contentless: compare which artifacts each probe term reaches instead of its stored tokens.
  counts.chunks_fts = Number((db.prepare("SELECT COUNT(*) AS n FROM chunks_fts").get() as { n: number }).n);
  for (const term of ["gateway", "relay", "握手", "索引", "核心", "design"]) {
    const hits = db
      .prepare(
        "SELECT DISTINCT c.artifact_id AS a FROM chunks_fts f JOIN chunks c ON c.cid = f.rowid WHERE chunks_fts MATCH ? ORDER BY a",
      )
      .all(term) as { a: string }[];
    h.update(`fts:${term}:${hits.map((x) => x.a).join(",").split(root).join("<root>")}\n`);
  }
  return { hash: h.digest("hex").slice(0, 16), counts, tables };
}

function median(xs: number[]): number {
  const s = [...xs].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)] ?? 0;
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  const { runIngest } = (await import(pathToFileURL(join(a.src, "ingest.ts")).href)) as { runIngest: RunIngest };
  const { openDb } = (await import(pathToFileURL(join(a.src, "db.ts")).href)) as { openDb: OpenDb };
  const kbRoot = resolve(a.src, "..");
  const results: Record<string, { ms: number[]; fingerprint?: string; counts?: Record<string, number | string> }> = {};
  const record = (name: string, ms: number) => ((results[name] ??= { ms: [] }).ms.push(Math.round(ms)));

  for (let run = 0; run < a.runs; run++) {
    const corpus = buildCorpus(a);
    try {
      const db = openDb(corpus.cfg.dbPath);
      const opts = { skipOnline: true };
      const timed = async (name: string, fn: () => Promise<unknown> | unknown) => {
        const t0 = performance.now();
        await fn();
        record(name, performance.now() - t0);
      };
      await timed("cold", () => runIngest(db, corpus.cfg, kbRoot, opts));
      if (run === 0) {
        const fp = fingerprint(db, corpus.root);
        results.cold!.fingerprint = fp.hash;
        results.cold!.counts = { ...fp.counts, ...Object.fromEntries(Object.entries(fp.tables).map(([k, v]) => [`#${k}`, v])) };
      }
      await timed("noChange", () => runIngest(db, corpus.cfg, kbRoot, opts));
      // Touch 10% (new content, same claim topics) and delete 2%: the usual "git pull" incremental shape.
      const rnd = prng(7 + run);
      const n = corpus.docPaths.length;
      const editedAt = (Math.floor(Date.now() / 86_400_000) * 86_400_000 - 1_800_000) / 1000;
      for (let i = 0; i < n; i += 10) {
        writeFileSync(corpus.docPaths[i]!, makeDoc(rnd, `Edited ${i}`, 1));
        utimesSync(corpus.docPaths[i]!, editedAt, editedAt);
      }
      for (let i = 5; i < n; i += 50) unlinkSync(corpus.docPaths[i]!);
      await timed("partial10pct", () => runIngest(db, corpus.cfg, kbRoot, opts));
      if (run === 0) {
        const fp = fingerprint(db, corpus.root);
        results.partial10pct!.fingerprint = fp.hash;
        results.partial10pct!.counts = fp.counts;
      }
      await timed("forceReindex", () => runIngest(db, corpus.cfg, kbRoot, { ...opts, forceReindex: true }));
      if (run === 0) {
        const fp = fingerprint(db, corpus.root);
        results.forceReindex!.fingerprint = fp.hash;
        results.forceReindex!.counts = fp.counts;
      }
      db.close();
    } finally {
      rmSync(corpus.root, { recursive: true, force: true });
    }
  }

  const summary = Object.fromEntries(
    Object.entries(results).map(([k, v]) => [k, { medianMs: median(v.ms), runsMs: v.ms, fingerprint: v.fingerprint, counts: v.counts }]),
  );
  if (a.json) {
    console.log(JSON.stringify({ args: { ...a, src: undefined }, summary }, null, 2));
    return;
  }
  console.log(`ingest-bench docs=${a.docs} repos=${a.repos} sessions=${a.sessions} runs=${a.runs}`);
  for (const [k, v] of Object.entries(summary)) {
    console.log(`  ${k.padEnd(13)} median ${String(v.medianMs).padStart(7)} ms  runs=${v.runsMs.join("/")}${v.fingerprint ? `  fp=${v.fingerprint}` : ""}`);
  }
}

await main();
