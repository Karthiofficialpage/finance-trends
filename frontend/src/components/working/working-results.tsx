"use client";

import { ChevronRightIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { dayLabel, signed, tone } from "@/lib/format";
import type { PerformanceView, PeriodRow, WorkingDay, WorkingPerformance } from "@/lib/types";
import { cn } from "@/lib/utils";
import { workingSearch } from "@/lib/working";

import { DayResults } from "./working-trades";

export type ResultsTab = "day" | PerformanceView;

type Props = {
  day: WorkingDay;
  selected: number | null;
  onSelect: (i: number | null) => void;
  tab: ResultsTab;
  onTab: (t: ResultsTab) => void;
  goDay: (d: string) => void;
  /** where the month / 12 months / years tables come from, settings in the query (default: the Working Strategy's) */
  performanceUrl?: string;
};

const TABS: { id: ResultsTab; label: string }[] = [
  { id: "day", label: "Day" },
  { id: "month", label: "Month" },
  { id: "months", label: "12 months" },
  { id: "years", label: "Years" },
];

const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);
const int = (n: number) => n.toLocaleString("en-IN");

/** How the toolbar's settings did: the selected day's trades, its month by day, 12 months by month, every year. */
export function ResultsCard({ day, selected, onSelect, tab, onTab, goDay, performanceUrl }: Props) {
  // brokerage + slippage, charged on every trade in the month / 12 months / years views (as in the Strategy lab)
  const [cost, setCost] = useState(1);
  const [costDraft, setCostDraft] = useState<string | null>(null);
  const commitCost = () => {
    const n = Number(costDraft);
    if (costDraft !== null && costDraft.trim() !== "" && Number.isFinite(n)) setCost(Math.min(20, Math.max(0, n)));
    setCostDraft(null);
  };
  // drill down: a year opens its 12 months, a month its days, a day its trades on the chart
  const pick = (view: PerformanceView, row: PeriodRow) => {
    if (view === "years") {
      goDay(row.end);
      onTab("months");
    } else if (view === "months") {
      goDay(row.start);
      onTab("month");
    } else {
      goDay(row.key);
      onTab("day");
    }
  };
  return (
    <Card>
      <Tabs value={tab} onValueChange={(v) => onTab(v as ResultsTab)} className="gap-4">
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <CardTitle>Results</CardTitle>
            <CardDescription>
              The toolbar&apos;s settings replayed on {dayLabel(day.date, { year: "numeric" })}, its month, the 12
              months to it, and every year. Click a row to open it.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {tab !== "day" && (
              <Field orientation="horizontal" className="w-auto gap-2">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <FieldLabel
                      htmlFor="cost"
                      className="flex-none cursor-help whitespace-nowrap font-normal text-muted-foreground"
                    >
                      Cost / trade
                    </FieldLabel>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-64">
                    Brokerage and slippage, charged on every trade. Every points figure in this view is net of it. 0
                    shows the gross result.
                  </TooltipContent>
                </Tooltip>
                <InputGroup className="h-7 w-22">
                  <InputGroupInput
                    id="cost"
                    inputMode="decimal"
                    className="text-right font-mono tabular-nums"
                    value={costDraft ?? String(cost)}
                    onChange={(e) => setCostDraft(e.target.value)}
                    onBlur={commitCost}
                    onKeyDown={(e) => e.key === "Enter" && commitCost()}
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupText className="text-xs">pts</InputGroupText>
                  </InputGroupAddon>
                </InputGroup>
              </Field>
            )}
            <TabsList>
              {TABS.map((t) => (
                <TabsTrigger key={t.id} value={t.id}>
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        </CardHeader>
        <CardContent>
          <TabsContent value="day">
            <DayResults day={day} selected={selected} onSelect={onSelect} />
          </TabsContent>
          {(["month", "months", "years"] as const).map((v) => (
            <TabsContent key={v} value={v}>
              {tab === v && <Performance view={v} day={day} cost={cost} url={performanceUrl} onPick={(row) => pick(v, row)} />}
            </TabsContent>
          ))}
        </CardContent>
      </Tabs>
    </Card>
  );
}

function Performance({
  view,
  day,
  cost,
  url,
  onPick,
}: {
  view: PerformanceView;
  day: WorkingDay;
  cost: number;
  url?: string;
  onPick: (r: PeriodRow) => void;
}) {
  const [data, setData] = useState<WorkingPerformance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const base = url ?? `/api/working/performance?${workingSearch(day.date, day.params)}`;
  const query = `${base}&view=${view}&cost=${cost}`;

  useEffect(() => {
    abort.current?.abort();
    const ac = (abort.current = new AbortController());
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(query, { signal: ac.signal });
        const body = await res.json();
        if (!res.ok) throw new Error(body.detail ?? `Request failed: ${res.status}`);
        setData(body);
        setError(null);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError((e as Error).message);
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    }, 150);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [query]);

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Couldn&apos;t load the results</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }
  if (!data) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          {view === "years" ? "Replaying every day since 2015; the first run takes a few seconds…" : "Replaying…"}
        </div>
        <Skeleton className="h-16" />
        <Skeleton className="h-56" />
      </div>
    );
  }

  const t = data.total;
  const unit = view === "month" ? "day" : view === "months" ? "month" : "year";
  return (
    <div className={cn("flex flex-col gap-4 transition-opacity", loading && "opacity-60")}>
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">{data.title}</h3>
        <span className="text-xs text-muted-foreground">
          {t.sessions} sessions · by {unit}
        </span>
        {loading && <Spinner className="text-muted-foreground" />}
      </div>

      <dl className="grid grid-cols-2 divide-x divide-y rounded-lg border sm:grid-cols-4 sm:divide-y-0 lg:grid-cols-8">
        <Stat
          label={data.cost ? `Points, net of ${data.cost}/trade` : "Points (gross)"}
          value={signed(t.points)}
          className={tone(t.points)}
        />
        <Stat label="Trades" value={int(t.trades)} />
        <Stat label="Win rate" value={pct(t.win_rate)} sub={`${int(t.wins)} won · ${int(t.stops)} stopped`} />
        <Stat label="Avg / trade" value={t.avg === null ? "—" : signed(t.avg)} className={tone(t.avg ?? 0)} />
        <Stat
          label="Green days"
          value={t.traded_days ? pct(t.green_days / t.traded_days) : "—"}
          sub={`${int(t.green_days)} of ${int(t.traded_days)} traded`}
        />
        <Stat
          label="Max drawdown"
          value={signed(-data.max_drawdown)}
          sub="largest fall of the running total"
          className={data.max_drawdown ? "text-down" : ""}
        />
        <Stat
          label="Best day"
          value={data.best_day ? signed(data.best_day.points) : "—"}
          sub={data.best_day?.label}
          className={tone(data.best_day?.points ?? 0)}
        />
        <Stat
          label="Worst day"
          value={data.worst_day ? signed(data.worst_day.points) : "—"}
          sub={data.worst_day?.label}
          className={tone(data.worst_day?.points ?? 0)}
        />
      </dl>

      {data.rows.length > 0 && <PointsChart rows={data.rows} unit={unit} cost={data.cost} onPick={onPick} />}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="capitalize">{unit}</TableHead>
            <TableHead className="text-right">Trades</TableHead>
            <TableHead className="text-right">Target</TableHead>
            <TableHead className="text-right">Stop</TableHead>
            <TableHead className="text-right">Win rate</TableHead>
            <TableHead className="text-right">Avg / trade</TableHead>
            <TableHead className="text-right">Points</TableHead>
            <TableHead className="text-right">Running total</TableHead>
            <TableHead className="w-8" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.rows.map((r) => (
            <TableRow
              key={r.key}
              className={cn("group cursor-pointer", r.key === day.date && "bg-muted hover:bg-muted")}
              onClick={() => onPick(r)}
            >
              <TableCell className="font-medium">{r.label}</TableCell>
              <TableCell className="text-right font-mono tabular-nums">{int(r.trades)}</TableCell>
              <TableCell className="text-right font-mono tabular-nums">{int(r.wins)}</TableCell>
              <TableCell className="text-right font-mono tabular-nums">{int(r.stops)}</TableCell>
              <TableCell className="text-right font-mono tabular-nums">{pct(r.win_rate)}</TableCell>
              <TableCell className={cn("text-right font-mono tabular-nums", tone(r.avg ?? 0))}>
                {r.avg === null ? "—" : signed(r.avg)}
              </TableCell>
              <TableCell className={cn("text-right font-mono font-medium tabular-nums", tone(r.points))}>
                {r.trades ? signed(r.points) : "—"}
              </TableCell>
              <TableCell className={cn("text-right font-mono tabular-nums", tone(r.cumulative))}>
                {signed(r.cumulative)}
              </TableCell>
              <TableCell>
                <ChevronRightIcon className="size-4 text-muted-foreground opacity-0 group-hover:opacity-100" />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell>Total</TableCell>
            <TableCell className="text-right font-mono tabular-nums">{int(t.trades)}</TableCell>
            <TableCell className="text-right font-mono tabular-nums">{int(t.wins)}</TableCell>
            <TableCell className="text-right font-mono tabular-nums">{int(t.stops)}</TableCell>
            <TableCell className="text-right font-mono tabular-nums">{pct(t.win_rate)}</TableCell>
            <TableCell className={cn("text-right font-mono tabular-nums", tone(t.avg ?? 0))}>
              {t.avg === null ? "—" : signed(t.avg)}
            </TableCell>
            <TableCell className={cn("text-right font-mono tabular-nums", tone(t.points))}>
              {signed(t.points)}
            </TableCell>
            <TableCell />
            <TableCell />
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

function Stat({ label, value, sub, className }: { label: string; value: string; sub?: string; className?: string }) {
  return (
    <div className="flex flex-col gap-0.5 px-3 py-2">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className={cn("font-mono text-base font-medium tabular-nums", className)}>{value}</dd>
      {sub && <dd className="text-[11px] leading-tight text-muted-foreground">{sub}</dd>}
    </div>
  );
}

const chartConfig = { points: { label: "Points" } } satisfies ChartConfig;

type BarShape = { x?: number; y?: number; width?: number; height?: number; payload?: PeriodRow };

/** A bar with its data end rounded (top for gains, bottom for losses) and square on the zero line. */
function PointsBar({ x = 0, y = 0, width = 0, height = 0, payload }: BarShape) {
  const top = Math.min(y, y + height);
  const h = Math.abs(height);
  const r = Math.min(4, h, width / 2);
  const up = (payload?.points ?? 0) >= 0;
  const fill = up ? "var(--up)" : "var(--down)";
  if (h < 0.5) return null;
  const d = up
    ? `M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + width - r} Q${x + width},${top} ${x + width},${top + r} V${top + h} Z`
    : `M${x},${top} V${top + h - r} Q${x},${top + h} ${x + r},${top + h} H${x + width - r} Q${x + width},${top + h} ${x + width},${top + h - r} V${top} Z`;
  return <path d={d} fill={fill} />;
}

function PointsChart({
  rows,
  unit,
  cost,
  onPick,
}: {
  rows: PeriodRow[];
  unit: string;
  cost: number;
  onPick: (r: PeriodRow) => void;
}) {
  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="text-xs text-muted-foreground">
        Points per {unit}
        {cost ? `, net of ${cost}/trade` : " (gross)"} · click a bar to open it
      </figcaption>
      <ChartContainer config={chartConfig} className="aspect-auto h-56 w-full">
        <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 8 }} barCategoryGap={2}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={16}
            tickFormatter={(v: string) => (unit === "day" ? v.slice(4, 6) : v)}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={56}
            tickFormatter={(v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 0 })}
          />
          <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeOpacity={0.6} />
          <ChartTooltip
            cursor={{ fill: "var(--muted)", opacity: 0.6 }}
            content={({ active, payload }) => {
              const r = active ? (payload?.[0]?.payload as PeriodRow | undefined) : undefined;
              if (!r) return null;
              return (
                <div className="grid min-w-40 gap-1 rounded-lg border bg-background px-2.5 py-1.5 text-xs shadow-xl">
                  <span className="font-medium">{r.label}</span>
                  <Row label="Points" value={signed(r.points)} />
                  <Row label="Trades" value={`${int(r.trades)} (${int(r.wins)} won · ${int(r.stops)} stopped)`} />
                  <Row label="Win rate" value={pct(r.win_rate)} />
                  <Row label="Running total" value={signed(r.cumulative)} />
                </div>
              );
            }}
          />
          <Bar
            dataKey="points"
            shape={(p: BarShape) => <PointsBar {...p} />}
            className="cursor-pointer"
            onClick={(d: { payload?: PeriodRow }) => d.payload && onPick(d.payload)}
          />
        </BarChart>
      </ChartContainer>
    </figure>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono font-medium tabular-nums">{value}</span>
    </div>
  );
}
