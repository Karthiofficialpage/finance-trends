import { MAX_TARGET_TOLERANCE, TARGET_TOLERANCE } from "@/lib/trend-core/strategy";

/** Rule X5 near-miss target: on/off switch plus its distance in points. */
export type NearMiss = { on: boolean; pts: number };

export const DEFAULT_NEAR_MISS: NearMiss = { on: true, pts: TARGET_TOLERANCE };

/** Clamp to the accepted range and to 0.25-pt steps; NaN falls back to the default. */
export function clampNearMiss(pts: number): number {
  if (!Number.isFinite(pts)) return TARGET_TOLERANCE;
  return Math.min(MAX_TARGET_TOLERANCE, Math.max(0, Math.round(pts * 4) / 4));
}

/** Reads `x5=off` and `near=<pts>` from the replay page URL. */
export function parseNearMiss(x5: unknown, near: unknown): NearMiss {
  const raw = typeof near === "string" && near.trim() !== "" ? Number(near) : TARGET_TOLERANCE;
  return { on: x5 !== "off", pts: clampNearMiss(raw) };
}

/** Replay page URL. X5 is on at 2 pts by default, so only "off" and a non-default distance go in the URL. */
export function strategyHref(day: string | null, ruleset: string, nearMiss: NearMiss = DEFAULT_NEAR_MISS) {
  const q = new URLSearchParams();
  if (day) q.set("day", day);
  q.set("rules", ruleset);
  if (!nearMiss.on) q.set("x5", "off");
  if (nearMiss.pts !== TARGET_TOLERANCE) q.set("near", String(nearMiss.pts));
  return `/strategy?${q}` as const;
}

/** Short label, e.g. "X5 ±3" (or "" when switched off). */
export const nearMissLabel = (n: NearMiss) => (n.on ? `X5 ±${n.pts}` : "");
