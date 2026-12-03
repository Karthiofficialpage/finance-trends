/**
 * Opening-combo 50-point grid strategy. Line-for-line port of backend/app/ml/strategy.py
 * (rule IDs in comments match the rule book). tests/parity.test.ts runs both on the same candles.
 *
 * Differences, for live charts only (`final: false`): a trade still open at the last closed candle is
 * returned as `open` instead of being closed there (X3 only applies once the session ends), and the
 * start line is returned as soon as the two opening candles have closed.
 */
import type { Bar, Color, DayResult, OpenTrade, PendingSignal, RuleSet, Side, Skip, Trade, ZoneResult } from "./types";
import { istMinute } from "./session";
import { GRID, TRIGGER, type Zone, ZoneTracker } from "./zones";

export { GRID, TRIGGER };

/** X5 (optional, on by default): a wick this close to the target counts as a touch (default distance). */
export const TARGET_TOLERANCE = 2;
/** X5: the largest near-miss distance the API and UIs accept. */
export const MAX_TARGET_TOLERANCE = 25;
/** E4 (optional, on by default in the API and UIs): minutes after the open with no entries. */
export const OPENING_WATCH = 30;
/** E4: the longest watch the API and UIs accept. */
export const MAX_OPENING_WATCH = 180;
/** E5 (optional, off by default): the smallest fair value gap that counts, in points. */
export const FVG_MIN_GAP = 3;
/** E5: the gap may be left by the entry candle or up to this many candles before it. */
export const FVG_LOOKBACK = 2;

/** E8: the largest window bound the API and UIs accept. */
export const MAX_ENTRY_DISTANCE = 100;
/** E9: the largest daily limit the API and UIs accept. */
export const MAX_TRADES_PER_DAY = 20;
/** X12: the largest max-loss distance the API and UIs accept. */
export const MAX_LOSS = 100;
/** E12: no new entries from this time of day (minutes, IST): 15:00. Candles after it still show. */
export const ENTRY_CUTOFF = 15 * 60;

/** E10 next-candle confirmation: off, "same" (enter only if the next candle agrees) or "follow" (its way). */
export type ConfirmMode = "off" | "same" | "follow";
export const CONFIRM_MODES: readonly ConfirmMode[] = ["off", "same", "follow"];

/** The optional E7-E11 entry filters, all off by default (see `runDay`). */
export type EntryFilters = {
  trend: boolean; // E7: grid entries only in the direction of price vs the day's first open
  entryMin: number | null; // E8: entry window, pts past the level (null = no bound)
  entryMax: number | null;
  maxTrades: number; // E9: entries a day, 0 = no limit
  confirm?: ConfirmMode; // E10 (missing = off)
  rearm?: boolean; // E11: after a target, wait for price to touch the level again (missing = off)
  quickExit?: boolean; // X6: close if the candle after the entry closes against the trade (missing = off)
  closeExit?: boolean; // X7: a win needs a close at/past the X5 range; exit still at the low/high (missing = off)
  limitFill?: boolean; // X8: a win fills at the take-profit (limit order), not the low/high (missing = off)
  closeBook?: boolean; // X9: a win is booked at its candle's close; Wrong if behind the entry (missing = off)
  zoneClose?: boolean; // X10: a win also needs a close inside the target's ±15 range (missing = off)
  wickStop?: boolean; // X11: a wick reaching the wrong line exits at that candle's close (missing = off)
  maxLoss?: number; // X12: a resting stop order this many pts from the entry (missing or 0 = off)
};
export const NO_FILTERS: EntryFilters = {
  trend: false,
  entryMin: null,
  entryMax: null,
  maxTrades: 0,
  confirm: "off",
  rearm: false,
  quickExit: false,
  closeExit: false,
  limitFill: false,
  closeBook: false,
  zoneClose: false,
  wickStop: false,
  maxLoss: 0,
};

/** E5: the direction of the fair value gap the 3 candles j-2..j leave, if any. */
export function fairValueGap(h: number[], lo: number[], j: number): Side | null {
  if (j < 2) return null;
  if (lo[j] - h[j - 2] >= FVG_MIN_GAP) return "up";
  if (lo[j - 2] - h[j] >= FVG_MIN_GAP) return "down";
  return null;
}

const BASE_RULES = ["S1", "S2", "S3", "L1", "E1", "E3", "X1", "X2", "X3", "X4"] as const;
const ZONE_RULES = ["R1", "R2", "R3", "R4", "R5"] as const;

export const RULESETS: Record<string, RuleSet> = {
  v1: {
    id: "v1",
    name: "Original",
    description: "Any close 15+ points past a level is an entry.",
    ruleIds: BASE_RULES,
    maxTriggerDistance: null,
    zones: false,
  },
  v2: {
    id: "v2",
    name: "15-20 entry window",
    description: "Entry only when the close is 15 to 20 points past the level. Bigger closes are skipped.",
    ruleIds: [...BASE_RULES, "E2"],
    maxTriggerDistance: 20,
    zones: false,
  },
  v3: {
    id: "v3",
    name: "3rd resistance / support",
    description: "v2, plus zones from rejected candles: wait after the 2nd occurrence, bet the other way on the 3rd.",
    ruleIds: [...BASE_RULES, "E2", ...ZONE_RULES],
    maxTriggerDistance: 20,
    zones: true,
  },
};
export const DEFAULT_RULESET = "v1";

export function candleColor(open: number, close: number): Color {
  if (close > open) return "green";
  if (close < open) return "red";
  return "doji";
}

const title = (c: Color) => c[0].toUpperCase() + c.slice(1);

/** S2/S3: [combo, anchor price, description], or null when a doji makes the combo undefined. */
export function openingAnchor(c1: Bar, c2: Bar): [[Color, Color], number, string] | null {
  const combo: [Color, Color] = [candleColor(c1.open, c1.close), candleColor(c2.open, c2.close)];
  if (combo.includes("doji")) return null;
  const useLow = combo[1] === "green"; // R->G and G->G use the Low, G->R and R->R the High
  return [combo, useLow ? c1.low : c1.high, `${title(combo[0])} ${useLow ? "Low" : "High"}`];
}

/** Nearest grid level above the close whose (level - 15) line this close crossed downward. */
function downLevel(anchor: number, prevClose: number, close: number): number | null {
  const k = Math.ceil((close + TRIGGER - anchor) / GRID);
  const level = anchor + k * GRID;
  return close <= level - TRIGGER && level - TRIGGER < prevClose ? level : null;
}

/** Nearest grid level below the close whose (level + 15) line this close crossed upward. */
function upLevel(anchor: number, prevClose: number, close: number): number | null {
  const k = Math.floor((close - TRIGGER - anchor) / GRID);
  const level = anchor + k * GRID;
  return prevClose < level + TRIGGER && level + TRIGGER <= close ? level : null;
}

/** E1: the 15-point trigger, in the direction of the candle's color. */
function signal(anchor: number, o: number, prevClose: number, close: number): [Side, number] | null {
  const color = candleColor(o, close);
  if (color === "red") {
    const lvl = downLevel(anchor, prevClose, close);
    return lvl !== null ? ["down", lvl] : null;
  }
  if (color === "green") {
    const lvl = upLevel(anchor, prevClose, close);
    return lvl !== null ? ["up", lvl] : null;
  }
  return null;
}

/** The 50-point levels that cover the day's range (what the chart draws). */
export function levelsFor(bars: Bar[], anchor: number): number[] {
  const lo = Math.min(...bars.map((b) => b.low));
  const hi = Math.max(...bars.map((b) => b.high));
  const kLo = Math.floor((lo - TRIGGER - anchor) / GRID);
  const kHi = Math.ceil((hi + TRIGGER - anchor) / GRID);
  const out: number[] = [];
  for (let k = kLo; k <= kHi; k++) out.push(anchor + k * GRID);
  return out;
}

type Open = { side: Side; level: number; target: number; entryI: number; rule: Trade["rule"] };

/** X5: the edge of the near-miss range, `tol` pts before the target (X7/X8 take-profit). */
export const takeProfit = (side: Side, target: number, tol: number) => (side === "down" ? target + tol : target - tol);

/** The take-profit is beyond the entry price, so a win is a gain (X7/X8; tol 0 = the target). */
export function hasRoom(side: Side, entry: number, target: number, tol: number): boolean {
  const tp = takeProfit(side, target, tol);
  return side === "down" ? tp < entry : tp > entry;
}

/**
 * E10 follow: the next candle went against the signal, so bet its way, back to the broken level.
 * Wrong if a candle closes past the next 50-pt level the other way (UP: below level - 50, DOWN: above
 * level + 50). Null when the confirming candle already closed at the take-profit (X5) or beyond that line.
 */
function flip(pSide: Side, pLevel: number, i: number, c: number[], tol = 0): Open | null {
  const up = pSide === "down";
  const stop = up ? pLevel - GRID : pLevel + GRID;
  const side: Side = up ? "up" : "down";
  if (!hasRoom(side, c[i], pLevel, tol) || (up ? c[i] < stop : c[i] > stop)) return null;
  return { side, level: stop, target: pLevel, entryI: i, rule: "E10" };
}

const NUM = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (n: number) => NUM.format(n);
const fmtG = (n: number) => String(n); // Python's {:g} for the small integers used here

/** Apply the strategy to one session of 1-minute bars (sorted, starting with the 09:15 candle). */
export function runDay(
  bars: Bar[],
  ruleset: RuleSet = RULESETS[DEFAULT_RULESET],
  final = true,
  tolerance = true, // X5 near-miss target, works with every rule set
  nearMiss = TARGET_TOLERANCE, // X5 distance in points
  watch = 0, // E4 opening watch in minutes (0 here = off; the API and UIs default to OPENING_WATCH)
  fvg = false, // E5 fair value gap entry filter (off by default)
  failWait = false, // E6 wait after a failed trade (off by default)
  filters: EntryFilters = NO_FILTERS, // E7 trend with the day, E8 entry window, E9 daily limit (all off by default)
): DayResult | null {
  const rs = ruleset;
  const tol = tolerance ? nearMiss : 0;
  watch = Math.trunc(watch);
  // Live, the start line and levels are known once the 2 opening candles close (09:17);
  // signals start from the 3rd candle. A finished day needs 3 candles, as in the Python.
  if (bars.length < (final ? 3 : 2)) return null;
  const opening = openingAnchor(bars[0], bars[1]);
  if (opening === null) return null;
  const [combo, anchor, src] = opening;

  const times = bars.map((b) => b.time);
  const o = bars.map((b) => b.open);
  const h = bars.map((b) => b.high);
  const lo = bars.map((b) => b.low);
  const c = bars.map((b) => b.close);
  const n = bars.length;
  const trades: Trade[] = [];
  const skipped: Skip[] = [];
  let cur: Open | null = null;
  const trackers = rs.zones
    ? [new ZoneTracker("resistance", anchor, h, lo, c), new ZoneTracker("support", anchor, h, lo, c)]
    : [];
  const watchUntil = times[0] + watch * 60; // E4: entries from this candle on
  const watching = `during the opening watch (first ${fmtG(watch)} min)`;
  let retouch: [number, number] | null = null; // E6: (below, above) targets to touch after a failure
  const dayOpen = o[0]; // E7
  const maxTrades = Math.trunc(filters.maxTrades);
  let entered = 0; // E9: entries so far today
  const confirm = filters.confirm ?? "off"; // E10
  const rearm = filters.rearm ?? false; // E11
  const quickExit = filters.quickExit ?? false; // X6
  const closeExit = filters.closeExit ?? false; // X7
  const limitFill = filters.limitFill ?? false; // X8
  const closeBook = filters.closeBook ?? false; // X9
  const zoneClose = filters.zoneClose ?? false; // X10
  const wickStop = filters.wickStop ?? false; // X11
  const maxLoss = filters.maxLoss ?? 0; // X12
  const guard = closeExit || limitFill || zoneClose; // X7/X8/X10: skip entries with no room to win
  // off: only a close already at/past the target itself blocks (E10); X10 needs room to the ±15 range
  const room = Math.max(closeExit || limitFill ? tol : 0, zoneClose ? TRIGGER : 0);
  const spent = new Map<string, [Side, number, number]>(); // E11: won E1 trades' (side, level) -> exit candle
  let pending: [Side, number, number] | null = null; // E10: (side, level, trigger candle) to decide

  const closeTrade = (t: Open, j: number, px: number, outcome: Trade["outcome"], exitRule?: Trade["exitRule"]) => {
    trades.push({
      side: t.side,
      level: t.level,
      target: t.target,
      entryTime: times[t.entryI],
      entryPrice: c[t.entryI],
      exitTime: times[j],
      exitPrice: px,
      outcome,
      rule: t.rule,
      ...(exitRule ? { exitRule } : {}),
      takeProfit: takeProfit(t.side, t.target, room),
    });
  };
  const skip = (side: Side, level: number, i: number, rule: string, reason: string) =>
    skipped.push({ side, level, time: times[i], price: c[i], rule, reason });

  for (let i = 2; i < n; i++) {
    for (const [key, [sd, lv, j0]] of spent) {
      // E11: price is back at the level -> its line is live again
      if (j0 < i && (sd === "down" ? h[i] >= lv : lo[i] <= lv)) spent.delete(key);
    }
    if (retouch !== null && (lo[i] <= retouch[0] + tol || h[i] >= retouch[1] - tol)) retouch = null; // E6 released
    let exited = false;
    if (cur !== null) {
      const down = cur.side === "down";
      const tp = takeProfit(cur.side, cur.target, tol); // X5: the edge of the near-miss range
      // X7: the close, not the wick, must reach the take-profit
      let hit = closeExit ? (down ? c[i] <= tp : c[i] >= tp) : down ? lo[i] <= tp : h[i] >= tp;
      // X10: and the close must be inside the target's ±15 range (or beyond)
      if (zoneClose) hit = hit && (down ? c[i] <= cur.target + TRIGGER : c[i] >= cur.target - TRIGGER);
      const failed = cur.side === "down" ? c[i] > cur.level : c[i] < cur.level;
      const wicked = wickStop && (down ? h[i] >= cur.level : lo[i] <= cur.level); // X11
      const entryClose = c[cur.entryI];
      const quick = quickExit && i === cur.entryI + 1 && (down ? c[i] > entryClose : c[i] < entryClose);
      // X12: a resting stop order `maxLoss` pts from the entry, filled when a wick reaches it
      const hard = maxLoss > 0 ? (down ? entryClose + maxLoss : entryClose - maxLoss) : null;
      if (hard !== null && (down ? h[i] >= hard : lo[i] <= hard)) {
        // first: a candle touching it and the take-profit counts as the stop; a gap past it fills at the open
        closeTrade(cur, i, down ? Math.max(hard, o[i]) : Math.min(hard, o[i]), "failed", "X12");
        if (failWait) {
          // E6
          const mid = cur.rule === "E1" ? cur.level : c[cur.entryI];
          retouch = [mid - GRID, mid + GRID];
        }
        cur = null;
        exited = true;
      } else if (hit) {
        // X8: a resting limit order fills at the take-profit; else X5 (and X7): that low/high, capped at the target
        // X9 (first): booked at the close, as a trade managed after each close gets it
        const fill = closeBook ? c[i] : limitFill ? tp : down ? Math.max(lo[i], cur.target) : Math.min(h[i], cur.target);
        const gain = down ? c[cur.entryI] - fill : fill - c[cur.entryI];
        if (closeBook && gain < 0) closeTrade(cur, i, fill, "failed", "X9"); // X9: the close is behind the entry
        else closeTrade(cur, i, fill, "target", zoneClose ? "X10" : closeExit ? "X7" : closeBook ? "X9" : undefined); // X1/X5 (and X4)
        if (rearm && cur.rule === "E1") spent.set(`${cur.side}|${cur.level}`, [cur.side, cur.level, i]); // E11
        cur = null;
        exited = true;
      } else if (failed || wicked) {
        closeTrade(cur, i, c[i], "failed", failed ? undefined : "X11"); // X2, or X11: a wick reached the wrong line
        if (failWait) {
          // E6
          const mid = cur.rule === "E1" ? cur.level : c[cur.entryI];
          retouch = [mid - GRID, mid + GRID];
        }
        cur = null;
        exited = true;
      } else if (quick) {
        closeTrade(cur, i, c[i], "failed", "X6"); // X6: the next candle closed against the trade
        cur = null;
        exited = true;
      }
    }

    const sig = signal(anchor, o[i], c[i - 1], c[i]);

    // R3 is judged on the zones before this candle (a breakout candle also breaks them, R5)
    let blocker: Zone | null = null;
    if (trackers.length && sig !== null) {
      const [side_, level_] = sig;
      const entry_ = c[i];
      const target_ = side_ === "down" ? level_ - GRID : level_ + GRID;
      for (const tr of trackers) {
        if ((tr.res && side_ === "up") || (!tr.res && side_ === "down")) blocker = tr.blocking(entry_, target_);
      }
    }

    let third = null;
    for (const tr of trackers) {
      const t = tr.step(i);
      if (t !== null && third === null) third = t;
    }

    if (exited) continue; // no new entries on the candle that closed a trade

    if (istMinute(times[i]) >= ENTRY_CUTOFF) {
      // E12: observe only
      const late = `at or after the ${String(Math.floor(ENTRY_CUTOFF / 60)).padStart(2, "0")}:${String(ENTRY_CUTOFF % 60).padStart(2, "0")} entry cutoff`;
      if (pending !== null) {
        skip(pending[0], pending[1], pending[2], "E12", `Confirmation ${late}`);
        pending = null;
      }
      if (third !== null) {
        const z = third.zone;
        skip(z.res ? "down" : "up", z.edge, i, "E12", `3rd ${z.res ? "resistance" : "support"} occurrence ${late}`);
      }
      if (sig !== null) skip(sig[0], sig[1], i, "E12", `Signal ${late}`);
      continue;
    }

    if (pending !== null) {
      // E10: this candle's color decides the direction
      const [pSide, pLevel, pI] = pending;
      pending = null;
      const color = candleColor(o[i], c[i]);
      if (color !== "doji") {
        const nside: Side = color === "green" ? "up" : "down";
        if (nside === pSide || confirm === "follow") {
          let tp: number;
          if (nside === pSide) {
            const tgt = nside === "down" ? pLevel - GRID : pLevel + GRID;
            cur = hasRoom(nside, c[i], tgt, room) ? { side: nside, level: pLevel, target: tgt, entryI: i, rule: "E1" } : null;
            tp = takeProfit(nside, tgt, room);
          } else {
            cur = flip(pSide, pLevel, i, c, room);
            tp = takeProfit(nside, pLevel, room);
          }
          if (cur === null && room > 0 && !hasRoom(nside, c[i], tp, 0)) {
            // X7/X8: no room
            skipped.push({ side: nside, level: pLevel, time: times[i], price: c[i], rule: "X5", reason: `Confirmed at ${fmt(c[i])}, already past the take-profit ${fmt(tp)}` });
            continue;
          }
          if (cur !== null) {
            entered++;
            continue;
          }
        }
      }
      skip(pSide, pLevel, pI, "E10", `The next candle was ${color === "doji" ? "a doji" : color}, no entry`);
    }

    if (watch > 0 && times[i] < watchUntil) {
      // E4: observe only
      if (third !== null) {
        const z = third.zone;
        skip(z.res ? "down" : "up", z.edge, i, "E4", `3rd ${z.res ? "resistance" : "support"} occurrence, ${watching}`);
      }
      if (sig !== null) skip(sig[0], sig[1], i, "E4", `Signal ${watching}`);
      continue;
    }

    if (retouch !== null) {
      // E6: observe only
      const waiting = `after a failed trade, waiting for ${fmt(retouch[0])} or ${fmt(retouch[1])} to be touched`;
      if (third !== null) {
        const z = third.zone;
        skip(z.res ? "down" : "up", z.edge, i, "E6", `3rd ${z.res ? "resistance" : "support"} occurrence ${waiting}`);
      }
      if (sig !== null) skip(sig[0], sig[1], i, "E6", `Signal ${waiting}`);
      continue;
    }

    if (maxTrades > 0 && entered >= maxTrades) {
      // E9: observe only
      const limit = `daily limit of ${maxTrades} trade${maxTrades > 1 ? "s" : ""} reached`;
      if (third !== null) {
        const z = third.zone;
        skip(z.res ? "down" : "up", z.edge, i, "E9", `3rd ${z.res ? "resistance" : "support"} occurrence, ${limit}`);
      }
      if (sig !== null) skip(sig[0], sig[1], i, "E9", `Signal, ${limit}`);
      continue;
    }

    if (third !== null) {
      // R4
      const z = third.zone;
      const betSide: Side = z.res ? "down" : "up";
      const what = z.res ? "resistance" : "support";
      if (cur !== null) {
        skip(betSide, z.edge, i, "E3", `3rd ${what} occurrence, but a trade was already open`);
      } else {
        const target = z.res ? c[i] - GRID : c[i] + GRID;
        cur = { side: betSide, level: z.edge, target, entryI: i, rule: "R4" };
        entered++;
        continue;
      }
    }

    if (sig === null) continue;
    const [side, level] = sig;

    if (cur !== null) {
      skip(side, level, i, "E3", "A trade was already open"); // E3
      continue;
    }

    if (blocker !== null) {
      // R3
      const what = blocker.res ? "Resistance" : "Support";
      skip(
        side,
        level,
        i,
        "R3",
        `${what} zone ${fmt(blocker.bottom)}-${fmt(blocker.top)} has 2 occurrences, waiting for the 3rd`,
      );
      continue;
    }

    if (spent.has(`${side}|${level}`)) {
      // E11
      const dir = side === "up" ? "UP" : "DOWN";
      skip(side, level, i, "E11", `${dir} on ${fmt(level)} already reached its target; waiting for price to touch ${fmt(level)} again`);
      continue;
    }

    if (filters.trend && !(side === "up" ? c[i] > dayOpen : c[i] < dayOpen)) {
      // E7
      const dir = side === "up" ? "UP" : "DOWN";
      const rel = side === "up" ? "not above" : "not below";
      skip(side, level, i, "E7", `${dir} against the day: close ${fmt(c[i])} is ${rel} the open ${fmt(dayOpen)}`);
      continue;
    }

    if (fvg) {
      let gap = false;
      for (let k = 0; k <= FVG_LOOKBACK && !gap; k++) gap = fairValueGap(h, lo, i - k) === side;
      if (!gap) {
        // E5
        const kind = side === "up" ? "bullish" : "bearish";
        skip(side, level, i, "E5", `No ${kind} fair value gap on this candle or the ${FVG_LOOKBACK} before`);
        continue;
      }
    }

    const dist = side === "up" ? c[i] - level : level - c[i];
    const cap = rs.maxTriggerDistance;
    if (cap !== null && dist > cap) {
      skip(side, level, i, "E2", `Closed ${dist.toFixed(2)} pts past the level, over ${fmtG(cap)}`); // E2
      continue;
    }

    const { entryMin, entryMax } = filters;
    if ((entryMin !== null && dist < entryMin) || (entryMax !== null && dist > entryMax)) {
      // E8
      const loTxt = fmtG(entryMin ?? TRIGGER);
      const hiTxt = entryMax !== null ? fmtG(entryMax) : "any";
      skip(side, level, i, "E8", `Closed ${dist.toFixed(2)} pts past the level, outside the ${loTxt}-${hiTxt} entry window`);
      continue;
    }

    if (confirm !== "off") {
      pending = [side, level, i]; // E10: decide on the next candle
      continue;
    }
    const target = side === "down" ? level - GRID : level + GRID;
    if (guard && !hasRoom(side, c[i], target, room)) {
      // X7/X8/X10: the take-profit is not beyond the entry
      skip(side, level, i, "X5", `Take-profit ${fmt(takeProfit(side, target, room))} is not beyond the entry ${fmt(c[i])}`);
      continue;
    }
    cur = { side, level, target, entryI: i, rule: "E1" };
    entered++;
  }

  let open: OpenTrade | null = null;
  if (cur !== null) {
    if (final) {
      closeTrade(cur, n - 1, c[n - 1], "eod"); // X3
    } else {
      open = {
        side: cur.side,
        level: cur.level,
        target: cur.target,
        entryTime: times[cur.entryI],
        entryPrice: c[cur.entryI],
        rule: cur.rule,
        takeProfit: takeProfit(cur.side, cur.target, room),
      };
    }
  }

  const zones: ZoneResult[] = trackers
    .flatMap((tr) => tr.finish(n - 1))
    .map((z) => ({
      kind: z.kind,
      top: z.top,
      bottom: z.bottom,
      start: times[z.occurrences[0].i],
      end: times[z.endI ?? n - 1],
      endReason: z.end,
      occurrences: z.occurrences.map((x) => ({ time: times[x.i], price: x.price, n: x.n })),
    }))
    .sort((a, b) => a.start - b.start);

  // E10: live, a signal on the last closed candle is still waiting for the next one (a finished day drops it)
  let waiting: PendingSignal | null = null;
  if (!final && pending !== null && confirm !== "off") {
    const [side, level, i] = pending;
    waiting = { side, level, time: times[i], price: c[i], mode: confirm };
  }

  return { ruleset: rs.id, combo, anchor, anchorSource: src, trades, open, pending: waiting, skipped, zones };
}
