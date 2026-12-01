import { createHash } from "node:crypto";
import { basename } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { ClaimStatus } from "./types.ts";

export interface ExtractedClaim {
  claimKey: string;
  domain: string;
  entityId: string | null;
  topic: string;
  text: string;
  status: ClaimStatus;
  supersededBy: string | null;
  sourceArtifact: string;
  docDate: string;
  confidence: number;
}

interface EvolutionRow {
  id: number;
  claim_key: string | null;
  entity_id: string | null;
  domain: string;
  topic: string;
  text: string;
  status: string;
  doc_date: string;
  human_locked: number;
  source_artifact: string;
  uri: string;
  category: string;
}

interface BucketClaim extends EvolutionRow {
  nt: string;
  rank: number;
}

const DATE_RE = /(20\d{2}[-/]\d{2}[-/]\d{2})/;
const COMPACT_DATE_RE = /(?<!\d)(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)/;

const ACTIVE_HEADING_RE =
  /(结论|核心判断|已拍板|拍板|核心原则|铁律|红线|架构决策|技术选型|选型|决定|定稿|核心结论|原则|底线|规范|约束|Design Decisions|Key Decisions|Core Principles|Architecture Decisions)/i;
const REJECTED_HEADING_RE = /(否掉|否决|废止|已弃用|废弃|不做|Rejected|Deprecated|Non-Goals)/i;
const HYPOTHESIS_HEADING_RE = /(未决|待确认|待拍板|开放问题|假设|风险|Open Questions|Pending)/i;

// Strict epistemic quarantine: structural paths or explicit blind-review / other-school / handoff titles ONLY.
const VIEW_PATH_RE = /(?:^|\/)(?:_reference|blind[-_]?review|other[-_]?school|lens[-_]?readings?)(?:\/|$)/i;
const VIEW_TITLE_RE = /(盲审|blind[-_\s]?review|他派对照|他派参考|他派资料隔离区|外部盲评|Context\s+handoff)/i;
const CANONICAL_PRIMARY_RE =
  /(?:^|\/)(?:DESIGN\.md|docs\/design\/[^/]+\.md|PRODUCT-BLUEPRINT\.md|VISUAL-SPEC\.md|UIUX-SPEC\.md|docs\/adr\/[^/]+\.md|ADR-[^/]+\.md|AGENTS\.md|GOVERNANCE\.md)$/i;

const SKIP_DIR_RE =
  /(?:^|\/)(?:evaluation|cold[-_]?clone|entrances[-_]?before|root[-_]?merge|browser_evidence|browser_sandbox|public\/content\/book)(?:\/|$)/i;
const SKIP_CLAIM_FILE_RE =
  /(?:^|\/)(?:assets|inventory|manifest|file[-_]?list|changelog|renumber[-_]v\d+|op|[^/]*索引)\.md$/i;
const SKIP_HANDOFF_RE = /(?:^|\/)[^/]*handoff[^/]*\.md$/i;
const SKIP_LEGACY_DRAFT_RE = /(?:^|\/)DESIGN\.v0\.\d+\.md$/i;
const SKIP_SESSION_PATH_RE = /\/(?:\.claude\/projects|\.codex\/sessions|\.pi\/agent\/sessions)\//;

// Chat, DM, email, and session chatter NEVER auto-mint primary Claims or Views (anti-memory-laundering)
const NON_CLAIM_KINDS = new Set([
  "session_digest",
  "feishu_chat",
  "feishu_dm",
  "feishu_mail",
  "repo_card",
]);
const NON_CLAIM_ARTIFACT_PREFIX_RE = /^art:(?:session:|repo-card:|online:feishu[_:-]?(?:chat|dm|mail|im|msg))/i;

const AUTHORITATIVE_DOC_RE =
  /(?:^|\/)(?:99-appendix|DESIGN|PRODUCT-BLUEPRINT|VISUAL-SPEC|UIUX-SPEC|AGENTS|GOVERNANCE|SCHEMA|ADR-[^/]+)\.md$|(?:^|\/)docs\/(?:design|adr|tech|decisions)\/[^/]+\.md$/i;
const DESIGN_DOC_RE =
  /(?:^|\/)(?:[^/]*(?:design|blueprint|spec|architecture|decision|workbench|governance)[^/]*\.md|SKILL\.md)$|(?:^|\/)kb\/.+\.md$/i;

const TABLE_HEADER_RE =
  /^\|\s*(?:问题|维度|编号|层|阶段|项|文件|路径|目录|模块|名称|字段|参数|指标|日期|版本|状态|类别|类型|序号|#|File|Path|Name|Dir|Directory|Module|Layer|Item|Field|Metric|Date|Status|Key|Column)(?:\s|\||$)/i;

const METADATA_TEXT_RE =
  /^(?:时间|归属实体|路径|会话\s*ID|原始大小|轮次|工作区|更新|所属域|当前分支|远端|顶层结构|技术栈|调研日期|调研类型|内部数据|文档版本|最后更新|创建日期|文件大小|来源|作者|负责人|证据)\s*[：:]/i;
const METADATA_TOPIC_RE =
  /^(?:时间|归属实体|路径|会话\s*ID|原始大小|轮次|工作区|更新|所属域|当前分支|远端|顶层结构|技术栈|调研日期|调研类型|内部数据|文档版本|最后更新|创建日期|文件大小|大小|index|path|file|size|date|status)$/i;

const BYTE_OR_METRIC_RE =
  /^\s*[\d,._+\-]+\s*(?:B|KB|MB|GB|TB|bytes?|tokens?|chars?|行|条|篇|个|页|ms|s|%|元|万元|次|天|周|月)?\s*$/i;
const NUMERIC_RANGE_LIST_RE = /^[\d\s,，、;；.。:：\-—–~·/()（）第章节回页pP]+$/;
const PURE_DATE_RE = /^\s*20\d{2}[-/.]\d{1,2}(?:[-/.]\d{1,2})?(?:[T\s]\d{1,2}:\d{2}(?::\d{2})?)?\s*$/;
const BARE_URL_RE = /^https?:\/\/\S+$/i;
const PATH_START_RE = /^(?:file:\/\/|\/Users\/|~\/|\.\.?\/|[a-zA-Z]:\\)/;
const FILE_EXT_RE =
  /\.(?:md|ts|tsx|js|jsx|mjs|cjs|py|kt|swift|json|yaml|yml|html|htm|pdf|docx|xlsx|pptx|csv|apk|sh|png|jpg|jpeg|svg|go|rs)$/i;
const CHECKBOX_RE = /^\[[ xX\-~]\]\s*/;

const GENERIC_TOPICS = new Set([
  "要点", "结论", "核心结论", "原则", "核心原则", "背景", "目标", "说明", "现状",
  "总结", "摘要", "备注", "参考", "附录", "概述", "简介", "问题", "风险",
  "假设", "待确认", "未决", "开放问题", "优先级", "推荐方案", "预期影响", "资源需求",
  "方向", "决定", "决策", "架构", "设计", "方案", "计划", "下一步", "路线", "范围",
  "关键工作", "核心工作", "待办", "事项", "清单",
  "内容", "前提", "好处", "代价", "条件", "例外", "没选的",
  "summary", "overview", "goal", "goals", "background", "context", "notes", "status",
  "decision", "decisions", "principle", "principles", "conclusion", "todo", "pending",
]);

function makeKey(parts: string[]): string {
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 20);
}

function extractInlineDate(text: string): string | null {
  const m = DATE_RE.exec(text);
  return m?.[1] ? m[1].replace(/\//g, "-") : null;
}

function extractCompactDate(text: string): string | null {
  const m = COMPACT_DATE_RE.exec(text);
  return m?.[1] && m[2] && m[3] ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function detectDocDate(baseName: string, normUri: string, headerText: string, fallbackMs: number): string {
  return (
    extractInlineDate(baseName) ??
    extractInlineDate(headerText) ??
    extractInlineDate(normUri) ??
    extractCompactDate(baseName) ??
    new Date(fallbackMs || Date.now()).toISOString().slice(0, 10)
  );
}

function stripMarkdown(s: string): string {
  return s
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*|__/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function meaningfulLen(s: string): number {
  return stripMarkdown(s).replace(/[\s\p{P}\p{S}]/gu, "").length;
}

function cleanHeadingLabel(raw: string): string {
  return stripMarkdown(raw)
    .replace(/^(?:[一二三四五六七八九十]+[、.]|\d+(?:\.\d+)*\.?|§[^\s]+|[办读参觉改触底进寸附]\d+(?:\.\d+)*)\s*/u, "")
    .replace(/[（(][^）)]*(?:20\d{2}|v0\.\d+|第\s*\d+\s*批)[^）)]*[）)]/g, "")
    .trim()
    .slice(0, 32);
}

function normalizeTopicKey(s: string): string {
  return stripMarkdown(s)
    .toLowerCase()
    .replace(/^untread\s*蓝图\s*·\s*/i, "")
    .replace(/^(?:\d+(?:\.\d+)*\.?\s*|[一二三四五六七八九十]+[、.]\s*)/, "")
    .replace(/[^\u4e00-\u9fffa-z0-9]/g, "");
}

function isGenericTopic(topic: string): boolean {
  const nt = normalizeTopicKey(topic);
  if (!nt || nt.endsWith("要点")) return true;
  if (GENERIC_TOPICS.has(nt)) return true;
  const parts = stripMarkdown(topic)
    .split("/")
    .map((p) => normalizeTopicKey(p))
    .filter(Boolean);
  const first = parts[0];
  if (parts.length === 1 && first && GENERIC_TOPICS.has(first)) return true;
  return false;
}

function looksLikePathTopic(topic: string): boolean {
  const t = stripMarkdown(topic);
  if (!t) return true;
  if (PATH_START_RE.test(t) || BARE_URL_RE.test(t) || /^https?:\/\//i.test(t)) return true;
  if (t.endsWith("/") && /^[a-zA-Z0-9_.\-/]+$/.test(t)) return true;
  if (FILE_EXT_RE.test(t)) return true;
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\//.test(t)) return true;
  return false;
}

function isJunkClaim(topic: string, text: string): boolean {
  const cleanTopic = stripMarkdown(topic);
  const cleanText = stripMarkdown(text);

  if (meaningfulLen(cleanTopic) < 2) return true;
  if (meaningfulLen(cleanText) < 12) return true;
  if (/(?:·\s*)?要点\s*$/.test(cleanTopic)) return true;
  if (METADATA_TOPIC_RE.test(cleanTopic)) return true;
  if (METADATA_TEXT_RE.test(cleanText)) return true;
  if (looksLikePathTopic(cleanTopic)) return true;

  if (BYTE_OR_METRIC_RE.test(cleanText)) return true;
  if (NUMERIC_RANGE_LIST_RE.test(cleanText)) return true;
  if (cleanText.replace(/[^a-zA-Z\u4e00-\u9fff]/g, "").length < 6) return true;
  if (PURE_DATE_RE.test(cleanText)) return true;
  if (BARE_URL_RE.test(cleanText)) return true;
  if (PATH_START_RE.test(cleanText)) return true;
  if (/^[\w./-]+$/.test(cleanText) && FILE_EXT_RE.test(cleanText)) return true;

  // Reject operational VPS/network IP notes that leak raw host IPs into claims
  const combined = `${cleanTopic} ${cleanText}`;
  if (
    /\b\d{1,3}(?:\.\d{1,3}){3}\b/.test(combined) &&
    /(?:vps|丢包|中转|入口|线路|家宽|宽带|电信|联通|移动|hysteria|bbr|ssh|节点|端口)/i.test(combined)
  ) {
    return true;
  }

  if (/[：:]\s*$/.test(cleanText) && meaningfulLen(cleanText) < 28) return true;
  if (/^\(?[\w./-]+\.(?:ts|tsx|js|jsx|py|kt|swift|md)\)?[：:]?\s*$/i.test(cleanText)) return true;

  return false;
}

function extractLeadClause(cleanBody: string): string {
  const first = (cleanBody.split(/[，。；、！？：:—–\n]/)[0] ?? "").replace(/[，。；、！？：:—–\s]+$/g, "").trim();
  if (meaningfulLen(first) >= 4 && first.length <= 28) return first;
  return cleanBody.slice(0, 24).replace(/[，。；、！？：:—–\s]+$/g, "").trim();
}

function deriveBulletTopicAndText(
  rawBody: string,
  currentHeading: string,
  usedTopics: Set<string>,
): { topic: string; text: string; confidence: number } | null {
  const body = rawBody.trim();
  if (CHECKBOX_RE.test(body)) return null;

  let topic = "";
  let text = "";
  let confidence = 0.78;

  const boldMatch = /^\*\*([^*]{2,64})\*\*(?:[（(][^）)]{1,24}[）)])?\s*[：:—–-]\s*(.+)$/.exec(body);
  if (boldMatch?.[1] && boldMatch[2]) {
    const lead = stripMarkdown(boldMatch[1]);
    text = stripMarkdown(boldMatch[2]);
    topic = isGenericTopic(lead) && currentHeading ? `${currentHeading} / ${lead}` : lead;
    confidence = 0.88;
  } else {
    const colonMatch = /^([^：:\n]{2,36})[：:]\s*(.+)$/.exec(body);
    if (
      colonMatch?.[1] &&
      colonMatch[2] &&
      !/https?/i.test(colonMatch[1]) &&
      !looksLikePathTopic(colonMatch[1]) &&
      meaningfulLen(colonMatch[1]) >= 2 &&
      meaningfulLen(colonMatch[2]) >= 12
    ) {
      const lead = stripMarkdown(colonMatch[1]);
      text = stripMarkdown(colonMatch[2]);
      topic = isGenericTopic(lead) && currentHeading ? `${currentHeading} / ${lead}` : lead;
      confidence = 0.84;
    } else {
      text = stripMarkdown(body);
      const clause = extractLeadClause(text);
      topic = currentHeading ? `${currentHeading} / ${clause}` : clause;
      confidence = 0.74;
    }
  }

  topic = topic.slice(0, 80).trim();
  text = text.slice(0, 260).trim();
  if (!topic || !text) return null;

  const topicNorm = normalizeTopicKey(topic);
  if (usedTopics.has(topicNorm)) {
    const altClause = extractLeadClause(text);
    const candidate = `${topic.slice(0, 46)} · ${altClause.slice(0, 24)}`;
    const candNorm = normalizeTopicKey(candidate);
    if (usedTopics.has(candNorm)) return null;
    topic = candidate;
    usedTopics.add(candNorm);
  } else {
    usedTopics.add(topicNorm);
  }

  return { topic, text, confidence };
}

/**
 * General corpus-wide Claim & View extractor.
 * Respects strict epistemic isolation: only structural reference/blind-review/lens paths
 * or explicit blind-review/other-school/context-handoff titles go to Views.
 */
export function extractClaimsAndViewsFromDoc(o: {
  artifactId: string;
  domain: string;
  entityId: string | null;
  title: string;
  uri: string;
  mtime: number;
  category: string;
  kind?: string;
  text: string;
}): { claims: ExtractedClaim[]; views: { viewKey: string; observer: string; topic: string; text: string }[] } {
  const claims: ExtractedClaim[] = [];
  const views: { viewKey: string; observer: string; topic: string; text: string }[] = [];
  if (!o.text) return { claims, views };

  // Never extract Claims or Views from archive, external reference repos, session digests, or chat/DM/mail streams
  if (o.category === "archive" || o.domain === "archive:legacy" || o.domain === "ref:external") {
    return { claims, views };
  }
  const normUri = o.uri.replace(/\\/g, "/");
  if (
    (o.kind && NON_CLAIM_KINDS.has(o.kind)) ||
    NON_CLAIM_ARTIFACT_PREFIX_RE.test(o.artifactId) ||
    SKIP_SESSION_PATH_RE.test(normUri)
  ) {
    return { claims, views };
  }
  if (SKIP_DIR_RE.test(normUri)) return { claims, views };

  const baseName = basename(normUri);
  const titleAndFile = `${o.title} ${baseName}`;

  const isStructuralView = VIEW_PATH_RE.test(normUri);
  const isCanonicalPrimary = CANONICAL_PRIMARY_RE.test(normUri);
  const isExplicitViewTitle = !isCanonicalPrimary && VIEW_TITLE_RE.test(titleAndFile);

  if (isStructuralView || isExplicitViewTitle) {
    const observer =
      /(?:^|\/)(?:_reference|other[-_]?school)(?:\/|$)/i.test(normUri) ||
      /(他派对照|他派参考|他派资料隔离区)/.test(titleAndFile)
        ? "他派参考（非主线 KB）"
        : /(?:^|\/)blind[-_]?review(?:\/|$)/i.test(normUri) ||
            /(盲审|blind[-_\s]?review|外部盲评)/i.test(titleAndFile)
          ? "AI 独立盲审视角"
          : /(?:^|\/)lens[-_]?readings?(?:\/|$)/i.test(normUri)
            ? "镜头参照视角（Lens）"
            : "框架接续摘要";

    const snippet = stripMarkdown(
      o.text.replace(/^---\n[\s\S]*?\n---\n?/, "").replace(/^#{1,6}\s+/gm, ""),
    ).slice(0, 260);
    if (meaningfulLen(snippet) >= 8) {
      views.push({
        viewKey: makeKey(["view", o.artifactId]),
        observer,
        topic: stripMarkdown(o.title).slice(0, 100) || baseName,
        text: snippet,
      });
    }
    return { claims, views };
  }

  if (o.kind && !["markdown", "ai_artifact", "txt"].includes(o.kind)) return { claims, views };
  if (!o.kind && /\.(?:pdf|docx|xlsx|pptx|csv|html|htm)$/i.test(normUri)) return { claims, views };
  if (
    SKIP_CLAIM_FILE_RE.test(normUri) ||
    SKIP_HANDOFF_RE.test(normUri) ||
    SKIP_LEGACY_DRAFT_RE.test(normUri) ||
    /(?:交接文档|会话日志)/.test(o.title)
  ) {
    return { claims, views };
  }

  const isAuthoritative = AUTHORITATIVE_DOC_RE.test(normUri);
  const highSignal =
    isAuthoritative ||
    DESIGN_DOC_RE.test(normUri) ||
    o.category === "wiki_note" ||
    o.category === "research_writing" ||
    o.category === "ai_output";
  if (!highSignal) return { claims, views };

  const docDate = detectDocDate(baseName, normUri, o.text.slice(0, 400), o.mtime);
  let mode: ClaimStatus | null = null;
  let currentHeading = "";
  let inCodeFence = false;
  const maxPerDoc = normUri.endsWith("99-appendix.md") ? 50 : isAuthoritative ? 16 : 8;
  const usedTopics = new Set<string>();

  for (const rawLine of o.text.split("\n")) {
    if (claims.length >= maxPerDoc) break;
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("```")) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    if (/^#{1,4}\s+/.test(line)) {
      const h = line.replace(/^#+\s*/, "");
      currentHeading = cleanHeadingLabel(h);
      if (REJECTED_HEADING_RE.test(h)) mode = "rejected";
      else if (HYPOTHESIS_HEADING_RE.test(h)) mode = "hypothesis";
      else if (ACTIVE_HEADING_RE.test(h)) mode = "active";
      else mode = null;
      continue;
    }

    if (mode && line.startsWith("|") && !/^\|[\s:-]+\|/.test(line) && !TABLE_HEADER_RE.test(line)) {
      const cols = line
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((c) => stripMarkdown(c));
      const c0 = cols[0];
      const c1 = cols[1];
      const c2 = cols[2];
      if (c0 !== undefined && c1 !== undefined) {
        const isIdFirstCol =
          c2 !== undefined &&
          /^(?:#?\d{1,3}|[A-Z]{1,4}[-_]?\d{1,3})$/i.test(c0) &&
          meaningfulLen(c1) >= 2;
        const rawTopic = (isIdFirstCol ? `${c0} ${c1}` : c0).slice(0, 80);
        const text = (isIdFirstCol && c2 !== undefined ? c2 : c1).slice(0, 260);
        const topic = isGenericTopic(rawTopic) && currentHeading ? `${currentHeading} / ${rawTopic}` : rawTopic;
        if (!isJunkClaim(topic, text)) {
          const tn = normalizeTopicKey(topic);
          if (!usedTopics.has(tn)) {
            usedTopics.add(tn);
            const lineDate = extractInlineDate(text);
            claims.push({
              claimKey: makeKey([o.artifactId, mode, topic]),
              domain: o.domain,
              entityId: o.entityId,
              topic,
              text,
              status: mode,
              supersededBy: mode === "rejected" ? "见现行方案" : null,
              sourceArtifact: o.artifactId,
              docDate: lineDate ?? docDate,
              confidence: isAuthoritative ? 0.92 : 0.86,
            });
          }
        }
      }
      continue;
    }

    if (mode && /^[-*]\s+/.test(line)) {
      const body = line.replace(/^[-*]\s+/, "").trim();
      if (body.length < 14 || body.length > 360 || CHECKBOX_RE.test(body)) continue;

      if (mode === "rejected" && body.includes("→")) {
        const parts = body.split("→", 2);
        const rawTopic = parts[0] ?? "";
        const rawReason = parts[1] ?? "";
        const topic = stripMarkdown(rawTopic).slice(0, 80);
        const text = stripMarkdown(rawReason).slice(0, 260);
        if (!isJunkClaim(topic, text)) {
          const tn = normalizeTopicKey(topic);
          if (!usedTopics.has(tn)) {
            usedTopics.add(tn);
            claims.push({
              claimKey: makeKey([o.artifactId, "rejected", topic.slice(0, 60)]),
              domain: o.domain,
              entityId: o.entityId,
              topic,
              text,
              status: "rejected",
              supersededBy: "见现行方案",
              sourceArtifact: o.artifactId,
              docDate: extractInlineDate(body) ?? docDate,
              confidence: 0.92,
            });
          }
        }
        continue;
      }

      const derived = deriveBulletTopicAndText(body, currentHeading, usedTopics);
      if (derived && !isJunkClaim(derived.topic, derived.text)) {
        claims.push({
          claimKey: makeKey([o.artifactId, mode, derived.topic, derived.text.slice(0, 40)]),
          domain: o.domain,
          entityId: o.entityId,
          topic: derived.topic,
          text: derived.text,
          status: mode,
          supersededBy: null,
          sourceArtifact: o.artifactId,
          docDate: extractInlineDate(body) ?? docDate,
          confidence: derived.confidence,
        });
      }
    }
  }
  return { claims, views };
}

function authorityRank(uri: string, category: string): number {
  const norm = uri.replace(/\\/g, "/");
  if (AUTHORITATIVE_DOC_RE.test(norm)) return 3;
  if (category === "wiki_note" || DESIGN_DOC_RE.test(norm)) return 2;
  return 1;
}

const STRONG_NEG_RE =
  /(不做|不用|禁止|严禁|绝不|否决|废止|废弃|弃用|放弃|去掉|取消|不得|不支持|不采用|不再|never|forbid|prohibit|deprecated|do not|don't|no longer)/i;
const STRONG_POS_RE =
  /(采用|选用|必须|强制|默认开启|启用|保留|统一使用|改用|确定用|走官方接口|需要|支持|must|shall|always|adopt|require)/i;
const NEGATED_TARGET_RE =
  /(?:不做|不用|禁止|严禁|否决|放弃|去掉|取消|废止|不支持|不采用|不再)[\s「『“"‘'`]*([\u4e00-\u9fffa-zA-Z0-9_-]{2,10})/gi;

function extractNegatedTargets(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(NEGATED_TARGET_RE)) {
    const term = (m[1] ?? "").toLowerCase().trim();
    if (term.length >= 2) out.push(term);
  }
  return out;
}

function affirmsTerm(text: string, term: string): boolean {
  const low = text.toLowerCase();
  const idx = low.indexOf(term);
  if (idx < 0) return false;
  const before = low.slice(Math.max(0, idx - 8), idx);
  return !/(?:不|非|禁|否|无|别|免|取消|放弃|去掉|废|no|not|never)/.test(before);
}

function hasClearStanceConflict(textA: string, textB: string, specificTopicLen: number): boolean {
  const a = stripMarkdown(textA);
  const b = stripMarkdown(textB);
  if (!a || !b || a === b) return false;

  for (const term of extractNegatedTargets(a)) {
    if (affirmsTerm(b, term)) return true;
  }
  for (const term of extractNegatedTargets(b)) {
    if (affirmsTerm(a, term)) return true;
  }

  const negA = STRONG_NEG_RE.test(a);
  const posA = STRONG_POS_RE.test(a);
  const negB = STRONG_NEG_RE.test(b);
  const posB = STRONG_POS_RE.test(b);
  if (specificTopicLen >= 4) {
    if (negA && !posA && posB && !negB) return true;
    if (negB && !posB && posA && !negA) return true;
  }

  return false;
}

export function runTemporalClaimEvolution(db: DatabaseSync): { superseded: number; disputed: number } {
  db.exec(`
    DELETE FROM claims
    WHERE human_locked = 0
      AND source_artifact IS NOT NULL
      AND (
        source_artifact NOT IN (SELECT id FROM artifacts)
        OR source_artifact IN (
          SELECT id FROM artifacts
          WHERE domain IN ('archive:legacy', 'ref:external')
             OR category = 'archive'
             OR kind IN ('session_digest', 'feishu_chat', 'feishu_dm', 'feishu_mail', 'repo_card')
        )
      );
    DELETE FROM views
    WHERE source_artifact IS NOT NULL
      AND (
        (source_artifact NOT LIKE 'art:online:%' AND source_artifact NOT IN (SELECT id FROM artifacts))
        OR source_artifact IN (
          SELECT id FROM artifacts
          WHERE domain IN ('archive:legacy', 'ref:external')
             OR category = 'archive'
             OR kind IN ('session_digest', 'feishu_chat', 'feishu_dm', 'feishu_mail', 'repo_card')
        )
      );
  `);

  db.exec(`
    UPDATE claims
    SET status = 'active', superseded_by = NULL
    WHERE human_locked = 0
      AND status IN ('superseded', 'disputed')
      AND (superseded_by LIKE 'claim#%' OR superseded_by LIKE '与 claim#%');
  `);

  const rows = db
    .prepare(`
      SELECT c.id, c.claim_key, c.entity_id, c.domain, c.topic, c.text, c.status,
             c.doc_date, c.human_locked, c.source_artifact,
             COALESCE(a.uri, '') AS uri, COALESCE(a.category, '') AS category
      FROM claims c
      LEFT JOIN artifacts a ON a.id = c.source_artifact
      WHERE c.status = 'active'
        AND c.source_artifact IS NOT NULL
        AND c.source_artifact != ''
      ORDER BY c.doc_date ASC, c.id ASC
    `)
    .all() as unknown as EvolutionRow[];

  const byBucket = new Map<string, BucketClaim[]>();

  for (const r of rows) {
    const rawTopic = String(r.topic || "");
    if (isGenericTopic(rawTopic)) continue;
    const nt = normalizeTopicKey(rawTopic);
    const hasCjk = /[\u4e00-\u9fff]/.test(nt);
    if (nt.length < (hasCjk ? 3 : 4)) continue;
    const key = `${r.entity_id || r.domain}::${nt}`;
    const arr = byBucket.get(key) ?? [];
    arr.push({ ...r, nt, rank: authorityRank(String(r.uri || ""), String(r.category || "")) });
    byBucket.set(key, arr);
  }

  let superseded = 0;
  let disputed = 0;
  const upd = db.prepare("UPDATE claims SET status = ?, superseded_by = ? WHERE id = ? AND human_locked = 0");
  const validDate = (d: string) => /^20\d{2}-\d{2}-\d{2}$/.test(d);

  for (const arr of byBucket.values()) {
    const distinctSources = new Set(arr.map((x) => String(x.source_artifact)));
    if (distinctSources.size < 2) continue;

    const byArtifact = new Map<string, BucketClaim>();
    for (const r of arr) {
      const sa = String(r.source_artifact);
      const prev = byArtifact.get(sa);
      if (!prev || r.doc_date > prev.doc_date || (r.doc_date === prev.doc_date && r.id > prev.id)) {
        byArtifact.set(sa, r);
      }
    }
    const reps = [...byArtifact.values()].sort((a, b) => {
      if (a.doc_date !== b.doc_date) return a.doc_date < b.doc_date ? -1 : 1;
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.id - b.id;
    });

    const newest = reps[reps.length - 1];
    if (!newest) continue;
    for (let i = 0; i < reps.length - 1; i++) {
      const older = reps[i];
      if (!older) continue;
      if (older.source_artifact === newest.source_artifact) continue;
      if (Number(older.human_locked) === 1) continue;

      const normOlder = stripMarkdown(String(older.text));
      const normNewest = stripMarkdown(String(newest.text));
      if (!normOlder || !normNewest || normOlder === normNewest) continue;
      if (normNewest.includes(normOlder) || normOlder.includes(normNewest)) continue;

      if (
        validDate(String(older.doc_date)) &&
        validDate(String(newest.doc_date)) &&
        newest.doc_date > older.doc_date &&
        newest.rank >= older.rank
      ) {
        upd.run("superseded", `claim#${newest.id} (${newest.doc_date})`, older.id);
        superseded++;
      } else if (hasClearStanceConflict(normOlder, normNewest, String(older.nt).length)) {
        upd.run("disputed", `与 claim#${newest.id} 存在立场分歧`, older.id);
        disputed++;
      }
    }
  }

  return { superseded, disputed };
}
