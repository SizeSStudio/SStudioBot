#!/usr/bin/env node
// ut-relay (compat: sbot-relay): UT_RELAY_CONFIG / RELAY_CONFIG names relay.yaml (default /etc/ut-relay/relay.yaml,
// fallback /etc/sbot-relay/relay.yaml). SIGHUP re-reads it without dropping other sessions; a bad file on reload is
// logged and the old one kept. When UT_RELAY_PORT_FILE is set, writes the bound port atomically after listen.
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadConf } from "./config.ts";
import { jsonLog, startRelay } from "./relay.ts";

function resolveConfigFile(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.UT_RELAY_CONFIG ?? env.RELAY_CONFIG;
  if (explicit) return explicit;
  const utDefault = "/etc/ut-relay/relay.yaml";
  return existsSync(utDefault) ? utDefault : "/etc/sbot-relay/relay.yaml";
}

function writePortFileAtomic(portFile: string, port: number) {
  const dir = dirname(portFile);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.port.${process.pid}.${Date.now()}.tmp`);
  writeFileSync(tmp, `${port}\n`, { mode: 0o600 });
  renameSync(tmp, portFile);
}

const file = resolveConfigFile();
const conf = loadConf(file);
const relay = await startRelay(conf);

const portFile = process.env.UT_RELAY_PORT_FILE;
if (portFile) writePortFileAtomic(portFile, relay.port);
jsonLog("ready", { host: conf.listen.host, port: relay.port });

process.on("SIGHUP", () => {
  try { relay.reload(loadConf(file)); } catch (e) { jsonLog("reload_failed", { err: String((e as Error).message).slice(0, 200) }); }
});
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await relay.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
