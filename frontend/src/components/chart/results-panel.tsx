"use client";

import { useEffect, useState } from "react";

import type { ResultRow, Results } from "@/app/api/chart/results/route";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardAction } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ChartStrategy } from "@/lib/chart/strategy-view";
import { price } from "@/lib/format";
import { cn } from "@/lib/utils";

type Props = {
  strategy: ChartStrategy | null;
  /** query for /api/chart/results without day / period (mode, rules and options) */
  query: string | null;
  replayOn: boolean;
  selected: number | null;
  onSelect: (n: number | null) => void;
  onDay: (day: string) => void;
};

const hhmm = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);
const pts = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${price(Math.abs(n))}`;
const tone = (n: number | null | undefined) => (!n ? "text-muted-foreground" : n > 0 ? "text-up" : "text-down");
const pct = (r: number | null) => (r === null ? "–" : `${Math.round(r * 100)}%`);

function PointsBar({ value, max }: { value: number; max: number }) {
  const w = max ? Math.min(100, (Math.abs(value) / max) * 100) : 0;
  return (
    <div className="relative h-1.5 w-24 rounded-full bg-muted">
      <div className="absolute inset-y-0 left-1/2 w-px bg-border" />
      <div
        className={cn("absolute inset-y-0 rounded-full", value >= 0 ? "bg-up/80" : "bg-down/80")}
        style={value >= 0 ? { left: "50%", width: `${w / 2}%` } : { right: "50%", width: `${w / 2}%` }}
      />
    </div>
  );
}

function Stat({ label, value, className }: { label: string; value: React.ReactNode; className?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={cn("font-mono text-base font-semibold tabular-nums", className)}>{value}</span>
    </div>
  );
}

function PeriodTable({ data, onRow, rowHint }: { data: Results; onRow: (r: ResultRow) => void; rowHint: string }) {
  const max = Math.max(...data.rows.map((r) => Math.abs(r.points)), 1);
  const green = data.rows.filter((r) => r.points > 0).length;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        <Stat label="Net points" value={pts(data.total.points)} className={tone(data.total.points)} />
        <Stat label="Trades" value={data.total.trades} />
        <Stat label="Win rate" value={pct(data.total.win_rate)} />
        <Stat label="Green periods" value={`${green} / ${data.rows.length}`} />
        <Stat label="Avg per trade" value={data.total.trades ? pts(data.total.points / data.total.trades) : "–"} className={tone(data.total.points)} />
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{rowHint}</TableHead>
            <TableHead className="text-right">Trades</TableHead>
            <TableHead className="text-right">Wins</TableHead>
            <TableHead className="text-right">Losses</TableHead>
            <TableHead className="text-right">Win rate</TableHead>
            <TableHead className="text-right">Points</TableHead>
            <TableHead className="hidden md:table-cell" />
            <TableHead className="text-right">Running total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.rows.map((r) => (
            <TableRow key={r.key} className="cursor-pointer" onClick={() => onRow(r)}>
              <TableCell className="font-medium">{r.label}</TableCell>
              <TableCell className="text-right tabular-nums">{r.trades}</TableCell>
              <TableCell className="text-right text-up tabular-nums">{r.wins}</TableCell>
              <TableCell className="text-right text-down tabular-nums">{r.losses}</TableCell>
              <TableCell className="text-right tabular-nums">{pct(r.win_rate)}</TableCell>
              <TableCell className={cn("text-right font-mono tabular-nums", tone(r.points))}>{pts(r.points)}</TableCell>
              <TableCell className="hidden md:table-cell">
                <PointsBar value={r.points} max={max} />
              </TableCell>
              <TableCell className={cn("text-right font-mono tabular-nums", tone(r.cumulative))}>{pts(r.cumulative)}</TableCell>
            </TableRow>
          ))}
          {data.rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={8} className="text-center text-muted-foreground">
                No sessions in this period.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell>Total</TableCell>
            <TableCell className="text-right tabular-nums">{data.total.trades}</TableCell>
            <TableCell className="text-right tabular-nums">{data.total.wins}</TableCell>
            <TableCell className="text-right tabular-nums">{data.total.losses}</TableCell>
            <TableCell className="text-right tabular-nums">{pct(data.total.win_rate)}</TableCell>
            <TableCell className={cn("text-right font-mono tabular-nums", tone(data.total.points))}>{pts(data.total.points)}</TableCell>
            <TableCell className="hidden md:table-cell" />
            <TableCell />
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

function usePeriod(query: string | null, day: string | null, period: "month" | "year") {
  const [data, setData] = useState<Results | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!query || !day) return;
    const ac = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- show the skeleton while the period loads
    setData(null);
    (async () => {
      try {
        const res = await fetch(`/api/chart/results?${query}&day=${day}&period=${period}`, { signal: ac.signal });
        const body = (await res.json()) as Results & { detail?: string };
        if (!res.ok) throw new Error(body.detail ?? `Results failed (${res.status})`);
        setData(body);
        setError(null);
      } catch (e) {
        if (!ac.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => ac.abort();
  }, [query, day, period]);
  return { data, error };
}

/** Under the chart: the day's trades in detail, every day of the month, every month of the year. */
export function ResultsPanel({ strategy, query, replayOn, selected, onSelect, onDay }: Props) {
  const [tab, setTab] = useState("trades");
  const [monthDay, setMonthDay] = useState<string | null>(null);
  const day = strategy?.date ?? null;
  const monthOf = monthDay && day && monthDay.slice(0, 4) === day.slice(0, 4) ? monthDay : day;
  const month = usePeriod(tab === "month" ? query : null, monthOf, "month");
  const year = usePeriod(tab === "year" ? query : null, day, "year");

  if (!strategy || !query)
    return (
      <Card size="sm">
        <CardHeader>
          <CardTitle>Trades and results</CardTitle>
          <CardDescription>Pick a strategy in the toolbar&apos;s Strategy menu to see its trades, each day of the month and each month of the year here.</CardDescription>
        </CardHeader>
      </Card>
    );

  const s = strategy.summary;
  const trades = strategy.trades;
  return (
    <Card size="sm">
      <Tabs value={tab} onValueChange={setTab} className="gap-0">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {strategy.title}
            {replayOn && <Badge variant="secondary">Replay · so far</Badge>}
          </CardTitle>
          <CardDescription>
            {tab === "trades"
              ? `${strategy.date} · ${s.trades} trades · ${s.wins} wins · ${s.losses} losses · ${s.skipped} skipped`
              : tab === "month"
                ? `Every session of ${month.data?.title ?? "the month"}. Click a day to open it on the chart.`
                : `Every month of ${year.data?.title ?? "the year"} so far. Click a month to see its days.`}
          </CardDescription>
          <CardAction>
            <TabsList>
              <TabsTrigger value="trades">Trades</TabsTrigger>
              <TabsTrigger value="month">Month</TabsTrigger>
              <TabsTrigger value="year">Year</TabsTrigger>
            </TabsList>
          </CardAction>
        </CardHeader>
        <CardContent className="pt-4">
          <TabsContent value="trades" className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
              <Stat label="Net points" value={pts(s.points)} className={tone(s.points)} />
              <Stat label="Trades" value={s.trades} />
              <Stat label="Win rate" value={s.trades ? `${Math.round((s.wins / s.trades) * 100)}%` : "–"} />
              <Stat label="Best" value={trades.length ? pts(Math.max(...trades.map((t) => t.points ?? 0))) : "–"} className="text-up" />
              <Stat label="Worst" value={trades.length ? pts(Math.min(...trades.map((t) => t.points ?? 0))) : "–"} className="text-down" />
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Side</TableHead>
                  <TableHead>Entry</TableHead>
                  <TableHead className="text-right">Price</TableHead>
                  <TableHead className="text-right">Level</TableHead>
                  <TableHead className="text-right">Take-profit</TableHead>
                  <TableHead className="text-right">Stop</TableHead>
                  <TableHead>Exit</TableHead>
                  <TableHead className="text-right">Price</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead className="text-right">Held</TableHead>
                  <TableHead className="text-right">Points</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {trades.map((t, k) => {
                  const n = k + 1;
                  const open = t.exit_time === null;
                  return (
                    <TableRow
                      key={`${t.entry_time}-${k}`}
                      data-state={selected === n ? "selected" : undefined}
                      className="cursor-pointer"
                      onClick={() => onSelect(selected === n ? null : n)}
                    >
                      <TableCell className="text-muted-foreground tabular-nums">{n}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn("font-mono", t.side === "up" ? "border-up/40 text-up" : "border-down/40 text-down")}>
                          {t.side === "up" ? "BUY" : "SELL"} {t.rule}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono tabular-nums">{hhmm(t.entry_time)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{price(t.entry_price)}</TableCell>
                      <TableCell className="text-right font-mono text-muted-foreground tabular-nums">{price(t.level)}</TableCell>
                      <TableCell className="text-right font-mono text-up tabular-nums">{price(t.take_profit)}</TableCell>
                      <TableCell className="text-right font-mono text-down tabular-nums">{price(t.stop)}</TableCell>
                      <TableCell className="font-mono tabular-nums">{open ? "–" : hhmm(t.exit_time!)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{open ? "–" : price(t.exit_price!)}</TableCell>
                      <TableCell>
                        <Badge variant={open ? "secondary" : "outline"} className={cn(!open && (t.outcome === "target" ? "text-up" : t.outcome === "eod" ? "text-muted-foreground" : "text-down"))}>
                          {open ? "Open" : t.outcome === "target" ? "Target" : t.outcome === "eod" ? "Day end" : "Stop"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground tabular-nums">{open ? "–" : `${Math.round((t.exit_time! - t.entry_time) / 60)}m`}</TableCell>
                      <TableCell className={cn("text-right font-mono font-semibold tabular-nums", tone(t.points))}>
                        {t.points === null ? "–" : pts(t.points)}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {trades.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={12} className="text-center text-muted-foreground">
                      No trades {replayOn ? "yet" : "this session"}.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
              {trades.length > 0 && (
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={11}>Total</TableCell>
                    <TableCell className={cn("text-right font-mono tabular-nums", tone(s.points))}>{pts(s.points)}</TableCell>
                  </TableRow>
                </TableFooter>
              )}
            </Table>
          </TabsContent>
          <TabsContent value="month">
            {month.error ? (
              <p className="text-sm text-down">{month.error}</p>
            ) : month.data ? (
              <PeriodTable data={month.data} rowHint="Day" onRow={(r) => onDay(r.key)} />
            ) : (
              <Skeleton className="h-64" />
            )}
          </TabsContent>
          <TabsContent value="year">
            {year.error ? (
              <p className="text-sm text-down">{year.error}</p>
            ) : year.data ? (
              <PeriodTable
                data={year.data}
                rowHint="Month"
                onRow={(r) => {
                  setMonthDay(`${r.key}-01`);
                  setTab("month");
                }}
              />
            ) : (
              <Skeleton className="h-64" />
            )}
          </TabsContent>
        </CardContent>
      </Tabs>
    </Card>
  );
}
