#!/usr/bin/env node
/**
 * Read-only Git Remote Source Plugin (GitHub via `gh` + GitLab via `glab`).
 * Pulls recent PRs / MRs / Issues for configured repos as lightweight pointers & events.
 * Strictly read-only, short timeout per remote so unreachable intranet never blocks ingest.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

const argsJson = (() => {
  try {
    return process.env.UNTREAD_SOURCE_ARGS ? JSON.parse(process.env.UNTREAD_SOURCE_ARGS) : {};
  } catch {
    return {};
  }
})();
const githubRepos = Array.isArray(argsJson.githubRepos) ? argsJson.githubRepos : [];
const gitlabRepos = Array.isArray(argsJson.gitlabRepos) ? argsJson.gitlabRepos : [];

const GH_BIN = process.env.GH_BIN || (existsSync("/opt/homebrew/bin/gh") ? "/opt/homebrew/bin/gh" : "gh");
const GLAB_BIN = process.env.GLAB_BIN || (existsSync("/opt/homebrew/bin/glab") ? "/opt/homebrew/bin/glab" : "glab");

function runJson(bin, args, timeout = 8000) {
  try {
    const out = execFileSync(bin, args, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] });
    return JSON.parse(out);
  } catch (e) {
    process.stderr.write(`${bin} ${args.slice(0, 3).join(" ")} skipped: ${String(e?.message ?? e).slice(0, 100)}\n`);
    return null;
  }
}

function emit(item) {
  process.stdout.write(JSON.stringify(item) + "\n");
}

for (const spec of githubRepos) {
  if (!spec?.repo) continue;
  const domain = spec.domain || "work:main";
  const entityHint = spec.entity || null;
  const prs = runJson(GH_BIN, [
    "pr",
    "list",
    "--repo",
    spec.repo,
    "--state",
    "all",
    "--limit",
    "15",
    "--json",
    "number,title,state,url,updatedAt,author,headRefName",
  ]);
  for (const pr of prs ?? []) {
    const ts = Date.parse(pr.updatedAt || "") || Date.now();
    const who = pr.author?.login || "";
    emit({
      id: `gh:pr:${spec.repo}#${pr.number}`,
      kind: "git_pr",
      domain,
      entity_hint: entityHint,
      title: `[PR #${pr.number} ${pr.state}] ${pr.title}`,
      summary: `${spec.repo} · ${pr.state} · by ${who} · 分支 ${pr.headRefName || "-"}`,
      text: `# PR #${pr.number}: ${pr.title}\n- 仓库: ${spec.repo}\n- 状态: ${pr.state} · 作者: ${who} · 分支: ${pr.headRefName || "-"}\n- 链接: ${pr.url}\n- 更新时间: ${pr.updatedAt}`,
      link: pr.url,
      ts,
      rev: `${pr.state}:${pr.updatedAt}`,
    });
  }

  const issues = runJson(GH_BIN, [
    "issue",
    "list",
    "--repo",
    spec.repo,
    "--state",
    "all",
    "--limit",
    "15",
    "--json",
    "number,title,state,url,updatedAt,author,labels",
  ]);
  for (const iss of issues ?? []) {
    const ts = Date.parse(iss.updatedAt || "") || Date.now();
    const labels = (iss.labels || []).map((l) => l.name).join(", ");
    emit({
      id: `gh:issue:${spec.repo}#${iss.number}`,
      kind: "git_issue",
      domain,
      entity_hint: entityHint,
      title: `[Issue #${iss.number} ${iss.state}] ${iss.title}`,
      summary: `${spec.repo} · ${iss.state}${labels ? ` · [${labels}]` : ""}`,
      text: `# Issue #${iss.number}: ${iss.title}\n- 仓库: ${spec.repo}\n- 状态: ${iss.state} · 标签: ${labels || "无"}\n- 链接: ${iss.url}\n- 更新时间: ${iss.updatedAt}`,
      link: iss.url,
      ts,
      rev: `${iss.state}:${iss.updatedAt}`,
    });
  }
}

for (const spec of gitlabRepos) {
  if (!spec?.repo) continue;
  const domain = spec.domain || "work:main";
  const entityHint = spec.entity || null;
  const mrs = runJson(GLAB_BIN, ["mr", "list", "-R", spec.repo, "--all", "--per-page", "10", "-F", "json"], 5000);
  for (const mr of Array.isArray(mrs) ? mrs : []) {
    const ts = Date.parse(mr.updated_at || "") || Date.now();
    emit({
      id: `glab:mr:${spec.repo}!${mr.iid}`,
      kind: "git_mr",
      domain,
      entity_hint: entityHint,
      title: `[MR !${mr.iid} ${mr.state}] ${mr.title}`,
      summary: `${spec.repo} · ${mr.state} · by ${mr.author?.username || ""}`,
      text: `# MR !${mr.iid}: ${mr.title}\n- 仓库: ${spec.repo}\n- 状态: ${mr.state}\n- 链接: ${mr.web_url}\n- 更新时间: ${mr.updated_at}`,
      link: mr.web_url,
      ts,
      rev: `${mr.state}:${mr.updated_at}`,
    });
  }
}
