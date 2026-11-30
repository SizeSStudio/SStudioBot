import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tempHome } from "./helpers.ts";
import { Usage, parseArgs, run } from "../src/cli.ts";
import { boot } from "../src/main.ts";

test("parseArgs: config show|edit <file>", () => {
  assert.deepEqual(parseArgs(["config", "show", "channels.yaml"]), { cmd: "config", sub: "show", file: "channels.yaml" });
  assert.deepEqual(parseArgs(["config", "edit", "models.yaml"]), { cmd: "config", sub: "edit", file: "models.yaml" });
  for (const bad of [["config"], ["config", "show"], ["config", "rm", "a.yaml"], ["config", "show", "../x.yaml"], ["config", "show", "a.yaml", "b"]]) assert.throws(() => parseArgs(bad), Usage, bad.join(" "));
});

// the cutover's shadow → live (11 C7): a widening is only saved after a yes to the exact list
test("config edit: hash, widening asked, no = not saved, yes = saved, restart note", async () => {
  const h = tempHome("cfgcli");
  process.env.SBOT_HOME = h.root;
  // proxy on any port: cli.test.ts boots on the default 7811 in a parallel process
  const hub = await boot(h, { proxyPort: 0 });
  try {
    const out: string[] = [], err: string[] = [];
    const io = (text: string, answer = "n") => ({ edit: async () => text, ask: async () => answer, plan: async () => "n", sleep: async () => {} });
    const file = () => readFileSync(join(h.config, "channels.yaml"), "utf8");

    assert.equal(await run(["config", "edit", "channels.yaml"], (s) => out.push(s), (s) => err.push(s), io("feishu:\n  mode: shadow\n") as never), 0, err.join("\n"));
    assert.match(file(), /mode: shadow/);
    assert.equal(await run(["config", "show", "channels.yaml"], (s) => out.push(s), (s) => err.push(s)), 0);
    assert.match(out.at(-1)!, /mode: shadow/);

    out.length = 0;
    assert.equal(await run(["config", "edit", "channels.yaml"], (s) => out.push(s), (s) => err.push(s), io("feishu:\n  mode: live\n", "n") as never), 1);
    assert.match(out.join("\n"), /飞书从 shadow 改成 live/);
    assert.match(out.join("\n"), /没存/);
    assert.match(file(), /mode: shadow/);

    out.length = 0;
    assert.equal(await run(["config", "edit", "channels.yaml"], (s) => out.push(s), (s) => err.push(s), io("feishu:\n  mode: live\n", "y") as never), 0, err.join("\n"));
    assert.match(file(), /mode: live/);
    assert.match(out.join("\n"), /放宽 1 项/);
    assert.match(out.join("\n"), /重启 hub 才生效/);

    // unchanged text never reaches the hub
    out.length = 0;
    assert.equal(await run(["config", "edit", "channels.yaml"], (s) => out.push(s), (s) => err.push(s), io(file()) as never), 0);
    assert.match(out.join("\n"), /没改/);

    // self.yaml is the hub's to refuse (only the console edits it)
    assert.equal(await run(["config", "show", "self.yaml"], () => {}, (s) => err.push(s)), 1);
  } finally { await hub.close(); }
});
