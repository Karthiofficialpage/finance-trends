import { CircleAlertIcon, DatabaseIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { WorkingView } from "@/components/working/working-view";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { getWorkingDay, getWorkingDays, getWorkingRules } from "@/lib/api";
import type { WorkingDay, WorkingRules } from "@/lib/types";
import { WORKING_DEFAULTS, parseWorkingParams } from "@/lib/working";

export const metadata: Metadata = { title: "Working Strategy · Trend" };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default function WorkingPage({ searchParams }: PageProps<"/working">) {
  return (
    <main className="mx-auto flex w-full max-w-[1320px] flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Working Strategy</h1>
          <Badge variant="secondary">Final version · in progress</Badge>
        </div>
        <p className="max-w-[75ch] text-sm text-muted-foreground">
          The one version we are building to adopt, rule by rule: find each day&apos;s starting line from the opening
          candles, lay a grid of levels with a range around each, then trade closes past a level to the next one with
          the broken level as the stop. Change anything in the toolbar and the chart and trades update.
        </p>
      </div>
      <Suspense fallback={<WorkingSkeleton />}>
        <Working searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Working({ searchParams }: Pick<PageProps<"/working">, "searchParams">) {
  const q = await searchParams;
  const params = parseWorkingParams((k) => {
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
        <AlertDescription>
          {params.candles === "5m-sent"
            ? "No 5-minute candles have been sent from Investing.com yet. Send some with the Trend extension, or pick other candles."
            : "Add data on the Data page, then come back."}
        </AlertDescription>
      </Alert>
    );
  }
  const requested = typeof q.day === "string" && DATE_RE.test(q.day) ? q.day : null;
  const current = requested ? (index.days.find((d) => d >= requested) ?? index.last) : index.last;

  let day: WorkingDay, rules: WorkingRules;
  try {
    [day, rules] = await Promise.all([getWorkingDay(current, params), getWorkingRules(params)]);
  } catch {
    // numbers out of range in the URL: fall back to the defaults
    const fallback = { ...WORKING_DEFAULTS, candles: params.candles };
    [day, rules] = await Promise.all([getWorkingDay(current, fallback), getWorkingRules(fallback)]);
  }
  return <WorkingView key={params.candles} days={index.days} initialDay={day} initialRules={rules} />;
}

function WorkingSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <Skeleton className="h-9 w-96" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Skeleton className="h-[560px]" />
        <Skeleton className="h-[560px]" />
      </div>
    </div>
  );
}
