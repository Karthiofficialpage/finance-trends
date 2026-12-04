"use client";

import {
  AreaSeries,
  BarSeries,
  BaselineSeries,
  CandlestickSeries,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  PriceScaleMode,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type SeriesType,
  type Time,
} from "lightweight-charts";
import {
  CameraIcon,
  ChevronDownIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  MaximizeIcon,
  PanelRightIcon,
  RedoIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  ScissorsIcon,
  SkipBackIcon,
  SkipForwardIcon,
  StepBackIcon,
  StepForwardIcon,
  UndoIcon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Separator } from "@/components/ui/separator";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { chartTheme, readPalette } from "@/components/strategy/strategy-chart";
import { type Instance, type Output, DEF, compute, label } from "@/lib/chart/catalog";
import { type Drawing, type Overlay, type Point, type Tool, DrawingLayer, TOOLS } from "@/lib/chart/drawings";
import { advise } from "@/lib/chart/advisor";
import * as ind from "@/lib/chart/indicators";
import { type Candle, heikinAshi } from "@/lib/chart/indicators";
import { price as fmtPrice } from "@/lib/format";
import { type ChartStrategy, fromRules, fromWorking } from "@/lib/chart/strategy-view";
import { strategyHref } from "@/lib/strategy-url";
import { AlertTracker } from "@/lib/trend-core/alerts";
import type { Candles, ChartBar, ChartCandles, DayDetail, WorkingDay } from "@/lib/types";
import { type AlertPrefs, AlertPrefsRow, AlertStack, DEFAULT_PREFS, useAlertDelivery } from "@/components/strategy/replay";
import { CANDLE_SETS, WORKING_DEFAULTS, workingSearch } from "@/lib/working";
import { cn } from "@/lib/utils";

import { type CandleContext, CandleCard } from "./candle-card";
import { IndicatorPicker } from "./indicator-picker";
import { ResultsPanel } from "./results-panel";
import { type RuleSetChoice, StrategyMenu } from "./strategy-menu";
import { SidePanel } from "./side-panel";
import { DrawingRail } from "./drawing-rail";
import {
  CHART_TYPES,
  type ChartType,
  DEFAULTS,
  RANGES,
  type Settings,
  TIMEFRAMES,
  allowed,
  intraday,
  loadSettings,
  saveSettings,
} from "./settings";

type Palette = ReturnType<typeof readPalette>;
type Main = ISeriesApi<SeriesType, Time>;
type Built = { series: ISeriesApi<SeriesType, Time>[]; lines: IPriceLine[] };

const PAGE = 5000;
const DRAW_COLORS = ["#2962ff", "#f23645", "#089981", "#ff9800", "#9c27b0", "#787b86"];
const OHLC_TYPES: ChartType[] = ["candles", "hollow", "heikin", "bars"];

const dayStr = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const timeStr = (t: number, tf: string) =>
  intraday(tf) ? new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") : dayStr(t);

function makeMain(ch: IChartApi, type: ChartType, c: Palette): Main {
  const common = { priceLineVisible: true, lastValueVisible: true, priceFormat: { type: "price" as const, precision: 2, minMove: 0.05 } };
  switch (type) {
    case "hollow":
      return ch.addSeries(CandlestickSeries, {
        ...common,
        upColor: "rgba(0,0,0,0)",
        downColor: c.down,
        borderVisible: true,
        borderUpColor: c.up,
        borderDownColor: c.down,
        wickUpColor: c.up,
        wickDownColor: c.down,
      });
    case "bars":
      return ch.addSeries(BarSeries, { ...common, upColor: c.up, downColor: c.down, thinBars: false });
    case "line":
      return ch.addSeries(LineSeries, { ...common, color: "#2962ff", lineWidth: 2 });
    case "area":
      return ch.addSeries(AreaSeries, {
        ...common,
        lineColor: "#2962ff",
        topColor: "rgba(41,98,255,0.35)",
        bottomColor: "rgba(41,98,255,0.02)",
        lineWidth: 2,
      });
    case "baseline":
      return ch.addSeries(BaselineSeries, {
        ...common,
        topLineColor: c.up,
        bottomLineColor: c.down,
        topFillColor1: "rgba(8,153,129,0.25)",
        topFillColor2: "rgba(8,153,129,0.02)",
        bottomFillColor1: "rgba(242,54,69,0.02)",
        bottomFillColor2: "rgba(242,54,69,0.25)",
      });
    default:
      return ch.addSeries(CandlestickSeries, {
        ...common,
        upColor: c.up,
        downColor: c.down,
        wickUpColor: c.up,
        wickDownColor: c.down,
        borderVisible: false,
      });
  }
}

function mainData(type: ChartType, bars: Candle[]) {
  if (OHLC_TYPES.includes(type)) {
    const src = type === "heikin" ? heikinAshi(bars) : bars;
    return src.map((b) => ({ time: b.time as Time, open: b.open, high: b.high, low: b.low, close: b.close }));
  }
  return bars.map((b) => ({ time: b.time as Time, value: b.close }));
}

const points = (bars: Candle[], values: number[], colors?: string[]) =>
  bars.map((b, i) =>
    Number.isFinite(values[i])
      ? colors
        ? { time: b.time as Time, value: values[i], color: colors[i] }
        : { time: b.time as Time, value: values[i] }
      : { time: b.time as Time },
  );

type Legend = { index: number; right: boolean } | null;
type ReplayState = { phase: "off" | "pick" | "on"; cut: number | null; playing: boolean; speed: number };

/** Bar Replay speeds, in candles a second. */
const SPEEDS = [0.5, 1, 2, 5, 10, 20];

/**
 * A full chart for the NIFTY history: any timeframe from 1 minute to 1 month, seven chart types,
 * 22 indicators in the price pane and their own panes, drawing tools, the Working Strategy drawn on
 * a session, and an Insights panel. Settings and drawings are kept in this browser.
 */
export function ProChart() {
  const [s, setS] = useState<Settings>(DEFAULTS);
  const [ready, setReady] = useState(false);
  const [bars, setBars] = useState<ChartBar[]>([]);
  const [meta, setMeta] = useState<Pick<ChartCandles, "has_more" | "total" | "first_day" | "last_day"> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("cursor");
  const [magnet, setMagnet] = useState(true);
  const [drawColor, setDrawColor] = useState(DRAW_COLORS[0]);
  const [selected, setSelected] = useState<string | null>(null);
  const [legend, setLegend] = useState<Legend>(null);
  const [outputs, setOutputs] = useState<Map<string, Output>>(new Map());
  const [palette, setPalette] = useState<Palette | null>(null);
  const [visibleDay, setVisibleDay] = useState<string | null>(null);
  const [workingDay, setWorkingDay] = useState<WorkingDay | null>(null);
  const [ruleDay, setRuleDay] = useState<DayDetail | null>(null);
  const [rulesets, setRulesets] = useState<RuleSetChoice[]>([]);
  const [strategyError, setStrategyError] = useState<string | null>(null);
  const [replay, setReplay] = useState<ReplayState>({ phase: "off", cut: null, playing: false, speed: 2 });
  const [prefs, setPrefs] = useState<AlertPrefs>(DEFAULT_PREFS);
  /** the trade picked in the trades table (its number on the chart), highlighted and zoomed to */
  const [selectedTrade, setSelectedTrade] = useState<number | null>(null);
  const [range, setRange] = useState<string | null>(null);
  const [goto, setGoto] = useState("");

  const wrap = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const main = useRef<Main | null>(null);
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const layer = useRef<DrawingLayer | null>(null);
  const built = useRef<Map<string, Built>>(new Map());
  const barsRef = useRef<ChartBar[]>([]);
  const metaRef = useRef(meta);
  const loadingRef = useRef(false);
  const gen = useRef(0);
  const pending = useRef(0);
  const history = useRef<{ past: Drawing[][]; future: Drawing[][] }>({ past: [], future: [] });
  const pendingRange = useRef<{ from: number; to: number } | null>(null);
  const toolRef = useRef(tool);
  const sRef = useRef(s);
  const replayRef = useRef(replay);
  const shownRef = useRef<ChartBar[]>([]);
  const focusReplay = useRef(false);

  // Bar Replay: only the candles up to the cut are shown (and fed to indicators and the strategy)
  const shown = useMemo(() => {
    if (replay.phase !== "on" || replay.cut === null) return bars;
    let lo = 0;
    let hi = bars.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (bars[mid].time <= replay.cut) lo = mid + 1;
      else hi = mid;
    }
    return bars.slice(0, lo);
  }, [bars, replay.phase, replay.cut]);

  useEffect(() => {
    toolRef.current = tool;
    sRef.current = s;
    metaRef.current = meta;
    replayRef.current = replay;
    shownRef.current = shown;
  });

  // ---- settings: read once from this browser, saved on every change
  useEffect(() => {
    const loaded = loadSettings();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
    setS(loaded);
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready) saveSettings(s);
  }, [s, ready]);
  const update = useCallback((patch: Partial<Settings>) => setS((cur) => ({ ...cur, ...patch })), []);

  // ---- data
  /**
   * replace: the first page of a timeframe. Otherwise one page older than `before`, merged in front of
   * the loaded candles (only the part older than what is loaded, so two overlapping pages never
   * duplicate a candle). A page from before a timeframe change is dropped. Returns the oldest time
   * loaded and whether there is more, so a caller can keep paging without waiting for a render.
   */
  const load = useCallback(
    async (opts: { before?: number; after?: number; limit?: number; replace: boolean }): Promise<{ first: number; more: boolean } | null> => {
      if (opts.replace) gen.current++;
      const myGen = gen.current;
      const cur = sRef.current;
      const q = new URLSearchParams({ tf: cur.tf, candles: cur.candles, limit: String(opts.limit ?? PAGE) });
      if (opts.before !== undefined) q.set("before", String(opts.before));
      if (opts.after !== undefined) q.set("after", String(opts.after));
      pending.current++;
      loadingRef.current = true;
      setLoading(true);
      try {
        const res = await fetch(`/api/chart/candles?${q}`);
        const body = (await res.json()) as ChartCandles & { detail?: string };
        if (myGen !== gen.current) return null;
        if (!res.ok) throw new Error(body.detail ?? `Loading candles failed (${res.status})`);
        setError(null);
        if (opts.replace) {
          barsRef.current = body.bars;
          setMeta({ has_more: body.has_more, total: body.total, first_day: body.first_day, last_day: body.last_day });
          setBars(body.bars);
        } else {
          const old = barsRef.current;
          const older = old.length ? body.bars.filter((b) => b.time < old[0].time) : body.bars;
          const merged = [...older, ...old];
          barsRef.current = merged;
          setMeta((m) => ({ ...(m ?? body), has_more: body.has_more, total: body.total }));
          setBars(merged);
        }
        const first = barsRef.current[0]?.time ?? 0;
        return { first, more: body.has_more };
      } catch (e) {
        if (myGen === gen.current) setError(e instanceof Error ? e.message : String(e));
        return null;
      } finally {
        pending.current--;
        if (pending.current === 0) {
          loadingRef.current = false;
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (!ready) return;
    barsRef.current = [];
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new timeframe starts from an empty chart
    setBars([]);
    void load({ replace: true });
  }, [ready, s.tf, s.candles, load]);

  // ---- the chart itself
  useEffect(() => {
    if (!box.current) return;
    const c = readPalette();
    const ch = createChart(box.current, {
      ...chartTheme(c),
      autoSize: true,
      crosshair: { mode: CrosshairMode.Normal },
      grid: { vertLines: { color: c.line }, horzLines: { color: c.line } },
      timeScale: { borderColor: c.line, timeVisible: true, secondsVisible: false, rightOffset: 8 },
      localization: { priceFormatter: fmtPrice },
    });
    chart.current = ch;
    const lyr = new DrawingLayer({ fg: c.fg, panel: c.panel, up: c.up, down: c.down, muted: c.muted });
    layer.current = lyr;
     
    setPalette(c);

    ch.subscribeCrosshairMove((param) => {
      const t = param.time as number | undefined;
      if (t === undefined) return setLegend(null);
      const b = barsRef.current;
      let lo = 0;
      let hi = b.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (b[mid].time <= t) lo = mid;
        else hi = mid - 1;
      }
      // the candle card sits on the side away from the cursor, so it never covers the candle
      const right = (param.point?.x ?? 0) < (box.current?.clientWidth ?? 0) * 0.55;
      setLegend((l) => (l?.index === lo && l.right === right ? l : { index: lo, right }));
    });

    ch.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (!r) return;
      const b = barsRef.current;
      const m = metaRef.current;
      if (r.from < 60 && m?.has_more && !loadingRef.current && b.length) void load({ before: b[0].time, replace: false });
      const last = b[Math.min(b.length - 1, Math.max(0, Math.floor(r.to)))];
      if (last) setVisibleDay((d) => (d === dayStr(last.time) ? d : dayStr(last.time)));
    });

    const observer = new MutationObserver(() => {
      const p = readPalette();
      ch.applyOptions({ ...chartTheme(p), grid: { vertLines: { color: p.line }, horzLines: { color: p.line } } });
      lyr.setColors({ fg: p.fg, panel: p.panel, up: p.up, down: p.down, muted: p.muted });
      setPalette(p);
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      observer.disconnect();
      ch.remove();
      chart.current = null;
      main.current = null;
      markers.current = null;
      built.current = new Map();
    };
  }, [load]);

  // the main series: rebuilt when the chart type changes
  useEffect(() => {
    const ch = chart.current;
    const lyr = layer.current;
    if (!ch || !lyr || !palette) return;
    const m = makeMain(ch, s.type, palette);
    m.attachPrimitive(lyr);
    main.current = m;
    markers.current = createSeriesMarkers(m, []);
    if (shownRef.current.length) m.setData(mainData(s.type, shownRef.current));
    return () => {
      // on unmount the chart effect's cleanup has already removed the chart (and every series with it)
      if (chart.current === ch) {
        markers.current?.detach();
        m.detachPrimitive(lyr);
        ch.removeSeries(m);
      }
      main.current = null;
      markers.current = null;
    };
  }, [s.type, palette]);

  // candles into the main series; the first page of a timeframe shows its last ~150 candles
  const shownTf = useRef<string | null>(null);
  useEffect(() => {
    const m = main.current;
    const ch = chart.current;
    if (!m || !ch) return;
    m.setData(mainData(s.type, shown));
    if (layer.current) {
      layer.current.times = shown.map((b) => b.time);
      layer.current.update();
    }
    if (replayRef.current.phase === "on") {
      const ts = ch.timeScale();
      const n = shown.length;
      const r = ts.getVisibleLogicalRange();
      if (focusReplay.current) {
        // a new cut: show it at the right with some room, like TradingView's replay
        focusReplay.current = false;
        ts.setVisibleLogicalRange({ from: Math.max(0, n - 120), to: n + 25 });
      } else if (r && n - 1 > r.to - 3) ts.scrollToPosition(8, false); // keep the newest candle in view while playing
      return;
    }
    const key = `${s.tf}/${s.candles}`;
    const pr = pendingRange.current;
    // a range asked for (range buttons, Go to) is shown once the candles reach back to it
    if (bars.length && pr && (bars[0].time <= pr.from || !metaRef.current?.has_more)) {
      pendingRange.current = null;
      shownTf.current = key;
      ch.timeScale().setVisibleRange({ from: Math.max(pr.from, bars[0].time) as Time, to: pr.to as Time });
    } else if (bars.length && shownTf.current !== key && !pr) {
      shownTf.current = key;
      const n = bars.length;
      ch.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 150), to: n + 8 });
    }
    if (!bars.length) shownTf.current = null;
  }, [bars, shown, s.type, s.tf, s.candles]);

  useEffect(() => {
    chart.current?.priceScale("right").applyOptions({ mode: s.log ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal });
  }, [s.log]);

  useEffect(() => {
    chart.current?.applyOptions({ timeScale: { timeVisible: intraday(s.tf) } });
  }, [s.tf]);

  // ---- indicators: every series is rebuilt when the candles or the settings change (a few ms)
  useEffect(() => {
    const ch = chart.current;
    const m = main.current;
    if (!ch || !m || !palette) return;
    for (const b of built.current.values()) {
      for (const l of b.lines) m.removePriceLine(l);
      for (const x of b.series) ch.removeSeries(x);
    }
    built.current = new Map();
    const outs = new Map<string, Output>();
    let pane = 1;
    const colors = { up: palette.up, down: palette.down, muted: palette.muted };
    for (const inst of s.indicators) {
      if (inst.hidden || !shown.length) continue;
      const out = compute(inst, shown, colors);
      outs.set(inst.uid, out);
      const def = DEF[inst.id];
      const paneIndex = def.pane ? pane++ : 0;
      const scaleId = inst.id === "volume" ? `vol-${inst.uid}` : undefined;
      const b: Built = { series: [], lines: [] };
      for (const ln of out.lines) {
        const common = {
          lastValueVisible: def.pane,
          priceLineVisible: false,
          crosshairMarkerVisible: false,
          title: def.pane ? ln.label : "",
          ...(scaleId ? { priceScaleId: scaleId } : {}),
          ...(out.range
            ? { autoscaleInfoProvider: () => ({ priceRange: { minValue: out.range![0], maxValue: out.range![1] } }) }
            : ln.noScale
              ? { autoscaleInfoProvider: () => null }
              : {}),
        };
        const x =
          ln.kind === "histogram"
            ? ch.addSeries(HistogramSeries, { ...common, color: ln.color, base: 0 }, paneIndex)
            : ch.addSeries(
                LineSeries,
                {
                  ...common,
                  color: ln.color,
                  lineWidth: ln.width ?? 1,
                  lineStyle: ln.dashed ? LineStyle.Dashed : LineStyle.Solid,
                  lineType: ln.kind === "step" ? LineType.WithSteps : LineType.Simple,
                  lineVisible: ln.kind !== "dots",
                  pointMarkersVisible: ln.kind === "dots",
                  pointMarkersRadius: 1.5,
                },
                paneIndex,
              );
        x.setData(points(shown, ln.values, ln.colors) as never);
        b.series.push(x);
      }
      if (scaleId) ch.priceScale(scaleId).applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      if (out.guides && b.series[0])
        for (const g of out.guides)
          b.series[0].createPriceLine({ price: g, color: palette.muted, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false, title: "" });
      for (const pl of out.priceLines ?? [])
        b.lines.push(
          m.createPriceLine({ price: pl.price, color: pl.color, lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true, title: pl.label }),
        );
      built.current.set(inst.uid, b);
    }
    for (const p of ch.panes().slice(1)) p.setHeight(120);
     
    setOutputs(outs);
  }, [shown, s.indicators, s.type, palette]);

  // ---- the strategy on the session in view (or at the replay cut)
  const tfMin = TIMEFRAMES.find((t) => t.id === s.tf)?.minutes ?? 0;
  const strategyOk = tfMin > 0;
  // the Working Strategy runs on the chart's candle set: 1-minute history for 1m/3m charts, else 5-minute
  const workingCandles: Candles = s.candles !== "1m" ? s.candles : tfMin < 5 ? "1m" : "5m";
  const replayOn = replay.phase === "on" && replay.cut !== null;
  // the last minute whose candle had closed at the cut (a 5m cut at 10:00 knows the 1m candles to 10:04)
  const cutEnd = replayOn ? replay.cut! + Math.max(tfMin, 1) * 60 - 60 : null;
  const stratDay = replayOn ? dayStr(replay.cut!) : visibleDay;
  const rulesQuery = strategyHref(stratDay, s.ruleset, s.opts).split("?")[1];

  useEffect(() => {
    if (s.strat === "off" || !strategyOk || !stratDay) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the overlay when it is turned off
      setWorkingDay(null);
      setRuleDay(null);
      return;
    }
    const ac = new AbortController();
    const t = setTimeout(async () => {
      try {
        if (s.strat === "working") {
          const q = workingSearch(stratDay, { ...WORKING_DEFAULTS, candles: workingCandles });
          const res = await fetch(`/api/working?${q}`, { signal: ac.signal });
          const body = (await res.json()) as { day?: WorkingDay; detail?: string };
          if (!res.ok || !body.day) throw new Error(body.detail ?? `No strategy for ${stratDay}`);
          setWorkingDay(body.day);
        } else {
          const res = await fetch(`/api/strategy/day?${rulesQuery}`, { signal: ac.signal });
          const body = (await res.json()) as { detail?: DayDetail | string; rulesets?: RuleSetChoice[]; default_ruleset?: string };
          if (!res.ok || typeof body.detail !== "object") throw new Error(typeof body.detail === "string" ? body.detail : `No strategy for ${stratDay}`);
          setRuleDay(body.detail);
          setRulesets(body.rulesets ?? []);
          if (!sRef.current.ruleset && body.default_ruleset) setS((cur) => ({ ...cur, ruleset: body.default_ruleset! }));
        }
        setStrategyError(null);
      } catch (e) {
        if (!ac.signal.aborted) {
          setWorkingDay(null);
          setRuleDay(null);
          setStrategyError(e instanceof Error ? e.message : String(e));
        }
      }
    }, 200);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [s.strat, strategyOk, stratDay, workingCandles, rulesQuery]);

  const alertFilter = useMemo(() => ({ start: prefs.start, zones: prefs.zones, skips: prefs.skips }), [prefs.start, prefs.zones, prefs.skips]);
  const view: ChartStrategy | null = useMemo(() => {
    if (!strategyOk) return null;
    if (s.strat === "working" && workingDay) return fromWorking(workingDay, cutEnd);
    if (s.strat === "rules" && ruleDay) {
      const name = rulesets.find((r) => r.id === ruleDay.ruleset)?.name ?? ruleDay.ruleset;
      return fromRules(ruleDay, name, cutEnd, alertFilter);
    }
    return null;
  }, [s.strat, strategyOk, workingDay, ruleDay, rulesets, cutEnd, alertFilter]);

  // per-candle readings for the candle card, and the Advisor on the candles shown (the replay cut included)
  const isIntraday = intraday(s.tf);
  const candleCtx: CandleContext = useMemo(() => {
    const closes = shown.map((b) => b.close);
    const [pdh, pdl] = isIntraday ? ind.prevDay(shown) : [[], []];
    return {
      ema20: ind.ema(closes, 20),
      vwap: ind.vwap(shown),
      atr: ind.atr(shown, 14),
      rsi: ind.rsi(shown, 14),
      volAvg: ind.sma(shown.map((b) => b.volume ?? 0), 20),
      patterns: new Map(ind.patterns(shown).map((p) => [p.time, p.name])),
      pdh,
      pdl,
    };
  }, [shown, isIntraday]);
  const advice = useMemo(() => advise(shown, isIntraday, view), [shown, isIntraday, view]);

  const resultsQuery =
    s.strat === "rules" ? `mode=rules&${strategyHref(null, s.ruleset, s.opts).split("?")[1]}` : s.strat === "working" ? `mode=working&candles=${workingCandles}` : null;

  // a trade picked in the results table: highlight it and zoom to it; a new day clears the pick
  const viewDate = view?.date;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the pick belongs to one day
    setSelectedTrade(null);
  }, [viewDate]);
  useEffect(() => {
    const t = selectedTrade !== null ? view?.trades[selectedTrade - 1] : undefined;
    if (!t) return;
    const pad = Math.max(tfMin, 1) * 60 * 25;
    chart.current?.timeScale().setVisibleRange({ from: (t.entry_time - pad) as Time, to: ((t.exit_time ?? t.entry_time) + pad) as Time });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- zoom only when the pick changes
  }, [selectedTrade]);

  // replay alerts: a candle played forward raises its BUY / SELL cards (as on the Strategy replay page)
  const { cards, setCards, recent, setRecent, deliver, dismiss } = useAlertDelivery(prefs);
  const tracker = useRef(new AlertTracker());
  const liveStep = useRef(false);
  const epoch = useRef(0);
  useEffect(() => {
    const f = view?.frame;
    if (!f || !replayOn) return;
    const key = `${view.date}|${view.title}|${rulesQuery}|${alertFilter.start}${alertFilter.zones}${alertFilter.skips}|${epoch.current}`;
    const fresh = tracker.current.update(key, f.alerts, f.clock, liveStep.current);
    liveStep.current = false;
    if (fresh.length) deliver(fresh);
  }, [view, replayOn, rulesQuery, alertFilter, deliver]);

  // markers (patterns + strategy trades) and the strategy's levels, ranges, zones and paths in the overlay
  useEffect(() => {
    const mk = markers.current;
    const lyr = layer.current;
    if (!mk || !lyr || !palette) return;
    const times = shown.map((b) => b.time);
    // a 1-minute strategy on a 5-minute (or hourly) chart: put each marker on the candle that holds it
    const snap = (t: number) => {
      let lo = 0;
      let hi = times.length - 1;
      if (hi < 0 || t < times[0]) return null;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (times[mid] <= t) lo = mid;
        else hi = mid - 1;
      }
      return times[lo];
    };
    const list: SeriesMarker<Time>[] = [];
    const push = (t: number, m: Omit<SeriesMarker<Time>, "time">) => {
      const at = snap(t);
      if (at !== null) list.push({ ...m, time: at as Time } as SeriesMarker<Time>);
    };
    for (const out of outputs.values())
      for (const x of out.markers ?? []) push(x.time, { position: x.above ? "aboveBar" : "belowBar", shape: x.shape, color: x.color, text: x.text, size: 0.6 });

    const ov: Overlay = { segments: [], bands: [], grid: null };
    const v = view;
    if (v && v.anchor !== null && v.levels.length) {
      // like the Strategy page: only the day's own levels, from the session's first candle to the
      // right edge (to the session's close once later days are on the chart)
      const lastShown = shown[shown.length - 1]?.time ?? 0;
      ov.grid = {
        from: v.from,
        to: lastShown > v.sessionEnd ? v.sessionEnd : Infinity,
        anchor: v.anchor,
        step: v.grid,
        band: v.band,
        startLabel: v.anchorSource,
        levels: v.levels.map((L) => L.price),
        showBands: s.layers.bands,
        labels: s.levelLabels,
        colors: { level: palette.level, anchor: palette.anchor, zone: palette.zone, edge: palette.zoneEdge, text: palette.muted },
      };
    }
    if (v) {
      if (s.layers.zones)
        for (const z of v.zones)
          ov.bands.push({ from: z.from, to: Math.max(z.to, z.from + 60), top: z.top, bottom: z.bottom, color: z.kind === "resistance" ? "rgba(242,54,69,0.14)" : "rgba(8,153,129,0.14)" });
      const toOverlay = (list2: typeof v.trades, scalp: boolean, start: number) =>
        list2.map((t, k) => ({
          n: start + k,
          side: t.side,
          entry_time: t.entry_time,
          entry_price: t.entry_price,
          level: t.level,
          exit_time: t.exit_time,
          exit_price: t.exit_price,
          take_profit: t.take_profit,
          stop: t.stop,
          outcome: t.outcome,
          points: t.points,
          tag: scalp ? "scalp" : t.rule === "E1" ? `${t.side === "up" ? "+" : "−"}${Math.abs(t.entry_price - t.level).toFixed(2)}` : t.rule,
          scalp,
        }));
      ov.trades = [...toOverlay(v.trades, false, 1), ...(s.layers.scalp ? toOverlay(v.scalp, true, v.trades.length + 1) : [])];
      if (s.layers.scalp && v.scalpRange) ov.bands.push({ ...v.scalpRange, color: "rgba(156,39,176,0.08)" });
      if (s.layers.skips)
        for (const k of v.skips) push(k.time, { position: k.side === "up" ? "belowBar" : "aboveBar", shape: "square", color: palette.muted, text: s.labels ? `skip ${k.rule}` : "", size: 0.5 });
    }
    // the Advisor's pending orders: green BUY / red SELL setups from the last candle to the right edge
    if (s.orders && advice.ok && shown.length && (!v || !v.trades.some((t) => t.exit_time === null)))
      ov.orders = advice.scenarios.map((sc) => ({ side: sc.side, from: shown[shown.length - 1].time, trigger: sc.trigger, target: sc.target, stop: sc.stop, rr: sc.rr }));
    ov.selected = selectedTrade;
    ov.labels = s.labels;
    ov.colors = { up: palette.up, down: palette.down, eod: palette.eod, fg: palette.fg, panel: palette.panel, scalp: palette.scalp, muted: palette.muted };
    list.sort((a, b) => (a.time as number) - (b.time as number));
    mk.setMarkers(list);
    lyr.overlay = ov;
    lyr.update();
  }, [outputs, view, shown, s.layers, s.orders, s.labels, s.levelLabels, advice, selectedTrade, palette, s.type]);

  // ---- Bar Replay (TradingView-style): cut the chart at a candle, then play it forward candle by candle
  const cutIndex = (cut: number | null) => {
    const b = barsRef.current;
    if (cut === null || !b.length) return -1;
    let lo = 0;
    let hi = b.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (b[mid].time <= cut) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const startPick = () => {
    setTool("cursor");
    setReplay((r) => ({ ...r, phase: "pick", playing: false }));
  };
  const beginAt = useCallback(
    (cut: number) => {
      epoch.current++;
      tracker.current = new AlertTracker();
      liveStep.current = false;
      setCards([]);
      setRecent([]);
      focusReplay.current = true;
      if (layer.current) layer.current.cutLine = null;
      setReplay((r) => ({ ...r, phase: "on", cut, playing: false }));
    },
    [setCards, setRecent],
  );
  const exitReplay = useCallback(() => {
    if (layer.current) {
      layer.current.cutLine = null;
      layer.current.update();
    }
    setCards([]);
    setReplay((r) => ({ ...r, phase: "off", cut: null, playing: false }));
  }, [setCards]);
  /** One candle forward raises that candle's alerts; any other move is a silent jump. */
  const stepReplay = useCallback(
    (by: number) => {
      const r = replayRef.current;
      const b = barsRef.current;
      if (r.phase !== "on" || !b.length) return;
      const i = cutIndex(r.cut);
      const j = Math.max(0, Math.min(b.length - 1, i + by));
      if (j === i) {
        setReplay((x) => ({ ...x, playing: false }));
        return;
      }
      if (by === 1) liveStep.current = true;
      else {
        epoch.current++;
        setCards([]);
      }
      setReplay((x) => ({ ...x, cut: b[j].time, playing: j >= b.length - 1 ? false : x.playing }));
    },
    [setCards],
  );
  useEffect(() => {
    if (replay.phase !== "on" || !replay.playing) return;
    const id = setInterval(() => stepReplay(1), 1000 / replay.speed);
    return () => clearInterval(id);
  }, [replay.phase, replay.playing, replay.speed, stepReplay]);

  // ---- drawings
  const commit = useCallback(
    (next: Drawing[]) => {
      history.current.past.push(sRef.current.drawings);
      history.current.future = [];
      update({ drawings: next });
    },
    [update],
  );
  const undo = useCallback(() => {
    const prev = history.current.past.pop();
    if (!prev) return;
    history.current.future.push(sRef.current.drawings);
    update({ drawings: prev });
  }, [update]);
  const redo = useCallback(() => {
    const next = history.current.future.pop();
    if (!next) return;
    history.current.past.push(sRef.current.drawings);
    update({ drawings: next });
  }, [update]);

  useEffect(() => {
    const lyr = layer.current;
    if (!lyr) return;
    lyr.drawings = s.drawings;
    lyr.selected = selected;
    lyr.update();
  }, [s.drawings, selected]);

  // the chart pans and zooms with the mouse only while no drawing tool is in use
  useEffect(() => {
    const on = tool === "cursor";
    chart.current?.applyOptions({ handleScroll: on, handleScale: on });
    if (!on && layer.current) {
      layer.current.draft = null;
      layer.current.update();
    }
  }, [tool]);

  const snap = useCallback(
    (pt: Point): Point => {
      if (!magnet) return pt;
      const b = barsRef.current;
      const bar = b.find((x) => x.time === pt.time);
      if (!bar) return pt;
      const cands = [bar.open, bar.high, bar.low, bar.close];
      const best = cands.reduce((a, c) => (Math.abs(c - pt.price) < Math.abs(a - pt.price) ? c : a));
      const m = main.current;
      const yb = m?.priceToCoordinate(best);
      const yp = m?.priceToCoordinate(pt.price);
      return yb != null && yp != null && Math.abs(yb - yp) < 24 ? { ...pt, price: best } : pt;
    },
    [magnet],
  );

  useEffect(() => {
    const el = box.current;
    const lyr = layer.current;
    if (!el || !lyr) return;
    let drag: { id: string; point: number | null; start: Point; orig: Point[]; before: Drawing[] } | null = null;
    const pos = (e: MouseEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const inPane = (y: number) => y <= (chart.current?.panes()[0]?.getHeight() ?? Infinity);

    const down = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const { x, y } = pos(e);
      if (!inPane(y)) return;
      const raw = lyr.fromXY(x, y);
      if (!raw) return;
      if (replayRef.current.phase === "pick") {
        const b = barsRef.current;
        const at = b.length ? b[Math.max(0, Math.min(b.length - 1, Math.round(lyr.logicalOf(raw.time))))]?.time : undefined;
        if (at !== undefined) beginAt(at);
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const t = toolRef.current;
      if (t === "cursor") {
        const h = lyr.hit(x, y);
        setSelected(h?.id ?? null);
        if (h) {
          const d = sRef.current.drawings.find((v) => v.id === h.id);
          if (!d) return;
          drag = { id: h.id, point: h.point, start: raw, orig: d.points.map((p) => ({ ...p })), before: sRef.current.drawings };
          chart.current?.applyOptions({ handleScroll: false, handleScale: false });
          e.preventDefault();
        }
        return;
      }
      const info = TOOLS.find((v) => v.id === t);
      if (!info) return;
      const pt = snap(raw);
      if (info.points === 1) {
        let text: string | undefined;
        if (t === "text") {
          text = window.prompt("Note text", "") ?? undefined;
          if (!text) return;
        }
        const d: Drawing = { id: `d${Date.now().toString(36)}`, type: t, points: [pt], color: drawColor, text };
        commit([...sRef.current.drawings, d]);
        setSelected(d.id);
        setTool("cursor");
        return;
      }
      if (!lyr.draft) {
        lyr.draft = { id: `d${Date.now().toString(36)}`, type: t, points: [pt, pt], color: drawColor };
        lyr.update();
      } else {
        const d = { ...lyr.draft, points: [lyr.draft.points[0], pt] };
        lyr.draft = null;
        commit([...sRef.current.drawings, d]);
        setSelected(d.id);
        setTool("cursor");
      }
    };
    const move = (e: MouseEvent) => {
      const { x, y } = pos(e);
      if (replayRef.current.phase === "pick") {
        const r = el.getBoundingClientRect();
        const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        const raw = inside ? lyr.fromXY(x, y) : null;
        const b = barsRef.current;
        lyr.cutLine = raw && b.length ? (b[Math.max(0, Math.min(b.length - 1, Math.round(lyr.logicalOf(raw.time))))]?.time ?? null) : null;
        lyr.update();
        el.style.cursor = "col-resize";
        return;
      }
      if (drag) {
        const raw = lyr.fromXY(x, y);
        if (!raw) return;
        const pt = drag.point !== null ? snap(raw) : raw;
        const dt = pt.time - drag.start.time;
        const dp = pt.price - drag.start.price;
        const d = drag;
        const next = sRef.current.drawings.map((v) =>
          v.id !== d.id
            ? v
            : {
                ...v,
                points:
                  d.point !== null
                    ? v.points.map((p, i) => (i === d.point ? pt : p))
                    : d.orig.map((p) => ({ time: p.time + dt, price: p.price + dp })),
              },
        );
        setS((cur) => ({ ...cur, drawings: next }));
        return;
      }
      if (lyr.draft) {
        const raw = lyr.fromXY(x, y);
        if (raw) {
          lyr.draft = { ...lyr.draft, points: [lyr.draft.points[0], snap(raw)] };
          lyr.update();
        }
        return;
      }
      if (toolRef.current === "cursor") {
        const h = inPane(y) ? lyr.hit(x, y) : null;
        if ((h?.id ?? null) !== lyr.hover) {
          lyr.hover = h?.id ?? null;
          lyr.update();
        }
        el.style.cursor = h ? (h.point !== null ? "grab" : "move") : "";
      } else el.style.cursor = "crosshair";
    };
    const up = () => {
      if (!drag) return;
      history.current.past.push(drag.before);
      history.current.future = [];
      drag = null;
      chart.current?.applyOptions({ handleScroll: toolRef.current === "cursor", handleScale: toolRef.current === "cursor" });
    };
    el.addEventListener("mousedown", down, true);
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      el.removeEventListener("mousedown", down, true);
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
  }, [commit, drawColor, snap, beginAt]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const rp = replayRef.current.phase;
      if (rp === "on" && e.key === " ") {
        e.preventDefault();
        setReplay((r) => ({ ...r, playing: !r.playing }));
        return;
      }
      if (rp === "on" && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
        e.preventDefault();
        setReplay((r) => ({ ...r, playing: false }));
        stepReplay(e.key === "ArrowRight" ? 1 : -1);
        return;
      }
      if (e.key === "Escape" && rp !== "off") {
        exitReplay();
        return;
      }
      if (e.key === "Escape") {
        setTool("cursor");
        setSelected(null);
      } else if ((e.key === "Delete" || e.key === "Backspace") && selected) {
        commit(sRef.current.drawings.filter((d) => d.id !== selected));
        setSelected(null);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [selected, commit, undo, redo, stepReplay, exitReplay]);

  // ---- toolbar actions
  const screenshot = () => {
    const ch = chart.current;
    if (!ch) return;
    const canvas = ch.takeScreenshot(true);
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `nifty-${s.tf}-${visibleDay ?? "chart"}.png`;
    a.click();
  };
  const downloadCsv = () => {
    const rows = ["time,open,high,low,close,volume", ...bars.map((b) => `${timeStr(b.time, "1m")},${b.open},${b.high},${b.low},${b.close},${b.volume ?? 0}`)];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/csv" }));
    a.download = `nifty-${s.tf}-${s.candles}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrap.current?.requestFullscreen();
  };

  const lastTime = bars.length ? bars[bars.length - 1].time : null;
  const pickRange = (id: string) => {
    const r = RANGES.find((x) => x.id === id);
    if (!r || lastTime === null) return;
    setRange(id);
    const end = lastTime;
    // 1D: from the start of the last session; times are IST written as UTC, so a day starts at a multiple of 86,400
    const fromDay =
      r.days === "all"
        ? 0
        : r.days === "ytd"
          ? Date.UTC(new Date(end * 1000).getUTCFullYear(), 0, 1) / 1000
          : r.days === 1
            ? Math.floor(end / 86_400) * 86_400
            : end - r.days * 86_400;
    const tf = allowed(r.tf, s.candles) ? r.tf : "5m";
    if (tf === s.tf) {
      const ch = chart.current;
      if (r.days === "all") ch?.timeScale().fitContent();
      else ch?.timeScale().setVisibleRange({ from: fromDay as Time, to: (end + 3600) as Time });
    } else {
      pendingRange.current = r.days === "all" ? null : { from: fromDay, to: end + 3600 };
      update({ tf });
      if (r.days === "all") setTimeout(() => chart.current?.timeScale().fitContent(), 600);
    }
  };

  const goToDate = async (date: string = goto) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const t = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / 1000;
    const span = intraday(s.tf) ? 86_400 : 86_400 * 120;
    const want = { from: t - (intraday(s.tf) ? 0 : span), to: t + span };
    const first = barsRef.current[0]?.time;
    if (first !== undefined && first <= want.from) {
      chart.current?.timeScale().setVisibleRange({ from: want.from as Time, to: want.to as Time });
      return;
    }
    // one request for everything between that day and what is loaded (plus 300 candles of warm-up for
    // the indicators); the effect that sets the candles shows the range once they are in
    if (first === undefined || !metaRef.current?.has_more) return;
    pendingRange.current = want;
    await load({ before: first, after: want.from, limit: 300, replace: false });
  };

  // ---- legend values
  const li = Math.min(legend?.index ?? shown.length - 1, shown.length - 1);
  const lb = shown[li];
  const prev = li > 0 ? shown[li - 1] : undefined;
  const legendIndicators = useMemo(
    () =>
      s.indicators.map((inst) => {
        const out = outputs.get(inst.uid);
        return { inst, values: out ? out.lines.map((l) => ({ label: l.label, color: l.color, value: l.values[Math.min(li, l.values.length - 1)] })) : [] };
      }),
    [s.indicators, outputs, li],
  );

  const setIndicators = (next: Instance[]) => update({ indicators: next });
  const tfInfo = TIMEFRAMES.find((t) => t.id === s.tf);

  return (
    <div ref={wrap} className="flex min-h-0 flex-col gap-2 bg-background">
      {/* ---- top toolbar */}
      <div className="flex flex-wrap items-center gap-1 rounded-xl bg-card ring-1 ring-foreground/10 px-2 py-1.5 text-sm">
        <span className="px-1.5 font-semibold">NIFTY 50</span>
        <span className="mr-1 text-xs text-muted-foreground">NSE · IST</span>
        <div className="mx-1 h-5 w-px bg-border" />
        <div className="flex items-center" role="group" aria-label="Timeframe">
          {TIMEFRAMES.map((t) => (
            <Button
              key={t.id}
              size="xs"
              variant={s.tf === t.id ? "secondary" : "ghost"}
              disabled={!allowed(t.id, s.candles)}
              onClick={() => {
                setRange(null);
                update({ tf: t.id });
              }}
              aria-pressed={s.tf === t.id}
            >
              {t.label}
            </Button>
          ))}
        </div>
        <div className="mx-1 h-5 w-px bg-border" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost">
              {CHART_TYPES.find((t) => t.id === s.type)?.label}
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuLabel>Chart type</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={s.type} onValueChange={(v) => update({ type: v as ChartType })}>
              {CHART_TYPES.map((t) => (
                <DropdownMenuRadioItem key={t.id} value={t.id}>
                  {t.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <IndicatorPicker indicators={s.indicators} onChange={setIndicators} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost">
              Candles: {CANDLE_SETS.find((c) => c.id === s.candles)?.label}
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-72">
            <DropdownMenuLabel>Which candles</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={s.candles}
              onValueChange={(v) => {
                const c = v as Candles;
                update({ candles: c, tf: allowed(s.tf, c) ? s.tf : "5m" });
              }}
            >
              {CANDLE_SETS.map((c) => (
                <DropdownMenuRadioItem key={c.id} value={c.id} className="flex-col items-start">
                  <span>{c.label}</span>
                  <span className="text-xs text-muted-foreground">{c.hint}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <StrategyMenu
          mode={s.strat}
          ruleset={s.ruleset}
          rulesets={rulesets}
          opts={s.opts}
          layers={s.layers}
          enabled={strategyOk}
          onChange={(p) => update(p)}
        />
        <Button
          size="sm"
          variant={replay.phase !== "off" ? "secondary" : "ghost"}
          onClick={() => (replay.phase === "off" ? startPick() : exitReplay())}
          title={replay.phase === "off" ? "Bar Replay: pick a candle, then play the chart forward from it" : "Leave Bar Replay"}
          aria-pressed={replay.phase !== "off"}
        >
          <ScissorsIcon />
          {replay.phase === "off" ? "Replay" : "Exit replay"}
        </Button>
        <div className="mx-1 h-5 w-px bg-border" />
        <Button size="icon-sm" variant="ghost" onClick={undo} title="Undo (⌘Z)" aria-label="Undo">
          <UndoIcon />
        </Button>
        <Button size="icon-sm" variant="ghost" onClick={redo} title="Redo (⇧⌘Z)" aria-label="Redo">
          <RedoIcon />
        </Button>
        <div className="ml-auto flex items-center gap-0.5">
          <Button size="icon-sm" variant="ghost" onClick={() => void load({ replace: true })} title="Reload candles" aria-label="Reload candles">
            <RefreshCwIcon className={cn(loading && "animate-spin")} />
          </Button>
          <Button size="icon-sm" variant="ghost" onClick={downloadCsv} title="Download the loaded candles as CSV" aria-label="Download CSV">
            <DownloadIcon />
          </Button>
          <Button size="icon-sm" variant="ghost" onClick={screenshot} title="Save a picture of the chart" aria-label="Screenshot">
            <CameraIcon />
          </Button>
          <Button size="icon-sm" variant="ghost" onClick={fullscreen} title="Full screen" aria-label="Full screen">
            <MaximizeIcon />
          </Button>
          <Button
            size="icon-sm"
            variant={s.panel ? "secondary" : "ghost"}
            onClick={() => update({ panel: !s.panel })}
            title="Insights panel"
            aria-label="Insights panel"
            aria-pressed={s.panel}
          >
            <PanelRightIcon />
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 gap-2">
        {/* ---- drawing tools */}
        <DrawingRail
          tool={tool}
          onTool={setTool}
          magnet={magnet}
          onMagnet={() => setMagnet((m) => !m)}
          color={drawColor}
          colors={DRAW_COLORS}
          onColor={(c) => {
            setDrawColor(c);
            if (selected) commit(s.drawings.map((d) => (d.id === selected ? { ...d, color: c } : d)));
          }}
          count={s.drawings.length}
          onClear={() => {
            if (s.drawings.length && window.confirm(`Remove all ${s.drawings.length} drawings?`)) commit([]);
          }}
          hidden={false}
        />

        {/* ---- chart */}
        <div className="relative min-w-0 flex-1 overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
          <div className="pointer-events-none absolute top-2 left-3 z-10 flex max-w-[calc(100%-90px)] flex-col gap-0.5 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 font-mono">
              <span className="font-sans font-semibold">NIFTY 50 · {tfInfo?.label}</span>
              {lb && (
                <>
                  <span className="text-muted-foreground">{timeStr(lb.time, s.tf)}</span>
                  <span>O <b>{fmtPrice(lb.open)}</b></span>
                  <span>H <b>{fmtPrice(lb.high)}</b></span>
                  <span>L <b>{fmtPrice(lb.low)}</b></span>
                  <span>C <b>{fmtPrice(lb.close)}</b></span>
                  {prev && (
                    <span className={lb.close >= prev.close ? "text-up" : "text-down"}>
                      {lb.close >= prev.close ? "+" : "−"}
                      {fmtPrice(Math.abs(lb.close - prev.close))} ({(((lb.close - prev.close) / prev.close) * 100).toFixed(2)}%)
                    </span>
                  )}
                  {lb.volume ? <span className="text-muted-foreground">Vol {Intl.NumberFormat("en", { notation: "compact" }).format(lb.volume)}</span> : null}
                </>
              )}
            </div>
            {legendIndicators.map(({ inst, values }) => (
              <div key={inst.uid} className="pointer-events-auto group flex items-center gap-1.5 font-mono">
                <span className={cn("font-sans", inst.hidden && "text-muted-foreground line-through")}>{label(inst)}</span>
                {!inst.hidden &&
                  values.map((v) => (
                    <span key={v.label} style={{ color: v.color }}>
                      {Number.isFinite(v.value) ? fmtPrice(v.value) : "–"}
                    </span>
                  ))}
                <button
                  type="button"
                  className="rounded p-0.5 opacity-0 group-hover:opacity-100 hover:bg-muted"
                  onClick={() => setIndicators(s.indicators.map((i) => (i.uid === inst.uid ? { ...i, hidden: !i.hidden } : i)))}
                  aria-label={inst.hidden ? `Show ${label(inst)}` : `Hide ${label(inst)}`}
                >
                  {inst.hidden ? <EyeIcon className="size-3" /> : <EyeOffIcon className="size-3" />}
                </button>
                <button
                  type="button"
                  className="rounded p-0.5 opacity-0 group-hover:opacity-100 hover:bg-muted"
                  onClick={() => setIndicators(s.indicators.filter((i) => i.uid !== inst.uid))}
                  aria-label={`Remove ${label(inst)}`}
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            ))}
            {view && (
              <div className="font-sans">
                <span className="font-semibold text-anchor">{view.title}</span>{" "}
                <span className="text-muted-foreground">
                  {view.date}
                  {replayOn && " (so far)"} · {view.summary.trades} trades · {view.summary.wins} wins ·{" "}
                </span>
                <span className={view.summary.points >= 0 ? "text-up" : "text-down"}>
                  {view.summary.points >= 0 ? "+" : "−"}
                  {fmtPrice(Math.abs(view.summary.points))} pts
                </span>
              </div>
            )}
            {advice.ok && (
              <button
                type="button"
                className="pointer-events-auto w-fit font-sans hover:underline"
                onClick={() => update({ panel: true, tab: "advisor" })}
                title={advice.headline}
              >
                <span className="text-muted-foreground">Advisor </span>
                <span className={cn("font-semibold", advice.score >= 15 ? "text-up" : advice.score <= -15 ? "text-down" : "text-muted-foreground")}>
                  {advice.bias} {advice.score > 0 ? "+" : ""}
                  {advice.score}
                </span>
                <span className="text-muted-foreground"> · {advice.regime.label}</span>
              </button>
            )}
            {s.strat !== "off" && strategyError && <div className="font-sans text-down">{strategyError}</div>}
          </div>
          {s.card && legend && shown[li] && (
            <CandleCard
              bars={shown}
              index={li}
              ctx={candleCtx}
              strategy={view}
              intraday={isIntraday}
              tfLabel={TIMEFRAMES.find((t) => t.id === s.tf)?.label ?? s.tf}
              side={legend.right ? "right" : "left"}
            />
          )}
          {replay.phase === "pick" && (
            <div className="absolute top-2 left-1/2 z-10 -translate-x-1/2 rounded-md bg-primary px-2.5 py-1 text-xs text-primary-foreground shadow">
              Bar Replay: click the candle to start from · Esc to cancel
            </div>
          )}
          {replayOn && (
            <AlertStack
              r={{ on: true, count: shown.length, frame: view?.frame ?? null, cards, recent, prefs, setPrefs, dismiss }}
            />
          )}
          {replay.phase === "on" && (
            <div className="absolute bottom-10 left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-xl bg-card ring-1 ring-foreground/10 px-1.5 py-1 text-xs shadow-lg">
              <Button size="icon-sm" variant="ghost" onClick={startPick} title="Pick another start candle" aria-label="Pick another start candle">
                <ScissorsIcon />
              </Button>
              <Button size="icon-sm" variant="ghost" onClick={() => stepReplay(-1)} title="Back one candle (←)" aria-label="Back one candle">
                <StepBackIcon />
              </Button>
              <Button
                size="icon-sm"
                variant="secondary"
                onClick={() => setReplay((r) => ({ ...r, playing: !r.playing }))}
                title="Play / pause (Space)"
                aria-label={replay.playing ? "Pause" : "Play"}
              >
                {replay.playing ? <PauseIcon /> : <PlayIcon />}
              </Button>
              <Button size="icon-sm" variant="ghost" onClick={() => stepReplay(1)} title="Forward one candle (→)" aria-label="Forward one candle">
                <StepForwardIcon />
              </Button>
              <Button size="icon-sm" variant="ghost" onClick={() => stepReplay(-10)} title="Back 10 candles" aria-label="Back 10 candles">
                <SkipBackIcon />
              </Button>
              <Button size="icon-sm" variant="ghost" onClick={() => stepReplay(10)} title="Forward 10 candles (no alerts)" aria-label="Forward 10 candles">
                <SkipForwardIcon />
              </Button>
              <NativeSelect
                size="sm"
                className="mx-1 w-32 text-xs"
                value={replay.speed}
                onChange={(e) => setReplay((r) => ({ ...r, speed: Number(e.target.value) }))}
                aria-label="Replay speed"
              >
                {SPEEDS.map((v) => (
                  <NativeSelectOption key={v} value={v}>
                    {v} candle{v === 1 ? "" : "s"}/s
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <span className="px-1 font-mono whitespace-nowrap tabular-nums">{replay.cut !== null ? timeStr(replay.cut, s.tf) : ""}</span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="xs" variant="ghost">
                    Alerts
                    <ChevronDownIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-[420px] p-3">
                  <AlertPrefsRow prefs={prefs} setPrefs={setPrefs} />
                  <p className="mt-2 text-xs text-muted-foreground">
                    BUY / SELL cards fire as each candle closes, for a rule-set strategy (Strategy menu → Rule set).
                  </p>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button size="icon-sm" variant="ghost" onClick={exitReplay} title="Leave replay (Esc)" aria-label="Leave replay">
                <XIcon />
              </Button>
            </div>
          )}
          {tool !== "cursor" && (
            <div className="absolute top-2 left-1/2 z-10 -translate-x-1/2 rounded-md bg-foreground px-2.5 py-1 text-xs text-background shadow">
              {TOOLS.find((t) => t.id === tool)?.hint} · Esc to stop
            </div>
          )}
          {error && (
            <div className="absolute inset-x-0 top-1/3 z-10 mx-auto w-fit max-w-md rounded-md border bg-card p-3 text-sm shadow">
              {error}
            </div>
          )}
          {!error && !loading && ready && bars.length === 0 && (
            <div className="absolute inset-x-0 top-1/3 z-10 mx-auto w-fit max-w-md rounded-md border bg-card p-3 text-sm shadow">
              No candles here yet.{" "}
              {s.candles === "5m-sent" ? "Send 5-minute candles from Investing.com with the Trend extension." : "Add data on the Data page."}
            </div>
          )}
          <div ref={box} className="h-[calc(100vh-215px)] min-h-[460px] w-full" />
        </div>

        {s.panel && (
          <SidePanel
            tab={s.tab}
            onTab={(tab) => update({ tab })}
            bars={shown}
            candles={s.candles}
            tf={s.tf}
            strategy={view}
            advice={advice}
            strategyMode={s.strat}
            replayOn={replayOn}
          />
        )}
      </div>

      {/* ---- bottom bar */}
      <div className="flex flex-wrap items-center gap-1 rounded-xl bg-card ring-1 ring-foreground/10 px-2 py-1 text-xs">
        {RANGES.map((r) => (
          <Button key={r.id} size="xs" variant={range === r.id ? "secondary" : "ghost"} onClick={() => pickRange(r.id)}>
            {r.label}
          </Button>
        ))}
        <div className="mx-1 h-4 w-px bg-border" />
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            void goToDate();
          }}
        >
          <Label className="text-xs font-normal text-muted-foreground" htmlFor="goto">
            Go to
          </Label>
          <Input
            id="goto"
            type="date"
            value={goto}
            onChange={(e) => setGoto(e.target.value)}
            min={meta?.first_day ?? undefined}
            max={meta?.last_day ?? undefined}
            className="h-7 w-36 text-xs"
          />
          <Button size="xs" variant="outline" type="submit">
            Go
          </Button>
        </form>
        <Button size="xs" variant={s.log ? "secondary" : "ghost"} onClick={() => update({ log: !s.log })} aria-pressed={s.log}>
          log
        </Button>
        <Separator orientation="vertical" className="mx-1 h-4" />
        <Button size="xs" variant={s.card ? "secondary" : "ghost"} onClick={() => update({ card: !s.card })} aria-pressed={s.card} title="Show the candle card under the cursor">
          Candle card
        </Button>
        <Button
          size="xs"
          variant={s.orders ? "secondary" : "ghost"}
          onClick={() => update({ orders: !s.orders })}
          aria-pressed={s.orders}
          title="Draw the Advisor's BUY / SELL setups (trigger, take-profit, stop) on the chart"
        >
          Order lines
        </Button>
        <Button
          size="xs"
          variant={s.labels ? "secondary" : "ghost"}
          onClick={() => update({ labels: !s.labels })}
          aria-pressed={s.labels}
          title="Labels on the order calls: the BUY / SELL order lines and the strategy's trades (#1 SELL, TP, SL, points)"
        >
          Order labels
        </Button>
        <Button
          size="xs"
          variant={s.levelLabels ? "secondary" : "ghost"}
          onClick={() => update({ levelLabels: !s.levelLabels })}
          aria-pressed={s.levelLabels}
          title="Labels on the strategy's levels (+50, START) and their ± ranges (+15 / −15)"
        >
          Level labels
        </Button>
        <Button size="xs" variant={s.results ? "secondary" : "ghost"} onClick={() => update({ results: !s.results })} aria-pressed={s.results} title="Trades, month and year results under the chart">
          Results
        </Button>
        <span className="ml-auto text-muted-foreground">
          {bars.length.toLocaleString()} of {meta?.total.toLocaleString() ?? "–"} candles loaded
          {meta?.first_day && ` · data ${meta.first_day} to ${meta.last_day}`}
          {loading && " · loading…"}
        </span>
        {view && (
          <Link
            className="ml-2 text-primary underline-offset-4 hover:underline"
            href={
              view.kind === "working"
                ? `/working?${workingSearch(view.date, { ...WORKING_DEFAULTS, candles: workingCandles })}`
                : strategyHref(view.date, s.ruleset, s.opts)
            }
          >
            Open {view.date} in {view.kind === "working" ? "Working Strategy" : "Strategy replay"}
          </Link>
        )}
      </div>
      {s.results && (
        <ResultsPanel
          strategy={view}
          query={resultsQuery}
          replayOn={replayOn}
          selected={selectedTrade}
          onSelect={setSelectedTrade}
          onDay={(d) => {
            if (replayOn) exitReplay();
            setGoto(d);
            void goToDate(d);
          }}
        />
      )}
    </div>
  );
}
