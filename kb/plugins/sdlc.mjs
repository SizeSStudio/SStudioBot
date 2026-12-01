#!/usr/bin/env node
/**
 * Read-only SDLC / Workbench Source Plugin (standard NDJSON contract).
 * Supports either:
 *   1. SDLC_API_URL (+ optional SDLC_TOKEN) returning JSON array or { items: [...] }
 *   2. SDLC_SNAPSHOT_FILE pointing to a local read-only JSON export
 * Strictly read-only. Exits cleanly with stderr hint when not yet configured.
 */
import { existsSync, readFileSync } from "node:fs";

const argsJson = (() => {
  try {
    return process.env.UNTREAD_SOURCE_ARGS ? JSON.parse(process.env.UNTREAD_SOURCE_ARGS) : {};
  } catch {
    return {};
  }
})();

const domain = String(argsJson.domain || "work:main");
const entityHint = argsJson.entityHint ? String(argsJson.entityHint) : null;
const apiUrl = process.env.SDLC_API_URL || "";
const token = process.env.SDLC_TOKEN || "";
const snapFile = process.env.SDLC_SNAPSHOT_FILE || "";

async function loadItems() {
  if (snapFile && existsSync(snapFile)) {
    const raw = JSON.parse(readFileSync(snapFile, "utf8"));
    return Array.isArray(raw) ? raw : raw.items || raw.projects || [];
  }
  if (apiUrl) {
    const headers = { Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(apiUrl, { headers, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    return Array.isArray(raw) ? raw : raw.items || raw.data || [];
  }
  process.stderr.write("unconfigured: set SDLC_API_URL (+ SDLC_TOKEN) or SDLC_SNAPSHOT_FILE\n");
  process.exit(2);
}

const items = await loadItems();
for (const it of items) {
  const id = it.id || it.key || it.project_id;
  const title = it.title || it.name || String(id);
  const status = it.status || it.stage || "";
  const score = it.score != null ? ` · 评分 ${it.score}` : "";
  const owner = it.owner || it.lead || "";
  process.stdout.write(
    JSON.stringify({
      id: `sdlc:${id}`,
      kind: "sdlc_item",
      domain,
      entity_hint: entityHint,
      title: `[SDLC${status ? ` ${status}` : ""}] ${title}`,
      summary: `负责人: ${owner || "-"}${score} · ${String(it.summary || it.description || "").slice(0, 100)}`,
      text: `# ${title}\n- 状态: ${status}${score}\n- 负责人: ${owner}\n- 链接: ${it.url || ""}\n\n${it.summary || it.description || ""}`,
      link: it.url || `sdlc://${id}`,
      ts: Date.parse(it.updated_at || it.updatedAt || "") || Date.now(),
      rev: String(it.updated_at || it.score || ""),
    }) + "\n",
  );
}
