"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { dayLabel, price, signed } from "@/lib/format";
import type { WorkingDay, WorkingRules } from "@/lib/types";
import { workingSearch } from "@/lib/working";
import { cn } from "@/lib/utils";

import { WorkingChart } from "./working-chart";
import { LevelsCard, OpeningCard, StageCard } from "./working-explain";
import { type Want, WorkingToolbar } from "./working-toolbar";
import { type ResultsTab, ResultsCard } from "./working-results";
import { DayStats, resultOf } from "./working-trades";

type Props = { days: string[]; initialDay: WorkingDay; initialRules: WorkingRules };

const sameParams = (w: Want, d: WorkingDay) =>
  w.day === d.date &&
  (w.candles ?? "1m") === (d.params.candles ?? "1m") &&
  w.grid === d.params.grid &&
  w.band === d.params.band &&
  w.watch === d.params.watch &&
  w.cutoff === d.params.cutoff &&
  w.side === d.params.side &&
  w.near === d.params.near &&
  w.confirm === d.params.confirm &&
  w.max_loss === d.params.max_loss &&
  w.min_reward === d.params.min_reward &&
  w.close_book === d.params.close_book &&
  w.zone_close === d.params.zone_close &&
  w.wick_stop === d.params.wick_stop;

export function WorkingView({ days, initialDay, initialRules }: Props) {
  const [day, setDay] = useState(initialDay);
  const [rules, setRules] = useState(initialRules);
  const [want, setWant] = useState<Want>({ day: initialDay.date, ...initialDay.params });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [showSkips, setShowSkips] = useState(false);
  const [tab, setTab] = useState<ResultsTab>("day");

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
        const q = workingSearch(d, p);
        const res = await fetch(`/api/working?${q}`, { signal: ac.signal });
        const body = await res.json();
        if (!res.ok) throw new Error(body.detail ?? `Request failed: ${res.status}`);
        setDay(body.day);
        setRules(body.rules);
        setSelected(null);
        setError(null);
        window.history.replaceState(null, "", `/working?${q}`);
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
  const tradeLines = day.trades.map(
    (t, i) =>
      `#${i + 1} ${t.side === "up" ? "Buy" : "Sell"}${t.rule === "E6" ? (t.flip ? " (E6 flip)" : " (E6)") : ""} at ${price(t.entry_price)} (${t.distance.toFixed(2)} past ${price(t.level)}) → ${resultOf(t).label.toLowerCase()} at ${price(t.exit_price)}, ${signed(t.points)} pts (${resultOf(t).rule}).`,
  );
  const entryToday =
    day.setup?.anchor != null
      ? [
          `${s.trades + s.skipped} signals: ${s.trades} taken, ${s.skipped} skipped${
            s.skipped ? ` (${summarizeSkips(day)})` : ""
          }.`,
        ]
      : [];
  const exitToday = s.trades
    ? [
        `${s.wins} reached the target, ${s.stops} stopped out${s.eod ? `, ${s.eod} closed at the day's end` : ""}: ${signed(s.points)} pts.`,
        ...tradeLines,
      ]
    : [];

  return (
    <div className="flex flex-col gap-6">
      <WorkingToolbar want={want} setWant={setWant} day={day} days={days} rules={rules} loading={loading} />

      {error && (
        <Alert variant="destructive">
          <AlertTitle>Couldn&apos;t update</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* chart, full width */}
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
            <DayStats day={day} />
          </div>
        </CardHeader>
        <CardContent className={cn("px-0 transition-opacity", loading && "opacity-80")}>
          <WorkingChart day={day} selected={selected} onSelect={setSelected} showSkips={showSkips} />
        </CardContent>
        <div className="flex flex-wrap gap-x-5 gap-y-1 border-t px-4 py-3 text-xs text-muted-foreground">
          <Legend swatch={<i className="inline-block w-5 border-t-2 border-anchor" />}>Starting line (S2)</Legend>
          <Legend swatch={<i className="inline-block w-5 border-t border-level" />}>
            Level every {day.params.grid} pts (L1) · stop loss of a trade that broke it (X2)
          </Legend>
          <Legend
            swatch={
              <i className="inline-block h-3 w-5 border-y border-dashed border-[var(--zone-edge)] bg-[var(--zone)]" />
            }
          >
            ±{day.params.band} pt range (L2)
          </Legend>
          <Legend swatch={<i className="inline-block size-2.5 rounded-full bg-up" />}>Target reached (X1)</Legend>
          <Legend swatch={<i className="inline-block size-2.5 rounded-full bg-down" />}>Stopped out (X2)</Legend>
          <Legend swatch={<i className="inline-block size-2.5 rounded-full bg-eod" />}>Closed at day end (X4)</Legend>
          <Legend swatch={<i className="inline-block w-5 border-t border-dashed border-muted-foreground" />}>
            Target line
          </Legend>
        </div>
      </Card>

      <ResultsCard day={day} selected={selected} onSelect={setSelected} tab={tab} onTab={setTab} goDay={goDay} />

      {/* how it works, with this day's numbers */}
      <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)_minmax(0,1fr)]">
        <OpeningCard day={day} />
        <StageBlock step={1} stage={stage("setup")} today={day.setup?.steps.filter((x) => /^S\d/.test(x)) ?? []} />
        <StageBlock step={2} stage={stage("levels")} today={day.setup?.steps.filter((x) => /^L\d/.test(x)) ?? []} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <StageBlock step={3} stage={stage("entry")} today={entryToday} />
        <StageBlock step={4} stage={stage("exit")} today={exitToday} />
      </div>

      <LevelsCard day={day} />
    </div>
  );
}

function summarizeSkips(day: WorkingDay): string {
  const n = new Map<string, number>();
  for (const k of day.skipped) n.set(k.rule, (n.get(k.rule) ?? 0) + 1);
  return [...n].map(([rule, c]) => `${c} by ${rule}`).join(", ");
}

function StageBlock({
  step,
  stage,
  today,
}: {
  step: number;
  stage: WorkingRules["stages"][number] | undefined;
  today: string[];
}) {
  if (!stage) return null;
  return <StageCard step={step} name={stage.name} summary={stage.summary} rules={stage.rules} today={today} />;
}

function Legend({ swatch, children }: { swatch: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      {swatch}
      {children}
    </span>
  );
}
