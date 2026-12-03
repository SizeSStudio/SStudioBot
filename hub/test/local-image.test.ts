// #143: GET /api/v1/local-image — only image files under home / tmp, sensitive dirs refused, client devices only.
// Everything lives in a throwaway temp dir standing in for the user's home; contents are fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Req } from "../../protocol/frames.ts";
import { LocalImageRes } from "../../protocol/api/local-image.ts";
import { ROUTES } from "../../protocol/schemas.ts";
import { openDb } from "../src/db/db.ts";
import { createApi, type DispatchCaller } from "../src/api/index.ts";
import { checkLocalImagePath, localImagePolicy, sniffImage } from "../src/api/local-image.ts";
import { tempHome } from "./helpers.ts";

const CLIENT: DispatchCaller = { device_id: "a".repeat(64), role: "client" };
const NODE: DispatchCaller = { device_id: "b".repeat(64), role: "node" };
let id = 0;
const get = (query: Record<string, string>): Req => ({ t: "req", id: ++id, method: "GET", path: "/api/v1/local-image", query });

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(40, 7)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20, 1)]);
const SVG = Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>');

function setup() {
  const user = realpathSync(mkdtempSync(join(tmpdir(), "ut-li-user-")));
  const outside = realpathSync(mkdtempSync(join(tmpdir(), "ut-li-out-")));
  const hubHome = join(user, "ut-home");
  for (const d of ["Desktop", ".ssh", ".lark-cli", ".config/lark", "ut-home/keys", "ut-home/agent-home/work"]) mkdirSync(join(user, d), { recursive: true });
  const f = (rel: string, b: Buffer) => { const p = join(user, rel); writeFileSync(p, b); return p; };
  const files = {
    qr: f("Desktop/qr.png", PNG),
    cn: f("Desktop/二维码 v2.jpg", JPG),
    svg: f("Desktop/logo.svg", SVG),
    txt: f("Desktop/notes.txt", Buffer.from("hello")),
    fakePng: f("Desktop/fake.png", Buffer.from("-----BEGIN OPENSSH PRIVATE KEY-----\nfictional\n")),
    ssh: f(".ssh/shot.png", PNG),
    lark: f(".lark-cli/qr.png", PNG),
    larkCfg: f(".config/lark/qr.png", PNG),
    hubKey: f("ut-home/keys/hub.png", PNG),
    agentWork: f("ut-home/agent-home/work/chart.png", PNG),
    big: f("Desktop/big.png", Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024)])),
  };
  const out = join(outside, "x.png");
  writeFileSync(out, PNG);
  // symlinks: an image name pointing at a non-image, one into .ssh, one out of the roots
  writeFileSync(join(user, ".ssh/id_demo"), "-----BEGIN OPENSSH PRIVATE KEY-----\nfictional\n");
  symlinkSync(join(user, ".ssh/id_demo"), join(user, "Desktop/key.png"));
  symlinkSync(files.ssh, join(user, "Desktop/via-link.png"));
  symlinkSync(out, join(user, "Desktop/outside.png"));
  // roots: the fake home only (tmpDirs: [] so the fake "outside" dir in the real tmp is outside)
  const opts = { userHome: user, tmpDirs: [], hubHome };
  const h = tempHome("local-image");
  const db = openDb(h.db);
  const api = createApi({ db, blobs: h.blobs, hubSha: () => "testsha", localImage: opts });
  return { user, files, out, opts, api };
}

test("GET /api/v1/local-image: a png under home comes back whole, typed, in chunks", async () => {
  const { files, api } = setup();
  const r = await api.dispatch(get({ path: files.qr }), CLIENT);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const b = LocalImageRes.parse(r.body);
  assert.equal(b.mime, "image/png");
  assert.equal(b.total, PNG.length);
  assert.equal(b.next_offset, null);
  assert.deepEqual(Buffer.from(b.data_b64, "base64"), PNG);
  assert.ok(b.mtime_ms > 0);
  // chunked
  const c1 = LocalImageRes.parse((await api.dispatch(get({ path: files.qr, offset: "0", len: "10" }), CLIENT)).body);
  assert.equal(c1.next_offset, 10);
  const c2 = LocalImageRes.parse((await api.dispatch(get({ path: files.qr, offset: "10" }), CLIENT)).body);
  assert.deepEqual(Buffer.concat([Buffer.from(c1.data_b64, "base64"), Buffer.from(c2.data_b64, "base64")]), PNG);
  assert.equal((await api.dispatch(get({ path: files.qr, offset: "9999" }), CLIENT)).status, 400);
  // file:// URL, non-ASCII + space name, svg, agent work dir inside the hub home
  const viaUrl = await api.dispatch(get({ path: pathToFileURL(files.cn).href }), CLIENT);
  assert.equal(viaUrl.status, 200);
  assert.equal(LocalImageRes.parse(viaUrl.body).mime, "image/jpeg");
  assert.equal(LocalImageRes.parse((await api.dispatch(get({ path: files.svg }), CLIENT)).body).mime, "image/svg+xml");
  assert.equal((await api.dispatch(get({ path: files.agentWork }), CLIENT)).status, 200);
  assert.ok(ROUTES.includes("GET /api/v1/local-image"));
});

test("GET /api/v1/local-image: non-images and sensitive or outside paths are 403", async () => {
  const { user, files, out, api } = setup();
  const status = async (path: string, c = CLIENT) => (await api.dispatch(get({ path }), c)).status;
  assert.equal(await status(files.txt), 403, "not an image extension");
  assert.equal(await status(files.fakePng), 403, ".png that isn't a png");
  assert.equal(await status(files.ssh), 403, "~/.ssh");
  assert.equal(await status(files.lark), 403, "~/.lark-cli");
  assert.equal(await status(files.larkCfg), 403, "~/.config/lark");
  assert.equal(await status(files.hubKey), 403, "hub keys/");
  assert.equal(await status(join(user, "Desktop/key.png")), 403, "symlink to a key");
  assert.equal(await status(join(user, "Desktop/via-link.png")), 403, "symlink into .ssh");
  assert.equal(await status(join(user, "Desktop/outside.png")), 403, "symlink out of home");
  assert.equal(await status(out), 403, "outside home and tmp");
  assert.equal(await status(join(user, "Desktop/../.ssh/shot.png")), 403, "dot-dot into .ssh");
  assert.equal(await status(files.big), 413);
  assert.equal(await status(join(user, "Desktop/missing.png")), 404);
  assert.equal(await status("Desktop/qr.png"), 400, "relative");
  assert.equal(await status("file://evil.invalid/qr.png"), 400, "remote file URL");
  assert.equal((await api.dispatch(get({}), CLIENT)).status, 400);
  assert.equal(await status(files.qr, NODE), 403, "a node can't read the owner's files");
});

test("localImagePolicy: home + tmp roots by default; hub home private dirs and secrets refused", () => {
  const { user, opts } = setup();
  const p = localImagePolicy({ ...opts, secretsFile: join(user, "elsewhere/secrets.env") });
  assert.deepEqual(p.roots, [user]);
  for (const d of [".ssh", ".lark-cli", ".feishu", ".config/lark", "ut-home/keys", "ut-home/config", "ut-home/db", "elsewhere/secrets.env"]) {
    assert.ok(p.deny.includes(join(user, d)), d);
  }
  const dflt = localImagePolicy();
  assert.ok(dflt.roots.includes(realpathSync(tmpdir())));
  assert.equal(checkLocalImagePath("/x/a\0.png", p).ok, false);
});

test("sniffImage: magic bytes per type", () => {
  assert.equal(sniffImage(PNG, "image/png"), true);
  assert.equal(sniffImage(JPG, "image/jpeg"), true);
  assert.equal(sniffImage(Buffer.from("GIF89a..."), "image/gif"), true);
  assert.equal(sniffImage(Buffer.from("RIFF\0\0\0\0WEBPVP8 "), "image/webp"), true);
  assert.equal(sniffImage(Buffer.from("\uFEFF  <svg viewBox='0 0 1 1'/>"), "image/svg+xml"), true);
  assert.equal(sniffImage(Buffer.from("<html><body>hi</body></html>"), "image/svg+xml"), false);
  assert.equal(sniffImage(JPG, "image/png"), false);
  assert.equal(sniffImage(Buffer.alloc(0), "image/png"), false);
});
