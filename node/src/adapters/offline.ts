// Offline sessions (DESIGN §参3 lens): the ONE place that says what an offline session may use. A lens run may hold
// birth data, so it gets no way out: no built-in tools at all (no shell, no file read/write, no web), nothing loaded
// from this machine's settings, CLAUDE.md, hooks, plugins or other MCP servers — only the tools the hub sent for this
// session (SessionOpen.tools: kb_read, submit_reading), which run on the hub. Anything else it asks for is denied
// here without a card. This only ever takes away; it never adds a permission to a normal session.
//
// An agent missing from OFFLINE can't promise that (pi still loads user-level MCP servers and extensions; Codex and
// ACP have no switch for their built-in tools that we have probed), so the node refuses the session (422) instead of
// running it with more ※.

/** Claude Code (claude-agent-sdk options). Merged last in claude.ts open(), so nothing earlier can loosen them. */
export const CLAUDE_OFFLINE = {
  /** `[]` = every built-in tool off (sdk.d.ts `tools`) */
  tools: [] as string[],
  /** belt and braces: named again, in case a later CLI brings one back under the preset */
  disallowedTools: ["Bash", "BashOutput", "KillShell", "Read", "Write", "Edit", "MultiEdit", "NotebookEdit", "Glob", "Grep", "LS",
    "WebFetch", "WebSearch", "Task", "Agent", "Skill", "SlashCommand", "TodoWrite", "ExitPlanMode", "AskUserQuestion"],
  /** no user / project / local settings: no CLAUDE.md, no permission rules, no hooks, no plugins from this machine */
  settingSources: [] as string[],
  /** only the mcpServers we pass (the sbot stdio program with this session's tools) */
  strictMcpConfig: true,
  /** "default", never auto / bypass: whatever slips past allowedTools reaches canUseTool, which denies it */
  permissionMode: "default",
} as const;

/** Every tool request an offline session makes outside allowedTools (= its own mcp__sbot__* tools) is denied. */
export const OFFLINE_DENY = { behavior: "deny", message: "这是断网的镜头 session：只能用 kb_read 和 submit_reading。" } as const;

/** agent kinds that can run offline; any other kind is refused for an offline session */
export const OFFLINE: ReadonlySet<string> = new Set(["claude"]);
