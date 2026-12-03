import { describe, expect, it } from "vitest";
import type { Bar } from "@trend/core/types";
import { dayCandles, isNifty } from "../src/page/upload";

const IST = 19_800;
const at = (hhmm: string, day = "2026-11-02") => Date.parse(`${day}T${hhmm}:00Z`) / 1000 - IST;
const bar = (hhmm: string, px: number, day?: string): Bar => ({ time: at(hhmm, day), open: px, high: px + 2, low: px - 2, close: px + 1 });

describe("send this day to the Trend app", () => {
  it("only sends the NSE NIFTY index", () => {
    expect(isNifty("NSE:NIFTY")).toBe(true);
    expect(isNifty("NIFTY")).toBe(true);
    expect(isNifty("NSE:NIFTY1!")).toBe(false);
    expect(isNifty("NSE:BANKNIFTY")).toBe(false);
    expect(dayCandles("NSE:BANKNIFTY", "1", [bar("09:15", 1)], true)).toMatchObject({ ok: false });
  });

  it("needs the 1-minute chart", () => {
    expect(dayCandles("NSE:NIFTY", "5", [bar("09:15", 1)], true)).toMatchObject({ ok: false });
  });

  it("sends the shown day's closed session candles only", () => {
    const bars = [bar("15:29", 9, "2026-10-30"), bar("09:15", 100), bar("09:16", 101), bar("09:17", 102)];
    const r = dayCandles("NSE:NIFTY", "1", bars, false); // 09:17 is still forming; 30 Oct is another day
    expect(r).toMatchObject({ ok: true, date: "2026-11-02" });
    expect(r.ok && r.bars.map((b) => b.open)).toEqual([100, 101]);
  });

  it("asks to wait while the day's 09:15 candle is not loaded", () => {
    expect(dayCandles("NSE:NIFTY", "1", [bar("10:00", 1)], true)).toMatchObject({ ok: false });
  });
});
