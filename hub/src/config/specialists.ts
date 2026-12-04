// Declarative Specialist Profile helpers (#189, PD-05):
// safe instructions path validation & resolution (strictly confined to agent-home/specialists/<file>.md).
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

export const SPECIALIST_ID_RE = /^[a-z][a-z0-9_-]{1,31}$/;
export const SPECIALIST_DOMAINS = ["work", "personal"] as const;
export const SPECIALIST_TIERS = ["chat", "work", "light", "expert"] as const;

export type SpecialistDomain = (typeof SPECIALIST_DOMAINS)[number];
export type SpecialistTier = (typeof SPECIALIST_TIERS)[number];

const SAFE_SPECIALIST_REL_RE = /^specialists\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}\.md$/;
const MAX_INSTRUCTION_BYTES = 64 * 1024;

/**
 * Determine whether a single-line `instructions` value is intended as a file path reference
 * (including malicious traversal attempts) rather than inline Markdown/text instructions.
 */
export function isSpecialistPathLike(raw: string): boolean {
  const s = raw.trim();
  if (!s || /[\r\n]/.test(s)) return false;
  if (/^file:/i.test(s)) return true;
  if (/^(?:agent-home\/|specialists\/|\/|\\|~\/|\.\.?[/\\])/i.test(s)) return true;
  if (!/\s/.test(s)) {
    if (s.includes("..") || s.includes("/") || s.includes("\\")) return true;
    if (/\.(?:md|txt|ya?ml|env|json|key|pem|db|sqlite)$/i.test(s)) return true;
  }
  return false;
}

/**
 * Normalize a path-like `instructions` reference into a canonical `specialists/<name>.md` relative path
 * (under `agent-home/`), or return an error reason when invalid or attempting path traversal.
 */
export function parseSpecialistFileRef(
  raw: string,
): { kind: "inline" } | { kind: "file"; relPath: string } | { kind: "invalid"; error: string } {
  const trimmed = raw.trim();
  if (!isSpecialistPathLike(trimmed)) return { kind: "inline" };
  if (trimmed.includes("\0") || trimmed.includes("\\")) {
    return { kind: "invalid", error: "指令文件路径仅支持 agent-home/specialists/<名称>.md（禁止反斜杠或非法字符）" };
  }
  let p = trimmed.replace(/^file:/i, "").trim();
  if (p.startsWith("agent-home/")) p = p.slice("agent-home/".length);
  if (p.includes("..") || p.startsWith("/") || p.startsWith("~") || p.startsWith(".")) {
    return { kind: "invalid", error: "指令文件路径仅允许 agent-home/specialists/<名称>.md，严禁路径穿越（..）或跨目录读取" };
  }
  if (!SAFE_SPECIALIST_REL_RE.test(p)) {
    return { kind: "invalid", error: "指令文件路径仅支持单层 Markdown 文件：agent-home/specialists/<名称>.md（或 specialists/<名称>.md）" };
  }
  return { kind: "file", relPath: p };
}

/** Schema & runtime validation for `instructions`: returns an error string when unsafe, else null. */
export function validateSpecialistInstructions(raw: string): string | null {
  const parsed = parseSpecialistFileRef(raw);
  return parsed.kind === "invalid" ? parsed.error : null;
}

export interface ResolvedSpecialistInstructions {
  text: string;
  source: "inline" | "file";
  relPath?: string;
}

/**
 * Resolve specialist instructions safely at runtime:
 * - inline text is returned trimmed directly;
 * - file references are strictly confined inside `<agentHome>/specialists/<name>.md`
 *   with both lexical and `realpathSync` symlink-escape checks.
 */
export function resolveSpecialistInstructions(
  spec: { id: string; name: string; instructions: string },
  agentHome: string,
): ResolvedSpecialistInstructions {
  const parsed = parseSpecialistFileRef(spec.instructions);
  if (parsed.kind === "invalid") {
    throw new Error(`专项幕僚「${spec.name}」的指令配置不安全：${parsed.error}`);
  }
  if (parsed.kind === "inline") {
    return { text: spec.instructions.trim(), source: "inline" };
  }

  const root = resolve(agentHome, "specialists");
  const target = resolve(agentHome, parsed.relPath);
  const rel = relative(root, target);
  if (!rel || rel.startsWith("..") || isAbsolute(rel) || rel.includes("/") || rel.includes("\\")) {
    throw new Error(`专项幕僚「${spec.name}」的指令路径越界，仅允许读取 agent-home/specialists/ 下的文件`);
  }
  if (!existsSync(target)) {
    throw new Error(`专项幕僚「${spec.name}」的指令文件 agent-home/${parsed.relPath} 不存在，请先创建或改为内联填写`);
  }

  // Symlink escape defense: both root and target must resolve within real specialists root.
  const realRoot = realpathSync(root);
  const realTarget = realpathSync(target);
  const realRel = relative(realRoot, realTarget);
  if (!realRel || realRel.startsWith("..") || isAbsolute(realRel) || realRel.includes("/") || realRel.includes("\\")) {
    throw new Error(`专项幕僚「${spec.name}」的指令文件符号链接越出 agent-home/specialists/，已拒绝读取`);
  }

  const st = statSync(realTarget);
  if (!st.isFile()) {
    throw new Error(`专项幕僚「${spec.name}」的指令路径不是普通文件：agent-home/${parsed.relPath}`);
  }
  if (st.size > MAX_INSTRUCTION_BYTES) {
    throw new Error(`专项幕僚「${spec.name}」的指令文件超过 ${Math.round(MAX_INSTRUCTION_BYTES / 1024)} KB 上限`);
  }
  const text = readFileSync(realTarget, "utf8").trim();
  if (!text) {
    throw new Error(`专项幕僚「${spec.name}」的指令文件为空：agent-home/${parsed.relPath}`);
  }
  return { text, source: "file", relPath: parsed.relPath };
}
