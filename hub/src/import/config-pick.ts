// `sbot import config --pick` (09 「重建数据」 config 行): config is rebuilt from seed, then I pick, file by file,
// what to carry over from the old home. The hub only reads <old home>/config/; taking a file goes through
// saveConfigText like any other edit (hash check, schema, widening, git commit, config_changes).
//   feishu.yaml  → channels.yaml (admin_chat, workbench_chat; outlets kept or defaulted; mode shadow until W7 ※)
//   worker.yaml  → a node.yaml snippet, printed only: node.yaml lives on the node machine (05), the hub never writes it
// Diffs go to the CLI's terminal only; nothing of a file's content is logged.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse, parseDocument, stringify } from "yaml";
import { CONFIG_FILES } from "../config/schemas.ts";
import { readConfigFile } from "../config/write.ts";

export interface PickEntry {
  /** the old file's name */
  from: string;
  /** what it becomes here; null = can't be taken (unknown, or printed only) */
  file: string | null;
  /** the text that would be written (or, for node.yaml, printed) */
  text: string;
  current: { text: string; hash: string; exists: boolean } | null;
  diff: string;
  same: boolean;
  note?: string;
}

/** a small line diff (LCS), enough for config files; `-` current, `+` proposed */
export function lineDiff(a: string, b: string): string {
  const x = a.split("\n"), y = b.split("\n");
  if (x.length * y.length > 4_000_000) return `(文件太长，不出逐行差异：现在 ${x.length} 行，带过来 ${y.length} 行)`;
  const n = x.length, m = y.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i]![j] = x[i] === y[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const out: string[] = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) { out.push(`  ${x[i]}`); i++; j++; }
    else if (j < m && (i >= n || L[i]![j + 1]! >= L[i + 1]![j]!)) out.push(`+ ${y[j++]}`);
    else out.push(`- ${x[i++]}`);
  }
  // only the changed lines with two of context
  const keep = new Set<number>();
  out.forEach((l, k) => { if (!l.startsWith("  ")) for (let d = -2; d <= 2; d++) keep.add(k + d); });
  const lines: string[] = [];
  let last = -2;
  out.forEach((l, k) => { if (!keep.has(k)) return; if (k > last + 1 && lines.length) lines.push("  …"); lines.push(l); last = k; });
  return lines.join("\n");
}

/** feishu.yaml {admin_chat, workbench_chat} into channels.yaml, keeping whatever channels.yaml already says otherwise */
export function feishuToChannels(oldText: string, currentText: string): string {
  const old = (parse(oldText) ?? {}) as Record<string, unknown>;
  const doc = parseDocument(currentText || "{}");
  if (!doc.has("outlets")) doc.set("outlets", { main: ["client", "feishu:dm"], admin: ["client", "feishu:chat:admin"] });
  for (const k of ["admin_chat", "workbench_chat"] as const) if (typeof old[k] === "string" && old[k]) doc.setIn(["feishu", k], old[k]);
  // shadow until the cut-over (09 「测试 home 里的飞书」): no long connection, nothing sent; W7 flips it to live ※
  if (!doc.hasIn(["feishu", "mode"])) doc.setIn(["feishu", "mode"], "shadow");
  return doc.toString();
}

/** worker.yaml's keys as a node.yaml snippet to paste on the node machine (05 配置); sandbox mode has no successor */
export function workerToNode(oldText: string): string {
  const w = (parse(oldText) ?? {}) as Record<string, unknown>;
  const lines = ["# 从旧 worker.yaml 转来。hub 不写这个文件：要用就放到节点机器的 ~/.config/sbot-node/node.yaml（05 配置）"];
  if (w.default_mode !== undefined) lines.push(`# default_mode: ${String(w.default_mode)} → 新节点没有这一项（沙箱模式见 05 Linux 主机模式）`);
  if (w.path !== undefined) lines.push("# path → 节点进程的 PATH（agent 按 PATH 探测）；或写进 agents.<名字>.bin 的绝对路径");
  if (w.skills !== undefined) lines.push("# skills → 各 agent 自己的设置（Claude Code 的 skills 目录等）");
  if (w.ssh_hosts !== undefined) lines.push("# ssh_hosts → 节点机器自己的 ~/.ssh/config");
  const keep: Record<string, unknown> = {};
  for (const k of ["path", "skills", "ssh_hosts"]) if (w[k] !== undefined) keep[k] = w[k];
  if (Object.keys(keep).length) lines.push("# 旧值（参考）：", ...stringify(keep).trimEnd().split("\n").map((l) => `#   ${l}`));
  lines.push("agents: {}   # 不写就按 PATH 探测", "workdirs: []");
  return lines.join("\n") + "\n";
}

/** every yaml in <old home>/config, with what taking it would change */
export function scanConfig(oldHome: string): PickEntry[] {
  const dir = join(oldHome, "config");
  if (!existsSync(dir)) throw new Error(`旧 home 里没有 config/：${dir}`);
  const out: PickEntry[] = [];
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".yaml")).sort()) {
    const oldText = readFileSync(join(dir, name), "utf8");
    if (name === "worker.yaml") {
      out.push({ from: name, file: null, text: workerToNode(oldText), current: null, diff: "", same: false, note: "node.yaml 在节点机器上，这里只打印" });
      continue;
    }
    const file = name === "feishu.yaml" ? "channels.yaml" : name;
    if (!CONFIG_FILES.includes(file)) {
      out.push({ from: name, file: null, text: "", current: null, diff: "", same: false, note: "新主不认这个文件，不带" });
      continue;
    }
    const cur = readConfigFile(file);
    const text = name === "feishu.yaml" ? feishuToChannels(oldText, cur.exists ? cur.text : "") : oldText;
    out.push({
      from: name, file, text, current: { text: cur.text, hash: cur.hash, exists: cur.exists },
      diff: lineDiff(cur.text, text), same: cur.exists && cur.text === text,
      ...(name === "feishu.yaml" ? { note: "转成 channels.yaml" } : cur.exists ? {} : { note: "这里还没有这个文件（现在是 seed 模板）" }),
    });
  }
  return out;
}
