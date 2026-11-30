// `sbot config show|edit <file>` (03 「cli」): a config file from the machine itself, over hub-admin.sock, through the
// same route a client's editor uses (PUT /api/v1/config/:file → config/edit.ts → saveConfigText). So a hand edit on the
// server still goes hash check → schema → widening → commit → config_changes → admin notice, and a widening is only
// saved after I say yes to the exact list. The cutover's Feishu shadow → live (11 C7) is this command. A file whose
// change only takes effect at start (channels.yaml mode, console.yaml relay) needs a hub restart; it says so.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { adminRequest } from "../admin-socket.ts";
import { home } from "../home.ts";

export type ConfigCmd = { cmd: "config"; sub: "show" | "edit"; file: string };

export function parseConfig(rest: string[], usage: (m: string) => Error): ConfigCmd {
  const [sub, file, ...more] = rest;
  if ((sub !== "show" && sub !== "edit") || !file || more.length) throw usage("config show <文件> | config edit <文件>");
  if (!/^[a-z][a-z0-9_-]*\.yaml$/.test(file)) throw usage("文件名是 config/ 里的一个，比如 channels.yaml");
  return { cmd: "config", sub, file };
}

/** the terminal side: tests replace both */
export interface ConfigIo {
  ask(q: string): Promise<string>;
  edit(text: string): Promise<string>;
}

const ttyIo = (): ConfigIo => ({
  async ask(q) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try { return (await rl.question(q)).trim(); } finally { rl.close(); }
  },
  async edit(text) {
    // a private temp dir, gone right after: the file may hold people or self data
    const dir = mkdtempSync(join(tmpdir(), "sbot-config-"));
    const f = join(dir, "edit.yaml");
    try {
      writeFileSync(f, text, { mode: 0o600 });
      const r = spawnSync(process.env.VISUAL || process.env.EDITOR || "vi", [f], { stdio: "inherit" });
      if (r.status !== 0) throw new Error("编辑器没正常退出，没存");
      return readFileSync(f, "utf8");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
});

/** read at start only (main.ts, plugin.ts): saving them changes nothing until the hub restarts */
const AT_START: Record<string, string> = {
  "channels.yaml": "飞书的 mode（shadow / live）",
  "console.yaml": "relay 的开关和地址",
};

type Print = (s: string) => unknown;
type Body = { error?: string; need_ack?: string[]; yaml?: string; hash?: string; changed?: boolean; widened?: string[] };

export async function configCmd(c: ConfigCmd, x: { out: Print; err: Print; io?: ConfigIo }): Promise<number> {
  const { out, err } = x, io = x.io ?? ttyIo(), run = home().run;
  const path = `/api/v1/config/${encodeURIComponent(c.file)}`;
  const call = async (method: "GET" | "PUT", body?: unknown) => {
    try { const r = await adminRequest(run, method, path, body); return { status: r.status, body: (r.body ?? {}) as Body }; }
    catch (e) { err(String((e as Error).message)); return undefined; }
  };
  const cur = await call("GET");
  if (!cur) return 1;
  if (cur.status !== 200) { err(cur.body.error ?? `hub 回了 ${cur.status}`); return 1; }
  const text = String(cur.body.yaml ?? ""), hash = String(cur.body.hash ?? "");
  if (c.sub === "show") { out(text.endsWith("\n") ? text.slice(0, -1) : text); return 0; }

  let next: string;
  try { next = await io.edit(text); } catch (e) { err(String((e as Error).message)); return 1; }
  if (next === text) { out("没改，没存。"); return 0; }
  let r = await call("PUT", { yaml: next, hash });
  if (!r) return 1;
  if (r.status === 409 && Array.isArray(r.body.need_ack)) {
    out(`这次改动放宽了限制：\n${r.body.need_ack.map((w) => `  - ${w}`).join("\n")}`);
    const a = (await io.ask("确认这些放宽、存下来？[y/N] ")).toLowerCase();
    if (a !== "y" && a !== "yes") { out("没存。"); return 1; }
    r = await call("PUT", { yaml: next, hash, ack: r.body.need_ack });
    if (!r) return 1;
  }
  if (r.status !== 200) { err(r.body.error ?? `hub 回了 ${r.status}`); return 1; }
  out(r.body.changed === false ? "内容一样，没存。" : `存了 ${c.file}${r.body.widened?.length ? `（放宽 ${r.body.widened.length} 项，管理通知照发）` : ""}。`);
  if (r.body.changed !== false && AT_START[c.file]) out(`${AT_START[c.file]}只在启动时读：重启 hub 才生效（服务器上 systemctl restart sbot-hub）。`);
  return 0;
}
