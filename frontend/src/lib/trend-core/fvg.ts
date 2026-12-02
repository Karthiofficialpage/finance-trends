/**
 * Fair value gap boxes for the charts (rule E5). Drawing only: the strategy itself uses
 * `fairValueGap` in strategy.ts, which this builds on, so the boxes and the rule always agree.
 */
import { FVG_LOOKBACK, fairValueGap } from "./strategy";
import type { Bar, Side } from "./types";

export type Gap = {
  side: Side; // up = bullish gap (price jumped up), down = bearish
  top: number;
  bottom: number;
  i: number; // index of the 3rd candle, the one that completes the gap
  start: number; // time of the 1st candle of the three
  end: number; // time of the candle that fills it, or of the last candle
  filled: boolean; // a later candle traded back through the whole gap
  used: boolean; // the gap that let an E5 entry through
};

/**
 * Every fair value gap of the day, in order. `entries` (E1 entries taken with E5 on) marks, for each
 * entry, the newest gap in its direction left by the entry candle or the FVG_LOOKBACK before it.
 */
export function fairValueGaps(bars: Bar[], entries: { time: number; side: Side }[] = []): Gap[] {
  const h = bars.map((b) => b.high);
  const lo = bars.map((b) => b.low);
  const gaps: Gap[] = [];
  for (let j = 2; j < bars.length; j++) {
    const side = fairValueGap(h, lo, j);
    if (side === null) continue;
    const top = side === "up" ? lo[j] : lo[j - 2];
    const bottom = side === "up" ? h[j - 2] : h[j];
    let k = j + 1;
    while (k < bars.length && (side === "up" ? lo[k] > bottom : h[k] < top)) k++;
    const filled = k < bars.length;
    gaps.push({ side, top, bottom, i: j, start: bars[j - 2].time, end: bars[filled ? k : bars.length - 1].time, filled, used: false });
  }
  const index = new Map(bars.map((b, i) => [b.time, i]));
  for (const e of entries) {
    const at = index.get(e.time);
    if (at === undefined) continue;
    for (let k = gaps.length - 1; k >= 0; k--) {
      const g = gaps[k];
      if (g.side === e.side && g.i <= at && g.i >= at - FVG_LOOKBACK) {
        g.used = true;
        break;
      }
    }
  }
  return gaps;
}
