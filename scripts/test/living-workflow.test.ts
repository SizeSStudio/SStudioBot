import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { scanArchitecture } from "../arch-scan.ts";
import { renderArchHtml } from "../living/arch-html.ts";
import { renderStoriesHtml } from "../living/stories-html.ts";
import {
  installLocalTriggers,
  mergeHookScript,
  refreshLiving,
  renderLaunchAgentPlist,
  renderPostMergeBlock,
  stripHookBlock,
  uninstallLocalTriggers,
} from "../living-refresh.ts";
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
    assert.equal(snap.totals.sqlTables, 71, "expected 71 regular SQLite tables (v1 57 + v2 1 + v3 1 + kb 12)");
    assert.equal(snap.totals.ftsTables, 3, "expected 3 FTS5 virtual tables (messages_fts, pages_fts, chunks_fts)");
    assert.equal(snap.totals.importViolations, 0, "expected clean import-check");

    const matterKb = snap.tables.find((t) => t.name === "matter_kb");
    assert.ok(matterKb, "expected hub/src/db/v2.sql table matter_kb");
    assert.equal(matterKb.file, "hub/src/db/v2.sql");
    assert.equal(matterKb.kind, "table");
    assert.equal(matterKb.domain, "阅读、事项与图谱");

    const actionTraces = snap.tables.find((t) => t.name === "action_traces");
    assert.ok(actionTraces, "expected hub/src/db/v3.sql table action_traces");
    assert.equal(actionTraces.file, "hub/src/db/v3.sql");
    assert.equal(actionTraces.kind, "table");
    assert.equal(actionTraces.domain, "运行、会话与配置");

    const ftsNames = snap.tables.filter((t) => t.kind === "fts5").map((t) => t.name).sort();
    assert.deepEqual(ftsNames, ["chunks_fts", "messages_fts", "pages_fts"]);

    const hubSub = snap.architecture.subsystems.find((s) => s.id === "hub");
    const kbSub = snap.architecture.subsystems.find((s) => s.id === "kb");
    assert.equal(hubSub?.sqlTables, 59, "expected 59 regular hub tables");
    assert.equal(kbSub?.sqlTables, 12, "expected 12 regular kb tables");

    assert.deepEqual(snap.notes[0]?.missingFiles, ["does/not/exist.ts"]);
    assert.equal(snap.architecture.subsystems.length, 6, "expected 6 active subsystems");
    assert.equal(snap.architecture.dataFlows.length, 6, "expected 6 core dataflows");
    assert.deepEqual(
      snap.architecture.verification.missingAnchors,
      [],
      "all architecture model file anchors must exist in the real codebase",
    );

    const archJson = JSON.stringify(snap.architecture);
    assert.ok(!archJson.includes("Noise IK"), "architecture model must not mention Noise IK");
    assert.ok(archJson.includes("Noise NK"), "architecture model must reference Noise NK");
    assert.ok(archJson.includes("Noise_NK_25519_ChaChaPoly_SHA256"), "architecture model must include exact Noise NK suite");

    const html = renderArchHtml(snap);
    assert.ok(html.includes("UnTread 现实架构工作台"));
    assert.ok(html.includes("系统整体架构与信任边界"));
    assert.ok(html.includes("核心数据流转"));
    assert.ok(html.includes("Noise NK"));
    assert.ok(!html.includes("Noise IK"), "rendered arch HTML must not mention Noise IK");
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
    writeFileSync(
      join(tmp, "decisions.md"),
      [
        "# 决策测试",
        "## 一、迭代工作流已拍板决定",
        "| 编号 | 拍板日期 | 决定内容 | 解决的根问题 |",
        "|---|---|---|---|",
        "| **WF-01** | 2026-12-01 | 测试工作流 | 防止失真 |",
        "## 一点五、产品与执行策略拍板清单",
        "| 编号 | 拍板日期 | 决定内容 | 解决的根问题与边界 |",
        "|---|---|---|---|",
        "| **PD-01** | 2026-12-02 | 测试产品策略 | 放手干活 |",
        "## 二、产品愿景与不可突破红线",
        "1. **第一性原理**：办事是基本功。",
      ].join("\n"),
    );
    const report = checkStories(REPO, tmp);
    assert.equal(report.summary.total, 2);
    assert.equal(report.summary.fresh, 1);
    assert.equal(report.summary.broken, 1);
    assert.equal(report.model.surfaces.length, 5, "expected 5 product surfaces");
    assert.equal(report.model.rings.length, 7, "expected 7 ring/crosscut dimensions");
    assert.equal(report.model.matrix.length, 35, "expected 5x7 surface-by-ring matrix");
    assert.equal(report.model.journeys.length, 5, "expected 5 core user journeys");
    assert.equal(report.model.decisions.sourceExists, true);
    assert.equal(report.model.decisions.productDecisions[0]?.id, "PD-01");
    assert.equal(report.model.decisions.workflowDecisions[0]?.id, "WF-01");
    assert.equal(report.model.decisions.redLines.length, 1);
    const okStory = report.stories.find((s) => s.id === "US-OK")!;
    assert.equal(okStory.checkedCodeRefs[0]?.symbolFound, true);
    assert.ok((okStory.checkedCodeRefs[0]?.line ?? 0) > 1);
    const badStory = report.stories.find((s) => s.id === "US-BAD")!;
    assert.equal(badStory.health, "broken");

    const html = renderStoriesHtml(report);
    assert.ok(html.includes("UnTread 用户故事与调性工作台"));
    assert.ok(html.includes("五环闭环 × 四分区体验全景"));
    assert.ok(html.includes("分区 × 五环矩阵"));
    assert.ok(html.includes("核心用户旅程"));
    assert.ok(html.includes("愿景、红线与拍板决策"));
    assert.ok(html.includes("US-OK"));
    assert.ok(html.includes("PD-01"));
    assert.ok(html.includes("storage-banner"));
    assert.ok(html.includes('closedby="any"'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("living-refresh hook merge/strip and plist rendering are idempotent", () => {
  const block = renderPostMergeBlock("/tmp/demo-repo", "/usr/local/bin/node");
  const initial = "#!/bin/sh\necho custom\n";
  const once = mergeHookScript(initial, block);
  const twice = mergeHookScript(once, block);
  assert.equal(once, twice, "merging hook block twice must be idempotent");
  assert.ok(once.includes("echo custom"));
  assert.ok(once.includes("scripts/living-refresh.ts"));

  const stripped = stripHookBlock(once);
  assert.ok(stripped.includes("echo custom"));
  assert.ok(!stripped.includes("ut-living-refresh"));

  const plist = renderLaunchAgentPlist({
    label: "com.untread.living-refresh",
    nodeBin: "/opt/node/bin/node",
    scriptPath: "/tmp/demo-repo/scripts/living-refresh.ts",
    repoRoot: "/tmp/demo-repo",
    intervalSec: 300,
    homeDir: "/tmp/demo-home",
  });
  assert.ok(plist.includes("<string>com.untread.living-refresh</string>"));
  assert.ok(plist.includes("<integer>300</integer>"));
  assert.ok(plist.includes("--sync-main"));
});

test("living-refresh scans main via ephemeral worktree when repo is on another branch and skips up-to-date runs", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ut-living-refresh-test-"));
  const git = (cwd: string, args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

  try {
    const repoDir = join(tmp, "repo");
    const livingDir = join(repoDir, ".ut-work", "living");
    mkdirSync(join(repoDir, "hub", "src"), { recursive: true });
    mkdirSync(join(repoDir, "protocol"), { recursive: true });

    git(repoDir, ["init", "-b", "main"]);
    git(repoDir, ["config", "user.name", "UT Test"]);
    git(repoDir, ["config", "user.email", "ut@localhost"]);

    writeFileSync(join(repoDir, "protocol", "index.ts"), "export const PROTO_V = 1;\n");
    writeFileSync(
      join(repoDir, "hub", "src", "server.ts"),
      'import { PROTO_V } from "../../protocol/index.ts";\nexport function startServer() { return PROTO_V; }\n',
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "init main"]);
    const sha1 = git(repoDir, ["rev-parse", "HEAD"]);

    // Create orphan ut-living branch mounted at .ut-work/living
    git(repoDir, ["worktree", "add", "--orphan", "-b", "ut-living", livingDir]);
    writeFileSync(
      join(livingDir, "arch-notes.json"),
      JSON.stringify({
        version: 1,
        notes: [
          {
            id: "ARCH-T1",
            severity: "P1",
            category: "测试",
            status: "open",
            title: "追踪 server.ts",
            summary: "测试变更感知",
            files: ["hub/src/server.ts"],
            direction: "保持清晰",
            issue: "",
          },
        ],
      }),
    );
    writeFileSync(
      join(livingDir, "stories.json"),
      JSON.stringify({
        version: 1,
        visionAnchors: [{ id: "V1", title: "锚点", rule: "测试" }],
        stories: [
          {
            id: "US-T1",
            surface: "系统与渠道",
            ring: "底座",
            title: "服务启动",
            scenario: "启动服务",
            expectedResponse: "正常返回",
            toneAndMeasure: "克制",
            status: "verified",
            platforms: ["desktop"],
            verifiedSha: sha1,
            codeRefs: [{ file: "hub/src/server.ts", symbol: "startServer", note: "入口" }],
            testRefs: [],
            feedback: "",
            issue: "",
          },
        ],
      }),
    );
    git(livingDir, ["add", "arch-notes.json", "stories.json"]);
    git(livingDir, ["commit", "-m", "init living"]);

    // First refresh on main
    const first = refreshLiving({ repoDir, livingDir, ref: "main", noFetch: true });
    assert.equal(first.status, "updated");
    assert.equal(first.committed, true);
    assert.equal(first.usedEphemeralWorktree, false);
    assert.equal(first.targetSha, sha1);
    assert.ok(existsSync(join(livingDir, "arch.html")));
    assert.ok(existsSync(join(livingDir, "stories.html")));

    // Second refresh without changes must be a no-op
    const second = refreshLiving({ repoDir, livingDir, ref: "main", noFetch: true });
    assert.equal(second.status, "up_to_date");
    assert.equal(second.committed, false);

    // Advance main with a commit touching hub/src/server.ts, then switch repo to a dirty feature branch
    writeFileSync(
      join(repoDir, "hub", "src", "server.ts"),
      'import { PROTO_V } from "../../protocol/index.ts";\nexport function startServer() { return PROTO_V + 1; }\n',
    );
    git(repoDir, ["add", "hub/src/server.ts"]);
    git(repoDir, ["commit", "-m", "feat: update server"]);
    const sha2 = git(repoDir, ["rev-parse", "HEAD"]);

    git(repoDir, ["checkout", "-b", "feat/wip", sha1]);
    writeFileSync(join(repoDir, "hub", "src", "server.ts"), "// dirty uncommitted edit on feature branch\n");

    // Refresh against main while working tree is on dirty feat/wip
    const third = refreshLiving({ repoDir, livingDir, ref: "main", noFetch: true });
    assert.equal(third.status, "updated");
    assert.equal(third.usedEphemeralWorktree, true);
    assert.equal(third.targetSha, sha2);
    assert.equal(third.branch, "main");
    assert.equal(third.committed, true);
    assert.equal(third.touchedNotes.length, 1);
    assert.equal(third.driftedStories.length, 1);

    // Verify dirty feature branch was completely untouched and temp worktree cleaned up
    assert.equal(git(repoDir, ["rev-parse", "--abbrev-ref", "HEAD"]), "feat/wip");
    assert.ok(readFileSync(join(repoDir, "hub", "src", "server.ts"), "utf8").includes("dirty uncommitted edit"));
    const wtList = git(repoDir, ["worktree", "list"]);
    assert.ok(!wtList.includes("ut-living-scan-"), "ephemeral worktree must be removed");

    // Verify recorded arch-reality.json points to real repoDir and branch main
    const archJson = JSON.parse(readFileSync(join(livingDir, "arch-reality.json"), "utf8")) as {
      codeDir: string;
      git: { branch: string; sha: string };
    };
    assert.equal(archJson.codeDir, resolve(repoDir));
    assert.equal(archJson.git.branch, "main");
    assert.equal(archJson.git.sha, sha2);

    // Verify install/uninstall local triggers in isolated temp home (skip launchctl)
    const fakeHome = join(tmp, "home");
    const installed = installLocalTriggers({
      repoDir,
      homeDir: fakeHome,
      installLaunchd: true,
      skipLaunchctl: true,
    });
    assert.ok(existsSync(installed.hookPath));
    assert.ok(installed.plistPath && existsSync(installed.plistPath));

    const uninstalled = uninstallLocalTriggers({ repoDir, homeDir: fakeHome, skipLaunchctl: true });
    assert.equal(uninstalled.hookUpdated, true);
    assert.equal(uninstalled.plistRemoved, true);
    assert.ok(!existsSync(installed.plistPath));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
