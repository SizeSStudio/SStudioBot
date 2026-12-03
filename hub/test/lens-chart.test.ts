import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChartError, chartFiles, kbFiles, pluginCandidates, pluginDir, pluginVersion, skillFiles } from "../src/lens/chart.ts";
import type { LensJob } from "../src/lens/lens.ts";

function makeFakeLiuyaoScript(dir: string, tag = "FAKE_CAST"): void {
  mkdirSync(join(dir, "scripts"), { recursive: true });
  mkdirSync(join(dir, "references"), { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "# liuyao skill\n");
  writeFileSync(join(dir, "references", "rule.md"), "观象系辞\n");
  writeFileSync(
    join(dir, "scripts", "qigua.mjs"),
    [
      'import { fileURLToPath } from "node:url";',
      "function main(argv) {",
      `  console.log(${JSON.stringify(tag)} + ":" + argv.join("|"));`,
      "  return 0;",
      "}",
      "if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));",
      "",
    ].join("\n"),
  );
}

function makeFakeZiweiScript(dir: string, version = "1.2.3"): void {
  mkdirSync(join(dir, "dist", "src", "cli"), { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "# ziwei-chart skill\n");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "ziwei-chart", version }));
  writeFileSync(
    join(dir, "dist", "src", "cli", "ziwei-chart.js"),
    [
      'const fs = require("node:fs");',
      'const path = require("node:path");',
      "exports.runCli = async (args) => {",
      '  const idx = args.indexOf("--out-dir");',
      "  const out = idx >= 0 ? args[idx + 1] : null;",
      "  if (!out) throw new Error('missing --out-dir');",
      "  fs.mkdirSync(out, { recursive: true });",
      '  fs.writeFileSync(path.join(out, "chart.txt"), "FAKE_CHART:" + args.filter((a) => !a.startsWith("/")).join(","));',
      '  fs.writeFileSync(path.join(out, "chart.json"), JSON.stringify({ ok: true }));',
      "  return 0;",
      "};",
      "",
    ].join("\n"),
  );
}

test("pluginDir and pluginCandidates discover local ~/.agents and $UT_HOME plugins while honoring explicit env", () => {
  const root = mkdtempSync(join(tmpdir(), "ut-lens-disc-"));
  try {
    const fakeHome = join(root, "home");
    const utHome = join(root, "ut-home");
    const agentsSkill = join(fakeHome, ".agents", "skills", "liuyao-guanxiang");
    makeFakeLiuyaoScript(agentsSkill);

    const envAgents: NodeJS.ProcessEnv = { HOME: fakeHome, UT_HOME: utHome };
    assert.equal(pluginDir(envAgents), join(fakeHome, ".agents"));
    assert.equal(pluginVersion(pluginDir(envAgents)), "local");

    // $UT_HOME/plugins/ut-lens takes priority over ~/.agents when populated
    const utPlugin = join(utHome, "plugins", "ut-lens");
    makeFakeZiweiScript(join(utPlugin, "skills", "ziwei-chart"), "2.4.0");
    assert.equal(pluginDir(envAgents), utPlugin);
    assert.equal(pluginVersion(utPlugin), "local-2.4.0");

    // .claude-plugin/plugin.json takes highest version priority
    mkdirSync(join(utPlugin, ".claude-plugin"), { recursive: true });
    writeFileSync(join(utPlugin, ".claude-plugin", "plugin.json"), JSON.stringify({ version: "0.9.0" }));
    assert.equal(pluginVersion(utPlugin), "0.9.0");

    // Explicit UT_LENS_PLUGIN / SBOT_LENS_PLUGIN always wins
    assert.equal(pluginDir({ ...envAgents, UT_LENS_PLUGIN: "/custom/ut-lens" }), "/custom/ut-lens");
    assert.equal(pluginDir({ ...envAgents, SBOT_LENS_PLUGIN: "/custom/sbot-lens" }), "/custom/sbot-lens");

    // Candidate order keeps /opt/* and $UT_HOME before ~/.agents and ~/.claude
    const cands = pluginCandidates(envAgents);
    assert.ok(cands.indexOf(utPlugin) < cands.indexOf(join(fakeHome, ".agents")));
    assert.ok(cands.indexOf(join(fakeHome, ".agents")) < cands.indexOf(join(fakeHome, ".claude")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("chartFiles runs symlinked ESM qigua.mjs via realpathSync and supports split skill roots", async () => {
  const root = mkdtempSync(join(tmpdir(), "ut-lens-sym-"));
  try {
    const fakeHome = join(root, "home");
    const srcSkills = join(root, "src-skills");
    makeFakeLiuyaoScript(join(srcSkills, "liuyao-guanxiang"), "SYMLINK_OK");
    makeFakeZiweiScript(join(srcSkills, "ziwei-chart"));
    mkdirSync(join(srcSkills, "ziwei-natal", "templates"), { recursive: true });
    writeFileSync(join(srcSkills, "ziwei-natal", "SKILL.md"), "# natal\n");
    writeFileSync(join(srcSkills, "ziwei-natal", "templates", "reply.md"), "reply template\n");

    // liuyao symlinked under ~/.agents/skills, ziwei symlinked under ~/.claude/skills
    mkdirSync(join(fakeHome, ".agents", "skills"), { recursive: true });
    mkdirSync(join(fakeHome, ".claude", "skills"), { recursive: true });
    symlinkSync(join(srcSkills, "liuyao-guanxiang"), join(fakeHome, ".agents", "skills", "liuyao-guanxiang"));
    symlinkSync(join(srcSkills, "ziwei-chart"), join(fakeHome, ".claude", "skills", "ziwei-chart"));
    symlinkSync(join(srcSkills, "ziwei-natal"), join(fakeHome, ".claude", "skills", "ziwei-natal"));

    const env: NodeJS.ProcessEnv = { HOME: fakeHome };

    const lyJob: LensJob = {
      reading: { id: 1, lens: "liuyao", method: "cast", question: "测试软链起卦" },
      lens: "liuyao",
      method: "cast",
      skills: ["sbot-lens:liuyao-guanxiang"],
      prompt: "",
      files: {},
      cast: "dayan",
    };
    const lyRes = await chartFiles(lyJob, { env });
    assert.match(lyRes.files["cast.txt"] ?? "", /^SYMLINK_OK:dayan\|--q\|测试软链起卦\|--hu\|--text/);

    const zwJob: LensJob = {
      reading: { id: 2, lens: "ziwei", method: "natal", question: "测试跨目录排盘" },
      lens: "ziwei",
      method: "natal",
      skills: ["sbot-lens:ziwei-chart", "sbot-lens:ziwei-natal"],
      prompt: "",
      files: { "self.yaml": JSON.stringify({ chart_input: { datetime: "1990-06-15T10:30", longitude: 116.4, gender: "male" } }) },
    };
    const zwRes = await chartFiles(zwJob, { env });
    assert.ok(zwRes.files["charts/chart.txt"]?.includes("FAKE_CHART:"));
    assert.ok(zwRes.charts["chart.json"]);

    // skillFiles gathers docs across both ~/.agents and ~/.claude
    const sf = skillFiles(["sbot-lens:liuyao-guanxiang", "sbot-lens:ziwei-natal"], undefined, env);
    assert.ok(sf["skills/liuyao-guanxiang/SKILL.md"]);
    assert.ok(sf["skills/liuyao-guanxiang/references/rule.md"]);
    assert.ok(sf["skills/ziwei-natal/SKILL.md"]);
    assert.ok(sf["skills/ziwei-natal/templates/reply.md"]);

    // Explicit plugin arg stays strictly isolated (never falls back to host HOME)
    const emptyPlugin = join(root, "empty-plugin");
    mkdirSync(emptyPlugin, { recursive: true });
    await assert.rejects(() => chartFiles(lyJob, { plugin: emptyPlugin, env }), ChartError);
    assert.deepEqual(skillFiles(["sbot-lens:liuyao-guanxiang"], emptyPlugin, env), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("kbFiles loads optional ziwei KB markdown while skipping _reference, dotfiles, and non-ziwei lenses", () => {
  const root = mkdtempSync(join(tmpdir(), "ut-lens-kb-"));
  try {
    const kbDir = join(root, "custom-kb");
    mkdirSync(join(kbDir, "星曜"), { recursive: true });
    mkdirSync(join(kbDir, "_reference"), { recursive: true });
    mkdirSync(join(kbDir, ".hidden"), { recursive: true });
    writeFileSync(join(kbDir, "README.md"), "# kb\n");
    writeFileSync(join(kbDir, "星曜", "紫微.md"), "紫微星意\n");
    writeFileSync(join(kbDir, "_reference", "raw.md"), "skip me\n");
    writeFileSync(join(kbDir, ".hidden", "secret.md"), "skip dot\n");
    writeFileSync(join(kbDir, ".ds"), "skip file\n");

    const env: NodeJS.ProcessEnv = { HOME: join(root, "nohome"), UT_LENS_KB: kbDir };
    const ziweiKb = kbFiles("ziwei", undefined, env);
    assert.equal(ziweiKb["kb/README.md"], "# kb\n");
    assert.equal(ziweiKb["kb/星曜/紫微.md"], "紫微星意\n");
    assert.equal(ziweiKb["kb/_reference/raw.md"], undefined);
    assert.equal(ziweiKb["kb/.hidden/secret.md"], undefined);

    // liuyao skips ziwei kb
    assert.deepEqual(kbFiles("liuyao", undefined, env), {});

    // Explicit plugin without kb/ stays isolated from UT_LENS_KB
    const emptyPlugin = join(root, "empty");
    mkdirSync(emptyPlugin, { recursive: true });
    assert.deepEqual(kbFiles("ziwei", emptyPlugin, env), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
