/**
 * Resistance / support at the 15-point lines (rules R1-R5, rule set v3).
 * Line-for-line port of backend/app/ml/zones.py; keep the two in sync (tests/parity.test.ts checks).
 */
import type { ZoneEnd, ZoneKind } from "./types";

export const GRID = 50;
export const TRIGGER = 15;
const REJECTION = 5; // R1: the next candle must close this far beyond the occurrence's extreme
const MAX_PIERCE = 20; // R1: the extreme may go at most this far past the line to belong to its range
const FIRST_CANDLE = 2; // R1: skip the opening combo candles

export type Occurrence = { i: number; price: number; n: number };

export class Zone {
  occurrences: Occurrence[] = [];
  armed = true; // price is back fully on its side of the line since the last occurrence
  end: ZoneEnd = "open";
  endI: number | null = null;

  constructor(
    readonly kind: ZoneKind,
    readonly level: number,
    readonly line: number, // the level's +15 (resistance) or -15 (support) line
  ) {}

  get res() {
    return this.kind === "resistance";
  }

  /** The extreme: highest occurrence high (resistance) / lowest low (support). */
  get edge() {
    const prices = this.occurrences.map((o) => o.price);
    return this.res ? Math.max(...prices) : Math.min(...prices);
  }

  get top() {
    return this.res ? this.edge : this.line;
  }

  get bottom() {
    return this.res ? this.line : this.edge;
  }

  get confirmed() {
    return this.occurrences.length >= 2;
  }

  piercedBy(high: number, low: number) {
    return this.res ? high >= this.line : low <= this.line;
  }

  brokenBy(close: number) {
    return this.res ? close > this.edge : close < this.edge;
  }

  backOnSide(high: number, low: number) {
    return this.res ? high < this.line : low > this.line;
  }

  /** R3: the zone overlaps the path from an entry to its target. */
  blocks(entry: number, target: number) {
    const lo = Math.min(entry, target);
    const hi = Math.max(entry, target);
    return this.bottom <= hi && this.top >= lo;
  }
}

export type Third = { zone: Zone; i: number };

/** Feeds candles one by one and keeps one side's zones, keyed by grid line. */
export class ZoneTracker {
  readonly active = new Map<number, Zone>();
  readonly closed: Zone[] = [];

  constructor(
    readonly kind: ZoneKind,
    private readonly anchor: number,
    private readonly h: number[],
    private readonly lo: number[],
    private readonly c: number[],
  ) {}

  get res() {
    return this.kind === "resistance";
  }

  private zone(k: number) {
    let z = this.active.get(k);
    if (z === undefined) {
      const level = this.anchor + k * GRID;
      const line = this.res ? level + TRIGGER : level - TRIGGER;
      z = new Zone(this.kind, level, line);
      this.active.set(k, z);
    }
    return z;
  }

  /** The line the extreme went past: highest +15 line below a high / lowest -15 line above a low. */
  private lineK(extreme: number) {
    if (this.res) return Math.floor((extreme - TRIGGER - this.anchor) / GRID);
    return Math.ceil((extreme + TRIGGER - this.anchor) / GRID);
  }

  private endZone(k: number, z: Zone, end: ZoneEnd, i: number) {
    z.end = end;
    z.endI = i;
    this.active.delete(k);
    if (z.confirmed) this.closed.push(z);
  }

  /** Process candle i (i >= FIRST_CANDLE + 1). Returns the 3rd occurrence (R4) if candle i is one. */
  step(i: number): Third | null {
    const { h, lo, c } = this;
    let third: Third | null = null;

    for (const [k, z] of [...this.active.entries()]) {
      if (z.occurrences.length > 0 && z.brokenBy(c[i])) {
        this.endZone(k, z, "broken", i); // R5
      } else if (z.confirmed && z.armed && z.piercedBy(h[i], lo[i])) {
        z.occurrences.push({ i, price: this.res ? h[i] : lo[i], n: 3 }); // R4
        this.endZone(k, z, "third", i);
        third = third ?? { zone: z, i };
      }
    }

    // R1/R2: was candle p = i-1 an occurrence (pushed past a line, then rejected by candle i)?
    const p = i - 1;
    if (p >= FIRST_CANDLE) {
      const extreme = this.res ? h[p] : lo[p];
      const pushed = this.res ? h[p] >= h[p - 1] : lo[p] <= lo[p - 1];
      const rejected = this.res ? c[i] < extreme - REJECTION : c[i] > extreme + REJECTION;
      const k = this.lineK(extreme);
      const line = this.anchor + k * GRID + (this.res ? TRIGGER : -TRIGGER);
      const near = Math.abs(extreme - line) <= MAX_PIERCE;
      if (pushed && rejected && near) {
        const z = this.zone(k);
        if (z.armed && z.occurrences.length < 2 && !(third && third.zone === z)) {
          z.occurrences.push({ i: p, price: extreme, n: z.occurrences.length + 1 });
          z.armed = false;
        }
      }
    }

    for (const z of this.active.values()) {
      if (!z.armed && z.backOnSide(h[i], lo[i])) z.armed = true;
    }
    return third;
  }

  /** R3: a line with 2 occurrences whose zone lies on the path to the target. */
  blocking(entry: number, target: number): Zone | null {
    for (const z of this.active.values()) if (z.confirmed && z.blocks(entry, target)) return z;
    return null;
  }

  /** All zones that reached a 2nd occurrence today, in order of their 1st occurrence. */
  finish(lastI: number): Zone[] {
    for (const z of this.active.values()) z.endI = lastI;
    const zones = [...this.closed, ...[...this.active.values()].filter((z) => z.confirmed)];
    return zones.sort((a, b) => a.occurrences[0].i - b.occurrences[0].i);
  }
}
