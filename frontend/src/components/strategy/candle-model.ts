import type { CandleModel } from "@/components/candle-state";
import { OUTCOME_LABEL } from "@/lib/format";
import type { DayDetail, Trade } from "@/lib/types";

const TONE = {
  target: "border-up/40 bg-up/10 text-up",
  failed: "border-down/40 bg-down/10 text-down",
  eod: "border-eod/40 bg-eod/10 text-eod",
} as const;

/** The replay engine's rule IDs: X1 right, X2 wrong, X3 end of day; X6 quick exit, X7/X10 close exits, X9 booked at
 * the close, X11 wick stop. */
function result(t: Trade) {
  if (t.exit_rule === "X6") return { label: "Quick exit", rule: "X6", className: TONE.failed };
  if (t.exit_rule === "X11") return { label: "Wick stop", rule: "X11", className: TONE.failed };
  if (t.exit_rule === "X12") return { label: "Max loss", rule: "X12", className: TONE.failed };
  const rule = t.exit_rule && ["X7", "X9", "X10"].includes(t.exit_rule) ? t.exit_rule : { target: "X1", failed: "X2", eod: "X3" }[t.outcome];
  return { label: OUTCOME_LABEL[t.outcome], rule, className: TONE[t.outcome] };
}

/** A replay day (any rule set) as the hover card reads it. */
export function replayCandleModel(detail: DayDetail): CandleModel {
  return {
    bars: detail.bars,
    levels: detail.levels,
    band: detail.rules.trigger,
    skipped: detail.skipped,
    trades: detail.trades.map((t) => {
      const tp = t.take_profit ?? t.target;
      return {
        side: t.side,
        entry_time: t.entry_time,
        entry_price: t.entry_price,
        exit_time: t.exit_time,
        exit_price: t.exit_price,
        points: t.points,
        minutes: t.minutes,
        level: t.level,
        take_profit: tp,
        takeProfitLabel: tp !== t.target ? "Take-profit (X5)" : "Target (X1)",
        // a grid entry is wrong on a close back across its level; R4 and E10 bets have their own lines
        stop: t.rule === "E1" ? t.level : null,
        stopLabel: "Wrong on a close across (X2)",
        hard_stop: null,
        entryTag: t.rule,
        result: result(t),
        won: t.outcome === "target",
      };
    }),
  };
}
