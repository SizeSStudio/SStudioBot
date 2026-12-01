import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { scanArchitecture } from "../arch-scan.ts";
import { renderArchHtml } from "../living/arch-html.ts";
import { renderStoriesHtml } from "../living/stories-html.ts";
import { checkStories } from "../stories-check.ts";

const REPO = resolve(import.meta.dirname, "../..");

test("arch-scan produces real codebase metrics and clean self-contained HTML", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ut-arch-test-"));
  try {
    writeFileSync(
      join(tmp, "arch-notes.json"),
      JSON.stringify({
        version: 1,
        notes: [
          {
            id: "T-01",
            severity: "P1",
            category: "测试",
            status: "open",
            title: "存在与缺失路径校验",
            summary: "验证缺失路径标记",
            files: ["package.json", "does/not/exist.ts"],
            direction: "保留真实路径",
            issue: "",
          },
        ],
      }),
    );
    const snap = scanArchitecture(REPO, tmp);
    assert.ok(snap.totals.activeSrcFiles > 50, "expected active source files");
    assert.ok(snap.totals.apiRoutes > 50, "expected real API routes");
    assert.ok(snap.totals.sqlTables >= 50, "expected real SQLite tables");
    assert.equal(snap.totals.importViolations, 0, "expected clean import-check");
    assert.deepEqual(snap.notes[0]?.missingFiles, ["does/not/exist.ts"]);

    const html = renderArchHtml(snap);
    assert.ok(html.includes("UnTread 现实架构工作台"));
    assert.ok(html.includes("storage-banner"));
    assert.ok(html.includes('closedby="any"'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("stories-check resolves real symbols and flags broken references", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ut-stories-test-"));
  try {
    writeFileSync(
      join(tmp, "stories.json"),
      JSON.stringify({
        version: 1,
        visionAnchors: [{ id: "V1", title: "锚点", rule: "测试红线" }],
        stories: [
          {
            id: "US-OK",
            surface: "系统与渠道",
            ring: "底座",
            title: "存在符号校验",
            scenario: "场景",
            expectedResponse: "期望",
            toneAndMeasure: "分寸",
            status: "verified",
            platforms: ["desktop"],
            verifiedSha: "",
            codeRefs: [{ file: "scripts/import-check.ts", symbol: "checkTree", note: "依赖检查" }],
            testRefs: [],
            feedback: "",
            issue: "",
          },
          {
            id: "US-BAD",
            surface: "对话",
            ring: "办",
            title: "断裂符号检测",
            scenario: "场景",
            expectedResponse: "期望",
            toneAndMeasure: "分寸",
            status: "verified",
            platforms: ["desktop"],
            verifiedSha: "",
            codeRefs: [{ file: "scripts/import-check.ts", symbol: "nonExistentSymbol999", note: "故意断裂" }],
            testRefs: [],
            feedback: "",
            issue: "",
          },
        ],
      }),
    );
    const report = checkStories(REPO, tmp);
    assert.equal(report.summary.total, 2);
    assert.equal(report.summary.fresh, 1);
    assert.equal(report.summary.broken, 1);
    const okStory = report.stories.find((s) => s.id === "US-OK")!;
    assert.equal(okStory.checkedCodeRefs[0]?.symbolFound, true);
    assert.ok((okStory.checkedCodeRefs[0]?.line ?? 0) > 1);
    const badStory = report.stories.find((s) => s.id === "US-BAD")!;
    assert.equal(badStory.health, "broken");

    const html = renderStoriesHtml(report);
    assert.ok(html.includes("UnTread 用户故事与调性工作台"));
    assert.ok(html.includes("US-OK"));
    assert.ok(html.includes("storage-banner"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
