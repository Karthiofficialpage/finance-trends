/** A 1-minute candle. `time` is the bar's open time in Unix seconds (UTC), as TradingView keeps it. */
export type Bar = { time: number; open: number; high: number; low: number; close: number };

export type Color = "green" | "red" | "doji";
export type Side = "up" | "down";
export type Outcome = "target" | "failed" | "eod";
export type ZoneKind = "resistance" | "support";
export type ZoneEnd = "open" | "third" | "broken";

export type RuleSet = {
  id: string;
  name: string;
  description: string;
  ruleIds: readonly string[];
  maxTriggerDistance: number | null; // E2
  zones: boolean; // R1-R5
};

export type Trade = {
  side: Side;
  level: number; // the line whose close-back marks the trade wrong
  target: number;
  entryTime: number;
  entryPrice: number;
  exitTime: number;
  exitPrice: number;
  outcome: Outcome;
  rule: "E1" | "R4" | "E10";
  exitRule?: "X6" | "X7" | "X9" | "X10" | "X11" | "X12"; // X6 quick exit, X7 close in range, X9 booked at the close, X10 close in the target's range, X11 wick stop, X12 max-loss stop
  takeProfit: number; // X7/X8: the price that makes a win (the target when both are off)
};

/**
 * E10 (live sessions only): a signal on the last closed candle that waits for the next candle's color.
 * "same": enter if it agrees; "follow": enter its way (against the signal: back to `level`).
 */
export type PendingSignal = { side: Side; level: number; time: number; price: number; mode: "same" | "follow" };

/** A trade still running at the last closed candle (live sessions only). */
export type OpenTrade = Omit<Trade, "exitTime" | "exitPrice" | "outcome">;

export type Skip = {
  side: Side;
  level: number;
  time: number;
  price: number;
  rule: string;
  reason: string;
};

export type ZoneOccurrence = { time: number; price: number; n: number };

export type ZoneResult = {
  kind: ZoneKind;
  top: number;
  bottom: number;
  start: number;
  end: number;
  endReason: ZoneEnd;
  occurrences: ZoneOccurrence[];
};

export type DayResult = {
  ruleset: string;
  combo: [Color, Color];
  anchor: number;
  anchorSource: string;
  trades: Trade[];
  open: OpenTrade | null;
  pending: PendingSignal | null; // E10, live only
  skipped: Skip[];
  zones: ZoneResult[];
};

export const points = (t: { side: Side; entryPrice: number }, exit: number) =>
  t.side === "up" ? exit - t.entryPrice : t.entryPrice - exit;

export const triggerDistance = (side: Side, level: number, price: number) =>
  side === "up" ? price - level : level - price;
