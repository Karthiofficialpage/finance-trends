/** Settings and messages shared by the popup, the bridge (isolated world) and the page script. */
import {
  CONFIRM_MODES,
  type ConfirmMode,
  DEFAULT_RULESET,
  MAX_OPENING_WATCH,
  MAX_TARGET_TOLERANCE,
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

/** Short rule-set suffix for X5, E4, E5, E6 and E10, e.g. " + X5 ±2 + E4 30 min + E10 follow" (each left out when switched off). */
export const optsSuffix = (
  s: Pick<Settings, "targetTolerance" | "nearMiss" | "openingWatch"> & { fairValueGap?: boolean; failWait?: boolean; confirm?: ConfirmMode },
) =>
  (s.targetTolerance ? ` + X5 ±${s.nearMiss}` : "") +
  (s.openingWatch > 0 ? ` + E4 ${s.openingWatch} min` : "") +
  (s.fairValueGap ? " + E5 FVG" : "") +
  (s.failWait ? " + E6 wait" : "") +
  (s.confirm && s.confirm !== "off" ? ` + E10 ${s.confirm}` : "");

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
};

/** What a desktop notification needs (built from an Alert in the page). */
export type Notice = { id: string; title: string; message: string; context: string; sticky: boolean };

export const SOURCE = "trend-ext";
export type PageMessage =
  | { source: typeof SOURCE; type: "settings"; settings: Settings }
  | { source: typeof SOURCE; type: "status"; status: Status }
  | { source: typeof SOURCE; type: "notify"; notice: Notice }
  | { source: typeof SOURCE; type: "test-alert" }
  | { source: typeof SOURCE; type: "hello" };

export const STORAGE_KEY = "settings";
