import { CircleAlertIcon, DatabaseIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { LevelBreakView } from "@/components/level-break/level-break-view";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { getLevelBreakDay, getLevelBreakRules, getWorkingDays } from "@/lib/api";
import { LEVEL_BREAK_DEFAULTS, parseLevelBreakParams } from "@/lib/level-break";
import type { LevelBreakDay, LevelBreakRules } from "@/lib/types";

export const metadata: Metadata = { title: "Level Break · Trend" };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default function LevelBreakPage({ searchParams }: PageProps<"/level-break">) {
  return (
    <main className="mx-auto flex w-full max-w-[1320px] flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Level Break</h1>
          <Badge variant="secondary">Research</Badge>
        </div>
        <p className="max-w-[75ch] text-sm text-muted-foreground">
          The Working Strategy&apos;s starting line and grid, with other entries: wait for a candle to touch a level,
          then the first candle that closes past its ±15 range. If the next candle opens and closes in the corridor
          before the next level&apos;s range, trade its color. Change anything in the toolbar and the chart and results
          update.
        </p>
      </div>
      <Suspense fallback={<LevelBreakSkeleton />}>
        <LevelBreak searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function LevelBreak({ searchParams }: Pick<PageProps<"/level-break">, "searchParams">) {
  const q = await searchParams;
  const params = parseLevelBreakParams((k) => {
    const v = q[k];
    return typeof v === "string" ? v : null;
  });
  let index;
  try {
    index = await getWorkingDays(params.candles ?? "1m");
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
        <AlertDescription>Add data on the Data page, or pick other candles, then come back.</AlertDescription>
      </Alert>
    );
  }
  const requested = typeof q.day === "string" && DATE_RE.test(q.day) ? q.day : null;
  const current = requested ? (index.days.find((d) => d >= requested) ?? index.last) : index.last;

  let day: LevelBreakDay, rules: LevelBreakRules;
  try {
    [day, rules] = await Promise.all([getLevelBreakDay(current, params), getLevelBreakRules(params)]);
  } catch {
    // numbers out of range in the URL: fall back to the defaults
    const fallback = { ...LEVEL_BREAK_DEFAULTS, candles: params.candles };
    [day, rules] = await Promise.all([getLevelBreakDay(current, fallback), getLevelBreakRules(fallback)]);
  }
  return <LevelBreakView key={params.candles} days={index.days} initialDay={day} initialRules={rules} />;
}

function LevelBreakSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <Skeleton className="h-9 w-96" />
      <Skeleton className="h-[560px]" />
    </div>
  );
}
