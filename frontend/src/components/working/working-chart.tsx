"use client";

import {
  CandlestickSeries,
  CrosshairMode,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type Time,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";

import { CandleCard } from "@/components/candle-state";
import { StrategyOverlay } from "@/components/strategy/overlay";
import { chartTheme, readPalette } from "@/components/strategy/strategy-chart";
import { price } from "@/lib/format";
import type { Skip, Trade, WorkingDay } from "@/lib/types";

import { workingCandleModel } from "./working-hover";

const LAYERS = { zones: true, paths: true, labels: true, skips: false, sr: false, fvg: false, scalp: false };

/** The overlay's trade shape (shared with the replay page): a stop loss is drawn as a failed trade. */
const toTrades = (day: WorkingDay): Trade[] =>
  day.trades.map((t) => ({
    side: t.side,
    level: t.level,
    target: t.target,
    entry_time: t.entry_time,
    entry_price: t.entry_price,
    trigger_distance: t.distance,
    exit_time: t.exit_time,
    exit_price: t.exit_price,
    outcome: t.outcome === "stop" ? "failed" : t.outcome,
    points: t.points,
    minutes: t.minutes,
    // Level Break (B4): a bet back toward the level has no "distance past it", so its label names the rule
    rule: t.rule === "E6" ? (t.flip ? "E6↺" : "E6") : t.rule === "B4" && t.flip ? "B4↺" : "E1",
    take_profit: t.take_profit,
  }));

const toSkips = (day: WorkingDay): Skip[] =>
  day.skipped.map((k) => ({
    side: k.side,
    level: k.level,
    time: k.time,
    price: k.price,
    trigger_distance: k.distance,
    rule: k.rule,
    reason: k.reason,
  }));

type Props = {
  day: WorkingDay;
  selected: number | null;
  onSelect: (i: number | null) => void;
  /** draw the signals the rules skipped */
  showSkips: boolean;
};

/**
 * The day's candles with the Working Strategy drawn on top: the opening candles, the starting line,
 * a level every `grid` points with the ±`band` range around each, and the trades (entry, path to the
 * exit, target line) and skipped signals. Changing the toolbar only redraws the overlay, so the zoom
 * stays where it is; a new day fits the chart again, and selecting a trade zooms to it.
 */
export function WorkingChart({ day, selected, onSelect, showSkips }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const overlay = useRef<StrategyOverlay | null>(null);
  const axis = useRef<IPriceLine[]>([]);
  const loadedDay = useRef<string | null>(null);
  const tradesRef = useRef(day.trades);
  const indexRef = useRef(new Map<number, number>());
  const [hover, setHover] = useState<{ index: number; left: boolean } | null>(null);
  const model = useMemo(() => workingCandleModel(day), [day]);
  const onSelectRef = useRef(onSelect);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    if (!box.current) return;
    const c = readPalette();
    const ch = createChart(box.current, {
      ...chartTheme(c),
      autoSize: true,
      crosshair: { mode: CrosshairMode.Normal },
      timeScale: { borderColor: c.line, timeVisible: true, secondsVisible: false, rightOffset: 4 },
      localization: { priceFormatter: price },
    });
    const s = ch.addSeries(CandlestickSeries, {
      upColor: c.up,
      downColor: c.down,
      wickUpColor: c.up,
      wickDownColor: c.down,
      borderVisible: false,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ov = new StrategyOverlay({
      anchor: null,
      anchorSource: null,
      levels: [],
      trigger: 15,
      trades: [],
      skips: [],
      zones: [],
      gaps: [],
      selectedSkip: null,
      openTimes: null,
      selected: null,
      scalp: null,
      scalpOpen: null,
      selectedScalp: null,
      layers: LAYERS,
      colors: c,
    });
    s.attachPrimitive(ov);

    ch.subscribeCrosshairMove((param) => {
      const t = param.time as number | undefined;
      const i = t !== undefined ? indexRef.current.get(t) : undefined;
      if (i === undefined || !param.point) return setHover(null);
      // the card sits in the top corner away from the cursor, so it never covers the candle
      const left = param.point.x > (box.current?.clientWidth ?? 0) / 2;
      setHover((h) => (h && h.index === i && h.left === left ? h : { index: i, left }));
    });

    ch.subscribeClick((param) => {
      if (param.time === undefined) return onSelectRef.current(null);
      const t = param.time as number;
      const i = tradesRef.current.findIndex((tr) => t >= tr.entry_time && t <= tr.exit_time);
      onSelectRef.current(i >= 0 ? i : null);
    });

    const observer = new MutationObserver(() => {
      const p = readPalette();
      ch.applyOptions(chartTheme(p));
      s.applyOptions({ upColor: p.up, downColor: p.down, wickUpColor: p.up, wickDownColor: p.down });
      ov.update({ colors: p });
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    chart.current = ch;
    series.current = s;
    overlay.current = ov;
    return () => {
      observer.disconnect();
      ch.remove();
      chart.current = null;
      loadedDay.current = null;
    };
  }, []);

  useEffect(() => {
    const s = series.current;
    const ch = chart.current;
    const ov = overlay.current;
    if (!s || !ch || !ov) return;

    tradesRef.current = day.trades;
    indexRef.current = new Map(day.bars.map((b, i) => [b.time, i]));
    const newDay = loadedDay.current !== day.date;
    if (newDay) {
      s.setData(day.bars.map((b) => ({ ...b, time: b.time as Time })));
      loadedDay.current = day.date;
    }

    const c = readPalette();
    const anchor = day.setup?.anchor ?? null;
    axis.current.forEach((l) => s.removePriceLine(l));
    axis.current = day.levels.map((L) =>
      s.createPriceLine({
        price: L.price,
        color: L.step === 0 ? c.anchor : c.level,
        lineVisible: false,
        axisLabelVisible: true,
        title: "",
      }),
    );
    const b = day.bars;
    ov.update({
      anchor,
      anchorSource: day.setup?.uses ? `1st candle ${day.setup.uses === "low" ? "Low" : "High"}` : null,
      levels: day.levels.map((L) => L.price),
      grid: day.params.grid,
      trigger: day.params.band,
      openTimes: b.length >= 2 ? [b[0].time, b[1].time] : null,
      trades: toTrades(day),
      skips: toSkips(day),
    });
    if (newDay) ch.timeScale().fitContent();
  }, [day]);

  useEffect(() => {
    overlay.current?.update({ layers: { ...LAYERS, skips: showSkips } });
  }, [showSkips]);

  // highlight the selected trade and zoom to it, with some candles either side
  useEffect(() => {
    const ch = chart.current;
    overlay.current?.update({ selected });
    if (!ch) return;
    const t = selected !== null ? day.trades[selected] : undefined;
    if (t)
      ch.timeScale().setVisibleRange({ from: (t.entry_time - 20 * 60) as Time, to: (t.exit_time + 20 * 60) as Time });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- zoom only when the selection changes
  }, [selected]);

  return (
    <div className="relative">
      {hover && <CandleCard model={model} index={hover.index} left={hover.left} />}
      <div
        ref={box}
        className="h-[min(68vh,620px)] min-h-[380px] w-full"
        role="img"
        aria-label="NIFTY 1-minute candles with the Working Strategy's starting line, levels and ranges"
      />
    </div>
  );
}
