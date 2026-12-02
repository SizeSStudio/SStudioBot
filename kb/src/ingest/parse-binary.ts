// Binary/HTML parser: office/PDF/HTML text comes from the Python extractor; results are cached gzipped in parse_cache.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import type { ParseCacheRow } from "./types.ts";

export interface ExtractedDoc {
  path: string;
  ok: boolean;
  text: string;
  headings: string[];
  meta: Record<string, unknown>;
  error?: string;
}

export function batchExtractPython(
  scriptPath: string,
  files: string[],
  ocrBinaryPath?: string,
): Map<string, ExtractedDoc> {
  const out = new Map<string, ExtractedDoc>();
  if (!files.length || !existsSync(scriptPath)) return out;
  const BATCH = 35;
  const env = ocrBinaryPath ? { ...process.env, UNTREAD_KB_OCR_BIN: ocrBinaryPath } : process.env;
  for (let i = 0; i < files.length; i += BATCH) {
    const slice = files.slice(i, i + BATCH);
    const res = spawnSync("python3", [scriptPath], {
      input: JSON.stringify(slice),
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
      timeout: 180_000,
      env,
    });
    if (res.status !== 0 || !res.stdout) continue;
    try {
      const arr = JSON.parse(res.stdout) as ExtractedDoc[];
      for (const item of arr) out.set(item.path, item);
    } catch {
      // ignore malformed extractor output
    }
  }
  return out;
}

export const gz = (s: string) => (s ? gzipSync(Buffer.from(s, "utf8")) : null);

export const ungz = (row: ParseCacheRow | undefined): string => {
  if (row?.text_gz) {
    try {
      return gunzipSync(Buffer.from(row.text_gz)).toString("utf8");
    } catch {
      // fallback to plain text column
    }
  }
  return String(row?.text || "");
};
