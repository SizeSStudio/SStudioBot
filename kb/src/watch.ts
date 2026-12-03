import { existsSync, watch } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { expandHome } from "./config.ts";
import { runIngest } from "./ingest.ts";
import { exportStandaloneHtml } from "./server.ts";
import type { KbConfig } from "./types.ts";

/**
 * Real-time debounced filesystem watcher (macOS FSEvents via node:fs watch recursive).
 * Watches directories declared in `cfg.watchDirs` (or falls back to configured mount paths).
 */
export function startLocalWatchers(
  db: DatabaseSync,
  cfg: KbConfig,
  kbRoot: string,
  tplPath?: string,
  snapshotOut?: string,
  onSync?: (summary: string) => void,
): { close: () => void; watchedCount: number } {
  const configuredDirs =
    cfg.watchDirs && cfg.watchDirs.length > 0
      ? cfg.watchDirs
      : [
          ...(cfg.folderMounts ?? []).map((m) => m.path),
          ...(cfg.wikiMounts ?? []).map((m) => m.path),
          ...(cfg.aiArtifactMounts ?? []).map((m) => m.path),
          ...(cfg.projectHubMounts ?? []).map((m) => m.path),
        ];

  const dirs = [...new Set(configuredDirs.map(expandHome))].filter((d) => existsSync(d));

  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  const changedFiles = new Set<string>();

  const trigger = async () => {
    if (running) return;
    running = true;
    const sample = [...changedFiles].slice(0, 3).join(", ");
    changedFiles.clear();
    try {
      const st = await runIngest(db, cfg, kbRoot, { skipOnline: true });
      if (tplPath && snapshotOut && existsSync(tplPath)) {
        exportStandaloneHtml(db, tplPath, snapshotOut, cfg);
      }
      const msg = `[watch] incremental sync (${sample}) -> ${st.artifacts} arts, ${st.claims} claims in ${st.elapsedMs}ms`;
      console.log(msg);
      onSync?.(msg);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error("[watch] sync error:", message);
    } finally {
      running = false;
    }
  };

  const closers: (() => void)[] = [];
  for (const d of dirs) {
    try {
      const w = watch(d, { recursive: true }, (_ev, fn) => {
        if (
          !fn ||
          fn.startsWith(".") ||
          fn.includes("node_modules") ||
          fn.includes(".git/") ||
          fn.includes(".system_generated")
        ) {
          return;
        }
        if (!/\.(md|pdf|docx|xlsx|pptx|html|txt)$/i.test(fn)) return;
        changedFiles.add(fn);
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => { void trigger(); }, 5000);
      });
      closers.push(() => w.close());
    } catch {
      // ignore unwatched dir
    }
  }
  console.log(`[watch] listening on ${closers.length} live directories (5s debounce)`);
  return {
    watchedCount: closers.length,
    close: () => {
      if (timer) clearTimeout(timer);
      for (const c of closers) c();
    },
  };
}
