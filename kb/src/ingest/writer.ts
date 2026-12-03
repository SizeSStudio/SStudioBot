// DB writers shared by every source: entities, people, the pending-file queue and full artifact (re)indexing.
import { basename, extname } from "node:path";
import { extractClaimsAndViewsFromDoc } from "../claims.ts";
import { domainDefaultSensitivity } from "../db.ts";
import { cjkTokenize, estimateTokens } from "../tokenize.ts";
import type { ArtifactKind, DocCategory, EntityKind, SensitivityLevel } from "../types.ts";
import type { IngestContext } from "./context.ts";
import type { PendingFile, Route } from "./types.ts";
import { CN_PAREN_NAME_RE, EN_PAREN_NAME_RE, isNonPersonName, NON_CLAIM_KINDS, sha256Short } from "./util.ts";

export function registerEntity(
  ctx: IngestContext,
  id: string,
  kind: EntityKind,
  domain: string,
  name: string,
  summary: string,
  aliases: string[],
  meta: Record<string, unknown> = {},
  source = "auto",
): void {
  const { upsertEntity, delStaleDomainEdges, insertEdge } = ctx.st;
  const cid = ctx.canonicalEntity(id);
  if (cid !== id) return;
  upsertEntity.run(id, kind, domain, name, summary, JSON.stringify(aliases), JSON.stringify(meta), source, ctx.nowIso);
  delStaleDomainEdges.run(id, `dom:${domain}`);
  insertEdge.run(`dom:${domain}`, id, "contains", 1.0);
}

// Register Person helper (user-owned Git commits & real collaborators; bots filtered, owner canonicalized)
export function recordPerson(
  ctx: IngestContext,
  rawName: string,
  domain: string,
  sourceTag: string,
  relatedId?: string,
  rawEmail = "",
): void {
  const { peopleSeen, canonicalEntity } = ctx;
  const { isOwnerIdentity, ownerEntityId, ownerDisplayName, ownerDomain, ownerAliases } = ctx.routing;
  const { insertEdge } = ctx.st;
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
}

export function seedEntities(ctx: IngestContext): void {
  // Seed entities from user config (zero hardcoded company/personal entities!)
  for (const se of ctx.cfg.seedEntities ?? []) {
    registerEntity(ctx, se.id, se.kind, se.domain, se.name, se.summary, se.aliases ?? [se.name], {}, "seed");
  }
}

export function enqueueFile(ctx: IngestContext, f: PendingFile): void {
  if (ctx.seenUris.has(f.uri) || f.bytes <= 0 || f.bytes > ctx.cfg.maxFileBytes) return;
  ctx.seenUris.add(f.uri);
  ctx.pendingFiles.push(f);
}

export function applyHumanOverride(ctx: IngestContext, aid: string, domain: string, entityId: string | null): Route {
  const ov = ctx.overrides.get(`doc:${aid}`) || ctx.overrides.get(`artifact:${aid}`);
  if (ov?.reassign_entity) {
    const ent = ctx.st.getEntityDomain.get(ov.reassign_entity) as unknown as { domain: string } | undefined;
    return { domain: ov.reassign_domain || ent?.domain || domain, entityId: String(ov.reassign_entity) };
  }
  return { domain: ov?.reassign_domain || domain, entityId };
}

export interface ArtifactInput {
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
}

export function upsertArtifactFull(ctx: IngestContext, o: ArtifactInput): void {
  const { existingById, shaOwner, titleIndexForLinks, pendingLinks, runId, nowIso, n } = ctx;
  const {
    getChunkIds,
    delFtsByRowid,
    delChunksByArt,
    delUnlockedClaimsByArt,
    delViewsByArt,
    insertArtifact,
    insertEdge,
    upsertClaim,
    upsertView,
    insertChunk,
    insertFts,
  } = ctx.st;
  const resolved = applyHumanOverride(ctx, o.id, o.domain, o.entityId);
  const prev = existingById.get(o.id);
  // Never downgrade an already-private_self artifact, feishu_dm, or study:personal source via entity reassignment.
  const sensitivity: SensitivityLevel =
    o.kind === "feishu_dm" || o.domain === "study:personal" || prev?.sensitivity === "private_self"
      ? "private_self"
      : (o.sensitivity ?? domainDefaultSensitivity(resolved.domain));

  const contentSha = o.text.length >= 80 ? sha256Short(o.text.slice(0, 8000)) : "";
  let duplicateOf: string | null = null;
  if (contentSha) {
    const owner = shaOwner.get(contentSha);
    if (owner && owner !== o.id) {
      duplicateOf = owner;
      n.duplicatesDetected++;
    } else {
      shaOwner.set(contentSha, o.id);
    }
  }

  if (prev && !ctx.chunksCleared) {
    const oldCids = getChunkIds.all(o.id) as unknown as { cid: number }[];
    for (const r of oldCids) delFtsByRowid.run(r.cid);
    delChunksByArt.run(o.id);
    delUnlockedClaimsByArt.run(o.id);
    delViewsByArt.run(o.id);
  }
  n.incrementalUpdated++;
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
      const claimSens = sensitivity === "private_self" ? "private_self" : domainDefaultSensitivity(c.domain);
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
        claimSens,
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
}
