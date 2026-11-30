import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db/db.ts";
import { releaseNotice } from "../src/release.ts";

const sha = (c: string) => c.repeat(40);
function release(dir: string, head: string, hist: string[], rollbackFrom?: string) {
  writeFileSync(join(dir, "REVISION"), `${head}\n2026-01-01T00:00:00Z\nsubject of ${head.slice(0, 3)}\n`);
  writeFileSync(join(dir, "HISTORY"), hist.map((h) => `${h} change ${h.slice(0, 3)}`).join("\n") + "\n");
  if (rollbackFrom) writeFileSync(join(dir, "ROLLBACK_FROM"), rollbackFrom + "\n");
}

test("release notice: first deploy, quiet restart, update lists the new commits, rollback warns once", () => {
  const db = openDb(":memory:");
  const dev = mkdtempSync(join(tmpdir(), "sbot-rel-dev-"));
  assert.equal(releaseNotice(db, dev), null, "a dev checkout (no REVISION) says nothing");

  const a = mkdtempSync(join(tmpdir(), "sbot-rel-a-"));
  release(a, sha("a"), [sha("a")]);
  assert.match(releaseNotice(db, a)!, /已部署.*aaaaaaa/);
  assert.equal(releaseNotice(db, a), null, "same sha again: a restart stays quiet");

  const c = mkdtempSync(join(tmpdir(), "sbot-rel-c-"));
  release(c, sha("c"), [sha("c"), sha("b"), sha("a")]);
  const up = releaseNotice(db, c)!;
  assert.match(up, /已更新\*\* `aaaaaaa` → `ccccccc`/);
  assert.match(up, /ccccccc.*\n.*bbbbbbb/);
  assert.doesNotMatch(up, /- `aaaaaaa`/);

  release(a, sha("a"), [sha("a")], sha("d"));
  assert.match(releaseNotice(db, a)!, /更新没成功[\s\S]*ddddddd[\s\S]*sbot-hub/);
  assert.equal(releaseNotice(db, a), null, "the same failed sha is told once");
});
