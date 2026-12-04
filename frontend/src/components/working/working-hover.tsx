import type { CandleModel } from "@/components/candle-state";
import type { WorkingDay } from "@/lib/types";

import { resultOf } from "./working-trades";

/** The Working Strategy's day as the hover card reads it. */
export function workingCandleModel(day: WorkingDay): CandleModel {
  return {
    bars: day.bars,
    levels: day.levels.map((L) => L.price),
    band: day.params.band,
    skipped: day.skipped,
    trades: day.trades.map((t) => ({
      ...t,
      // Level Break (rule B4) has no close-based stop: only the T3 stop loss (hard_stop), when it is on
      stop: t.rule === "B4" ? null : t.stop,
      takeProfitLabel:
        t.rule === "B4" ? "Target (T1)" : t.take_profit !== t.target ? "Take-profit (X5)" : "Target (X1)",
      stopLabel: "Stop, on close (X2)",
      hardStopLabel: t.rule === "B4" ? "Stop loss, on touch (T3)" : "Max loss, on touch (X6)",
      entryTag:
        t.rule === "B4" ? (t.flip ? "B4 back to level" : "B4") : t.rule === "E6" ? (t.flip ? "E6 flip" : "E6") : "E1",
      result: resultOf(t),
      won: t.outcome === "target",
    })),
  };
}
