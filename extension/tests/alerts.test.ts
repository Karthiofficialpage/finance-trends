/**
 * Replays sessions candle by candle, as the live chart sees them, and checks the alerts:
 * the start line right after 09:16, every entry and exit exactly once, at the candle it happened.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AlertTracker, collectAlerts, nextTriggers, type Alert } from "@trend/core/alerts";
import { NO_FILTERS, RULESETS, runDay } from "@trend/core/strategy";
import type { Bar } from "@trend/core/types";

type Fixture = { days: { day: string; bars: number[][] }[] };
const dir = join(__dirname, "fixtures");
const load = (f: string): Fixture => JSON.parse(readFileSync(join(dir, f), "utf8"));
const toBars = (rows: number[][]): Bar[] => rows.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));

/** Feeds a session one closed candle at a time; returns every alert with the candle it fired on. */
function replay(bars: Bar[], rs: string, filter = { start: true, skips: true, zones: true }) {
  const tracker = new AlertTracker();
  const fired: { at: number; alert: Alert }[] = [];
  // the chart is opened before 09:15: the first evaluation has no candles yet
  tracker.update(`x|${rs}`, [], null, true);
  for (let n = 2; n <= bars.length; n++) {
    const closed = bars.slice(0, n);
    const final = n === bars.length;
    const r = runDay(closed, RULESETS[rs], final);
    const doji = r === null;
    const alerts = collectAlerts(
      r,
      {
        ruleset: RULESETS[rs],
        symbol: "NIFTY",
        lastClose: closed[n - 1].close,
        lastClosedTime: closed[n - 1].time,
        openingTime: closed[1].time,
        doji,
        barTimes: closed.map((b) => b.time),
      },
      filter,
    );
    for (const a of tracker.update(`x|${rs}`, alerts, closed[n - 1].time, true)) fired.push({ at: closed[n - 1].time, alert: a });
  }
  return fired;
}

const fixture = existsSync(join(dir, "parity.real.json")) ? "parity.real.json" : "parity.synthetic.json";

describe(`live replay (${fixture})`, () => {
  const days = load(fixture).days.slice(0, 60);

  it.each(Object.keys(RULESETS))("%s: one alert per event, on the candle it happens", (rs) => {
    let checked = 0;
    for (const d of days) {
      const bars = toBars(d.bars);
      const fired = replay(bars, rs);
      const ids = fired.map((f) => f.alert.id);
      expect(new Set(ids).size, `${d.day}: duplicate alert`).toBe(ids.length);
      for (const f of fired) {
        expect(f.at, `${d.day} ${f.alert.id} fired late`).toBe(f.alert.time);
      }

      const final = runDay(bars, RULESETS[rs], true);
      if (!final) {
        expect(ids).toEqual(["no-trade"]);
        continue;
      }
      expect(fired[0].alert.id).toBe("start");
      expect(fired[0].at).toBe(bars[1].time); // right after the 09:16 candle closes
      for (const t of final.trades) {
        expect(ids).toContain(`entry:${t.rule}:${t.entryTime}`);
        expect(ids).toContain(`exit:${t.rule}:${t.entryTime}`);
      }
      const entries = ids.filter((i) => i.startsWith("entry:")).length;
      expect(entries).toBe(final.trades.length);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  }, 30_000); // replays 60 real days minute by minute: slow when the test files run in parallel
});

describe("default alerts", () => {
  it("are only order entries and exits", () => {
    const days = load(fixture).days.slice(0, 10);
    for (const d of days) {
      const fired = replay(toBars(d.bars), "v3", { start: false, zones: false, skips: false });
      for (const f of fired) {
        expect(["entry", "exit"]).toContain(f.alert.kind);
        expect(f.alert.order?.action).toMatch(/^(BUY|SELL)$/);
      }
    }
  });

  it("say what to do: BUY to enter long, SELL to exit it", () => {
    const fired = replay(toBars(load(fixture).days[0].bars), "v2", { start: false, zones: false, skips: false });
    for (const { alert: a } of fired) {
      const o = a.order!;
      const expected = o.intent === "enter" ? (o.position === "long" ? "BUY" : "SELL") : o.position === "long" ? "SELL" : "BUY";
      expect(o.action).toBe(expected);
      expect(a.title.startsWith(expected)).toBe(true);
      expect(o.reward).toBeGreaterThan(0);
      expect(o.risk).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("AlertTracker", () => {
  const a = (id: string, time: number, kind: Alert["kind"] = "entry"): Alert => ({
    id,
    kind,
    time,
    tone: "neutral",
    title: id,
    summary: id,
    details: [],
    sticky: false,
  });

  it("does not replay the morning when a chart is opened mid-session", () => {
    const t = new AlertTracker();
    const alerts = [a("start", 100, "start"), a("entry:E1:200", 200), a("exit:E1:200", 260, "exit"), a("entry:E1:400", 400)];
    const first = t.update("k", alerts, 460, true);
    expect(first.map((x) => x.id)).toEqual(["entry:E1:400"]); // only the still-open trade
    expect(first[0].catchUp).toBe(true);
    expect(t.update("k", alerts, 520, true)).toEqual([]);
    expect(t.update("k", [...alerts, a("exit:E1:400", 520, "exit")], 520, true).map((x) => x.id)).toEqual(["exit:E1:400"]);
  });

  it("stays quiet for a closed market and starts over on a new rule set", () => {
    const t = new AlertTracker();
    expect(t.update("v2", [a("entry:E1:200", 200)], 200, false)).toEqual([]);
    expect(t.update("v3", [a("entry:E1:200", 200)], 200, true).map((x) => x.id)).toEqual(["entry:E1:200"]);
  });
});

describe("nextTriggers", () => {
  it("names the 15-pt lines around the price", () => {
    // start line 1000: levels 950, 1000, 1050; price 1010 -> UP above 1015, DOWN below 985
    const n = nextTriggers(1000, 1010, RULESETS.v2);
    expect(n.up).toBe("green close 1,015.00 – 1,020.00 (level 1,000.00)");
    expect(n.down).toBe("red close 985.00 – 980.00 (level 1,000.00)");
    expect(nextTriggers(1000, 1030, RULESETS.v1).up).toBe("green close 1,065.00 or higher (level 1,050.00)");
  });
});

describe("E10 signal alert", () => {
  it("announces a pending signal once, then the entry on the next candle", () => {
    const t0 = 1_800_000_000;
    const rows = [
      [100, 101, 90, 92],
      [92, 95, 91, 94],
      [80, 80, 73, 74],
      [74, 78, 73, 77],
    ];
    const bars = rows.map(([open, high, low, close], i) => ({ time: t0 + i * 60, open, high, low, close }));
    const ctx = (n: number) => ({
      ruleset: RULESETS.v1,
      symbol: "NIFTY",
      lastClose: bars[n - 1].close,
      lastClosedTime: bars[n - 1].time,
      openingTime: bars[1].time,
      doji: false,
    });
    const run = (n: number) =>
      runDay(bars.slice(0, n), RULESETS.v1, false, true, 2, 0, false, false, { ...NO_FILTERS, confirm: "follow" });
    const filter = { start: false, zones: false, skips: false };
    const first = collectAlerts(run(3), ctx(3), filter);
    expect(first.map((a) => a.kind)).toEqual(["signal"]);
    expect(first[0].title).toBe("▼ DOWN signal · wait for the next candle");
    const second = collectAlerts(run(4), ctx(4), filter);
    expect(second.map((a) => a.kind)).toEqual(["entry"]);
    expect(second[0].order).toMatchObject({ action: "BUY", rule: "E10", target: 88, stop: 40 }); // X5 2: the take-profit limit
  });
});
