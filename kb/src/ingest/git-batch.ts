// Runs independent read-only git queries concurrently while staying synchronous for the caller (runIngest is sync):
// a worker thread spawns them, bounded, and this thread blocks on Atomics.wait. Each result matches runGit exactly:
// trimmed stdout, "" on non-zero exit, signal, the 4 s timeout, spawn error or >1 MiB output. If the worker path
// fails in any way, every query is re-run serially through runGit, so output never depends on which path ran.
import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads";
import { runGit } from "./util.ts";

export interface GitJob {
  cwd: string;
  args: string[];
}

const CONCURRENCY = 8;
const PER_CALL_TIMEOUT_MS = 4000;
const MAX_STDOUT = 1024 * 1024; // execFileSync's default maxBuffer

const WORKER_SRC = `
const { workerData } = require("node:worker_threads");
const { spawn } = require("node:child_process");
const { jobs, port, sab, concurrency, timeoutMs, maxStdout } = workerData;
const flag = new Int32Array(sab);
const finish = (msg) => {
  try { port.postMessage(msg); } catch {}
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
};
const one = (job) => new Promise((resolve) => {
  let settled = false;
  const done = (v) => { if (!settled) { settled = true; resolve(v); } };
  let child;
  try {
    child = spawn("git", ["-C", job.cwd, ...job.args], { stdio: ["ignore", "pipe", "ignore"], timeout: timeoutMs });
  } catch { return done(""); }
  const chunks = [];
  let size = 0;
  child.stdout.on("data", (b) => {
    size += b.length;
    if (size > maxStdout) { child.kill(); done(""); } else chunks.push(b);
  });
  child.on("error", () => done(""));
  child.on("close", (code, signal) => done(code === 0 && !signal ? Buffer.concat(chunks).toString("utf8").trim() : ""));
});
(async () => {
  const out = new Array(jobs.length);
  let next = 0;
  const lane = async () => { while (next < jobs.length) { const i = next++; out[i] = await one(jobs[i]); } };
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, lane));
  finish(out);
})().catch(() => finish(null));
`;

function runInWorker(jobs: GitJob[]): string[] | null {
  const sab = new SharedArrayBuffer(4);
  const flag = new Int32Array(sab);
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(WORKER_SRC, {
    eval: true,
    workerData: { jobs, port: port2, sab, concurrency: CONCURRENCY, timeoutMs: PER_CALL_TIMEOUT_MS, maxStdout: MAX_STDOUT },
    transferList: [port2],
  });
  try {
    // Each call already has its own timeout, so this bound only trips if the worker itself is wedged.
    const waves = Math.ceil(jobs.length / CONCURRENCY);
    if (Atomics.wait(flag, 0, 0, waves * PER_CALL_TIMEOUT_MS + 10_000) === "timed-out") return null;
    const msg = receiveMessageOnPort(port1)?.message;
    return Array.isArray(msg) && msg.length === jobs.length && msg.every((s) => typeof s === "string") ? msg : null;
  } finally {
    port1.close();
    void worker.terminate();
  }
}

export function runGitBatch(jobs: GitJob[]): string[] {
  if (jobs.length > 1) {
    try {
      const out = runInWorker(jobs);
      if (out) return out;
    } catch {
      // fall through to the serial path
    }
  }
  return jobs.map((j) => runGit(j.cwd, j.args));
}
