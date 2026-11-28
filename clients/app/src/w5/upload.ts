// A checkup report (PDF, photo, screenshot) in chunks (protocol/api/ledgers.ts BodyUploadReq; §触6.9 P6). Every chunk
// is its own confirmed write (own client_op_id, so a resend after a drop is applied once); the last one answers with
// the parsed entry, confirmed: false — nothing is booked until I confirm it. The bytes stay in memory only (§触6.4).
// Plain TS (tests).
import { BodyUploadRes } from "../../../../protocol/api/ledgers.ts";
import type { Body } from "../../../../protocol/api/entities.ts";
import type { WriteResult } from "../conn/writes.ts";

/** bytes per chunk: ≤ 512 KiB and a multiple of 3, so base64 slices of a whole-file base64 string line up */
export const CHUNK = 524_286;
export const UPLOAD_MAX = 32 * 1024 * 1024;
export const UPLOAD_MIMES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"] as const;

/** Where the bytes come from: a picked file (web File, Android content URI) or a photo's base64. */
export interface UploadSource {
  name: string;
  mime: string;
  size: number;
  /** base64 of bytes [offset, offset + len) */
  readB64(offset: number, len: number): Promise<string>;
}

export function checkSource(s: Pick<UploadSource, "name" | "mime" | "size">): string | null {
  if (s.size <= 0) return "文件是空的";
  if (s.size > UPLOAD_MAX) return "太大了：一份最多 32 MiB";
  if (!(UPLOAD_MIMES as readonly string[]).includes(s.mime)) return "只收 PDF 和图片（照片、截图）";
  return null;
}

/** A source over a whole-file base64 string (a camera photo). */
export function b64Source(name: string, mime: string, b64: string): UploadSource {
  const clean = b64.replace(/\s/g, "");
  const pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const size = (clean.length / 4) * 3 - pad;
  return {
    name, mime, size,
    readB64: async (offset, len) => {
      if (offset % 3 !== 0) throw new Error("offset must be a multiple of 3");
      return clean.slice((offset / 3) * 4, ((offset + Math.min(len, size - offset) + 2) / 3 | 0) * 4);
    },
  };
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** base64 without btoa (Hermes, browsers and Node alike) */
export function toB64(b: Uint8Array): string {
  let out = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + (i + 1 < b.length ? B64[(n >> 6) & 63]! : "=") + (i + 2 < b.length ? B64[n & 63]! : "=");
  }
  return out;
}

/** A random upload id ([A-Za-z0-9_-]{8,64}). */
export function newUploadId(): string {
  const b = new Uint8Array(12);
  globalThis.crypto.getRandomValues(b);
  return toB64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

export type UploadOutcome = { ok: true; body: Body } | { ok: false; error: string; status: number };

/** Send the chunks in order; stops at the first refusal. `send` is W5Actions.bodyUploadChunk. */
export async function uploadReport(
  src: UploadSource,
  send: (req: { upload_id: string; name: string; mime: string; total: number; offset: number; data_b64: string }) => Promise<WriteResult>,
  onProgress?: (sent: number, total: number) => void,
  uploadId: string = newUploadId(),
): Promise<UploadOutcome> {
  const bad = checkSource(src);
  if (bad) return { ok: false, error: bad, status: 0 };
  let last: Body | null = null;
  for (let offset = 0; offset < src.size; offset += CHUNK) {
    const len = Math.min(CHUNK, src.size - offset);
    const data_b64 = await src.readB64(offset, len);
    const r = await send({ upload_id: uploadId, name: src.name.slice(0, 200), mime: src.mime, total: src.size, offset, data_b64 });
    if (!r.ok) return { ok: false, error: r.error || "没传上", status: r.status };
    const p = BodyUploadRes.safeParse(r.body);
    if (!p.success) return { ok: false, error: "主回的不认识", status: r.status };
    onProgress?.(offset + len, src.size);
    last = p.data.body;
  }
  return last ? { ok: true, body: last } : { ok: false, error: "传完了，主没给出解析结果", status: 200 };
}
