import { CircleAlertIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdoptCurrentButton } from "@/components/lab/adopt-button";
import { LiveWorkbench } from "@/components/strategy/live";
import { LoadingIndicator } from "@/components/strategy/loading-indicator";
import { RulesetSwitch } from "@/components/strategy/ruleset-switch";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { getAdopted, getAdoptedScalp } from "@/lib/adopted";
import { getRuleBook } from "@/lib/api";
import {
  DEFAULT_SCALP,
  SCALP_NAMES,
  type StrategyOpts,
  hasOptsParams,
  liveQuery,
  parseOpts,
  parseScalp,
  strategyHref,
} from "@/lib/strategy-url";
import type { RuleBook } from "@/lib/types";

export const metadata: Metadata = { title: "Live · Trend" };

export default function LivePage({ searchParams }: PageProps<"/live">) {
  return (
    <main className="mx-auto flex w-full max-w-[1320px] flex-col gap-6 px-4 py-6 sm:px-6">
      <LoadingIndicator />
      <Suspense fallback={<Skeleton className="h-[700px]" />}>
        <Live searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

/** The grid part of a strategy, for comparing it with the adopted one (the scalp is compared apart). */
const gridKey = (ruleset: string, opts: StrategyOpts) => strategyHref(null, ruleset, { ...opts, scalp: DEFAULT_SCALP });

async function Live({ searchParams }: Pick<PageProps<"/live">, "searchParams">) {
  const { rules, x5, near, watch, fvg, fw, trend, win, maxn, conf, rearm, qx, cx, lf, cb, zc, ws, ml, scalp } = await searchParams;
  const params = { x5, near, watch, fvg, fw, trend, win, maxn, conf, rearm, qx, cx, lf, cb, zc, ws, ml };
  // a bare /live opens with the strategy adopted in the Strategy lab; the controls put their choice in the URL
  const [adoptedGrid, adoptedScalp] = await Promise.all([getAdopted(), getAdoptedScalp()]);
  const fromUrl = hasOptsParams({ ...params, rules });
  const scalpId = parseScalp(scalp) ?? adoptedScalp?.id ?? DEFAULT_SCALP;
  const opts: StrategyOpts = { ...(fromUrl ? parseOpts(params) : (adoptedGrid?.opts ?? parseOpts({}))), scalp: scalpId };
  let book: RuleBook;
  try {
    book = await getRuleBook();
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
  const wanted = fromUrl ? rules : (adoptedGrid?.ruleset ?? rules);
  const ruleset = book.rulesets.find((r) => r.id === wanted)?.id ?? book.default_ruleset;
  const rule = (id: string) => book.categories.flatMap((c) => c.rules).find((r) => r.id === id);

  // what differs from the adopted strategy (or the defaults, when nothing is adopted)
  const adoptedKey = gridKey(adoptedGrid?.ruleset ?? book.default_ruleset, adoptedGrid?.opts ?? parseOpts({}));
  const gridChanged = gridKey(ruleset, opts) !== adoptedKey;
  const scalpChanged = scalpId !== (adoptedScalp?.id ?? DEFAULT_SCALP);
  const showsAdopted = !!adoptedGrid && !gridChanged;

  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Live</h1>
          <p className="max-w-[80ch] text-sm text-muted-foreground">
            Today&apos;s NIFTY 50 one-minute candles from Yahoo Finance, updating every few seconds, with the strategy
            below running on each candle as it closes. Entries and exits raise the same alerts as the replay. Paper
            trading only: nothing is ordered.
          </p>
        </div>
        <RulesetSwitch
          day=""
          page="live"
          current={ruleset}
          rulesets={book.rulesets}
          opts={opts}
          x5Rule={rule("X5")}
          e4Rule={rule("E4")}
          e5Rule={rule("E5")}
          e6Rule={rule("E6")}
          e7Rule={rule("E7")}
          e8Rule={rule("E8")}
          e9Rule={rule("E9")}
          e10Rule={rule("E10")}
          e11Rule={rule("E11")}
          x6Rule={rule("X6")}
          x7Rule={rule("X7")}
          x8Rule={rule("X8")}
          x9Rule={rule("X9")}
          x10Rule={rule("X10")}
          x11Rule={rule("X11")}
          x12Rule={rule("X12")}
        />
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <AdoptCurrentButton ruleset={ruleset} opts={opts} grid={gridChanged} scalp={scalpChanged} />
          <span>
            {showsAdopted ? (
              <>
                Showing your adopted strategy <span className="font-medium text-foreground">{adoptedGrid.name}</span>
              </>
            ) : gridChanged ? (
              "Trying settings that aren't adopted yet"
            ) : (
              "Showing the default strategy"
            )}
            , scalp <span className="font-medium text-foreground">{SCALP_NAMES[scalpId]}</span>
            {scalpChanged ? " (not adopted)" : ""}.{" "}
            {(gridChanged || scalpChanged) && (
              <>
                <Link href="/live" className="underline underline-offset-4 hover:text-foreground">
                  Back to the adopted one
                </Link>{" "}
                ·{" "}
              </>
            )}
            <Link href="/lab" className="underline underline-offset-4 hover:text-foreground">
              Compare strategies in the Strategy lab
            </Link>
          </span>
        </div>
      </div>
      <LiveWorkbench query={liveQuery(ruleset, opts)} ruleset={ruleset} />
    </>
  );
}
