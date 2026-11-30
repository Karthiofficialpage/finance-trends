/** Settings and messages shared by the popup, the bridge (isolated world) and the page script. */
import { DEFAULT_RULESET, RULESETS } from "@trend/core/strategy";

export type Layers = {
  levels: boolean; // starting line, 50-pt levels, ±15 trigger bands
  trades: boolean; // entries, exits, targets
  skips: boolean; // signals that were not taken
  zones: boolean; // v3 resistance / support boxes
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
  targetTolerance: boolean; // X5: a low/high within 2 pts of the target counts as a touch (any rule set)
  layers: Layers;
  panel: boolean;
  alerts: AlertSettings;
};

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  ruleset: DEFAULT_RULESET,
  targetTolerance: true,
  layers: { levels: true, trades: true, skips: true, zones: true, labels: true },
  panel: true,
  alerts: { enabled: true, notify: true, sound: true, start: false, skips: false, zones: false },
};

export function normalizeSettings(raw: unknown): Settings {
  const s = (raw ?? {}) as Partial<Settings>;
  const layers = { ...DEFAULT_SETTINGS.layers, ...(s.layers ?? {}) };
  const alerts = { ...DEFAULT_SETTINGS.alerts, ...(s.alerts ?? {}) };
  return {
    enabled: typeof s.enabled === "boolean" ? s.enabled : DEFAULT_SETTINGS.enabled,
    ruleset: typeof s.ruleset === "string" && s.ruleset in RULESETS ? s.ruleset : DEFAULT_RULESET,
    targetTolerance:
      typeof s.targetTolerance === "boolean" ? s.targetTolerance : DEFAULT_SETTINGS.targetTolerance,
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
