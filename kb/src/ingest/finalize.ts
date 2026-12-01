// End of run: people entities, pruning of vanished artifacts, event domain/sensitivity sync, wikilinks, claim
// evolution, the git-readable wiki view and the stats/meta record.
import { basename, dirname, join } from "node:path";
import { runTemporalClaimEvolution } from "../claims.ts";
import { deleteArtifactAndChunks } from "../db.ts";
import { buildGitWikiView } from "../wiki-view.ts";
import type { IngestContext } from "./context.ts";
import type { CountRow, IngestStats, SumRow } from "./types.ts";
import { isNonPersonName } from "./util.ts";
import { registerEntity } from "./writer.ts";

export function registerPeople(ctx: IngestContext): void {
  const { db, opts, peopleSeen } = ctx;
  const { ownerEntityId, ownerLegacyIds } = ctx.routing;
  const { moveEdgeSrc, delEdgesBySrc, moveEdgeDst, delEdgesByDst, delNonHumanEntity, delEdgesTouching, delEntity } = ctx.st;
  // 9. Register auto-discovered People entities, canonicalize owner, prune stale bots / external strangers
  for (const [pid, p] of peopleSeen.entries()) {
    const srcs = [...p.sources];
    const aliases = [...p.aliases];
    const extraAliases = aliases.filter((a) => a.toLowerCase() !== p.name.toLowerCase()).slice(0, 2);
    const summary = p.isOwner
      ? `本人 / Owner${extraAliases.length ? `（别名: ${extraAliases.join(" / ")} · ` : "（"}来源：${srcs.slice(0, 4).join("、")}）`
      : `协作者（来源：${srcs.slice(0, 4).join("、")}）`;
    registerEntity(ctx, pid, "person", p.domain, p.name, summary, aliases, { sources: srcs, isOwner: Boolean(p.isOwner) });
  }
  if (peopleSeen.has(ownerEntityId)) {
    for (const oldId of ownerLegacyIds) {
      moveEdgeSrc.run(ownerEntityId, oldId);
      delEdgesBySrc.run(oldId);
      moveEdgeDst.run(ownerEntityId, oldId);
      delEdgesByDst.run(oldId);
      delNonHumanEntity.run(oldId);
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
      delEdgesTouching.run(pid, pid);
      delEntity.run(pid);
    }
  }
}

/** Returns how many artifacts vanished this run. */
export function pruneVanished(ctx: IngestContext): number {
  const { db, opts, runId } = ctx;
  const { delUnlockedClaimsByArt, delViewsByArt, delFeishuEventsByArt } = ctx.st;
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
  return vanished.length;
}

export function linkAndEvolveClaims(ctx: IngestContext): void {
  const { db, pendingLinks, titleIndexForLinks } = ctx;
  const { insertEdge } = ctx.st;
  // 11. Wikilink edges & Temporal Claim Evolution
  for (const pl of pendingLinks) {
    const key = basename(pl.target, ".md").toLowerCase();
    const dst = titleIndexForLinks.get(key);
    if (dst && dst !== pl.srcArt) insertEdge.run(pl.srcArt, dst, "links_to", 1.0);
  }
  runTemporalClaimEvolution(db);
}

/** Builds the wiki view, then computes and records run stats (caller commits). */
export function finishRun(ctx: IngestContext, prunedVanished: number): IngestStats {
  const { db, cfg, opts, t0, nowIso, onlineStatuses, n } = ctx;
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
    incrementalSkipped: n.incrementalSkipped,
    incrementalUpdated: n.incrementalUpdated,
    prunedVanished,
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
    sessionRawBytes: n.sessionRawBytes,
    sessionDistilledBytes: n.sessionDistilledBytes,
    subagentsDropped: n.subagentsDropped,
    handoffsTagged: n.handoffsTagged,
    worktreesMerged: n.worktreesMerged,
    officeParsed: n.officeParsed,
    officeCacheHits: n.officeCacheHits,
    ocrUsedCount: Number(
      (
        db.prepare("SELECT COUNT(*) AS n FROM artifacts WHERE parse_note LIKE '%ocr=true%'").get() as unknown as
          | CountRow
          | undefined
      )?.n ?? 0,
    ),
    officeErrors: n.officeErrors,
    reposDiscovered: n.reposDiscovered,
    projectsDiscovered: n.projectsDiscovered,
    aiArtifactsIndexed: n.aiArtifactsIndexed,
    archiveIndexed,
    onlineSourcesIndexed: n.onlineSourcesIndexed,
    wikiViewPages: viewRes.pagesWritten,
    wikiViewCommit: viewRes.commitSha,
  };
  const setMeta = db.prepare("INSERT OR REPLACE INTO meta(key, val) VALUES(?, ?)");
  setMeta.run("last_ingest_at", nowIso);
  setMeta.run("last_stats", JSON.stringify(stats));
  if (!opts.skipOnline) setMeta.run("online_sources_status", JSON.stringify(onlineStatuses));
  return stats;
}
