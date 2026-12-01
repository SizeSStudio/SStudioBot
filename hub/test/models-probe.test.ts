import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { probeModelEndpoint } from "../src/models-probe.ts";

describe("models-probe (endpoint connectivity & model discovery)", () => {
  let server: http.Server;
  let baseUrl = "";
  const seenHeaders: Record<string, string | string[] | undefined>[] = [];
  const seenPaths: string[] = [];

  before(async () => {
    server = http.createServer((req, res) => {
      seenHeaders.push(req.headers);
      seenPaths.push(req.url ?? "");

      if (req.url === "/openai/v1/models") {
        if (req.headers.authorization !== "Bearer sk-test-openai-secret") {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Invalid key: sk-wrong-secret-leak" } }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          data: [
            { id: "gpt-5", owned_by: "openai" },
            { id: "gpt-5-mini", owned_by: "openai" },
            { id: "gpt-5", owned_by: "openai" }, // duplicate should be deduped
          ],
        }));
        return;
      }

      if (req.url === "/anthropic/v1/models") {
        if (req.headers["x-api-key"] !== "sk-ant-secret" || req.headers["anthropic-version"] !== "2023-06-01") {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "bad anthropic auth" } }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          data: [
            { id: "claude-sonnet-4-5", display_name: "Claude Sonnet 4.5" },
            { id: "claude-haiku-4-5", display_name: "Claude Haiku 4.5" },
          ],
        }));
        return;
      }

      if (req.url === "/fallback/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ models: [{ name: "models/local-qwen" }] }));
        return;
      }

      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("discovers models from OpenAI-compatible Bearer endpoint and dedupes IDs", async () => {
    const r = await probeModelEndpoint({
      base_url: `${baseUrl}/openai/v1`,
      auth: "bearer",
      api_key: "sk-test-openai-secret",
    });
    assert.equal(r.ok, true);
    assert.equal(r.status, 200);
    assert.equal(r.path, "/openai/v1/models");
    assert.deepEqual(
      r.models.map((m) => m.id),
      ["gpt-5", "gpt-5-mini"],
    );
  });

  it("sends x-api-key and anthropic-version to /v1/models for Anthropic endpoints", async () => {
    const r = await probeModelEndpoint({
      base_url: `${baseUrl}/anthropic`,
      auth: "x-api-key",
      api_key: "sk-ant-secret",
    });
    assert.equal(r.ok, true);
    assert.equal(r.path, "/anthropic/v1/models");
    assert.equal(r.models.length, 2);
    assert.equal(r.models[0]?.id, "claude-sonnet-4-5");
    assert.equal(r.models[0]?.name, "Claude Sonnet 4.5");
  });

  it("falls back from /v1/models (404) to /models and strips models/ prefix", async () => {
    const r = await probeModelEndpoint({
      base_url: `${baseUrl}/fallback`,
      auth: "bearer",
      api_key: "sk-local",
    });
    assert.equal(r.ok, true);
    assert.equal(r.path, "/fallback/models");
    assert.deepEqual(r.models.map((m) => m.id), ["local-qwen"]);
  });

  it("resolves saved endpoint config & secrets without client sending api_key", async () => {
    const r = await probeModelEndpoint(
      { endpoint: "my_ant" },
      {
        getModelsConf: () => ({
          endpoints: { my_ant: { base_url: `${baseUrl}/anthropic`, auth: "x-api-key", key_ref: "ANTHROPIC_API_KEY" } },
          tiers: {},
        }) as never,
        getSecret: (name) => (name === "ANTHROPIC_API_KEY" ? "sk-ant-secret" : undefined),
      },
    );
    assert.equal(r.ok, true);
    assert.equal(r.models.length, 2);
  });

  it("redacts raw API key from upstream error responses", async () => {
    const r = await probeModelEndpoint({
      base_url: `${baseUrl}/openai/v1`,
      auth: "bearer",
      api_key: "sk-wrong-secret-leak",
    });
    assert.equal(r.ok, false);
    assert.equal(r.status, 401);
    assert.ok(r.error && !r.error.includes("sk-wrong-secret-leak"), `secret leaked in error: ${r.error}`);
  });

  it("refuses unsafe URL schemes and missing secrets", async () => {
    const badScheme = await probeModelEndpoint({ base_url: "file:///etc/passwd", auth: "bearer", api_key: "sk-1" });
    assert.equal(badScheme.ok, false);
    assert.match(badScheme.error ?? "", /http/);

    const noKey = await probeModelEndpoint(
      { base_url: `${baseUrl}/openai/v1`, auth: "bearer", key_ref: "MISSING_KEY" },
      { getSecret: () => undefined },
    );
    assert.equal(noKey.ok, false);
    assert.match(noKey.error ?? "", /MISSING_KEY/);
  });
});
