# `@sbot/kb` — Local-First 5-Primitive Knowledge Base

Zero-dependency TypeScript workspace (Node ≥ 24 type stripping + `node:sqlite`) providing a local-first federated knowledge base for UnTread (`SStudioBot`) and local MCP clients (Antigravity, Claude Code, Codex).

## Architecture

- **5 Core Primitives**: `entities` (repos, projects, orgs, topics, people), `artifacts` (federated pointers + contentless FTS5 chunks), `events` (append-only timeline), `claims` (temporal `active` / `superseded` / `disputed` / `rejected` / `hypothesis`), and `views` (quarantined reference/review perspectives).
- **Privacy Boundaries (`DESIGN §读5.1`)**:
  - `owner` — full local access (console & owner DM).
  - `non_sensitive` — excludes `private_self` rows (including all `feishu_dm` and `study:personal`).
  - `work_only` — restricts strictly to `work:*` domains and excludes `private_self`.
  - `dispatchKbTool()` enforces the caller's scope as a hard ceiling; tool arguments may only narrow, never widen.
- **Anti-Memory-Laundering**: `feishu_chat`, `feishu_dm`, `feishu_mail`, `session_digest`, `ref:external`, and `archive:legacy` never auto-mint primary claims.
- **Readable Git Wiki View**: Compiles non-private ontology pages (`domains/`, `entities/`, `people/`, `claims/`, `views/`) into `wikiViewDir` outside this repository; `private_self` details are never written to plain Git Markdown.

## Configuration

Instance configuration lives **outside** the public repository. Resolution order:

1. `--config <path>` (CLI) or explicit argument to `openKb(path)` / `loadKbConfig(path)`
2. `process.env.UNTREAD_KB_CONFIG`
3. `$SBOT_HOME/kb.json`
4. `~/.config/sbot/kb.json`
5. CLI only: falls back to `kb/config.example.json`

Copy `kb/config.example.json` to `~/.config/sbot/kb.json` and point `dbPath`, `wikiViewDir`, `snapshotHtmlPath`, `mcpLogPath`, and your mount directories at local paths.

## Usage

```bash
# Ingest configured mounts & online plugins
node kb/src/cli.ts ingest --export-ui

# Run benchmark & 6-point data hygiene gate
node kb/src/cli.ts bench

# Start local inspector console + FSEvents watcher
node kb/src/cli.ts serve 7842

# Start stdio MCP server (10 read-only tools)
node kb/src/cli.ts mcp

# Run unit tests
node --test kb/test/*.test.ts
```

## Programmatic Entrypoint

`kb/src/index.ts` exports `resolveKbConfigPath`, `loadKbConfig`, `openKb`, `dispatchKbTool`, `getKbStatus`, `startLocalWatchers`, `KB_TOOLS`, and `KB_VERSION` for direct in-process integration by `node/`.
