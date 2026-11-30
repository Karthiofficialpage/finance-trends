import { describe, expect, it } from "vitest";
import { istClock, pickSession } from "@trend/core/session";
import type { Bar } from "@trend/core/types";

// 2026-11-30 09:15 IST = 03:45 UTC
const OPEN = Date.UTC(2026, 10, 30, 3, 45) / 1000;
const bar = (t: number): Bar => ({ time: t, open: 1, high: 2, low: 0, close: 1 });
const minutes = (from: number, count: number) => Array.from({ length: count }, (_, i) => bar(from + i * 60));

describe("pickSession", () => {
  it("reads IST clock times", () => {
    expect(istClock(OPEN)).toBe("09:15");
  });

  it("drops the forming candle while the market is open", () => {
    const s = pickSession(minutes(OPEN, 10), false);
    expect(s.kind).toBe("ok");
    if (s.kind !== "ok") return;
    expect(s.bars).toHaveLength(9);
    expect(s.forming?.time).toBe(OPEN + 9 * 60);
    expect(s.final).toBe(false);
  });

  it("is final once the 15:29 candle has closed", () => {
    const s = pickSession(minutes(OPEN, 375), true);
    expect(s.kind === "ok" && s.final && s.bars.length === 375).toBe(true);
  });

  it("asks for more history when the day starts after 09:15", () => {
    expect(pickSession(minutes(OPEN + 3600, 30), false).kind).toBe("needs-history");
  });

  it("reports a missing 09:15 candle when the previous day is loaded", () => {
    const prev = minutes(OPEN - 86_400, 375);
    expect(pickSession([...prev, ...minutes(OPEN + 600, 5)], false).kind).toBe("no-open");
  });

  it("can evaluate an earlier loaded session", () => {
    const prev = minutes(OPEN - 86_400, 200); // ends early, but a later day exists
    const s = pickSession([...prev, ...minutes(OPEN, 5)], false, Math.floor((OPEN - 86_400 + 19_800) / 86_400));
    expect(s.kind === "ok" && s.final && s.bars.length === 200 && s.forming === null).toBe(true);
  });
});
