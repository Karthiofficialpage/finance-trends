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
      takeProfitLabel: t.take_profit !== t.target ? "Take-profit (X5)" : "Target (X1)",
      stopLabel: "Stop, on close (X2)",
      hardStopLabel: "Max loss, on touch (X6)",
      entryTag: t.rule === "E6" ? (t.flip ? "E6 flip" : "E6") : "E1",
      result: resultOf(t),
      won: t.outcome === "target",
    })),
  };
}
