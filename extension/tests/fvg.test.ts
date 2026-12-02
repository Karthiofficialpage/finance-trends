import { describe, expect, it } from "vitest";
import { fairValueGaps } from "@trend/core/fvg";
import type { Bar } from "@trend/core/types";

const bars = (rows: [number, number, number, number][]): Bar[] =>
  rows.map(([open, high, low, close], i) => ({ time: 1000 + i * 60, open, high, low, close }));

describe("fair value gap boxes (E5)", () => {
  // 09:15 high 95, 09:17 low 99: a bullish gap 95-99, filled when 09:20 trades down to 94
  const day = bars([
    [93, 95, 90, 92],
    [92, 100, 91, 99],
    [99, 104, 99, 103],
    [103, 104, 102, 103.5],
    [103.5, 107, 103, 106],
    [106, 106, 94, 95],
  ]);

  it("finds the gap, its edges and the candle that fills it", () => {
    const [g, ...rest] = fairValueGaps(day);
    expect(rest).toHaveLength(0);
    expect(g).toMatchObject({ side: "up", bottom: 95, top: 99, i: 2, start: 1000, end: 1300, filled: true, used: false });
  });

  it("marks the gap an E5 entry used: same direction, entry candle or up to 2 before", () => {
    expect(fairValueGaps(day, [{ time: 1240, side: "up" }])[0].used).toBe(true); // 09:19, 2 candles later
    expect(fairValueGaps(day, [{ time: 1240, side: "down" }])[0].used).toBe(false);
    expect(fairValueGaps(day, [{ time: 1300, side: "up" }])[0].used).toBe(false); // 3 candles later: too old
  });

  it("runs an unfilled gap to the last candle", () => {
    const g = fairValueGaps(day.slice(0, 5))[0];
    expect(g).toMatchObject({ filled: false, end: 1240 });
  });
});
