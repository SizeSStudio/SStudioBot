import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync, gzipSync } from "node:zlib";
import { extractClaimsAndViewsFromDoc, runTemporalClaimEvolution } from "./claims.ts";
import { expandHome, resolvePluginScriptPath } from "./config.ts";
import { compactDb, deleteArtifactAndChunks, domainDefaultSensitivity } from "./db.ts";
import { cjkTokenize, estimateTokens } from "./tokenize.ts";
import type {
  ArtifactKind,
  DocCategory,
  EntityKind,
  KbConfig,
  KbRepoOverride,
  SensitivityLevel,
} from "./types.ts";
import { buildGitWikiView } from "./wiki-view.ts";

export { expandHome } from "./config.ts";

const DECISION_CUE_RE =
  /(决定|拍板|定下来|采用|不用|否决|改成|架构|方案|路线|结论|原则|红线|迁移|切换|权衡|trade.?off|decided|instead of)/i;
const HANDOFF_RE = /^(Context handoff|\[T3 Code:|Conduct a concise|You are an independent)/i;
const BINARY_OR_HTML = new Set([".pdf", ".docx", ".xlsx", ".pptx", ".html", ".htm"]);
const TEXT_EXTS = new Set([".md", ".txt", ".csv"]);

const NON_PERSON_EXACT_RE =
  /^(?:unknown|root|noreply|donotreply|claude|codex|github|bot|assistant|审批|通知|系统|系统管理员|飞书|机器人|助手|助理|管理员|客服|运维|文档助手|云文档|日程|日历助手|邮箱助手|妙搭助手|任务|假勤|qclaw|system|admin)$/i;
const NON_PERSON_PART_RE =
  /(?:机器人|助手|助理|通知|审批|系统|飞书|qclaw|\[bot\]|\bbot\b|noreply|no-reply|donotreply|daemon|webhook|github-actions|dependabot|service\s*account|团队$|小组$|中心$|部门$|项目$|邮箱$|官方$|team$|support$|^ou_[a-f0-9]+$)/i;
const NON_CLAIM_KINDS = new Set<ArtifactKind>(["feishu_chat", "feishu_dm", "feishu_mail"]);
const CN_PAREN_NAME_RE = /^([\u4e00-\u9fff]{2,4})\s*[（(]([A-Za-z0-9._\-\s]{1,24})[)）]$/;
const EN_PAREN_NAME_RE = /^([A-Za-z][A-Za-z\s.-]{2,32}?)\s*[（(]([\u4e00-\u9fff]{2,4})[)）]$/;

const DEFAULT_PERSONAL_TOOLING_RE =
  /(?:google\s*one|\bclash\b|\bvpn\b|(?:个人|手机|家庭|会员)套餐|路由器|\bvps\b|订阅规则|代理节点|科学上网|家宽|住宅\s*ip|openwrt|personal\s+resource\s+dashboard|个人设备、服务器)/i;

const GENERIC_ALIAS_STOP = new Set([
  "ai", "ut", "rea", "agent", "tech", "steel", "site", "docs", "data", "app", "web", "test", "demo", "tools",
  "research", "codex", "methods", "infrastructure", "compliance", "airport", "agentic", "benchmark", "memory",
]);
const ASCII_ALIAS_RE = /^[a-z0-9_-]+$/i;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileOptionalRegex(pattern?: string): RegExp | null {
  if (!pattern || !pattern.trim()) return null;
  try {
    return new RegExp(pattern, "i");
  } catch {
    return null;
  }
}

function matchesAlias(text: string, lowText: string, alias: string, asciiRe: RegExp | null): boolean {
  if (asciiRe) return asciiRe.test(text);
  return lowText.includes(alias);
}

function isNonPersonName(clean: string): boolean {
  if (clean.length < 2 || clean.length > 40 || /@/.test(clean)) return true;
  return NON_PERSON_EXACT_RE.test(clean) || NON_PERSON_PART_RE.test(clean);
}

function parsePluginSensitivity(raw: unknown, kind: ArtifactKind, domain: string): SensitivityLevel {
  if (kind === "feishu_dm") return "private_self";
  if (raw === "public_work" || raw === "standard" || raw === "private_self") return raw;
  return domainDefaultSensitivity(domain);
}

interface ExtractedDoc {
  path: string;
  ok: boolean;
  text: string;
  headings: string[];
  meta: Record<string, unknown>;
  error?: string;
}

function batchExtractPython(
  scriptPath: string,
  files: string[],
  ocrBinaryPath?: string,
): Map<string, ExtractedDoc> {
  const out = new Map<string, ExtractedDoc>();
  if (!files.length || !existsSync(scriptPath)) return out;
  const BATCH = 35;
  const env = ocrBinaryPath ? { ...process.env, UNTREAD_KB_OCR_BIN: ocrBinaryPath } : process.env;
  for (let i = 0; i < files.length; i += BATCH) {
    const slice = files.slice(i, i + BATCH);
    const res = spawnSync("python3", [scriptPath], {
      input: JSON.stringify(slice),
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
      timeout: 180_000,
      env,
    });
    if (res.status !== 0 || !res.stdout) continue;
    try {
      const arr = JSON.parse(res.stdout) as ExtractedDoc[];
      for (const item of arr) out.set(item.path, item);
    } catch {
      // ignore malformed extractor output
    }
  }
  return out;
}

function runGit(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      timeout: 4000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function walkFiles(
  root: string,
  excludeRes: RegExp[],
  maxDepth: number,
  exts: Set<string>,
  excludeTopDirs = new Set<string>(),
  depth = 0,
  out: string[] = [],
): string[] {
  if (!existsSync(root) || depth > maxDepth) return out;
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    if (depth === 0 && excludeTopDirs.has(e.name)) continue;
    const full = join(root, e.name);
    try {
      if (lstatSync(full).isSymbolicLink()) continue;
    } catch {
      continue;
    }
    const norm = full.replace(/\\/g, "/");
    if (excludeRes.some((re) => re.test(norm))) continue;
    if (e.isDirectory()) {
      if (depth < maxDepth) walkFiles(full, excludeRes, maxDepth, exts, excludeTopDirs, depth + 1, out);
    } else if (e.isFile()) {
      const ext = extname(e.name).toLowerCase();
      if (exts.has(ext)) out.push(full);
    }
  }
  return out;
}

function extractMdMeta(
  text: string,
  fallbackTitle: string,
): { title: string; summary: string; headings: string[]; links: string[] } {
  const fmMatch = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const fmText = fmMatch?.[1] ?? "";
  const body = fmMatch ? text.slice(fmMatch[0].length) : text;
  const headings = [...body.matchAll(/^#{1,3}\s+(.+)$/gm)]
    .map((m) => (m[1] ?? "").trim())
    .filter(Boolean)
    .slice(0, 60);
  const fmTitle = /^title:\s*(.+)$/m.exec(fmText)?.[1]?.trim().replace(/^["']|["']$/g, "");
  const title = fmTitle || headings[0] || fallbackTitle;
  const firstLine =
    body
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("#") && !l.startsWith("<!--") && !/^[-|]+$/.test(l)) ?? "";
  const summary = firstLine.replace(/^[-*>]\s+/, "").slice(0, 140);
  const links = new Set<string>();
  for (const m of text.matchAll(/\[\[([^\]|#\n]+)/g)) {
    if (m[1]) links.add(m[1].trim());
  }
  for (const m of text.matchAll(/\]\(([^)\s#]+\.md)/g)) {
    if (m[1] && !/^[a-z]+:/i.test(m[1])) links.add(m[1].trim());
  }
  return { title, summary, headings, links: [...links] };
}

function cleanSessionText(s: string, maxLen: number): string {
  return s
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    .replace(/<command-[^>]+>[\s\S]*?<\/command-[^>]+>/g, "")
    .replace(/```[\s\S]*?```/g, "[code]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function sha256Short(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 24);
}

export interface IngestStats {
  elapsedMs: number;
  incrementalSkipped: number;
  incrementalUpdated: number;
  prunedVanished: number;
  duplicatesDetected: number;
  entities: number;
  peopleDiscovered: number;
  artifacts: number;
  events: number;
  claims: number;
  claimsSuperseded: number;
  claimsDisputed: number;
  views: number;
  edges: number;
  chunks: number;
  totalParsedChars: number;
  sessionRawBytes: number;
  sessionDistilledBytes: number;
  subagentsDropped: number;
  handoffsTagged: number;
  worktreesMerged: number;
  officeParsed: number;
  officeCacheHits: number;
  ocrUsedCount: number;
  officeErrors: number;
  reposDiscovered: number;
  projectsDiscovered: number;
  aiArtifactsIndexed: number;
  archiveIndexed: number;
  onlineSourcesIndexed: number;
  wikiViewPages: number;
  wikiViewCommit: string;
}

interface PendingFile {
  id: string;
  uri: string;
  mountId: string;
  domain: string;
  entityId: string | null;
  category: DocCategory;
  mtime: number;
  bytes: number;
  ext: string;
  parseNoteExtra?: string;
}

interface OverrideRow {
  target_key: string;
  reassign_entity: string | null;
  reassign_domain: string | null;
}

interface ExistingArtifactRow {
  id: string;
  uri: string;
  mtime: number;
  bytes: number;
  entity_id: string | null;
  domain: string;
  parsed_chars: number;
  content_sha256: string;
  parse_status: string;
  parse_note: string;
}

interface ParseCacheRow {
  mtime: number;
  bytes: number;
  text: string;
  text_gz: Uint8Array | null;
  headings_json: string;
  parse_status: "ok" | "partial" | "error";
  parse_note: string;
}

interface CountRow {
  n: number;
}

interface SumRow {
  s: number;
}

export function runIngest(
  db: DatabaseSync,
  cfg: KbConfig,
  rootDir: string,
  opts: { skipOnline?: boolean; forceReindex?: boolean } = {},
): IngestStats {
  const t0 = performance.now();
  const runId = `run_${Date.now().toString(36)}`;
  const nowIso = new Date().toISOString();
  const excludeRes = cfg.excludePatterns.map((p) => new RegExp(p, "i"));
  const isExcluded = (s: string) => excludeRes.some((re) => re.test(s.replace(/\\/g, "/")));

  const defaultWorkDomain = cfg.routingRules?.defaultWorkDomain || cfg.owner?.defaultWorkDomain || "work:main";
  const defaultWorkEntityId = cfg.routingRules?.defaultWorkEntityId || null;

  // Owner identity configuration (100% config-driven)
  const ownerEntityId = cfg.owner?.entityId || "ent:person:owner";
  const ownerDisplayName = cfg.owner?.name?.trim() || "";
  const ownerAliases = [...new Set([ownerDisplayName, ...(cfg.owner?.aliases ?? [])].filter(Boolean))];
  const ownerAliasesLower = new Set(ownerAliases.map((a) => a.toLowerCase()));
  const ownerEmails = (cfg.owner?.emails ?? []).map((e) => e.toLowerCase()).filter(Boolean);
  const workEmailDomains = (cfg.owner?.workEmailDomains ?? []).map((d) => d.toLowerCase()).filter(Boolean);
  const ownerDomain = cfg.owner?.defaultWorkDomain || defaultWorkDomain;
  const ownerLegacyIds = new Set<string>(cfg.owner?.legacyIds ?? []);
  for (const al of ownerAliases) {
    const slug = al.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-").replace(/^-|-$/g, "");
    if (slug && `ent:person:${slug}` !== ownerEntityId) ownerLegacyIds.add(`ent:person:${slug}`);
  }
  const isOwnerIdentity = (cleanName: string, rawEmail = ""): boolean => {
    if (!ownerDisplayName) return false;
    const nl = cleanName.trim().toLowerCase();
    if (ownerAliasesLower.has(nl)) return true;
    const el = rawEmail.trim().toLowerCase();
    if (el && ownerEmails.some((p) => el.includes(p))) return true;
    return false;
  };
  const isWorkColleagueEmail = (rawEmail: string): boolean => {
    if (!rawEmail || !workEmailDomains.length) return false;
    const el = rawEmail.toLowerCase();
    return workEmailDomains.some((d) => el.includes(`@${d}`) || el.includes(`.${d}`));
  };

  // Config-driven remote ownership & routing patterns
  const ownedRemoteRes = (cfg.ownedRemotePatterns ?? []).map((p) => compileOptionalRegex(p)).filter((r): r is RegExp => r !== null);
  const nonWorkBrandGuardRe = compileOptionalRegex(cfg.routingRules?.nonWorkBrandGuardPattern);
  const extraPersonalToolingRe = compileOptionalRegex(cfg.routingRules?.personalToolingPattern);
  const isPersonalTooling = (text: string): boolean => {
    if (nonWorkBrandGuardRe?.test(text)) return false;
    return DEFAULT_PERSONAL_TOOLING_RE.test(text) || Boolean(extraPersonalToolingRe?.test(text));
  };
  const traditionHintRe = compileOptionalRegex(cfg.routingRules?.traditionHintPattern);
  const traditionRules = (cfg.routingRules?.traditionRules ?? [])
    .map((r) => ({ re: compileOptionalRegex(r.pattern), domain: r.domain, entityId: r.entityId ?? null }))
    .filter((r): r is { re: RegExp; domain: string; entityId: string | null } => r.re !== null);
  const sessionRules = (cfg.routingRules?.sessionRules ?? [])
    .map((r) => ({
      re: compileOptionalRegex(r.pattern),
      domain: r.domain,
      entityId: r.entityId ?? null,
      matchWorkspace: Boolean(r.matchWorkspace),
      resolveByAlias: Boolean(r.resolveByAlias),
    }))
    .filter(
      (
        r,
      ): r is {
        re: RegExp;
        domain: string;
        entityId: string | null;
        matchWorkspace: boolean;
        resolveByAlias: boolean;
      } => r.re !== null,
    );
  const wikiSubdirRules = (cfg.routingRules?.wikiSubdirRules ?? [])
    .map((r) => ({
      re: compileOptionalRegex(r.pattern),
      domain: r.domain,
      entityId: r.entityId ?? null,
      mountIds: r.mountIds ? new Set(r.mountIds) : null,
    }))
    .filter(
      (r): r is { re: RegExp; domain: string; entityId: string | null; mountIds: Set<string> | null } => r.re !== null,
    );

  // Load human overrides first so manual entity reassignments & locked verdicts ALWAYS win
  const overrides = new Map<string, OverrideRow>();
  for (const r of db.prepare("SELECT target_key, reassign_entity, reassign_domain FROM human_overrides").all() as unknown as OverrideRow[]) {
    overrides.set(String(r.target_key), r);
  }

  const existingById = new Map<string, ExistingArtifactRow>();
  for (const r of db
    .prepare("SELECT id, uri, mtime, bytes, entity_id, domain, parsed_chars, content_sha256, parse_status, parse_note FROM artifacts")
    .all() as unknown as ExistingArtifactRow[]) {
    existingById.set(String(r.id), r);
  }
  const shaOwner = new Map<string, string>();
  if (!opts.forceReindex) {
    for (const r of existingById.values()) {
      if (r.content_sha256 && !shaOwner.has(r.content_sha256)) shaOwner.set(r.content_sha256, r.id);
    }
  }

  const upsertEntity = db.prepare(`
    INSERT INTO entities(id, kind, domain, name, summary, aliases_json, meta_json, source, updated_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      domain = CASE WHEN entities.source = 'human' THEN entities.domain ELSE excluded.domain END,
      name = CASE WHEN entities.source = 'human' THEN entities.name ELSE excluded.name END,
      summary = CASE WHEN entities.source = 'human' THEN entities.summary ELSE excluded.summary END,
      aliases_json = CASE WHEN entities.source = 'human' THEN entities.aliases_json ELSE excluded.aliases_json END,
      meta_json = excluded.meta_json,
      updated_at = excluded.updated_at
  `);
  const insertArtifact = db.prepare(`
    INSERT OR REPLACE INTO artifacts(id, kind, category, domain, entity_id, mount_id, uri, title, summary, mtime, bytes, parsed_chars, headings_json, parse_status, parse_note, content_sha256, duplicate_of, last_seen_run, sensitivity)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const touchSeen = db.prepare("UPDATE artifacts SET last_seen_run = ?, entity_id = ?, domain = ?, sensitivity = ? WHERE id = ?");
  const insertEvent = db.prepare(`
    INSERT INTO events(event_key, kind, domain, entity_id, ts, agent, summary, artifact_id, decision_cues, sensitivity)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(event_key) WHERE event_key IS NOT NULL DO UPDATE SET
      domain = excluded.domain,
      entity_id = excluded.entity_id,
      ts = excluded.ts,
      summary = excluded.summary,
      sensitivity = excluded.sensitivity
  `);
  const upsertClaim = db.prepare(`
    INSERT INTO claims(claim_key, domain, entity_id, topic, text, status, superseded_by, source_artifact, doc_date, confidence, human_locked, updated_at, sensitivity)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT(claim_key) WHERE claim_key IS NOT NULL DO UPDATE SET
      domain = excluded.domain,
      entity_id = excluded.entity_id,
      sensitivity = excluded.sensitivity,
      text = CASE WHEN claims.human_locked = 1 THEN claims.text ELSE excluded.text END,
      status = CASE WHEN claims.human_locked = 1 THEN claims.status ELSE excluded.status END,
      doc_date = CASE WHEN excluded.doc_date != '' THEN excluded.doc_date ELSE claims.doc_date END,
      updated_at = excluded.updated_at
  `);
  const upsertView = db.prepare(`
    INSERT INTO views(view_key, domain, entity_id, observer, topic, text, source_artifact, sensitivity)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(view_key) WHERE view_key IS NOT NULL DO UPDATE SET
      domain = excluded.domain,
      entity_id = excluded.entity_id,
      observer = excluded.observer,
      topic = excluded.topic,
      text = excluded.text,
      source_artifact = excluded.source_artifact,
      sensitivity = excluded.sensitivity
  `);
  const insertEdge = db.prepare(`INSERT OR REPLACE INTO graph_edges(src, dst, rel, weight) VALUES(?, ?, ?, ?)`);
  const delStaleDomainEdges = db.prepare("DELETE FROM graph_edges WHERE dst = ? AND rel = 'contains' AND src LIKE 'dom:%' AND src != ?");
  const delUnlockedClaimsByArt = db.prepare("DELETE FROM claims WHERE source_artifact = ? AND human_locked = 0");
  const delViewsByArt = db.prepare("DELETE FROM views WHERE source_artifact = ?");
  const delFeishuEventsByArt = db.prepare("DELETE FROM events WHERE artifact_id = ? AND kind IN ('feishu_chat', 'feishu_dm', 'feishu_mail')");
  const insertChunk = db.prepare(`
    INSERT INTO chunks(artifact_id, domain, entity_id, ord, heading, raw_text, est_tokens)
    VALUES(?, ?, ?, ?, ?, ?, ?)
  `);
  const insertFts = db.prepare(`
    INSERT INTO chunks_fts(rowid, heading_tok, body_tok)
    VALUES(?, ?, ?)
  `);
  const getChunkIds = db.prepare("SELECT cid FROM chunks WHERE artifact_id = ?");
  const delFtsByRowid = db.prepare("DELETE FROM chunks_fts WHERE rowid = ?");
  const delChunksByArt = db.prepare("DELETE FROM chunks WHERE artifact_id = ?");
  let chunksCleared = false;
  const getCache = db.prepare("SELECT mtime, bytes, text, text_gz, headings_json, parse_status, parse_note FROM parse_cache WHERE uri = ?");
  const putCache = db.prepare(`
    INSERT OR REPLACE INTO parse_cache(uri, mtime, bytes, text, text_gz, headings_json, parse_status, parse_note)
    VALUES(?, ?, ?, '', ?, ?, ?, ?)
  `);
  const gz = (s: string) => (s ? gzipSync(Buffer.from(s, "utf8")) : null);
  const ungz = (row: ParseCacheRow | undefined): string => {
    if (row?.text_gz) {
      try {
        return gunzipSync(Buffer.from(row.text_gz)).toString("utf8");
      } catch {
        // fallback to plain text column
      }
    }
    return String(row?.text || "");
  };

  // Resolve persistent cross-platform entity merge redirects
  const entityRedirects = new Map<string, string>();
  for (const [k, ov] of overrides.entries()) {
    if (k.startsWith("merge:") && ov.reassign_entity) entityRedirects.set(k.slice(6), String(ov.reassign_entity));
  }
  const canonicalEntity = (id: string): string => {
    let cur = id;
    for (let i = 0; i < 4 && entityRedirects.has(cur); i++) {
      const next = entityRedirects.get(cur);
      if (!next) break;
      cur = next;
    }
    return cur;
  };

  const registerEntity = (
    id: string,
    kind: EntityKind,
    domain: string,
    name: string,
    summary: string,
    aliases: string[],
    meta: Record<string, unknown> = {},
    source = "auto",
  ) => {
    const cid = canonicalEntity(id);
    if (cid !== id) return;
    upsertEntity.run(id, kind, domain, name, summary, JSON.stringify(aliases), JSON.stringify(meta), source, nowIso);
    delStaleDomainEdges.run(id, `dom:${domain}`);
    insertEdge.run(`dom:${domain}`, id, "contains", 1.0);
  };

  // Register Person helper (user-owned Git commits & real collaborators; bots filtered, owner canonicalized)
  const peopleSeen = new Map<
    string,
    { name: string; domain: string; aliases: Set<string>; sources: Set<string>; isOwner?: boolean }
  >();
  const recordPerson = (rawName: string, domain: string, sourceTag: string, relatedId?: string, rawEmail = "") => {
    const clean = rawName.trim().replace(/\s+/g, " ");
    if (isNonPersonName(clean)) return;
    if (isOwnerIdentity(clean, rawEmail)) {
      const pid = canonicalEntity(ownerEntityId);
      if (pid === ownerEntityId) {
        const rec = peopleSeen.get(pid) ?? {
          name: ownerDisplayName,
          domain: ownerDomain,
          aliases: new Set<string>(ownerAliases),
          sources: new Set<string>(),
          isOwner: true,
        };
        rec.aliases.add(clean);
        rec.sources.add(sourceTag);
        peopleSeen.set(pid, rec);
      }
      if (relatedId) insertEdge.run(pid, relatedId, "collaborates_on", 1.0);
      return;
    }
    const cnParen = CN_PAREN_NAME_RE.exec(clean);
    const enParen = !cnParen ? EN_PAREN_NAME_RE.exec(clean) : null;
    const slugBase = cnParen?.[1] ?? enParen?.[1] ?? clean;
    const slug = slugBase.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-").replace(/^-|-$/g, "");
    if (!slug) return;
    const pid = canonicalEntity(`ent:person:${slug}`);
    if (pid === `ent:person:${slug}`) {
      const rec = peopleSeen.get(pid) ?? {
        name: clean,
        domain,
        aliases: new Set<string>(),
        sources: new Set<string>(),
      };
      if (
        (cnParen?.[1] && rec.name === cnParen[1]) ||
        (enParen?.[1] && rec.name.toLowerCase() === enParen[1].toLowerCase())
      ) {
        rec.name = clean;
      }
      rec.aliases.add(clean);
      if (cnParen?.[1]) rec.aliases.add(cnParen[1]);
      if (enParen?.[1] && enParen[2]) {
        rec.aliases.add(enParen[1]);
        rec.aliases.add(enParen[2]);
      }
      rec.sources.add(sourceTag);
      peopleSeen.set(pid, rec);
    }
    if (relatedId) insertEdge.run(pid, relatedId, "collaborates_on", 1.0);
  };

  // Seed entities from user config (zero hardcoded company/personal entities!)
  for (const se of cfg.seedEntities ?? []) {
    registerEntity(se.id, se.kind, se.domain, se.name, se.summary, se.aliases ?? [se.name], {}, "seed");
  }

  const loadAliasMatchers = () => {
    const out: { id: string; domain: string; alias: string; asciiRe: RegExp | null }[] = [];
    for (const r of db
      .prepare(
        "SELECT id, domain, name, aliases_json FROM entities WHERE kind != 'person' AND domain NOT IN ('archive:legacy', 'ref:external')",
      )
      .all() as unknown as { id: string; domain: string; name: string; aliases_json: string }[]) {
      const aliases = JSON.parse(r.aliases_json || "[]") as string[];
      const seen = new Set<string>();
      for (const al of [r.name, ...aliases]) {
        const clean = String(al || "").trim().toLowerCase();
        if (clean.length < 2 || GENERIC_ALIAS_STOP.has(clean) || seen.has(clean)) continue;
        seen.add(clean);
        const asciiRe = ASCII_ALIAS_RE.test(clean)
          ? new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(clean)}(?:$|[^a-z0-9])`, "i")
          : null;
        out.push({ id: r.id, domain: r.domain, alias: clean, asciiRe });
      }
    }
    return out.sort((a, b) => b.alias.length - a.alias.length);
  };

  const repoCanonicalByName = new Map<string, { entityId: string; domain: string }>();
  const titleIndexForLinks = new Map<string, string>();
  const pendingLinks: { srcArt: string; target: string }[] = [];
  const seenUris = new Set<string>();
  const pendingFiles: PendingFile[] = [];

  let incrementalSkipped = 0;
  let incrementalUpdated = 0;
  let duplicatesDetected = 0;
  let reposDiscovered = 0;
  let projectsDiscovered = 0;
  let officeParsed = 0;
  let officeCacheHits = 0;
  let ocrUsedCount = 0;
  let officeErrors = 0;
  let aiArtifactsIndexed = 0;
  let onlineSourcesIndexed = 0;
  let sessionRawBytes = 0;
  let sessionDistilledBytes = 0;
  let subagentsDropped = 0;
  let handoffsTagged = 0;
  let worktreesMerged = 0;
  const onlineStatuses: {
    id: string;
    name: string;
    enabled: boolean;
    status: string;
    count: number;
    elapsedMs: number;
    note: string;
  }[] = [];

  const enqueueFile = (f: PendingFile) => {
    if (seenUris.has(f.uri) || f.bytes <= 0 || f.bytes > cfg.maxFileBytes) return;
    seenUris.add(f.uri);
    pendingFiles.push(f);
  };

  const applyHumanOverride = (aid: string, domain: string, entityId: string | null) => {
    const ov = overrides.get(`doc:${aid}`) || overrides.get(`artifact:${aid}`);
    if (ov?.reassign_entity) {
      const ent = db.prepare("SELECT domain FROM entities WHERE id = ?").get(ov.reassign_entity) as unknown as
        | { domain: string }
        | undefined;
      return { domain: ov.reassign_domain || ent?.domain || domain, entityId: String(ov.reassign_entity) };
    }
    return { domain: ov?.reassign_domain || domain, entityId };
  };

  const upsertArtifactFull = (o: {
    id: string;
    kind: ArtifactKind;
    category: DocCategory;
    domain: string;
    entityId: string | null;
    mountId: string;
    uri: string;
    title: string;
    summary: string;
    mtime: number;
    bytes: number;
    text: string;
    headings: string[];
    links?: string[];
    parseStatus?: "ok" | "partial" | "error";
    parseNote?: string;
    sensitivity?: SensitivityLevel;
  }) => {
    const resolved = applyHumanOverride(o.id, o.domain, o.entityId);
    const sensitivity: SensitivityLevel =
      o.kind === "feishu_dm" ? "private_self" : (o.sensitivity ?? domainDefaultSensitivity(resolved.domain));
    const prev = existingById.get(o.id);

    const contentSha = o.text.length >= 80 ? sha256Short(o.text.slice(0, 8000)) : "";
    let duplicateOf: string | null = null;
    if (contentSha) {
      const owner = shaOwner.get(contentSha);
      if (owner && owner !== o.id) {
        duplicateOf = owner;
        duplicatesDetected++;
      } else {
        shaOwner.set(contentSha, o.id);
      }
    }

    if (prev && !chunksCleared) {
      const oldCids = getChunkIds.all(o.id) as unknown as { cid: number }[];
      for (const r of oldCids) delFtsByRowid.run(r.cid);
      delChunksByArt.run(o.id);
      delUnlockedClaimsByArt.run(o.id);
      delViewsByArt.run(o.id);
    }
    incrementalUpdated++;
    insertArtifact.run(
      o.id,
      o.kind,
      o.category,
      resolved.domain,
      resolved.entityId,
      o.mountId,
      o.uri,
      o.title,
      o.summary,
      o.mtime,
      o.bytes,
      o.text.length,
      JSON.stringify(o.headings.slice(0, 50)),
      o.parseStatus ?? "ok",
      o.parseNote ?? "",
      contentSha,
      duplicateOf,
      runId,
      sensitivity,
    );
    if (resolved.entityId) insertEdge.run(resolved.entityId, o.id, "has_artifact", 1.0);
    if (duplicateOf) insertEdge.run(o.id, duplicateOf, "duplicate_of", 0.5);
    titleIndexForLinks.set(o.title.toLowerCase(), o.id);
    const stem = basename(o.uri, extname(o.uri)).toLowerCase();
    if (stem && !titleIndexForLinks.has(stem)) titleIndexForLinks.set(stem, o.id);
    if (o.links) for (const l of o.links) pendingLinks.push({ srcArt: o.id, target: l });

    // Extract structured Claims & quarantined Views (never from duplicates, chat/DM/mail, ref:external, or archive:legacy)
    if (
      !duplicateOf &&
      !NON_CLAIM_KINDS.has(o.kind) &&
      resolved.domain !== "ref:external" &&
      resolved.domain !== "archive:legacy" &&
      o.category !== "archive"
    ) {
      const extracted = extractClaimsAndViewsFromDoc({
        artifactId: o.id,
        kind: o.kind,
        domain: resolved.domain,
        entityId: resolved.entityId,
        title: o.title,
        uri: o.uri,
        mtime: o.mtime,
        category: o.category,
        text: o.text,
      });
      for (const c of extracted.claims) {
        upsertClaim.run(
          c.claimKey,
          c.domain,
          c.entityId,
          c.topic,
          c.text,
          c.status,
          c.supersededBy,
          c.sourceArtifact,
          c.docDate,
          c.confidence,
          nowIso,
          domainDefaultSensitivity(c.domain),
        );
      }
      for (const v of extracted.views) {
        upsertView.run(v.viewKey, resolved.domain, resolved.entityId, v.observer, v.topic, v.text, o.id, sensitivity);
      }
    }

    const capChars = o.category === "archive" ? 12_000 : 60_000;
    const cappedText = o.text.length > capChars ? o.text.slice(0, capChars) : o.text;
    const sections = cappedText
      .split(/(?=^#{1,3}\s)/m)
      .map((s) => s.trim())
      .filter(Boolean);
    let ord = 0;
    const list = sections.length ? sections : cappedText.trim() ? [cappedText.trim()] : [];
    for (const sec of list) {
      const nl = sec.indexOf("\n");
      const heading = sec.startsWith("#") && nl > 0 ? sec.slice(0, nl).replace(/^#+\s*/, "").trim() : o.title;
      for (let start = 0; start < sec.length; start += 1800) {
        const piece = sec.slice(start, start + 2000);
        const res = insertChunk.run(o.id, resolved.domain, resolved.entityId, ord++, heading, piece, estimateTokens(piece));
        const cid = Number(res.lastInsertRowid);
        insertFts.run(cid, cjkTokenize(`${o.title} ${heading}`), cjkTokenize(piece));
      }
    }
  };

  const DOC_ALL_EXTS = new Set([".md", ".pdf", ".docx", ".xlsx", ".pptx", ".html", ".htm", ".txt"]);

  let inTx = false;
  const beginTx = () => {
    if (!inTx) {
      db.exec("BEGIN;");
      inTx = true;
    }
  };
  const commitTx = () => {
    if (inTx) {
      db.exec("COMMIT;");
      inTx = false;
    }
  };

  beginTx();
  if (opts.forceReindex) {
    db.exec("DELETE FROM chunks_fts; DELETE FROM chunks; DELETE FROM claims WHERE human_locked = 0;");
    if (opts.skipOnline) {
      db.exec("DELETE FROM views WHERE source_artifact IS NULL OR source_artifact NOT LIKE 'art:online:%';");
    } else {
      db.exec("DELETE FROM views;");
    }
    chunksCleared = true;
  }
  db.exec("DELETE FROM events WHERE event_key IS NULL AND agent != 'human';");

  try {
    // 1. Local Git Repositories
    const repoOverrides: Record<string, KbRepoOverride> = cfg.repoOverrides ?? {};
    for (const rootSpec of cfg.repoRoots) {
      const base = expandHome(rootSpec.path);
      if (!existsSync(base)) continue;
      const excl = new Set(rootSpec.excludeDirs ?? []);
      for (const entry of readdirSync(base, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name.startsWith("__") || excl.has(entry.name)) {
          continue;
        }
        if (entry.name.endsWith(".chapters") || entry.name.endsWith("-wt")) continue;
        const repoPath = join(base, entry.name);
        try {
          if (lstatSync(repoPath).isSymbolicLink()) continue;
        } catch {
          continue;
        }
        const isGit = existsSync(join(repoPath, ".git"));
        const hasDocs =
          existsSync(join(repoPath, "README.md")) ||
          existsSync(join(repoPath, "AGENTS.md")) ||
          existsSync(join(repoPath, "CLAUDE.md")) ||
          existsSync(join(repoPath, "docs"));
        if (!isGit && !hasDocs) continue;

        reposDiscovered++;
        const override = repoOverrides[entry.name];
        const remote = isGit ? runGit(repoPath, ["remote", "get-url", "origin"]) : "";
        const upstreamRemote = isGit ? runGit(repoPath, ["remote", "get-url", "upstream"]) : "";
        const branch = isGit ? runGit(repoPath, ["branch", "--show-current"]) : "";
        const rawCommitLines = isGit
          ? runGit(repoPath, ["log", "-n", "12", "--first-parent", "--date=short", "--pretty=format:%ad\t%h\t%an\t%ae\t%s"])
              .split("\n")
              .filter(Boolean)
          : [];
        const parsedCommits = rawCommitLines.map((line) => {
          const [dt = "", sha = "", author = "", email = "", ...rest] = line.split("\t");
          return { dt, sha, author, email, subj: rest.join("\t") };
        });
        const hasOwnerCommit = parsedCommits.some((c) => isOwnerIdentity(c.author, c.email));
        const remoteOwned = ownedRemoteRes.length === 0 || ownedRemoteRes.some((re) => re.test(remote));
        const autoExternal =
          isGit && ((Boolean(remote) && !remoteOwned) || (Boolean(upstreamRemote) && !hasOwnerCommit));

        const domain = override?.domain ?? (autoExternal ? "ref:external" : rootSpec.domain);
        const isExternal = domain === "ref:external";
        const isLegacy = domain === "archive:legacy";
        const repoCategory: DocCategory = override?.category ?? (isLegacy ? "archive" : "repo_doc");
        const entityId =
          override?.entityId ?? `ent:repo:${entry.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-")}`;
        const displayName = override?.displayName ?? entry.name;
        const orgLabel = isExternal
          ? "External Reference Repo"
          : isLegacy
            ? "Legacy Archive Repo"
            : domain === "study:tradition"
              ? "Study / Tradition"
              : domain === "study:personal"
                ? "Personal Infra"
                : rootSpec.org;

        const stack: string[] = [];
        if (existsSync(join(repoPath, "package.json"))) {
          try {
            const pkg = JSON.parse(readFileSync(join(repoPath, "package.json"), "utf8")) as { name?: string };
            stack.push(`Node/JS${pkg.name ? ` (${pkg.name})` : ""}`);
          } catch {
            stack.push("Node/JS");
          }
        }
        if (existsSync(join(repoPath, "pyproject.toml")) || existsSync(join(repoPath, "requirements.txt"))) {
          stack.push("Python");
        }
        if (existsSync(join(repoPath, "Cargo.toml"))) stack.push("Rust");
        if (existsSync(join(repoPath, "go.mod"))) stack.push("Go");
        if (existsSync(join(repoPath, "hub")) && existsSync(join(repoPath, "clients"))) {
          stack.push("Hub+Clients Monorepo");
        }

        const topEntries = readdirSync(repoPath)
          .filter((x) => !x.startsWith(".") && x !== "node_modules")
          .slice(0, 20);
        const aliases = [
          ...new Set([
            entry.name,
            ...(override?.aliases ?? []),
            ...(remote ? [basename(remote, ".git")] : []),
          ]),
        ];

        const repoSummary = `${orgLabel} · ${stack.join(", ") || "Markdown/Project"} · 目录: ${topEntries.slice(0, 8).join(", ")}`;
        registerEntity(entityId, "repo", domain, displayName, repoSummary, aliases, {
          path: repoPath,
          isGit,
          branch,
          remote,
          upstream: upstreamRemote || undefined,
          external: isExternal,
          stack,
          topEntries,
        });
        repoCanonicalByName.set(entry.name.toLowerCase(), { entityId, domain });
        for (const al of override?.aliases ?? []) {
          if (al.length >= 4) repoCanonicalByName.set(al.toLowerCase(), { entityId, domain });
        }
        const parentOrg = override?.parentEntityId ?? (domain === rootSpec.domain ? rootSpec.parentEntityId : undefined);
        if (parentOrg) {
          insertEdge.run(parentOrg, entityId, "owns_repo", 1.0);
        } else if (rootSpec.parentEntityId) {
          db.prepare("DELETE FROM graph_edges WHERE src = ? AND dst = ? AND rel = 'owns_repo'").run(
            rootSpec.parentEntityId,
            entityId,
          );
        }

        const commitLog = parsedCommits.slice(0, 6);
        const cardId = `art:repo-card:${entry.name}`;
        const cardText = [
          `# ${displayName}（${isExternal ? "外部参照仓库档案" : isLegacy ? "历史归档仓库档案" : "本地仓库档案"}）`,
          `- 路径: \`${repoPath}\``,
          `- 所属域: \`${domain}\` · 组织: ${orgLabel}`,
          stack.length ? `- 技术栈: ${stack.join(" / ")}` : "",
          branch ? `- 当前分支: \`${branch}\`${remote ? ` · 远端: ${remote}` : ""}` : "",
          `- 顶层结构: ${topEntries.join(", ")}`,
          commitLog.length
            ? `\n## 最近提交\n${commitLog.map((c) => `- ${c.dt} ${c.sha} ${c.author} ${c.subj}`).join("\n")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n");
        const repoMtime = Math.floor(statSync(repoPath).mtimeMs);
        const prevCard = existingById.get(cardId);
        if (
          !opts.forceReindex &&
          prevCard &&
          prevCard.mtime === repoMtime &&
          prevCard.bytes === Buffer.byteLength(cardText) &&
          prevCard.domain === domain
        ) {
          touchSeen.run(runId, entityId, domain, domainDefaultSensitivity(domain), cardId);
          incrementalSkipped++;
        } else {
          upsertArtifactFull({
            id: cardId,
            kind: "repo_card",
            category: repoCategory,
            domain,
            entityId,
            mountId: `repo:${entry.name}`,
            uri: repoPath,
            title: `${displayName} 仓库概览`,
            summary: repoSummary.slice(0, 140),
            mtime: repoMtime,
            bytes: Buffer.byteLength(cardText),
            text: cardText,
            headings: [displayName, "最近提交"],
          });
        }

        if (!isExternal && !isLegacy) {
          for (const c of commitLog.slice(0, 5)) {
            if (!c.dt || !c.sha || !c.subj) continue;
            insertEvent.run(
              `git:${entry.name}:${c.sha}`,
              "git_commit",
              domain,
              entityId,
              c.dt,
              "git",
              `${c.sha} ${c.subj}`,
              cardId,
              0,
              domainDefaultSensitivity(domain),
            );
            if (c.author) {
              const isOwner = isOwnerIdentity(c.author, c.email);
              const isColleague = isWorkColleagueEmail(c.email);
              const isExternalNoReply = /@users\.noreply\.github\.com$/i.test(c.email) && !isOwner;
              if (isOwner || (!isExternalNoReply && (!upstreamRemote || isColleague))) {
                recordPerson(c.author, domain, `git:${entry.name}`, entityId, c.email);
              }
            }
          }
        }

        for (const fp of walkFiles(repoPath, excludeRes, 5, DOC_ALL_EXTS)) {
          const st = statSync(fp);
          enqueueFile({
            id: `art:repo:${entry.name}:${relative(repoPath, fp).replace(/\\/g, "/")}`,
            uri: fp,
            mountId: `repo:${entry.name}`,
            domain,
            entityId,
            category: repoCategory,
            mtime: Math.floor(st.mtimeMs),
            bytes: st.size,
            ext: extname(fp).toLowerCase(),
          });
        }
      }
    }

    // 2. Project Hubs
    for (const ph of cfg.projectHubMounts ?? []) {
      const base = expandHome(ph.path);
      if (!existsSync(base)) continue;
      if (ph.flatEntityId) {
        for (const fp of walkFiles(base, excludeRes, 5, DOC_ALL_EXTS)) {
          const st = statSync(fp);
          enqueueFile({
            id: `art:${ph.id}:${relative(base, fp).replace(/\\/g, "/")}`,
            uri: fp,
            mountId: ph.id,
            domain: ph.domain,
            entityId: ph.flatEntityId,
            category: ph.category,
            mtime: Math.floor(st.mtimeMs),
            bytes: st.size,
            ext: extname(fp).toLowerCase(),
          });
        }
        continue;
      }
      for (const entry of readdirSync(base, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
        const projPath = join(base, entry.name);
        try {
          if (lstatSync(projPath).isSymbolicLink()) continue;
        } catch {
          continue;
        }
        const files = walkFiles(projPath, excludeRes, 5, DOC_ALL_EXTS);
        if (!files.length) continue;
        projectsDiscovered++;
        const slug = entry.name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, "-");
        const entityId = `ent:proj:${slug}`;
        registerEntity(entityId, "project", ph.domain, entry.name, `${ph.org} · ${files.length} 份本地文档`, [entry.name], {
          path: projPath,
        });
        if (ph.parentEntityId) insertEdge.run(ph.parentEntityId, entityId, "owns_project", 1.0);
        for (const fp of files) {
          const st = statSync(fp);
          enqueueFile({
            id: `art:${ph.id}:${entry.name}/${relative(projPath, fp).replace(/\\/g, "/")}`,
            uri: fp,
            mountId: ph.id,
            domain: ph.domain,
            entityId,
            category: ph.category,
            mtime: Math.floor(st.mtimeMs),
            bytes: st.size,
            ext: extname(fp).toLowerCase(),
          });
        }
      }
    }

    // 2b. Optional top-level loose root files (config-driven)
    for (const erf of cfg.routingRules?.extraRootFiles ?? []) {
      const rootFolder = expandHome(erf.path);
      if (!existsSync(rootFolder)) continue;
      const allowedExts = new Set((erf.extensions ?? [".md"]).map((e) => e.toLowerCase()));
      for (const fn of readdirSync(rootFolder)) {
        const ext = extname(fn).toLowerCase();
        if (!allowedExts.has(ext)) continue;
        const fp = join(rootFolder, fn);
        try {
          if (lstatSync(fp).isSymbolicLink()) continue;
          const st = statSync(fp);
          if (!st.isFile()) continue;
          enqueueFile({
            id: `art:${erf.id}:${fn}`,
            uri: fp,
            mountId: erf.id,
            domain: erf.domain,
            entityId: erf.entityId ?? null,
            category: erf.category ?? "repo_doc",
            mtime: Math.floor(st.mtimeMs),
            bytes: st.size,
            ext,
          });
        } catch {
          // ignore unreadable files
        }
      }
    }

    // Build data-driven alias matchers AFTER all repos & projects are registered
    const aliasMatchers = loadAliasMatchers();
    const matchTraditionRule = (text: string): { domain: string; entityId: string | null } | null => {
      for (const tr of traditionRules) {
        if (tr.re.test(text)) return { domain: tr.domain, entityId: tr.entityId };
      }
      if (traditionHintRe?.test(text)) return { domain: "study:tradition", entityId: null };
      return null;
    };

    const resolveByAliases = (
      hintText: string,
      defaultDomain: string,
      defaultEnt: string | null,
    ): { domain: string; entityId: string | null } => {
      if (defaultDomain === "archive:legacy") return { domain: "archive:legacy", entityId: defaultEnt };
      const isLockedNonWork = defaultDomain === "study:tradition" || defaultDomain === "study:personal";
      const low = hintText.toLowerCase();
      for (const m of aliasMatchers) {
        if (isLockedNonWork && m.domain.startsWith("work:")) continue;
        if (matchesAlias(hintText, low, m.alias, m.asciiRe)) return { domain: m.domain, entityId: m.id };
      }
      if (!isLockedNonWork && isPersonalTooling(hintText)) return { domain: "study:personal", entityId: null };
      const trad = matchTraditionRule(hintText);
      if (trad) return trad;
      return { domain: defaultDomain, entityId: defaultEnt };
    };

    // 3. Topic Wikis + Personal Docs/Writing/Skills
    for (const wm of cfg.wikiMounts) {
      const base = expandHome(wm.path);
      if (!existsSync(base)) continue;
      const category: DocCategory = wm.category ?? "wiki_note";
      for (const fp of walkFiles(base, excludeRes, 6, new Set([".md", ".html", ".txt"]))) {
        const st = statSync(fp);
        const rel = relative(base, fp).replace(/\\/g, "/");
        let domain = wm.defaultDomain;
        let entityId: string | null = wm.defaultEntityId ?? null;
        for (const rule of wikiSubdirRules) {
          if (rule.mountIds && !rule.mountIds.has(wm.id)) continue;
          if (rule.re.test(rel)) {
            domain = rule.domain;
            entityId = rule.entityId;
            break;
          }
        }
        enqueueFile({
          id: `art:${wm.id}:${rel}`,
          uri: fp,
          mountId: wm.id,
          domain,
          entityId,
          category,
          mtime: Math.floor(st.mtimeMs),
          bytes: st.size,
          ext: extname(fp).toLowerCase(),
        });
      }
    }

    // 4. AI Artifacts
    for (const am of cfg.aiArtifactMounts ?? []) {
      const base = expandHome(am.path);
      if (!existsSync(base)) continue;
      for (const conv of readdirSync(base, { withFileTypes: true })) {
        if (!conv.isDirectory() || conv.name.startsWith(".")) continue;
        const convDir = join(base, conv.name);
        for (const f of readdirSync(convDir, { withFileTypes: true })) {
          if (!f.isFile() || f.name.endsWith(".resolved")) continue;
          const ext = extname(f.name).toLowerCase();
          if (![".md", ".html", ".docx", ".xlsx"].includes(ext)) continue;
          const fp = join(convDir, f.name);
          if (isExcluded(fp)) continue;
          const st = statSync(fp);
          if (st.size < 100) continue;
          const sample = ext === ".md" ? `${f.name} ${readFileSync(fp, "utf8").slice(0, 600)}` : f.name;
          const { domain, entityId } = resolveByAliases(
            sample,
            am.defaultDomain ?? "study:ai",
            am.defaultEntityId ?? null,
          );
          aiArtifactsIndexed++;
          enqueueFile({
            id: `art:${am.id}:${conv.name.slice(0, 8)}:${f.name}`,
            uri: fp,
            mountId: am.id,
            domain,
            entityId,
            category: "ai_output",
            mtime: Math.floor(st.mtimeMs),
            bytes: st.size,
            ext,
            parseNoteExtra: `conv=${conv.name.slice(0, 8)}`,
          });
        }
      }
    }

    // 5. General Folder Mounts
    for (const fm of cfg.folderMounts ?? []) {
      const base = expandHome(fm.path);
      if (!existsSync(base)) continue;
      const defaultEnt = fm.defaultEntityId ?? (fm.domain === defaultWorkDomain ? defaultWorkEntityId : null);
      for (const fp of walkFiles(base, excludeRes, fm.maxDepth, new Set(fm.extensions), new Set(fm.excludeDirs ?? []))) {
        const st = statSync(fp);
        const rel = relative(base, fp).replace(/\\/g, "/");
        const { domain, entityId } = resolveByAliases(rel, fm.domain, defaultEnt);
        enqueueFile({
          id: `art:${fm.id}:${rel}`,
          uri: fp,
          mountId: fm.id,
          domain,
          entityId,
          category: fm.category,
          mtime: Math.floor(st.mtimeMs),
          bytes: st.size,
          ext: extname(fp).toLowerCase(),
        });
      }
    }

    // 6. Incremental Split & Binary/HTML Extraction
    const changedFiles: PendingFile[] = [];
    for (const pf of pendingFiles) {
      const prev = existingById.get(pf.id);
      const resolved = applyHumanOverride(pf.id, pf.domain, pf.entityId);
      const retryOcr =
        prev &&
        pf.category !== "archive" &&
        pf.ext === ".pdf" &&
        prev.parse_status === "partial" &&
        prev.parsed_chars < 40 &&
        !String(prev.parse_note).includes("ocr=True") &&
        !String(prev.parse_note).includes("ocr=true");
      if (
        !opts.forceReindex &&
        !retryOcr &&
        prev &&
        prev.mtime === pf.mtime &&
        prev.bytes === pf.bytes &&
        prev.uri === pf.uri &&
        prev.domain === resolved.domain &&
        prev.entity_id === resolved.entityId
      ) {
        touchSeen.run(runId, resolved.entityId, resolved.domain, domainDefaultSensitivity(resolved.domain), pf.id);
        incrementalSkipped++;
      } else {
        changedFiles.push(pf);
      }
    }

    const toExtract: PendingFile[] = [];
    const cachedBinary = new Map<
      string,
      { text: string; headings: string[]; status: "ok" | "partial" | "error"; note: string }
    >();
    for (const pf of changedFiles) {
      if (!BINARY_OR_HTML.has(pf.ext)) continue;
      const hit = getCache.get(pf.uri) as unknown as ParseCacheRow | undefined;
      const hitText = hit ? ungz(hit) : "";
      const retryOcr =
        pf.category !== "archive" &&
        pf.ext === ".pdf" &&
        hit &&
        hit.parse_status === "partial" &&
        hitText.length < 40 &&
        !String(hit.parse_note).includes("ocr=True") &&
        !String(hit.parse_note).includes("ocr=true");
      if (hit && !retryOcr && Number(hit.mtime) === pf.mtime && Number(hit.bytes) === pf.bytes) {
        officeCacheHits++;
        if (!hit.text_gz && hitText.length > 0) {
          putCache.run(
            pf.uri,
            pf.mtime,
            pf.bytes,
            gz(hitText),
            String(hit.headings_json || "[]"),
            hit.parse_status,
            String(hit.parse_note || ""),
          );
        }
        cachedBinary.set(pf.uri, {
          text: hitText,
          headings: JSON.parse(hit.headings_json || "[]") as string[],
          status: hit.parse_status,
          note: String(hit.parse_note || ""),
        });
      } else {
        toExtract.push(pf);
      }
    }

    const pyExtractor = join(rootDir, "scripts", "extract_doc.py");
    commitTx();
    const freshlyExtracted = batchExtractPython(
      pyExtractor,
      toExtract.map((f) => f.uri),
      cfg.ocrBinaryPath,
    );
    beginTx();
    for (const pf of toExtract) {
      const ex = freshlyExtracted.get(pf.uri);
      if (!ex || !ex.ok) {
        officeErrors++;
        const note = ex?.error ?? "extractor unavailable";
        putCache.run(pf.uri, pf.mtime, pf.bytes, null, "[]", "error", note);
        cachedBinary.set(pf.uri, { text: "", headings: [], status: "error", note });
      } else {
        officeParsed++;
        if (ex.meta?.ocr) ocrUsedCount++;
        const note = Object.entries(ex.meta ?? {})
          .map(([k, v]) => `${k}=${String(v)}`)
          .join(", ");
        const status: "ok" | "partial" = ex.text.length < 30 ? "partial" : "ok";
        putCache.run(pf.uri, pf.mtime, pf.bytes, gz(ex.text), JSON.stringify(ex.headings ?? []), status, note);
        cachedBinary.set(pf.uri, { text: ex.text, headings: ex.headings ?? [], status, note });
      }
    }

    // 7. Index changed/new files
    for (const pf of changedFiles) {
      if (TEXT_EXTS.has(pf.ext)) {
        if (pf.bytes > 2_000_000) continue;
        let txt = "";
        try {
          txt = readFileSync(pf.uri, "utf8");
        } catch {
          continue;
        }
        const meta = extractMdMeta(txt, basename(pf.uri, pf.ext));
        const kind: ArtifactKind =
          pf.mountId === "antigravity:brain"
            ? "ai_artifact"
            : pf.ext === ".csv"
              ? "csv"
              : pf.ext === ".txt"
                ? "txt"
                : "markdown";
        upsertArtifactFull({
          id: pf.id,
          kind,
          category: pf.category,
          domain: pf.domain,
          entityId: pf.entityId,
          mountId: pf.mountId,
          uri: pf.uri,
          title: meta.title,
          summary: meta.summary,
          mtime: pf.mtime,
          bytes: pf.bytes,
          text: txt,
          headings: meta.headings,
          links: meta.links,
          parseNote: pf.parseNoteExtra ?? "",
        });
      } else {
        const res = cachedBinary.get(pf.uri);
        if (!res) continue;
        const kind: ArtifactKind =
          pf.mountId === "antigravity:brain"
            ? "ai_artifact"
            : pf.ext === ".htm"
              ? "html"
              : (pf.ext.slice(1) as ArtifactKind);
        const firstLine =
          res.text
            .split("\n")
            .map((l) => l.trim())
            .find((l) => l && !l.startsWith("#")) ?? "";
        const title =
          (pf.ext === ".html" || pf.ext === ".htm") && res.text.startsWith("# ")
            ? res.text.slice(2, res.text.indexOf("\n") > 0 ? res.text.indexOf("\n") : 80).trim()
            : basename(pf.uri, pf.ext);
        upsertArtifactFull({
          id: pf.id,
          kind,
          category: pf.category,
          domain: pf.domain,
          entityId: pf.entityId,
          mountId: pf.mountId,
          uri: pf.uri,
          title: title || basename(pf.uri, pf.ext),
          summary: res.status === "error" ? `解析失败: ${res.note}` : firstLine.slice(0, 140),
          mtime: pf.mtime,
          bytes: pf.bytes,
          text: res.text,
          headings: res.headings,
          parseStatus: res.status,
          parseNote: [pf.parseNoteExtra, res.note].filter(Boolean).join(" · "),
        });
      }
    }

    // 8. Multi-Agent Session Logs
    const cutoffMs = Date.now() - cfg.sessionLookbackDays * 86400_000;
    const repoMatchersSorted = [...repoCanonicalByName.entries()]
      .sort((a, b) => b[0].length - a[0].length)
      .map(([name, info]) => ({
        name,
        info,
        pathRe: new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(name)}(?:$|[^a-z0-9])`, "i"),
        strictPathSegRe: new RegExp(`(?:^|[/\\\\])${escapeRegExp(name)}(?:$|[/\\\\"'\\]])`, "i"),
      }));

    const matchSessionRoute = (
      wsOrCwd: string,
      titleOrIntent: string,
    ): { domain: string; entityId: string | null; isWorktree: boolean } => {
      const wsLow = wsOrCwd.toLowerCase();
      const isWorktree = wsLow.includes("worktree");

      // 1) Explicit workspace-matching rules + discovered repos
      for (const rule of sessionRules) {
        if (rule.matchWorkspace && rule.re.test(wsOrCwd)) {
          return { domain: rule.domain, entityId: rule.entityId, isWorktree };
        }
      }
      for (const m of repoMatchersSorted) {
        const isShortOrExternal =
          m.name.length <= 5 || m.info.domain === "ref:external" || m.info.domain === "archive:legacy";
        const matched = isShortOrExternal ? m.strictPathSegRe.test(wsOrCwd) : m.pathRe.test(wsOrCwd);
        if (matched) return { domain: m.info.domain, entityId: m.info.entityId, isWorktree };
      }

      // 2) Inspect title / intent when workspace is unattached or generic
      const combined = `${wsOrCwd} ${titleOrIntent}`;
      if (isPersonalTooling(titleOrIntent)) {
        for (const rule of sessionRules) {
          if (!rule.matchWorkspace && rule.domain === "study:personal" && rule.re.test(titleOrIntent)) {
            return { domain: rule.domain, entityId: rule.entityId, isWorktree };
          }
        }
        return { domain: "study:personal", entityId: null, isWorktree };
      }
      const trad = matchTraditionRule(titleOrIntent);
      if (trad) return { ...trad, isWorktree };

      for (const rule of sessionRules) {
        if (rule.matchWorkspace) continue;
        const target = rule.resolveByAlias ? combined : titleOrIntent;
        if (rule.re.test(target)) {
          if (rule.resolveByAlias) {
            const byAlias = resolveByAliases(titleOrIntent, rule.domain, rule.entityId);
            return {
              domain: byAlias.domain.startsWith("work:") ? byAlias.domain : rule.domain,
              entityId: byAlias.entityId ?? rule.entityId,
              isWorktree,
            };
          }
          return { domain: rule.domain, entityId: rule.entityId, isWorktree };
        }
      }
      for (const m of repoMatchersSorted) {
        if (m.info.domain === "ref:external" || m.info.domain === "archive:legacy" || m.name.length <= 5) continue;
        if (m.pathRe.test(titleOrIntent)) return { domain: m.info.domain, entityId: m.info.entityId, isWorktree };
      }
      // Default fallback for unattached general/personal/tooling sessions: NEVER public_work
      return { domain: "study:personal", entityId: null, isWorktree };
    };

    for (const src of cfg.agentLogSources) {
      const base = expandHome(src.path);
      if (!existsSync(base)) continue;

      if (src.kind === "antigravity") {
        try {
          const agyDb = new DatabaseSync(base, { readOnly: true });
          const rows = agyDb
            .prepare(`
              SELECT conversation_id, title, preview, step_count, last_modified_time, workspace_uris
              FROM conversation_summaries
              WHERE nesting_depth = 0 AND title != ''
              ORDER BY last_modified_time DESC LIMIT 80
            `)
            .all() as unknown as {
            conversation_id: string;
            title: string;
            preview: string;
            step_count: number;
            last_modified_time: string;
            workspace_uris: string;
          }[];
          agyDb.close();
          for (const r of rows) {
            const ms = Date.parse(String(r.last_modified_time || "")) || Date.now();
            if (ms < cutoffMs) continue;
            const cid = String(r.conversation_id);
            const ws = String(r.workspace_uris || "");
            const title = String(r.title).trim();
            const preview = String(r.preview || "").replace(/\s+/g, " ").trim().slice(0, 300);
            if (isExcluded(`${ws} ${title}`)) continue;
            const { domain, entityId } = matchSessionRoute(ws, title);
            const ts = new Date(ms).toISOString().slice(0, 16).replace("T", " ");
            const aid = `art:session:antigravity:${cid.slice(0, 12)}`;
            insertEvent.run(
              `sess:agy:${cid}`,
              "agent_session",
              domain,
              entityId,
              ts,
              "antigravity",
              title.slice(0, 140),
              aid,
              0,
              domainDefaultSensitivity(domain),
            );
            const prev = existingById.get(aid);
            const digest = `# [antigravity] ${title}\n- 会话 ID: \`${cid}\` · 步数: ${r.step_count} · 更新: ${ts}\n- 工作区: ${ws}\n\n## 摘要预览\n${preview}`;
            if (!opts.forceReindex && prev && prev.mtime === ms && prev.domain === domain && prev.entity_id === entityId) {
              touchSeen.run(runId, entityId, domain, domainDefaultSensitivity(domain), aid);
              incrementalSkipped++;
            } else {
              upsertArtifactFull({
                id: aid,
                kind: "session_digest",
                category: "ai_output",
                domain,
                entityId,
                mountId: "sessions:antigravity",
                uri: `conversation://${cid}`,
                title: `[Antigravity ${ts.slice(5, 10)}] ${title.slice(0, 64)}`,
                summary: preview.slice(0, 140) || title,
                mtime: ms,
                bytes: Buffer.byteLength(digest),
                text: digest,
                headings: ["摘要预览"],
                parseNote: `steps=${r.step_count}`,
              });
            }
          }
        } catch {
          // ignore locked or unavailable summary db
        }
        continue;
      }

      for (const fp of walkFiles(base, [], 5, new Set([".jsonl"]))) {
        const st = statSync(fp);
        if (st.mtimeMs < cutoffMs || st.size < 1024 || isExcluded(fp)) continue;
        const parentName = basename(resolve(fp, ".."));
        if (parentName === "subagents" || fp.includes("/subagents/")) {
          subagentsDropped++;
          continue;
        }
        sessionRawBytes += st.size;
        const aid = `art:session:${src.kind}:${basename(fp, ".jsonl").slice(0, 18)}`;
        const mtime = Math.floor(st.mtimeMs);
        const prev = existingById.get(aid);
        if (!opts.forceReindex && prev && prev.mtime === mtime && prev.bytes === st.size) {
          touchSeen.run(
            runId,
            prev.entity_id,
            prev.domain,
            domainDefaultSensitivity(String(prev.domain || "study:personal")),
            aid,
          );
          incrementalSkipped++;
          continue;
        }

        const userTurns: string[] = [];
        const asstTurns: string[] = [];
        let projHint = parentName;
        for (const line of readFileSync(fp, "utf8").split("\n")) {
          if (!line.trim()) continue;
          let obj: Record<string, unknown>;
          try {
            obj = JSON.parse(line) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (src.kind === "claude") {
            const msg = obj.message as { content?: unknown } | undefined;
            if (!msg || typeof msg !== "object") continue;
            const c = msg.content;
            if (obj.type === "user") {
              const rawTxt =
                typeof c === "string"
                  ? c
                  : Array.isArray(c)
                    ? c
                        .filter((x): x is { type?: string; text?: string } => Boolean(x && typeof x === "object" && (x as { type?: string }).type === "text"))
                        .map((x) => x.text ?? "")
                        .join(" ")
                    : "";
              const t = cleanSessionText(rawTxt, 400);
              if (t.length >= 8 && !isExcluded(t)) userTurns.push(t);
            } else if (obj.type === "assistant" && Array.isArray(c)) {
              const rawTxt = c
                .filter((x): x is { type?: string; text?: string } => Boolean(x && typeof x === "object" && (x as { type?: string }).type === "text"))
                .map((x) => x.text ?? "")
                .join(" ");
              const t = cleanSessionText(rawTxt, 480);
              if (t.length >= 20 && !isExcluded(t)) asstTurns.push(t);
            }
          } else if (src.kind === "codex") {
            const payload = obj.payload as { cwd?: unknown; role?: unknown; content?: unknown } | undefined;
            if (obj.type === "session_meta" && payload?.cwd) {
              projHint = String(payload.cwd);
              if (isExcluded(projHint)) {
                userTurns.length = 0;
                break;
              }
            } else if (obj.type === "response_item" && payload && Array.isArray(payload.content)) {
              const rawTxt = payload.content
                .filter((x): x is { type?: string; text?: string } => {
                  const ty = x && typeof x === "object" ? (x as { type?: string }).type : "";
                  return ty === "input_text" || ty === "output_text" || ty === "text";
                })
                .map((x) => x.text ?? "")
                .join(" ");
              const t = cleanSessionText(rawTxt, 450);
              if (t.length < 8 || t.startsWith("# AGENTS") || t.startsWith("<environment_context") || isExcluded(t)) {
                continue;
              }
              if (payload.role === "user") userTurns.push(t);
              else if (payload.role === "assistant") asstTurns.push(t);
            }
          } else if (src.kind === "pi") {
            if (obj.type === "session" && obj.cwd) projHint = String(obj.cwd);
            else if (obj.type === "message" && obj.message && typeof obj.message === "object") {
              const msg = obj.message as { role?: unknown; content?: unknown };
              const c = msg.content;
              const rawTxt =
                typeof c === "string"
                  ? c
                  : Array.isArray(c)
                    ? c
                        .filter((x): x is { type?: string; text?: string } => Boolean(x && typeof x === "object" && (x as { type?: string }).type === "text"))
                        .map((x) => x.text ?? "")
                        .join(" ")
                    : "";
              const t = cleanSessionText(rawTxt, 420);
              if (t.length >= 8 && !isExcluded(t)) {
                if (msg.role === "user") userTurns.push(t);
                else if (msg.role === "assistant") asstTurns.push(t);
              }
            }
          }
        }

        const firstIntent = userTurns[0];
        if (!firstIntent) continue;
        const isHandoff = HANDOFF_RE.test(firstIntent);
        if (isHandoff) handoffsTagged++;
        const { domain, entityId, isWorktree } = matchSessionRoute(projHint, firstIntent);
        if (isWorktree) worktreesMerged++;

        const decisionTurns = [...userTurns, ...asstTurns].filter((t) => DECISION_CUE_RE.test(t));
        const ts = new Date(mtime).toISOString().slice(0, 16).replace("T", " ");
        const lastAsst = asstTurns[asstTurns.length - 1];
        const digestText = [
          `# [${src.kind}] ${firstIntent.slice(0, 90)}`,
          `- 时间: ${ts} · 原始大小: ${(st.size / 1024).toFixed(1)} KB · 轮次: ${userTurns.length}u/${asstTurns.length}a`,
          `- 归属实体: ${entityId ?? "未归属"} (${domain})${isWorktree ? " · 已从 worktree 归并" : ""}${isHandoff ? " · 框架接续/盲审" : ""}`,
          `\n## 首条意图\n${firstIntent}`,
          decisionTurns.length
            ? `\n## 架构决策与结论 (${decisionTurns.length})\n${decisionTurns.slice(0, 4).map((d) => `- ${d}`).join("\n")}`
            : "",
          lastAsst ? `\n## 最终结论摘录\n${lastAsst}` : "",
        ]
          .filter(Boolean)
          .join("\n");

        sessionDistilledBytes += Buffer.byteLength(digestText);
        insertEvent.run(
          `sess:${src.kind}:${basename(fp, ".jsonl")}`,
          isHandoff ? "handoff" : "agent_session",
          domain,
          entityId,
          ts,
          src.kind,
          firstIntent.slice(0, 140),
          aid,
          decisionTurns.length,
          domainDefaultSensitivity(domain),
        );

        if (!isHandoff && (decisionTurns.length > 0 || userTurns.length >= 2)) {
          upsertArtifactFull({
            id: aid,
            kind: "session_digest",
            category: "ai_output",
            domain,
            entityId,
            mountId: `sessions:${src.kind}`,
            uri: fp,
            title: `[${src.kind} ${ts.slice(5, 10)}] ${firstIntent.slice(0, 60)}`,
            summary: (lastAsst ?? firstIntent).slice(0, 140),
            mtime,
            bytes: st.size,
            text: digestText,
            headings: ["首条意图", "架构决策与结论", "最终结论摘录"],
            parseNote: `raw=${(st.size / 1024).toFixed(1)}KB -> ${(Buffer.byteLength(digestText) / 1024).toFixed(1)}KB`,
          });
        }
      }
    }

    // 8b. Online Channel Source Plugins
    if (!opts.skipOnline) {
      for (const src of cfg.onlineSources ?? []) {
        const ts0 = performance.now();
        if (!src.enabled) {
          onlineStatuses.push({
            id: src.id,
            name: src.name,
            enabled: false,
            status: "disabled",
            count: 0,
            elapsedMs: 0,
            note: src.note || "默认关闭，待配置启用",
          });
          continue;
        }
        const scriptAbs = resolvePluginScriptPath(src.script, rootDir, rootDir);
        if (!existsSync(scriptAbs)) {
          onlineStatuses.push({
            id: src.id,
            name: src.name,
            enabled: true,
            status: "error",
            count: 0,
            elapsedMs: 0,
            note: `插件缺失: ${src.script}`,
          });
          continue;
        }
        commitTx();
        const res = spawnSync(process.execPath, [scriptAbs], {
          encoding: "utf8",
          timeout: src.timeoutMs ?? 28_000,
          maxBuffer: 16 * 1024 * 1024,
          env: { ...process.env, UNTREAD_SOURCE_ARGS: JSON.stringify(src.args ?? {}) },
        });
        beginTx();
        const elapsedMs = Math.round(performance.now() - ts0);
        if (res.status === 2) {
          onlineStatuses.push({
            id: src.id,
            name: src.name,
            enabled: true,
            status: "unconfigured",
            count: 0,
            elapsedMs,
            note: (res.stderr || src.note || "待配置凭证").trim().slice(0, 140),
          });
          continue;
        }
        let cnt = 0;
        for (const line of (res.stdout || "").split("\n")) {
          if (!line.trim()) continue;
          let it: Record<string, unknown>;
          try {
            it = JSON.parse(line) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (!it.id || !it.title) continue;
          cnt++;
          onlineSourcesIndexed++;
          const aid = `art:online:${String(it.id)}`;
          const dom = String(it.domain || defaultWorkDomain);
          const kind = (String(it.kind || "markdown")) as ArtifactKind;
          const itemSens = parsePluginSensitivity(it.sensitivity, kind, dom);
          const eid = it.entity_hint ? String(it.entity_hint) : null;
          const mtime = Number(it.ts) || Date.now();
          if (it.is_view) {
            upsertView.run(
              `online:${String(it.id)}`,
              dom,
              eid,
              String(it.observer || src.id),
              String(it.title),
              String(it.summary || it.text || ""),
              aid,
              itemSens,
            );
            continue;
          }
          if (Array.isArray(it.people)) {
            for (const person of it.people) recordPerson(String(person), dom, `online:${src.id}`, aid);
          }
          const rawBody = String(it.text || it.summary || it.title);
          upsertArtifactFull({
            id: aid,
            kind,
            category: "online_source",
            domain: dom,
            entityId: eid,
            mountId: `online:${src.id}`,
            uri: String(it.link || it.id),
            title: String(it.title),
            summary: String(it.summary || "").slice(0, 140),
            mtime,
            bytes: Buffer.byteLength(rawBody),
            text: rawBody,
            headings: [String(it.title)],
            parseNote: `source=${src.id}${it.rev ? ` rev=${String(it.rev)}` : ""}`,
            sensitivity: itemSens,
          });
          const evTs = new Date(mtime).toISOString().slice(0, 16).replace("T", " ");
          if (kind === "git_pr" || kind === "git_mr" || kind === "jira_issue" || kind === "sdlc_item") {
            insertEvent.run(`online:${String(it.id)}`, "decision", dom, eid, evTs, src.id, String(it.title).slice(0, 140), aid, 0, itemSens);
          } else if (kind === "feishu_chat" || kind === "feishu_dm" || kind === "feishu_mail") {
            const evSummary = String(it.event_summary || it.summary || it.title).slice(0, 140);
            insertEvent.run(`online:${String(it.id)}`, kind, dom, eid, evTs, src.id, evSummary, aid, 0, itemSens);
          }
        }
        onlineStatuses.push({
          id: src.id,
          name: src.name,
          enabled: true,
          status: res.status === 0 ? (cnt > 0 ? "ok" : "empty") : "partial",
          count: cnt,
          elapsedMs,
          note: (res.stderr || "").trim().slice(0, 120) || src.note || "",
        });
      }
    } else {
      db.prepare("UPDATE artifacts SET last_seen_run = ? WHERE category = 'online_source'").run(runId);
    }

    // 9. Register auto-discovered People entities, canonicalize owner, prune stale bots / external strangers
    for (const [pid, p] of peopleSeen.entries()) {
      const srcs = [...p.sources];
      const aliases = [...p.aliases];
      const extraAliases = aliases.filter((a) => a.toLowerCase() !== p.name.toLowerCase()).slice(0, 2);
      const summary = p.isOwner
        ? `本人 / Owner${extraAliases.length ? `（别名: ${extraAliases.join(" / ")} · ` : "（"}来源：${srcs.slice(0, 4).join("、")}）`
        : `协作者（来源：${srcs.slice(0, 4).join("、")}）`;
      registerEntity(pid, "person", p.domain, p.name, summary, aliases, { sources: srcs, isOwner: Boolean(p.isOwner) });
    }
    if (peopleSeen.has(ownerEntityId)) {
      for (const oldId of ownerLegacyIds) {
        db.prepare("UPDATE OR IGNORE graph_edges SET src = ? WHERE src = ?").run(ownerEntityId, oldId);
        db.prepare("DELETE FROM graph_edges WHERE src = ?").run(oldId);
        db.prepare("UPDATE OR IGNORE graph_edges SET dst = ? WHERE dst = ?").run(ownerEntityId, oldId);
        db.prepare("DELETE FROM graph_edges WHERE dst = ?").run(oldId);
        db.prepare("DELETE FROM entities WHERE id = ? AND source != 'human'").run(oldId);
      }
    }
    const existingAutoPeople = db
      .prepare("SELECT id, name, meta_json FROM entities WHERE kind = 'person' AND source = 'auto'")
      .all() as unknown as { id: string; name: string; meta_json: string }[];
    for (const row of existingAutoPeople) {
      const pid = String(row.id);
      const name = String(row.name || "");
      const meta = (() => {
        try {
          return JSON.parse(row.meta_json || "{}") as { sources?: unknown };
        } catch {
          return {};
        }
      })();
      const srcs = Array.isArray(meta.sources) ? meta.sources.map(String) : [];
      const isBot = isNonPersonName(name);
      const isLegacySplitOwner = ownerLegacyIds.has(pid);
      const onlyExternalGit = srcs.length > 0 && srcs.every((s) => s.startsWith("git:") && !peopleSeen.has(pid));
      const unseenFullRun = !opts.skipOnline && !peopleSeen.has(pid);
      if (isBot || isLegacySplitOwner || onlyExternalGit || unseenFullRun) {
        db.prepare("DELETE FROM graph_edges WHERE src = ? OR dst = ?").run(pid, pid);
        db.prepare("DELETE FROM entities WHERE id = ?").run(pid);
      }
    }

    // 10. Prune vanished artifacts & orphaned claims/views/events + sync event domains/sensitivity
    const vanished = db
      .prepare("SELECT id FROM artifacts WHERE last_seen_run != ?")
      .all(runId) as unknown as { id: string }[];
    for (const v of vanished) {
      const vid = String(v.id);
      deleteArtifactAndChunks(db, vid);
      delUnlockedClaimsByArt.run(vid);
      delViewsByArt.run(vid);
      delFeishuEventsByArt.run(vid);
    }
    if (!opts.skipOnline) {
      db.exec(`
        DELETE FROM events
        WHERE kind IN ('feishu_chat', 'feishu_dm', 'feishu_mail')
          AND artifact_id IS NOT NULL
          AND artifact_id NOT IN (SELECT id FROM artifacts);
      `);
    }
    db.exec(`
      DELETE FROM events
      WHERE kind = 'git_commit'
        AND entity_id IN (SELECT id FROM entities WHERE domain IN ('ref:external', 'archive:legacy'));
      UPDATE events
      SET domain = (SELECT e.domain FROM entities e WHERE e.id = events.entity_id),
          sensitivity = CASE
            WHEN events.sensitivity = 'private_self' OR events.kind = 'feishu_dm' OR IFNULL(events.event_key, '') LIKE '%feishu:dm:%' THEN 'private_self'
            WHEN (SELECT e.domain FROM entities e WHERE e.id = events.entity_id) LIKE 'work:%' THEN 'public_work'
            WHEN (SELECT e.domain FROM entities e WHERE e.id = events.entity_id) = 'study:personal' THEN 'private_self'
            ELSE 'standard'
          END
      WHERE entity_id IS NOT NULL
        AND agent != 'human'
        AND EXISTS (SELECT 1 FROM entities e WHERE e.id = events.entity_id);
      UPDATE events SET sensitivity = 'private_self'
        WHERE domain = 'study:personal'
          OR kind = 'feishu_dm'
          OR IFNULL(event_key, '') LIKE '%feishu:dm:%'
          OR artifact_id IN (SELECT id FROM artifacts WHERE kind = 'feishu_dm');
      UPDATE events SET sensitivity = 'public_work'
        WHERE domain LIKE 'work:%'
          AND sensitivity != 'private_self'
          AND kind != 'feishu_dm'
          AND IFNULL(event_key, '') NOT LIKE '%feishu:dm:%';
      UPDATE events SET sensitivity = 'standard'
        WHERE domain NOT LIKE 'work:%'
          AND domain != 'study:personal'
          AND sensitivity != 'private_self'
          AND kind != 'feishu_dm';
    `);

    // 11. Wikilink edges & Temporal Claim Evolution
    for (const pl of pendingLinks) {
      const key = basename(pl.target, ".md").toLowerCase();
      const dst = titleIndexForLinks.get(key);
      if (dst && dst !== pl.srcArt) insertEdge.run(pl.srcArt, dst, "links_to", 1.0);
    }
    runTemporalClaimEvolution(db);
    commitTx();

    // 12. Compile Git-readable Markdown Views (outside public repo!)
    const wikiViewDir = cfg.wikiViewDir || join(dirname(cfg.dbPath), "wiki-view");
    const viewRes = buildGitWikiView(db, wikiViewDir);

    const countOf = (tbl: string) =>
      Number((db.prepare(`SELECT COUNT(*) AS n FROM ${tbl}`).get() as unknown as CountRow | undefined)?.n ?? 0);
    const totalParsedChars = Number(
      (db.prepare("SELECT COALESCE(SUM(parsed_chars), 0) AS s FROM artifacts").get() as unknown as SumRow | undefined)
        ?.s ?? 0,
    );
    const archiveIndexed = Number(
      (
        db.prepare("SELECT COUNT(*) AS n FROM artifacts WHERE category = 'archive'").get() as unknown as
          | CountRow
          | undefined
      )?.n ?? 0,
    );
    const peopleDiscovered = Number(
      (
        db.prepare("SELECT COUNT(*) AS n FROM entities WHERE kind = 'person'").get() as unknown as
          | CountRow
          | undefined
      )?.n ?? 0,
    );

    const stats: IngestStats = {
      elapsedMs: Math.round(performance.now() - t0),
      incrementalSkipped,
      incrementalUpdated,
      prunedVanished: vanished.length,
      duplicatesDetected: Number(
        (
          db.prepare("SELECT COUNT(*) AS n FROM artifacts WHERE duplicate_of IS NOT NULL").get() as unknown as
            | CountRow
            | undefined
        )?.n ?? 0,
      ),
      entities: countOf("entities"),
      peopleDiscovered,
      artifacts: countOf("artifacts"),
      events: countOf("events"),
      claims: countOf("claims"),
      claimsSuperseded: Number(
        (
          db.prepare("SELECT COUNT(*) AS n FROM claims WHERE status = 'superseded'").get() as unknown as
            | CountRow
            | undefined
        )?.n ?? 0,
      ),
      claimsDisputed: Number(
        (
          db.prepare("SELECT COUNT(*) AS n FROM claims WHERE status = 'disputed'").get() as unknown as
            | CountRow
            | undefined
        )?.n ?? 0,
      ),
      views: countOf("views"),
      edges: countOf("graph_edges"),
      chunks: countOf("chunks"),
      totalParsedChars,
      sessionRawBytes,
      sessionDistilledBytes,
      subagentsDropped,
      handoffsTagged,
      worktreesMerged,
      officeParsed,
      officeCacheHits,
      ocrUsedCount: Number(
        (
          db.prepare("SELECT COUNT(*) AS n FROM artifacts WHERE parse_note LIKE '%ocr=true%'").get() as unknown as
            | CountRow
            | undefined
        )?.n ?? 0,
      ),
      officeErrors,
      reposDiscovered,
      projectsDiscovered,
      aiArtifactsIndexed,
      archiveIndexed,
      onlineSourcesIndexed,
      wikiViewPages: viewRes.pagesWritten,
      wikiViewCommit: viewRes.commitSha,
    };
    const setMeta = db.prepare("INSERT OR REPLACE INTO meta(key, val) VALUES(?, ?)");
    setMeta.run("last_ingest_at", nowIso);
    setMeta.run("last_stats", JSON.stringify(stats));
    if (!opts.skipOnline) setMeta.run("online_sources_status", JSON.stringify(onlineStatuses));
    commitTx();
    if (opts.forceReindex) compactDb(db);
    return stats;
  } catch (e) {
    if (inTx) db.exec("ROLLBACK;");
    throw e;
  }
}
