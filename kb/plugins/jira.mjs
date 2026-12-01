#!/usr/bin/env node
/**
 * Read-only Jira Source Plugin (standard NDJSON contract, Jira Cloud/Server REST search).
 * Requires env: JIRA_BASE_URL, JIRA_API_TOKEN (and optional JIRA_EMAIL, JIRA_JQL).
 * Strictly read-only GET requests, never prints tokens.
 */
const argsJson = (() => {
  try {
    return process.env.UNTREAD_SOURCE_ARGS ? JSON.parse(process.env.UNTREAD_SOURCE_ARGS) : {};
  } catch {
    return {};
  }
})();

const domain = String(argsJson.domain || "work:main");
const entityHint = argsJson.entityHint ? String(argsJson.entityHint) : null;
const baseUrl = (process.env.JIRA_BASE_URL || "").replace(/\/+$/, "");
const email = process.env.JIRA_EMAIL || "";
const token = process.env.JIRA_API_TOKEN || "";
const jql = process.env.JIRA_JQL || "updated >= -14d ORDER BY updated DESC";

if (!baseUrl || !token) {
  process.stderr.write("unconfigured: set JIRA_BASE_URL + JIRA_API_TOKEN (+ JIRA_EMAIL for Jira Cloud)\n");
  process.exit(2);
}

const authHeader = email ? `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}` : `Bearer ${token}`;

const url = `${baseUrl}/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&maxResults=40&fields=summary,status,assignee,priority,updated,issuetype,project`;
const res = await fetch(url, {
  headers: { Authorization: authHeader, Accept: "application/json" },
  signal: AbortSignal.timeout(12_000),
});
if (!res.ok) {
  process.stderr.write(`jira error: HTTP ${res.status}\n`);
  process.exit(1);
}
const data = await res.json();
for (const iss of data.issues ?? []) {
  const f = iss.fields ?? {};
  const key = iss.key;
  const status = f.status?.name || "";
  const assignee = f.assignee?.displayName || "未指派";
  const proj = f.project?.name || "";
  const link = `${baseUrl}/browse/${key}`;
  process.stdout.write(
    JSON.stringify({
      id: `jira:${key}`,
      kind: "jira_issue",
      domain,
      entity_hint: entityHint,
      title: `[${key} ${status}] ${f.summary || ""}`,
      summary: `${proj} · ${f.issuetype?.name || "Issue"} · 经办人: ${assignee} · 优先级: ${f.priority?.name || "-"}`,
      text: `# ${key}: ${f.summary || ""}\n- 项目: ${proj} · 状态: ${status} · 经办人: ${assignee}\n- 链接: ${link}\n- 更新时间: ${f.updated || ""}`,
      link,
      ts: Date.parse(f.updated || "") || Date.now(),
      rev: String(f.updated || ""),
    }) + "\n",
  );
}
