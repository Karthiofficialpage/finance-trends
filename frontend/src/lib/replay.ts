/**
 * Replay: the day as it looked after N closed candles, computed by the same engine the Chrome
 * extension runs on live TradingView charts (`trend-core`), plus the alerts that candle raised.
 *
 * Web bar times are IST wall clock stored as UTC epoch seconds; trend-core works in real Unix
 * seconds. Everything is shifted by 5:30 on the way in and back on the way out.
 */
import { type Alert, type AlertFilter, collectAlerts } from "./trend-core/alerts";
import { parseConfirm } from "./strategy-url";
import { levelsFor, RULESETS, runDay } from "./trend-core/strategy";
import type { Bar as CoreBar, OpenTrade as CoreOpen } from "./trend-core/types";
import type { Bar, DayDetail, LevelBreakLayer, LevelBreakTrade, LiveData, ScalpDay, ScalpTrade, Skip, Trade, Zone } from "./types";

const IST = 19_800;

export type OpenTrade = {
  side: "up" | "down";
  level: number;
  target: number;
  entry_time: number;
  entry_price: number;
  rule: string;
  take_profit: number; // X5: the limit price a win fills at
};

export type ReplayFrame = {
  /** what the chart and tables show: only what was known after `count` candles */
  detail: DayDetail;
  open: OpenTrade | null;
  /** a scalp still running at the last closed candle */
  scalpOpen: ScalpTrade | null;
  /** a Level Break trade still running at the last closed candle */
  lbOpen: LevelBreakTrade | null;
  /** every alert known at this point (web times); the tracker decides which are new */
  alerts: Alert[];
  /** IST wall-clock time of the last closed candle */
  clock: number | null;
  done: boolean;
};

export const canReplay = (ruleset: string) => ruleset in RULESETS;

const toCore = (b: Bar): CoreBar => ({ ...b, time: b.time - IST });
const web = (t: number) => t + IST;

/**
 * The day after `count` closed candles (2 = right after 09:16). `final` says whether the session is
 * over (trades still open are closed at the last candle); by default it is when every candle is in.
 */
export function replayFrame(full: DayDetail, count: number, filter: AlertFilter, final?: boolean): ReplayFrame {
  const rs = RULESETS[full.ruleset];
  const n = Math.max(0, Math.min(count, full.bars.length));
  const bars = full.bars.slice(0, n);
  const done = final ?? n === full.bars.length;
  const core = bars.map(toCore);
  const r = rs && n >= 2 ? runDay(core, rs, done, full.tolerance, full.rules.target_tolerance, full.rules.opening_watch, full.rules.fair_value_gap, full.rules.fail_wait, {
          trend: full.rules.trend,
          entryMin: full.rules.entry_min,
          entryMax: full.rules.entry_max,
          maxTrades: full.rules.max_trades,
          confirm: parseConfirm(full.rules.confirm),
          rearm: full.rules.rearm ?? false,
          quickExit: full.rules.quick_exit ?? false,
          closeExit: full.rules.close_exit ?? false,
          limitFill: full.rules.limit_fill ?? false,
          closeBook: full.rules.close_book ?? false,
          zoneClose: full.rules.zone_close ?? false,
          wickStop: full.rules.wick_stop ?? false,
          maxLoss: full.rules.max_loss ?? 0,
        }) : null;
  const doji = n >= 2 && full.anchor === null;

  const trades: Trade[] = (r?.trades ?? []).map((t) => {
    const points = Math.round((t.side === "up" ? t.exitPrice - t.entryPrice : t.entryPrice - t.exitPrice) * 100) / 100;
    return {
      side: t.side,
      level: t.level,
      target: t.target,
      entry_time: web(t.entryTime),
      entry_price: t.entryPrice,
      trigger_distance: Math.round((t.side === "up" ? t.entryPrice - t.level : t.level - t.entryPrice) * 100) / 100,
      exit_time: web(t.exitTime),
      exit_price: t.exitPrice,
      outcome: t.outcome,
      points,
      minutes: Math.round((t.exitTime - t.entryTime) / 60),
      rule: t.rule,
      ...(t.exitRule ? { exit_rule: t.exitRule } : {}),
      take_profit: t.takeProfit,
    };
  });
  const skipped: Skip[] = (r?.skipped ?? []).map((s) => ({
    side: s.side,
    level: s.level,
    time: web(s.time),
    price: s.price,
    trigger_distance: Math.round((s.side === "up" ? s.price - s.level : s.level - s.price) * 100) / 100,
    rule: s.rule,
    reason: s.reason,
  }));
  const zones: Zone[] = (r?.zones ?? []).map((z) => ({
    kind: z.kind,
    top: z.top,
    bottom: z.bottom,
    start: web(z.start),
    end: web(z.end),
    end_reason: z.endReason,
    occurrences: z.occurrences.map((o) => ({ ...o, time: web(o.time) })),
  }));
  const open = r?.open ? openTrade(r.open) : null;

  const right = trades.filter((t) => t.outcome === "target").length;
  const wrong = trades.filter((t) => t.outcome === "failed").length;
  const byRule: Record<string, number> = {};
  for (const s of skipped) byRule[s.rule] = (byRule[s.rule] ?? 0) + 1;

  const last = core[core.length - 1];
  const alerts = rs
    ? collectAlerts(
        r,
        {
          ruleset: rs,
          symbol: "NIFTY",
          lastClose: last?.close ?? null,
          lastClosedTime: last?.time ?? null,
          openingTime: n >= 2 ? core[1].time : null,
          doji,
          barTimes: core.map((b) => b.time),
        },
        filter,
      ).map((a) => ({ ...a, time: web(a.time) }))
    : [];

  const clock = bars.length ? bars[bars.length - 1].time : null;
  const sc = scalpAt(full.scalp, clock);
  alerts.push(...scalpAlerts(sc.day, sc.open));
  const lb = levelBreakAt(full.level_break ?? null, clock);
  alerts.push(...levelBreakAlerts(lb.day, lb.open));
  alerts.sort((a, b) => a.time - b.time);
  // "Only Level Break": the grid's trade, signal and skip alerts stay quiet (the scalp's and Level Break's stay)
  const quiet = (a: Alert) =>
    full.hide_grid && ["entry", "exit", "signal", "skip"].includes(a.kind) && !/^(entry|exit):(lb|scalp):/.test(a.id);
  const shown = alerts.filter((a) => !quiet(a));

  return {
    detail: {
      ...full,
      scalp: sc.day,
      level_break: lb.day,
      summary: {
        ...full.summary,
        trades: trades.length,
        right,
        wrong,
        eod: trades.length - right - wrong,
        skipped: skipped.length,
        skipped_by_rule: byRule,
        net_points: Math.round(trades.reduce((a, t) => a + t.points, 0) * 100) / 100,
        win_rate: right + wrong ? right / (right + wrong) : null,
      },
      anchor: r ? r.anchor : n >= 2 ? full.anchor : null,
      anchor_source: r ? r.anchorSource : n >= 2 ? full.anchor_source : null,
      levels: r && bars.length ? levelsFor(bars, r.anchor) : [],
      bars,
      trades,
      skipped,
      zones,
    },
    open,
    scalpOpen: sc.open,
    lbOpen: lb.open,
    alerts: shown,
    clock,
    done,
  };
}

/**
 * The live session: the strategy on every closed candle, with the session still running while the
 * market is open, and the candle still forming drawn last (the strategy never sees it).
 */
export function liveFrame(data: LiveData, filter: AlertFilter): ReplayFrame | null {
  const full = data.detail;
  if (!full) return null;
  const running = data.market === "open";
  // the API closes a scalp at the last candle only because the bars end there: while trading it is still open
  const scalp =
    running && full.scalp
      ? { ...full.scalp, trades: full.scalp.trades.map((t) => (t.outcome === "eod" ? { ...t, exit_time: Number.MAX_SAFE_INTEGER } : t)) }
      : full.scalp;
  const f = replayFrame({ ...full, scalp }, full.bars.length, filter, !running);
  if (data.forming && data.forming.time > (f.clock ?? 0)) f.detail = { ...f.detail, bars: [...f.detail.bars, data.forming] };
  return f;
}

/**
 * The scalp as known at `clock`: its range once the range's last candle has closed, the scalps that
 * have exited, and the one still running. A scalp only looks at candles up to its own, so the
 * full-day result cut at the clock is what a live run would have shown.
 */
function scalpAt(s: ScalpDay | null, clock: number | null): { day: ScalpDay | null; open: ScalpTrade | null } {
  if (!s || clock === null || clock < s.range_end) return { day: null, open: null };
  const trades = s.trades.filter((t) => t.exit_time <= clock);
  const open = s.trades.find((t) => t.entry_time <= clock && t.exit_time > clock) ?? null;
  const net = Math.round(trades.reduce((a, t) => a + t.points, 0) * 100) / 100;
  return { day: { ...s, trades, net_points: net }, open };
}

const NUM = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SCALP_RESULT = { target: "take-profit hit", stop: "stopped out", eod: "closed at the end of the day" } as const;

function scalpEntry(t: ScalpTrade): Alert {
  const up = t.side === "up";
  return {
    id: `entry:scalp:${t.entry_time}`,
    kind: "entry",
    time: t.entry_time,
    tone: up ? "up" : "down",
    title: `${up ? "▲ BUY" : "▼ SELL"} scalp · ${NUM.format(t.entry_price)}`,
    summary: `NIFTY scalp: close ${up ? "above" : "below"} the opening range. ${up ? "Buy" : "Sell"} at ${NUM.format(t.entry_price)}, take-profit ${NUM.format(t.take_profit)}, stop ${NUM.format(t.stop)}.`,
    details: [
      ["Entry", NUM.format(t.entry_price)],
      ["Take-profit", NUM.format(t.take_profit)],
      ["Stop", NUM.format(t.stop)],
      ["Strategy", "Scalp (SC1-SC5), separate from the grid"],
    ],
    sticky: true,
  };
}

function scalpAlerts(s: ScalpDay | null, open: ScalpTrade | null): Alert[] {
  if (!s) return [];
  const out: Alert[] = [];
  for (const t of s.trades) {
    out.push(scalpEntry(t));
    const pts = `${t.points >= 0 ? "+" : "−"}${NUM.format(Math.abs(t.points))} pts`;
    out.push({
      id: `exit:scalp:${t.entry_time}`,
      kind: "exit",
      time: t.exit_time,
      tone: t.points >= 0 ? "good" : "bad",
      title: `Scalp ${t.outcome === "eod" ? "closed" : t.outcome === "target" ? "take-profit" : "stop"} · ${pts}`,
      summary: `NIFTY scalp ${SCALP_RESULT[t.outcome]} at ${NUM.format(t.exit_price)}: ${pts}.`,
      details: [
        ["Entry", NUM.format(t.entry_price)],
        ["Exit", NUM.format(t.exit_price)],
        ["Result", pts],
      ],
      sticky: true,
    });
  }
  if (open) out.push(scalpEntry(open));
  return out;
}

/**
 * Level Break as known at `clock`: the trades that have exited and the one still running. Like the
 * scalp, a trade only uses candles up to its own exit, so the full-day result cut at the clock is
 * what a live run would have shown.
 */
function levelBreakAt(
  l: LevelBreakLayer | null,
  clock: number | null,
): { day: LevelBreakLayer | null; open: LevelBreakTrade | null } {
  if (!l || clock === null) return { day: null, open: null };
  const trades = l.trades.filter((t) => t.exit_time <= clock);
  const open = l.trades.find((t) => t.entry_time <= clock && t.exit_time > clock) ?? null;
  const net = Math.round(trades.reduce((a, t) => a + t.points, 0) * 100) / 100;
  return { day: { ...l, trades, net_points: net }, open };
}

const LB_EXIT: Record<string, string> = {
  T1: "reached the target (T1)",
  T2: "time exit: a close behind the entry (T2)",
  T3: "hit the stop loss (T3)",
  T4: "closed back inside the range it left (T4)",
  EOD: "closed at the end of the day",
};

function levelBreakEntry(t: LevelBreakTrade): Alert {
  const up = t.side === "up";
  return {
    id: `entry:lb:${t.entry_time}`,
    kind: "entry",
    time: t.entry_time,
    tone: up ? "up" : "down",
    title: `${up ? "▲ BUY" : "▼ SELL"} Level Break · ${NUM.format(t.entry_price)}`,
    summary:
      `NIFTY Level Break: the corridor candle after a break of ${NUM.format(t.level)} closed ${up ? "green" : "red"}` +
      `${t.flip ? " (back toward the level)" : ""}. ${up ? "Buy" : "Sell"} at ${NUM.format(t.entry_price)}, ` +
      `target ${NUM.format(t.take_profit)}${t.stop !== null ? `, stop ${NUM.format(t.stop)}` : ""}.`,
    details: [
      ["Entry", NUM.format(t.entry_price)],
      ["Target", NUM.format(t.take_profit)],
      ["Stop", t.stop !== null ? NUM.format(t.stop) : "Off (time exit / day end)"],
      ["Broken level", NUM.format(t.level)],
      ["Strategy", "Level Break (B1-B5, T1-T5)"],
    ],
    sticky: true,
  };
}

function levelBreakAlerts(l: LevelBreakLayer | null, open: LevelBreakTrade | null): Alert[] {
  if (!l) return [];
  const out: Alert[] = [];
  for (const t of l.trades) {
    out.push(levelBreakEntry(t));
    const pts = `${t.points >= 0 ? "+" : "−"}${NUM.format(Math.abs(t.points))} pts`;
    out.push({
      id: `exit:lb:${t.entry_time}`,
      kind: "exit",
      time: t.exit_time,
      tone: t.points >= 0 ? "good" : "bad",
      title: `Level Break ${t.exit_rule === "T1" ? "target" : t.exit_rule === "EOD" ? "closed" : "exit"} · ${pts}`,
      summary: `NIFTY Level Break ${LB_EXIT[t.exit_rule] ?? "exited"} at ${NUM.format(t.exit_price)}: ${pts}.`,
      details: [
        ["Entry", NUM.format(t.entry_price)],
        ["Exit", NUM.format(t.exit_price)],
        ["Rule", t.exit_rule === "EOD" ? "T5 day end" : t.exit_rule],
        ["Result", pts],
      ],
      sticky: true,
    });
  }
  if (open) out.push(levelBreakEntry(open));
  return out;
}

function openTrade(t: CoreOpen): OpenTrade {
  return {
    side: t.side,
    level: t.level,
    target: t.target,
    entry_time: web(t.entryTime),
    entry_price: t.entryPrice,
    rule: t.rule,
    take_profit: t.takeProfit,
  };
}
