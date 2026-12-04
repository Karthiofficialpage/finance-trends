"use client";

import { RotateCcwIcon } from "lucide-react";
import { useRouter } from "next/navigation";

import { DayNav, SliderField, ToolRow } from "@/components/working/working-toolbar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { LEVEL_BREAK_DEFAULTS, levelBreakSearch } from "@/lib/level-break";
import type { Candles, LevelBreakDay, LevelBreakParams, LevelBreakRules } from "@/lib/types";
import { CANDLE_SETS } from "@/lib/working";

export type LevelBreakWant = LevelBreakParams & { day: string };

/** The set-ups the backtest looked at most, one click each. */
const PRESETS: {
  id: string;
  label: string;
  hint: string;
  p: Partial<LevelBreakParams>;
}[] = [
  {
    id: "rules",
    label: "Your rules",
    hint: "Corridor color, next level, 5-candle time exit, no stop",
    p: {},
  },
  {
    id: "stop20",
    label: "+ 20-pt stop",
    hint: "Your rules with a 20-point stop loss",
    p: { stop: 20 },
  },
  {
    id: "fade",
    label: "Fade +8 / −20",
    hint: "Back toward the level, 8-point target, 20-point stop",
    p: {
      direction: "fade",
      target: "points",
      target_pts: 8,
      stop: 20,
      after: 0,
    },
  },
  {
    id: "wide",
    label: "Color +10 / −40",
    hint: "Corridor color, 10-point target, 40-point stop, 60-minute watch",
    p: { target: "points", target_pts: 10, stop: 40, after: 0, watch: 60 },
  },
  {
    id: "break30",
    label: "Break, level / −30",
    hint: "The break's way, next level, 30-point stop",
    p: { direction: "break", target: "level", stop: 30, after: 0 },
  },
];

const CUSTOM = "custom";

type Props = {
  want: LevelBreakWant;
  setWant: (f: (w: LevelBreakWant) => LevelBreakWant) => void;
  day: LevelBreakDay;
  days: string[];
  rules: LevelBreakRules;
  loading: boolean;
};

export function LevelBreakToolbar({ want, setWant, day, days, rules, loading }: Props) {
  const { limits } = rules;
  const router = useRouter();
  const goDay = (d: string) => setWant((w) => ({ ...w, day: d }));
  const set = (p: Partial<LevelBreakParams>) => setWant((w) => ({ ...w, ...p }));
  const ruleKeys = Object.keys(LEVEL_BREAK_DEFAULTS) as (keyof LevelBreakParams)[];
  const matches = (p: Partial<LevelBreakParams>) =>
    ruleKeys.every((k) => want[k] === { ...LEVEL_BREAK_DEFAULTS, ...p }[k]);
  const preset = PRESETS.find((x) => matches(x.p))?.id ?? CUSTOM;
  const switchCandles = (candles: Candles) => {
    const { day: d, ...p } = want;
    router.push(`/level-break?${levelBreakSearch(d, { ...p, candles })}`);
  };

  return (
    <Card className="gap-0 overflow-hidden py-0">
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
        <Field orientation="horizontal" className="w-auto gap-2">
          <FieldLabel htmlFor="preset" className="flex-none text-muted-foreground">
            Preset
          </FieldLabel>
          <Select
            value={preset}
            onValueChange={(v) => {
              const x = PRESETS.find((p) => p.id === v);
              if (x) set({ ...LEVEL_BREAK_DEFAULTS, ...x.p, candles: want.candles });
            }}
          >
            <SelectTrigger id="preset" size="sm" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {PRESETS.map((p) => (
                  <SelectItem key={p.id} value={p.id} title={p.hint}>
                    {p.label}
                  </SelectItem>
                ))}
                <SelectItem value={CUSTOM} disabled>
                  Custom
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        {loading && <Spinner className="text-muted-foreground" />}
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          disabled={preset === "rules"}
          onClick={() => set({ ...LEVEL_BREAK_DEFAULTS, candles: want.candles })}
        >
          <RotateCcwIcon />
          Reset
        </Button>
      </div>

      <ToolRow step={1} title="Setup & Grid" rules="S1–S3 · L1–L2">
        <SliderField
          id="grid"
          label="Level gap"
          hint="Points between levels (L1), as in the Working Strategy."
          value={want.grid}
          min={limits.min_grid}
          max={Math.max(200, want.grid)}
          inputMax={limits.max_grid}
          step={5}
          unit="pts"
          onChange={(g) => set({ grid: g, band: Math.min(want.band, g / 2 - 1) })}
        />
        <SliderField
          id="band"
          label="Range ±"
          hint="The range above and below each level (L2): a break closes past it."
          value={want.band}
          min={1}
          max={Math.max(1, Math.floor(want.grid / 2 - 1))}
          inputMax={want.grid / 2 - 1}
          step={1}
          unit="pts"
          onChange={(b) => set({ band: b })}
        />
      </ToolRow>

      <ToolRow step={2} title="Entry" rules="B1–B5">
        <Choice
          label="Side from"
          hint="B4: the corridor candle's color (your rule), always back toward the broken level, or always the break's way."
          value={want.direction}
          options={[
            ["color", "Candle color"],
            ["fade", "Back to level"],
            ["break", "With break"],
          ]}
          onChange={(v) => set({ direction: v as LevelBreakParams["direction"] })}
        />
        <Toggle
          id="body-cross"
          label="Body crosses"
          hint="B2: the break candle must open on the level's side of the range line and close past it. Off: any close past the range counts."
          checked={want.body_cross}
          onChange={(v) => set({ body_cross: v })}
        />
        <Toggle
          id="same-candle"
          label="Touch candle can break"
          hint="B2: the candle that touches the level may itself be the break. Off: the break must come on a later candle."
          checked={want.same_candle}
          onChange={(v) => set({ same_candle: v })}
        />
        <SliderField
          id="watch"
          label="Watch"
          hint="B5: no entries in the first this-many minutes from 09:15."
          value={want.watch}
          min={0}
          max={limits.max_watch}
          inputMax={limits.max_watch}
          step={5}
          unit="min"
          onChange={(v) => set({ watch: Math.round(v) })}
        />
        <Toggle
          id="cutoff"
          label="15:00 cutoff"
          hint="B5: no new entries from the 15:00 candle on."
          checked={want.cutoff}
          onChange={(v) => set({ cutoff: v })}
        />
        <Choice
          label="Side"
          hint="Take buys, sells or both."
          value={want.side}
          options={[
            ["both", "Both"],
            ["up", "Buy"],
            ["down", "Sell"],
          ]}
          onChange={(v) => set({ side: v as LevelBreakParams["side"] })}
        />
      </ToolRow>

      <ToolRow step={3} title="Exit" rules="T1–T5">
        <Choice
          label="Target"
          hint="T1: the next grid level, the near edge of its range, or a fixed number of points from the entry."
          value={want.target}
          options={[
            ["level", "Next level"],
            ["edge", "Range edge"],
            ["points", "Points"],
          ]}
          onChange={(v) => set({ target: v as LevelBreakParams["target"] })}
        />
        {want.target === "points" && (
          <SliderField
            id="target-pts"
            label="Target pts"
            hint="T1: points from the entry."
            value={want.target_pts}
            min={1}
            max={limits.max_target_pts}
            inputMax={limits.max_target_pts}
            step={1}
            unit="pts"
            onChange={(v) => set({ target_pts: Math.max(1, v) })}
          />
        )}
        <SliderField
          id="after"
          label="Time exit"
          hint="T2: from this candle after the entry on, the first close behind the entry price exits. 0 switches it off."
          value={want.after}
          min={0}
          max={20}
          inputMax={limits.max_after}
          step={1}
          unit="bars"
          onChange={(v) => set({ after: Math.round(v) })}
        />
        <SliderField
          id="stop"
          label="Stop loss"
          hint="T3: a resting stop this many points from the entry; a wick reaching it exits there. 0 switches it off."
          value={want.stop}
          min={0}
          max={limits.max_stop}
          inputMax={limits.max_stop}
          step={1}
          unit="pts"
          onChange={(v) => set({ stop: v })}
        />
        <Toggle
          id="range-stop"
          label="Range stop"
          hint="T4: a close back inside the range the trade moved away from exits at that close."
          checked={want.range_stop}
          onChange={(v) => set({ range_stop: v })}
        />
      </ToolRow>
    </Card>
  );
}

function Choice({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
}) {
  return (
    <Field orientation="horizontal" className="w-auto gap-2">
      <Tooltip>
        <TooltipTrigger asChild>
          <FieldLabel className="flex-none cursor-help whitespace-nowrap text-muted-foreground">{label}</FieldLabel>
        </TooltipTrigger>
        <TooltipContent className="max-w-72">{hint}</TooltipContent>
      </Tooltip>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={0}
        value={value}
        onValueChange={(v) => v && onChange(v)}
        aria-label={label}
      >
        {options.map(([v, text]) => (
          <ToggleGroupItem key={v} value={v} className="px-3">
            {text}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Field>
  );
}

function Toggle({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <Field orientation="horizontal" className="w-auto gap-2">
      <Switch id={id} size="sm" checked={checked} onCheckedChange={onChange} />
      <Tooltip>
        <TooltipTrigger asChild>
          <FieldLabel
            htmlFor={id}
            className="flex-none cursor-help font-normal whitespace-nowrap text-muted-foreground"
          >
            {label}
          </FieldLabel>
        </TooltipTrigger>
        <TooltipContent className="max-w-64">{hint}</TooltipContent>
      </Tooltip>
    </Field>
  );
}
