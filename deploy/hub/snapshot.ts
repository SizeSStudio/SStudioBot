// The old core's state as `sbot import` reads it (09 「sbot import」 输入, 11 cutover): one VACUUM INTO copy of the db
// plus config/ and imports/, all from the same moment. Run as the old core's account (sbot), no dependencies:
//   /opt/node/bin/node deploy/hub/snapshot.ts <old home> <new empty dir>
// The source db is opened read-only and only read (VACUUM INTO writes the copy, never the source); the copy is a
// rollback-journal db, so `import` opening it read-only leaves no -wal/-shm next to it. Prints sizes and counts only.
import { DatabaseSync } from "node:sqlite";
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";

const [oldArg, outArg] = process.argv.slice(2);
if (!oldArg || !outArg) { console.error("usage: snapshot.ts <old home> <new empty dir>"); process.exit(64); }
const old = realpathSync(resolve(oldArg));
const out = resolve(outArg);
const src = join(old, "db", "sbot.db");
if (!existsSync(src)) { console.error(`no ${src}`); process.exit(1); }
// the copy must not land inside the old home's db/, config/ or imports/ (it would end up in its own next snapshot)
for (const d of ["db", "config", "imports"]) {
  const p = join(old, d) + sep;
  if ((out + sep).startsWith(p)) { console.error(`out dir is inside the old home's ${d}/`); process.exit(64); }
}
if (existsSync(out) && readdirSync(out).length) { console.error(`${out} is not empty`); process.exit(1); }
mkdirSync(out, { recursive: true, mode: 0o700 });

const t0 = Date.now();
const db = new DatabaseSync(src, { readOnly: true });
const tables = ["messages", "events", "approvals", "outbox"].map((t) => {
  try { return `${t} ${(db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n}`; } catch { return `${t} -`; }
});
db.exec(`VACUUM INTO '${join(out, "sbot.db").replace(/'/g, "''")}'`);
db.close();
for (const d of ["config", "imports"]) if (existsSync(join(old, d))) cpSync(join(old, d), join(out, d), { recursive: true, preserveTimestamps: true });

const copy = new DatabaseSync(join(out, "sbot.db"), { readOnly: true });
const mode = (copy.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode;
const ok = (copy.prepare("PRAGMA quick_check").get() as { quick_check: string }).quick_check;
copy.close();
const files = (d: string) => (existsSync(join(out, d)) ? readdirSync(join(out, d), { recursive: true }).length : 0);
console.log(JSON.stringify({
  snapshot: out, ms: Date.now() - t0, bytes: statSync(join(out, "sbot.db")).size, journal_mode: mode, quick_check: ok,
  rows: tables.join(", "), config_files: files("config"), import_files: files("imports"),
}));
if (mode === "wal" || ok !== "ok") { console.error("snapshot is not usable (wal copy or failed quick_check)"); process.exit(1); }
