/**
 * One shape for whatever strategy the chart page draws (the Working Strategy, or a Strategy replay rule
 * set), cut to what was known at a moment when Bar Replay is on.
 */
import { type ReplayFrame, replayFrame } from "@/lib/replay";
import type { AlertFilter } from "@/lib/trend-core/alerts";
import type { DayDetail, WorkingDay } from "@/lib/types";

export type ChartTrade = {
  side: "up" | "down";
  entry_time: number;
  entry_price: number;
  /** null: still open at the replay cut */
  exit_time: number | null;
  exit_price: number | null;
  level: number;
  take_profit: number;
  stop: number;
  outcome: "target" | "stop" | "eod" | null;
  points: number | null;
  rule: string;
};

export type ChartStrategy = {
  kind: "working" | "rules";
  title: string;
  date: string;
  from: number;
  to: number;
  anchor: number | null;
  /** where the starting line came from, e.g. "1st candle Low" */
  anchorSource: string;
  /** points between levels */
  grid: number;
  /** the session's close (15:30 that day): the grid and open trades' lines run to it */
  sessionEnd: number;
  /** how the starting line was found, and why there is none */
  steps: string[];
  levels: { price: number; start: boolean }[];
  band: number;
  trades: ChartTrade[];
  skips: { time: number; price: number; side: "up" | "down"; rule: string; reason: string }[];
  zones: { from: number; to: number; top: number; bottom: number; kind: "resistance" | "support" }[];
  scalp: ChartTrade[];
  scalpRange: { from: number; to: number; top: number; bottom: number } | null;
  summary: { trades: number; wins: number; losses: number; points: number; skipped: number };
  /** the replay frame, when a rule set is replayed (alerts, open trade) */
  frame: ReplayFrame | null;
};

const round = (x: number) => Math.round(x * 100) / 100;
/** 15:30 IST of the day of `t` (times are IST written as UTC) */
const closeOf = (t: number) => Math.floor(t / 86_400) * 86_400 + (15 * 60 + 30) * 60;

/** The Working Strategy's day; with `cutEnd`, only what was known when that minute's candle closed. */
export function fromWorking(d: WorkingDay, cutEnd: number | null): ChartStrategy {
  const known = (t: number) => cutEnd === null || t <= cutEnd;
  const bars = d.bars.filter((b) => known(b.time));
  const lastClose = bars.length ? bars[bars.length - 1].close : null;
  const trades: ChartTrade[] = d.trades
    .filter((t) => known(t.entry_time))
    .map((t) => {
      const closed = known(t.exit_time);
      return {
        side: t.side,
        entry_time: t.entry_time,
        entry_price: t.entry_price,
        exit_time: closed ? t.exit_time : null,
        exit_price: closed ? t.exit_price : null,
        level: t.level,
        take_profit: t.take_profit,
        stop: t.stop,
        outcome: closed ? (t.outcome as ChartTrade["outcome"]) : null,
        points: closed ? t.points : lastClose === null ? null : round(t.side === "up" ? lastClose - t.entry_price : t.entry_price - lastClose),
        rule: t.rule,
      };
    });
  const done = trades.filter((t) => t.outcome !== null);
  const opening = bars.length >= 2;
  return {
    kind: "working",
    title: "Working Strategy",
    date: d.date,
    from: d.bars[0]?.time ?? 0,
    to: bars[bars.length - 1]?.time ?? d.bars[d.bars.length - 1]?.time ?? 0,
    anchor: opening ? (d.setup?.anchor ?? null) : null,
    anchorSource: d.setup?.uses ? `1st candle ${d.setup.uses === "low" ? "Low" : "High"}` : "",
    grid: d.params.grid,
    sessionEnd: closeOf(d.bars[0]?.time ?? 0),
    steps: opening ? [...(d.setup?.steps ?? []), ...(d.note ? [d.note] : [])] : ["Waiting for the two opening candles to close."],
    levels: opening ? d.levels.map((L) => ({ price: L.price, start: L.step === 0 })) : [],
    band: d.params.band,
    trades,
    skips: d.skipped.filter((k) => known(k.time)).map((k) => ({ time: k.time, price: k.price, side: k.side, rule: k.rule, reason: k.reason })),
    zones: [],
    scalp: [],
    scalpRange: null,
    summary: {
      trades: done.length,
      wins: done.filter((t) => t.outcome === "target").length,
      losses: done.filter((t) => t.outcome === "stop").length,
      points: round(done.reduce((a, t) => a + (t.points ?? 0), 0)),
      skipped: d.skipped.filter((k) => known(k.time)).length,
    },
    frame: null,
  };
}

/** A rule-set day; with `cutEnd`, replayed candle by candle up to that minute (as the replay page does). */
export function fromRules(full: DayDetail, name: string, cutEnd: number | null, filter: AlertFilter): ChartStrategy {
  const count = cutEnd === null ? full.bars.length : full.bars.filter((b) => b.time <= cutEnd).length;
  const frame = cutEnd === null ? null : replayFrame(full, count, filter);
  const d = frame?.detail ?? full;
  const lastClose = d.bars.length ? d.bars[d.bars.length - 1].close : null;
  const trades: ChartTrade[] = d.trades.map((t) => ({
    side: t.side,
    entry_time: t.entry_time,
    entry_price: t.entry_price,
    exit_time: t.exit_time,
    exit_price: t.exit_price,
    level: t.level,
    take_profit: t.take_profit ?? t.target,
    stop: t.level,
    outcome: t.outcome === "failed" ? "stop" : t.outcome,
    points: t.points,
    rule: t.rule,
  }));
  const o = frame?.open;
  if (o)
    trades.push({
      side: o.side,
      entry_time: o.entry_time,
      entry_price: o.entry_price,
      exit_time: null,
      exit_price: null,
      level: o.level,
      take_profit: o.take_profit,
      stop: o.level,
      outcome: null,
      points: lastClose === null ? null : round(o.side === "up" ? lastClose - o.entry_price : o.entry_price - lastClose),
      rule: o.rule,
    });
  const sc = d.scalp;
  const scalp: ChartTrade[] = (sc?.trades ?? []).map((t) => ({
    side: t.side,
    entry_time: t.entry_time,
    entry_price: t.entry_price,
    exit_time: t.exit_time,
    exit_price: t.exit_price,
    level: t.entry_price,
    take_profit: t.take_profit,
    stop: t.stop,
    outcome: t.outcome,
    points: t.points,
    rule: "SC",
  }));
  const so = frame?.scalpOpen;
  if (so)
    scalp.push({ side: so.side, entry_time: so.entry_time, entry_price: so.entry_price, exit_time: null, exit_price: null, level: so.entry_price, take_profit: so.take_profit, stop: so.stop, outcome: null, points: null, rule: "SC" });
  const end = d.bars[d.bars.length - 1]?.time ?? 0;
  const s = d.summary;
  return {
    kind: "rules",
    title: `Rule set ${name}`,
    date: s.date,
    from: full.bars[0]?.time ?? 0,
    to: end,
    anchor: d.anchor,
    anchorSource: d.anchor_source ?? "",
    grid: d.rules.grid,
    sessionEnd: closeOf(full.bars[0]?.time ?? 0),
    steps: [d.anchor !== null ? `Starting line ${d.anchor.toLocaleString("en-IN", { minimumFractionDigits: 2 })}${d.anchor_source ? ` (${d.anchor_source})` : ""}.` : (d.note ?? "No starting line yet.")],
    levels: d.anchor === null ? [] : d.levels.map((p) => ({ price: p, start: p === d.anchor })),
    band: d.rules.trigger,
    trades,
    skips: d.skipped.map((k) => ({ time: k.time, price: k.price, side: k.side, rule: k.rule, reason: k.reason })),
    zones: d.zones.map((z) => ({ from: z.start, to: Math.min(z.end, end || z.end), top: z.top, bottom: z.bottom, kind: z.kind })),
    scalp,
    scalpRange: sc ? { from: sc.range_start, to: end, top: sc.top, bottom: sc.bottom } : null,
    summary: { trades: s.trades, wins: s.right, losses: s.wrong, points: s.net_points, skipped: s.skipped },
    frame,
  };
}
