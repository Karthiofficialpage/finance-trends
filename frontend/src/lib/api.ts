import "server-only";

import { cacheLife } from "next/cache";

import { env } from "./env";
import { createLogger, isNextControlFlow } from "./logger";
import type { DayDetail, DaysIndex, MonthSummary, RuleBook } from "./types";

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

async function get<T>(path: string): Promise<T> {
  const start = performance.now();
  const ms = () => Math.round(performance.now() - start);
  let res: Response;
  try {
    res = await fetch(`${env.apiUrl}/api/v1${path}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    if (!isNextControlFlow(err)) log.error(`GET ${path} unreachable`, { path, duration_ms: ms(), error: err });
    throw err;
  }
  const level = res.ok ? "info" : res.status >= 500 ? "error" : "warn";
  log[level](`GET ${path} ${res.status}`, { path, status: res.status, duration_ms: ms() });
  if (!res.ok) throw new ApiError(`GET ${path} failed: ${res.status}`, res.status);
  return (await res.json()) as T;
}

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
  return get<DaysIndex>("/strategy/days");
}

/**
 * Past sessions never change for a given engine version, so results are cached for long.
 * `engine` (from the rule book) is part of the cache key: changing the strategy code invalidates them.
 */
export async function getDay(day: string, ruleset: string, tolerance: boolean, engine: string): Promise<DayDetail> {
  "use cache";
  cacheLife("hours");
  return get<DayDetail>(
    `/strategy/days/${day}?ruleset=${encodeURIComponent(ruleset)}&tolerance=${tolerance}&v=${engine}`,
  );
}

export async function getMonth(month: string, ruleset: string, tolerance: boolean, engine: string): Promise<MonthSummary> {
  "use cache";
  cacheLife("hours");
  return get<MonthSummary>(
    `/strategy/months/${month}?ruleset=${encodeURIComponent(ruleset)}&tolerance=${tolerance}&v=${engine}`,
  );
}

/** Cached briefly: it carries the engine version that keys every other cached result. */
export async function getRuleBook(): Promise<RuleBook> {
  "use cache";
  cacheLife("seconds");
  return get<RuleBook>("/strategy/rules");
}
