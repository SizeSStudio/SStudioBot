// Dress rehearsal only (w7-dress.sh): `sbot import config --pick` with the answers the cutover runbook gives
// (docs/tech/11 step C3), so the rehearsal takes the same files the same way. Run as sbot with SBOT_HOME set:
//   node hub/test/w7-pick.ts <old home snapshot>
// models.yaml is taken with the runbook's tiers.bulk block added (BULK_BASE_URL / BULK_AUTH, Qwen, thinking_budget);
// groups.yaml is taken with `reviewed: false` so the observer stays off the live chats while the old core runs
// (the cutover itself takes it as it is). Prints file headers and decisions only, never a diff.
import { run } from "../src/cli.ts";

const oldHome = process.argv[2];
if (!oldHome) { console.error("usage: w7-pick.ts <old home snapshot>"); process.exit(64); }
const BULK_MODEL = process.env.W7_BULK_MODEL ?? "westwell/qwen3.8-flash-next";

/** the block the runbook (11 C3) adds to models.yaml; prices are the gateway's missing ones, assumed ※ */
const bulkBlock = (model = BULK_MODEL) => ({
  endpoint: `  bulk:                 # 导入的历史分拣（09 sbot import，08 W6 导入演练）\n    base_url: secret:BULK_BASE_URL\n    auth: bearer\n    key_ref: BULK_AUTH\n\n`,
  tier: `  bulk:                 # 导入的历史分拣；在线分拣照旧 light\n    endpoint: bulk\n    model: ${model}\n    price: { in: 0.05, out: 0.4 }    # ※ 网关没列价，假定\n    thinking_budget: 2048            # 不配会把大批次的输出全花在思考上（08）\n`,
});

const take: Record<string, string> = { "feishu.yaml": "t", "groups.yaml": "e", "people.yaml": "t", "self.yaml": "t", "sources.yaml": "t", "models.yaml": "e" };
let cur = "";
const out = (s: string) => {
  const m = /━━ ([\w.-]+\.yaml)/.exec(s);
  if (m) { cur = m[1]!; console.log(s.split("\n").find((l) => l.startsWith("━━"))); return; }
  if (/^(带了|不带|内容一样|和这里一样|注意)/.test(s.trim())) console.log("  " + s.trim().replace(/\n\s*/g, " | "));
};
const io = {
  async ask() { const a = take[cur] ?? "s"; console.log(`  answer ${a}`); return a; },
  async edit(text: string) {
    if (cur === "groups.yaml") {
      const t = text.replace(/^reviewed:\s*true\s*$/m, "reviewed: false");
      return t;
    }
    if (cur !== "models.yaml") return text;
    if (/^\s+bulk:/m.test(text)) return text;   // already has one: take it as it is
    const b = bulkBlock();
    let t = text.replace(/^endpoints:\s*$/m, (h) => `${h}\n${b.endpoint.trimEnd()}\n`);
    t = t.replace(/^tiers:\s*$/m, (h) => `${h}\n${b.tier}`);
    if (t === text || !/^\s+thinking_budget:/m.test(t)) throw new Error("models.yaml: endpoints: / tiers: not found");
    return t;
  },
};
process.exit(await run(["import", "config", "--pick", "--old-home", oldHome], out, (s: string) => console.error(s), io));
