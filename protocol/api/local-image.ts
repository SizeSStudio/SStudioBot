// GET /api/v1/local-image (#143): an image file on the hub's machine, for markdown like `![](/Users/…/qr.png)`.
// Pulled in chunks like blobs (02 「大载荷」); the client turns the bytes into a `data:` image (07 「不可信内容」).
// Only images under the hub user's home or the system temp dir, sensitive dirs refused (hub/src/api/local-image.ts).
import { z } from "zod";

const uint = z.string().regex(/^\d{1,12}$/);

/** extension → mime; the hub and the client both only accept these */
export const LOCAL_IMAGE_MIME: Readonly<Record<string, string>> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml",
};

/** bigger files are refused (413): an inline picture, not a photo library */
export const LOCAL_IMAGE_MAX = 10 * 1024 * 1024;

export const LocalImageQuery = z.object({
  /** absolute path on the hub's machine, or a file:// URL */
  path: z.string().min(1).max(4096),
  offset: uint.optional(),
  len: uint.optional(),
});
export type LocalImageQuery = z.infer<typeof LocalImageQuery>;

export const LocalImageRes = z.object({
  /** from the extension, checked against the file's first bytes */
  mime: z.string(),
  data_b64: z.string(),
  total: z.number().int().nonnegative(),
  next_offset: z.number().int().nonnegative().nullable(),
  /** the file's mtime: the client's in-memory cache drops an entry when it changes between chunks */
  mtime_ms: z.number().int().nonnegative(),
});
export type LocalImageRes = z.infer<typeof LocalImageRes>;
