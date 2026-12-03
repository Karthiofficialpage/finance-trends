/**
 * "Send this day to the Trend app" (popup button): the closed NIFTY 1-minute candles of the session
 * the chart is showing go to the Trend app on this computer, so its replay uses exactly the candles
 * this chart shows (Yahoo's differ a little). Nothing is sent unless the user clicks.
 */
import { istDate, pickSession } from "@trend/core/session";
import type { Bar } from "@trend/core/types";

/** TradingView's NSE NIFTY 50 index (not futures such as NIFTY1!). */
export const isNifty = (symbol: string) => /^(?:[A-Z_]+:)?NIFTY$/i.test(symbol.trim());

export type DayCandles = { ok: true; date: string; bars: Bar[] } | { ok: false; message: string };

/**
 * The closed candles of the session the strategy is drawn for (the chart's last day, 09:15-15:29).
 * @param lastClosed  whether the chart's last candle is complete (false while it is still forming)
 */
export function dayCandles(symbol: string, resolution: string, bars: Bar[], lastClosed: boolean): DayCandles {
  if (!isNifty(symbol)) return { ok: false, message: `Only NSE:NIFTY is sent, this chart is ${symbol || "unknown"}` };
  if (resolution !== "1") return { ok: false, message: "Switch the chart to the 1-minute timeframe first" };
  const s = pickSession(bars, lastClosed);
  if (s.kind === "needs-history") return { ok: false, message: "The day's 09:15 candle isn't loaded yet, try again in a moment" };
  if (s.kind !== "ok" || s.bars.length === 0) return { ok: false, message: "No session with a 09:15 candle on this chart" };
  return {
    ok: true,
    date: istDate(s.bars[0].time),
    bars: s.bars.map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close })),
  };
}
