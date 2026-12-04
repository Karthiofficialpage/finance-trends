import { ArrowRightIcon, BookOpenIcon, CircleAlertIcon, DatabaseIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { DayPicker } from "@/components/strategy/day-picker";
import { DayWorkbench } from "@/components/strategy/day-workbench";
import { LoadingIndicator } from "@/components/strategy/loading-indicator";
import { RulesetSwitch } from "@/components/strategy/ruleset-switch";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdopted, getAdoptedScalp } from "@/lib/adopted";
import { getDay, getDays, getMonth, getRuleBook } from "@/lib/api";
import {
  DEFAULT_SCALP,
  type StrategyOpts,
  hasOptsParams,
  optsLabel,
  parseLb,
  parseOpts,
  parseScalp,
  strategyHref,
} from "@/lib/strategy-url";
import { dayLabel, monthLabel, price, signed, tone } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { DayDetail, DaySummary, LevelBreakLayer, MonthSummary, RuleBook, RuleSet } from "@/lib/types";

export const metadata: Metadata = { title: "Strategy replay · Trend" };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 2 Nov 2026 plus three other November days, picked with a fixed seed so the list is stable. */
function pickSamples(days: string[]): string[] {
  const nov = days.filter((d) => d.startsWith("2026-11-") && d !== "2026-11-02");
  let seed = 20261102;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const picks = [...nov].sort(() => rand() - 0.5).slice(0, 3).sort();
  return days.includes("2026-11-02") ? ["2026-11-02", ...picks] : picks;
}

export default function StrategyPage({ searchParams }: PageProps<"/strategy">) {
  return (
    <main className="mx-auto flex w-full max-w-[1320px] flex-col gap-6 px-4 py-6 sm:px-6">
      <LoadingIndicator />
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Strategy replay</h1>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          NIFTY 50 one-minute candles with the opening-combo 50-point grid applied. Pick any day and rule set to see
          where the prediction was right, where it went wrong, and which signals were skipped.
        </p>
      </div>
      <Suspense fallback={<ReplaySkeleton />}>
        <Replay searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Replay({ searchParams }: Pick<PageProps<"/strategy">, "searchParams">) {
  const sp = await searchParams;
  const { day, rules, x5, near, watch, fvg, fw, trend, win, maxn, conf, rearm, qx, cx, lf, cb, zc, ws, ml, scalp } = sp;
  const params = { x5, near, watch, fvg, fw, trend, win, maxn, conf, rearm, qx, cx, lf, cb, zc, ws, ml };
  // a bare /strategy (or /strategy?day=... / ?scalp=...) opens with the strategy adopted in the Strategy lab, if any
  const [adoptedGrid, adoptedScalp] = await Promise.all([getAdopted(), getAdoptedScalp()]);
  const adopted = hasOptsParams({ ...params, rules }) ? null : adoptedGrid;
  // the scalp: the URL's, else the adopted one, else the recommended one
  const scalpId = parseScalp(scalp) ?? adoptedScalp?.id ?? DEFAULT_SCALP;
  // Level Break rides on top of whichever grid shows (adopted or not), like the scalp
  const opts: StrategyOpts = { ...(adopted?.opts ?? parseOpts(params)), scalp: scalpId, lb: parseLb(sp) };
  let index, book: RuleBook;
  try {
    [index, book] = await Promise.all([getDays(), getRuleBook()]);
  } catch {
    return (
      <Alert variant="destructive">
        <CircleAlertIcon />
        <AlertTitle>The API isn&apos;t reachable</AlertTitle>
        <AlertDescription>
          Start it with <code className="font-mono">make dev-api</code>, then reload this page.
        </AlertDescription>
      </Alert>
    );
  }
  if (!index.last) {
    return (
      <Alert>
        <DatabaseIcon />
        <AlertTitle>No market data yet</AlertTitle>
        <AlertDescription>Put Parquet files in backend/data and restart the API. The README has the steps.</AlertDescription>
      </Alert>
    );
  }

  const ruleset = book.rulesets.find((r) => r.id === (adopted?.ruleset ?? rules))?.id ?? book.default_ruleset;
  const requested = typeof day === "string" && DATE_RE.test(day) ? day : null;
  const current = requested ? (index.days.find((d) => d >= requested) ?? index.last) : index.last;
  const month = current.slice(0, 7);

  // the same day and month under every rule set, for the comparison
  const [details, months] = await Promise.all([
    Promise.all(book.rulesets.map((r) => getDay(current, r.id, opts, book.engine))),
    Promise.all(book.rulesets.map((r) => getMonth(month, r.id, opts, book.engine))),
  ]);
  const at = book.rulesets.findIndex((r) => r.id === ruleset);
  const detail = details[at];

  return (
    <>
      <div className="flex flex-col gap-3">
        <DayPicker
          ruleset={ruleset}
          opts={opts}
          current={current}
          days={index.days}
          prev={detail.prev_date}
          next={detail.next_date}
          samples={pickSamples(index.days)}
        />
        <RulesetSwitch
          day={current}
          current={ruleset}
          rulesets={book.rulesets}
          opts={opts}
          x5Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "X5")}
          e4Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "E4")}
          e5Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "E5")}
          e6Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "E6")}
          e7Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "E7")}
          e8Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "E8")}
          e9Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "E9")}
          e10Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "E10")}
          e11Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "E11")}
          x6Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "X6")}
          x7Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "X7")}
          x8Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "X8")}
          x9Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "X9")}
          x10Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "X10")}
          x11Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "X11")}
          x12Rule={book.categories.flatMap((c) => c.rules).find((r) => r.id === "X12")}
        />
        {(adopted || adoptedScalp?.id === scalpId) && (
          <p className="text-sm text-muted-foreground">
            {adopted && (
              <>
                Showing your adopted strategy, <span className="font-medium text-foreground">{adopted.name}</span>.{" "}
              </>
            )}
            {adoptedScalp?.id === scalpId && (
              <>
                Scalp: <span className="font-medium text-foreground">{adoptedScalp.name}</span> (adopted).{" "}
              </>
            )}
            <Link href="/lab" className="underline underline-offset-4 hover:text-foreground">
              Change it in the Strategy lab
            </Link>
            .
          </p>
        )}
      </div>
      {requested && requested !== current && (
        <Alert>
          <CircleAlertIcon />
          <AlertDescription>
            No session on {dayLabel(requested, { year: "numeric" })}, so this shows the next trading day.
          </AlertDescription>
        </Alert>
      )}
      {detail.note && (
        <Alert>
          <CircleAlertIcon />
          <AlertTitle>No starting line</AlertTitle>
          <AlertDescription>{detail.note}</AlertDescription>
        </Alert>
      )}
      <DayStats detail={detail} levelBreak={opts.lb?.only ? (detail.level_break ?? null) : null} />
      <DayWorkbench detail={opts.lb?.only ? { ...detail, hide_grid: true } : detail} />
      <Compare
        rulesets={book.rulesets}
        current={ruleset}
        days={details.map((d) => d.summary)}
        months={months}
        dayDate={current}
        opts={opts}
      />
      <MonthStrip month={months[at]} current={current} ruleset={ruleset} opts={opts} />
      <p className="text-xs text-muted-foreground">
        Data: 9 Jan 2015 → 15 May 2026 from the historical NIFTY 50 file, Nov 2026 from Yahoo Finance (^NSEI). Times in
        IST. Points are before brokerage and slippage. {index.count.toLocaleString("en-IN")} trading days available.
      </p>
    </>
  );
}

/** The day's numbers: the grid's, or with "Only Level Break" on, Level Break's (T1 is a win, T2-T4 a loss). */
function DayStats({ detail, levelBreak }: { detail: DayDetail; levelBreak: LevelBreakLayer | null }) {
  const s = levelBreak ? levelBreakSummary(detail.summary, levelBreak) : detail.summary;
  const combo = s.combo?.map((c) => c[0].toUpperCase() + c.slice(1)).join(" → ") ?? "Doji";
  const skippedSub = Object.entries(s.skipped_by_rule)
    .sort()
    .map(([r, n]) => `${n} by ${r}`)
    .join(" · ");
  const stats: { label: string; value: React.ReactNode; sub: string }[] = [
    { label: "Opening", value: combo, sub: detail.anchor_source ?? "no starting line" },
    { label: "Starting line", value: detail.anchor !== null ? price(detail.anchor) : "—", sub: "levels every 50 pts" },
    { label: levelBreak ? "Level Break trades" : "Trades", value: s.trades, sub: `${s.eod} open at close` },
    {
      label: "Right / Wrong",
      value: (
        <>
          <span className="text-up">{s.right}</span>
          <span className="text-muted-foreground"> / </span>
          <span className="text-down">{s.wrong}</span>
        </>
      ),
      sub: s.win_rate !== null ? `${Math.round(s.win_rate * 100)}% right` : "no decided trades",
    },
    { label: "Skipped", value: s.skipped, sub: skippedSub || "none" },
    {
      label: "Net points",
      value: <span className={tone(s.net_points)}>{signed(s.net_points)}</span>,
      sub: "before costs",
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {stats.map((x) => (
        <Card key={x.label} size="sm" className="gap-1">
          <CardHeader>
            <CardDescription className="text-xs font-medium tracking-wide uppercase">{x.label}</CardDescription>
            <CardTitle className="font-mono text-lg tabular-nums">{x.value}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">{x.sub}</CardContent>
        </Card>
      ))}
    </div>
  );
}

/** Level Break's day in the summary cards' shape (no skipped list: 0). */
function levelBreakSummary(base: DaySummary, l: LevelBreakLayer): DaySummary {
  const right = l.trades.filter((t) => t.outcome === "target").length;
  const wrong = l.trades.filter((t) => t.outcome === "stop").length;
  return {
    ...base,
    trades: l.trades.length,
    right,
    wrong,
    eod: l.trades.length - right - wrong,
    skipped: 0,
    skipped_by_rule: {},
    net_points: l.net_points,
    win_rate: right + wrong ? right / (right + wrong) : null,
  };
}

type Row = Pick<DaySummary, "trades" | "right" | "wrong" | "eod" | "skipped" | "net_points">;

function Compare({
  rulesets,
  current,
  days,
  months,
  dayDate,
  opts,
}: {
  rulesets: RuleSet[];
  current: string;
  days: DaySummary[];
  months: MonthSummary[];
  dayDate: string;
  opts: StrategyOpts;
}) {
  const winRate = (r: Row) => (r.right + r.wrong ? `${Math.round((100 * r.right) / (r.right + r.wrong))}%` : "—");
  const metrics: { label: string; cell: (r: Row) => React.ReactNode }[] = [
    { label: "Trades", cell: (r) => r.trades },
    { label: "Right", cell: (r) => <span className="text-up">{r.right}</span> },
    { label: "Wrong", cell: (r) => <span className="text-down">{r.wrong}</span> },
    { label: "Open at close", cell: (r) => r.eod },
    { label: "Skipped", cell: (r) => r.skipped },
    { label: "Right rate", cell: winRate },
    { label: "Net points", cell: (r) => <span className={cn("font-semibold", tone(r.net_points))}>{signed(r.net_points)}</span> },
  ];
  const block = (title: string, rows: Row[]) => (
    <div className="min-w-0">
      <h3 className="mb-2 px-1 text-sm font-medium">{title}</h3>
      <Table className="tabular-nums">
        <TableHeader>
          <TableRow>
            <TableHead />
            {rulesets.map((r) => (
              <TableHead key={r.id} className="text-right">
                <span className={cn("font-mono", r.id === current && "text-foreground")}>{r.id}</span>{" "}
                {r.id === current && <Badge variant="secondary">viewing</Badge>}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {metrics.map((m) => (
            <TableRow key={m.label}>
              <TableCell className="text-muted-foreground">{m.label}</TableCell>
              {rows.map((r, i) => (
                <TableCell key={rulesets[i].id} className="text-right font-mono">
                  {m.cell(r)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Rule sets on the same data</CardTitle>
        <CardDescription>
          {rulesets.map((r) => `${r.id}: ${r.description}`).join(" ")} X5 near-miss target is{" "}
          {opts.on ? `on (±${opts.pts} pts)` : "off"} and E4 opening watch is{" "}
          {opts.watch > 0 ? `${opts.watch} min` : "off"}, E5 fair value gap is {opts.fvg ? "on" : "off"} and E6 wait after a
          failure is {opts.fw ? "on" : "off"} for all.
          {(opts.trend || opts.emin !== null || opts.emax !== null || opts.maxn > 0 || opts.conf !== "off" || opts.rearm || opts.qx || opts.cx || opts.lf || !opts.cb || opts.zc || opts.ws || opts.ml > 0) &&
            ` Entry filters for all: ${optsLabel({ ...opts, on: false, watch: 0, fvg: false, fw: false })}.`}
        </CardDescription>
        <CardAction>
          <Button variant="outline" size="sm" asChild>
            <Link href="/rules">
              <BookOpenIcon /> Rule book <ArrowRightIcon />
            </Link>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-2">
        {block(dayLabel(dayDate, { year: "numeric" }), days)}
        {block(monthLabel(dayDate.slice(0, 7)), months)}
      </CardContent>
    </Card>
  );
}

function MonthStrip({
  month,
  current,
  ruleset,
  opts,
}: {
  month: MonthSummary;
  current: string;
  ruleset: string;
  opts: StrategyOpts;
}) {
  const max = Math.max(1, ...month.days.map((d) => Math.abs(d.net_points)));
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {monthLabel(month.month)}{" "}
          <span className="font-mono text-sm font-normal text-muted-foreground">
            · {ruleset}
            {optsLabel(opts) ? ` + ${optsLabel(opts)}` : ""}
          </span>
        </CardTitle>
        <CardDescription className="tabular-nums">
          {month.trades} trades · {month.right} right · {month.wrong} wrong · {month.eod} open · {month.skipped} skipped ·{" "}
          <span className={cn("font-semibold", tone(month.net_points))}>{signed(month.net_points)} pts</span>
        </CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2">
        {month.days.map((d) => (
          <Link
            key={d.date}
            href={strategyHref(d.date, ruleset, opts)}
            aria-current={d.date === current ? "page" : undefined}
            className="flex flex-col gap-1.5 rounded-lg border bg-background px-2.5 py-2 text-xs transition-colors hover:bg-muted aria-[current=page]:border-foreground/60 aria-[current=page]:bg-muted"
          >
            <span className="text-muted-foreground">{dayLabel(d.date)}</span>
            <span className={cn("font-mono font-semibold tabular-nums", tone(d.net_points))}>
              {signed(d.net_points)}
            </span>
            <Progress
              value={(Math.abs(d.net_points) / max) * 100}
              aria-label={`Net ${signed(d.net_points)} points`}
              className={cn("h-1", d.net_points >= 0 ? "[&>*]:bg-up" : "[&>*]:bg-down")}
            />
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}

function ReplaySkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy>
      <Skeleton className="h-8 w-96 max-w-full" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <Skeleton className="h-[600px]" />
    </div>
  );
}
