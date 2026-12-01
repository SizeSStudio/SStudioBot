#!/usr/bin/env node
/**
 * Read-only Feishu / Lark Online Source Plugin (standard NDJSON contract).
 * Fetches ONLY read-only data via local `lark-cli --as user`:
 *   1. Wiki spaces (metadata pointers)
 *   2. Recently edited & opened cloud docs (metadata + search snippets)
 *   3. Active group chats (`feishu_chat`, chronological digest of recent messages)
 *   4. Active human P2P DMs (`feishu_dm`, MANDATORY `sensitivity: "private_self"`)
 *   5. Recent emails (`feishu_mail`, clean plain-text body excerpts + attachment names)
 * Never writes/sends/modifies anything in Feishu, never logs secrets, and filters OTP/HR/secret noise.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const defaultLarkBin = join(homedir(), ".local", "bin", "lark-cli");
const LARK_BIN = process.env.LARK_CLI_BIN || (existsSync(defaultLarkBin) ? defaultLarkBin : "lark-cli");

const argsJson = (() => {
  try {
    return process.env.UNTREAD_SOURCE_ARGS ? JSON.parse(process.env.UNTREAD_SOURCE_ARGS) : {};
  } catch {
    return {};
  }
})();

const DEFAULT_DOMAIN = String(argsJson.defaultDomain || "work:main");
const DEFAULT_ENTITY = argsJson.defaultEntity ? String(argsJson.defaultEntity) : null;
const WIKI_BASE_URL = String(argsJson.wikiBaseUrl || "").replace(/\/+$/, "");
const ENTITY_RULES = Array.isArray(argsJson.entityRules)
  ? argsJson.entityRules
      .map((r) => {
        try {
          return {
            re: new RegExp(String(r.pattern || ""), "i"),
            domain: r.domain ? String(r.domain) : null,
            entityId: r.entityId ? String(r.entityId) : null,
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
  : [];

const CHAT_LIMIT = Math.max(1, Math.min(Number(argsJson.chatLimit ?? 25), 60));
const DM_LIMIT = Math.max(1, Math.min(Number(argsJson.dmLimit ?? 20), 50));
const MSG_PER_CHAT = Math.max(5, Math.min(Number(argsJson.msgPerChat ?? 25), 50));
const LOOKBACK_DAYS = Math.max(1, Math.min(Number(argsJson.lookbackDays ?? 14), 60));
const MAIL_LIMIT = Math.max(5, Math.min(Number(argsJson.mailLimit ?? 35), 80));
const EXCLUDE_CHAT_IDS = new Set((argsJson.excludeChatIds ?? []).map((x) => String(x).trim()).filter(Boolean));
const EXCLUDE_CHAT_NAMES = (argsJson.excludeChatNames ?? []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
const EXCLUDE_MAIL_SUBJECT_PATTERNS = (argsJson.excludeMailSubjectPatterns ?? [])
  .map((x) => String(x).trim().toLowerCase())
  .filter(Boolean);
const EXCLUDE_MAIL_SENDER_PATTERNS = (argsJson.excludeMailSenderPatterns ?? [])
  .map((x) => String(x).trim().toLowerCase())
  .filter(Boolean);
const CONCURRENCY = 6;

const SENSITIVE_RE = /(薪资|工资|花名册|考核明细|银行流水|信用卡账单|电子账单|密码|口令|个人简历|身份证|护照|薪资条|工资单)/i;
const MAIL_NOISE_RE =
  /(验证码|校验码|动态码|安全码|一次性密码|登录验证|verification\s*code|verify\s*your\s*(email|account|login)|one[- ]time\s*(code|password)|two[- ]factor|\b2fa\b|\botp\b|reset\s*(your\s*)?password|password\s*reset|重置密码|修改密码|登录确认|登录提醒|sign[- ]in\s*attempt|bank\s*statement|信用卡账单|电子账单|对账单)/i;
const BODY_OTP_OR_SECRET_RE =
  /(?:(?:验证码|校验码|动态口令|安全码|verification\s*code|one[- ]time\s*(?:code|password)|\botp\b)[^\n]{0,36}\b\d{4,8}\b|BEGIN\s+(?:RSA|OPENSSH|EC|PRIVATE)\s+KEY|\b(?:sk-[a-zA-Z0-9_-]{20,}|ghp_[a-zA-Z0-9]{20,}|xox[baprs]-[a-zA-Z0-9-]{16,})\b|(?:密码|口令|password|passwd|pwd)\s*[:：=]\s*\S{4,})/i;
const PASSWORD_PROMPT_RE = /(?:用户密码|登录密码|密码[是么吗呢]|口令[是么吗呢]|password|passwd|账号密码|账密)/i;
const CREDENTIAL_REPLY_RE =
  /^(?:[A-Za-z0-9._-]{2,28}\s*[,/:\s]\s*)?(?=.*[A-Za-z])(?=.*[\d!@#$%^&*._-])[A-Za-z0-9!@#$%^&*._-]{6,48}$/;

const BOT_OR_SYSTEM_EXACT_RE =
  /^(?:审批|通知|系统|系统管理员|飞书|机器人|助手|助理|管理员|客服|运维|文档助手|云文档|日程|日历助手|邮箱助手|妙搭助手|任务|假勤|ehr|qclaw|bot|assistant|system|admin|noreply|donotreply|unknown)$/i;
const BOT_OR_SYSTEM_PART_RE =
  /(?:机器人|助手|助理|通知|审批|系统|飞书|qclaw|\[bot\]|\bbot\b|noreply|no-reply|donotreply|daemon|webhook|service\s*account|团队$|小组$|中心$|部门$|项目$|邮箱$|官方$|team$|support$|^ou_[a-f0-9]+$)/i;

function stripTags(s) {
  return String(s ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

function isRealPerson(raw, email = "") {
  const s = stripTags(raw);
  if (s.length < 2 || s.length > 40) return false;
  if (/@/.test(s)) return false;
  if (BOT_OR_SYSTEM_EXACT_RE.test(s) || BOT_OR_SYSTEM_PART_RE.test(s)) return false;
  if (email && /(?:noreply|no-reply|donotreply|mailer-daemon|notification|system@|bot@|admin@|support@)/i.test(email)) {
    return false;
  }
  return true;
}

function isChatMuted(chat) {
  const cid = String(chat.chat_id || "");
  if (EXCLUDE_CHAT_IDS.has(cid)) return true;
  const lowName = String(chat.name || "").trim().toLowerCase();
  if (lowName && EXCLUDE_CHAT_NAMES.some((pat) => lowName === pat || lowName.includes(pat))) return true;
  return false;
}

function isMailMuted(subject, fromRaw, fromAddr = "") {
  const lowSubj = String(subject || "").toLowerCase();
  if (lowSubj && EXCLUDE_MAIL_SUBJECT_PATTERNS.some((pat) => lowSubj.includes(pat))) return true;
  const lowFrom = `${fromRaw || ""} ${fromAddr || ""}`.toLowerCase();
  if (lowFrom.trim() && EXCLUDE_MAIL_SENDER_PATTERNS.some((pat) => lowFrom.includes(pat))) return true;
  return false;
}

function inferDomain(text) {
  const s = String(text || "");
  for (const rule of ENTITY_RULES) {
    if (rule.domain && rule.re.test(s)) return rule.domain;
  }
  return /untread|sstudiobot|\bsbot\b/i.test(s) ? "work:untread" : DEFAULT_DOMAIN;
}

function inferEntityHint(text) {
  const s = String(text || "");
  for (const rule of ENTITY_RULES) {
    if (rule.entityId && rule.re.test(s)) return rule.entityId;
  }
  if (/untread|sstudiobot|\bsbot\b/i.test(s)) return "ent:repo:untread";
  return DEFAULT_ENTITY;
}

function parseFeishuTimeMs(raw) {
  if (raw == null || raw === "") return Date.now();
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0) {
    return num > 1e12 ? Math.floor(num) : Math.floor(num * 1000);
  }
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?$/.test(s)) {
    const iso = s.replace(" ", "T") + (s.length === 16 ? ":00" : "") + "+08:00";
    const ms = Date.parse(iso);
    if (Number.isFinite(ms)) return ms;
  }
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : Date.now();
}

function formatShortTs(rawCreateTime, fallbackMs) {
  const s = String(rawCreateTime || "").trim();
  const m = /^\d{4}-(\d{2}-\d{2})\s+(\d{2}:\d{2})/.exec(s);
  if (m) return `${m[1]} ${m[2]}`;
  const d = new Date(fallbackMs || Date.now());
  return d.toISOString().slice(5, 16).replace("T", " ");
}

function runLarkJson(args, timeoutMs = 20_000) {
  return new Promise((resolve) => {
    execFile(
      LARK_BIN,
      args,
      { encoding: "utf8", timeout: timeoutMs, maxBuffer: 12 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const msg = String(stderr || err.message || err).replace(/\s+/g, " ").trim().slice(0, 160);
          process.stderr.write(`lark-cli error (${args.slice(0, 4).join(" ")}): ${msg}\n`);
          resolve(null);
          return;
        }
        const txt = String(stdout || "");
        const idx = txt.indexOf("{");
        if (idx < 0) {
          resolve(null);
          return;
        }
        try {
          resolve(JSON.parse(txt.slice(idx)));
        } catch {
          resolve(null);
        }
      },
    );
  });
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

function formatChatMessageContent(msg) {
  const type = String(msg.msg_type || "text");
  const raw = typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content ?? "");
  if (type === "system") return "";
  if (type === "image") return "[图片]";
  if (type === "sticker") return "[表情]";
  if (type === "audio") return "[语音]";
  if (type === "media" || type === "video") return "[视频]";
  if (type === "video_chat") return "[视频通话]";
  if (type === "file") {
    const nm = /name="([^"]+)"/.exec(raw)?.[1];
    return nm ? `[文件: ${nm}]` : "[文件]";
  }
  if (type === "merge_forward") {
    const clean = stripTags(raw).slice(0, 140);
    return clean && clean !== "[Merge Forward]" ? `[合并转发] ${clean}` : "[合并转发消息]";
  }

  const text = raw
    .replace(/!\[[^\]]*\]\(img_[^)]+\)/g, "[图片]")
    .replace(/<file\s+[^>]*name="([^"]+)"[^>]*\/?>/gi, "[文件: $1]")
    .replace(/<at\s+[^>]*>([^<]*)<\/at>/gi, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/\r?\n+/g, " / ")
    .replace(/\s+/g, " ")
    .trim();

  if (!text) return type === "text" ? "" : `[${type}]`;
  if (BODY_OTP_OR_SECRET_RE.test(text)) return "[已脱敏敏感验证码/凭据]";
  return text.length > 420 ? text.slice(0, 420) + "…" : text;
}

function cleanMailBody(rawPlain) {
  let s = String(rawPlain ?? "");
  if (!s) return "";
  s = s
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/data:[a-z0-9/+.-]+;base64,[a-z0-9+/=]{24,}/gi, "[内嵌媒体]")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/[A-Za-z0-9+/=]{96,}/g, " ")
    .replace(/本邮件是系统发出，请勿直接回复[\s\S]*$/i, "")
    .replace(
      /(?:CONFIDENTIALITY\s+NOTICE|DISCLAIMER|This\s+email\s+and\s+any\s+attachments\s+are\s+confidential)[\s\S]*$/i,
      "",
    )
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (s.length > 1800) s = s.slice(0, 1800) + "…";
  return s;
}

const seen = new Set();
function emit(item) {
  if (!item.id || seen.has(item.id)) return;
  if (SENSITIVE_RE.test(item.title || "")) return;
  seen.add(item.id);
  process.stdout.write(JSON.stringify(item) + "\n");
}

const openIdNameCache = new Map();
function cacheName(id, name) {
  if (id && name && /^ou_[a-f0-9]+$/i.test(id) && !/^ou_[a-f0-9]+$/i.test(name)) {
    openIdNameCache.set(id, stripTags(name));
  }
}

async function resolveMissingOpenIds(ids) {
  const missing = [...new Set(ids)].filter((id) => /^ou_[a-f0-9]+$/i.test(id) && !openIdNameCache.has(id)).slice(0, 20);
  if (!missing.length) return;
  const res = await runLarkJson(
    ["contact", "+search-user", "--as", "user", "--user-ids", missing.join(","), "--format", "json"],
    12_000,
  );
  const users = res?.data?.users ?? res?.data?.items ?? [];
  for (const u of users) {
    const uid = u.open_id || u.user_id || u.id;
    const nm = u.name || u.display_name || u.en_name;
    if (uid && nm) cacheName(uid, nm);
  }
}

async function main() {
  const startIso = new Date(Date.now() - LOOKBACK_DAYS * 86400_000).toISOString();

  const [wikiRes, editedRes, openedRes, groupRes, p2pRes, mailTriageRes] = await Promise.all([
    runLarkJson(["wiki", "+space-list", "--as", "user", "--format", "json"], 15_000),
    runLarkJson(["drive", "+search", "--as", "user", "--edited-since", "30d", "--page-size", "20", "--format", "json"], 15_000),
    runLarkJson(["drive", "+search", "--as", "user", "--opened-since", "30d", "--page-size", "20", "--format", "json"], 15_000),
    runLarkJson(
      [
        "im",
        "+chat-list",
        "--as",
        "user",
        "--types",
        "group",
        "--sort",
        "active_time",
        "--page-size",
        String(Math.min(CHAT_LIMIT + EXCLUDE_CHAT_IDS.size + EXCLUDE_CHAT_NAMES.length + 15, 95)),
        "--format",
        "json",
      ],
      15_000,
    ),
    runLarkJson(
      [
        "im",
        "+chat-list",
        "--as",
        "user",
        "--types",
        "p2p",
        "--sort",
        "active_time",
        "--page-size",
        String(Math.min(DM_LIMIT + 20, 80)),
        "--format",
        "json",
      ],
      15_000,
    ),
    runLarkJson(["mail", "+triage", "--as", "user", "--max", String(Math.min(MAIL_LIMIT + 50, 120)), "--format", "json"], 20_000),
  ]);

  // 1. Wiki Spaces
  for (const s of wikiRes?.data?.spaces ?? []) {
    const name = stripTags(s.name || s.space_id);
    const desc = stripTags(s.description || "");
    emit({
      id: `feishu:wiki-space:${s.space_id}`,
      kind: "feishu_wiki",
      domain: DEFAULT_DOMAIN,
      sensitivity: "public_work",
      entity_hint: DEFAULT_ENTITY,
      title: `[飞书知识空间] ${name}`,
      summary: desc || `飞书 ${s.space_type || "team"} 知识空间 (${s.visibility || "private"})`,
      text: `# [飞书知识空间] ${name}\n- space_id: ${s.space_id}\n- 类型: ${s.space_type ?? "-"} · 可见性: ${s.visibility ?? "-"}\n- 说明: ${desc || "（无）"}`,
      link: WIKI_BASE_URL ? `${WIKI_BASE_URL}/wiki/settings/${s.space_id}` : `feishu://wiki/${s.space_id}`,
      ts: Date.now(),
      rev: String(s.space_id),
    });
  }

  // 2. Cloud Docs
  for (const res of [editedRes, openedRes]) {
    for (const r of res?.data?.results ?? []) {
      const m = r.result_meta ?? {};
      const token = m.token || m.url;
      if (!token) continue;
      const title = stripTags(r.title_highlighted) || token;
      const snippet = stripTags(r.summary_highlighted);
      const docType = String(m.doc_types || r.entity_type || "DOC").toLowerCase();
      const tsMs = parseFeishuTimeMs(m.update_time || m.last_open_time || m.create_time);
      const owner = m.owner_name || "";
      const editor = m.edit_user_name || "";
      const summary = `[飞书${docType.toUpperCase()}] 负责人: ${owner || "-"} · 最近编辑: ${editor || "-"}${snippet ? ` · ${snippet}` : ""}`;
      emit({
        id: `feishu:doc:${token}`,
        kind: "feishu_doc",
        domain: inferDomain(title),
        sensitivity: "public_work",
        entity_hint: inferEntityHint(title),
        people: [owner, editor].filter((x) => isRealPerson(x)),
        title,
        summary: summary.slice(0, 140),
        text: [
          `# ${title}`,
          `- 飞书链接: ${m.url || ""}`,
          `- 类型: ${docType.toUpperCase()} · Token: \`${token}\``,
          `- 负责人: ${owner || "未知"} · 最近编辑: ${editor || "未知"}`,
          `- 更新时间: ${m.update_time_iso || ""} · 最近打开: ${m.last_open_time_iso || ""}`,
          snippet ? `\n## 检索摘录\n${snippet}` : "\n（仅存指针与元数据，按需用 lark-cli docs +fetch 读正文）",
        ].join("\n"),
        link: m.url || `feishu://${token}`,
        ts: tsMs,
        rev: String(m.update_time || ""),
      });
    }
  }

  const groupChats = (groupRes?.data?.chats ?? []).filter((c) => c.chat_id && !isChatMuted(c)).slice(0, CHAT_LIMIT);

  const dmChats = (p2pRes?.data?.chats ?? [])
    .filter((c) => {
      if (!c.chat_id || isChatMuted(c)) return false;
      if (String(c.p2p_target_type || "").toLowerCase() === "bot") return false;
      if (c.name && !isRealPerson(c.name)) return false;
      return true;
    })
    .slice(0, DM_LIMIT);

  for (const c of dmChats) {
    if (c.p2p_target_id && c.name) cacheName(c.p2p_target_id, c.name);
  }

  const triageMsgs = (mailTriageRes?.messages ?? mailTriageRes?.data?.messages ?? [])
    .filter((m) => {
      const subj = stripTags(m.subject || "");
      const fromStr = stripTags(m.from || "");
      const fromAddr = /<([^>]+)>/.exec(String(m.from || ""))?.[1] || "";
      if (!m.message_id) return false;
      if (SENSITIVE_RE.test(subj) || MAIL_NOISE_RE.test(subj)) return false;
      if (MAIL_NOISE_RE.test(fromStr)) return false;
      if (isMailMuted(subj, fromStr, fromAddr)) return false;
      return true;
    })
    .slice(0, MAIL_LIMIT);

  const mailBatches = [];
  for (let i = 0; i < triageMsgs.length; i += 20) {
    mailBatches.push(triageMsgs.slice(i, i + 20).map((m) => m.message_id));
  }

  const chatTargets = [
    ...groupChats.map((chat) => ({ mode: "group", chat })),
    ...dmChats.map((chat) => ({ mode: "p2p", chat })),
  ];

  const [chatResults, mailBatchResults] = await Promise.all([
    mapLimit(chatTargets, CONCURRENCY, async (t) => {
      const res = await runLarkJson(
        [
          "im",
          "+chat-messages-list",
          "--as",
          "user",
          "--chat-id",
          t.chat.chat_id,
          "--no-reactions",
          "--order",
          "desc",
          "--page-size",
          String(MSG_PER_CHAT),
          "--start",
          startIso,
          "--format",
          "json",
        ],
        18_000,
      );
      return { ...t, messages: res?.data?.messages ?? res?.data?.items ?? [] };
    }),
    mapLimit(mailBatches, 2, async (ids) => {
      const res = await runLarkJson(
        ["mail", "+messages", "--as", "user", "--message-ids", ids.join(","), "--html=false", "--format", "json"],
        22_000,
      );
      return res?.data?.messages ?? res?.messages ?? [];
    }),
  ]);

  const unresolvedOpenIds = [];
  for (const cr of chatResults) {
    for (const msg of cr.messages) {
      if (msg.sender?.id && msg.sender?.name) cacheName(msg.sender.id, msg.sender.name);
      else if (msg.sender?.id && msg.sender?.sender_type === "user") unresolvedOpenIds.push(msg.sender.id);
      for (const men of msg.mentions ?? []) {
        if (men.id && men.name) cacheName(men.id, men.name);
      }
    }
  }
  await resolveMissingOpenIds(unresolvedOpenIds);

  // 3 & 4. Group Chats & Private DMs
  for (const cr of chatResults) {
    const isDm = cr.mode === "p2p";
    const chat = cr.chat;
    const chatName = stripTags(
      chat.name || (chat.p2p_target_id ? openIdNameCache.get(chat.p2p_target_id) : "") || chat.chat_id,
    );
    if (SENSITIVE_RE.test(chatName)) continue;

    const rawChrono = [...cr.messages].reverse();
    const lines = [];
    const speakerCounts = new Map();
    let latestMs = 0;
    let latestMsgId = "";
    let latestLine = "";
    let prevAskedPasswordAt = 0;

    for (const msg of rawChrono) {
      if (msg.deleted) continue;
      let body = formatChatMessageContent(msg);
      if (!body) continue;

      const ms = parseFeishuTimeMs(msg.create_time);
      if (prevAskedPasswordAt && Math.abs(ms - prevAskedPasswordAt) <= 15 * 60_000) {
        if (CREDENTIAL_REPLY_RE.test(body.trim()) || /[A-Za-z0-9._-]{3,24}\s*[,/]\s*\S{5,}/.test(body)) {
          body = "[已脱敏凭据/密码]";
        }
      }
      if (PASSWORD_PROMPT_RE.test(body)) prevAskedPasswordAt = ms;

      if (ms >= latestMs) {
        latestMs = ms;
        latestMsgId = String(msg.message_id || "");
      }

      const sid = String(msg.sender?.id || "");
      const sType = String(msg.sender?.sender_type || "");
      const isHumanSender = sType === "user" && !msg.sender?.is_agent;
      const senderName = stripTags(
        msg.sender?.name || openIdNameCache.get(sid) || (sType === "app" ? "应用/机器人" : sid || "未知"),
      );

      if (isHumanSender && isRealPerson(senderName)) {
        speakerCounts.set(senderName, (speakerCounts.get(senderName) || 0) + 1);
      }

      const shortTs = formatShortTs(msg.create_time, ms);
      lines.push(`[${shortTs}] ${senderName}: ${body}`);
      latestLine = `${senderName}: ${body}`;
    }

    if (!lines.length) continue;

    const topSpeakers = [...speakerCounts.entries()].sort((a, b) => b[1] - a[1]).map(([nm]) => nm);
    const link = chat.chat_app_link || `https://applink.feishu.cn/client/chat/open?openChatId=${chat.chat_id}`;
    const desc = stripTags(chat.description || "");

    if (isDm) {
      const dmPeople = [...new Set([chatName, ...topSpeakers].filter((x) => isRealPerson(x)))].slice(0, 6);
      emit({
        id: `feishu:dm:${chat.chat_id}`,
        kind: "feishu_dm",
        domain: DEFAULT_DOMAIN,
        sensitivity: "private_self",
        entity_hint: DEFAULT_ENTITY,
        people: dmPeople,
        title: `[飞书私聊] ${chatName}`,
        summary: `与 ${chatName} 近${LOOKBACK_DAYS}天 ${lines.length} 条私聊 · 最新: ${latestLine.slice(0, 80)}`.slice(0, 140),
        event_summary: `[飞书私聊] ${chatName} (${lines.length}条): ${latestLine.slice(0, 95)}`,
        text: [
          `# [飞书私聊] ${chatName}`,
          `- 会话 ID: \`${chat.chat_id}\` · 隐私级: \`private_self\` · 链接: ${link}`,
          `- 统计: 近 ${LOOKBACK_DAYS} 天共 ${lines.length} 条消息`,
          "",
          "## 近期对话记录（按时间正序）",
          ...lines.map((l) => `- ${l}`),
        ].join("\n"),
        link,
        ts: latestMs || Date.now(),
        rev: `${latestMsgId}:${lines.length}`,
      });
    } else {
      const domain = inferDomain(chatName);
      const entityHint = inferEntityHint(chatName);
      emit({
        id: `feishu:chat:${chat.chat_id}`,
        kind: "feishu_chat",
        domain,
        sensitivity: "public_work",
        entity_hint: entityHint,
        people: chat.external ? [] : topSpeakers.slice(0, 12),
        title: `[飞书群聊] ${chatName}`,
        summary: `近${LOOKBACK_DAYS}天 ${lines.length} 条消息（${topSpeakers.slice(0, 4).join("、") || "-"}）· 最新: ${latestLine.slice(0, 72)}`.slice(0, 140),
        event_summary: `[飞书群聊] ${chatName} (${lines.length}条): ${latestLine.slice(0, 95)}`,
        text: [
          `# [飞书群聊] ${chatName}`,
          `- 群 ID: \`${chat.chat_id}\` · ${chat.external ? "外部群" : "内部群"} · 链接: ${link}`,
          desc ? `- 群简介: ${desc.slice(0, 140)}` : "",
          `- 统计: 近 ${LOOKBACK_DAYS} 天 ${lines.length} 条消息 · 活跃发言人: ${topSpeakers.slice(0, 8).join("、") || "（无）"}`,
          "",
          "## 近期群聊记录（按时间正序）",
          ...lines.map((l) => `- ${l}`),
        ]
          .filter(Boolean)
          .join("\n"),
        link,
        ts: latestMs || Date.now(),
        rev: `${latestMsgId}:${lines.length}`,
      });
    }
  }

  // 5. Feishu Mail
  const fullMailById = new Map();
  for (const batch of mailBatchResults) {
    for (const m of batch ?? []) {
      if (m?.message_id) fullMailById.set(m.message_id, m);
    }
  }

  for (const tm of triageMsgs) {
    const full = fullMailById.get(tm.message_id);
    const subj = stripTags(full?.subject || tm.subject || "(无主题)");
    if (SENSITIVE_RE.test(subj) || MAIL_NOISE_RE.test(subj)) continue;

    const fromName = stripTags(full?.head_from?.name || tm.from?.replace(/<[^>]+>/g, "") || "");
    const fromAddr = String(full?.head_from?.mail_address || /<([^>]+)>/.exec(String(tm.from || ""))?.[1] || "").trim();
    if (isMailMuted(subj, `${fromName} ${tm.from || ""}`, fromAddr)) continue;
    const toList = (full?.to ?? []).map((x) => stripTags(x.name || x.mail_address || "")).filter(Boolean);
    const ccList = (full?.cc ?? []).map((x) => stripTags(x.name || x.mail_address || "")).filter(Boolean);
    const attNames = (full?.attachments ?? [])
      .filter((a) => !a.is_inline && a.filename)
      .map((a) => String(a.filename));

    const bodyClean = cleanMailBody(full?.body_plain_text || full?.body_preview || "");
    if (bodyClean && BODY_OTP_OR_SECRET_RE.test(bodyClean)) continue;

    const tsMs = parseFeishuTimeMs(full?.internal_date || full?.date_formatted || tm.date);
    const dateStr = full?.date_formatted || tm.date || new Date(tsMs).toISOString().slice(0, 16).replace("T", " ");
    const fromLabel = fromName ? (fromAddr ? `${fromName} <${fromAddr}>` : fromName) : fromAddr || "未知";
    const excerptSingleLine = bodyClean.replace(/\s+/g, " ").trim();

    emit({
      id: `feishu:mail:${tm.message_id}`,
      kind: "feishu_mail",
      domain: inferDomain(subj),
      sensitivity: "public_work",
      entity_hint: inferEntityHint(`${subj} ${excerptSingleLine.slice(0, 200)}`),
      people: isRealPerson(fromName, fromAddr) ? [fromName] : [],
      title: `[飞书邮件] ${subj}`,
      summary: `发件人: ${fromName || fromAddr || "未知"}${attNames.length ? ` · 附件: ${attNames.slice(0, 2).join(", ")}` : ""}${excerptSingleLine ? ` · ${excerptSingleLine.slice(0, 85)}` : ""}`.slice(0, 140),
      event_summary: `[飞书邮件] ${fromName || fromAddr || "未知"}: ${subj.slice(0, 100)}`,
      text: [
        `# [飞书邮件] ${subj}`,
        `- 发件人: ${fromLabel}`,
        toList.length ? `- 收件人: ${toList.slice(0, 8).join("、")}` : "",
        ccList.length ? `- 抄送: ${ccList.slice(0, 8).join("、")}` : "",
        `- 时间: ${dateStr} · 文件夹: ${full?.folder_id || tm.folder || "INBOX"} · 邮件 ID: \`${tm.message_id}\``,
        attNames.length ? `- 附件 (${attNames.length}): ${attNames.join("、")}` : "",
        "",
        "## 正文摘录",
        bodyClean || "（无纯文本正文摘录）",
      ]
        .filter(Boolean)
        .join("\n"),
      link: `feishu://mail/${tm.message_id}`,
      ts: tsMs,
      rev: `${tm.message_id}:${full?.internal_date || tm.date || ""}`,
    });
  }
}

main().catch((e) => {
  process.stderr.write(`feishu plugin fatal: ${String(e?.message ?? e).slice(0, 180)}\n`);
  process.exit(1);
});
