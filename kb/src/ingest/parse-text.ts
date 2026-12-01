// Markdown / plain-text parser: front matter title, headings, first-line summary and wiki/md links.
export function extractMdMeta(
  text: string,
  fallbackTitle: string,
): { title: string; summary: string; headings: string[]; links: string[] } {
  const fmMatch = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const fmText = fmMatch?.[1] ?? "";
  const body = fmMatch ? text.slice(fmMatch[0].length) : text;
  const headings = [...body.matchAll(/^#{1,3}\s+(.+)$/gm)]
    .map((m) => (m[1] ?? "").trim())
    .filter(Boolean)
    .slice(0, 60);
  const fmTitle = /^title:\s*(.+)$/m.exec(fmText)?.[1]?.trim().replace(/^["']|["']$/g, "");
  const title = fmTitle || headings[0] || fallbackTitle;
  const firstLine =
    body
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("#") && !l.startsWith("<!--") && !/^[-|]+$/.test(l)) ?? "";
  const summary = firstLine.replace(/^[-*>]\s+/, "").slice(0, 140);
  const links = new Set<string>();
  for (const m of text.matchAll(/\[\[([^\]|#\n]+)/g)) {
    if (m[1]) links.add(m[1].trim());
  }
  for (const m of text.matchAll(/\]\(([^)\s#]+\.md)/g)) {
    if (m[1] && !/^[a-z]+:/i.test(m[1])) links.add(m[1].trim());
  }
  return { title, summary, headings, links: [...links] };
}
