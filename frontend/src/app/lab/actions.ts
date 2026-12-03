"use server";

import { cookies } from "next/headers";

import { ADOPTED_COOKIE, ADOPTED_SCALP_COOKIE, encodeAdopted, encodeAdoptedScalp } from "@/lib/adopted";
import { evaluateLab, getRuleBook } from "@/lib/api";
import { createLogger } from "@/lib/logger";
import { parseScalp, type StrategyOpts } from "@/lib/strategy-url";
import type { LabEvaluation } from "@/lib/types";

const log = createLogger("lab");
const YEAR = 60 * 60 * 24 * 365;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Make this strategy the one the replay page opens with. */
export async function adoptAction(name: string, ruleset: string, opts: StrategyOpts): Promise<void> {
  (await cookies()).set(ADOPTED_COOKIE, encodeAdopted(name, ruleset, opts), {
    maxAge: 10 * YEAR,
    sameSite: "lax",
    path: "/",
  });
  log.info("Adopted strategy", { name, ruleset });
}

/** Make this scalp the one the replay page shows next to the grid (the adopted grid strategy stays). */
export async function adoptScalpAction(id: string, name: string): Promise<void> {
  const scalp = parseScalp(id);
  if (!scalp) throw new Error(`Unknown scalp ${id}`);
  (await cookies()).set(ADOPTED_SCALP_COOKIE, encodeAdoptedScalp(scalp, name), {
    maxAge: 10 * YEAR,
    sameSite: "lax",
    path: "/",
  });
  log.info("Adopted scalp", { id, name });
}

/** Go back to the replay page's built-in defaults (grid and scalp). */
export async function clearAdoptedAction(): Promise<void> {
  const jar = await cookies();
  jar.delete(ADOPTED_COOKIE);
  jar.delete(ADOPTED_SCALP_COOKIE);
}

export type EvaluateOutcome = { ok: true; result: LabEvaluation } | { ok: false; error: string };

/** Replay any option set over the whole history (several seconds the first time) and score it. */
export async function evaluateAction(
  ruleset: string,
  opts: StrategyOpts,
  cost: number,
  since: string | null,
): Promise<EvaluateOutcome> {
  try {
    const book = await getRuleBook();
    const result = await evaluateLab(ruleset, opts, cost, since && DATE_RE.test(since) ? since : null, book.engine);
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "The API isn't reachable." };
  }
}
