import { ArrowDownRightIcon, ArrowUpRightIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { hhmm, price, signed, tone } from "@/lib/format";
import type { Bar, Side } from "@/lib/types";
import { cn } from "@/lib/utils";

/** A trade as the hover card shows it; each page maps its own trades (and rule IDs) into this. */
export type CandleTrade = {
  side: Side;
  entry_time: number;
  entry_price: number;
  exit_time: number;
  exit_price: number;
  points: number;
  minutes: number;
  /** the broken level */
  level: number;
  /** where a win fills */
  take_profit: number;
  takeProfitLabel: string;
  /** the close-based stop, when the page knows it */
  stop: number | null;
  stopLabel: string;
  /** a touch-based stop order, when there is one */
  hard_stop: number | null;
  hardStopLabel?: string;
  /** e.g. E1, E6 flip, R4 */
  entryTag: string;
  result: { label: string; rule: string; className: string };
  /** the win filled at the take-profit, inside the candle (not at its close) */
  won: boolean;
};

export type CandleModel = {
  bars: Bar[];
  levels: number[];
  /** the ± range around each level */
  band: number;
  trades: CandleTrade[];
  skipped: { time: number; side: Side; rule: string; reason: string }[];
};

const COLOR = {
  green: { label: "Green", className: "text-up" },
  red: { label: "Red", className: "text-down" },
  doji: { label: "Doji", className: "text-muted-foreground" },
} as const;

const colorOf = (b: Bar) => (b.close > b.open ? "green" : b.close < b.open ? "red" : "doji");
const pts = (n: number) => `${n.toFixed(2)} pts`;

/**
 * What happened on one candle: its prices, where it closed against the grid, the strategy events on it
 * (opening candle, entry, exit, skipped signal) and, while a trade runs through it, that trade's state
 * at this candle's close.
 */
export function CandleState({ model, index }: { model: CandleModel; index: number }) {
  const b = model.bars[index];
  const prev = index > 0 ? model.bars[index - 1] : null;
  const color = COLOR[colorOf(b)];
  const { band } = model;

  // where the close sits against the nearest level and its ± range
  const nearest = model.levels.reduce<number | null>(
    (best, L) => (best === null || Math.abs(b.close - L) < Math.abs(b.close - best) ? L : best),
    null,
  );
  const off = nearest !== null ? b.close - nearest : 0;
  const where =
    nearest === null
      ? null
      : Math.abs(off) >= band && band > 0
        ? `${pts(Math.abs(off))} ${off > 0 ? "above" : "below"} ${price(nearest)}: past its ${off > 0 ? "+" : "−"}${band} line`
        : `${pts(Math.abs(off))} ${off >= 0 ? "above" : "below"} ${price(nearest)}: inside its ±${band} range`;

  const events: { tag: string; text: string; className?: string }[] = [];
  if (index < 2) events.push({ tag: "S1", text: `Opening candle ${index + 1} of the combo` });
  model.trades.forEach((t, i) => {
    const side = t.side === "up" ? "Buy" : "Sell";
    if (t.entry_time === b.time)
      events.push({ tag: t.entryTag, text: `Entry #${i + 1}: ${side} at the close, ${price(t.entry_price)}` });
    if (t.exit_time === b.time)
      events.push({
        tag: t.result.rule,
        text: `Exit #${i + 1}: ${t.result.label.toLowerCase()} at ${price(t.exit_price)}${
          t.won && t.exit_price !== b.close ? " (limit fill inside the candle)" : ""
        }, ${signed(t.points)} pts`,
        className: tone(t.points),
      });
  });
  for (const k of model.skipped)
    if (k.time === b.time)
      events.push({
        tag: k.rule,
        text: `Skipped ${k.side === "up" ? "buy" : "sell"} signal: ${k.reason}`,
        className: "text-muted-foreground",
      });

  // the trade running through this candle; on its exit candle it shows the result
  const ti = model.trades.findIndex((t) => b.time >= t.entry_time && b.time <= t.exit_time);
  const t = ti >= 0 ? model.trades[ti] : null;

  return (
    <div className="flex w-72 flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-sm font-medium tabular-nums">{hhmm(b.time)}</span>
        <Badge variant="outline" className={color.className}>
          {color.label} candle
        </Badge>
      </div>

      <dl className="grid grid-cols-4 gap-x-3 gap-y-0.5 font-mono tabular-nums">
        {(["open", "high", "low", "close"] as const).map((k) => (
          <div key={k} className="flex flex-col">
            <dt className="font-sans text-[10px] text-muted-foreground uppercase">{k[0]}</dt>
            <dd className="text-xs">{price(b[k])}</dd>
          </div>
        ))}
      </dl>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1">
        <Fact label="Move (close − open)" value={signed(b.close - b.open)} className={tone(b.close - b.open)} />
        <Fact label="Range (high − low)" value={(b.high - b.low).toFixed(2)} />
        {prev && (
          <Fact label="Vs previous close" value={signed(b.close - prev.close)} className={tone(b.close - prev.close)} />
        )}
      </div>
      {where && <p className="text-xs text-muted-foreground">Close {where}.</p>}

      {events.length > 0 && (
        <>
          <Separator />
          <ul className="flex flex-col gap-1.5">
            {events.map((e) => (
              <li key={e.tag + e.text} className="flex items-start gap-2 text-xs">
                <Badge variant="secondary" className="shrink-0 font-mono">
                  {e.tag}
                </Badge>
                <span className={e.className}>{e.text}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {t && <TradeState t={t} n={ti + 1} bar={b} />}
    </div>
  );
}

function TradeState({ t, n, bar }: { t: CandleTrade; n: number; bar: Bar }) {
  const done = bar.time === t.exit_time;
  const atClose = t.side === "up" ? bar.close - t.entry_price : t.entry_price - bar.close;
  const toTp = t.side === "up" ? t.take_profit - bar.close : bar.close - t.take_profit;
  // the nearer of the stops the page knows: a touch-based order or the close-based line
  const stops = [t.stop, t.hard_stop].filter((x): x is number => x !== null);
  const stopAt = stops.length ? (t.side === "up" ? Math.max(...stops) : Math.min(...stops)) : null;
  const toStop = stopAt === null ? null : t.side === "up" ? bar.close - stopAt : stopAt - bar.close;
  const minutes = Math.round((bar.time - t.entry_time) / 60);
  return (
    <>
      <Separator />
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium">
          {t.side === "up" ? (
            <ArrowUpRightIcon className="size-3.5 text-up" />
          ) : (
            <ArrowDownRightIcon className="size-3.5 text-down" />
          )}
          Trade #{n} · {t.side === "up" ? "Buy" : "Sell"}
          <span className="font-mono text-muted-foreground">{t.entryTag}</span>
        </span>
        <Badge variant="outline" className={t.result.className}>
          {done ? t.result.label : "Running"}
        </Badge>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1">
        <Fact label={`Entry · ${hhmm(t.entry_time)}`} value={price(t.entry_price)} />
        <Fact label="Broken level" value={price(t.level)} />
        <Fact label={t.takeProfitLabel} value={price(t.take_profit)} className="text-up" />
        {t.stop !== null && <Fact label={t.stopLabel} value={price(t.stop)} className="text-down" />}
        {t.hard_stop !== null && (
          <Fact label={t.hardStopLabel ?? "Hard stop"} value={price(t.hard_stop)} className="text-down" />
        )}
        {done ? (
          <>
            <Fact label={`Exit · ${hhmm(t.exit_time)}`} value={price(t.exit_price)} />
            <Fact label={`Result · ${t.minutes}m`} value={`${signed(t.points)} pts`} className={tone(t.points)} />
          </>
        ) : (
          <>
            <Fact label={`At this close · ${minutes}m in`} value={`${signed(atClose)} pts`} className={tone(atClose)} />
            <Fact
              label={toStop === null ? "To take-profit" : "To take-profit / stop"}
              value={toStop === null ? toTp.toFixed(2) : `${toTp.toFixed(2)} / ${toStop.toFixed(2)}`}
            />
          </>
        )}
      </div>
    </>
  );
}

function Fact({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-[10px] text-muted-foreground">{label}</span>
      <span className={cn("font-mono text-xs font-medium tabular-nums", className)}>{value}</span>
    </div>
  );
}

/** The hover card's panel: shadcn's popover surface, in the chart's top corner away from the cursor. */
export function CandleCard({ model, index, left }: { model: CandleModel; index: number; left: boolean }) {
  if (index >= model.bars.length) return null;
  return (
    <div
      aria-live="polite"
      className={cn(
        "pointer-events-none absolute top-3 z-20 rounded-lg border bg-popover p-3 text-popover-foreground shadow-md",
        left ? "left-3" : "right-20",
      )}
    >
      <CandleState model={model} index={index} />
    </div>
  );
}
