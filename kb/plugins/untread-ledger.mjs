#!/usr/bin/env node
/**
 * Read-only UnTread / SStudioBot Native Ledger Bridge Plugin (standard NDJSON contract).
 * Reads ONLY non-personal work ledgers (`matters` where domain != 'personal' and decided work `approvals`)
 * from a configured SStudioBot SQLite DB (`UNTREAD_DB_PATH`).
 * Strictly enforces DESIGN §读5.1 redline:
 *   - NEVER reads `readings`, `self_items`, `body`, `birth`, or `self/` pages!
 *   - NEVER ingests personal-domain matters or approvals from personal lanes (`console:main`, `feishu:dm:*`).
 */
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const argsJson = (() => {
  try {
    return process.env.UNTREAD_SOURCE_ARGS ? JSON.parse(process.env.UNTREAD_SOURCE_ARGS) : {};
  } catch {
    return {};
  }
})();

const targetDomain = String(argsJson.domain || "work:untread");
const entityHint = argsJson.entityHint ? String(argsJson.entityHint) : "ent:repo:untread";
const dbPath = process.env.UNTREAD_DB_PATH || "";

if (!dbPath || !existsSync(dbPath)) {
  process.stderr.write("unconfigured: set UNTREAD_DB_PATH to a local SStudioBot/UnTread sqlite file\n");
  process.exit(2);
}

const db = new DatabaseSync(dbPath, { readOnly: true });
const hasTable = (name) =>
  Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
const tableCols = (name) =>
  new Set(db.prepare(`PRAGMA table_info(${name})`).all().map((c) => String(c.name)));

// 1. Non-personal work matters (uses hub/src/db/v1.sql `last_activity_at` column)
if (hasTable("matters")) {
  const cols = tableCols("matters");
  const activityExpr = cols.has("last_activity_at")
    ? "last_activity_at"
    : cols.has("updated_at")
      ? "updated_at"
      : "opened_at";
  const rows = db
    .prepare(
      `SELECT id, title, status, domain, opened_at, ${activityExpr} AS activity_ts, keys_json
       FROM matters
       WHERE COALESCE(domain, 'work') != 'personal'
       ORDER BY COALESCE(${activityExpr}, opened_at, 0) DESC
       LIMIT 100`,
    )
    .all();

  for (const m of rows) {
    const ts = Number(m.activity_ts || m.opened_at || Date.now());
    const keys = m.keys_json || "[]";
    process.stdout.write(
      JSON.stringify({
        id: `untread:matter:${m.id}`,
        kind: "sdlc_item",
        domain: targetDomain,
        sensitivity: "public_work",
        entity_hint: entityHint,
        title: `[事 #${m.id} ${m.status}] ${m.title || "(未命名)"}`,
        summary: `UnTread Matter · 状态 ${m.status} · 别名 ${keys}`,
        text: `# [事 #${m.id}] ${m.title || "(未命名)"}\n- 状态: ${m.status}\n- 叫法: ${keys}`,
        link: `untread://matter/${m.id}`,
        ts,
        rev: String(m.activity_ts || m.status),
      }) + "\n",
    );
  }
}

// 2. Decided non-personal work approvals (explicitly excludes personal lanes & personal matters)
if (hasTable("approvals")) {
  const hasMatters = hasTable("matters");
  const rows = db
    .prepare(
      `SELECT a.id, a.kind, a.origin_lane, a.title, a.status, a.decided_by, a.decided_at, a.decide_note, a.result, a.matter_id, a.ts
       FROM approvals a
       ${hasMatters ? "LEFT JOIN matters m ON m.id = a.matter_id" : ""}
       WHERE a.status IN ('approved', 'rejected')
         AND COALESCE(a.origin_lane, '') NOT IN ('console:main', 'feishu:dm:owner')
         AND COALESCE(a.origin_lane, '') NOT LIKE 'feishu:dm:%'
         ${hasMatters ? "AND COALESCE(m.domain, 'work') != 'personal'" : ""}
       ORDER BY COALESCE(a.decided_at, a.ts, 0) DESC
       LIMIT 80`,
    )
    .all();

  for (const ap of rows) {
    const ts = Number(ap.decided_at || ap.ts || Date.now());
    const title = String(ap.title || `${ap.kind} #${ap.id}`);
    const note = String(ap.decide_note || ap.result || "").slice(0, 120);
    process.stdout.write(
      JSON.stringify({
        id: `untread:approval:${ap.id}`,
        kind: "sdlc_item",
        domain: targetDomain,
        sensitivity: "public_work",
        entity_hint: entityHint,
        title: `[审批 #${ap.id} ${ap.status}] ${title}`,
        summary: `UnTread Approval (${ap.kind}) · ${ap.status}${ap.decided_by ? ` by ${ap.decided_by}` : ""}${note ? ` · ${note}` : ""}`.slice(
          0,
          140,
        ),
        text: [
          `# [审批 #${ap.id}] ${title}`,
          `- 类型: ${ap.kind} · 状态: ${ap.status}`,
          ap.decided_by ? `- 决定人: ${ap.decided_by}` : "",
          ap.decide_note ? `- 备注: ${ap.decide_note}` : "",
          ap.result ? `- 结果: ${ap.result}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        link: `untread://approval/${ap.id}`,
        ts,
        rev: `${ap.status}:${ap.decided_at || ap.ts || ""}`,
      }) + "\n",
    );
  }
}

db.close();
