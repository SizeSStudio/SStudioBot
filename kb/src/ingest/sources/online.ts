// Source: online channel plugins (child processes emitting JSONL items); with skipOnline their artifacts are only kept alive.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolvePluginScriptPath } from "../../config.ts";
import type { ArtifactKind } from "../../types.ts";
import { beginTx, commitTx, type IngestContext } from "../context.ts";
import { parsePluginSensitivity } from "../util.ts";
import { recordPerson, upsertArtifactFull } from "../writer.ts";

export function ingestOnlineSources(ctx: IngestContext): void {
  const { db, cfg, opts, rootDir, runId, onlineStatuses, n } = ctx;
  const { defaultWorkDomain } = ctx.routing;
  const { upsertView, insertEvent } = ctx.st;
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
      commitTx(ctx);
      const res = spawnSync(process.execPath, [scriptAbs], {
        encoding: "utf8",
        timeout: src.timeoutMs ?? 28_000,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, UNTREAD_SOURCE_ARGS: JSON.stringify(src.args ?? {}) },
      });
      beginTx(ctx);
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
        n.onlineSourcesIndexed++;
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
          for (const person of it.people) recordPerson(ctx, String(person), dom, `online:${src.id}`, aid);
        }
        const rawBody = String(it.text || it.summary || it.title);
        upsertArtifactFull(ctx, {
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
}
