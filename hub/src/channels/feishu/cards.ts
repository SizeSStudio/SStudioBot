// Feishu card JSON 2.0 (update_multi) for the channel-neutral Card model (03 「approvals」), plus the builders the
// Feishu-only cards (group switches, review) use. Builders copied from core/src/cards.ts. Message and mail text that
// ends up in a card is untrusted: it is quoted and cut, never used as card structure.
import type { Card } from "../types.ts";

export type FeishuCard = Record<string, unknown>;
export type Color = "blue" | "green" | "red" | "grey" | "orange" | "yellow" | "wathet" | "turquoise";

export function card(o: { title: string; subtitle?: string; color: Color; tag?: [string, Color]; summary?: string; elements: unknown[] }): FeishuCard {
  return {
    schema: "2.0",
    config: { update_multi: true, summary: { content: o.summary ?? o.title } },
    header: {
      title: { tag: "plain_text", content: o.title },
      ...(o.subtitle ? { subtitle: { tag: "plain_text", content: o.subtitle } } : {}),
      template: o.color,
      ...(o.tag ? { text_tag_list: [{ tag: "text_tag", text: { tag: "plain_text", content: o.tag[0] }, color: o.tag[1] }] } : {}),
    },
    body: { direction: "vertical", vertical_spacing: "10px", elements: o.elements },
  };
}

export const md = (content: string, grey = false) => ({ tag: "markdown", content: grey ? `<font color='grey'>${content}</font>` : content });
export const button = (text: string, value: Record<string, unknown>, type: "primary_filled" | "danger" | "default" = "default") =>
  ({ tag: "button", text: { tag: "plain_text", content: text }, type, width: "fill", behaviors: [{ type: "callback", value }] });
export const buttons = (...bs: unknown[]) => ({
  tag: "column_set", flex_mode: "none", horizontal_spacing: "8px",
  columns: bs.map((b) => ({ tag: "column", width: "weighted", weight: 1, elements: [b] })),
});
export const quote = (s: string, max = 600) => (s.length > max ? s.slice(0, max) + "…" : s).split("\n").map((l) => `> ${l}`).join("\n");

const fence = (kind: string, text: string) => "```" + (kind === "diff" ? "diff" : "") + "\n" + text.replace(/```/g, "ˋˋˋ") + "\n```";

/** Card → Feishu JSON. Each option is a button carrying {...card.value, o: option.id}. */
export function renderCard(c: Card): FeishuCard {
  const els: unknown[] = c.lines.map((l) => md(l));
  if (c.detail) {
    const body = md(fence(c.detail.kind, c.detail.text.length > 4000 ? c.detail.text.slice(0, 4000) + "\n…" : c.detail.text));
    els.push(c.detail.folded
      ? { tag: "collapsible_panel", expanded: false, header: { title: { tag: "plain_text", content: "详情" } }, elements: [body] }
      : body);
  }
  if (c.question) els.push(md(`**${c.question}**`));
  if (c.options.length) {
    els.push(buttons(...c.options.map((o) => button(o.cost ? `${o.label}（${o.cost}）` : o.label, { ...(c.value ?? {}), o: o.id },
      o.recommended ? "primary_filled" : "default"))));
  }
  return card({ title: c.title, color: c.tone ?? "blue", elements: els });
}

/** the post body for a markdown text message */
export const postContent = (text: string) => JSON.stringify({ zh_cn: { content: [[{ tag: "md", text }]] } });

function extractCardLines(node: unknown, out: string[], depth = 0): void {
  if (!node || depth > 12 || out.length >= 80) return;
  if (Array.isArray(node)) {
    // Feishu REST `im/v1/messages/:id` often converts card elements into 2D inline rows like `post`
    if (node.length > 0 && node.every((n) => n && typeof n === "object" && !Array.isArray(n) && ("text" in (n as any) || (n as any).tag === "at" || (n as any).tag === "a"))) {
      const line = node.map((n: any) => (typeof n?.text === "string" ? n.text : n?.tag === "at" ? `@${n.user_name ?? ""}` : "")).join("").trim();
      if (line) out.push(line);
      return;
    }
    for (const item of node) extractCardLines(item, out, depth + 1);
    return;
  }
  if (typeof node !== "object") return;
  const o = node as Record<string, any>;
  const tag = typeof o.tag === "string" ? o.tag : "";
  if (tag === "button" || tag === "action") return;   // action buttons are UI chrome, not body text
  if (tag === "markdown" || tag === "lark_md" || tag === "plain_text") {
    const s = typeof o.content === "string" ? o.content.trim() : typeof o.text === "string" ? o.text.trim() : "";
    if (s) out.push(s);
    return;
  }
  if (tag === "div") {
    extractCardLines(o.text, out, depth + 1);
    if (Array.isArray(o.fields)) {
      for (const f of o.fields) extractCardLines(f?.text, out, depth + 1);
    }
    return;
  }
  if (tag === "collapsible_panel") {
    const h = typeof o.header?.title?.content === "string" ? o.header.title.content.trim() : "";
    if (h) out.push(h);
    extractCardLines(o.elements, out, depth + 1);
    return;
  }
  if (tag === "column_set") {
    if (Array.isArray(o.columns)) {
      for (const col of o.columns) extractCardLines(col?.elements, out, depth + 1);
    }
    return;
  }
  if (tag === "note") {
    extractCardLines(o.elements, out, depth + 1);
    return;
  }
  if (typeof o.content === "string" && o.content.trim()) {
    out.push(o.content.trim());
    return;
  }
  if (typeof o.text === "string" && o.text.trim()) {
    out.push(o.text.trim());
    return;
  }
  if (o.text && typeof o.text === "object") extractCardLines(o.text, out, depth + 1);
  if (Array.isArray(o.elements)) extractCardLines(o.elements, out, depth + 1);
}

/** Extract readable summary text from a Feishu `interactive` card payload (JSON 2.0, JSON 1.0, or REST-converted rows). */
export function interactiveText(j: Record<string, any>): string {
  const lines: string[] = [];
  const pushUnique = (s: unknown) => {
    if (typeof s !== "string") return;
    const t = s.trim();
    if (t && lines[lines.length - 1] !== t) lines.push(t);
  };
  pushUnique(typeof j.title === "string" ? j.title : j.header?.title?.content);
  pushUnique(j.header?.subtitle?.content);
  if (Array.isArray(j.body?.elements)) extractCardLines(j.body.elements, lines);
  if (Array.isArray(j.elements)) extractCardLines(j.elements, lines);
  if (!lines.length) pushUnique(j.config?.summary?.content);
  return lines.join("\n").trim();
}

/** `content` of an incoming message → plain text (text, post and interactive cards; other types become a [type] marker) */
export function contentText(type: string | undefined, content: string | undefined): string {
  if (!content) return "";
  let j: any;
  try { j = JSON.parse(content); } catch { return content; }
  if (type === "text" || (j && typeof j.text === "string")) return String(j.text ?? "").trim();
  if (type === "post") {
    const body = j.content ? j : j.zh_cn ?? j.en_us ?? Object.values(j)[0];
    const rows: any[][] = Array.isArray(body?.content) ? body.content : [];
    const text = rows.map((r) => (Array.isArray(r) ? r : []).map((n) => n?.text ?? (n?.tag === "at" ? `@${n.user_name ?? ""}` : "")).join("")).join("\n");
    return [body?.title, text].filter(Boolean).join("\n").trim();
  }
  if (type === "interactive" && j && typeof j === "object") {
    return interactiveText(j) || "[interactive]";
  }
  return `[${type ?? "message"}]`;
}
