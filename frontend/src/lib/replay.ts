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
import type { Bar, DayDetail, Skip, Trade, Zone } from "./types";

const IST = 19_800;

export type OpenTrade = {
  side: "up" | "down";
  level: number;
  target: number;
  entry_time: number;
  entry_price: number;
  rule: string;
};

export type ReplayFrame = {
  /** what the chart and tables show: only what was known after `count` candles */
  detail: DayDetail;
  open: OpenTrade | null;
  /** every alert known at this point (web times); the tracker decides which are new */
  alerts: Alert[];
  /** IST wall-clock time of the last closed candle */
  clock: number | null;
  done: boolean;
};

export const canReplay = (ruleset: string) => ruleset in RULESETS;

const toCore = (b: Bar): CoreBar => ({ ...b, time: b.time - IST });
const web = (t: number) => t + IST;

/** The day after `count` closed candles (2 = right after 09:16). */
export function replayFrame(full: DayDetail, count: number, filter: AlertFilter): ReplayFrame {
  const rs = RULESETS[full.ruleset];
  const n = Math.max(0, Math.min(count, full.bars.length));
  const bars = full.bars.slice(0, n);
  const done = n === full.bars.length;
  const core = bars.map(toCore);
  const r = rs && n >= 2 ? runDay(core, rs, done, full.tolerance, full.rules.target_tolerance, full.rules.opening_watch, full.rules.fair_value_gap, full.rules.fail_wait, {
          trend: full.rules.trend,
          entryMin: full.rules.entry_min,
          entryMax: full.rules.entry_max,
          maxTrades: full.rules.max_trades,
          confirm: parseConfirm(full.rules.confirm),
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

  return {
    detail: {
      ...full,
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
    alerts,
    clock: bars.length ? bars[bars.length - 1].time : null,
    done,
  };
}

function openTrade(t: CoreOpen): OpenTrade {
  return {
    side: t.side,
    level: t.level,
    target: t.target,
    entry_time: web(t.entryTime),
    entry_price: t.entryPrice,
    rule: t.rule,
  };
}
