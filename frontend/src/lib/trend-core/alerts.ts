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

export type AlertKind = "start" | "no-trade" | "entry" | "exit" | "skip" | "zone" | "test";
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

export type AlertFilter = { skips: boolean; zones: boolean };

const NUM = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (n: number) => NUM.format(n);
const pts = (n: number) => `${n >= 0 ? "+" : "−"}${fmt(Math.abs(n))} pts`;
const arrow = (s: Side) => (s === "up" ? "▲ UP" : "▼ DOWN");

/** "+150" for a level 150 points above the start line. */
function levelName(level: number, anchor: number) {
  const k = Math.round((level - anchor) / GRID);
  return k === 0 ? "start line" : `${k > 0 ? "+" : "−"}${Math.abs(k) * GRID}`;
}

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
    ["Next UP", n.up],
    ["Next DOWN", n.down],
  ];
}

const rsName = (rs: RuleSet) => `${rs.id} · ${rs.name}`;

function entryAlert(t: Trade | OpenTrade, r: DayResult, ctx: AlertContext): Alert {
  const tone: Tone = t.side === "up" ? "up" : "down";
  const toTarget = Math.abs(t.target - t.entryPrice);
  const stop = `a candle closes ${t.side === "down" ? "above" : "below"} ${fmt(t.level)}`;
  const details: [string, string][] =
    t.rule === "R4"
      ? [
          ["Why", `3rd push into ${t.side === "down" ? "resistance" : "support"} at ${istClock(t.entryTime)}: bet the other way (R4)`],
          ["Entry", `${fmt(t.entryPrice)} (close of the ${istClock(t.entryTime)} candle)`],
          ["Target", `${fmt(t.target)} (${fmt(toTarget)} pts)`],
          ["Wrong if", `${stop} (beyond the zone)`],
        ]
      : [
          [
            "Why",
            `${t.side === "down" ? "Red" : "Green"} ${istClock(t.entryTime)} candle closed ${fmt(triggerDistance(t.side, t.level, t.entryPrice))} pts ${t.side === "down" ? "below" : "above"} ${fmt(t.level)} (${levelName(t.level, r.anchor)})`,
          ],
          ["Entry", fmt(t.entryPrice)],
          ["Target", `${fmt(t.target)} (${fmt(toTarget)} pts, next level)`],
          ["Wrong if", stop],
        ];
  details.push(["Rules", `${t.rule} · ${rsName(ctx.ruleset)}`]);
  return {
    id: `entry:${t.rule}:${t.entryTime}`,
    kind: "entry",
    time: t.entryTime,
    tone,
    title: `${arrow(t.side)} entry · ${fmt(t.entryPrice)}`,
    summary: `${ctx.symbol} ${istClock(t.entryTime)}: ${t.side.toUpperCase()} at ${fmt(t.entryPrice)}, target ${fmt(t.target)}, wrong if ${stop}.`,
    details,
    sticky: true,
  };
}

function exitAlert(t: Trade, r: DayResult, ctx: AlertContext): Alert {
  const p = points(t, t.exitPrice);
  const held = Math.round((t.exitTime - t.entryTime) / 60);
  const dayPts = r.trades.filter((x) => x.exitTime <= t.exitTime).reduce((a, x) => a + points(x, x.exitPrice), 0);
  const dayN = r.trades.filter((x) => x.exitTime <= t.exitTime).length;
  const how =
    t.outcome === "target"
      ? `Target ${fmt(t.target)} touched at ${istClock(t.exitTime)}`
      : t.outcome === "failed"
        ? `${istClock(t.exitTime)} candle closed ${fmt(t.exitPrice)}, back ${t.side === "down" ? "above" : "below"} ${fmt(t.level)}`
        : `Session ended; closed at the last candle ${fmt(t.exitPrice)}`;
  const label = t.outcome === "target" ? "✓ Target hit" : t.outcome === "failed" ? "✗ Wrong: stopped out" : "End of day";
  return {
    id: `exit:${t.rule}:${t.entryTime}`,
    kind: "exit",
    time: t.exitTime,
    tone: t.outcome === "target" ? "good" : t.outcome === "failed" ? "bad" : "neutral",
    title: `${label} · ${pts(p)}`,
    summary: `${ctx.symbol}: ${t.side.toUpperCase()} from ${fmt(t.entryPrice)} closed at ${fmt(t.exitPrice)} (${pts(p)}). Day: ${dayN} trade${dayN === 1 ? "" : "s"}, ${pts(dayPts)}.`,
    details: [
      ["Trade", `${arrow(t.side)} from ${fmt(t.entryPrice)} at ${istClock(t.entryTime)} (${t.rule})`],
      ["Exit", how],
      ["Result", `${pts(p)} in ${held} min`],
      ["Today", `${dayN} trade${dayN === 1 ? "" : "s"}, ${pts(dayPts)}`],
      ...nextRows(r, ctx),
    ],
    sticky: true,
  };
}

function confirmedAt(t: number, times: number[] | undefined) {
  const next = times?.find((x) => x > t);
  return next ?? t + 60;
}

/** Every alertable fact in a result, oldest first. */
export function collectAlerts(r: DayResult | null, ctx: AlertContext, filter: AlertFilter): Alert[] {
  const out: Alert[] = [];
  if (ctx.doji && ctx.openingTime !== null) {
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

  if (ctx.openingTime !== null) {
    const rows: [string, string][] = [
      ["Opening", `${r.combo.join(" → ")} · uses the 09:15 ${r.anchorSource.split(" ")[1].toLowerCase()}`],
      ["Levels", [-2, -1, 0, 1, 2].map((k) => fmt(r.anchor + k * GRID)).join(" · ")],
    ];
    const triggerAt = ctx.lastClose ?? r.anchor;
    const n = nextTriggers(r.anchor, triggerAt, ctx.ruleset);
    rows.push(["UP entry", n.up], ["DOWN entry", n.down], ["Rules", rsName(ctx.ruleset)]);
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
      for (const a of running) if (!out.includes(a)) out.push({ ...a, catchUp: true, title: `Open trade · ${a.title}` });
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
