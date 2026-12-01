// Agent session log parser: distills claude / codex / pi JSONL transcripts into user and assistant turns.
export function cleanSessionText(s: string, maxLen: number): string {
  return s
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    .replace(/<command-[^>]+>[\s\S]*?<\/command-[^>]+>/g, "")
    .replace(/```[\s\S]*?```/g, "[code]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export interface SessionTurns {
  userTurns: string[];
  asstTurns: string[];
  projHint: string;
}

export function parseSessionJsonl(
  kind: string,
  raw: string,
  parentName: string,
  isExcluded: (s: string) => boolean,
): SessionTurns {
  const userTurns: string[] = [];
  const asstTurns: string[] = [];
  let projHint = parentName;
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (kind === "claude") {
      const msg = obj.message as { content?: unknown } | undefined;
      if (!msg || typeof msg !== "object") continue;
      const c = msg.content;
      if (obj.type === "user") {
        const rawTxt =
          typeof c === "string"
            ? c
            : Array.isArray(c)
              ? c
                  .filter((x): x is { type?: string; text?: string } => Boolean(x && typeof x === "object" && (x as { type?: string }).type === "text"))
                  .map((x) => x.text ?? "")
                  .join(" ")
              : "";
        const t = cleanSessionText(rawTxt, 400);
        if (t.length >= 8 && !isExcluded(t)) userTurns.push(t);
      } else if (obj.type === "assistant" && Array.isArray(c)) {
        const rawTxt = c
          .filter((x): x is { type?: string; text?: string } => Boolean(x && typeof x === "object" && (x as { type?: string }).type === "text"))
          .map((x) => x.text ?? "")
          .join(" ");
        const t = cleanSessionText(rawTxt, 480);
        if (t.length >= 20 && !isExcluded(t)) asstTurns.push(t);
      }
    } else if (kind === "codex") {
      const payload = obj.payload as { cwd?: unknown; role?: unknown; content?: unknown } | undefined;
      if (obj.type === "session_meta" && payload?.cwd) {
        projHint = String(payload.cwd);
        if (isExcluded(projHint)) {
          userTurns.length = 0;
          break;
        }
      } else if (obj.type === "response_item" && payload && Array.isArray(payload.content)) {
        const rawTxt = payload.content
          .filter((x): x is { type?: string; text?: string } => {
            const ty = x && typeof x === "object" ? (x as { type?: string }).type : "";
            return ty === "input_text" || ty === "output_text" || ty === "text";
          })
          .map((x) => x.text ?? "")
          .join(" ");
        const t = cleanSessionText(rawTxt, 450);
        if (t.length < 8 || t.startsWith("# AGENTS") || t.startsWith("<environment_context") || isExcluded(t)) {
          continue;
        }
        if (payload.role === "user") userTurns.push(t);
        else if (payload.role === "assistant") asstTurns.push(t);
      }
    } else if (kind === "pi") {
      if (obj.type === "session" && obj.cwd) projHint = String(obj.cwd);
      else if (obj.type === "message" && obj.message && typeof obj.message === "object") {
        const msg = obj.message as { role?: unknown; content?: unknown };
        const c = msg.content;
        const rawTxt =
          typeof c === "string"
            ? c
            : Array.isArray(c)
              ? c
                  .filter((x): x is { type?: string; text?: string } => Boolean(x && typeof x === "object" && (x as { type?: string }).type === "text"))
                  .map((x) => x.text ?? "")
                  .join(" ")
              : "";
        const t = cleanSessionText(rawTxt, 420);
        if (t.length >= 8 && !isExcluded(t)) {
          if (msg.role === "user") userTurns.push(t);
          else if (msg.role === "assistant") asstTurns.push(t);
        }
      }
    }
  }
  return { userTurns, asstTurns, projHint };
}
