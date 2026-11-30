// What the admin outlet hears when the running commit changes (10 「release.ts」, ported from core/src/release.ts):
// from the files sbot-deploy writes into a release root (REVISION, HISTORY, ROLLBACK_FROM). A dev checkout has none
// of them: quiet. Remembers what it said in kv, so a plain restart says nothing. W7 acceptance's 「管理群收到上线通知」.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "./db/db.ts";

const read = (dir: string, f: string) => { const p = join(dir, f); return existsSync(p) ? readFileSync(p, "utf8").trim() : ""; };
const short = (sha: string) => `\`${sha.slice(0, 7)}\``;

/** The notice for this start, or null. */
export function releaseNotice(db: Db, appDir: string, unit = "sbot-hub"): string | null {
  const [sha, , ...rest] = read(appDir, "REVISION").split("\n");
  if (!sha) return null;
  const subject = rest.join(" ");
  const last = db.kvGet("release.sha");
  db.kvSet("release.sha", sha);
  // sbot-deploy leaves ROLLBACK_FROM in the release it went back to
  const failed = read(appDir, "ROLLBACK_FROM");
  if (failed && failed !== sha && db.kvGet("release.failed_seen") !== failed) {
    db.kvSet("release.failed_seen", failed);
    return `**⚠️ 更新没成功**\n${short(failed)} 没起来，已退回 ${short(sha)} ${subject}\n服务器上 \`sbot-deploy --status\` 和 \`journalctl -u ${unit}\` 有详情。`;
  }
  if (last === sha) return null;
  const hist = read(appDir, "HISTORY").split("\n").filter(Boolean).map((l) => ({ sha: l.slice(0, 40), subject: l.slice(41) }));
  const i = last ? hist.findIndex((h) => h.sha === last) : -1;
  const fresh = i > 0 ? hist.slice(0, i) : hist.slice(0, 1);
  const lines = fresh.slice(0, 10).map((h) => `- ${short(h.sha)} ${h.subject}`);
  if (fresh.length > 10) lines.push(`- ……还有 ${fresh.length - 10} 条`);
  const head = !last ? `**⬆️ 已部署** ${short(sha)}`
    : i > 0 ? `**⬆️ 已更新** ${short(last)} → ${short(sha)}`
    : `**↩️ 已切到** ${short(sha)}（之前是 ${short(last)}）`;
  return `${head}\n${lines.join("\n")}`;
}
