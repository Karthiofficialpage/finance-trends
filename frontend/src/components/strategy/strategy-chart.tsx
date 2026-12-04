"use client";

import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type Time,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";

import { price } from "@/lib/format";
import type { OpenTrade } from "@/lib/replay";
import { fairValueGaps } from "@/lib/trend-core/fvg";
import type { DayDetail, LevelBreakTrade, ScalpTrade, Skip, Zone } from "@/lib/types";

import { CandleCard } from "@/components/candle-state";

import { replayCandleModel } from "./candle-model";
import { type Layers, type Palette, StrategyOverlay } from "./overlay";

let probe: CanvasRenderingContext2D | null = null;

/** Resolve any CSS color (theme tokens are oklch) to rgba(), which every canvas/chart parser accepts. */
function toRgba(color: string): string {
  probe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!probe || !color) return color;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = "#000";
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
}

export function readPalette(): Palette {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string) => toRgba(s.getPropertyValue(n).trim());
  return {
    fg: v("--foreground"),
    muted: v("--muted-foreground"),
    panel: v("--card"),
    line: v("--border"),
    level: v("--level"),
    anchor: v("--anchor"),
    zone: v("--zone"),
    zoneEdge: v("--zone-edge"),
    up: v("--up"),
    down: v("--down"),
    eod: v("--eod"),
    scalp: v("--scalp"),
    lb: v("--lb"),
  };
}

export function chartTheme(c: Palette) {
  return {
    layout: {
      background: { type: ColorType.Solid, color: c.panel },
      textColor: c.muted,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: 11,
      attributionLogo: false,
    },
    grid: { vertLines: { visible: false }, horzLines: { color: c.line } },
    rightPriceScale: { borderColor: c.line },
    timeScale: { borderColor: c.line },
  };
}

export type Focus = { from: number; to: number; key: number } | { fit: true; key: number } | null;

type Props = {
  detail: DayDetail;
  /** replay: a trade still running at the last closed candle */
  open?: OpenTrade | null;
  /** replay: a scalp still running at the last closed candle */
  scalpOpen?: ScalpTrade | null;
  selectedScalp?: number | null;
  /** replay: a Level Break trade still running at the last closed candle */
  lbOpen?: LevelBreakTrade | null;
  selectedLb?: number | null;
  skips: Skip[];
  zones: Zone[];
  selected: number | null;
  selectedSkip: number | null;
  layers: Layers;
  onSelect: (i: number | null) => void;
  focus: Focus;
};

export function StrategyChart({
  detail,
  open = null,
  scalpOpen = null,
  selectedScalp = null,
  lbOpen = null,
  selectedLb = null,
  skips,
  zones,
  selected,
  selectedSkip,
  layers,
  onSelect,
  focus,
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const indexRef = useRef(new Map<number, number>());
  const [hover, setHover] = useState<{ index: number; left: boolean } | null>(null);
  const model = useMemo(() => replayCandleModel(detail), [detail]);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const overlay = useRef<StrategyOverlay | null>(null);
  const axisLines = useRef<IPriceLine[]>([]);
  const tradesRef = useRef(detail.trades);
  const anchorRef = useRef<number | null>(null);
  const onSelectRef = useRef(onSelect);
  const loaded = useRef<{ key: string; count: number; last: number | null }>({ key: "", count: 0, last: null });

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  // create once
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
      layers: { zones: true, paths: true, labels: true, skips: true, sr: true, fvg: false, scalp: true },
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
      const trades = tradesRef.current;
      let best: number | null = null;
      trades.forEach((tr, i) => {
        if (t >= tr.entry_time && t <= tr.exit_time) best = i;
      });
      onSelectRef.current(best);
    });

    // next-themes flips the `dark` class on <html>; repaint the canvas when it does
    const themeObserver = new MutationObserver(() => restyle());
    const restyle = () => {
      const p = readPalette();
      ch.applyOptions(chartTheme(p));
      s.applyOptions({ upColor: p.up, downColor: p.down, wickUpColor: p.up, wickDownColor: p.down });
      ov.update({ colors: p });
      axisLines.current.forEach((l) =>
        l.applyOptions({ color: l.options().price === anchorRef.current ? p.anchor : p.level }),
      );
    };
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    chart.current = ch;
    series.current = s;
    overlay.current = ov;
    return () => {
      themeObserver.disconnect();
      ch.remove();
      chart.current = null;
      loaded.current = { key: "", count: 0, last: null }; // a new chart starts empty: load the whole day
    };
  }, []);

  // load a day
  useEffect(() => {
    const s = series.current;
    const ch = chart.current;
    const ov = overlay.current;
    if (!s || !ch || !ov) return;
    tradesRef.current = detail.trades;
    anchorRef.current = detail.anchor;
    indexRef.current = new Map(detail.bars.map((b, i) => [b.time, i]));
    // Replay adds one candle at a time, and the live page redraws the forming candle every few
    // seconds: update the last candle and append the new ones (the chart scrolls like a live feed)
    // instead of reloading the day, which would reset the zoom. Anything else is a full reload.
    const key = `${detail.summary.date}/${detail.ruleset}/${detail.rules.target_tolerance}/${detail.rules.opening_watch}/${detail.rules.fair_value_gap}/${detail.rules.fail_wait}`;
    const prev = loaded.current;
    const bars = detail.bars;
    const appended =
      prev.key === key &&
      bars.length >= prev.count &&
      bars.length <= prev.count + 5 &&
      (prev.count === 0 || bars[prev.count - 1].time === prev.last);
    if (appended) {
      for (let i = Math.max(0, prev.count - 1); i < bars.length; i++) s.update({ ...bars[i], time: bars[i].time as Time });
    } else s.setData(bars.map((b) => ({ ...b, time: b.time as Time })));
    const newDay = prev.key !== key || bars.length < 3 || (!appended && bars.length !== prev.count);
    loaded.current = { key, count: bars.length, last: bars.length ? bars[bars.length - 1].time : null };

    axisLines.current.forEach((l) => s.removePriceLine(l));
    const c = readPalette();
    axisLines.current = detail.levels.map((L) =>
      s.createPriceLine({
        price: L,
        color: L === detail.anchor ? c.anchor : c.level,
        lineVisible: false,
        axisLabelVisible: true,
        title: "",
      }),
    );

    const b = detail.bars;
    ov.update({
      anchor: detail.anchor,
      anchorSource: detail.anchor_source,
      levels: detail.levels,
      trigger: detail.rules.trigger,
      trades: detail.trades,
      scalp: detail.scalp,
      lb: detail.level_break?.trades ?? null,
      gaps: fairValueGaps(
        b,
        detail.rules.fair_value_gap
          ? detail.trades.filter((t) => t.rule === "E1").map((t) => ({ time: t.entry_time, side: t.side }))
          : [],
      ),
      openTimes: b.length >= 2 ? [b[0].time, b[1].time] : null,
    });
    if (newDay) {
      // a replay starting from 09:15: leave room for the first 90 minutes instead of zooming into
      // two candles; the chart then scrolls along like a live feed
      if (bars.length < 90) ch.timeScale().setVisibleLogicalRange({ from: -2, to: 90 });
      else ch.timeScale().fitContent();
    }
  }, [detail]);

  useEffect(() => {
    overlay.current?.update({ selected, selectedSkip, layers, skips, zones, open, scalpOpen, selectedScalp, lbOpen, selectedLb });
  }, [selected, selectedSkip, layers, skips, zones, open, scalpOpen, selectedScalp, lbOpen, selectedLb]);

  // zoom when the list asks for it
  useEffect(() => {
    const ch = chart.current;
    if (!ch || !focus) return;
    if ("fit" in focus) ch.timeScale().fitContent();
    else ch.timeScale().setVisibleRange({ from: focus.from as Time, to: focus.to as Time });
  }, [focus]);

  return (
    <div className="relative">
      {hover && <CandleCard model={model} index={hover.index} left={hover.left} />}
      <div ref={box} className="h-[min(70vh,640px)] min-h-[380px] w-full" role="img" aria-label="NIFTY 1-minute candles with strategy levels and trades" />
    </div>
  );
}
