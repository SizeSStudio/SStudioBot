// Source: local Git repositories (repo entity, repo card artifact, recent commits as events, docs into the file queue).
import { type Dirent, existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative } from "node:path";
import { expandHome } from "../../config.ts";
import { domainDefaultSensitivity } from "../../db.ts";
import type { DocCategory, KbConfig, KbRepoOverride } from "../../types.ts";
import type { IngestContext } from "../context.ts";
import { runGitBatch } from "../git-batch.ts";
import { DOC_ALL_EXTS, runGit, walkFiles } from "../util.ts";
import { enqueueFile, recordPerson, registerEntity, upsertArtifactFull } from "../writer.ts";

type RepoRoot = KbConfig["repoRoots"][number];

// origin remote, upstream remote, current branch, recent first-parent log.
const REPO_GIT_QUERIES: string[][] = [
  ["remote", "get-url", "origin"],
  ["remote", "get-url", "upstream"],
  ["branch", "--show-current"],
  ["log", "-n", "12", "--first-parent", "--date=short", "--pretty=format:%ad\t%h\t%an\t%ae\t%s"],
];

function fetchRepoGitInfo(repoPaths: string[]): Map<string, string[]> {
  const jobs = repoPaths.flatMap((cwd) => REPO_GIT_QUERIES.map((args) => ({ cwd, args })));
  const out = runGitBatch(jobs);
  const byRepo = new Map<string, string[]>();
  repoPaths.forEach((p, i) => byRepo.set(p, out.slice(i * REPO_GIT_QUERIES.length, (i + 1) * REPO_GIT_QUERIES.length)));
  return byRepo;
}

export function ingestRepos(ctx: IngestContext): void {
  const { cfg, opts, runId, existingById, repoCanonicalByName, n } = ctx;
  const { excludeRes, isOwnerIdentity, isWorkColleagueEmail, ownedRemoteRes } = ctx.routing;
  const { insertEdge, touchSeen, insertEvent, delOwnsRepoEdge } = ctx.st;
  // 1. Local Git Repositories
  const repoOverrides: Record<string, KbRepoOverride> = cfg.repoOverrides ?? {};
  const candidates: { rootSpec: RepoRoot; entry: Dirent; repoPath: string; isGit: boolean }[] = [];
  for (const rootSpec of cfg.repoRoots) {
    const base = expandHome(rootSpec.path);
    if (!existsSync(base)) continue;
    const excl = new Set(rootSpec.excludeDirs ?? []);
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name.startsWith("__") || excl.has(entry.name)) {
        continue;
      }
      if (entry.name.endsWith(".chapters") || entry.name.endsWith("-wt")) continue;
      const repoPath = join(base, entry.name);
      try {
        if (lstatSync(repoPath).isSymbolicLink()) continue;
      } catch {
        continue;
      }
      const isGit = existsSync(join(repoPath, ".git"));
      const hasDocs =
        existsSync(join(repoPath, "README.md")) ||
        existsSync(join(repoPath, "AGENTS.md")) ||
        existsSync(join(repoPath, "CLAUDE.md")) ||
        existsSync(join(repoPath, "docs"));
      if (!isGit && !hasDocs) continue;
      candidates.push({ rootSpec, entry, repoPath, isGit });
    }
  }

  // All git queries up front and concurrently (they are read-only and independent); same output as one by one.
  const gitInfo = fetchRepoGitInfo(candidates.filter((c) => c.isGit).map((c) => c.repoPath));
  for (const { rootSpec, entry, repoPath, isGit } of candidates) {
    n.reposDiscovered++;
    const override = repoOverrides[entry.name];
    const [remote = "", upstreamRemote = "", branch = "", rawLog = ""] = isGit
      ? (gitInfo.get(repoPath) ?? REPO_GIT_QUERIES.map((args) => runGit(repoPath, args)))
      : [];
    const rawCommitLines = isGit ? rawLog.split("\n").filter(Boolean) : [];
    const parsedCommits = rawCommitLines.map((line) => {
      const [dt = "", sha = "", author = "", email = "", ...rest] = line.split("\t");
      return { dt, sha, author, email, subj: rest.join("\t") };
    });
    const hasOwnerCommit = parsedCommits.some((c) => isOwnerIdentity(c.author, c.email));
    const remoteOwned = ownedRemoteRes.length === 0 || ownedRemoteRes.some((re) => re.test(remote));
    const autoExternal =
      isGit && ((Boolean(remote) && !remoteOwned) || (Boolean(upstreamRemote) && !hasOwnerCommit));

    const domain = override?.domain ?? (autoExternal ? "ref:external" : rootSpec.domain);
    const isExternal = domain === "ref:external";
    const isLegacy = domain === "archive:legacy";
    const repoCategory: DocCategory = override?.category ?? (isLegacy ? "archive" : "repo_doc");
    const entityId =
      override?.entityId ?? `ent:repo:${entry.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-")}`;
    const displayName = override?.displayName ?? entry.name;
    const orgLabel = isExternal
      ? "External Reference Repo"
      : isLegacy
        ? "Legacy Archive Repo"
        : domain === "study:tradition"
          ? "Study / Tradition"
          : domain === "study:personal"
            ? "Personal Infra"
            : rootSpec.org;

    const stack: string[] = [];
    if (existsSync(join(repoPath, "package.json"))) {
      try {
        const pkg = JSON.parse(readFileSync(join(repoPath, "package.json"), "utf8")) as { name?: string };
        stack.push(`Node/JS${pkg.name ? ` (${pkg.name})` : ""}`);
      } catch {
        stack.push("Node/JS");
      }
    }
    if (existsSync(join(repoPath, "pyproject.toml")) || existsSync(join(repoPath, "requirements.txt"))) {
      stack.push("Python");
    }
    if (existsSync(join(repoPath, "Cargo.toml"))) stack.push("Rust");
    if (existsSync(join(repoPath, "go.mod"))) stack.push("Go");
    if (existsSync(join(repoPath, "hub")) && existsSync(join(repoPath, "clients"))) {
      stack.push("Hub+Clients Monorepo");
    }

    const topEntries = readdirSync(repoPath)
      .filter((x) => !x.startsWith(".") && x !== "node_modules")
      .slice(0, 20);
    const aliases = [
      ...new Set([
        entry.name,
        ...(override?.aliases ?? []),
        ...(remote ? [basename(remote, ".git")] : []),
      ]),
    ];

    const repoSummary = `${orgLabel} · ${stack.join(", ") || "Markdown/Project"} · 目录: ${topEntries.slice(0, 8).join(", ")}`;
    registerEntity(ctx, entityId, "repo", domain, displayName, repoSummary, aliases, {
      path: repoPath,
      isGit,
      branch,
      remote,
      upstream: upstreamRemote || undefined,
      external: isExternal,
      stack,
      topEntries,
    });
    repoCanonicalByName.set(entry.name.toLowerCase(), { entityId, domain });
    for (const al of override?.aliases ?? []) {
      if (al.length >= 4) repoCanonicalByName.set(al.toLowerCase(), { entityId, domain });
    }
    const parentOrg = override?.parentEntityId ?? (domain === rootSpec.domain ? rootSpec.parentEntityId : undefined);
    if (parentOrg) {
      insertEdge.run(parentOrg, entityId, "owns_repo", 1.0);
    } else if (rootSpec.parentEntityId) {
      delOwnsRepoEdge.run(
        rootSpec.parentEntityId,
        entityId,
      );
    }

    const commitLog = parsedCommits.slice(0, 6);
    const cardId = `art:repo-card:${entry.name}`;
    const cardText = [
      `# ${displayName}（${isExternal ? "外部参照仓库档案" : isLegacy ? "历史归档仓库档案" : "本地仓库档案"}）`,
      `- 路径: \`${repoPath}\``,
      `- 所属域: \`${domain}\` · 组织: ${orgLabel}`,
      stack.length ? `- 技术栈: ${stack.join(" / ")}` : "",
      branch ? `- 当前分支: \`${branch}\`${remote ? ` · 远端: ${remote}` : ""}` : "",
      `- 顶层结构: ${topEntries.join(", ")}`,
      commitLog.length
        ? `\n## 最近提交\n${commitLog.map((c) => `- ${c.dt} ${c.sha} ${c.author} ${c.subj}`).join("\n")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    const repoMtime = Math.floor(statSync(repoPath).mtimeMs);
    const prevCard = existingById.get(cardId);
    if (
      !opts.forceReindex &&
      prevCard &&
      prevCard.mtime === repoMtime &&
      prevCard.bytes === Buffer.byteLength(cardText) &&
      prevCard.domain === domain
    ) {
      touchSeen.run(runId, entityId, domain, domainDefaultSensitivity(domain), cardId);
      n.incrementalSkipped++;
    } else {
      upsertArtifactFull(ctx, {
        id: cardId,
        kind: "repo_card",
        category: repoCategory,
        domain,
        entityId,
        mountId: `repo:${entry.name}`,
        uri: repoPath,
        title: `${displayName} 仓库概览`,
        summary: repoSummary.slice(0, 140),
        mtime: repoMtime,
        bytes: Buffer.byteLength(cardText),
        text: cardText,
        headings: [displayName, "最近提交"],
      });
    }

    if (!isExternal && !isLegacy) {
      for (const c of commitLog.slice(0, 5)) {
        if (!c.dt || !c.sha || !c.subj) continue;
        insertEvent.run(
          `git:${entry.name}:${c.sha}`,
          "git_commit",
          domain,
          entityId,
          c.dt,
          "git",
          `${c.sha} ${c.subj}`,
          cardId,
          0,
          domainDefaultSensitivity(domain),
        );
        if (c.author) {
          const isOwner = isOwnerIdentity(c.author, c.email);
          const isColleague = isWorkColleagueEmail(c.email);
          const isExternalNoReply = /@users\.noreply\.github\.com$/i.test(c.email) && !isOwner;
          if (isOwner || (!isExternalNoReply && (!upstreamRemote || isColleague))) {
            recordPerson(ctx, c.author, domain, `git:${entry.name}`, entityId, c.email);
          }
        }
      }
    }

    for (const fp of walkFiles(repoPath, excludeRes, 5, DOC_ALL_EXTS)) {
      const st = statSync(fp);
      enqueueFile(ctx, {
        id: `art:repo:${entry.name}:${relative(repoPath, fp).replace(/\\/g, "/")}`,
        uri: fp,
        mountId: `repo:${entry.name}`,
        domain,
        entityId,
        category: repoCategory,
        mtime: Math.floor(st.mtimeMs),
        bytes: st.size,
        ext: extname(fp).toLowerCase(),
      });
    }
  }
}
