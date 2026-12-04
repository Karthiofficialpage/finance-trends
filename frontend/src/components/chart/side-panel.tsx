"use client";

import { useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { technicalSummary, type Verdict } from "@/lib/chart/indicators";
import { price } from "@/lib/format";
import type { Advice, Check } from "@/lib/chart/advisor";
import type { ChartStrategy } from "@/lib/chart/strategy-view";
import type { Candles, ChartBar, ChartInsights } from "@/lib/types";

import type { StrategyMode } from "./settings";
import { cn } from "@/lib/utils";

type Props = {
  tab: string;
  onTab: (t: string) => void;
  bars: ChartBar[];
  candles: Candles;
  tf: string;
  strategy: ChartStrategy | null;
  advice: Advice | { ok: false; message: string };
  strategyMode: StrategyMode;
  replayOn: boolean;
};

const pct = (v: number | null | undefined, digits = 2) =>
  v == null ? "–" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}%`;
const toneOf = (v: number | null | undefined) => (v == null || v === 0 ? "text-muted-foreground" : v > 0 ? "text-up" : "text-down");
const hhmm = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);

function Section({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <section className="border-b px-3 py-2.5 last:border-b-0">
      <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
      {note && <p className="mt-1.5 text-[11px] text-muted-foreground">{note}</p>}
    </section>
  );
}

function Row({ k, v, className }: { k: string; v: React.ReactNode; className?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-0.5 text-sm">
      <span className="text-muted-foreground">{k}</span>
      <span className={cn("font-mono tabular-nums", className)}>{v}</span>
    </div>
  );
}

/** Small horizontal bars, centred on zero when values can be negative. */
function Bars({ rows, unit = "%", signed = true }: { rows: { label: string; value: number | null; sub?: string }[]; unit?: string; signed?: boolean }) {
  const max = Math.max(...rows.map((r) => Math.abs(r.value ?? 0)), 1e-9);
  return (
    <div className="flex flex-col gap-0.5">
      {rows.map((r) => {
        const v = r.value ?? 0;
        const w = (Math.abs(v) / max) * (signed ? 50 : 100);
        return (
          <div key={r.label} className="grid grid-cols-[42px_1fr_64px] items-center gap-2 text-xs">
            <span className="text-muted-foreground">{r.label}</span>
            <div className="relative h-3 rounded-sm bg-muted/60">
              {signed && <div className="absolute inset-y-0 left-1/2 w-px bg-border" />}
              <div
                className={cn("absolute inset-y-0 rounded-sm", signed ? (v >= 0 ? "bg-up/70" : "bg-down/70") : "bg-primary/60")}
                style={signed ? { left: v >= 0 ? "50%" : `${50 - w}%`, width: `${w}%` } : { left: 0, width: `${w}%` }}
              />
            </div>
            <span className={cn("text-right font-mono tabular-nums", signed && toneOf(r.value))} title={r.sub}>
              {r.value == null ? "–" : signed ? pct(r.value, unit === "%" ? 2 : 1) : `${r.value.toFixed(1)}${unit}`}
            </span>
          </div>
        );
      })}
    </div>
  );
}

const VERDICT_TONE: Record<Verdict, string> = {
  "Strong sell": "text-down",
  Sell: "text-down",
  Neutral: "text-muted-foreground",
  Buy: "text-up",
  "Strong buy": "text-up",
};

function Gauge({ verdict, label }: { verdict: Verdict; label: string }) {
  const steps: Verdict[] = ["Strong sell", "Sell", "Neutral", "Buy", "Strong buy"];
  const i = steps.indexOf(verdict);
  return (
    <div className="flex flex-col items-center gap-1">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <div className="flex gap-0.5">
        {steps.map((st, k) => (
          <div
            key={st}
            className={cn(
              "h-1.5 w-5 rounded-full",
              k === i ? (k < 2 ? "bg-down" : k > 2 ? "bg-up" : "bg-muted-foreground") : "bg-muted",
            )}
          />
        ))}
      </div>
      <span className={cn("text-sm font-semibold", VERDICT_TONE[verdict])}>{verdict}</span>
    </div>
  );
}

function Insights({ candles }: { candles: Candles }) {
  const [data, setData] = useState<ChartInsights | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<"classic" | "fibonacci" | "camarilla">("classic");
  const [which, setWhich] = useState<"next" | "today">("next");

  useEffect(() => {
    const ac = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/chart/insights?candles=${candles}`, { signal: ac.signal });
        const body = (await res.json()) as ChartInsights & { detail?: string };
        if (!res.ok) throw new Error(body.detail ?? `Insights failed (${res.status})`);
        setData(body);
        setError(null);
      } catch (e) {
        if (!ac.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => ac.abort();
  }, [candles]);

  if (error) return <p className="p-3 text-sm text-down">{error}</p>;
  if (!data) return <p className="p-3 text-sm text-muted-foreground">Reading the history…</p>;
  if (!data.ok) return <p className="p-3 text-sm text-muted-foreground">{data.message}</p>;

  const piv = (which === "next" ? data.pivots_next : data.pivots_today)[kind];
  const r52 = data.range52;
  return (
    <div>
      <Section title={`Last session · ${data.day}`}>
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-2xl font-semibold tabular-nums">{price(data.last.close)}</span>
          <span className={cn("font-mono text-sm tabular-nums", toneOf(data.last.change))}>
            {data.last.change >= 0 ? "+" : "−"}
            {price(Math.abs(data.last.change))} ({pct(data.last.change_pct)})
          </span>
        </div>
        <div className="mt-1 grid grid-cols-2 gap-x-4">
          <Row k="Open" v={price(data.last.open)} />
          <Row k="Prev close" v={price(data.prev.close)} />
          <Row k="High" v={price(data.last.high)} />
          <Row k="Low" v={price(data.last.low)} />
        </div>
        <Row
          k="Streak"
          v={data.streak === 0 ? "flat" : `${Math.abs(data.streak)} ${data.streak > 0 ? "up" : "down"} day${Math.abs(data.streak) > 1 ? "s" : ""}`}
          className={toneOf(data.streak)}
        />
      </Section>

      <Section title="Performance">
        <div className="grid grid-cols-4 gap-1">
          {Object.entries(data.performance).map(([k, v]) => (
            <div key={k} className="rounded-md bg-muted/50 px-1.5 py-1 text-center">
              <div className="text-[10px] text-muted-foreground">{k}</div>
              <div className={cn("font-mono text-xs tabular-nums", toneOf(v))}>{pct(v, 1)}</div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="52-week range">
        <div className="flex justify-between font-mono text-xs tabular-nums">
          <span>{price(r52.low)}</span>
          <span>{price(r52.high)}</span>
        </div>
        <div className="relative my-1 h-1.5 rounded-full bg-gradient-to-r from-down/60 via-muted to-up/60">
          {r52.position != null && (
            <div className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-foreground" style={{ left: `${r52.position}%` }} />
          )}
        </div>
        <Row k="Position in range" v={r52.position == null ? "–" : `${r52.position.toFixed(0)}%`} />
        <Row k="All-time high" v={`${price(data.all_time.high)} · ${data.all_time.date}`} />
      </Section>

      <Section title="Pivot points">
        <div className="mb-1.5 flex flex-wrap gap-1 text-xs">
          {(["next", "today"] as const).map((w) => (
            <button key={w} type="button" onClick={() => setWhich(w)} className={cn("rounded px-1.5 py-0.5", which === w ? "bg-secondary" : "text-muted-foreground hover:bg-muted")}>
              {w === "next" ? "Next session" : `${data.day}`}
            </button>
          ))}
          <span className="mx-0.5 text-border">|</span>
          {(["classic", "fibonacci", "camarilla"] as const).map((k) => (
            <button key={k} type="button" onClick={() => setKind(k)} className={cn("rounded px-1.5 py-0.5 capitalize", kind === k ? "bg-secondary" : "text-muted-foreground hover:bg-muted")}>
              {k}
            </button>
          ))}
        </div>
        {Object.entries(piv).map(([k, v]) => (
          <Row key={k} k={k} v={v == null ? "–" : price(v)} className={k.startsWith("R") ? "text-down" : k.startsWith("S") ? "text-up" : "font-semibold"} />
        ))}
        <p className="mt-1 text-[11px] text-muted-foreground">
          Add “Pivot points (daily)” under Indicators to draw them on every session.
        </p>
      </Section>

      <Section title="Volatility" note="ATR: the average daily range including the overnight gap.">
        <Row k="ATR (14 days)" v={`${price(data.volatility.atr14)} · ${data.volatility.atr14_pct.toFixed(2)}%`} />
        <Row k="Avg high-low (20 days)" v={price(data.volatility.range20)} />
        <Row k="Annualized (20 days)" v={`${data.volatility.annualized20.toFixed(1)}%`} />
        {data.opening.range15 != null && (
          <Row k="First 15 min range" v={`${price(data.opening.range15)} · ${data.opening.share_of_day?.toFixed(0)}% of the day`} />
        )}
      </Section>

      <Section title="Opening gaps · last year">
        <Row k="Last gap" v={`${data.gaps.last >= 0 ? "+" : "−"}${price(Math.abs(data.gaps.last))} (${pct(data.gaps.last_pct)})`} className={toneOf(data.gaps.last)} />
        <Row k="Average size" v={data.gaps.avg_abs == null ? "–" : price(data.gaps.avg_abs)} />
        <Row k="Gap ups" v={data.gaps.up_share == null ? "–" : `${data.gaps.up_share}%`} />
        <Row k="Filled the same day" v={data.gaps.fill_rate == null ? "–" : `${data.gaps.fill_rate}%`} />
      </Section>

      {data.profile.length > 0 && (
        <Section title="When the day's high and low are made" note={`Share of the last ${data.opening.days ?? ""} sessions whose high / low fell in each half hour.`}>
          <div className="grid grid-cols-[42px_1fr_1fr] gap-x-2 text-[10px] text-muted-foreground">
            <span />
            <span>High</span>
            <span>Low</span>
          </div>
          {data.profile.map((p) => {
            const max = Math.max(...data.profile.map((x) => Math.max(x.high, x.low)), 1);
            return (
              <div key={p.label} className="grid grid-cols-[42px_1fr_1fr] items-center gap-x-2 text-xs" title={`Average range in this half hour: ${p.range} pts`}>
                <span className="font-mono text-muted-foreground">{p.label}</span>
                <div className="flex items-center gap-1">
                  <div className="h-2.5 rounded-sm bg-up/70" style={{ width: `${(p.high / max) * 80}%` }} />
                  <span className="font-mono text-[10px]">{p.high}%</span>
                </div>
                <div className="flex items-center gap-1">
                  <div className="h-2.5 rounded-sm bg-down/70" style={{ width: `${(p.low / max) * 80}%` }} />
                  <span className="font-mono text-[10px]">{p.low}%</span>
                </div>
              </div>
            );
          })}
        </Section>
      )}

      <Section title="Day of the week · 5 years" note="Average close-to-close change; hover for the share of up days.">
        <Bars rows={data.by_weekday.map((w) => ({ label: w.label, value: w.avg, sub: `${w.up}% up · ${w.days} days` }))} />
      </Section>

      <Section title="Month of the year · all history" note="Average monthly return; hover for the share of up months.">
        <Bars rows={data.by_month.map((m) => ({ label: m.label, value: m.avg, sub: `${m.up}% up · ${m.years} years` }))} />
      </Section>
    </div>
  );
}

function Technicals({ bars, tf }: { bars: ChartBar[]; tf: string }) {
  const t = useMemo(() => (bars.length > 30 ? technicalSummary(bars) : null), [bars]);
  if (!t) return <p className="p-3 text-sm text-muted-foreground">Not enough candles loaded yet.</p>;
  const act = (a: string) => (a === "Buy" ? "text-up" : a === "Sell" ? "text-down" : "text-muted-foreground");
  return (
    <div>
      <Section title={`Summary · ${tf} candles`} note="Each indicator and moving average read on the last loaded candle. A reading, not advice.">
        <div className="flex justify-around py-1">
          <Gauge verdict={t.oscVerdict} label="Oscillators" />
          <Gauge verdict={t.overall} label="Overall" />
          <Gauge verdict={t.maVerdict} label="Moving averages" />
        </div>
        <div className="mt-1 flex justify-center gap-3 text-xs">
          <span className="text-up">Buy {t.counts.buy}</span>
          <span className="text-muted-foreground">Neutral {t.counts.neutral}</span>
          <span className="text-down">Sell {t.counts.sell}</span>
        </div>
      </Section>
      <Section title="Oscillators">
        {t.oscillators.map((o) => (
          <div key={o.name} className="grid grid-cols-[1fr_auto_56px] gap-2 py-0.5 text-sm">
            <span className="text-muted-foreground">{o.name}</span>
            <span className="font-mono tabular-nums">{Number.isFinite(o.value) ? price(o.value) : "–"}</span>
            <span className={cn("text-right text-xs font-medium", act(o.action))}>{o.action}</span>
          </div>
        ))}
      </Section>
      <Section title="Moving averages">
        {t.movingAverages.map((o) => (
          <div key={o.name} className="grid grid-cols-[1fr_auto_56px] gap-2 py-0.5 text-sm">
            <span className="text-muted-foreground">{o.name}</span>
            <span className="font-mono tabular-nums">{price(o.value)}</span>
            <span className={cn("text-right text-xs font-medium", act(o.action))}>{o.action}</span>
          </div>
        ))}
      </Section>
    </div>
  );
}

function TradeRow({ t, scalp }: { t: ChartStrategy["trades"][number]; scalp?: boolean }) {
  const open = t.exit_time === null;
  return (
    <div className="border-b py-1.5 text-xs last:border-b-0">
      <div className="flex justify-between">
        <span className={cn("font-semibold", t.side === "up" ? "text-up" : "text-down")}>
          {scalp && "Scalp "}
          {t.side === "up" ? "BUY" : "SELL"} {hhmm(t.entry_time)} @ {price(t.entry_price)}
          {t.rule && !scalp && <span className="ml-1 font-normal text-muted-foreground">{t.rule}</span>}
        </span>
        <span className={cn("font-mono", toneOf(t.points))}>
          {t.points === null ? "–" : `${t.points >= 0 ? "+" : "−"}${price(Math.abs(t.points))}`}
          {open && " open"}
        </span>
      </div>
      <div className="text-muted-foreground">
        {!scalp && `Level ${price(t.level)} · `}take-profit {price(t.take_profit)} · stop {price(t.stop)} ·{" "}
        {open
          ? "still open"
          : `${t.outcome === "target" ? "target hit" : t.outcome === "eod" ? "closed at day end" : "stopped"} ${hhmm(t.exit_time!)} @ ${price(t.exit_price!)}`}
      </div>
    </div>
  );
}

function Strategy({ v, mode, replayOn }: { v: ChartStrategy | null; mode: StrategyMode; replayOn: boolean }) {
  if (!v)
    return (
      <p className="p-3 text-sm text-muted-foreground">
        {mode === "off" ? (
          <>
            Pick a strategy in the toolbar&apos;s <b>Strategy</b> menu: the Working Strategy, or any rule set with all the Strategy
            replay options. It runs on the session at the right edge of the chart; scroll to another day to see that one.
          </>
        ) : (
          "Loading the strategy for this session…"
        )}{" "}
        Use <b>Replay</b> to cut the chart at any candle and play it forward with BUY / SELL alerts.
      </p>
    );
  return (
    <div>
      <Section title={`${v.title} · ${v.date}${replayOn ? " · so far" : ""}`}>
        {v.steps.map((st) => (
          <p key={st} className="mb-1 text-xs text-muted-foreground">
            {st}
          </p>
        ))}
        <div className="mt-1 grid grid-cols-2 gap-x-4">
          <Row k="Trades" v={v.summary.trades} />
          <Row k="Wins" v={v.summary.wins} />
          <Row k="Losses" v={v.summary.losses} />
          <Row k="Skipped" v={v.summary.skipped} />
        </div>
        <Row k="Points" v={`${v.summary.points >= 0 ? "+" : "−"}${price(Math.abs(v.summary.points))}`} className={toneOf(v.summary.points)} />
      </Section>
      <Section title="Trades">
        {v.trades.length === 0 && <p className="text-sm text-muted-foreground">No trades {replayOn ? "yet" : "this session"}.</p>}
        {v.trades.map((t) => (
          <TradeRow key={`${t.entry_time}-${t.side}-${t.exit_time ?? "open"}`} t={t} />
        ))}
      </Section>
      {v.scalp.length > 0 && (
        <Section title="Scalp">
          {v.scalp.map((t) => (
            <TradeRow key={`s${t.entry_time}`} t={t} scalp />
          ))}
        </Section>
      )}
      {v.skips.length > 0 && (
        <Section title={`Skipped signals (${v.skips.length})`}>
          {v.skips.slice(0, 40).map((k, i) => (
            <div key={`${k.time}-${k.rule}-${i}`} className="py-0.5 text-xs">
              <span className="font-mono text-muted-foreground">{hhmm(k.time)}</span>{" "}
              <span className={k.side === "up" ? "text-up" : "text-down"}>{k.side === "up" ? "buy" : "sell"}</span> @ {price(k.price)} ·{" "}
              <b>{k.rule}</b> {k.reason}
            </div>
          ))}
        </Section>
      )}
    </div>
  );
}

const GROUPS: Check["group"][] = ["Strategy", "Trend", "Momentum", "Levels", "Mean reversion", "Pattern"];

function Advisor({ a, tf, replayOn }: { a: Props["advice"]; tf: string; replayOn: boolean }) {
  if (!a.ok) return <p className="p-3 text-sm text-muted-foreground">{a.message}</p>;
  const pos = (a.score + 100) / 2;
  const scoreTone = a.score >= 15 ? "text-up" : a.score <= -15 ? "text-down" : "text-muted-foreground";
  return (
    <div>
      <Section title={`Advisor · ${tf} candles${replayOn ? " · at the replay cut" : ""}`}>
        <div className="flex items-baseline justify-between">
          <span className={cn("text-lg font-semibold", scoreTone)}>{a.bias}</span>
          <span className={cn("font-mono text-sm tabular-nums", scoreTone)}>
            {a.score > 0 ? "+" : ""}
            {a.score}
          </span>
        </div>
        <div className="relative my-1.5 h-2 rounded-full bg-gradient-to-r from-down/70 via-muted to-up/70">
          <div className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-foreground shadow" style={{ left: `${pos}%` }} />
        </div>
        <div className="flex justify-between text-[10px] text-muted-foreground">
          <span>Bearish</span>
          <span>Neutral</span>
          <span>Bullish</span>
        </div>
        <div className="mt-2 flex flex-wrap gap-1 text-[11px]">
          <span className="rounded bg-muted px-1.5 py-0.5">Confidence: {a.confidence}</span>
          <span className="rounded bg-muted px-1.5 py-0.5" title={a.regime.detail}>
            {a.regime.label}
          </span>
          <span className="rounded bg-muted px-1.5 py-0.5">ATR {price(a.atr)}</span>
        </div>
        <p className="mt-2 text-sm leading-snug">{a.headline}</p>
        <p className="mt-1 text-[11px] text-muted-foreground">{a.regime.detail}</p>
      </Section>

      {a.scenarios.length > 0 && (
        <Section title="Scenarios" note="Triggers on a candle close. Stop: the broken level (strategy) or 1 ATR past the trigger.">
          <div className="flex flex-col gap-1.5">
            {a.scenarios.map((sc) => (
              <div key={sc.side} className="flex flex-col gap-1.5 rounded-lg bg-muted/40 p-2.5 text-xs ring-1 ring-foreground/5">
                <div className="flex items-start gap-2">
                  <Badge variant="outline" className={cn("shrink-0", sc.side === "up" ? "border-up/40 text-up" : "border-down/40 text-down")}>
                    {sc.side === "up" ? "Long" : "Short"}
                  </Badge>
                  <span className="leading-snug font-medium">If {sc.triggerLabel}</span>
                </div>
                <div className="grid grid-cols-3 gap-1 font-mono tabular-nums">
                  <span>
                    <span className="text-muted-foreground">TP </span>
                    {price(sc.target)}
                  </span>
                  <span>
                    <span className="text-muted-foreground">SL </span>
                    {price(sc.stop)}
                  </span>
                  <span>
                    <span className="text-muted-foreground">R:R </span>
                    {sc.rr.toFixed(1)}
                  </span>
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {pts(sc.trigger - a.close)} pts from the last close · target: {sc.targetLabel}
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section title="Key levels">
        {a.above
          .slice()
          .reverse()
          .map((l) => (
            <div key={`a${l.price}`} className="grid grid-cols-[1fr_auto_64px] gap-2 py-0.5 text-xs">
              <span className="truncate text-muted-foreground" title={l.label}>
                {l.label}
              </span>
              <span className="font-mono text-down tabular-nums">{price(l.price)}</span>
              <span className="text-right font-mono text-muted-foreground tabular-nums">+{price(l.dist)}</span>
            </div>
          ))}
        <div className="my-1 grid grid-cols-[1fr_auto] gap-2 rounded bg-muted px-1.5 py-0.5 text-xs font-semibold">
          <span>Last close</span>
          <span className="font-mono tabular-nums">{price(a.close)}</span>
        </div>
        {a.below.map((l) => (
          <div key={`b${l.price}`} className="grid grid-cols-[1fr_auto_64px] gap-2 py-0.5 text-xs">
            <span className="truncate text-muted-foreground" title={l.label}>
              {l.label}
            </span>
            <span className="font-mono text-up tabular-nums">{price(l.price)}</span>
            <span className="text-right font-mono text-muted-foreground tabular-nums">−{price(l.dist)}</span>
          </div>
        ))}
      </Section>

      {GROUPS.map((g) => {
        const list = a.checks.filter((c) => c.group === g);
        if (!list.length) return null;
        return (
          <Section key={g} title={g}>
            {list.map((c) => (
              <div key={c.name} className="border-b py-1.5 text-xs last:border-b-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      "flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white",
                      c.dir > 0 ? "bg-up" : c.dir < 0 ? "bg-down" : "bg-muted-foreground/60",
                    )}
                  >
                    {c.dir > 0 ? "▲" : c.dir < 0 ? "▼" : "•"}
                  </span>
                  <span className="font-medium">{c.name}</span>
                  {c.weight > 0 && <span className="ml-auto text-[10px] text-muted-foreground">weight {c.weight.toFixed(1)}</span>}
                </div>
                <p className="mt-0.5 text-muted-foreground">{c.detail}</p>
                {c.evidence && (
                  <p className="mt-0.5 text-[10px]">
                    <span className={c.evidence.up >= 55 ? "text-up" : c.evidence.up <= 45 ? "text-down" : "text-muted-foreground"}>
                      Higher {a.horizon} candles later {c.evidence.up}% of the time
                    </span>
                    <span className="text-muted-foreground">
                      {" "}
                      · avg {pts(c.evidence.avg)} pts · {c.evidence.n.toLocaleString()} cases in the loaded candles
                    </span>
                  </p>
                )}
              </div>
            ))}
          </Section>
        );
      })}
      <p className="px-3 pb-3 text-[11px] text-muted-foreground">
        A reading of past candles with well-known methods, not trading advice. Evidence counts come from the candles loaded in the chart;
        load more history for more cases. Use Replay to check how a reading played out.
      </p>
    </div>
  );
}

const pts = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${price(Math.abs(n))}`;

/** The panel beside the chart: Insights from the whole history, a technical summary of the loaded candles, the strategy's day. */
export function SidePanel({ tab, onTab, bars, candles, tf, strategy, advice, strategyMode, replayOn }: Props) {
  return (
    <aside className="hidden w-[320px] shrink-0 flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 lg:flex">
      <Tabs value={tab} onValueChange={onTab} className="flex min-h-0 flex-1 flex-col gap-0">
        <TabsList className="m-2 grid w-auto grid-cols-4">
          <TabsTrigger value="advisor">Advisor</TabsTrigger>
          <TabsTrigger value="insights">Insights</TabsTrigger>
          <TabsTrigger value="technicals">Technicals</TabsTrigger>
          <TabsTrigger value="strategy">Strategy</TabsTrigger>
        </TabsList>
        <div className="h-[calc(100vh-235px)] min-h-[440px] overflow-y-auto">
          <TabsContent value="advisor">
            <Advisor a={advice} tf={tf} replayOn={replayOn} />
          </TabsContent>
          <TabsContent value="insights">
            <Insights candles={candles} />
          </TabsContent>
          <TabsContent value="technicals">
            <Technicals bars={bars} tf={tf} />
          </TabsContent>
          <TabsContent value="strategy">
            <Strategy v={strategy} mode={strategyMode} replayOn={replayOn} />
          </TabsContent>
        </div>
      </Tabs>
    </aside>
  );
}
