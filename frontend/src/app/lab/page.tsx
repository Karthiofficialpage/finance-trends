import { ArrowRightIcon, CircleAlertIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdoptButton, AdoptScalpButton, ResetAdoptedButton } from "@/components/lab/adopt-button";
import { LabBuilder } from "@/components/lab/builder";
import { EquitySpark } from "@/components/lab/equity-spark";
import { MetricGrid } from "@/components/lab/metric-grid";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAdopted, getAdoptedScalp } from "@/lib/adopted";
import { getLab, getRuleBook } from "@/lib/api";
import { dayLabel, signed, tone } from "@/lib/format";
import { DEFAULT_SCALP, labOpts, optsLabel, strategyHref } from "@/lib/strategy-url";
import { cn } from "@/lib/utils";
import type { LabCombined, LabPreset, LabResults, LabScalp, LabTag } from "@/lib/types";

export const metadata: Metadata = { title: "Strategy lab · Trend" };

const COSTS = [0, 0.5, 1, 2];
const PERIODS = [
  { id: "all", label: "All years", since: null },
  { id: "2023", label: "Since 2023", since: "2023-01-01" },
  { id: "2025", label: "Since 2025", since: "2025-01-01" },
] as const;

const TAG: Record<LabTag, { label: string; className: string }> = {
  recommended: { label: "Recommended", className: "bg-up/15 text-up border-up/30" },
  alternative: { label: "Alternative", className: "" },
  baseline: { label: "Baseline", className: "" },
  caution: { label: "High win rate, low profit", className: "bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30" },
};

export default function LabPage({ searchParams }: PageProps<"/lab">) {
  return (
    <main className="mx-auto flex w-full max-w-[1320px] flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Strategy lab</h1>
        <p className="max-w-[75ch] text-sm text-muted-foreground">
          Every strategy below is replayed candle by candle over every session in the data, then scored after a cost per
          trade. Compare them, build your own, and adopt the one you want: the replay page then opens with it.
        </p>
      </div>
      <Suspense fallback={<LabSkeleton />}>
        <Lab searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Lab({ searchParams }: Pick<PageProps<"/lab">, "searchParams">) {
  const sp = await searchParams;
  const cost = COSTS.includes(Number(sp.cost)) ? Number(sp.cost) : 1;
  const period = PERIODS.find((p) => p.id === sp.period) ?? PERIODS[0];

  let lab: LabResults, book;
  try {
    book = await getRuleBook();
    lab = await getLab(cost, period.since, book.engine);
  } catch {
    return (
      <Alert variant="destructive">
        <CircleAlertIcon />
        <AlertTitle>The lab results aren&apos;t available</AlertTitle>
        <AlertDescription>
          The API isn&apos;t reachable or has no data yet. Start it with <code className="font-mono">make dev-api</code>,
          then reload this page.
        </AlertDescription>
      </Alert>
    );
  }
  const [adopted, adoptedScalp] = await Promise.all([getAdopted(), getAdoptedScalp()]);
  const presets = lab.presets;
  const best = presets.find((p) => p.tag === "recommended") ?? presets[0];
  const isAdopted = (p: LabPreset) => adopted?.name === p.name;
  const href = (c: number, p: string) => {
    const q = new URLSearchParams();
    if (c !== 1) q.set("cost", String(c));
    if (p !== "all") q.set("period", p);
    return `/lab?${q}` as const;
  };
  const sessions = best.metrics.sessions;

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Scope label="Cost per trade">
          {COSTS.map((c) => (
            <Button key={c} size="sm" variant={c === cost ? "default" : "outline"} asChild>
              <Link href={href(c, period.id)}>{c === 0 ? "None" : `${c} pt${c === 1 ? "" : "s"}`}</Link>
            </Button>
          ))}
        </Scope>
        <Scope label="Period">
          {PERIODS.map((p) => (
            <Button key={p.id} size="sm" variant={p.id === period.id ? "default" : "outline"} asChild>
              <Link href={href(cost, p.id)}>{p.label}</Link>
            </Button>
          ))}
        </Scope>
        <p className="text-xs text-muted-foreground">
          {sessions.toLocaleString("en-IN")} sessions
          {lab.first && lab.last && (
            <>
              , {dayLabel(period.since ?? lab.first, { year: "numeric" })} to {dayLabel(lab.last, { year: "numeric" })}
            </>
          )}
        </p>
      </div>

      <Card className={cn((adopted || adoptedScalp) && "border-primary/40")}>
        <CardHeader>
          <CardTitle>{adopted ? `Adopted: ${adopted.name}` : "No strategy adopted yet"}</CardTitle>
          <CardDescription>
            {adopted
              ? `The replay page opens with ${adopted.ruleset}${optsLabel(adopted.opts) ? ` + ${optsLabel(adopted.opts)}` : ""}. Links that carry their own rules still show those.`
              : "The replay page uses its defaults (v1, X5 ±2, E4 30 min). Adopt a strategy below to change that."}{" "}
            {adoptedScalp
              ? `Scalp: ${adoptedScalp.name} (adopted).`
              : "Scalp: the recommended one, until you adopt another below."}
          </CardDescription>
        </CardHeader>
        {(adopted || adoptedScalp) && (
          <CardFooter className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" asChild>
              <Link href="/strategy">
                Open replay <ArrowRightIcon />
              </Link>
            </Button>
            <ResetAdoptedButton />
          </CardFooter>
        )}
      </Card>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-label="Strategies">
        {presets.map((p) => (
          <PresetCard key={p.id} preset={p} adopted={isAdopted(p)} />
        ))}
      </section>

      <Compare presets={presets} adoptedName={adopted?.name ?? null} />

      <ScalpSection scalps={lab.scalps} combined={lab.combined} presets={presets} adoptedScalp={adoptedScalp?.id ?? null} />

      <LabBuilder
        rulesets={book.rulesets}
        initialRuleset={adopted?.ruleset ?? best.config.ruleset}
        initialOpts={adopted?.opts ?? labOpts(best.config)}
        cost={cost}
        since={period.since}
        adoptedName={adopted?.name ?? null}
      />

      <ReadingNotes cost={cost} />
    </>
  );
}

function Scope({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</span>
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
  );
}

function PresetCard({ preset: p, adopted }: { preset: LabPreset; adopted: boolean }) {
  const opts = labOpts(p.config);
  const tag = TAG[p.tag];
  return (
    <Card className={cn(p.tag === "recommended" && "border-up/40", adopted && "ring-2 ring-primary/40")}>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={tag.className}>
            {tag.label}
          </Badge>
          {adopted && <Badge>Adopted</Badge>}
        </div>
        <CardTitle className="text-base">{p.name}</CardTitle>
        <CardDescription>{p.summary}</CardDescription>
        <p className="font-mono text-xs text-muted-foreground">
          {p.config.ruleset}
          {optsLabel(opts) ? ` + ${optsLabel(opts)}` : ""}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <MetricGrid m={p.metrics} />
        <EquitySpark equity={p.metrics.equity} />
      </CardContent>
      <CardFooter className="mt-auto flex flex-wrap gap-2">
        <AdoptButton name={p.name} ruleset={p.config.ruleset} opts={opts} adopted={adopted} />
        <Button size="sm" variant="outline" asChild>
          <Link href={strategyHref(null, p.config.ruleset, opts)}>
            Open in replay <ArrowRightIcon />
          </Link>
        </Button>
      </CardFooter>
    </Card>
  );
}

function Compare({ presets, adoptedName }: { presets: LabPreset[]; adoptedName: string | null }) {
  const rows = [...presets].sort((a, b) => b.metrics.per_trade - a.metrics.per_trade);
  const pct = (v: number) => `${v.toFixed(1)}%`;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Side by side</CardTitle>
        <CardDescription>Sorted by points per trade after costs, the best measure of a setup&apos;s quality.</CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table className="min-w-[860px] tabular-nums">
          <TableHeader>
            <TableRow>
              <TableHead>Strategy</TableHead>
              <TableHead className="text-right">Win rate</TableHead>
              <TableHead className="text-right">Pts / trade</TableHead>
              <TableHead className="text-right">Trades / day</TableHead>
              <TableHead className="text-right">Days traded</TableHead>
              <TableHead className="text-right">Green days</TableHead>
              <TableHead className="text-right">Green months</TableHead>
              <TableHead className="text-right">Years up</TableHead>
              <TableHead className="text-right">Net pts</TableHead>
              <TableHead className="text-right">Worst drop</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((p) => {
              const m = p.metrics;
              return (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">
                    {p.name}
                    {p.name === adoptedName && <Badge className="ml-2">Adopted</Badge>}
                  </TableCell>
                  <TableCell className={cn("text-right font-mono", m.win_rate >= 50 ? "text-up" : "text-down")}>{pct(m.win_rate)}</TableCell>
                  <TableCell className={cn("text-right font-mono font-semibold", tone(m.per_trade))}>{signed(m.per_trade)}</TableCell>
                  <TableCell className="text-right font-mono">{m.trades_per_day.toFixed(2)}</TableCell>
                  <TableCell className="text-right font-mono">{m.active_days.toFixed(0)}%</TableCell>
                  <TableCell className={cn("text-right font-mono", m.green_days >= 50 ? "text-up" : "text-down")}>{pct(m.green_days)}</TableCell>
                  <TableCell className={cn("text-right font-mono", m.green_months >= 50 ? "text-up" : "text-down")}>{pct(m.green_months)}</TableCell>
                  <TableCell className="text-right font-mono">
                    {m.years_up}/{m.years}
                  </TableCell>
                  <TableCell className={cn("text-right font-mono", tone(m.net_points))}>{Math.round(m.net_points).toLocaleString("en-IN")}</TableCell>
                  <TableCell className="text-right font-mono">{Math.round(m.max_drawdown).toLocaleString("en-IN")}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

const GUARD: Record<LabScalp["config"]["guard"], string> = {
  flat: "No scalp while a grid trade is open.",
  same: "While a grid trade is open, only scalps in its direction.",
  none: "None: the scalp ignores the grid.",
};

const hhmm = (minutes: number) => `${String(9 + Math.floor((15 + minutes) / 60)).padStart(2, "0")}:${String((15 + minutes) % 60).padStart(2, "0")}`;

function ScalpSection({
  scalps,
  combined,
  presets,
  adoptedScalp,
}: {
  scalps: LabScalp[];
  combined: LabCombined;
  presets: LabPreset[];
  adoptedScalp: string | null;
}) {
  const main = scalps.find((s) => s.id === combined.scalp) ?? scalps[0];
  const grid = presets.find((p) => p.id === combined.grid);
  const c = main.config;
  const rules = [
    ["SC1", "Opening range", `The high and low of the first ${c.range_minutes} candles (09:15 to ${hhmm(c.range_minutes - 1)}).`],
    [
      "SC2",
      "Late breakout",
      `From ${hhmm(c.start)}, the first candle that closes above the range high buys, the first that closes below the range low sells. Each side trades at most once a day; a break before ${hhmm(c.start)} uses that side up.`,
    ],
    ["SC3", "Bracket", `Entry at the breakout close. Exit at +${c.take_profit} (take-profit) or −${c.stop} (stop). A candle touching both counts as a stop.`],
    ["SC4", "End of day", `A scalp still open at the last candle closes there. No entries from ${c.cutoff}.`],
    ["SC5", "Guard", `${GUARD[c.guard]} This keeps the two strategies from betting against each other.`],
  ] as const;
  return (
    <section id="scalp" className="flex scroll-mt-20 flex-col gap-4" aria-labelledby="scalp-title">
      <div className="flex flex-col gap-1">
        <h2 id="scalp-title" className="text-xl font-semibold tracking-tight">
          Scalp: a separate strategy
        </h2>
        <p className="max-w-[75ch] text-sm text-muted-foreground">
          A late opening-range breakout with a fixed ±15 bracket. It uses none of the grid (no starting line, no 50-point
          levels) and keeps its own book of trades, one scalp at a time, next to the grid. The replay page draws it on
          every day (the Scalps layer and tab), and its replay raises scalp alerts.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Scalp rules</CardTitle>
            <CardDescription>As in the recommended scalp below.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {rules.map(([id, title, detail]) => (
              <div key={id} className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-3">
                <Badge variant="secondary" className="h-fit w-fit font-mono">
                  {id}
                </Badge>
                <div className="flex flex-col gap-0.5">
                  <h3 className="text-sm font-medium">{title}</h3>
                  <p className="text-sm text-muted-foreground">{detail}</p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="border-up/40">
          <CardHeader>
            <CardTitle className="text-base">Grid and scalp together</CardTitle>
            <CardDescription>
              {grid ? grid.name : combined.grid} plus {main.name}, traded side by side as one account.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <MetricGrid m={combined.metrics} />
            <EquitySpark equity={combined.metrics.equity} />
            {grid && (
              <p className="text-xs text-muted-foreground">
                Grid alone: {signed(grid.metrics.per_trade)} pts a trade, {Math.round(grid.metrics.net_points).toLocaleString("en-IN")} net,
                worst drop {Math.round(grid.metrics.max_drawdown).toLocaleString("en-IN")} pts.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {scalps.map((s) => (
          <ScalpCard key={s.id} scalp={s} adopted={s.id === adoptedScalp} inReplay={s.id === (adoptedScalp ?? DEFAULT_SCALP)} />
        ))}
      </div>
    </section>
  );
}

function ScalpCard({ scalp: s, adopted, inReplay }: { scalp: LabScalp; adopted: boolean; inReplay: boolean }) {
  const tag = TAG[s.tag];
  const c = s.config;
  return (
    <Card className={cn(s.tag === "recommended" && "border-up/40", adopted && "ring-2 ring-primary/40")}>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={tag.className}>
            {s.tag === "caution" ? "Loses money" : tag.label}
          </Badge>
          {adopted ? <Badge>Adopted</Badge> : inReplay && <Badge variant="secondary">In replay</Badge>}
        </div>
        <CardTitle className="text-base">{s.name}</CardTitle>
        <CardDescription>{s.summary}</CardDescription>
        <p className="font-mono text-xs text-muted-foreground">
          +{c.take_profit}/−{c.stop} · from {hhmm(c.start)} · guard {c.guard}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <MetricGrid m={s.metrics} />
        <EquitySpark equity={s.metrics.equity} />
      </CardContent>
      <CardFooter className="mt-auto flex flex-wrap gap-2">
        <AdoptScalpButton id={s.id} name={s.name} adopted={adopted} />
        <Button size="sm" variant="outline" asChild>
          {/* no rules in the link: the replay keeps the adopted grid strategy and swaps only the scalp */}
          <Link href={`/strategy?scalp=${s.id}`}>
            Open in replay <ArrowRightIcon />
          </Link>
        </Button>
      </CardFooter>
    </Card>
  );
}

function ReadingNotes({ cost }: { cost: number }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Alert>
        <InfoIcon />
        <AlertTitle>How these numbers are worked out</AlertTitle>
        <AlertDescription className="flex flex-col gap-2">
          <p>
            Each trade is charged {cost === 0 ? "nothing" : `${cost} pt${cost === 1 ? "" : "s"}`} for brokerage and
            slippage. A win is a trade that made money after that cost.
          </p>
          <p>
            Wins are booked where a take-profit order would fill: the target minus the X5 distance. The replay page books
            them at the candle&apos;s best low or high, so its points per trade read a little higher (about 0.7 pts at X5
            ±2).
          </p>
        </AlertDescription>
      </Alert>
      <Alert>
        <TriangleAlertIcon />
        <AlertTitle>Win rate is not profit</AlertTitle>
        <AlertDescription className="flex flex-col gap-2">
          <p>
            Taking profit earlier (a bigger X5) pushes the win rate past 60%, but each win gets smaller while losses stay
            the same size, so points per trade fall to about zero. Judge a strategy by points per trade and green months,
            then check that it holds since 2023.
          </p>
          <p>Past results replayed on history do not promise future ones.</p>
        </AlertDescription>
      </Alert>
    </div>
  );
}

function LabSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy>
      <p className="text-sm text-muted-foreground">
        Replaying every strategy over every session. The first time after the API starts this takes up to a minute.
      </p>
      <Skeleton className="h-8 w-96 max-w-full" />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-80" />
        ))}
      </div>
    </div>
  );
}
