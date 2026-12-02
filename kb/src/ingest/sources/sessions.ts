// Source: multi-agent session logs (Antigravity summary DB, claude / codex / pi JSONL) distilled into digests + events.
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expandHome } from "../../config.ts";
import { domainDefaultSensitivity } from "../../db.ts";
import type { IngestContext } from "../context.ts";
import { parseSessionJsonl } from "../parse-session.ts";
import type { SessionRouter } from "../routing.ts";
import { DECISION_CUE_RE, HANDOFF_RE, walkFiles } from "../util.ts";
import { upsertArtifactFull } from "../writer.ts";

export function ingestSessions(ctx: IngestContext, matchSessionRoute: SessionRouter): void {
  const { cfg, opts, runId, existingById, n } = ctx;
  const { isExcluded } = ctx.routing;
  const { insertEvent, touchSeen } = ctx.st;
  // 8. Multi-Agent Session Logs
  const cutoffMs = Date.now() - cfg.sessionLookbackDays * 86400_000;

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
            n.incrementalSkipped++;
          } else {
            upsertArtifactFull(ctx, {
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
        n.subagentsDropped++;
        continue;
      }
      n.sessionRawBytes += st.size;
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
        n.incrementalSkipped++;
        continue;
      }

      const { userTurns, asstTurns, projHint } = parseSessionJsonl(src.kind, readFileSync(fp, "utf8"), parentName, isExcluded);

      const firstIntent = userTurns[0];
      if (!firstIntent) continue;
      const isHandoff = HANDOFF_RE.test(firstIntent);
      if (isHandoff) n.handoffsTagged++;
      const { domain, entityId, isWorktree } = matchSessionRoute(projHint, firstIntent);
      if (isWorktree) n.worktreesMerged++;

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

      n.sessionDistilledBytes += Buffer.byteLength(digestText);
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
        upsertArtifactFull(ctx, {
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
}
