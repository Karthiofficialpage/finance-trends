import "server-only";

import { cacheLife, cacheTag } from "next/cache";

import { env } from "./env";
import { createLogger, isNextControlFlow } from "./logger";
import type { StrategyOpts } from "./strategy-url";
import type {
  DataStatus,
  DayDetail,
  DaysIndex,
  LabEvaluation,
  LabResults,
  MonthSummary,
  RuleBook,
  SyncResult,
} from "./types";

/** Cache tag on everything derived from the bars; the Data page expires it after adding data. */
export const BARS_TAG = "bars";

export type Health = {
  status: "ok";
  name: string;
  version: string;
  env: string;
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const log = createLogger("api");

async function request<T>(method: "GET" | "POST", path: string, init: RequestInit = {}, timeoutMs = 10_000): Promise<T> {
  const start = performance.now();
  const ms = () => Math.round(performance.now() - start);
  let res: Response;
  try {
    res = await fetch(`${env.apiUrl}/api/v1${path}`, {
      ...init,
      method,
      headers: { Accept: "application/json", ...init.headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (!isNextControlFlow(err)) log.error(`${method} ${path} unreachable`, { path, duration_ms: ms(), error: err });
    throw err;
  }
  const level = res.ok ? "info" : res.status >= 500 ? "error" : "warn";
  log[level](`${method} ${path} ${res.status}`, { path, status: res.status, duration_ms: ms() });
  if (!res.ok) {
    // FastAPI puts the reason in `detail`
    const detail = await res
      .json()
      .then((b: { detail?: unknown }) => (typeof b.detail === "string" ? b.detail : null))
      .catch(() => null);
    throw new ApiError(detail ?? `${method} ${path} failed: ${res.status}`, res.status);
  }
  return (await res.json()) as T;
}

const get = <T,>(path: string) => request<T>("GET", path);

export async function getHealth(): Promise<Health | null> {
  try {
    return await get<Health>("/health");
  } catch {
    return null;
  }
}

export async function getDays(): Promise<DaysIndex> {
  "use cache";
  cacheLife("minutes");
  cacheTag(BARS_TAG);
  return get<DaysIndex>("/strategy/days");
}

/**
 * Past sessions never change for a given engine version, so results are cached for long.
 * `engine` (from the rule book) is part of the cache key: changing the strategy code invalidates them.
 */
/**
 * X5, E4-E11 query params. The X5 distance is left out when X5 is off so every "off" request shares
 * one cache entry; unset E8 bounds are left out.
 */
const x5Query = (n: StrategyOpts) =>
  `${n.on ? `tolerance=true&near_miss=${n.pts}` : "tolerance=false"}&watch=${n.watch}&fvg=${n.fvg}&fail_wait=${n.fw}` +
  `&trend=${n.trend}&max_trades=${n.maxn}` +
  (n.conf !== "off" ? `&confirm=${n.conf}` : "") +
  (n.rearm ? "&rearm=true" : "") +
  (n.emin !== null ? `&entry_min=${n.emin}` : "") +
  (n.emax !== null ? `&entry_max=${n.emax}` : "");

/** Replaying a new option set over the whole history takes several seconds; the presets warm up at startup. */
const LAB_TIMEOUT = 180_000;

const labScope = (cost: number, since: string | null) => `cost=${cost}${since ? `&since=${since}` : ""}`;

/** Every strategy lab preset, scored over the whole history (or from `since`). */
export async function getLab(cost: number, since: string | null, engine: string): Promise<LabResults> {
  "use cache";
  cacheLife("hours");
  cacheTag(BARS_TAG);
  return request<LabResults>("GET", `/strategy/lab?${labScope(cost, since)}&v=${engine}`, {}, LAB_TIMEOUT);
}

/** Any option set, scored like the presets. */
export async function evaluateLab(
  ruleset: string,
  opts: StrategyOpts,
  cost: number,
  since: string | null,
  engine: string,
): Promise<LabEvaluation> {
  "use cache";
  cacheLife("hours");
  cacheTag(BARS_TAG);
  const q = `ruleset=${encodeURIComponent(ruleset)}&${x5Query(opts)}&${labScope(cost, since)}&v=${engine}`;
  return request<LabEvaluation>("GET", `/strategy/lab/evaluate?${q}`, {}, LAB_TIMEOUT);
}


export async function getDay(day: string, ruleset: string, opts: StrategyOpts, engine: string): Promise<DayDetail> {
  "use cache";
  cacheLife("hours");
  cacheTag(BARS_TAG);
  return get<DayDetail>(
    `/strategy/days/${day}?ruleset=${encodeURIComponent(ruleset)}&${x5Query(opts)}&scalp=${opts.scalp}&v=${engine}`,
  );
}

export async function getMonth(month: string, ruleset: string, opts: StrategyOpts, engine: string): Promise<MonthSummary> {
  "use cache";
  cacheLife("hours");
  cacheTag(BARS_TAG);
  return get<MonthSummary>(
    `/strategy/months/${month}?ruleset=${encodeURIComponent(ruleset)}&${x5Query(opts)}&v=${engine}`,
  );
}

/** Cached briefly: it carries the engine version that keys every other cached result. */
export async function getRuleBook(): Promise<RuleBook> {
  "use cache";
  cacheLife("seconds");
  return get<RuleBook>("/strategy/rules");
}

/** Source CSV state and the last update. Never cached: it changes while a pull runs. */
export async function getDataStatus(): Promise<DataStatus> {
  return get<DataStatus>("/data/status");
}

/** Pull new 1-minute bars from Yahoo into the source CSV. A month of bars can take a while. */
export async function refreshData(range: { start?: string; end?: string } = {}): Promise<SyncResult> {
  return request<SyncResult>(
    "POST",
    "/data/refresh",
    { body: JSON.stringify(range), headers: { "Content-Type": "application/json" } },
    180_000,
  );
}

/** Merge an uploaded CSV into the source CSV. */
export async function uploadData(body: Blob): Promise<SyncResult> {
  return request<SyncResult>("POST", "/data/upload", { body, headers: { "Content-Type": "text/csv" } }, 300_000);
}
