import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db/db.ts";
import { createThreadAutoTitler } from "../src/api/auto-title.ts";

function setupDb() {
  const dir = mkdtempSync(join(tmpdir(), "ut-autotitle-"));
  return openDb(join(dir, "hub.db"));
}

describe("createThreadAutoTitler", () => {
  it("generates title and classifies into matching active matter using light tier", async () => {
    const db = setupDb();
    try {
      const now = Date.now();
      db.run(
        "INSERT INTO matters(id, title, domain, status, keys_json, last_activity_at, opened_at) VALUES (?,?,?,?,?,?,?)",
        7, "UnTread 桌面端迭代", "work", "active", JSON.stringify(["desktop", "sidebar"]), now, now,
      );
      db.run(
        "INSERT INTO threads(id, lane, kind, domain, title, matter_id, created_at, last_item_at) VALUES (?,?,?,?,?,?,?,?)",
        "th_abc123", "console:t:th_abc123", "general", "work", null, null, now, now,
      );
      db.run(
        "INSERT INTO inbox(source, source_msg_id, lane, kind, payload_json, status, ts) VALUES (?,?,?,?,?,?,?)",
        "device:d1", "op1", "console:t:th_abc123", "user", JSON.stringify({ text: "帮我给桌面端加个自动取名功能" }), "done", now,
      );
      db.run(
        "INSERT INTO outbox(lane, channel, kind, target_json, payload, status, ts) VALUES (?,?,?,?,?,?,?)",
        "console:t:th_abc123", "client", "text", "{}", "好的，我来用 light 档位实现自动取名与事项归档。", "sent", now,
      );

      let calledTier = "";
      const autoTitle = createThreadAutoTitler(db, async (o) => {
        calledTier = o.tier;
        return { title: "「桌面端自动取名与归档」", matter_id: 7 };
      });

      const res = await autoTitle({ lane: "console:t:th_abc123", runId: "r1", status: "done" });
      assert.equal(calledTier, "light");
      assert.deepEqual(res, { title: "「桌面端自动取名与归档」", matter_id: 7 });

      const row = db.one<{ title: string | null; matter_id: number | null; kind: string }>(
        "SELECT title, matter_id, kind FROM threads WHERE id = ?",
        "th_abc123",
      );
      assert.equal(row?.title, "「桌面端自动取名与归档」");
      assert.equal(row?.matter_id, 7);
      assert.equal(row?.kind, "matter");
    } finally {
      db.close();
    }
  });

  it("does not overwrite a title manually set before light model resolves", async () => {
    const db = setupDb();
    try {
      const now = Date.now();
      db.run(
        "INSERT INTO threads(id, lane, kind, domain, title, matter_id, created_at, last_item_at) VALUES (?,?,?,?,?,?,?,?)",
        "th_manual", "console:t:th_manual", "general", "work", null, null, now, now,
      );
      db.run(
        "INSERT INTO inbox(source, source_msg_id, lane, kind, payload_json, status, ts) VALUES (?,?,?,?,?,?,?)",
        "device:d1", "op2", "console:t:th_manual", "user", JSON.stringify({ text: "测试手动改名" }), "done", now,
      );

      const autoTitle = createThreadAutoTitler(db, async () => {
        // Simulate user renaming while model call is in flight
        db.run("UPDATE threads SET title = ? WHERE id = ?", "我自己起的名字", "th_manual");
        return { title: "模型生成的名字", matter_id: 999 };
      });

      const res = await autoTitle({ lane: "console:t:th_manual", runId: "r2", status: "done" });
      assert.deepEqual(res, { title: null, matter_id: null });

      const row = db.one<{ title: string | null; matter_id: number | null }>(
        "SELECT title, matter_id FROM threads WHERE id = ?",
        "th_manual",
      );
      assert.equal(row?.title, "我自己起的名字");
      assert.equal(row?.matter_id, null);
    } finally {
      db.close();
    }
  });

  it("skips console:main and non-done runs", async () => {
    const db = setupDb();
    try {
      let calls = 0;
      const autoTitle = createThreadAutoTitler(db, async () => {
        calls++;
        return { title: "should not run", matter_id: null };
      });
      await autoTitle({ lane: "console:main", runId: "r3", status: "done" });
      await autoTitle({ lane: "console:t:th_err", runId: "r4", status: "failed" });
      await autoTitle({ lane: "feishu:dm:owner", runId: "r5", status: "done" });
      await autoTitle({ lane: "task:t1", runId: "r6", status: "done" });
      assert.equal(calls, 0);
    } finally {
      db.close();
    }
  });

  it("titles a feishu:wb topic from its root post and keeps kind 'feishu'", async () => {
    const db = setupDb();
    try {
      const now = Date.now();
      db.run(
        "INSERT INTO matters(id, title, domain, status, keys_json, last_activity_at, opened_at) VALUES (?,?,?,?,?,?,?)",
        3, "UnTread 对话侧栏", "work", "active", null, now, now,
      );
      db.run(
        "INSERT INTO matters(id, title, domain, status, keys_json, last_activity_at, opened_at) VALUES (?,?,?,?,?,?,?)",
        4, "私事：体检", "personal", "active", null, now, now,
      );
      db.run(
        "INSERT INTO threads(id, lane, kind, domain, title, matter_id, created_at, last_item_at) VALUES (?,?,?,?,?,?,?,?)",
        "th_wb1", "feishu:wb:om_root1", "feishu", "work", null, null, now, now,
      );
      // the owner's first reply in a topic a bot opened: the root post rides along as root_context
      db.run(
        "INSERT INTO inbox(source, source_msg_id, lane, kind, payload_json, status, ts) VALUES (?,?,?,?,?,?,?)",
        "feishu", "om_reply1", "feishu:wb:om_root1", "user", JSON.stringify({
          text: "这个先看一下", root_id: "om_root1",
          root_context: { message_id: "om_root1", text: "[GitHub] Issue #42 opened: 侧边栏话题全部无标题", source: "api" },
        }), "done", now,
      );
      db.run(
        "INSERT INTO inbox(source, source_msg_id, lane, kind, payload_json, status, ts) VALUES (?,?,?,?,?,?,?)",
        "feishu", "om_cmd", "feishu:wb:om_root1", "command", JSON.stringify({ text: "/stop" }), "done", now + 1,
      );
      db.run(
        "INSERT INTO outbox(lane, channel, kind, target_json, payload, status, ts) VALUES (?,?,?,?,?,?,?)",
        "feishu:wb:om_root1", "feishu", "card", "{}", "看了，是 auto-title 只认 console:t 的缘故。", "sent", now,
      );

      let prompt = "";
      let tier = "";
      const autoTitle = createThreadAutoTitler(db, async (o) => {
        tier = o.tier;
        prompt = String(o.user);
        return { title: "#42 侧边栏话题无标题", matter_id: 3 };
      });
      const res = await autoTitle({ lane: "feishu:wb:om_root1", runId: "r7", status: "done" });
      assert.equal(tier, "light");
      assert.deepEqual(res, { title: "#42 侧边栏话题无标题", matter_id: 3 });
      assert.match(prompt, /Issue #42 opened/);
      assert.match(prompt, /这个先看一下/);
      assert.match(prompt, /auto-title 只认 console:t/);
      assert.doesNotMatch(prompt, /\/stop/);
      assert.doesNotMatch(prompt, /私事：体检/, "a work-group topic is never offered a personal matter");

      const row = db.one<{ title: string | null; matter_id: number | null; kind: string; domain: string }>(
        "SELECT title, matter_id, kind, domain FROM threads WHERE id = ?",
        "th_wb1",
      );
      assert.equal(row?.title, "#42 侧边栏话题无标题");
      assert.equal(row?.matter_id, 3);
      assert.equal(row?.kind, "feishu");
      assert.equal(row?.domain, "work");
    } finally {
      db.close();
    }
  });

  it("backfillUntitled titles open untitled console:t and feishu:wb threads, newest first", async () => {
    const db = setupDb();
    try {
      const now = Date.now();
      const thread = (id: string, lane: string, kind: string, title: string | null, status: string, at: number, text: string | null) => {
        db.run(
          "INSERT INTO threads(id, lane, kind, domain, title, matter_id, status, created_at, last_item_at) VALUES (?,?,?,?,?,?,?,?,?)",
          id, lane, kind, "work", title, null, status, at, at,
        );
        if (text) {
          db.run(
            "INSERT INTO inbox(source, source_msg_id, lane, kind, payload_json, status, ts) VALUES (?,?,?,?,?,?,?)",
            "x", `m_${id}`, lane, "user", JSON.stringify({ text }), "done", at,
          );
        }
      };
      thread("th_old", "console:t:th_old", "general", null, "open", now - 3000, "旧对话：整理周报");
      thread("th_wb", "feishu:wb:om_2", "feishu", "  ", "open", now - 1000, "工作群：部署失败排查");
      thread("th_new", "console:t:th_new", "general", null, "open", now, "新对话：写测试");
      thread("th_named", "console:t:th_named", "general", "已经有名字", "open", now, "不该动");
      thread("th_arch", "console:t:th_arch", "general", null, "archived", now, "收起的不动");
      thread("th_main", "console:main", "general", null, "open", now, "主对话不动");
      thread("th_dm", "feishu:dm:owner", "feishu", null, "open", now, "私聊不动");

      const seen: string[] = [];
      const autoTitle = createThreadAutoTitler(db, async (o) => {
        const m = /(旧对话|工作群|新对话|不该动|收起的不动|主对话不动|私聊不动)/.exec(String(o.user));
        seen.push(m?.[1] ?? "?");
        return { title: `${m?.[1]}标题`, matter_id: null };
      });

      // limit 2: only the two most recent candidates
      assert.equal(await autoTitle.backfillUntitled(2), 2);
      assert.deepEqual(seen, ["新对话", "工作群"]);
      // the rest on the next sweep; threads already tried aren't sent again
      assert.equal(await autoTitle.backfillUntitled(), 1);
      assert.deepEqual(seen, ["新对话", "工作群", "旧对话"]);

      const titles = Object.fromEntries(
        db.all<{ id: string; title: string | null; kind: string }>("SELECT id, title, kind FROM threads").map((r) => [r.id, r.title]),
      );
      assert.equal(titles.th_new, "新对话标题");
      assert.equal(titles.th_wb, "工作群标题");
      assert.equal(titles.th_old, "旧对话标题");
      assert.equal(titles.th_named, "已经有名字");
      assert.equal(titles.th_arch, null);
      assert.equal(titles.th_main, null);
      assert.equal(titles.th_dm, null);
      assert.equal(db.one<{ kind: string }>("SELECT kind FROM threads WHERE id = 'th_wb'")?.kind, "feishu");
    } finally {
      db.close();
    }
  });

  it("backfillUntitled keeps going past a failing model call and stops once stopped", async () => {
    const db = setupDb();
    try {
      const now = Date.now();
      for (const [id, at] of [["th_a", now], ["th_b", now - 1]] as const) {
        db.run(
          "INSERT INTO threads(id, lane, kind, domain, title, matter_id, created_at, last_item_at) VALUES (?,?,?,?,?,?,?,?)",
          id, `console:t:${id}`, "general", "work", null, null, at, at,
        );
        db.run(
          "INSERT INTO inbox(source, source_msg_id, lane, kind, payload_json, status, ts) VALUES (?,?,?,?,?,?,?)",
          "x", `m_${id}`, `console:t:${id}`, "user", JSON.stringify({ text: `问题 ${id}` }), "done", at,
        );
      }
      let calls = 0;
      const autoTitle = createThreadAutoTitler(db, async () => {
        calls++;
        if (calls === 1) throw new Error("rate limited");
        return { title: "第二条", matter_id: null };
      });
      assert.equal(await autoTitle.backfillUntitled(), 1);
      assert.equal(calls, 2);
      assert.equal(db.one<{ title: string | null }>("SELECT title FROM threads WHERE id = 'th_b'")?.title, "第二条");

      autoTitle.stop();
      db.run("UPDATE threads SET title = NULL");
      assert.equal(await autoTitle.backfillUntitled(), 0);
      assert.equal(await autoTitle({ lane: "console:t:th_c", runId: "r9", status: "done" }), null);
      assert.equal(calls, 2);
    } finally {
      db.close();
    }
  });
});
