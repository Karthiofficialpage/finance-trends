"use client";

import { ArrowDownRightIcon, ArrowUpRightIcon, MinusIcon } from "lucide-react";

import type { ChartStrategy } from "@/lib/chart/strategy-view";
import { price } from "@/lib/format";
import type { ChartBar } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Per-candle readings the card shows, computed once per set of candles. */
export type CandleContext = {
  ema20: number[];
  vwap: number[];
  atr: number[];
  rsi: number[];
  volAvg: number[];
  patterns: Map<number, string>;
  /** previous session high / low per candle (intraday) */
  pdh: number[];
  pdl: number[];
};

type Props = {
  bars: ChartBar[];
  index: number;
  ctx: CandleContext;
  strategy: ChartStrategy | null;
  intraday: boolean;
  tfLabel: string;
  side: "left" | "right";
};

const sgn = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "");
const pts = (n: number) => `${sgn(n)}${price(Math.abs(n))}`;
const tone = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "text-muted-foreground");
const when = (t: number, intraday: boolean) => {
  const d = new Date(t * 1000);
  const day = d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
  return intraday ? `${day} · ${d.toISOString().slice(11, 16)} IST` : day;
};

function Row({ k, v, className }: { k: string; v: React.ReactNode; className?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground">{k}</span>
      <span className={cn("font-mono tabular-nums", className)}>{v}</span>
    </div>
  );
}

/** The candle drawn to scale: wicks and body as parts of its range, with the share of each. */
function Anatomy({ b }: { b: ChartBar }) {
  const range = b.high - b.low || 1;
  const top = Math.max(b.open, b.close);
  const bot = Math.min(b.open, b.close);
  const up = b.close >= b.open;
  const pct = (x: number) => (x / range) * 100;
  const upper = pct(b.high - top);
  const body = Math.max(pct(top - bot), 1.5);
  return (
    <div className="flex items-stretch gap-3">
      <div className="relative h-24 w-5 shrink-0">
        <div className="absolute left-1/2 h-full w-px -translate-x-1/2 bg-muted-foreground/60" />
        <div
          className={cn("absolute inset-x-0 rounded-[2px]", up ? "bg-up" : "bg-down")}
          style={{ top: `${upper}%`, height: `${body}%` }}
        />
      </div>
      <div className="flex flex-1 flex-col justify-between text-[11px]">
        <Row k="Upper wick" v={`${price(b.high - top)} · ${pct(b.high - top).toFixed(0)}%`} />
        <Row k="Body" v={`${price(top - bot)} · ${pct(top - bot).toFixed(0)}%`} />
        <Row k="Lower wick" v={`${price(bot - b.low)} · ${pct(bot - b.low).toFixed(0)}%`} />
        <Row k="Range" v={price(range)} />
      </div>
    </div>
  );
}

/** What a candle looked like and where it stood: shown while the crosshair is on it. */
export function CandleCard({ bars, index, ctx, strategy, intraday, tfLabel, side }: Props) {
  const b = bars[index];
  if (!b) return null;
  const prev = index > 0 ? bars[index - 1] : undefined;
  const chg = prev ? b.close - prev.close : b.close - b.open;
  const chgPct = prev ? (chg / prev.close) * 100 : 0;
  const color = b.close > b.open ? "Green" : b.close < b.open ? "Red" : "Doji";
  const range = b.high - b.low;
  const body = Math.abs(b.close - b.open);
  const atr = ctx.atr[index];
  const rsi = ctx.rsi[index];
  const e20 = ctx.ema20[index];
  const vw = ctx.vwap[index];
  const pattern = ctx.patterns.get(b.time);
  const closePos = range ? ((b.close - b.low) / range) * 100 : 50;

  // strategy context: where this close sits on the grid, and what happened on this candle
  const s = strategy && b.time >= strategy.from && b.time <= strategy.sessionEnd ? strategy : null;
  let grid: { level: number; inRange: boolean; upLine: number; dnLine: number } | null = null;
  if (s && s.anchor !== null && s.grid > 0) {
    const k = Math.round((b.close - s.anchor) / s.grid);
    const level = s.anchor + k * s.grid;
    const inRange = Math.abs(b.close - level) <= s.band;
    const up = s.anchor + Math.floor((b.close - s.band - s.anchor) / s.grid + 1) * s.grid + s.band;
    const dn = s.anchor + Math.ceil((b.close + s.band - s.anchor) / s.grid - 1) * s.grid - s.band;
    grid = { level, inRange, upLine: up, dnLine: dn };
  }
  const events = s
    ? [
        ...s.trades.filter((t) => t.entry_time === b.time).map((t) => ({ tone: t.side === "up" ? "text-up" : "text-down", text: `${t.side === "up" ? "BUY" : "SELL"} ${price(t.entry_price)} · TP ${price(t.take_profit)} · stop ${price(t.stop)}` })),
        ...s.trades
          .filter((t) => t.exit_time === b.time)
          .map((t) => ({ tone: tone(t.points ?? 0), text: `Exit ${t.outcome === "target" ? "at target" : t.outcome === "eod" ? "at day end" : "stopped"} ${price(t.exit_price ?? 0)} · ${pts(t.points ?? 0)} pts` })),
        ...s.skips.filter((k) => k.time === b.time).map((k) => ({ tone: "text-muted-foreground", text: `Skipped ${k.side === "up" ? "buy" : "sell"} (${k.rule}): ${k.reason}` })),
      ]
    : [];

  const pos = (label: string, ref: number) =>
    Number.isFinite(ref) ? (
      <Row k={label} v={`${b.close >= ref ? "above" : "below"} ${price(ref)} (${pts(b.close - ref)})`} className={b.close >= ref ? "text-up" : "text-down"} />
    ) : null;

  return (
    <div
      className={cn(
        "pointer-events-none absolute top-2 z-20 w-[290px] overflow-hidden rounded-xl bg-card/95 ring-1 ring-foreground/10 text-xs shadow-xl backdrop-blur",
        side === "right" ? "right-2" : "left-2 top-[120px]",
      )}
      role="status"
      aria-label="Candle details"
    >
      <div className={cn("flex items-center gap-2 border-b px-3 py-2", color === "Green" ? "bg-up/10" : color === "Red" ? "bg-down/10" : "bg-muted")}>
        <span className={cn("flex size-6 items-center justify-center rounded-full", color === "Green" ? "bg-up text-white" : color === "Red" ? "bg-down text-white" : "bg-muted-foreground text-white")}>
          {color === "Green" ? <ArrowUpRightIcon className="size-3.5" /> : color === "Red" ? <ArrowDownRightIcon className="size-3.5" /> : <MinusIcon className="size-3.5" />}
        </span>
        <div className="min-w-0">
          <div className="font-semibold">
            {color} candle · {tfLabel}
          </div>
          <div className="truncate text-[11px] text-muted-foreground">{when(b.time, intraday)}</div>
        </div>
        <div className={cn("ml-auto text-right font-mono tabular-nums", tone(chg))}>
          <div className="font-semibold">{pts(chg)}</div>
          <div className="text-[11px]">{sgn(chgPct)}{Math.abs(chgPct).toFixed(2)}%</div>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1 border-b px-3 py-2 text-center">
        {(
          [
            ["Open", b.open],
            ["High", b.high],
            ["Low", b.low],
            ["Close", b.close],
          ] as const
        ).map(([k, v]) => (
          <div key={k}>
            <div className="text-[10px] text-muted-foreground uppercase">{k}</div>
            <div className="font-mono text-[11px] font-semibold tabular-nums">{price(v)}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2 px-3 py-2">
        <Anatomy b={b} />
        <div className="flex flex-col gap-0.5">
          {pattern && <Row k="Pattern" v={pattern} className="font-sans font-semibold" />}
          <Row k="Close in range" v={`${closePos.toFixed(0)}% ${closePos >= 70 ? "(near the high)" : closePos <= 30 ? "(near the low)" : ""}`} />
          {Number.isFinite(atr) && <Row k="Range vs ATR 14" v={`${(range / atr).toFixed(2)}×${range > 1.8 * atr ? " · wide" : range < 0.5 * atr ? " · quiet" : ""}`} />}
          {range > 0 && <Row k="Body share" v={`${((body / range) * 100).toFixed(0)}% ${body / range > 0.7 ? "· strong" : body / range < 0.2 ? "· indecisive" : ""}`} />}
          {Number.isFinite(rsi) && <Row k="RSI 14" v={`${rsi.toFixed(1)}${rsi >= 70 ? " · overbought" : rsi <= 30 ? " · oversold" : ""}`} className={rsi >= 55 ? "text-up" : rsi <= 45 ? "text-down" : ""} />}
          {b.volume ? <Row k="Volume" v={`${Intl.NumberFormat("en", { notation: "compact" }).format(b.volume)}${ctx.volAvg[index] ? ` · ${(b.volume / ctx.volAvg[index]).toFixed(1)}× avg` : ""}`} /> : null}
        </div>
        <div className="flex flex-col gap-0.5 border-t pt-2">
          {pos("vs EMA 20", e20)}
          {intraday && pos("vs VWAP", vw)}
          {intraday && pos("vs prev day high", ctx.pdh[index])}
          {intraday && pos("vs prev day low", ctx.pdl[index])}
        </div>
        {grid && s && (
          <div className="flex flex-col gap-0.5 border-t pt-2">
            <div className="font-semibold text-anchor">{s.title}</div>
            <Row k="Nearest level" v={`${price(grid.level)} · ${grid.inRange ? `inside its ±${s.band}` : "outside its range"}`} />
            <Row k="BUY on a close ≥" v={`${price(grid.upLine)} (${pts(grid.upLine - b.close)})`} className="text-up" />
            <Row k="SELL on a close ≤" v={`${price(grid.dnLine)} (${pts(grid.dnLine - b.close)})`} className="text-down" />
          </div>
        )}
        {events.length > 0 && (
          <div className="flex flex-col gap-0.5 border-t pt-2">
            {events.map((e) => (
              <div key={e.text} className={cn("font-medium", e.tone)}>
                {e.text}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
