"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { WorkingChart } from "@/components/working/working-chart";
import { OpeningCard, StageCard } from "@/components/working/working-explain";
import { type ResultsTab, ResultsCard } from "@/components/working/working-results";
import { DayStats, resultOf } from "@/components/working/working-trades";
import { dayLabel, price, signed } from "@/lib/format";
import { asWorkingDay, levelBreakQuery, levelBreakSearch } from "@/lib/level-break";
import type { LevelBreakDay, LevelBreakParams, LevelBreakRules } from "@/lib/types";
import { cn } from "@/lib/utils";

import { type LevelBreakWant, LevelBreakToolbar } from "./level-break-toolbar";

type Props = {
  days: string[];
  initialDay: LevelBreakDay;
  initialRules: LevelBreakRules;
};

const KEYS: (keyof LevelBreakParams)[] = [
  "candles",
  "grid",
  "band",
  "watch",
  "cutoff",
  "side",
  "body_cross",
  "same_candle",
  "direction",
  "target",
  "target_pts",
  "after",
  "stop",
  "range_stop",
];

const sameParams = (w: LevelBreakWant, d: LevelBreakDay) =>
  w.day === d.date && KEYS.every((k) => (w[k] ?? "1m") === (d.params[k] ?? "1m"));

export function LevelBreakView({ days, initialDay, initialRules }: Props) {
  const [day, setDay] = useState(initialDay);
  const [rules, setRules] = useState(initialRules);
  const [want, setWant] = useState<LevelBreakWant>({
    day: initialDay.date,
    ...initialDay.params,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [showSkips, setShowSkips] = useState(false);
  const [tab, setTab] = useState<ResultsTab>("day");
  const asWorking = useMemo(() => asWorkingDay(day), [day]);

  // ask the API whenever the day or a setting changes; a short debounce keeps slider drags smooth
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    if (sameParams(want, day)) return;
    const t = setTimeout(async () => {
      abort.current?.abort();
      const ac = (abort.current = new AbortController());
      setLoading(true);
      try {
        const { day: d, ...p } = want;
        const q = levelBreakSearch(d, p);
        const res = await fetch(`/api/level-break?${q}`, { signal: ac.signal });
        const body = await res.json();
        if (!res.ok) throw new Error(body.detail ?? `Request failed: ${res.status}`);
        setDay(body.day);
        setRules(body.rules);
        setSelected(null);
        setError(null);
        window.history.replaceState(null, "", `/level-break?${q}`);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError((e as Error).message);
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    }, 90);
    return () => clearTimeout(t);
  }, [want, day]);

  const goDay = useCallback((d: string) => setWant((w) => ({ ...w, day: d })), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        e.target.closest("input, select, textarea, button, [role=dialog], [role=slider], [role=radio]")
      )
        return;
      if (e.key === "ArrowLeft" && day.prev_date) goDay(day.prev_date);
      if (e.key === "ArrowRight" && day.next_date) goDay(day.next_date);
      if (e.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [day.prev_date, day.next_date, goDay]);

  const stage = (id: string) => rules.stages.find((s) => s.id === id);
  const s = day.summary;
  const entryToday =
    day.setup?.anchor != null
      ? [
          `${s.trades + s.skipped} corridor candles: ${s.trades} traded, ${s.skipped} skipped${s.skipped ? ` (${skipSummary(day)})` : ""}.`,
        ]
      : [];
  const exitToday = s.trades
    ? [
        `${s.wins} reached the target, ${s.stops} exited at a loss${s.eod ? `, ${s.eod} closed at the day's end` : ""}: ${signed(s.points)} pts.`,
        ...day.trades.map(
          (t, i) =>
            `#${i + 1} ${t.side === "up" ? "Buy" : "Sell"}${t.flip ? " (back to level)" : ""} at ${price(t.entry_price)} → ${resultOf(t).label.toLowerCase()} at ${price(t.exit_price)}, ${signed(t.points)} pts (${resultOf(t).rule}).`,
        ),
      ]
    : [];

  return (
    <div className="flex flex-col gap-6">
      <LevelBreakToolbar want={want} setWant={setWant} day={day} days={days} rules={rules} loading={loading} />

      {error && (
        <Alert variant="destructive">
          <AlertTitle>Couldn&apos;t update</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card className="gap-0 overflow-hidden py-0">
        <CardHeader className="flex flex-wrap items-center justify-between gap-3 border-b py-3">
          <div className="flex flex-col gap-1">
            <CardTitle>{dayLabel(day.date, { year: "numeric" })}</CardTitle>
            <CardDescription>
              {day.setup?.anchor != null
                ? `Starting line ${price(day.setup.anchor)} · a level every ${day.params.grid} pts · ±${day.params.band} pt range`
                : (day.note ?? "No starting line")}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Field orientation="horizontal" className="w-auto gap-2">
              <Switch id="show-skips" size="sm" checked={showSkips} onCheckedChange={setShowSkips} />
              <FieldLabel
                htmlFor="show-skips"
                className="flex-none font-normal whitespace-nowrap text-muted-foreground"
              >
                Show skipped
              </FieldLabel>
            </Field>
            <DayStats day={asWorking} />
          </div>
        </CardHeader>
        <CardContent className={cn("px-0 transition-opacity", loading && "opacity-80")}>
          <WorkingChart day={asWorking} selected={selected} onSelect={setSelected} showSkips={showSkips} />
        </CardContent>
        <div className="flex flex-wrap gap-x-5 gap-y-1 border-t px-4 py-3 text-xs text-muted-foreground">
          <span>
            Entries are on the corridor candle&apos;s close (B4); the label shows how far past the broken level it
            closed.
          </span>
          <span>Green dot: target (T1) · red: time exit, stop loss or range stop (T2–T4) · grey: day end.</span>
        </div>
      </Card>

      <ResultsCard
        day={asWorking}
        selected={selected}
        onSelect={setSelected}
        tab={tab}
        onTab={setTab}
        goDay={goDay}
        performanceUrl={`/api/level-break/performance?day=${day.date}&${levelBreakQuery(day.params)}`}
      />

      <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)_minmax(0,1fr)]">
        <OpeningCard day={asWorking} />
        <StageBlock step={1} stage={stage("setup")} today={day.setup?.steps.filter((x) => /^S\d/.test(x)) ?? []} />
        <StageBlock step={2} stage={stage("levels")} today={day.setup?.steps.filter((x) => /^L\d/.test(x)) ?? []} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <StageBlock step={3} stage={stage("entry")} today={entryToday} />
        <StageBlock step={4} stage={stage("exit")} today={exitToday} />
      </div>
    </div>
  );
}

function skipSummary(day: LevelBreakDay): string {
  const n = new Map<string, number>();
  for (const k of day.skipped) n.set(k.reason, (n.get(k.reason) ?? 0) + 1);
  return [...n].map(([why, c]) => `${c}: ${why}`).join("; ");
}

function StageBlock({
  step,
  stage,
  today,
}: {
  step: number;
  stage: LevelBreakRules["stages"][number] | undefined;
  today: string[];
}) {
  if (!stage) return null;
  return <StageCard step={step} name={stage.name} summary={stage.summary} rules={stage.rules} today={today} />;
}
