import type { Drawing } from "@/lib/chart/drawings";
import { type Instance, newInstance } from "@/lib/chart/catalog";
import { DEFAULT_OPTS, type StrategyOpts } from "@/lib/strategy-url";
import type { Candles } from "@/lib/types";

/** Which strategy is drawn: none, the Working Strategy, or a Strategy replay rule set with its options. */
export type StrategyMode = "off" | "working" | "rules";
export type StrategyLayers = { skips: boolean; zones: boolean; scalp: boolean; bands: boolean };

export type ChartType = "candles" | "hollow" | "heikin" | "bars" | "line" | "area" | "baseline";

export const CHART_TYPES: { id: ChartType; label: string }[] = [
  { id: "candles", label: "Candles" },
  { id: "hollow", label: "Hollow candles" },
  { id: "heikin", label: "Heikin Ashi" },
  { id: "bars", label: "Bars (OHLC)" },
  { id: "line", label: "Line" },
  { id: "area", label: "Area" },
  { id: "baseline", label: "Baseline" },
];

export const TIMEFRAMES: { id: string; label: string; minutes: number }[] = [
  { id: "1m", label: "1m", minutes: 1 },
  { id: "3m", label: "3m", minutes: 3 },
  { id: "5m", label: "5m", minutes: 5 },
  { id: "10m", label: "10m", minutes: 10 },
  { id: "15m", label: "15m", minutes: 15 },
  { id: "30m", label: "30m", minutes: 30 },
  { id: "1h", label: "1h", minutes: 60 },
  { id: "2h", label: "2h", minutes: 120 },
  { id: "1D", label: "1D", minutes: 0 },
  { id: "1W", label: "1W", minutes: 0 },
  { id: "1M", label: "1M", minutes: 0 },
];

export const intraday = (tf: string) => (TIMEFRAMES.find((t) => t.id === tf)?.minutes ?? 0) > 0;

/** Candles a timeframe can be built from: 5-minute candles can't make 1- or 3-minute ones. */
export const allowed = (tf: string, candles: Candles) => {
  const m = TIMEFRAMES.find((t) => t.id === tf)?.minutes ?? 0;
  return candles === "1m" || m === 0 || m % 5 === 0;
};

/** The range buttons under the chart, each with the timeframe it switches to (like TradingView). */
export const RANGES: { id: string; label: string; tf: string; days: number | "ytd" | "all" }[] = [
  { id: "1D", label: "1D", tf: "1m", days: 1 },
  { id: "5D", label: "5D", tf: "5m", days: 5 },
  { id: "1M", label: "1M", tf: "30m", days: 31 },
  { id: "3M", label: "3M", tf: "1h", days: 92 },
  { id: "6M", label: "6M", tf: "2h", days: 183 },
  { id: "YTD", label: "YTD", tf: "1D", days: "ytd" },
  { id: "1Y", label: "1Y", tf: "1D", days: 365 },
  { id: "5Y", label: "5Y", tf: "1W", days: 1826 },
  { id: "All", label: "All", tf: "1M", days: "all" },
];

export type Settings = {
  tf: string;
  candles: Candles;
  type: ChartType;
  indicators: Instance[];
  drawings: Drawing[];
  log: boolean;
  strat: StrategyMode;
  ruleset: string;
  opts: StrategyOpts;
  layers: StrategyLayers;
  panel: boolean;
  tab: string;
  /** the candle card under the cursor */
  card: boolean;
  /** the Advisor's BUY / SELL setups drawn on the chart */
  orders: boolean;
  /** labels on the order calls: the Advisor's order lines, the strategy's trades and skips */
  labels: boolean;
  /** labels on the strategy's levels (+50, START) and their ± ranges (+15 / −15) */
  levelLabels: boolean;
  /** the trades table and day / month results under the chart */
  results: boolean;
};

export const DEFAULTS: Settings = {
  tf: "5m",
  candles: "1m",
  type: "candles",
  indicators: [
    { ...newInstance("ema"), params: { length: 20 }, color: "#2962ff" },
    { ...newInstance("ema"), params: { length: 50 }, color: "#ff6d00" },
    newInstance("vwap"),
    newInstance("rsi"),
  ],
  drawings: [],
  log: false,
  strat: "off",
  ruleset: "",
  opts: DEFAULT_OPTS,
  layers: { skips: false, zones: true, scalp: false, bands: true },
  panel: true,
  tab: "advisor",
  card: true,
  orders: true,
  labels: true,
  levelLabels: true,
  results: true,
};

const KEY = "trend.chart.v1";

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const s = JSON.parse(raw) as Partial<Settings> & { strategy?: boolean };
    // the first version had a Working Strategy on/off switch
    const strat = s.strat ?? (s.strategy ? "working" : "off");
    return { ...DEFAULTS, ...s, strat, opts: { ...DEFAULT_OPTS, ...s.opts }, layers: { ...DEFAULTS.layers, ...s.layers } };
  } catch {
    return DEFAULTS;
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // storage full or blocked: the chart still works, it just won't remember
  }
}
