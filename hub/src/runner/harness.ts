// Selectable Main Agent Harness router: reads models.yaml `harness.kind` live per turn so switching between
// embedded Pi (API key) and official Antigravity (`agy acp` subscription) takes effect immediately without restart.
import type { Db } from "../db/db.ts";
import { harnessConf, tierConf, type Tier } from "../config/load.ts";
import { proxyCommitChecker, type CommitChecker } from "../commit-check.ts";
import { proxyCall, type TierCall } from "../triage/complete.ts";
import { AgyAcpRunner, resolveAgyTierModel } from "./agy-acp.ts";
import { AgyTriagePool, agyCommitChecker, agyComplete } from "./agy-triage.ts";
import { PiRunner } from "./pi.ts";
import type { RunOpts, RunResult, Runner } from "./types.ts";

export class HarnessRunner implements Runner {
  readonly pi: PiRunner;
  readonly agy: AgyAcpRunner;
  #activeRunner = new Map<string, Runner>();

  constructor(piRoot: string, proxyBase: string, agy?: AgyAcpRunner) {
    this.pi = new PiRunner(piRoot, proxyBase);
    this.agy = agy ?? new AgyAcpRunner(piRoot);
  }

  async run(o: RunOpts): Promise<RunResult> {
    const chosen: Runner = harnessConf().kind === "agy-acp" ? this.agy : this.pi;
    this.#activeRunner.set(o.lane, chosen);
    try {
      return await chosen.run(o);
    } finally {
      if (this.#activeRunner.get(o.lane) === chosen) this.#activeRunner.delete(o.lane);
    }
  }

  async steer(lane: string, text: string, inbox_id: number): Promise<boolean> {
    const cur = this.#activeRunner.get(lane);
    if (!cur) return false;
    return cur.steer(lane, text, inbox_id);
  }

  close() {
    this.agy.close();
  }
}

/** Label recorded into `runs.model` for observability. */
export function activeModelLabel(tier: Tier): string | null {
  const h = harnessConf();
  if (h.kind === "agy-acp") {
    const { model, thought } = resolveAgyTierModel(h, tier);
    return `agy:${model}-${thought}`;
  }
  try { return tierConf(tier).model; } catch { return null; }
}

/** Live-routed TierCall: uses warm agy Hydrogen pool when harness is agy-acp + triage_via_harness is enabled. */
export function harnessComplete(db: Db, proxyBase: string, pool: AgyTriagePool, timeoutMs = 120_000, label = "triage:"): TierCall {
  const byProxy = proxyCall(db, proxyBase, timeoutMs, label);
  const byAgy = agyComplete(pool, timeoutMs);
  return (o) => {
    const h = harnessConf();
    if (h.kind === "agy-acp" && h.triage_via_harness) return byAgy(o);
    return byProxy(o);
  };
}

/** Live-routed commitment checker for others' conversations. */
export function harnessCommitChecker(db: Db, proxyBase: string, pool: AgyTriagePool, timeoutMs = 60_000): CommitChecker {
  const byProxy = proxyCommitChecker(db, proxyBase, timeoutMs);
  const byAgy = agyCommitChecker(pool, timeoutMs);
  return (draft, o) => {
    const h = harnessConf();
    if (h.kind === "agy-acp" && h.triage_via_harness) return byAgy(draft, o);
    return byProxy(draft, o);
  };
}
