/**
 * The TypeScript port must reproduce the Python strategy exactly.
 * Fixtures come from `uv run python -m scripts.export_parity_fixture` (in backend/):
 *   parity.synthetic.json  committed, generated candles
 *   parity.real.json       optional, real NIFTY days (`--real N`), git-ignored
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RULESETS, runDay } from "../src/core/strategy";
import type { Bar } from "../src/core/types";

type Fixture = { days: { day: string; bars: number[][]; results: Record<string, unknown> }[] };

const dir = join(__dirname, "fixtures");
const files = ["parity.synthetic.json", "parity.real.json"].filter((f) => existsSync(join(dir, f)));

const toBars = (rows: number[][]): Bar[] =>
  rows.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));

describe.each(files)("%s", (file) => {
  const fx: Fixture = JSON.parse(readFileSync(join(dir, file), "utf8"));

  it.each(Object.keys(RULESETS))("rule set %s matches Python on every day", (rs) => {
    let compared = 0;
    for (const d of fx.days) {
      const res = runDay(toBars(d.bars), RULESETS[rs]);
      const got = res && {
        combo: res.combo,
        anchor: res.anchor,
        anchorSource: res.anchorSource,
        trades: res.trades,
        skipped: res.skipped,
        zones: res.zones,
      };
      expect(got, `${d.day} ${rs}`).toEqual(d.results[rs]);
      compared++;
    }
    expect(compared).toBe(fx.days.length);
  });
});

describe("live sessions", () => {
  it("keeps a trade open instead of closing it at the last candle", () => {
    // anchor 90 (red -> green); a red close at 74 crosses 75 -> DOWN at level 90, target 40
    const t0 = 1_800_000_000;
    const rows = [
      [100, 101, 90, 92],
      [92, 95, 91, 94],
      [80, 80, 73, 74],
      [74, 76, 70, 72],
    ];
    const bars = rows.map(([open, high, low, close], i) => ({ time: t0 + i * 60, open, high, low, close }));
    const live = runDay(bars, RULESETS.v1, false);
    expect(live?.trades).toEqual([]);
    expect(live?.open).toMatchObject({ side: "down", level: 90, target: 40, entryPrice: 74 });
    const final = runDay(bars, RULESETS.v1, true);
    expect(final?.open).toBeNull();
    expect(final?.trades[0]).toMatchObject({ outcome: "eod", exitPrice: 72 });
  });
});
