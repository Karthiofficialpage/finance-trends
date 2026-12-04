"use client";

import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, RotateCcwIcon, ShuffleIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Calendar } from "@/components/ui/calendar";
import { Card } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { dayLabel } from "@/lib/format";
import type { Candles, WorkingConfirm, WorkingDay, WorkingParams, WorkingRules, WorkingSide } from "@/lib/types";
import { CANDLE_SETS, workingSearch } from "@/lib/working";

export type Want = WorkingParams & { day: string };

const PRESETS: Pick<WorkingParams, "grid" | "band">[] = [
  { grid: 25, band: 8 },
  { grid: 50, band: 15 },
  { grid: 75, band: 20 },
  { grid: 100, band: 25 },
];
const SLIDER_MAX_GRID = 200;
const CUSTOM = "custom";
const presetKey = (p: Pick<WorkingParams, "grid" | "band">) => `${p.grid}/${p.band}`;

const toDate = (d: string) => new Date(`${d}T00:00:00`);
const toKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

type Props = {
  want: Want;
  setWant: (f: (w: Want) => Want) => void;
  day: WorkingDay;
  days: string[];
  rules: WorkingRules;
  loading: boolean;
};

export function WorkingToolbar({ want, setWant, day, days, rules, loading }: Props) {
  const { limits, defaults } = rules;
  const router = useRouter();
  const maxBand = Math.min(limits.max_band, want.grid / 2);
  // X5: the take-profit must stay beyond the furthest entry the range allows
  const nearCap = (grid: number, band: number) => Math.max(0, Math.min(limits.max_near, grid - band - 1));
  const maxNear = nearCap(want.grid, want.band);
  const goDay = (d: string) => setWant((w) => ({ ...w, day: d }));
  const set = (p: Partial<WorkingParams>) => setWant((w) => ({ ...w, ...p }));
  const setGrid = (g: number) =>
    setWant((w) => {
      const grid = clamp(Math.round(g), limits.min_grid, limits.max_grid);
      const band = Math.min(w.band, Math.min(limits.max_band, grid / 2));
      return { ...w, grid, band, near: Math.min(w.near, nearCap(grid, band)) };
    });
  // the candles are not a rule: Reset keeps them
  const isDefault = (Object.keys(defaults) as (keyof WorkingParams)[]).every(
    (k) => k === "candles" || want[k] === defaults[k],
  );
  // another candle set has other days, so the page loads again with that set's days
  const switchCandles = (candles: Candles) => {
    const { day: d, ...p } = want;
    router.push(`/working?${workingSearch(d, { ...p, candles })}`);
  };
  const preset = PRESETS.some((p) => p.grid === want.grid && p.band === want.band) ? presetKey(want) : CUSTOM;

  return (
    <Card className="gap-0 overflow-hidden py-0">
      {/* session */}
      <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-3 py-2">
        <DayNav value={want.day} prevDate={day.prev_date} nextDate={day.next_date} days={days} goDay={goDay} />
        <Field orientation="horizontal" className="w-auto gap-2">
          <FieldLabel htmlFor="candles" className="flex-none text-muted-foreground">
            Candles
          </FieldLabel>
          <Select value={want.candles ?? "1m"} onValueChange={(v) => switchCandles(v as Candles)}>
            <SelectTrigger id="candles" size="sm" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {CANDLE_SETS.map((c) => (
                  <SelectItem key={c.id} value={c.id} title={c.hint}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        {loading && <Spinner className="text-muted-foreground" />}
        <Button variant="ghost" size="sm" className="ml-auto" disabled={isDefault} onClick={() => set({ ...defaults, candles: want.candles })}>
          <RotateCcwIcon />
          Reset
        </Button>
      </div>

      <ToolRow step={1} title="Setup & Grid" rules="S1–S3 · L1–L2">
        <SliderField
          id="grid"
          label="Level gap"
          hint={`Points between levels (L1). Default ${defaults.grid}.`}
          value={want.grid}
          min={limits.min_grid}
          max={Math.max(SLIDER_MAX_GRID, want.grid)}
          inputMax={limits.max_grid}
          step={5}
          unit="pts"
          onChange={setGrid}
        />
        <SliderField
          id="band"
          label="Range ±"
          hint={`Points above and below each level (L2), up to half the gap (${maxBand}). Default ${defaults.band}.`}
          value={want.band}
          min={0}
          max={maxBand}
          inputMax={maxBand}
          step={1}
          unit="pts"
          onChange={(b) =>
            setWant((w) => {
              const band = clamp(Math.round(b), 0, maxBand);
              return { ...w, band, near: Math.min(w.near, nearCap(w.grid, band)) };
            })
          }
        />
        <Field orientation="horizontal" className="w-auto gap-2">
          <FieldLabel htmlFor="preset" className="flex-none text-muted-foreground">
            Preset
          </FieldLabel>
          <Select
            value={preset}
            onValueChange={(v) => {
              if (v === CUSTOM) return;
              const [grid, band] = v.split("/").map(Number);
              setWant((w) => ({ ...w, grid, band, near: Math.min(w.near, nearCap(grid, band)) }));
            }}
          >
            <SelectTrigger id="preset" size="sm" className="w-42 tabular-nums">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {PRESETS.map((p) => (
                  <SelectItem key={presetKey(p)} value={presetKey(p)} className="tabular-nums">
                    {p.grid} / ±{p.band}
                    {p.grid === defaults.grid && p.band === defaults.band && (
                      <span className="text-muted-foreground">default</span>
                    )}
                  </SelectItem>
                ))}
                {preset === CUSTOM && (
                  <SelectItem value={CUSTOM} disabled>
                    Custom · {want.grid} / ±{want.band}
                  </SelectItem>
                )}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </ToolRow>

      <ToolRow step={2} title="Entry" rules="E1–E7">
        <SliderField
          id="watch"
          label="Watch"
          hint={`No entries in the first minutes from 09:15 (E3). 0 switches it off. Default ${defaults.watch}.`}
          value={want.watch}
          min={0}
          max={limits.max_watch}
          inputMax={limits.max_watch}
          step={5}
          unit="min"
          onChange={(m) => set({ watch: clamp(Math.round(m), 0, limits.max_watch) })}
        />
        <Field orientation="horizontal" className="w-auto gap-2">
          <Switch id="cutoff" size="sm" checked={want.cutoff} onCheckedChange={(cutoff) => set({ cutoff })} />
          <Tooltip>
            <TooltipTrigger asChild>
              <FieldLabel
                htmlFor="cutoff"
                className="flex-none cursor-help font-normal whitespace-nowrap text-muted-foreground"
              >
                15:00 cutoff
              </FieldLabel>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">
              E4: no new entries from the 15:00 candle on. A trade already open keeps running.
            </TooltipContent>
          </Tooltip>
        </Field>
        <Field orientation="horizontal" className="w-auto gap-2">
          <FieldLabel className="flex-none text-muted-foreground">Side</FieldLabel>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            spacing={0}
            value={want.side}
            onValueChange={(v) => v && set({ side: v as WorkingSide })}
            aria-label="Which side to trade (E5)"
          >
            <ToggleGroupItem value="both" className="px-3">
              Both
            </ToggleGroupItem>
            <ToggleGroupItem value="up" className="px-3">
              Buy
            </ToggleGroupItem>
            <ToggleGroupItem value="down" className="px-3">
              Sell
            </ToggleGroupItem>
          </ToggleGroup>
        </Field>
        <Field orientation="horizontal" className="w-auto gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <FieldLabel className="flex-none cursor-help whitespace-nowrap text-muted-foreground">
                Next candle
              </FieldLabel>
            </TooltipTrigger>
            <TooltipContent className="max-w-72">
              E6: decide on the candle after the signal and enter at its close. Same color: only if its color agrees.
              Follow: trade its color; against the signal it bets back to the broken level.
            </TooltipContent>
          </Tooltip>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            spacing={0}
            value={want.confirm}
            onValueChange={(v) => v && set({ confirm: v as WorkingConfirm })}
            aria-label="Next-candle confirmation (E6)"
          >
            <ToggleGroupItem value="off" className="px-3">
              Off
            </ToggleGroupItem>
            <ToggleGroupItem value="same" className="px-3">
              Same color
            </ToggleGroupItem>
            <ToggleGroupItem value="follow" className="px-3">
              Follow
            </ToggleGroupItem>
          </ToggleGroup>
        </Field>
        <SliderField
          id="min-reward"
          label="Min reward"
          hint="E7: skip an entry whose take-profit is closer than this many points. 0 switches it off."
          value={want.min_reward}
          min={0}
          max={limits.max_min_reward}
          inputMax={limits.max_min_reward}
          step={1}
          unit="pts"
          onChange={(r) => set({ min_reward: clamp(Math.round(r), 0, limits.max_min_reward) })}
        />
      </ToolRow>

      <ToolRow step={3} title="Exit" rules="X1–X9">
        <SliderField
          id="near"
          label="Near miss"
          hint={`X5: a wick this close to the target counts as reaching it, and the win is taken there. 0 switches it off. Up to ${maxNear} with this gap and range.`}
          value={want.near}
          min={0}
          max={maxNear}
          inputMax={maxNear}
          step={1}
          unit="pts"
          onChange={(n) => set({ near: clamp(Math.round(n), 0, maxNear) })}
        />
        <SliderField
          id="max-loss"
          label="Max loss"
          hint="X6: a resting stop order this many points from the entry, filled when a wick reaches it. Caps every loss. 0 switches it off."
          value={want.max_loss}
          min={0}
          max={50}
          inputMax={limits.max_loss}
          step={1}
          unit="pts"
          onChange={(m) => set({ max_loss: clamp(Math.round(m), 0, limits.max_loss) })}
        />
        <ReadOnly
          label="Target"
          value={want.near ? `${want.grid - want.near} pts` : `${want.grid} pts`}
          hint="X1: a wick touching it is a win. With a near miss (X5), the win is taken that many points before the next level."
        />
        <ReadOnly
          label="Stop loss"
          value="broken level, on close"
          hint="X2: a candle closing at or back across the broken level. A wick alone does not stop out."
        />
        <ReadOnly
          label="Tie"
          value="target"
          hint="X3: one candle touches the target and closes at the stop, the target wins. X4: a trade still open at the day's last candle (15:29) closes at its close."
        />
        <Field orientation="horizontal" className="w-auto gap-2">
          <Switch id="close-book" size="sm" checked={want.close_book} onCheckedChange={(close_book) => set({ close_book })} />
          <Tooltip>
            <TooltipTrigger asChild>
              <FieldLabel
                htmlFor="close-book"
                className="flex-none cursor-help font-normal whitespace-nowrap text-muted-foreground"
              >
                Book at close
              </FieldLabel>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">X7: a win is booked at the close of the candle that reached the take-profit. A close behind the entry makes it a stop (a loss).</TooltipContent>
          </Tooltip>
        </Field>
        <Field orientation="horizontal" className="w-auto gap-2">
          <Switch id="zone-close" size="sm" checked={want.zone_close} onCheckedChange={(zone_close) => set({ zone_close })} />
          <Tooltip>
            <TooltipTrigger asChild>
              <FieldLabel
                htmlFor="zone-close"
                className="flex-none cursor-help font-normal whitespace-nowrap text-muted-foreground"
              >
                Body in target range
              </FieldLabel>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">X8: a win also needs the candle to close inside the target’s ± range or beyond. Signals already there are skipped.</TooltipContent>
          </Tooltip>
        </Field>
        <Field orientation="horizontal" className="w-auto gap-2">
          <Switch id="wick-stop" size="sm" checked={want.wick_stop} onCheckedChange={(wick_stop) => set({ wick_stop })} />
          <Tooltip>
            <TooltipTrigger asChild>
              <FieldLabel
                htmlFor="wick-stop"
                className="flex-none cursor-help font-normal whitespace-nowrap text-muted-foreground"
              >
                Wick stop
              </FieldLabel>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">X9: a wick reaching the stop line exits at the close of that candle, without waiting for a close across it.</TooltipContent>
          </Tooltip>
        </Field>
      </ToolRow>
    </Card>
  );
}


/** Previous / calendar / next day, Latest and a random day: the session row of a strategy page's toolbar. */
export function DayNav({
  value,
  prevDate,
  nextDate,
  days,
  goDay,
}: {
  value: string;
  prevDate: string | null;
  nextDate: string | null;
  days: string[];
  goDay: (d: string) => void;
}) {
  const [calendarOpen, setCalendarOpen] = useState(false);
  const trading = useMemo(() => new Set(days), [days]);
  const last = days[days.length - 1];
  return (
    <>
        <ButtonGroup>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon-sm"
                disabled={!prevDate}
                onClick={() => prevDate && goDay(prevDate)}
                aria-label="Previous trading day"
              >
                <ChevronLeftIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              Previous day <Kbd>←</Kbd>
            </TooltipContent>
          </Tooltip>
          <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="w-44 justify-start font-normal tabular-nums">
                <CalendarIcon />
                {dayLabel(value, { year: "numeric" })}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto overflow-hidden p-0" align="start">
              <Calendar
                mode="single"
                captionLayout="dropdown"
                selected={toDate(value)}
                defaultMonth={toDate(value)}
                startMonth={toDate(days[0])}
                endMonth={toDate(last)}
                disabled={(d) => !trading.has(toKey(d))}
                onSelect={(d) => {
                  if (!d) return;
                  setCalendarOpen(false);
                  goDay(toKey(d));
                }}
              />
            </PopoverContent>
          </Popover>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon-sm"
                disabled={!nextDate}
                onClick={() => nextDate && goDay(nextDate)}
                aria-label="Next trading day"
              >
                <ChevronRightIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              Next day <Kbd>→</Kbd>
            </TooltipContent>
          </Tooltip>
        </ButtonGroup>
        <ButtonGroup>
          <Button variant="outline" size="sm" onClick={() => goDay(last)} disabled={value === last}>
            Latest
          </Button>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="Random day"
                onClick={() => goDay(days[Math.floor(Math.random() * days.length)])}
              >
                <ShuffleIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Random day</TooltipContent>
          </Tooltip>
        </ButtonGroup>
    </>
  );
}

/** One stage of the strategy in the toolbar: its name in a fixed column, its controls in a row beside it. */
export function ToolRow({
  step,
  title,
  rules,
  children,
}: {
  step: number;
  title: string;
  rules: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid border-b last:border-b-0 md:grid-cols-[176px_minmax(0,1fr)]">
      <div className="flex items-center gap-2 border-b px-3 py-2 md:border-r md:border-b-0">
        <Badge variant="secondary" className="size-5 rounded-full p-0 tabular-nums">
          {step}
        </Badge>
        <div className="flex flex-col leading-tight">
          <span className="text-sm font-medium">{title}</span>
          <span className="font-mono text-[11px] text-muted-foreground">{rules}</span>
        </div>
      </div>
      <div className="flex min-h-11 flex-wrap items-center gap-x-5 gap-y-2 px-3 py-2">{children}</div>
    </div>
  );
}

/** A fixed part of the rule, shown in the toolbar so every stage reads the same way. */
function ReadOnly({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex cursor-help items-center gap-2 text-sm">
          <span className="text-muted-foreground">{label}</span>
          <Badge variant="outline" className="font-normal">
            {value}
          </Badge>
        </div>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{hint}</TooltipContent>
    </Tooltip>
  );
}

/** A number with a slider and a box to type it: label, slider, value with its unit, all on one line. */
export function SliderField({
  id,
  label,
  hint,
  value,
  min,
  max,
  inputMax,
  step,
  unit,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  inputMax: number;
  step: number;
  unit: string;
  onChange: (v: number) => void;
}) {
  // what is typed, until Enter or leaving the box; otherwise the box shows the current value
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const n = Number(draft);
    if (draft !== null && draft.trim() !== "" && Number.isFinite(n)) onChange(Math.min(n, inputMax));
    setDraft(null);
  };
  return (
    <Field orientation="horizontal" className="w-auto gap-3">
      <Tooltip>
        <TooltipTrigger asChild>
          <FieldLabel htmlFor={id} className="w-20 flex-none cursor-help whitespace-nowrap text-muted-foreground">
            {label}
          </FieldLabel>
        </TooltipTrigger>
        <TooltipContent className="max-w-64">{hint}</TooltipContent>
      </Tooltip>
      <Slider
        aria-label={label}
        className="w-28 [&_[data-slot=slider-track]]:bg-input"
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([v]) => onChange(v)}
      />
      <InputGroup className="h-7 w-22">
        <InputGroupInput
          id={id}
          inputMode="numeric"
          className="text-right font-mono tabular-nums"
          value={draft ?? String(value)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText className="text-xs">{unit}</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
    </Field>
  );
}
