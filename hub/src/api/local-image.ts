// GET /api/v1/local-image?path=&offset=&len= (#143; protocol/api/local-image.ts). Agents write `![](/Users/…/qr.png)`;
// the client can't load a local path (07 「不可信内容」), so it pulls the bytes here, over the device's own channel.
// The path comes from untrusted text (agent output), so every chunk call re-checks all of it, on the realpath:
//   image extension (asked and real) → under the hub user's home or the system temp dir → not in a sensitive dir →
//   a regular file ≤ LOCAL_IMAGE_MAX → its first bytes really are that image type.
// Nothing here logs the path (it can carry names); route-hit telemetry only sees the route template.
import { closeSync, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { z } from "zod";
import { BLOB_CHUNK } from "../../../protocol/api/read.ts";
import { LOCAL_IMAGE_MAX, LOCAL_IMAGE_MIME, LocalImageQuery, type LocalImageRes } from "../../../protocol/api/local-image.ts";
import type { Req } from "../../../protocol/frames.ts";
import type { Caller } from "./authz.ts";
import type { Out } from "./ops.ts";

export interface LocalImagePolicy {
  /** realpaths a file must be inside */
  roots: string[];
  /** realpaths a file must not be inside (or equal to) */
  deny: string[];
}

export interface LocalImageOpts {
  /** the hub's home (UT_HOME): its keys/, config/, db/ … are refused; agent work dirs in it stay readable */
  hubHome?: string;
  /** secrets.env, wherever UT_SECRETS put it */
  secretsFile?: string;
  /** default os.homedir() */
  userHome?: string;
  /** default os.tmpdir() (and /tmp) */
  tmpDirs?: string[];
  /** more dirs to refuse (e.g. UT_LARK_HOME) */
  extraDeny?: string[];
}

// Credentials and session stores under the user's home. Most hold no images, but a symlinked or renamed key with an
// image extension would still be refused by the magic-byte check; this is the cheap, explicit layer before it.
const HOME_DENY = [
  ".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".password-store", ".netrc",
  ".lark-cli", ".feishu", ".config/lark", ".config/lark-cli", ".config/sbot", ".config/ut", ".config/untread",
  ".config/gcloud", ".config/gh", "Library/Keychains", "Library/Cookies",
];
const HUB_DENY = ["keys", "config", "db", "run", "node", "raw", "backup-staging", "logs", "blobs", "secrets.env"];

/** realpath when it exists (macOS /tmp → /private/tmp), else the resolved path, so a deny entry still matches */
function real(p: string): string {
  try { return realpathSync(p); } catch { return resolve(p); }
}

const within = (dir: string, p: string, orEqual: boolean) => {
  const rel = relative(dir, p);
  if (rel === "") return orEqual;
  return !rel.startsWith("..") && !isAbsolute(rel);
};

export function localImagePolicy(o: LocalImageOpts = {}): LocalImagePolicy {
  const home = o.userHome ?? homedir();
  const tmps = o.tmpDirs ?? [tmpdir(), "/tmp"];
  const deny = HOME_DENY.map((d) => join(home, d));
  if (o.hubHome) deny.push(...HUB_DENY.map((d) => join(o.hubHome!, d)));
  if (o.secretsFile) deny.push(o.secretsFile);
  deny.push(...(o.extraDeny ?? []));
  return { roots: [...new Set([home, ...tmps].map(real))], deny: [...new Set(deny.map(real))] };
}

export type LocalImageCheck =
  | { ok: true; file: string; mime: string }
  | { ok: false; status: 400 | 403 | 404; error: string };

/** The path checks, before opening. Exported for tests. */
export function checkLocalImagePath(raw: string, policy: LocalImagePolicy): LocalImageCheck {
  if (raw.includes("\0")) return { ok: false, status: 400, error: "bad path" };
  let p = raw.trim();
  if (/^file:/i.test(p)) {
    try { p = fileURLToPath(p); } catch { return { ok: false, status: 400, error: "file:// URL must be local" }; }
  }
  if (!isAbsolute(p)) return { ok: false, status: 400, error: "path must be absolute" };
  const mime = LOCAL_IMAGE_MIME[extname(p).toLowerCase()];
  if (!mime) return { ok: false, status: 403, error: "only png, jpg, webp, gif or svg images" };
  let file: string;
  try { file = realpathSync(p); } catch { return { ok: false, status: 404, error: "no such file" }; }
  // a symlink named qr.png pointing at something else is judged by what it points at
  if (LOCAL_IMAGE_MIME[extname(file).toLowerCase()] !== mime) return { ok: false, status: 403, error: "only png, jpg, webp, gif or svg images" };
  if (!policy.roots.some((r) => within(r, file, false))) return { ok: false, status: 403, error: "only images under the home or temp directory" };
  if (policy.deny.some((d) => within(d, file, true))) return { ok: false, status: 403, error: "this directory is off limits" };
  return { ok: true, file, mime };
}

/** Do the first bytes look like `mime`? An image extension on anything else is refused. */
export function sniffImage(head: Buffer, mime: string): boolean {
  const at = (s: string, off = 0) => head.subarray(off, off + s.length).toString("latin1") === s;
  switch (mime) {
    case "image/png": return at("\x89PNG\r\n\x1a\n");
    case "image/jpeg": return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    case "image/gif": return at("GIF87a") || at("GIF89a");
    case "image/webp": return at("RIFF") && at("WEBP", 8);
    case "image/svg+xml": {
      const t = head.toString("utf8").replace(/^\uFEFF/, "").trimStart();
      return t.startsWith("<") && /<svg[\s>]/i.test(t);
    }
    default: return false;
  }
}

const SNIFF = 1024;
const bad = (error: string, status = 400): Out => ({ status, body: { error } });
function parse<T extends z.ZodType>(s: T, v: unknown): z.infer<T> | undefined {
  const r = s.safeParse(v ?? {});
  return r.success ? r.data : undefined;
}

type H = (req: Req, c: Caller, m: RegExpExecArray) => Out;

export function localImageRoutes(o: LocalImageOpts = {}): { method: Req["method"]; path: string; fn: H }[] {
  // built once: home, tmp and deny realpaths don't move while the hub runs
  const policy = localImagePolicy(o);
  return [{ method: "GET", path: "/api/v1/local-image", fn: (req, c) => {
    // the dispatcher's authorize() already keeps nodes off /api/v1; a file reader says so again
    if (c.role !== "client") return bad("only my devices read local images", 403);
    const q = parse(LocalImageQuery, req.query);
    if (!q) return bad("path is an absolute path; offset and len are byte counts");
    const chk = checkLocalImagePath(q.path, policy);
    if (!chk.ok) return bad(chk.error, chk.status);
    let fd: number;
    try { fd = openSync(chk.file, "r"); } catch { return bad("no such file", 404); }
    try {
      const st = fstatSync(fd);
      if (!st.isFile()) return bad("not a file", 403);
      if (st.size > LOCAL_IMAGE_MAX) return bad("image too large", 413);
      const head = Buffer.alloc(Math.min(SNIFF, st.size));
      if (head.length) readSync(fd, head, 0, head.length, 0);
      if (!sniffImage(head, chk.mime)) return bad("content is not that image type", 403);
      const total = st.size;
      const offset = Number(q.offset ?? 0);
      if (offset > total) return bad("offset is past the end");
      const len = Math.max(Math.min(Number(q.len ?? BLOB_CHUNK), BLOB_CHUNK, total - offset), 0);
      const buf = Buffer.alloc(len);
      if (len > 0) readSync(fd, buf, 0, len, offset);
      const end = offset + len;
      const body: LocalImageRes = {
        mime: chk.mime, data_b64: buf.toString("base64"), total,
        next_offset: end < total ? end : null, mtime_ms: Math.max(0, Math.trunc(st.mtimeMs)),
      };
      return { status: 200, body };
    } finally { closeSync(fd); }
  } }];
}
