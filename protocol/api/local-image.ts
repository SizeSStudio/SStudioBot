// Controlled read-only local image chunks over Noise NK (/api/v1/local-image, Issue #143).
import { z } from "zod";
import { BLOB_CHUNK } from "./read.ts";

export { BLOB_CHUNK };

const uint = z.string().regex(/^\d{1,15}$/);

/** Hard cap for raster images (10 MiB); SVG is capped stricter at 1 MiB for full-file static auditing. */
export const LOCAL_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const LOCAL_SVG_MAX_BYTES = 1024 * 1024;

export const LOCAL_IMAGE_MIMES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
] as const;
export type LocalImageMime = (typeof LOCAL_IMAGE_MIMES)[number];

/**
 * GET /api/v1/local-image?path=&offset=&len=&if_match=
 * Chunked at most BLOB_CHUNK (512 KiB) raw bytes per response so JSON + base64 stays well under Noise FRAME_MAX (1 MiB).
 */
export const LocalImageQuery = z.object({
  path: z.string().min(1).max(4096),
  offset: uint.optional(),
  len: uint.optional(),
  if_match: z.string().min(1).max(128).optional(),
});
export type LocalImageQuery = z.infer<typeof LocalImageQuery>;

export const LocalImageRes = z.object({
  data_b64: z.string(),
  mime: z.enum(LOCAL_IMAGE_MIMES),
  total: z.number().int().nonnegative(),
  next_offset: z.number().int().nonnegative().nullable(),
  etag: z.string().min(1).max(128),
});
export type LocalImageRes = z.infer<typeof LocalImageRes>;
