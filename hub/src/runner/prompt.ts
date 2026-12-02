// The system prompt (03 runner 「提示词」, R7): promptFiles() loads the agent-home files with their own limits; a file
// over its limit is cut and the prompt says so, never silently. VOICE.md and self/practice.md load only in a round I
// typed myself; self/practice.md not even then in a shared place (workbench, admin chat; turn.ts seesPersonal,
// §读5.1). Others' conversations and dream never get VOICE.md (§寸7); the seed ships its default. The assembly order is decided here, in systemPrompt(), and nowhere else. Recall snippets and
// "memory changed" notes go into the user message, not here.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { KbCapability } from "../../../protocol/node/kb.ts";
import { peopleConf, sourcesConf } from "../config/load.ts";
import type { Db, Row } from "../db/db.ts";
import { ACT_LABEL, groupsReviewSummary } from "../channels/feishu/observer.ts";
import { seesPersonal, type Col, type TurnContext } from "../turn.ts";

export const LIMITS: Record<string, number> = {
  "AGENTS.md": 12_000, "SOUL.md": 6_000, "USER.md": 4_000, "MEMORY.md": 4_000, "VOICE.md": 3_000, "self/practice.md": 3_000,
};
const TYPED_ONLY = new Set(["VOICE.md", "self/practice.md"]);
const PERSONAL = new Set(["self/practice.md"]);

export interface PromptFile { name: string; text: string; total: number; cut: boolean }

/** `lane` given: personal files stay out unless the lane may see personal content whole. */
export function promptFiles(agentHome: string, col: Col, lane?: string): PromptFile[] {
  const out: PromptFile[] = [];
  for (const [name, max] of Object.entries(LIMITS)) {
    if (TYPED_ONLY.has(name) && col !== "typed") continue;
    if (PERSONAL.has(name) && lane !== undefined && !seesPersonal(lane)) continue;
    const f = join(agentHome, name);
    if (!existsSync(f)) continue;
    const full = readFileSync(f, "utf8");
    out.push({ name, text: full.slice(0, max), total: full.length, cut: full.length > max });
  }
  return out;
}

/** How the prompt names me: the name in people.yaml, else 「TA」. Never a title. */
export const ownerName = () => peopleConf().owner?.name?.trim() || "TA";

/**
 * Compact 4-6 line live inventory of connected sources, Feishu observer, and ut-kb status
 * injected into non-`others` runs so the main agent never hallucinates blindness.
 * Strictly zero secrets; obeys §读5.1 domain isolation.
 */
export function liveSourcesSection(db: Db, col: Col, lane?: string): string | undefined {
  if (col === "others") return undefined;
  const workOnly = col === "system" || (lane !== undefined && !seesPersonal(lane));
  const since = Date.now() - 7 * 86400_000;

  let enabledSources: { id: string; kind: string }[] = [];
  try { enabledSources = sourcesConf().sources.filter((s) => s.enabled !== false).map((s) => ({ id: s.id, kind: s.kind })); } catch { /* no sources.yaml */ }

  const srcSummary = enabledSources.length
    ? enabledSources.map((s) => {
        const raw = db.kvGet(`source.${s.id}.last`);
        if (!raw) return `${s.id}（待首次拉取）`;
        try {
          const l = JSON.parse(raw) as { ok?: boolean; n?: number };
          return l.ok ? `${s.id}（正常，最近 ${l.n ?? 0} 条）` : `${s.id}（上次失败）`;
        } catch { return s.id; }
      }).join("、")
    : "暂无已启用外部信息源";

  const evCount = Number(db.one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM events WHERE ts >= ?${workOnly ? " AND domain = 'work'" : ""}`,
    since,
  )?.n ?? 0);

  const g = groupsReviewSummary(db);
  const feishuLine = g.reviewed
    ? `飞书群观察：监听中（默认 ${ACT_LABEL[g.default_act]}，已同步 ${g.total} 个群，敏感词关闭 ${g.disabled} 个）`
    : `飞书群观察：待用户确认开启（已发现 ${g.total} 个群）`;

  let kbLine = "ut-kb 联邦知识库：当前离线（可回落 memory_search / memory_read）";
  try {
    const nodes = db.all<Row>(
      `SELECT n.device_id, n.status, n.extra_json, d.name AS device_name
       FROM nodes n LEFT JOIN devices d ON d.id = n.device_id
       ORDER BY CASE WHEN n.device_id = 'local' THEN 0 ELSE 1 END, n.status_at DESC`,
    );
    for (const r of nodes) {
      if (String(r.status) !== "online" || !r.extra_json) continue;
      const extra = JSON.parse(String(r.extra_json)) as { kb?: unknown };
      const parsed = KbCapability.safeParse(extra?.kb);
      if (parsed.success && parsed.data.ready) {
        const kb = parsed.data;
        const name = String(r.device_id) === "local" ? "本机节点" : String(r.device_name ?? String(r.device_id).slice(0, 8));
        kbLine = `ut-kb 联邦知识库：在线（${name}，${kb.artifacts} 原件 / ${kb.entities} 实体 / ${kb.claims} 主张），可直接调 kb_overview / kb_recent / kb_timeline / kb_search`;
        break;
      }
    }
  } catch { /* ignore */ }

  return [
    "# 当前已接通的来源与知识库",
    `- 信息源：${srcSummary}；近 7 天已入库抓取事件 ${evCount} 条（含 fyi / seen${workOnly ? "，仅 work 域" : ""}）。`,
    `- ${feishuLine}。`,
    `- ${kbLine}。`,
    `- 核实规则：被问到邮件、飞书动态、项目进展或知识库资料时，先调用 events_query、timeline_query 或 kb_recent / kb_search 核实，不要凭记忆断言看不到。`,
  ].join("\n");
}

export function systemPrompt(o: { files: PromptFile[]; turn: TurnContext; src: string; col: Col; now?: Date; lane?: string; matter?: string; learned?: string; sources?: string }): string {
  const get = (n: string) => {
    const f = o.files.find((x) => x.name === n);
    if (!f) return undefined;
    return f.cut ? `${f.text}\n\n（${n} 超了上限，只载入了前 ${f.text.length} / 共 ${f.total} 字；要看全文用 memory_read。）` : f.text;
  };
  const who = ownerName();
  const mine = o.col === "typed";
  const parts = [
    get("AGENTS.md"),
    get("SOUL.md"),
    get("USER.md") && `# 关于 ${who}（USER.md）\n${get("USER.md")}`,
    get("MEMORY.md") && `# 长期要点索引（MEMORY.md，细节用 memory_read 按需读）\n${get("MEMORY.md")}`,
    mine && get("VOICE.md") && `# 说话的方式（VOICE.md）\n${get("VOICE.md")}`,
    mine && get("self/practice.md") && `# 本月在修的（self/practice.md）\n${get("self/practice.md")}`,
    o.matter,
    o.learned,
    o.sources,
    [
      "# 这一轮",
      `- 来源：${o.src}（渠道 ${o.turn.channel}，${o.turn.surface}）。${mine ? `是 ${who} 亲手发的。` : o.col === "system" ? "不是人打的字，是定时任务、审批、任务或系统事件，按内容处理，必要时告诉 " + who + "。" : `这是别人的对话，不是 ${who} 本人。`}`,
      ...(mine && o.lane !== undefined && !seesPersonal(o.lane)
        ? [`- 这里是共享的地方（工作台、管理群），不是私聊也不是客户端：生活、self/、身体记录、命盘最多提一两句，不整段讲。`] : []),
      `- 你的最终回答会自动发回来源；只有要先说一句再干活、或者要分几条发时才用 reply。`,
      `- 每条消息前的 [时:分] 是发送时间，几条连发的合在一起回一次。`,
      `- 以 ${who} 的名义发给别人的，一律用 send：先进审批卡片，批了才原样发出。`,
      `- 现在是 ${(o.now ?? new Date()).toISOString()}。`,
    ].join("\n"),
  ];
  return parts.filter(Boolean).join("\n\n");
}
