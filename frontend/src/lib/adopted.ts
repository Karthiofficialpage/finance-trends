import "server-only";

import { cookies } from "next/headers";

import { parseOpts, parseScalp, type ScalpId, type StrategyOpts, strategyHref } from "./strategy-url";

/** Cookie that holds the strategy adopted in the Strategy lab: the replay page opens with it. */
export const ADOPTED_COOKIE = "trend_adopted";

/** Cookie that holds the scalp adopted in the Strategy lab, apart from the grid strategy. */
export const ADOPTED_SCALP_COOKIE = "trend_adopted_scalp";

export type Adopted = { name: string; ruleset: string; opts: StrategyOpts };
export type AdoptedScalp = { id: ScalpId; name: string };

/** Cookie value: the strategy's name plus its replay-page query (`rules=v1&watch=90&...`). */
export function encodeAdopted(name: string, ruleset: string, opts: StrategyOpts): string {
  const query = strategyHref(null, ruleset, opts).split("?")[1] ?? "";
  return JSON.stringify({ name: name.slice(0, 80), query });
}

export function decodeAdopted(value: string | undefined): Adopted | null {
  if (!value) return null;
  try {
    const { name, query } = JSON.parse(value) as { name?: unknown; query?: unknown };
    if (typeof name !== "string" || typeof query !== "string") return null;
    const q = new URLSearchParams(query);
    const ruleset = q.get("rules");
    if (!ruleset) return null;
    const get = (k: string) => q.get(k) ?? undefined;
    const opts = parseOpts({
      x5: get("x5"),
      near: get("near"),
      watch: get("watch"),
      fvg: get("fvg"),
      fw: get("fw"),
      trend: get("trend"),
      win: get("win"),
      maxn: get("maxn"),
      conf: get("conf"),
      rearm: get("rearm"),
      qx: get("qx"),
      cx: get("cx"),
      lf: get("lf"),
      cb: get("cb"),
      zc: get("zc"),
      ws: get("ws"),
      ml: get("ml"),
    });
    return { name, ruleset, opts };
  } catch {
    return null;
  }
}

/** The adopted strategy, or null when none was adopted (the replay page then uses the defaults). */
export async function getAdopted(): Promise<Adopted | null> {
  return decodeAdopted((await cookies()).get(ADOPTED_COOKIE)?.value);
}

export const encodeAdoptedScalp = (id: ScalpId, name: string): string => JSON.stringify({ id, name: name.slice(0, 80) });

export function decodeAdoptedScalp(value: string | undefined): AdoptedScalp | null {
  if (!value) return null;
  try {
    const { id, name } = JSON.parse(value) as { id?: unknown; name?: unknown };
    const scalp = parseScalp(id);
    return scalp && typeof name === "string" ? { id: scalp, name } : null;
  } catch {
    return null;
  }
}

/** The adopted scalp, or null (the replay page then shows the recommended one). */
export async function getAdoptedScalp(): Promise<AdoptedScalp | null> {
  return decodeAdoptedScalp((await cookies()).get(ADOPTED_SCALP_COOKIE)?.value);
}
