import * as ind from "./indicators";
import type { Candle, Line, PivotKind } from "./indicators";

export type IndicatorId =
  | "sma"
  | "ema"
  | "wma"
  | "vwap"
  | "bb"
  | "keltner"
  | "donchian"
  | "supertrend"
  | "psar"
  | "ichimoku"
  | "pivots"
  | "cpr"
  | "pdhl"
  | "orb"
  | "vwapbands"
  | "structure"
  | "sr"
  | "patterns"
  | "volume"
  | "rsi"
  | "macd"
  | "stoch"
  | "atr"
  | "adx"
  | "cci"
  | "willr"
  | "obv";

type Param = { key: string; label: string; min?: number; max?: number; step?: number; options?: string[] };

export type IndicatorDef = {
  id: IndicatorId;
  name: string;
  short: string;
  group: "Trend" | "Bands & channels" | "Oscillators" | "Volume" | "Levels & patterns";
  /** drawn in its own pane under the price */
  pane: boolean;
  params: Param[];
  defaults: Record<string, number | string>;
  color: string;
  about: string;
};

export type Instance = { uid: string; id: IndicatorId; params: Record<string, number | string>; color: string; hidden?: boolean };

export type OutLine = {
  key: string;
  label: string;
  values: Line;
  color: string;
  kind?: "line" | "histogram" | "dots" | "step";
  width?: 1 | 2 | 3;
  dashed?: boolean;
  /** histogram bar colors per point */
  colors?: string[];
  /** don't stretch the price scale to fit this line (far-off levels like R3 / S3) */
  noScale?: boolean;
};

export type Output = {
  lines: OutLine[];
  /** horizontal guide lines in the indicator's pane (e.g. 30 / 70) */
  guides?: number[];
  /** price lines on the main series (support / resistance) */
  priceLines?: { price: number; label: string; color: string }[];
  /** markers on the main series (candlestick patterns) */
  markers?: { time: number; text: string; above: boolean; color: string; shape: "arrowUp" | "arrowDown" | "circle" }[];
  /** fixed range for the pane's scale */
  range?: [number, number];
};

/** Short marker labels, so a busy chart stays readable (the full names are in the indicator's description). */
const SHORT: Record<string, string> = {
  "Bullish engulfing": "Engulf",
  "Bearish engulfing": "Engulf",
  Hammer: "Hammer",
  "Shooting star": "Shooting",
  "Morning star": "Morning★",
  "Evening star": "Evening★",
  Doji: "",
};

const P = (key: string, label: string, min = 1, max = 500, step = 1): Param => ({ key, label, min, max, step });

export const CATALOG: IndicatorDef[] = [
  { id: "sma", name: "Simple moving average", short: "SMA", group: "Trend", pane: false, params: [P("length", "Length")], defaults: { length: 20 }, color: "#2962ff", about: "The average close of the last N candles." },
  { id: "ema", name: "Exponential moving average", short: "EMA", group: "Trend", pane: false, params: [P("length", "Length")], defaults: { length: 50 }, color: "#ff6d00", about: "A moving average that weighs recent candles more." },
  { id: "wma", name: "Weighted moving average", short: "WMA", group: "Trend", pane: false, params: [P("length", "Length")], defaults: { length: 20 }, color: "#ab47bc", about: "Linearly weighted average of the last N closes." },
  { id: "vwap", name: "VWAP (session)", short: "VWAP", group: "Trend", pane: false, params: [], defaults: {}, color: "#e91e63", about: "Volume-weighted average price, restarting every session. Without volume, each candle counts equally." },
  { id: "supertrend", name: "Supertrend", short: "Supertrend", group: "Trend", pane: false, params: [P("length", "ATR length"), P("mult", "Multiplier", 0.5, 10, 0.1)], defaults: { length: 10, mult: 3 }, color: "#089981", about: "An ATR band below price in an uptrend and above it in a downtrend; flips on a close through it." },
  { id: "psar", name: "Parabolic SAR", short: "SAR", group: "Trend", pane: false, params: [P("step", "Step", 0.005, 0.1, 0.005), P("max", "Max", 0.05, 0.5, 0.01)], defaults: { step: 0.02, max: 0.2 }, color: "#787b86", about: "Trailing stop dots that accelerate with the trend." },
  { id: "ichimoku", name: "Ichimoku (lines)", short: "Ichimoku", group: "Trend", pane: false, params: [P("conv", "Conversion"), P("base", "Base"), P("spanB", "Span B")], defaults: { conv: 9, base: 26, spanB: 52 }, color: "#2962ff", about: "Tenkan, Kijun and the two cloud spans (not shifted forward)." },
  { id: "bb", name: "Bollinger Bands", short: "BB", group: "Bands & channels", pane: false, params: [P("length", "Length"), P("mult", "Std dev", 0.5, 5, 0.1)], defaults: { length: 20, mult: 2 }, color: "#2962ff", about: "A moving average with bands N standard deviations away." },
  { id: "keltner", name: "Keltner Channels", short: "KC", group: "Bands & channels", pane: false, params: [P("length", "Length"), P("mult", "ATR mult", 0.5, 5, 0.1)], defaults: { length: 20, mult: 2 }, color: "#00897b", about: "An EMA with bands a multiple of ATR away." },
  { id: "donchian", name: "Donchian Channels", short: "DC", group: "Bands & channels", pane: false, params: [P("length", "Length")], defaults: { length: 20 }, color: "#5c6bc0", about: "The highest high and lowest low of the last N candles." },
  { id: "pivots", name: "Pivot points (daily)", short: "Pivots", group: "Levels & patterns", pane: false, params: [{ key: "kind", label: "Type", options: ["classic", "fibonacci", "camarilla"] }], defaults: { kind: "classic" }, color: "#ff9800", about: "Each session's pivot levels from the previous session's high, low and close (intraday charts)." },
  { id: "cpr", name: "CPR (central pivot range)", short: "CPR", group: "Levels & patterns", pane: false, params: [], defaults: {}, color: "#7e57c2", about: "TC / pivot / BC from the previous session. Price above the CPR leans bullish, below bearish; a narrow CPR often comes before a trending day." },
  { id: "pdhl", name: "Previous day high / low / close", short: "PDH/PDL", group: "Levels & patterns", pane: false, params: [], defaults: {}, color: "#795548", about: "Yesterday's high, low and close: the levels intraday traders watch for breakouts and rejections." },
  { id: "orb", name: "Opening range breakout", short: "ORB", group: "Levels & patterns", pane: false, params: [P("minutes", "Minutes", 5, 120, 5)], defaults: { minutes: 15 }, color: "#00897b", about: "The high and low of the first N minutes. A close outside it is the classic opening range breakout." },
  { id: "vwapbands", name: "VWAP bands (±1σ, ±2σ)", short: "VWAP σ", group: "Bands & channels", pane: false, params: [], defaults: {}, color: "#e91e63", about: "Session VWAP with standard-deviation bands: ±2σ marks stretched moves that often snap back to VWAP." },
  { id: "structure", name: "Market structure (HH / HL / LH / LL)", short: "Structure", group: "Levels & patterns", pane: false, params: [P("swing", "Swing size", 2, 20)], defaults: { swing: 3 }, color: "#607d8b", about: "Labels each swing: higher highs and higher lows make an uptrend, lower highs and lower lows a downtrend." },
  { id: "sr", name: "Auto support / resistance", short: "S/R", group: "Levels & patterns", pane: false, params: [P("swing", "Swing size", 2, 30), P("levels", "Levels", 1, 12)], defaults: { swing: 5, levels: 6 }, color: "#9c27b0", about: "Prices where several swing highs or lows line up, from the candles in view." },
  { id: "patterns", name: "Candlestick patterns", short: "Patterns", group: "Levels & patterns", pane: false, params: [], defaults: {}, color: "#ff9800", about: "Engulfing, hammer, shooting star, morning / evening star (arrows) and doji (dots), marked on the candles." },
  { id: "volume", name: "Volume", short: "Vol", group: "Volume", pane: false, params: [P("ma", "MA length", 1, 200)], defaults: { ma: 20 }, color: "#787b86", about: "Volume bars under the price (only Investing.com candles carry volume)." },
  { id: "obv", name: "On-balance volume", short: "OBV", group: "Volume", pane: true, params: [], defaults: {}, color: "#2962ff", about: "Running total of volume, added on up closes and taken off on down closes." },
  { id: "rsi", name: "Relative strength index", short: "RSI", group: "Oscillators", pane: true, params: [P("length", "Length")], defaults: { length: 14 }, color: "#7e57c2", about: "Momentum from 0 to 100; above 70 is overbought, below 30 oversold." },
  { id: "macd", name: "MACD", short: "MACD", group: "Oscillators", pane: true, params: [P("fast", "Fast"), P("slow", "Slow"), P("signal", "Signal")], defaults: { fast: 12, slow: 26, signal: 9 }, color: "#2962ff", about: "The gap between a fast and a slow EMA, with its signal line and histogram." },
  { id: "stoch", name: "Stochastic", short: "Stoch", group: "Oscillators", pane: true, params: [P("length", "%K length"), P("k", "%K smoothing"), P("d", "%D smoothing")], defaults: { length: 14, k: 3, d: 3 }, color: "#2962ff", about: "Where the close sits in the recent range, 0 to 100." },
  { id: "atr", name: "Average true range", short: "ATR", group: "Oscillators", pane: true, params: [P("length", "Length")], defaults: { length: 14 }, color: "#f23645", about: "Average candle range including gaps: how much price moves per candle." },
  { id: "adx", name: "ADX / DMI", short: "ADX", group: "Oscillators", pane: true, params: [P("length", "Length")], defaults: { length: 14 }, color: "#ff6d00", about: "Trend strength (ADX above 25 is a trend) with +DI / −DI for its direction." },
  { id: "cci", name: "Commodity channel index", short: "CCI", group: "Oscillators", pane: true, params: [P("length", "Length")], defaults: { length: 20 }, color: "#00897b", about: "Distance of the typical price from its average; beyond ±100 is stretched." },
  { id: "willr", name: "Williams %R", short: "%R", group: "Oscillators", pane: true, params: [P("length", "Length")], defaults: { length: 14 }, color: "#7e57c2", about: "Like the stochastic, from −100 to 0." },
];

export const DEF = Object.fromEntries(CATALOG.map((d) => [d.id, d])) as Record<IndicatorId, IndicatorDef>;

export const label = (i: Instance) => {
  const d = DEF[i.id];
  const vals = d.params.map((p) => i.params[p.key]).filter((v) => v !== undefined);
  return vals.length ? `${d.short} ${vals.join(" ")}` : d.short;
};

const n = (v: number | string | undefined, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

export function compute(inst: Instance, bars: Candle[], colors: { up: string; down: string; muted: string }): Output {
  const p = inst.params;
  const c = inst.color;
  const closes = bars.map((b) => b.close);
  switch (inst.id) {
    case "sma":
      return { lines: [{ key: "v", label: "SMA", values: ind.sma(closes, n(p.length, 20)), color: c, width: 2 }] };
    case "ema":
      return { lines: [{ key: "v", label: "EMA", values: ind.ema(closes, n(p.length, 50)), color: c, width: 2 }] };
    case "wma":
      return { lines: [{ key: "v", label: "WMA", values: ind.wma(closes, n(p.length, 20)), color: c, width: 2 }] };
    case "vwap":
      return { lines: [{ key: "v", label: "VWAP", values: ind.vwap(bars), color: c, width: 2 }] };
    case "bb": {
      const b = ind.bollinger(bars, n(p.length, 20), n(p.mult, 2));
      return {
        lines: [
          { key: "u", label: "Upper", values: b.upper, color: c },
          { key: "m", label: "Basis", values: b.mid, color: "#ff6d00" },
          { key: "l", label: "Lower", values: b.lower, color: c },
        ],
      };
    }
    case "keltner": {
      const b = ind.keltner(bars, n(p.length, 20), n(p.mult, 2));
      return {
        lines: [
          { key: "u", label: "Upper", values: b.upper, color: c },
          { key: "m", label: "Basis", values: b.mid, color: c, dashed: true },
          { key: "l", label: "Lower", values: b.lower, color: c },
        ],
      };
    }
    case "donchian": {
      const b = ind.donchian(bars, n(p.length, 20));
      return {
        lines: [
          { key: "u", label: "Upper", values: b.upper, color: c },
          { key: "m", label: "Mid", values: b.mid, color: c, dashed: true },
          { key: "l", label: "Lower", values: b.lower, color: c },
        ],
      };
    }
    case "supertrend": {
      const s = ind.supertrend(bars, n(p.length, 10), n(p.mult, 3));
      const upLine = s.line.map((v, i) => (s.dir[i] === 1 ? v : NaN));
      const downLine = s.line.map((v, i) => (s.dir[i] === -1 ? v : NaN));
      return {
        lines: [
          { key: "up", label: "Up", values: upLine, color: colors.up, width: 2 },
          { key: "down", label: "Down", values: downLine, color: colors.down, width: 2 },
        ],
      };
    }
    case "psar":
      return { lines: [{ key: "v", label: "SAR", values: ind.psar(bars, n(p.step, 0.02), n(p.max, 0.2)), color: c, kind: "dots" }] };
    case "ichimoku": {
      const k = ind.ichimoku(bars, n(p.conv, 9), n(p.base, 26), n(p.spanB, 52));
      return {
        lines: [
          { key: "t", label: "Tenkan", values: k.tenkan, color: "#2962ff" },
          { key: "k", label: "Kijun", values: k.kijun, color: "#b71c1c" },
          { key: "a", label: "Span A", values: k.spanA, color: "#43a047", dashed: true },
          { key: "b", label: "Span B", values: k.spanB, color: "#e53935", dashed: true },
        ],
      };
    }
    case "pivots": {
      const kind = (typeof p.kind === "string" ? p.kind : "classic") as PivotKind;
      const days = ind.sessions(bars);
      const names = ind.pivotLevels(kind, 1, 0, 0).map(([k]) => k);
      const series: Record<string, Line> = Object.fromEntries(names.map((k) => [k, new Array<number>(bars.length).fill(NaN)]));
      let di = 0;
      for (let i = 0; i < bars.length; i++) {
        const d = ind.dayOf(bars[i].time);
        while (di < days.length && days[di].day < d) di++;
        if (di === 0 || days[di]?.day !== d) continue;
        const prev = days[di - 1];
        const lv = ind.pivotLevels(kind, prev.high, prev.low, prev.close);
        const lastOfDay = i + 1 >= bars.length || ind.dayOf(bars[i + 1].time) !== d;
        if (lastOfDay) continue; // a gap between sessions, so each day's level is its own segment
        for (const [k, v] of lv) series[k][i] = v;
      }
      const color = (k: string) => (k === "P" ? c : k.startsWith("R") ? colors.down : colors.up);
      return {
        lines: names.map((k) => ({ key: k, label: k, values: series[k], color: color(k), kind: "step" as const, dashed: k !== "P", noScale: true })),
      };
    }
    case "cpr": {
      const [tc, p, bc] = ind.cpr(bars);
      return {
        lines: [
          { key: "tc", label: "TC", values: tc, color: c, kind: "step", noScale: true },
          { key: "p", label: "P", values: p, color: c, kind: "step", width: 2, noScale: true },
          { key: "bc", label: "BC", values: bc, color: c, kind: "step", noScale: true },
        ],
      };
    }
    case "pdhl": {
      const [h, l, cl] = ind.prevDay(bars);
      return {
        lines: [
          { key: "h", label: "PDH", values: h, color: colors.down, kind: "step", dashed: true, noScale: true },
          { key: "l", label: "PDL", values: l, color: colors.up, kind: "step", dashed: true, noScale: true },
          { key: "c", label: "PDC", values: cl, color: c, kind: "step", dashed: true, noScale: true },
        ],
      };
    }
    case "orb": {
      const o = ind.openingRange(bars, n(p.minutes, 15));
      return {
        lines: [
          { key: "h", label: "OR high", values: o.hi, color: colors.up, kind: "step", width: 2 },
          { key: "l", label: "OR low", values: o.lo, color: colors.down, kind: "step", width: 2 },
        ],
      };
    }
    case "vwapbands": {
      const v = ind.vwapBands(bars);
      return {
        lines: [
          { key: "u2", label: "+2σ", values: v.u2, color: c, dashed: true, noScale: true },
          { key: "u1", label: "+1σ", values: v.u1, color: c, dashed: true, noScale: true },
          { key: "m", label: "VWAP", values: v.mid, color: c, width: 2 },
          { key: "l1", label: "−1σ", values: v.l1, color: c, dashed: true, noScale: true },
          { key: "l2", label: "−2σ", values: v.l2, color: c, dashed: true, noScale: true },
        ],
      };
    }
    case "structure":
      return {
        lines: [],
        markers: ind.structure(bars, n(p.swing, 3)).map((x) => ({
          time: x.time,
          text: x.label,
          above: x.high,
          color: x.label === "HH" || x.label === "HL" ? colors.up : x.label === "LH" || x.label === "LL" ? colors.down : colors.muted,
          shape: "circle" as const,
        })),
      };
    case "sr": {
      const levels = ind.supportResistance(bars, n(p.swing, 5), n(p.levels, 6));
      return {
        lines: [],
        priceLines: levels.map((l) => ({
          price: l.price,
          label: `${l.kind} ×${l.touches}`,
          color: l.kind === "R" ? colors.down : colors.up,
        })),
      };
    }
    case "patterns":
      return {
        lines: [],
        markers: ind.patterns(bars).map((x) => ({
          time: x.time,
          text: SHORT[x.name] ?? x.name,
          above: x.bull === false,
          color: x.bull === true ? colors.up : x.bull === false ? colors.down : colors.muted,
          shape: x.bull === true ? ("arrowUp" as const) : x.bull === false ? ("arrowDown" as const) : ("circle" as const),
        })),
      };
    case "volume": {
      const vol = bars.map((b) => b.volume ?? 0);
      return {
        lines: [
          {
            key: "v",
            label: "Volume",
            values: vol,
            color: c,
            kind: "histogram",
            colors: bars.map((b) => (b.close >= b.open ? colors.up : colors.down)),
          },
          { key: "ma", label: "MA", values: ind.sma(vol, n(p.ma, 20)), color: "#2962ff" },
        ],
      };
    }
    case "obv":
      return { lines: [{ key: "v", label: "OBV", values: ind.obv(bars), color: c }] };
    case "rsi":
      return { lines: [{ key: "v", label: "RSI", values: ind.rsi(bars, n(p.length, 14)), color: c }], guides: [30, 50, 70], range: [0, 100] };
    case "macd": {
      const m = ind.macd(bars, n(p.fast, 12), n(p.slow, 26), n(p.signal, 9));
      return {
        lines: [
          { key: "h", label: "Hist", values: m.hist, color: c, kind: "histogram", colors: m.hist.map((v) => (v >= 0 ? colors.up : colors.down)) },
          { key: "m", label: "MACD", values: m.line, color: "#2962ff" },
          { key: "s", label: "Signal", values: m.signal, color: "#ff6d00" },
        ],
        guides: [0],
      };
    }
    case "stoch": {
      const s = ind.stochastic(bars, n(p.length, 14), n(p.k, 3), n(p.d, 3));
      return {
        lines: [
          { key: "k", label: "%K", values: s.k, color: "#2962ff" },
          { key: "d", label: "%D", values: s.d, color: "#ff6d00" },
        ],
        guides: [20, 80],
        range: [0, 100],
      };
    }
    case "atr":
      return { lines: [{ key: "v", label: "ATR", values: ind.atr(bars, n(p.length, 14)), color: c }] };
    case "adx": {
      const a = ind.adx(bars, n(p.length, 14));
      return {
        lines: [
          { key: "a", label: "ADX", values: a.adx, color: c, width: 2 },
          { key: "p", label: "+DI", values: a.plus, color: colors.up },
          { key: "m", label: "−DI", values: a.minus, color: colors.down },
        ],
        guides: [25],
      };
    }
    case "cci":
      return { lines: [{ key: "v", label: "CCI", values: ind.cci(bars, n(p.length, 20)), color: c }], guides: [-100, 0, 100] };
    case "willr":
      return { lines: [{ key: "v", label: "%R", values: ind.williamsR(bars, n(p.length, 14)), color: c }], guides: [-80, -20], range: [-100, 0] };
  }
}

let seq = 0;
export const newInstance = (id: IndicatorId): Instance => ({
  uid: `${id}-${Date.now().toString(36)}-${seq++}`,
  id,
  params: { ...DEF[id].defaults },
  color: DEF[id].color,
});
