import type { Bar } from "@trend/core/types";
/** Settings and messages shared by the popup, the bridge (isolated world) and the page script. */
import {
  CONFIRM_MODES,
  type ConfirmMode,
  DEFAULT_RULESET,
  MAX_ENTRY_DISTANCE,
  MAX_OPENING_WATCH,
  MAX_TARGET_TOLERANCE,
  MAX_TRADES_PER_DAY,
  OPENING_WATCH,
  RULESETS,
  TARGET_TOLERANCE,
} from "@trend/core/strategy";

export type Layers = {
  levels: boolean; // starting line, 50-pt levels, ±15 trigger bands
  trades: boolean; // entries, exits, targets
  skips: boolean; // signals that were not taken
  zones: boolean; // v3 resistance / support boxes
  fvg: boolean; // E5 fair value gap boxes (follows the E5 switch, can be toggled on its own)
  labels: boolean; // text on the chart
};

export type AlertSettings = {
  enabled: boolean; // cards on the chart: every entry and exit
  start: boolean; // also: the start line after 09:16 (and "no trades today")
  notify: boolean; // Chrome / desktop notifications
  sound: boolean;
  skips: boolean; // also alert on signals that were not taken
  zones: boolean; // v3: alert when a resistance / support zone is confirmed
};

export type Settings = {
  enabled: boolean;
  ruleset: string;
  targetTolerance: boolean; // X5 on/off: a low/high within `nearMiss` pts of the target counts as a touch (any rule set)
  nearMiss: number; // X5 distance in points (0 to MAX_TARGET_TOLERANCE)
  openingWatch: number; // E4: minutes after the open with no entries (0 = off, up to MAX_OPENING_WATCH)
  fairValueGap: boolean; // E5: grid entries need a fair value gap in their direction (any rule set, off by default)
  failWait: boolean; // E6: after a failed trade, wait for a target 50 pts away to be touched (any rule set, off by default)
  trend: boolean; // E7: grid entries only with the day (price vs its first open), off by default
  entryMin: number | null; // E8: entry window, pts past the level (null = no bound)
  entryMax: number | null;
  maxTrades: number; // E9: entries a day, 0 = no limit
  rearm: boolean; // E11: after a target, wait for price to touch the level again, off by default
  quickExit: boolean; // X6: close if the candle after the entry closes against the trade, off by default
  closeExit: boolean; // X7: a win needs a candle close in the X5 range (exit still at the low/high); off by default
  limitFill: boolean; // X8: a win fills at the take-profit (limit order), not the low/high; off by default
  confirm: ConfirmMode; // E10: decide a grid entry on the next candle ("same" / "follow"), off by default
  layers: Layers;
  panel: boolean;
  alerts: AlertSettings;
};

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  ruleset: DEFAULT_RULESET,
  targetTolerance: true,
  nearMiss: TARGET_TOLERANCE,
  openingWatch: OPENING_WATCH,
  fairValueGap: false,
  failWait: false,
  trend: false,
  entryMin: null,
  entryMax: null,
  maxTrades: 0,
  rearm: false,
  quickExit: false,
  closeExit: false,
  limitFill: false,
  confirm: "off",
  layers: { levels: true, trades: true, skips: true, zones: true, fvg: false, labels: true },
  panel: true,
  alerts: { enabled: true, notify: true, sound: true, start: false, skips: false, zones: false },
};

/** X5 distance: 0 to MAX_TARGET_TOLERANCE in 0.25-pt steps; anything else falls back to the default. */
export function clampNearMiss(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return TARGET_TOLERANCE;
  return Math.min(MAX_TARGET_TOLERANCE, Math.max(0, Math.round(n * 4) / 4));
}

/** E4 minutes: whole minutes from 0 to MAX_OPENING_WATCH; anything else falls back to the default. */
export function clampWatch(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return OPENING_WATCH;
  return Math.min(MAX_OPENING_WATCH, Math.max(0, Math.round(n)));
}

/** E8 bound: 0 to MAX_ENTRY_DISTANCE in 0.5-pt steps, or null (no bound). */
export function clampEntry(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.min(MAX_ENTRY_DISTANCE, Math.max(0, Math.round(n * 2) / 2));
}

/** E9 entries a day: whole numbers 0 (no limit) to MAX_TRADES_PER_DAY. */
export function clampMaxTrades(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return 0;
  return Math.min(MAX_TRADES_PER_DAY, Math.max(0, Math.round(n)));
}

/** "17-25" (E8 window as the popup's select value), "" when off. */
export const windowValue = (s: Pick<Settings, "entryMin" | "entryMax">) =>
  s.entryMin === null && s.entryMax === null ? "" : `${s.entryMin ?? ""}-${s.entryMax ?? ""}`;

/** "17-25" / "17-" / "-25" -> bounds; anything else (or min > max) -> no window. */
export function parseWindow(v: string): [number | null, number | null] {
  if (!/^\d*\.?\d*-\d*\.?\d*$/.test(v)) return [null, null];
  const [a, b] = v.split("-").map((x) => (x === "" ? null : clampEntry(x)));
  return a !== null && b !== null && a > b ? [null, null] : [a, b];
}

type SuffixOpts = Pick<Settings, "targetTolerance" | "nearMiss" | "openingWatch"> &
  Partial<Pick<Settings, "fairValueGap" | "failWait" | "trend" | "entryMin" | "entryMax" | "maxTrades" | "confirm" | "rearm" | "quickExit" | "closeExit" | "limitFill">>;

/** Short rule-set suffix for X5, X6 and E4-E11, e.g. " + X5 ±2 + E4 30 min + E10 follow" (each left out when switched off). */
export const optsSuffix = (s: SuffixOpts) =>
  (s.targetTolerance ? ` + X5 ±${s.nearMiss}` : "") +
  (s.openingWatch > 0 ? ` + E4 ${s.openingWatch} min` : "") +
  (s.fairValueGap ? " + E5 FVG" : "") +
  (s.failWait ? " + E6 wait" : "") +
  (s.trend ? " + E7 trend" : "") +
  ((s.entryMin ?? null) !== null || (s.entryMax ?? null) !== null
    ? ` + E8 ${s.entryMin ?? ""}-${s.entryMax ?? ""}`
    : "") +
  (s.maxTrades ? ` + E9 ${s.maxTrades}/day` : "") +
  (s.confirm && s.confirm !== "off" ? ` + E10 ${s.confirm}` : "") +
  (s.rearm ? " + E11 re-arm" : "") +
  (s.quickExit ? " + X6 quick exit" : "") +
  (s.closeExit ? " + X7 close in range" : "") +
  (s.limitFill ? " + X8 limit fill" : "");

export function normalizeSettings(raw: unknown): Settings {
  const s = (raw ?? {}) as Partial<Settings>;
  const layers = { ...DEFAULT_SETTINGS.layers, ...(s.layers ?? {}) };
  const alerts = { ...DEFAULT_SETTINGS.alerts, ...(s.alerts ?? {}) };
  return {
    enabled: typeof s.enabled === "boolean" ? s.enabled : DEFAULT_SETTINGS.enabled,
    ruleset: typeof s.ruleset === "string" && s.ruleset in RULESETS ? s.ruleset : DEFAULT_RULESET,
    targetTolerance:
      typeof s.targetTolerance === "boolean" ? s.targetTolerance : DEFAULT_SETTINGS.targetTolerance,
    nearMiss: clampNearMiss(s.nearMiss),
    openingWatch: clampWatch(s.openingWatch),
    fairValueGap: typeof s.fairValueGap === "boolean" ? s.fairValueGap : DEFAULT_SETTINGS.fairValueGap,
    failWait: typeof s.failWait === "boolean" ? s.failWait : DEFAULT_SETTINGS.failWait,
    trend: typeof s.trend === "boolean" ? s.trend : DEFAULT_SETTINGS.trend,
    ...(() => {
      const lo = clampEntry(s.entryMin);
      const hi = clampEntry(s.entryMax);
      return lo !== null && hi !== null && lo > hi ? { entryMin: null, entryMax: null } : { entryMin: lo, entryMax: hi };
    })(),
    maxTrades: clampMaxTrades(s.maxTrades),
    rearm: typeof s.rearm === "boolean" ? s.rearm : DEFAULT_SETTINGS.rearm,
    quickExit: typeof s.quickExit === "boolean" ? s.quickExit : DEFAULT_SETTINGS.quickExit,
    closeExit: typeof s.closeExit === "boolean" ? s.closeExit : DEFAULT_SETTINGS.closeExit,
    limitFill: typeof s.limitFill === "boolean" ? s.limitFill : DEFAULT_SETTINGS.limitFill,
    confirm: CONFIRM_MODES.includes(s.confirm as ConfirmMode) ? (s.confirm as ConfirmMode) : DEFAULT_SETTINGS.confirm,
    layers,
    panel: typeof s.panel === "boolean" ? s.panel : DEFAULT_SETTINGS.panel,
    alerts,
  };
}

/** What the page script reports back (shown in the popup). */
export type Status = {
  state: "waiting" | "off" | "wrong-interval" | "loading" | "no-open" | "doji" | "ok" | "error";
  message: string;
  symbol?: string;
  date?: string;
  ruleset?: string;
  trades?: number;
  points?: number;
  open?: string | null;
  build?: string; // the page script's build stamp (missing in builds before it was added)
};

/** What a desktop notification needs (built from an Alert in the page). */
export type Notice = { id: string; title: string; message: string; context: string; sticky: boolean };

export const SOURCE = "trend-ext";
export type PageMessage =
  | { source: typeof SOURCE; type: "settings"; settings: Settings }
  | { source: typeof SOURCE; type: "status"; status: Status }
  | { source: typeof SOURCE; type: "notify"; notice: Notice }
  | { source: typeof SOURCE; type: "test-alert" }
  | { source: typeof SOURCE; type: "hello" }
  | { source: typeof SOURCE; type: "send-candles" } // the popup's "Send this day" button
  | { source: typeof SOURCE; type: "candles"; symbol: string; date: string; bars: Bar[] }
  | { source: typeof SOURCE; type: "candles-result"; result: SendResult };

/** How "Send this day to the Trend app" went (shown in the popup). */
export type SendResult = {
  ok: boolean;
  date?: string;
  sent?: number; // candles posted
  changed?: number; // new or different from what the app had
  message?: string;
};

/** The Trend app on this computer (the backend's default port), tried in this order. */
export const APP_URLS = ["http://localhost:8000", "http://127.0.0.1:8000"];
export const CANDLES_PATH = "/api/v1/data/tradingview";

export const STORAGE_KEY = "settings";
