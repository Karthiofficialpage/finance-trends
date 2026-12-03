import {
  CONFIRM_MODES,
  type ConfirmMode,
  type EntryFilters,
  MAX_ENTRY_DISTANCE,
  MAX_LOSS,
  MAX_OPENING_WATCH,
  MAX_TARGET_TOLERANCE,
  MAX_TRADES_PER_DAY,
  OPENING_WATCH,
  TARGET_TOLERANCE,
} from "@/lib/trend-core/strategy";
import type { LabConfig } from "@/lib/types";

/**
 * The optional rules that work with every rule set: X5 near-miss target (on/off switch plus its
 * distance in points), E4 opening watch (minutes after the open with no entries, 0 = off) and E5
 * fair value gap entry filter (off by default) and E6 wait after a failed trade (off by default), plus the
 * E7 trend with the day, E8 entry window (`emin`-`emax` pts past the level, null = no bound) and E9 daily
 * limit (`maxn` entries, 0 = no limit), all off by default.
 */
export type StrategyOpts = {
  on: boolean;
  pts: number;
  watch: number;
  fvg: boolean;
  fw: boolean;
  trend: boolean;
  emin: number | null;
  emax: number | null;
  maxn: number;
  conf: ConfirmMode; // E10 next-candle confirmation
  rearm: boolean; // E11 re-arm after target
  qx: boolean; // X6 quick exit when the next candle closes against the trade
  cx: boolean; // X7 a win needs a candle close at/past the take-profit
  lf: boolean; // X8 a win fills at the take-profit (limit order), not the low/high
  cb: boolean; // X9 a win is booked at its candle's close (on by default)
  zc: boolean; // X10 a win needs a close inside the target's ±15 range
  ws: boolean; // X11 a wick reaching the wrong line exits at the close
  ml: number; // X12 a resting stop order this many pts from the entry (0 = off)
  scalp: ScalpId; // the scalp preset the replay page shows next to the grid
};

/** The lab's scalp presets (backend `app.services.lab.SCALPS`); the replay page shows one of them. */
export const SCALP_IDS = ["late-orb", "late-orb-20-10", "late-orb-no-guard", "early-orb"] as const;
export type ScalpId = (typeof SCALP_IDS)[number];
export const DEFAULT_SCALP: ScalpId = "late-orb";

/** Short names of the scalp presets (the lab's names, backend `app.services.lab.SCALPS`). */
export const SCALP_NAMES: Record<ScalpId, string> = {
  "late-orb": "Late range breakout, ±15",
  "late-orb-20-10": "Late range breakout, +20 / -10",
  "late-orb-no-guard": "Late range breakout, no guard",
  "early-orb": "Range breakout from 09:30",
};

/** A scalp id from a URL / cookie value; anything unknown is null. */
export const parseScalp = (v: unknown): ScalpId | null =>
  SCALP_IDS.includes(v as ScalpId) ? (v as ScalpId) : null;

export const DEFAULT_OPTS: StrategyOpts = {
  on: true,
  pts: TARGET_TOLERANCE,
  watch: OPENING_WATCH,
  fvg: false,
  fw: false,
  trend: false,
  emin: null,
  emax: null,
  maxn: 0,
  conf: "off",
  rearm: false,
  qx: false,
  cx: false,
  lf: false,
  cb: true,
  zc: false,
  ws: false,
  ml: 0,
  scalp: DEFAULT_SCALP,
};

/** The E7-E10 part of the options, as the strategy engine takes them. */
export const filtersOf = (o: StrategyOpts): EntryFilters => ({
  trend: o.trend,
  entryMin: o.emin,
  entryMax: o.emax,
  maxTrades: o.maxn,
  confirm: o.conf,
  rearm: o.rearm,
  quickExit: o.qx,
  closeExit: o.cx,
  limitFill: o.lf,
  closeBook: o.cb,
  zoneClose: o.zc,
  wickStop: o.ws,
  maxLoss: o.ml,
});

/** E10 choices for the pickers: [mode, label]. */
export const CONFIRM_CHOICES: readonly [ConfirmMode, string][] = [
  ["off", "Off"],
  ["same", "Same color only"],
  ["follow", "Follow its color"],
];

/** E10 mode from a URL / API value; anything unknown is off. */
export const parseConfirm = (v: unknown): ConfirmMode =>
  CONFIRM_MODES.includes(v as ConfirmMode) ? (v as ConfirmMode) : "off";

/** E8 bound: 0 to MAX_ENTRY_DISTANCE in 0.5-pt steps, or null (no bound) for blank / NaN. */
export function clampEntry(pts: number | null): number | null {
  if (pts === null || !Number.isFinite(pts)) return null;
  return Math.min(MAX_ENTRY_DISTANCE, Math.max(0, Math.round(pts * 2) / 2));
}

/** X12 max loss: 0 (off) to MAX_LOSS pts, in half points. */
export function clampMaxLoss(pts: number): number {
  if (!Number.isFinite(pts)) return 0;
  return Math.min(MAX_LOSS, Math.max(0, Math.round(pts * 2) / 2));
}

/** E9 entries a day: whole numbers 0 (no limit) to MAX_TRADES_PER_DAY. */
export function clampMaxTrades(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(MAX_TRADES_PER_DAY, Math.max(0, Math.round(n)));
}

/** "17-25", "17-" or "-25" -> [17, 25], [17, null], [null, 25]; anything else -> no window. */
export function parseWindow(v: unknown): [number | null, number | null] {
  if (typeof v !== "string" || !/^\d*\.?\d*-\d*\.?\d*$/.test(v)) return [null, null];
  const [a, b] = v.split("-").map((x) => (x === "" ? null : clampEntry(Number(x))));
  return a !== null && b !== null && a > b ? [null, null] : [a, b];
}

/** URL form of the E8 window, or "" when it is off. */
export const windowParam = (o: Pick<StrategyOpts, "emin" | "emax">) =>
  o.emin === null && o.emax === null ? "" : `${o.emin ?? ""}-${o.emax ?? ""}`;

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

/** The replay page URL params this module reads and writes. */
export type OptsParams = {
  x5?: unknown;
  near?: unknown;
  watch?: unknown;
  fvg?: unknown;
  fw?: unknown;
  trend?: unknown;
  win?: unknown;
  maxn?: unknown;
  conf?: unknown;
  rearm?: unknown;
  qx?: unknown;
  cx?: unknown;
  lf?: unknown;
  cb?: unknown;
  zc?: unknown;
  ws?: unknown;
  ml?: unknown;
  scalp?: unknown;
};

/** Reads `x5=off`, `near=<pts>`, `watch=<min>`, `fvg=on`, `fw=on`, `trend=on`, `win=<min>-<max>`, `maxn=<n>`, `conf=same|follow`, `rearm=on`, `qx=on`, `cx=on`, `lf=on`, `cb=off`, `zc=on`, `ws=on`, `ml=<pts>` and `scalp=<id>`. */
export function parseOpts(p: OptsParams): StrategyOpts {
  const [emin, emax] = parseWindow(p.win);
  return {
    on: p.x5 !== "off",
    pts: clampNearMiss(num(p.near, TARGET_TOLERANCE)),
    watch: clampWatch(num(p.watch, OPENING_WATCH)),
    fvg: p.fvg === "on",
    fw: p.fw === "on",
    trend: p.trend === "on",
    emin,
    emax,
    maxn: clampMaxTrades(num(p.maxn, 0)),
    conf: parseConfirm(p.conf),
    rearm: p.rearm === "on",
    qx: p.qx === "on",
    cx: p.cx === "on",
    lf: p.lf === "on",
    cb: p.cb !== "off",
    zc: p.zc === "on",
    ws: p.ws === "on",
    ml: clampMaxLoss(num(p.ml, 0)),
    scalp: parseScalp(p.scalp) ?? DEFAULT_SCALP,
  };
}

/**
 * True when any grid option is set in the URL (otherwise the replay page uses the adopted strategy).
 * `scalp` is left out: it picks the scalp only, so the adopted grid stays.
 */
export const hasOptsParams = (p: OptsParams & { rules?: unknown }) =>
  Object.entries(p).some(([k, v]) => k !== "scalp" && v !== undefined);

/** Replay page URL. Only values that differ from the defaults (X5 on at 2 pts, E4 30 min, E5-E9 off) go in the URL. */
export function strategyHref(day: string | null, ruleset: string, opts: StrategyOpts = DEFAULT_OPTS) {
  const q = new URLSearchParams();
  if (day) q.set("day", day);
  q.set("rules", ruleset);
  if (!opts.on) q.set("x5", "off");
  if (opts.pts !== TARGET_TOLERANCE) q.set("near", String(opts.pts));
  if (opts.watch !== OPENING_WATCH) q.set("watch", String(opts.watch));
  if (opts.fvg) q.set("fvg", "on");
  if (opts.fw) q.set("fw", "on");
  if (opts.trend) q.set("trend", "on");
  if (windowParam(opts)) q.set("win", windowParam(opts));
  if (opts.maxn > 0) q.set("maxn", String(opts.maxn));
  if (opts.conf !== "off") q.set("conf", opts.conf);
  if (opts.rearm) q.set("rearm", "on");
  if (opts.qx) q.set("qx", "on");
  if (opts.cx) q.set("cx", "on");
  if (opts.lf) q.set("lf", "on");
  if (!opts.cb) q.set("cb", "off");
  if (opts.zc) q.set("zc", "on");
  if (opts.ws) q.set("ws", "on");
  if (opts.ml > 0) q.set("ml", String(opts.ml));
  if (opts.scalp !== DEFAULT_SCALP) q.set("scalp", opts.scalp);
  return `/strategy?${q}` as const;
}

/** Live page URL with the same options as the replay page (no day: it is always today). */
export function liveHref(ruleset: string, opts: StrategyOpts = DEFAULT_OPTS) {
  return `/live?${strategyHref(null, ruleset, opts).split("?")[1]}` as const;
}

/** Short label, e.g. "X5 ±3" (or "" when switched off). */
export const nearMissLabel = (n: StrategyOpts) => (n.on ? `X5 ±${n.pts}` : "");

/** Short label, e.g. "E4 30 min" (or "" when switched off). */
export const watchLabel = (n: StrategyOpts) => (n.watch > 0 ? `E4 ${n.watch} min` : "");

/** Short label, "E5 FVG" (or "" when switched off). */
export const fvgLabel = (n: StrategyOpts) => (n.fvg ? "E5 FVG" : "");

/** Short label, "E6 wait" (or "" when switched off). */
export const failWaitLabel = (n: StrategyOpts) => (n.fw ? "E6 wait" : "");

/** Short label, "E7 trend" (or "" when switched off). */
export const trendLabel = (n: StrategyOpts) => (n.trend ? "E7 trend" : "");

/** Short label, e.g. "E8 17-25" or "E8 ≥17" (or "" when switched off). */
export const windowLabel = (n: StrategyOpts) =>
  n.emin === null && n.emax === null
    ? ""
    : n.emax === null
      ? `E8 ≥${n.emin}`
      : n.emin === null
        ? `E8 ≤${n.emax}`
        : `E8 ${n.emin}-${n.emax}`;

/** Short label, e.g. "E9 1/day" (or "" when switched off). */
export const maxTradesLabel = (n: StrategyOpts) => (n.maxn > 0 ? `E9 ${n.maxn}/day` : "");

/** Short label, "E10 same" / "E10 follow" (or "" when switched off). */
export const confirmLabel = (n: StrategyOpts) => (n.conf !== "off" ? `E10 ${n.conf}` : "");

/** Short label, "E11 re-arm" (or "" when switched off). */
export const rearmLabel = (n: StrategyOpts) => (n.rearm ? "E11 re-arm" : "");

/** Short label, "X6 quick exit" (or "" when switched off). */
export const quickExitLabel = (n: StrategyOpts) => (n.qx ? "X6 quick exit" : "");
/** Short label, "X7 close in range" (or "" when switched off). */
export const closeExitLabel = (n: StrategyOpts) => (n.cx ? "X7 close in range" : "");
/** Short label, "X8 limit fill" (or "" when switched off). */
export const limitFillLabel = (n: StrategyOpts) => (n.lf ? "X8 limit fill" : "");
/** Short labels for X9-X11 (or "" when switched off). */
export const closeBookLabel = (n: StrategyOpts) => (n.cb ? "" : "X9 off (wins at the low/high)");
export const zoneCloseLabel = (n: StrategyOpts) => (n.zc ? "X10 body in target range" : "");
export const wickStopLabel = (n: StrategyOpts) => (n.ws ? "X11 wick stop" : "");
export const maxLossLabel = (n: StrategyOpts) => (n.ml > 0 ? `X12 max loss ${n.ml}` : "");

/** Every active option's short label, e.g. "X5 ±2 + E4 30 min + E7 trend". */
export const optsLabel = (n: StrategyOpts) =>
  [nearMissLabel(n), watchLabel(n), fvgLabel(n), failWaitLabel(n), trendLabel(n), windowLabel(n), maxTradesLabel(n), confirmLabel(n), rearmLabel(n), quickExitLabel(n), closeExitLabel(n), limitFillLabel(n), closeBookLabel(n), zoneCloseLabel(n), wickStopLabel(n), maxLossLabel(n)]
    .filter(Boolean)
    .join(" + ");

/** A strategy lab config as replay-page options. */
export const labOpts = (c: LabConfig): StrategyOpts => ({
  on: c.tolerance,
  pts: c.tolerance ? c.near_miss : TARGET_TOLERANCE,
  watch: c.watch,
  fvg: c.fvg,
  fw: c.fail_wait,
  trend: c.trend,
  emin: c.entry_min,
  emax: c.entry_max,
  maxn: c.max_trades,
  conf: parseConfirm(c.confirm),
  rearm: c.rearm ?? false,
  qx: c.quick_exit ?? false,
  cx: c.close_exit ?? false,
  lf: c.limit_fill ?? false,
  cb: c.close_book ?? true,
  zc: c.zone_close ?? false,
  ws: c.wick_stop ?? false,
  ml: c.max_loss ?? 0,
  scalp: DEFAULT_SCALP,
});

/**
 * X5, E4-E11 query params. The X5 distance is left out when X5 is off so every "off" request shares
 * one cache entry; unset E8 bounds are left out.
 */
export const x5Query = (n: StrategyOpts) =>
  `${n.on ? `tolerance=true&near_miss=${n.pts}` : "tolerance=false"}&watch=${n.watch}&fvg=${n.fvg}&fail_wait=${n.fw}` +
  `&trend=${n.trend}&max_trades=${n.maxn}` +
  (n.conf !== "off" ? `&confirm=${n.conf}` : "") +
  (n.rearm ? "&rearm=true" : "") +
  (n.qx ? "&quick_exit=true" : "") +
  (n.cx ? "&close_exit=true" : "") +
  (n.lf ? "&limit_fill=true" : "") +
  `&close_book=${n.cb}` +
  (n.zc ? "&zone_close=true" : "") +
  (n.ws ? "&wick_stop=true" : "") +
  (n.ml > 0 ? `&max_loss=${n.ml}` : "") +
  (n.emin !== null ? `&entry_min=${n.emin}` : "") +
  (n.emax !== null ? `&entry_max=${n.emax}` : "");

/** The query the live page polls with: the strategy's options, as GET /strategy/live takes them. */
export const liveQuery = (ruleset: string, opts: StrategyOpts) =>
  `ruleset=${encodeURIComponent(ruleset)}&${x5Query(opts)}&scalp=${opts.scalp}`;
