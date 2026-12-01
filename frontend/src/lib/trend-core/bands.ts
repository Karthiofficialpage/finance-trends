/**
 * 3rd near-touch inside a 50-point band (rules B1-B3, rule set v4).
 * Line-for-line port of backend/app/ml/bands.py; keep the two in sync (tests/parity.test.ts checks).
 *
 * B1  Band: price stays strictly between two neighbouring grid levels L and U = L + 50: no wick reaches
 *     either level. A candle whose range reaches L or U (or leaves the band) resets the count.
 * B2  Near-touch: a low within NEAR pts above L (support) or a high within NEAR pts below U (resistance).
 *     Back-to-back candles in that strip are one near-touch; price must pull back more than NEAR pts
 *     from the level before the next one counts. The first candle of a band is never a near-touch.
 * B3  3rd near-touch: bet at that candle's close, BUY at support (target U, wrong if a candle closes
 *     below L) or SELL at resistance (target L, wrong if a candle closes above U). The count starts over.
 */
import { GRID } from "./zones";

/** B2: how close a wick must get to the level to count as a near-touch. */
export const NEAR = 10;

export type BandSide = "support" | "resistance";
export type BandBet = { side: BandSide; lower: number; upper: number };

class Count {
  n = 0;
  armed = false; // price has pulled back more than NEAR from the level since the last near-touch

  /** Feed one candle; true on the 3rd near-touch (the count then starts over). */
  step(near: boolean): boolean {
    if (!near) {
      this.armed = true;
      return false;
    }
    if (!this.armed) return false;
    this.armed = false;
    this.n += 1;
    if (this.n < 3) return false;
    this.n = 0;
    return true;
  }
}

/** Feeds candles one by one and keeps the counts of the band price is in. */
export class BandTracker {
  private k: number | null = null; // band index: L = anchor + k * GRID
  private sup = new Count();
  private res = new Count();

  constructor(
    private readonly anchor: number,
    private readonly near: number = NEAR,
  ) {}

  step(high: number, low: number): BandBet[] {
    const k = Math.floor((low - this.anchor) / GRID);
    const lower = this.anchor + k * GRID;
    const upper = lower + GRID;
    if (!(lower < low && high < upper)) {
      // B1: a wick reached a level
      this.k = null;
      return [];
    }
    if (k !== this.k) {
      // entered a new band: counts start from zero
      this.k = k;
      this.sup = new Count();
      this.res = new Count();
    }
    const bets: BandBet[] = [];
    if (this.sup.step(low <= lower + this.near)) bets.push({ side: "support", lower, upper }); // B2/B3
    if (this.res.step(high >= upper - this.near)) bets.push({ side: "resistance", lower, upper });
    return bets;
  }
}
