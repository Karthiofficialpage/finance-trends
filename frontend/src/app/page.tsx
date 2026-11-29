import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { ApiStatus } from "@/components/api-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-6 px-6 py-16">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Trend</h1>
        <p className="text-muted-foreground">Market trend predictions for NIFTY 50.</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Strategy replay</CardTitle>
          <CardDescription>
            Replay the opening-combo 50-point grid on any trading day since 2015 and see each prediction&apos;s result.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<Skeleton className="h-5 w-48" />}>
            <ApiStatus />
          </Suspense>
        </CardContent>
        <CardFooter>
          <Button asChild>
            <Link href="/strategy">
              Open replay <ArrowRightIcon />
            </Link>
          </Button>
        </CardFooter>
      </Card>
    </main>
  );
}
