// The morning job's facts on the hub's own schema (found by smoke-w5: the text read core's tasks.question, threw, and the
// morning job never put anything in the DM). Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ambientHome } from "./helpers.ts";
import { ensureConfigRepo } from "../src/config/seed.ts";
import { loadAll } from "../src/config/load.ts";
import { morningText } from "../src/ledgers/morning.ts";

test("morningText builds on the hub schema with open and finished tasks", async () => {
  const { h, db } = await ambientHome("morning-text");
  await ensureConfigRepo(h.config);
  loadAll();
  const now = Date.now();
  db.run("INSERT INTO tasks(id, goal, status, ts) VALUES ('t1', '虚构：整理发票', 'waiting', ?)", now - 3600_000);
  db.run("INSERT INTO tasks(id, goal, status, ts, ended) VALUES ('t2', '虚构：改合同模板', 'done', ?, ?)", now - 7200_000, now - 600_000);
  const text = morningText(now);
  assert.match(text, /#t1 waiting：虚构：整理发票/);
  assert.match(text, /#t2 完成：虚构：改合同模板/);
});
