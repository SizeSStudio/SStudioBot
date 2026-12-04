import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePlanStatus, normalizePlanSteps, PlanStep } from "../plan.ts";
import { AgentEvent } from "../node/v1.ts";
import { Task } from "../api/entities.ts";

test("normalizePlanStatus maps ACP / Codex / Claude status variants cleanly", () => {
  assert.equal(normalizePlanStatus("done"), "done");
  assert.equal(normalizePlanStatus("completed"), "done");
  assert.equal(normalizePlanStatus("COMPLETE"), "done");
  assert.equal(normalizePlanStatus("in_progress"), "in_progress");
  assert.equal(normalizePlanStatus("inProgress"), "in_progress");
  assert.equal(normalizePlanStatus("in-progress"), "in_progress");
  assert.equal(normalizePlanStatus("running"), "in_progress");
  assert.equal(normalizePlanStatus("pending"), "pending");
  assert.equal(normalizePlanStatus("todo"), "pending");
  assert.equal(normalizePlanStatus("not_started"), "pending");
  assert.equal(normalizePlanStatus("failed"), "failed");
  assert.equal(normalizePlanStatus("error"), "failed");
  assert.equal(normalizePlanStatus("skipped"), "skipped");
  assert.equal(normalizePlanStatus("cancelled"), "skipped");
  assert.equal(normalizePlanStatus("canceled"), "skipped");
  assert.equal(normalizePlanStatus("unknown-future-status"), "pending");
  assert.equal(normalizePlanStatus(null), "pending");
  assert.equal(normalizePlanStatus(42), "pending");
});

test("normalizePlanSteps supports title/content/step aliases, whitespace trim, length & count caps, and dirty data", () => {
  assert.deepEqual(normalizePlanSteps(null), []);
  assert.deepEqual(normalizePlanSteps(undefined), []);
  assert.deepEqual(normalizePlanSteps("not-an-array"), []);
  assert.deepEqual(normalizePlanSteps({ steps: [] }), []);

  const steps = normalizePlanSteps([
    null,
    42,
    ["nested"],
    { content: "   " },
    { content: "核对\n  协议变更", status: "completed", priority: "high" },
    { step: "跑单测", status: "inProgress" },
    { title: "提交 PR", status: "todo" },
    { text: "构建验证", status: "error" },
    { label: "清理旧缓存", status: "cancelled" },
    { title: "布尔完成回落", completed: true },
  ]);

  assert.deepEqual(steps, [
    { title: "核对 协议变更", status: "done" },
    { title: "跑单测", status: "in_progress" },
    { title: "提交 PR", status: "pending" },
    { title: "构建验证", status: "failed" },
    { title: "清理旧缓存", status: "skipped" },
    { title: "布尔完成回落", status: "done" },
  ]);

  // Length and step count caps
  const capped = normalizePlanSteps(
    Array.from({ length: 10 }, (_, i) => ({ title: `Step ${i}: ${"x".repeat(50)}`, status: "pending" })),
    { maxSteps: 3, maxTitleLength: 16 },
  );
  assert.equal(capped.length, 3);
  assert.equal(capped[0]!.title.length, 16);
  assert.ok(capped[0]!.title.endsWith("…"));
});

test("AgentEvent accepts k: plan and Task accepts optional steps", () => {
  const parsed = AgentEvent.safeParse({
    k: "plan",
    steps: [
      { title: "检查协议兼容性", status: "done" },
      { title: "更新客户端展示", status: "in_progress" },
    ],
  });
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(parsed.data.k, "plan");
    assert.equal(parsed.data.steps.length, 2);
  }

  assert.equal(PlanStep.safeParse({ title: "ok", status: "bogus" }).success, false);

  const baseTask = {
    id: "t1",
    origin_lane: "console:main",
    goal: "测试任务",
    status: "running",
    repo: null,
    node: "local",
    agent: "codex",
    attempt: 1,
    turn: 1,
    quota_until: null,
    result: null,
    diff_blob: null,
    error: null,
    matter_id: null,
    started: 1000,
    ended: null,
    ts: 1000,
  };
  assert.equal(Task.safeParse(baseTask).success, true);
  assert.equal(
    Task.safeParse({ ...baseTask, steps: [{ title: "第一步", status: "done" }] }).success,
    true,
  );
});
