/**
 * The TypeScript port must reproduce the Python strategy exactly.
 * Fixtures come from `uv run python -m scripts.export_parity_fixture` (in backend/):
 *   parity.synthetic.json  committed, generated candles
 *   parity.real.json       optional, real NIFTY days (`--real N`), git-ignored
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type EntryFilters, NO_FILTERS, RULESETS, runDay } from "@trend/core/strategy";
import type { Bar } from "@trend/core/types";

type Fixture = { days: { day: string; bars: number[][]; results: Record<string, unknown> }[] };

const dir = join(__dirname, "fixtures");
const files = ["parity.synthetic.json", "parity.real.json"].filter((f) => existsSync(join(dir, f)));

const toBars = (rows: number[][]): Bar[] =>
  rows.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));

describe.each(files)("%s", (file) => {
  const fx: Fixture = JSON.parse(readFileSync(join(dir, file), "utf8"));

  // X5 at the default 2 pts, switched off, and at 5 pts (fixture keys "v1", "v1/exact", "v1/near5"),
  // E4 opening watch of 30 min ("v1/watch30") and E5 fair value gap on ("v1/fvg"), E6 wait after a failure on ("v1/failwait")
  const cases = Object.keys(RULESETS).flatMap((rs) => [
    [rs, "X5 2", true, 2, 0, rs],
    [rs, "X5 off", false, 2, 0, `${rs}/exact`],
    [rs, "X5 5", true, 5, 0, `${rs}/near5`],
    [rs, "E4 30 min", true, 2, 30, `${rs}/watch30`, false],
    [rs, "E5 FVG", true, 2, 0, `${rs}/fvg`, true],
    [rs, "E6 wait", true, 2, 0, `${rs}/failwait`, false, true],
    [rs, "E7 trend", true, 2, 0, `${rs}/trend`, false, false, { ...NO_FILTERS, trend: true }],
    [rs, "E8 17-25", true, 2, 0, `${rs}/window`, false, false, { ...NO_FILTERS, entryMin: 17, entryMax: 25 }],
    [rs, "E9 max 2", true, 2, 0, `${rs}/max2`, false, false, { ...NO_FILTERS, maxTrades: 2 }],
    [rs, "E10 same", true, 2, 0, `${rs}/same`, false, false, { ...NO_FILTERS, confirm: "same" }],
    [rs, "E10 follow", true, 2, 0, `${rs}/follow`, false, false, { ...NO_FILTERS, confirm: "follow" }],
    [rs, "E10 follow + E4/E6/E9", true, 2, 30, `${rs}/follow30max2`, false, true, { ...NO_FILTERS, maxTrades: 2, confirm: "follow" }],
    [rs, "E11 re-arm", true, 2, 0, `${rs}/rearm`, false, false, { ...NO_FILTERS, rearm: true }],
    [rs, "E11 + E10 follow + E4", true, 2, 30, `${rs}/rearmfollow`, false, false, { ...NO_FILTERS, confirm: "follow", rearm: true }],
    [rs, "E8 17-25 + E10 same", true, 2, 0, `${rs}/windowsame`, false, false, { ...NO_FILTERS, entryMin: 17, entryMax: 25, confirm: "same" }],
    [rs, "X6 quick exit", true, 2, 0, `${rs}/quick`, false, false, { ...NO_FILTERS, quickExit: true }],
    [rs, "X6 + E10 follow + E6", true, 2, 0, `${rs}/quickfollow`, false, true, { ...NO_FILTERS, confirm: "follow", quickExit: true }],
    [rs, "X7 close in range (X5 25)", true, 25, 0, `${rs}/close25`, false, false, { ...NO_FILTERS, closeExit: true }],
    [rs, "X7 + E10 follow (X5 25)", true, 25, 0, `${rs}/close25follow`, false, false, { ...NO_FILTERS, confirm: "follow", closeExit: true }],
    [rs, "X5 25 + E10 follow", true, 25, 0, `${rs}/near25follow`, false, false, { ...NO_FILTERS, confirm: "follow" }],
    [rs, "X8 limit fill (X5 25)", true, 25, 0, `${rs}/limit25`, false, false, { ...NO_FILTERS, limitFill: true }],
    [rs, "X7 + X8 + E10 follow (X5 25)", true, 25, 0, `${rs}/closelimit25follow`, false, false, { ...NO_FILTERS, confirm: "follow", closeExit: true, limitFill: true }],
    [rs, "X9 book at close + E10 follow (X5 25)", true, 25, 0, `${rs}/book25follow`, false, false, { ...NO_FILTERS, confirm: "follow", closeBook: true }],
    [rs, "X10 body in target range", true, 2, 0, `${rs}/zone`, false, false, { ...NO_FILTERS, zoneClose: true }],
    [rs, "X11 wick stop", true, 2, 0, `${rs}/wick`, false, false, { ...NO_FILTERS, wickStop: true }],
    [rs, "X9 + X10 + X11 + E10 follow (X5 25)", true, 25, 0, `${rs}/zonebookwick25follow`, false, false, { ...NO_FILTERS, confirm: "follow", closeBook: true, zoneClose: true, wickStop: true }],
    [rs, "X12 max loss 15 + E6", true, 2, 0, `${rs}/maxloss15`, false, true, { ...NO_FILTERS, maxLoss: 15 }],
    [rs, "X12 10 + X9 + E10 follow (X5 25)", true, 25, 0, `${rs}/maxloss10book25follow`, false, false, { ...NO_FILTERS, confirm: "follow", closeBook: true, maxLoss: 10 }],
    [rs, "X12 12 + X8 + E10 follow (X5 25)", true, 25, 0, `${rs}/maxloss12limit25follow`, false, false, { ...NO_FILTERS, confirm: "follow", limitFill: true, maxLoss: 12 }],
  ]) as [string, string, boolean, number, number, string, boolean?, boolean?, EntryFilters?][];
  it.each(cases)("rule set %s (%s) matches Python on every day", (rs, _label, tolerance, nearMiss, watch, key, fvg, fw, filters) => {
    let compared = 0;
    for (const d of fx.days) {
      const res = runDay(toBars(d.bars), RULESETS[rs], true, tolerance, nearMiss, watch, fvg ?? false, fw ?? false, filters ?? NO_FILTERS);
      const got = res && {
        combo: res.combo,
        anchor: res.anchor,
        anchorSource: res.anchorSource,
        trades: res.trades,
        skipped: res.skipped,
        zones: res.zones,
      };
      expect(got, `${d.day} ${key}`).toEqual(d.results[key]);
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

describe("E10 live", () => {
  // anchor 90 (red -> green); the 09:17 red close at 74 crosses 75 -> DOWN signal on level 90
  const t0 = 1_800_000_000;
  const bars = (rows: number[][]) => rows.map(([open, high, low, close], i) => ({ time: t0 + i * 60, open, high, low, close }));
  const head = [
    [100, 101, 90, 92],
    [92, 95, 91, 94],
    [80, 80, 73, 74],
  ];

  it("reports the signal as pending until the next candle closes", () => {
    const live = runDay(bars(head), RULESETS.v1, false, true, 2, 0, false, false, { ...NO_FILTERS, confirm: "follow" });
    expect(live?.trades).toEqual([]);
    expect(live?.open).toBeNull();
    expect(live?.pending).toEqual({ side: "down", level: 90, time: t0 + 120, price: 74, mode: "follow" });
    const final = runDay(bars(head), RULESETS.v1, true, true, 2, 0, false, false, { ...NO_FILTERS, confirm: "follow" });
    expect(final?.pending).toBeNull();
  });

  it("follows a green next candle back to the broken level", () => {
    const live = runDay(bars([...head, [74, 78, 73, 77]]), RULESETS.v1, false, true, 2, 0, false, false, { ...NO_FILTERS, confirm: "follow" });
    expect(live?.pending).toBeNull();
    expect(live?.open).toMatchObject({ side: "up", level: 40, target: 90, entryPrice: 77, rule: "E10" });
  });
});
