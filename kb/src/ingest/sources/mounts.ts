// Sources: folder-like mounts (project hubs, loose root files, topic wikis, AI artifacts, general folders) into the file queue.
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { expandHome } from "../../config.ts";
import type { DocCategory } from "../../types.ts";
import type { IngestContext } from "../context.ts";
import type { AliasResolver } from "../routing.ts";
import { DOC_ALL_EXTS, walkFiles } from "../util.ts";
import { enqueueFile, registerEntity } from "../writer.ts";

export function ingestProjectHubs(ctx: IngestContext): void {
  const { cfg, n } = ctx;
  const { excludeRes } = ctx.routing;
  const { insertEdge } = ctx.st;
  // 2. Project Hubs
  for (const ph of cfg.projectHubMounts ?? []) {
    const base = expandHome(ph.path);
    if (!existsSync(base)) continue;
    if (ph.flatEntityId) {
      for (const fp of walkFiles(base, excludeRes, 5, DOC_ALL_EXTS)) {
        const st = statSync(fp);
        enqueueFile(ctx, {
          id: `art:${ph.id}:${relative(base, fp).replace(/\\/g, "/")}`,
          uri: fp,
          mountId: ph.id,
          domain: ph.domain,
          entityId: ph.flatEntityId,
          category: ph.category,
          mtime: Math.floor(st.mtimeMs),
          bytes: st.size,
          ext: extname(fp).toLowerCase(),
        });
      }
      continue;
    }
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const projPath = join(base, entry.name);
      try {
        if (lstatSync(projPath).isSymbolicLink()) continue;
      } catch {
        continue;
      }
      const files = walkFiles(projPath, excludeRes, 5, DOC_ALL_EXTS);
      if (!files.length) continue;
      n.projectsDiscovered++;
      const slug = entry.name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, "-");
      const entityId = `ent:proj:${slug}`;
      registerEntity(ctx, entityId, "project", ph.domain, entry.name, `${ph.org} · ${files.length} 份本地文档`, [entry.name], {
        path: projPath,
      });
      if (ph.parentEntityId) insertEdge.run(ph.parentEntityId, entityId, "owns_project", 1.0);
      for (const fp of files) {
        const st = statSync(fp);
        enqueueFile(ctx, {
          id: `art:${ph.id}:${entry.name}/${relative(projPath, fp).replace(/\\/g, "/")}`,
          uri: fp,
          mountId: ph.id,
          domain: ph.domain,
          entityId,
          category: ph.category,
          mtime: Math.floor(st.mtimeMs),
          bytes: st.size,
          ext: extname(fp).toLowerCase(),
        });
      }
    }
  }
}

export function ingestExtraRootFiles(ctx: IngestContext): void {
  const { cfg } = ctx;
  // 2b. Optional top-level loose root files (config-driven)
  for (const erf of cfg.routingRules?.extraRootFiles ?? []) {
    const rootFolder = expandHome(erf.path);
    if (!existsSync(rootFolder)) continue;
    const allowedExts = new Set((erf.extensions ?? [".md"]).map((e) => e.toLowerCase()));
    for (const fn of readdirSync(rootFolder)) {
      const ext = extname(fn).toLowerCase();
      if (!allowedExts.has(ext)) continue;
      const fp = join(rootFolder, fn);
      try {
        if (lstatSync(fp).isSymbolicLink()) continue;
        const st = statSync(fp);
        if (!st.isFile()) continue;
        enqueueFile(ctx, {
          id: `art:${erf.id}:${fn}`,
          uri: fp,
          mountId: erf.id,
          domain: erf.domain,
          entityId: erf.entityId ?? null,
          category: erf.category ?? "repo_doc",
          mtime: Math.floor(st.mtimeMs),
          bytes: st.size,
          ext,
        });
      } catch {
        // ignore unreadable files
      }
    }
  }
}

export function ingestWikiMounts(ctx: IngestContext): void {
  const { cfg } = ctx;
  const { excludeRes, wikiSubdirRules } = ctx.routing;
  // 3. Topic Wikis + Personal Docs/Writing/Skills
  for (const wm of cfg.wikiMounts) {
    const base = expandHome(wm.path);
    if (!existsSync(base)) continue;
    const category: DocCategory = wm.category ?? "wiki_note";
    for (const fp of walkFiles(base, excludeRes, 6, new Set([".md", ".html", ".txt"]))) {
      const st = statSync(fp);
      const rel = relative(base, fp).replace(/\\/g, "/");
      let domain = wm.defaultDomain;
      let entityId: string | null = wm.defaultEntityId ?? null;
      for (const rule of wikiSubdirRules) {
        if (rule.mountIds && !rule.mountIds.has(wm.id)) continue;
        if (rule.re.test(rel)) {
          domain = rule.domain;
          entityId = rule.entityId;
          break;
        }
      }
      enqueueFile(ctx, {
        id: `art:${wm.id}:${rel}`,
        uri: fp,
        mountId: wm.id,
        domain,
        entityId,
        category,
        mtime: Math.floor(st.mtimeMs),
        bytes: st.size,
        ext: extname(fp).toLowerCase(),
      });
    }
  }
}

export function ingestAiArtifacts(ctx: IngestContext, { resolveByAliases }: AliasResolver): void {
  const { cfg, n } = ctx;
  const { isExcluded } = ctx.routing;
  // 4. AI Artifacts
  for (const am of cfg.aiArtifactMounts ?? []) {
    const base = expandHome(am.path);
    if (!existsSync(base)) continue;
    for (const conv of readdirSync(base, { withFileTypes: true })) {
      if (!conv.isDirectory() || conv.name.startsWith(".")) continue;
      const convDir = join(base, conv.name);
      for (const f of readdirSync(convDir, { withFileTypes: true })) {
        if (!f.isFile() || f.name.endsWith(".resolved")) continue;
        const ext = extname(f.name).toLowerCase();
        if (![".md", ".html", ".docx", ".xlsx"].includes(ext)) continue;
        const fp = join(convDir, f.name);
        if (isExcluded(fp)) continue;
        const st = statSync(fp);
        if (st.size < 100) continue;
        const sample = ext === ".md" ? `${f.name} ${readFileSync(fp, "utf8").slice(0, 600)}` : f.name;
        const { domain, entityId } = resolveByAliases(
          sample,
          am.defaultDomain ?? "study:ai",
          am.defaultEntityId ?? null,
        );
        n.aiArtifactsIndexed++;
        enqueueFile(ctx, {
          id: `art:${am.id}:${conv.name.slice(0, 8)}:${f.name}`,
          uri: fp,
          mountId: am.id,
          domain,
          entityId,
          category: "ai_output",
          mtime: Math.floor(st.mtimeMs),
          bytes: st.size,
          ext,
          parseNoteExtra: `conv=${conv.name.slice(0, 8)}`,
        });
      }
    }
  }
}

export function ingestFolderMounts(ctx: IngestContext, { resolveByAliases }: AliasResolver): void {
  const { cfg } = ctx;
  const { excludeRes, defaultWorkDomain, defaultWorkEntityId } = ctx.routing;
  // 5. General Folder Mounts
  for (const fm of cfg.folderMounts ?? []) {
    const base = expandHome(fm.path);
    if (!existsSync(base)) continue;
    const defaultEnt = fm.defaultEntityId ?? (fm.domain === defaultWorkDomain ? defaultWorkEntityId : null);
    for (const fp of walkFiles(base, excludeRes, fm.maxDepth, new Set(fm.extensions), new Set(fm.excludeDirs ?? []))) {
      const st = statSync(fp);
      const rel = relative(base, fp).replace(/\\/g, "/");
      const { domain, entityId } = resolveByAliases(rel, fm.domain, defaultEnt);
      enqueueFile(ctx, {
        id: `art:${fm.id}:${rel}`,
        uri: fp,
        mountId: fm.id,
        domain,
        entityId,
        category: fm.category,
        mtime: Math.floor(st.mtimeMs),
        bytes: st.size,
        ext: extname(fp).toLowerCase(),
      });
    }
  }
}
