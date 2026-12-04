import "server-only";

import { cacheLife, cacheTag } from "next/cache";

import { env } from "./env";
import { levelBreakQuery } from "./level-break";
import { createLogger, isNextControlFlow } from "./logger";
import { lbQuery, type StrategyOpts, x5Query } from "./strategy-url";
import type {
  Candles,
  ChartCandles,
  ChartInsights,
  DataStatus,
  DayDetail,
  DaysIndex,
  LabEvaluation,
  LevelBreakDay,
  LevelBreakParams,
  LevelBreakPerformance,
  LevelBreakRules,
  LabResults,
  LiveData,
  MonthSummary,
  RuleBook,
  SyncResult,
  PerformanceView,
  WorkingDay,
  WorkingParams,
  WorkingPerformance,
  WorkingRules,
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
    `/strategy/days/${day}?ruleset=${encodeURIComponent(ruleset)}&${x5Query(opts)}&scalp=${opts.scalp}${lbQuery(opts)}&v=${engine}`,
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

/** Today's session from Yahoo with the strategy applied. Never cached: it changes every few seconds. */
export async function getLive(query: string): Promise<LiveData> {
  return request<LiveData>("GET", `/strategy/live?${query}`, { cache: "no-store" }, 30_000);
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

export const workingQuery = (p: WorkingParams) =>
  `candles=${p.candles ?? "1m"}&grid=${p.grid}&band=${p.band}&watch=${p.watch}&cutoff=${p.cutoff}&side=${p.side}&near=${p.near}&confirm=${p.confirm}&max_loss=${p.max_loss}&min_reward=${p.min_reward}&close_book=${p.close_book}&zone_close=${p.zone_close}&wick_stop=${p.wick_stop}`;

/** Working Strategy: the rules in plain words, with the chosen numbers filled in. */
export async function getWorkingRules(p: WorkingParams): Promise<WorkingRules> {
  "use cache";
  cacheLife("minutes");
  return get<WorkingRules>(`/working/rules?${workingQuery(p)}`);
}

/** Working Strategy: one session with its setup, levels and ranges. Expired with the bars by the Data page. */
export async function getWorkingDay(day: string, p: WorkingParams): Promise<WorkingDay> {
  "use cache";
  cacheLife("minutes");
  cacheTag(BARS_TAG);
  return get<WorkingDay>(`/working/days/${day}?${workingQuery(p)}`);
}

/** Working Strategy: the settings replayed over a month, 12 months or every year (a few seconds the first time). */
export async function getWorkingPerformance(
  day: string,
  view: PerformanceView,
  p: WorkingParams,
  cost: number,
): Promise<WorkingPerformance> {
  "use cache";
  cacheLife("minutes");
  cacheTag(BARS_TAG);
  return request<WorkingPerformance>(
    "GET",
    `/working/performance?day=${day}&view=${view}&cost=${cost}&${workingQuery(p)}`,
    {},
    60_000,
  );
}

/** The days a candle set has (the Working Strategy's day picker). */
export async function getWorkingDays(candles: Candles): Promise<DaysIndex> {
  "use cache";
  cacheLife("minutes");
  cacheTag(BARS_TAG);
  return get<DaysIndex>(`/working/days?candles=${candles}`);
}

/** Chart page: candles at a timeframe, paged back in time with `before`. Not cached: sends change them. */
export async function getChartCandles(query: string): Promise<ChartCandles> {
  return request<ChartCandles>("GET", `/chart/candles?${query}`, { cache: "no-store" }, 30_000);
}

/** Chart page: the Insights panel (pivots, returns, volatility, gaps, seasonality). */
export async function getChartInsights(query: string): Promise<ChartInsights> {
  return request<ChartInsights>("GET", `/chart/insights?${query}`, { cache: "no-store" }, 30_000);
}

/** Level Break: the rules in plain words, with the chosen numbers filled in. */
export async function getLevelBreakRules(p: LevelBreakParams): Promise<LevelBreakRules> {
  "use cache";
  cacheLife("minutes");
  return get<LevelBreakRules>(`/level-break/rules?${levelBreakQuery(p)}`);
}

/** Level Break: one session on the Working Strategy's grid. Expired with the bars by the Data page. */
export async function getLevelBreakDay(day: string, p: LevelBreakParams): Promise<LevelBreakDay> {
  "use cache";
  cacheLife("minutes");
  cacheTag(BARS_TAG);
  return get<LevelBreakDay>(`/level-break/days/${day}?${levelBreakQuery(p)}`);
}

/** Level Break: the settings replayed over a month, 12 months or every year. */
export async function getLevelBreakPerformance(
  day: string,
  view: PerformanceView,
  p: LevelBreakParams,
  cost: number,
): Promise<LevelBreakPerformance> {
  "use cache";
  cacheLife("minutes");
  cacheTag(BARS_TAG);
  return request<LevelBreakPerformance>(
    "GET",
    `/level-break/performance?day=${day}&view=${view}&cost=${cost}&${levelBreakQuery(p)}`,
    {},
    60_000,
  );
}
