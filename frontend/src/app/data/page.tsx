import { CircleAlertIcon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { DataPanel } from "@/components/data/data-panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { getDataStatus } from "@/lib/api";
import type { DataStatus } from "@/lib/types";

export const metadata: Metadata = { title: "Market data · Trend" };

export default function DataPage() {
  return (
    <main className="mx-auto flex w-full max-w-[1100px] flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Market data</h1>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          Pull the latest NIFTY 50 one-minute candles into the source CSV. New bars are appended, the replay picks them up
          right away, and existing rows are never changed.
        </p>
      </div>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Status />
      </Suspense>
    </main>
  );
}

async function Status() {
  await connection(); // always fresh, never prerendered
  let status: DataStatus;
  try {
    status = await getDataStatus();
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
  return <DataPanel initial={status} />;
}
