// §进2.3 B tunable files, copied from core/src/tuning.ts: plain files in agent-home (git-tracked, so every change has a
// commit to roll back to). Code appends them to the matching prompts; each run records the version (content hash).
// Here because triage needs tuning/triage.md and tuning/draft.md; the runner (W1d) reads tuning/main.md the same way.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { home } from "../home.ts";

export const TUNABLE: Record<string, string> = {
  "tuning/triage.md": "分拣的补充规则（追加在分拣 prompt 后面）",
  "tuning/draft.md": "替我起草群回复的补充规则（追加在起草 prompt 后面）",
  "tuning/main.md": "主 agent 的补充规则（追加在主对话 system prompt 最后）",
  "skills/review/SKILL.md": "复盘的方法（§觉4）",
  "skills/outlook/SKILL.md": "前瞻的方法（§觉2）",
  // ※ W5b: §进2.4 routes 「互参方法」 proposals to me like reviews and outlooks; this is the file they change
  "skills/crosscheck/SKILL.md": "互参的方法（§参）",
};

const body = (t: string) => t.replace(/^---\n[\s\S]*?\n---\n?/, "").trim();

export function tunedRaw(rel: string): string {
  const f = join(home().agentHome, rel);
  return existsSync(f) ? readFileSync(f, "utf8") : "";
}
/** the tunable text without frontmatter ("" when the file doesn't exist yet) */
export const tuned = (rel: string) => body(tunedRaw(rel));
export const versionOf = (text: string) => text.trim() ? createHash("sha256").update(text).digest("hex").slice(0, 8) : "none";
export const tuningVersion = (rel: string) => versionOf(tunedRaw(rel));

/** "\n\n# heading\n…" when the file has content, else "" — for appending to a prompt. `raw` overrides the file (replay). */
export function tunedSection(rel: string, heading: string, raw = tunedRaw(rel)): string {
  const t = body(raw);
  return t ? `\n\n# ${heading}（${rel}，经我批准的调整）\n${t}` : "";
}

export const tuningVersions = (): Record<string, string> =>
  Object.fromEntries(Object.keys(TUNABLE).map((rel) => [rel, tuningVersion(rel)]));
