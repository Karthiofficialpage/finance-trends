/**
 * Picks the session to evaluate out of whatever the chart has loaded.
 * NSE trades 09:15-15:29 IST (bar open times); IST is a fixed UTC+05:30.
 */
import type { Bar } from "./types";

const IST = 19_800;
export const OPEN_MIN = 9 * 60 + 15; // 09:15
export const LAST_MIN = 15 * 60 + 29; // 15:29, the last 1-minute candle

export const istDay = (t: number) => Math.floor((t + IST) / 86_400);
export const istMinute = (t: number) => Math.floor(((t + IST) % 86_400) / 60);
export const istClock = (t: number) => {
  const m = istMinute(t);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
export const istDate = (t: number) => new Date((t + IST) * 1000).toISOString().slice(0, 10);

export type Session =
  | { kind: "empty" }
  | { kind: "needs-history"; day: number } // the day's 09:15 candle isn't loaded yet
  | { kind: "no-open"; day: number; first: number } // loaded, but the day has no 09:15 candle
  | {
      kind: "ok";
      day: number;
      bars: Bar[]; // closed candles of the session, from 09:15
      final: boolean; // the 15:29 candle has closed: X3 applies to a trade still open
      forming: Bar | null; // the candle still being built, if any
    };

/**
 * @param bars        every candle the chart has, sorted by time
 * @param lastClosed  whether the chart's last candle is complete (false while the market is open)
 * @param day         IST day number to evaluate (default: the day of the last candle)
 */
export function pickSession(bars: Bar[], lastClosed: boolean, day?: number): Session {
  if (bars.length === 0) return { kind: "empty" };
  const d = day ?? istDay(bars[bars.length - 1].time);
  const inDay = bars.filter((b) => istDay(b.time) === d);
  if (inDay.length === 0) return { kind: "empty" };
  const earlierLoaded = istDay(bars[0].time) < d;
  const firstMin = istMinute(inDay[0].time);
  if (firstMin !== OPEN_MIN) {
    return earlierLoaded || firstMin < OPEN_MIN
      ? { kind: "no-open", day: d, first: inDay[0].time }
      : { kind: "needs-history", day: d };
  }
  const session = inDay.filter((b) => istMinute(b.time) <= LAST_MIN);
  const isChartLast = session[session.length - 1] === bars[bars.length - 1];
  const forming = isChartLast && !lastClosed ? session[session.length - 1] : null;
  const closed = forming ? session.slice(0, -1) : session;
  const laterLoaded = istDay(bars[bars.length - 1].time) > d; // a past session is over
  const final = closed.length > 0 && (laterLoaded || istMinute(closed[closed.length - 1].time) === LAST_MIN);
  return { kind: "ok", day: d, bars: closed, final, forming };
}
