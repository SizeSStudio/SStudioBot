import type { DocCategory } from "../types.ts";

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

export interface IngestOptions {
  skipOnline?: boolean;
  forceReindex?: boolean;
}

export interface PendingFile {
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

export interface OverrideRow {
  target_key: string;
  reassign_entity: string | null;
  reassign_domain: string | null;
}

export interface ExistingArtifactRow {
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
  sensitivity: string;
}

export interface ParseCacheRow {
  mtime: number;
  bytes: number;
  text: string;
  text_gz: Uint8Array | null;
  headings_json: string;
  parse_status: "ok" | "partial" | "error";
  parse_note: string;
}

export interface CountRow {
  n: number;
}

export interface SumRow {
  s: number;
}

export interface OnlineSourceStatus {
  id: string;
  name: string;
  enabled: boolean;
  status: string;
  count: number;
  elapsedMs: number;
  note: string;
}

export interface PersonRecord {
  name: string;
  domain: string;
  aliases: Set<string>;
  sources: Set<string>;
  isOwner?: boolean;
}

export interface Route {
  domain: string;
  entityId: string | null;
}
