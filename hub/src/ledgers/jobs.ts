// The jobs behind 读参觉改, for main.ts's Scheduler (03 「timers」): event texts, code handlers and hooks, kept here
// so main only merges them in. Ported from core/src/main.ts's wiring.
//   review_day / week / month — event jobs: reflect.ts writes the facts; opened starts review_open, notRun files the
//                               hole, beforeTick files what passed its deadline. Opt-in, as in core: not a default job
//   matter_review             — tidy (ledgers/tidy.ts): questions in the client, one push a day
//   lens_day / week / month   — silent: one reading per lens and period, then the lens queue runs
//   once a day, from the tick — self items fade (§寸4), untouched suggestions expire; code, idempotent
import type { JobSpec } from "../config/load.ts";
import { kvGet, kvSet } from "../db/ambient.ts";
import { log } from "../log.ts";
import { kickLens, queueHorizonReadings } from "../lens/lens.ts";
import type { EventText, JobHandler, SchedulerHooks } from "../timers/schedule.ts";
import { localStamp } from "../time.ts";
import { fadeSelfItems, today } from "./life.ts";
import { morningText } from "./morning.ts";
import { REVIEW_JOBS, closeDueReviews, reviewDayText, reviewMonthText, reviewNotRun, reviewOpened, reviewWeekText } from "./reflect.ts";
import { expireSuggestions } from "./suggest.ts";
import { runTidy } from "./tidy.ts";

const CHORES_KEY = "ledgers.chores_day";

/** after 03:00 local, once per day: cheap and idempotent, so a restart that runs it twice does no harm */
export function dailyChores(now = Date.now()): boolean {
  const day = today(now);
  if (kvGet(CHORES_KEY) === day || localStamp(now).slice(11, 16) < "03:00") return false;
  kvSet(CHORES_KEY, day);
  const faded = fadeSelfItems(now), expired = expireSuggestions(now);
  if (faded.length || expired) log("ledgers", "daily chores", { faded: faded.length, expired });
  return true;
}

export const ledgerTexts: Record<string, EventText> = {
  review_day: () => reviewDayText(),
  review_week: () => reviewWeekText(),
  review_month: () => reviewMonthText(),
};

export const ledgerHandlers: Record<string, JobHandler> = {
  matter_review: async () => { await runTidy(); },
  lens_day: async () => { queueHorizonReadings("day"); await kickLens(); },
  lens_week: async () => { queueHorizonReadings("week"); await kickLens(); },
  lens_month: async () => { queueHorizonReadings("month"); await kickLens(); },
};

/** merged with main's own hooks (the morning's night rows) */
export const ledgerHooks: Required<SchedulerHooks> = {
  beforeTick: () => { closeDueReviews(); dailyChores(); },
  opened: (name: string, job: JobSpec, key: string) => (REVIEW_JOBS[job.do] ? reviewOpened(name, job, key) : undefined),
  notRun: (name: string, job: JobSpec, due: number, why: string) => { if (REVIEW_JOBS[job.do]) reviewNotRun(name, job, due, why); },
};

/** the ledgers' half of the morning facts (push's half — night rows, ease — is main's morningFacts) */
export const morningLedgerText = (now = Date.now()) => morningText(now);
