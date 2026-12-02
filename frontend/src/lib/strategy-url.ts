import { MAX_OPENING_WATCH, MAX_TARGET_TOLERANCE, OPENING_WATCH, TARGET_TOLERANCE } from "@/lib/trend-core/strategy";

/**
 * The optional rules that work with every rule set: X5 near-miss target (on/off switch plus its
 * distance in points), E4 opening watch (minutes after the open with no entries, 0 = off) and E5
 * fair value gap entry filter (off by default) and E6 wait after a failed trade (off by default).
 */
export type StrategyOpts = { on: boolean; pts: number; watch: number; fvg: boolean; fw: boolean };

export const DEFAULT_OPTS: StrategyOpts = { on: true, pts: TARGET_TOLERANCE, watch: OPENING_WATCH, fvg: false, fw: false };

/** Clamp to the accepted range and to 0.25-pt steps; NaN falls back to the default. */
export function clampNearMiss(pts: number): number {
  if (!Number.isFinite(pts)) return TARGET_TOLERANCE;
  return Math.min(MAX_TARGET_TOLERANCE, Math.max(0, Math.round(pts * 4) / 4));
}

/** E4 minutes: whole minutes from 0 to MAX_OPENING_WATCH; NaN falls back to the default. */
export function clampWatch(min: number): number {
  if (!Number.isFinite(min)) return OPENING_WATCH;
  return Math.min(MAX_OPENING_WATCH, Math.max(0, Math.round(min)));
}

const num = (v: unknown, fallback: number) => (typeof v === "string" && v.trim() !== "" ? Number(v) : fallback);

/** Reads `x5=off`, `near=<pts>`, `watch=<min>`, `fvg=on` and `fw=on` from the replay page URL. */
export function parseOpts(x5: unknown, near: unknown, watch: unknown, fvg?: unknown, fw?: unknown): StrategyOpts {
  return {
    on: x5 !== "off",
    pts: clampNearMiss(num(near, TARGET_TOLERANCE)),
    watch: clampWatch(num(watch, OPENING_WATCH)),
    fvg: fvg === "on",
    fw: fw === "on",
  };
}

/** Replay page URL. Only values that differ from the defaults (X5 on at 2 pts, E4 30 min, E5 off, E6 off) go in the URL. */
export function strategyHref(day: string | null, ruleset: string, opts: StrategyOpts = DEFAULT_OPTS) {
  const q = new URLSearchParams();
  if (day) q.set("day", day);
  q.set("rules", ruleset);
  if (!opts.on) q.set("x5", "off");
  if (opts.pts !== TARGET_TOLERANCE) q.set("near", String(opts.pts));
  if (opts.watch !== OPENING_WATCH) q.set("watch", String(opts.watch));
  if (opts.fvg) q.set("fvg", "on");
  if (opts.fw) q.set("fw", "on");
  return `/strategy?${q}` as const;
}

/** Short label, e.g. "X5 ±3" (or "" when switched off). */
export const nearMissLabel = (n: StrategyOpts) => (n.on ? `X5 ±${n.pts}` : "");

/** Short label, e.g. "E4 30 min" (or "" when switched off). */
export const watchLabel = (n: StrategyOpts) => (n.watch > 0 ? `E4 ${n.watch} min` : "");

/** Short label, "E5 FVG" (or "" when switched off). */
export const fvgLabel = (n: StrategyOpts) => (n.fvg ? "E5 FVG" : "");

/** Short label, "E6 wait" (or "" when switched off). */
export const failWaitLabel = (n: StrategyOpts) => (n.fw ? "E6 wait" : "");
