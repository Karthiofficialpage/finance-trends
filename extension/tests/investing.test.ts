import { describe, expect, it } from "vitest";

import { CandleStore, intervalOf, istDay, istTime, parseCandleUrl, parseCandles } from "../src/investing/capture";

const BASE = "https://endpoints.investing.com/pd-instruments/v1/instruments/17940/charts/candles";

describe("parseCandleUrl", () => {
  it("reads the instrument and timeframe of the chart's candle pages", () => {
    expect(parseCandleUrl(`${BASE}/pt5m?limit=160&extended_hours=true`)).toEqual({ instrument: "17940", interval: "5m" });
    expect(parseCandleUrl(`${BASE}/pt5m?limit=5000&cursor=eyJoYXNo`)).toEqual({ instrument: "17940", interval: "5m" });
    expect(parseCandleUrl(`${BASE}/pt1m?limit=160`)?.interval).toBe("1m");
    expect(parseCandleUrl(`${BASE}/p1d?limit=160`)?.interval).toBe("1D");
    expect(parseCandleUrl(`${BASE}/pt1h`)?.interval).toBe("1h");
  });

  it("ignores everything else", () => {
    expect(parseCandleUrl("https://endpoints.investing.com/pd-instruments/v1/instruments/17940?domain_id=1")).toBeNull();
    expect(parseCandleUrl("https://endpoints.investing.com/pd-instruments/v1/instruments/17940/charts/events/p1d?from=x")).toBeNull();
    expect(parseCandleUrl("https://www.investing.com/indices/s-p-cnx-nifty-chart")).toBeNull();
    expect(intervalOf("weird")).toBeNull();
  });
});

describe("parseCandles", () => {
  it("parses Investing.com's candle page (UTC ISO times)", () => {
    const body = {
      candles: [
        { t: "2026-11-25T03:45:00Z", o: 25711.85, h: 25725.6, l: 25652.15, c: 25652.15, v: 16047566 },
        { t: "2026-11-25T03:50:00Z", o: 25654, h: 25703.55, l: 25635.8, c: 25703.55, v: 16580731 },
      ],
    };
    const out = parseCandles(body);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ time: Date.UTC(2026, 10, 25, 3, 45) / 1000, open: 25711.85, high: 25725.6, low: 25652.15, close: 25652.15, volume: 16047566 });
    // 03:45 UTC is the 09:15 IST open
    expect(istDay(out[0].time)).toBe("2026-11-25");
    expect(istTime(out[0].time)).toBe("09:15");
  });

  it("tolerates other shapes and skips broken rows", () => {
    expect(parseCandles([[1_700_000_000_000, 1, 2, 0.5, 1.5, 10]])[0]).toMatchObject({ time: 1_700_000_000, close: 1.5, volume: 10 });
    expect(parseCandles({ data: [{ time: 1_700_000_000, open: 1, high: 2, low: 0, close: 1 }] })[0].volume).toBe(0);
    expect(parseCandles({ candles: [{ t: "nope", o: 1, h: 1, l: 1, c: 1 }, null, 5] })).toEqual([]);
    expect(parseCandles({ error: "nope" })).toEqual([]);
  });
});

describe("CandleStore", () => {
  it("merges pages by time, newest copy winning, per instrument and timeframe", () => {
    const s = new CandleStore();
    const k5 = { instrument: "17940", interval: "5m" };
    const c = (time: number, close: number) => ({ time, open: 1, high: 2, low: 0, close, volume: 0 });
    expect(s.add(k5, [c(300, 1), c(600, 1)])).toBe(2);
    expect(s.add(k5, [c(0, 1), c(300, 9)])).toBe(1); // an older page, overlapping one candle
    expect(s.add({ instrument: "17940", interval: "1m" }, [c(60, 1)])).toBe(1);
    expect(s.candles(k5).map((x) => [x.time, x.close])).toEqual([
      [0, 1],
      [300, 9],
      [600, 1],
    ]);
    const sums = s.summaries();
    expect(sums.map((x) => `${x.name} ${x.interval} ${x.count}`)).toEqual(["Nifty 50 1m 1", "Nifty 50 5m 3"]);
    expect(sums[1]).toMatchObject({ first: 0, last: 600 });
  });
});
