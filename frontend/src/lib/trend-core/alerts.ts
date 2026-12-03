/**
 * Turns strategy results into alerts. Pure: no DOM, no chrome.*, so it is unit-tested by replaying
 * real sessions candle by candle.
 *
 * Every alertable fact gets a stable id (an entry is "entry:<rule>:<candle time>"), and the tracker
 * reports each id once. When a chart is first opened mid-session it does not replay the morning: it
 * only reports what happened on the latest closed candle, plus a trade that is still open.
 */
import { istClock } from "./session";
import { GRID, TRIGGER } from "./strategy";
import { points, triggerDistance, type DayResult, type OpenTrade, type RuleSet, type Side, type Trade } from "./types";

export type AlertKind = "start" | "no-trade" | "signal" | "entry" | "exit" | "skip" | "zone" | "test";
export type Tone = "up" | "down" | "good" | "bad" | "neutral";

export type Alert = {
  id: string;
  kind: AlertKind;
  time: number; // the candle it is about (Unix seconds)
  tone: Tone;
  title: string; // one line, e.g. "▼ DOWN entry · 25,914.70"
  summary: string; // one sentence, used as the notification text
  details: [string, string][]; // label / value rows for the on-chart card
  sticky: boolean; // stays on screen until dismissed (entries and exits)
  catchUp?: boolean; // already running when the chart was opened
  order?: Order; // entries and exits: the order instruction, for rich cards
};

export type AlertContext = {
  ruleset: RuleSet;
  symbol: string;
  lastClose: number | null; // latest price, for "next trigger" lines
  lastClosedTime: number | null; // the latest closed candle
  openingTime: number | null; // the 09:16 candle (when the start line became known)
  doji: boolean; // the opening combo had a doji (S3)
  barTimes?: number[]; // the session's closed candle times, to find the candle after a rejection
};

/** Entries and exits always alert; these add the informational ones. */
export type AlertFilter = { start: boolean; zones: boolean; skips: boolean };

const NUM = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (n: number) => NUM.format(n);
const pts = (n: number) => `${n >= 0 ? "+" : "−"}${fmt(Math.abs(n))} pts`;

/** "+150" for a level 150 points above the start line. */
function levelName(level: number, anchor: number) {
  const k = Math.round((level - anchor) / GRID);
  return k === 0 ? "start line" : `${k > 0 ? "+" : "−"}${Math.abs(k) * GRID}`;
}

/** "the start line" or "the +50 level". */
const lineName = (level: number, anchor: number) => {
  const n = levelName(level, anchor);
  return n === "start line" ? "the start line" : `the ${n} level`;
};

/** The next closes that would trigger an entry from here (E1). */
export function nextTriggers(anchor: number, price: number, rs: RuleSet) {
  const kUp = Math.floor((price - TRIGGER - anchor) / GRID) + 1; // first level whose +15 line is above price
  const upLevel = anchor + kUp * GRID;
  const kDown = Math.ceil((price + TRIGGER - anchor) / GRID) - 1; // first level whose -15 line is below price
  const downLevel = anchor + kDown * GRID;
  const cap = rs.maxTriggerDistance;
  const range = (from: number, to: number | null, beyond: string) =>
    to === null ? `${fmt(from)} or ${beyond}` : `${fmt(from)} – ${fmt(to)}`;
  return {
    up: `green close ${range(upLevel + TRIGGER, cap === null ? null : upLevel + cap, "higher")} (level ${fmt(upLevel)})`,
    down: `red close ${range(downLevel - TRIGGER, cap === null ? null : downLevel - cap, "lower")} (level ${fmt(downLevel)})`,
  };
}

function nextRows(r: DayResult, ctx: AlertContext): [string, string][] {
  if (ctx.lastClose === null) return [];
  const n = nextTriggers(r.anchor, ctx.lastClose, ctx.ruleset);
  return [
    ["Next BUY", n.up],
    ["Next SELL", n.down],
  ];
}

const rsName = (rs: RuleSet) => `${rs.id} · ${rs.name}`;

/** Order instruction for an entry or exit alert, in trading terms (structured, for rich cards). */
export type Order = {
  action: "BUY" | "SELL"; // what to do now
  intent: "enter" | "exit";
  position: "long" | "short"; // the position being opened or closed
  price: number; // entry price (enter) or exit price (exit)
  entry: number;
  target: number; // X5 take-profit: the limit order price (the grid target when X5 is off)
  stop: number; // a candle CLOSE beyond this line ends the trade (X2)
  reward: number; // points from entry to the take-profit
  risk: number; // points from entry to the stop line
  reason: string; // one plain sentence: why now
  rule: string; // E1 grid entry, R4 third-push reversal
  ruleset: string;
  // exits only
  outcome?: "target" | "failed" | "eod";
  points?: number;
  heldMin?: number;
  dayPoints?: number;
  dayTrades?: number;
};

const position = (s: Side) => (s === "up" ? "long" : "short");

function entryAlert(t: Trade | OpenTrade, r: DayResult, ctx: AlertContext): Alert {
  const long = t.side === "up";
  const action = long ? "BUY" : "SELL";
  const tp = t.takeProfit; // X5: the limit order to rest, not the grid target
  const reward = Math.abs(tp - t.entryPrice);
  const risk = Math.abs(t.entryPrice - t.level);
  const closeSide = long ? "below" : "above";
  const tpText = tp === t.target ? `Target ${fmt(tp)}` : `Take-profit limit ${fmt(tp)}`;
  const reason =
    t.rule === "R4"
      ? `3rd push into the ${long ? "support" : "resistance"} zone at ${istClock(t.entryTime)}: betting on a reversal`
      : t.rule === "E10"
        ? `${long ? "Green" : "Red"} ${istClock(t.entryTime)} candle went against the ${long ? "DOWN" : "UP"} signal (E10 follow): betting back to ${lineName(t.target, r.anchor)} (${fmt(t.target)})`
        : `${long ? "Green" : "Red"} ${istClock(t.entryTime)} candle closed ${fmt(triggerDistance(t.side, t.level, t.entryPrice))} pts ${long ? "above" : "below"} ${lineName(t.level, r.anchor)} (${fmt(t.level)})`;
  const order: Order = {
    action,
    intent: "enter",
    position: position(t.side),
    price: t.entryPrice,
    entry: t.entryPrice,
    target: tp,
    stop: t.level,
    reward,
    risk,
    reason,
    rule: t.rule,
    ruleset: ctx.ruleset.id,
  };
  return {
    id: `entry:${t.rule}:${t.entryTime}`,
    kind: "entry",
    time: t.entryTime,
    tone: long ? "up" : "down",
    title: `${action} · enter ${order.position} at ${fmt(t.entryPrice)}`,
    summary: `${action} ${ctx.symbol} at ${fmt(t.entryPrice)}. ${tpText} (+${fmt(reward)}). Exit if a candle closes ${closeSide} ${fmt(t.level)} (−${fmt(risk)}).`,
    details: [
      ["Entry", fmt(t.entryPrice)],
      [tp === t.target ? "Target" : "Take-profit", `${fmt(tp)} (+${fmt(reward)} pts)${tp === t.target ? "" : ` · grid target ${fmt(t.target)}`}`],
      ["Stop", `candle close ${closeSide} ${fmt(t.level)} (−${fmt(risk)} pts)`],
      ["Why", reason],
      ["Rule", `${t.rule} · ${rsName(ctx.ruleset)}`],
    ],
    sticky: true,
    order,
  };
}

function exitAlert(t: Trade, r: DayResult, ctx: AlertContext): Alert {
  const long = t.side === "up";
  const action = long ? "SELL" : "BUY"; // close the position
  const p = points(t, t.exitPrice);
  const heldMin = Math.round((t.exitTime - t.entryTime) / 60);
  const done = r.trades.filter((x) => x.exitTime <= t.exitTime);
  const dayPoints = done.reduce((a, x) => a + points(x, x.exitPrice), 0);
  const reason =
    t.outcome === "target"
      ? `Price reached the ${t.takeProfit === t.target ? "target" : "take-profit"} ${fmt(t.takeProfit)} at ${istClock(t.exitTime)}`
      : t.outcome === "failed"
        ? `${istClock(t.exitTime)} candle closed at ${fmt(t.exitPrice)}, back ${long ? "below" : "above"} ${fmt(t.level)}`
        : `Session closed: square off at the last candle (${fmt(t.exitPrice)})`;
  const what = t.outcome === "target" ? "target hit" : t.outcome === "failed" ? "stop hit" : "end of day";
  const order: Order = {
    action,
    intent: "exit",
    position: position(t.side),
    price: t.exitPrice,
    entry: t.entryPrice,
    target: t.takeProfit,
    stop: t.level,
    reward: Math.abs(t.takeProfit - t.entryPrice),
    risk: Math.abs(t.entryPrice - t.level),
    reason,
    rule: t.rule,
    ruleset: ctx.ruleset.id,
    outcome: t.outcome,
    points: p,
    heldMin,
    dayPoints,
    dayTrades: done.length,
  };
  return {
    id: `exit:${t.rule}:${t.entryTime}`,
    kind: "exit",
    time: t.exitTime,
    tone: t.outcome === "target" ? "good" : t.outcome === "failed" ? "bad" : "neutral",
    title: `${action} · exit ${order.position}, ${what} · ${pts(p)}`,
    summary: `${action} ${ctx.symbol} at ${fmt(t.exitPrice)} to exit the ${order.position} from ${fmt(t.entryPrice)}: ${what}, ${pts(p)}. Today ${pts(dayPoints)} over ${done.length} trade${done.length === 1 ? "" : "s"}.`,
    details: [
      ["Exit", fmt(t.exitPrice)],
      ["Result", `${pts(p)} in ${heldMin} min`],
      ["Why", reason],
      ["Today", `${done.length} trade${done.length === 1 ? "" : "s"}, ${pts(dayPoints)}`],
      ...nextRows(r, ctx),
    ],
    sticky: true,
    order,
  };
}

function confirmedAt(t: number, times: number[] | undefined) {
  const next = times?.find((x) => x > t);
  return next ?? t + 60;
}

/** Every alertable fact in a result, oldest first. */
export function collectAlerts(r: DayResult | null, ctx: AlertContext, filter: AlertFilter): Alert[] {
  const out: Alert[] = [];
  if (filter.start && ctx.doji && ctx.openingTime !== null) {
    out.push({
      id: "no-trade",
      kind: "no-trade",
      time: ctx.openingTime,
      tone: "neutral",
      title: "No trades today",
      summary: `${ctx.symbol}: a doji in the 09:15/09:16 opening combo means no start line and no trades (S3).`,
      details: [["Why", "Doji in the opening combo (S3)"]],
      sticky: false,
    });
  }
  if (!r) return out;

  if (filter.start && ctx.openingTime !== null) {
    const rows: [string, string][] = [
      ["Opening", `${r.combo.join(" → ")} · uses the 09:15 ${r.anchorSource.split(" ")[1].toLowerCase()}`],
      ["Levels", [-2, -1, 0, 1, 2].map((k) => fmt(r.anchor + k * GRID)).join(" · ")],
    ];
    const triggerAt = ctx.lastClose ?? r.anchor;
    const n = nextTriggers(r.anchor, triggerAt, ctx.ruleset);
    rows.push(["BUY if", n.up], ["SELL if", n.down], ["Rules", rsName(ctx.ruleset)]);
    out.push({
      id: "start",
      kind: "start",
      time: ctx.openingTime,
      tone: "neutral",
      title: `Start line ${fmt(r.anchor)} · 50-pt grid ready`,
      summary: `${ctx.symbol}: start line ${fmt(r.anchor)} (${r.anchorSource}). Watching for 15-pt closes past the 50-pt levels.`,
      details: rows,
      sticky: false,
    });
  }

  for (const t of r.trades) {
    out.push(entryAlert(t, r, ctx));
    out.push(exitAlert(t, r, ctx));
  }
  if (r.open) {
    const a = entryAlert(r.open, r, ctx);
    out.push(a);
  }

  if (r.pending) {
    // E10: the signal candle closed; the next candle's color decides
    const p = r.pending;
    const up = p.side === "up";
    const dir = up ? "UP" : "DOWN";
    const same = up ? "green" : "red";
    const other = up ? "red" : "green";
    const target = up ? p.level + GRID : p.level - GRID;
    const plan =
      p.mode === "follow"
        ? `${same} → ${up ? "BUY" : "SELL"} at its close (target ${fmt(target)}); ${other} → ${up ? "SELL" : "BUY"} at its close, back to ${fmt(p.level)}`
        : `${same} → ${up ? "BUY" : "SELL"} at its close (target ${fmt(target)}); ${other} → no trade`;
    out.push({
      id: `signal:${p.time}:${p.side}:${p.level}`,
      kind: "signal",
      time: p.time,
      tone: up ? "up" : "down",
      title: `${up ? "▲" : "▼"} ${dir} signal · wait for the next candle`,
      summary: `${ctx.symbol} ${istClock(p.time)}: ${same} close ${fmt(p.price)}, ${fmt(triggerDistance(p.side, p.level, p.price))} pts past ${fmt(p.level)}. Next candle ${plan}.`,
      details: [
        ["Signal", `${istClock(p.time)} ${same} close ${fmt(p.price)} past ${lineName(p.level, r.anchor)} (${fmt(p.level)})`],
        ["Next candle", plan],
        ["Rule", `E10 ${p.mode === "follow" ? "follow its color" : "same color only"} · ${rsName(ctx.ruleset)}`],
      ],
      sticky: false,
    });
  }

  if (filter.skips) {
    for (const s of r.skipped) {
      out.push({
        id: `skip:${s.rule}:${s.time}:${s.side}:${s.level}`, // R4 and E1 can both be skipped on one candle
        kind: "skip",
        time: s.time,
        tone: "neutral",
        title: `Skipped ${s.side.toUpperCase()} signal · ${s.rule}`,
        summary: `${ctx.symbol} ${istClock(s.time)}: ${s.side.toUpperCase()} signal at ${fmt(s.price)} not taken. ${s.reason}.`,
        details: [
          ["Signal", `${istClock(s.time)} close ${fmt(s.price)} past ${fmt(s.level)}`],
          ["Not taken", `${s.rule}: ${s.reason}`],
        ],
        sticky: false,
      });
    }
  }

  if (filter.zones) {
    for (const z of r.zones) {
      const second = z.occurrences[1];
      if (!second) continue;
      const res = z.kind === "resistance";
      out.push({
        id: `zone:${z.kind}:${z.start}`,
        kind: "zone",
        time: confirmedAt(second.time, ctx.barTimes), // a rejection is confirmed by the next candle (R1)
        tone: res ? "down" : "up",
        title: `${res ? "Resistance" : "Support"} zone ${fmt(z.bottom)} – ${fmt(z.top)}`,
        summary: `${ctx.symbol}: 2nd rejection at ${fmt(second.price)}. Entries through ${fmt(z.bottom)}–${fmt(z.top)} wait; a 3rd push bets ${res ? "DOWN" : "UP"}.`,
        details: [
          ["Zone", `${fmt(z.bottom)} – ${fmt(z.top)} (2 rejections, R2)`],
          ["Now", "entries whose path crosses it are skipped (R3)"],
          ["3rd push", `bet ${res ? "DOWN" : "UP"}, wrong if a candle closes ${res ? "above" : "below"} ${fmt(res ? z.top : z.bottom)} (R4)`],
        ],
        sticky: false,
      });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

/** Remembers what was already reported for the current chart + day + rule set. */
export class AlertTracker {
  private key = "";
  private seen = new Set<string>();

  /**
   * @param key   changes when the symbol, session or rule set changes (starts a fresh baseline)
   * @param live  the market is open; on a fresh baseline only live charts report the latest candle
   */
  update(key: string, alerts: Alert[], lastClosedTime: number | null, live: boolean): Alert[] {
    if (key !== this.key) {
      this.key = key;
      this.seen = new Set(alerts.map((a) => a.id));
      if (!live) return [];
      // opened mid-session: what happened on the latest candle, and a trade that is still running
      const fresh = alerts.filter((a) => lastClosedTime !== null && a.time >= lastClosedTime);
      const running = alerts.filter((a) => a.kind === "entry" && !alerts.some((x) => x.id === a.id.replace("entry:", "exit:")));
      const out = [...fresh];
      for (const a of running) if (!out.includes(a)) out.push({ ...a, catchUp: true });
      return out;
    }
    const out: Alert[] = [];
    for (const a of alerts) {
      if (this.seen.has(a.id)) continue;
      this.seen.add(a.id);
      out.push(a);
    }
    return out;
  }
}
