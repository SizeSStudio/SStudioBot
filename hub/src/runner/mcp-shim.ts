// Minimal stdio MCP server shim spawned by `agy acp` (via session/new mcpServers).
// Translates MCP tools/list & tools/call over stdin/stdout to the running UnTread Hub's loopback bridge,
// where every call goes through hub/src/tools/registry.ts callTool() (column filter, selfGuard, L2 approvals, redact).
import { createInterface } from "node:readline";

const URL = process.env.UT_TOOL_URL ?? "";
const TOKEN = process.env.UT_TOOL_TOKEN ?? "";

function send(msg: unknown) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

async function rpcHub(method: string, params?: unknown): Promise<any> {
  if (!URL || !TOKEN) throw new Error("UnTread tool bridge env missing");
  const res = await fetch(URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({ method, params }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`bridge HTTP ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

const rl = createInterface({ input: process.stdin });

rl.on("line", (line) => {
  const raw = line.trim();
  if (!raw) return;
  let req: any;
  try { req = JSON.parse(raw); } catch { return; }
  const { id, method, params } = req;

  if (method === "notifications/initialized" || method === "notifications/cancelled") return;

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: params?.protocolVersion ?? "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "untread-hub-bridge", version: "0.1.0" },
      },
    });
    return;
  }

  if (method === "ping") {
    if (id !== undefined) send({ jsonrpc: "2.0", id, result: {} });
    return;
  }

  if (method === "tools/list") {
    void rpcHub("tools/list").then(
      (r) => send({ jsonrpc: "2.0", id, result: { tools: Array.isArray(r?.tools) ? r.tools : [] } }),
      (e) => send({ jsonrpc: "2.0", id, error: { code: -32000, message: String((e as Error)?.message ?? e) } }),
    );
    return;
  }

  if (method === "tools/call") {
    void rpcHub("tools/call", { name: params?.name, arguments: params?.arguments ?? {} }).then(
      (r) => send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: typeof r?.text === "string" ? r.text : String(r?.text ?? "") }],
          isError: Boolean(r?.isError),
        },
      }),
      (e) => send({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: `error: ${String((e as Error)?.message ?? e)}` }], isError: true },
      }),
    );
    return;
  }

  if (id !== undefined) {
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
});

rl.on("close", () => process.exit(0));
