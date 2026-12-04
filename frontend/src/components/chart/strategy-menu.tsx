"use client";

import { ChevronDownIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Separator } from "@/components/ui/separator";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  CONFIRM_CHOICES,
  DEFAULT_OPTS,
  SCALP_IDS,
  SCALP_NAMES,
  type ScalpId,
  type StrategyOpts,
  clampEntry,
  clampMaxLoss,
  clampMaxTrades,
  clampNearMiss,
  clampWatch,
  optsLabel,
} from "@/lib/strategy-url";
import { MAX_ENTRY_DISTANCE, MAX_LOSS, MAX_OPENING_WATCH, MAX_TARGET_TOLERANCE, MAX_TRADES_PER_DAY } from "@/lib/trend-core/strategy";
import type { ConfirmMode } from "@/lib/trend-core/strategy";

import type { StrategyLayers, StrategyMode } from "./settings";

export type RuleSetChoice = { id: string; name: string; zones: boolean };

type Props = {
  mode: StrategyMode;
  ruleset: string;
  rulesets: RuleSetChoice[];
  opts: StrategyOpts;
  layers: StrategyLayers;
  /** the chart's timeframe allows a strategy (intraday) */
  enabled: boolean;
  onChange: (p: { strat?: StrategyMode; ruleset?: string; opts?: StrategyOpts; layers?: StrategyLayers }) => void;
};

function Check({ id, label, hint, checked, onChange }: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start gap-2 py-1" title={hint}>
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <Label htmlFor={id} className="text-xs leading-4 font-normal">
        {label}
      </Label>
    </div>
  );
}

function Num({
  id,
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
  blank,
}: {
  id: string;
  label: string;
  value: number | null;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (v: number | null) => void;
  /** empty input means "no value" (null) */
  blank?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-0.5">
      {label && (
        <Label htmlFor={id} className="text-xs font-normal">
          {label}
        </Label>
      )}
      <span className="flex items-center gap-1 text-muted-foreground">
        <Input
          id={id}
          type="number"
          className="h-7 w-[4.5rem] text-right text-xs tabular-nums"
          min={min}
          max={max}
          step={step}
          value={value ?? ""}
          placeholder={blank ? "any" : undefined}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === "") return onChange(blank ? null : min);
            const v = Number(raw);
            if (Number.isFinite(v)) onChange(v);
          }}
        />
        {unit}
      </span>
    </div>
  );
}

const H = ({ children }: { children: React.ReactNode }) => (
  <>
    <Separator className="my-2.5 first:hidden" />
    <div className="mb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{children}</div>
  </>
);

/** The chart's Strategy menu: off, the Working Strategy, or a replay rule set with every option of the Strategy replay page. */
export function StrategyMenu({ mode, ruleset, rulesets, opts, layers, enabled, onChange }: Props) {
  const set = (p: Partial<StrategyOpts>) => onChange({ opts: { ...opts, ...p } });
  const setLayer = (p: Partial<StrategyLayers>) => onChange({ layers: { ...layers, ...p } });
  const rs = rulesets.find((r) => r.id === ruleset);
  const label = mode === "off" ? "Strategy: off" : mode === "working" ? "Working Strategy" : `Rule set ${rs?.name ?? ruleset}`;
  const active = mode === "rules" ? optsLabel(opts) : "";

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant={mode !== "off" ? "secondary" : "ghost"} disabled={!enabled} title={enabled ? "Strategy on the chart" : "Switch to a minute or hour timeframe to see a strategy"}>
          {label}
          <ChevronDownIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="max-h-[80vh] w-[380px] overflow-y-auto p-3 text-xs" align="start">
        <H>Strategy on the chart</H>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              ["off", "Off"],
              ["working", "Working"],
              ["rules", "Rule set"],
            ] as [StrategyMode, string][]
          ).map(([m, l]) => (
            <Button key={m} size="xs" variant={mode === m ? "secondary" : "outline"} onClick={() => onChange({ strat: m })} aria-pressed={mode === m}>
              {l}
            </Button>
          ))}
        </div>
        <p className="mt-1.5 text-muted-foreground">
          {mode === "working"
            ? "The Working Strategy with its default numbers, on the chart's candle set. Change its rules on the Working Strategy page."
            : mode === "rules"
              ? "A Strategy replay rule set on the 1-minute history, with every option of the replay page. Drawn on any minute or hour chart."
              : "Pick a strategy to draw it on the session at the right edge of the chart (or at the replay cut)."}
        </p>

        {mode !== "off" && (
          <>
            <H>Show</H>
            <div className="grid grid-cols-2 gap-x-3">
              <Check id="ly-bands" label="Level ranges" checked={layers.bands} onChange={(v) => setLayer({ bands: v })} />
              <Check id="ly-skips" label="Skipped signals" checked={layers.skips} onChange={(v) => setLayer({ skips: v })} />
              {mode === "rules" && <Check id="ly-zones" label="S/R zones (v3)" checked={layers.zones} onChange={(v) => setLayer({ zones: v })} />}
              {mode === "rules" && <Check id="ly-scalp" label="Scalp trades" checked={layers.scalp} onChange={(v) => setLayer({ scalp: v })} />}
            </div>
          </>
        )}

        {mode === "rules" && (
          <>
            <H>Rule set</H>
            <div className="flex flex-wrap gap-1">
              {rulesets.map((r) => (
                <Button key={r.id} size="xs" variant={r.id === ruleset ? "secondary" : "outline"} onClick={() => onChange({ ruleset: r.id })} aria-pressed={r.id === ruleset}>
                  {r.name}
                </Button>
              ))}
              {rulesets.length === 0 && <span className="text-muted-foreground">Loading rule sets…</span>}
            </div>

            <H>Entry</H>
            <Num id="o-watch" label="E4 opening watch" value={opts.watch} min={0} max={MAX_OPENING_WATCH} step={5} unit="min" onChange={(v) => set({ watch: clampWatch(v ?? 0) })} />
            <Check id="o-fvg" label="E5 fair value gap needed" checked={opts.fvg} onChange={(v) => set({ fvg: v })} />
            <Check id="o-fw" label="E6 wait after a failed trade" checked={opts.fw} onChange={(v) => set({ fw: v })} />
            <Check id="o-trend" label="E7 trade with the day's trend" checked={opts.trend} onChange={(v) => set({ trend: v })} />
            <div className="flex items-center justify-between gap-2 py-0.5">
              <span>E8 entry window (pts past the level)</span>
              <span className="flex items-center gap-1">
                <Num id="o-emin" label="" value={opts.emin} min={0} max={MAX_ENTRY_DISTANCE} step={0.5} blank onChange={(v) => set({ emin: clampEntry(v) })} />
                –
                <Num id="o-emax" label="" value={opts.emax} min={0} max={MAX_ENTRY_DISTANCE} step={0.5} blank onChange={(v) => set({ emax: clampEntry(v) })} />
              </span>
            </div>
            <Num id="o-maxn" label="E9 entries a day (0 = no limit)" value={opts.maxn} min={0} max={MAX_TRADES_PER_DAY} step={1} onChange={(v) => set({ maxn: clampMaxTrades(v ?? 0) })} />
            <div className="flex items-center justify-between gap-2 py-0.5">
              <Label htmlFor="o-conf" className="text-xs font-normal">
                E10 next-candle confirmation
              </Label>
              <NativeSelect id="o-conf" size="sm" className="w-40 text-xs" value={opts.conf} onChange={(e) => set({ conf: e.target.value as ConfirmMode })}>
                {CONFIRM_CHOICES.map(([v, l]) => (
                  <NativeSelectOption key={v} value={v}>
                    {l}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
            <Check id="o-rearm" label="E11 re-arm after a target" checked={opts.rearm} onChange={(v) => set({ rearm: v })} />

            <H>Exit</H>
            <div className="flex items-center justify-between gap-2">
              <Check id="o-x5" label="X5 near-miss target" checked={opts.on} onChange={(v) => set({ on: v })} />
              <Num id="o-pts" label="" value={opts.pts} min={0} max={MAX_TARGET_TOLERANCE} step={0.25} unit="pts" onChange={(v) => set({ pts: clampNearMiss(v ?? 0) })} />
            </div>
            <Check id="o-qx" label="X6 quick exit (next candle closes against)" checked={opts.qx} onChange={(v) => set({ qx: v })} />
            <Check id="o-cx" label="X7 a win needs a close in the range" checked={opts.cx} onChange={(v) => set({ cx: v })} />
            <Check id="o-lf" label="X8 win fills at the take-profit (limit)" checked={opts.lf} onChange={(v) => set({ lf: v })} />
            <Check id="o-cb" label="X9 book wins at the candle's close" checked={opts.cb} onChange={(v) => set({ cb: v })} />
            <Check id="o-zc" label="X10 body in the target's range" checked={opts.zc} onChange={(v) => set({ zc: v })} />
            <Check id="o-ws" label="X11 wick stop" checked={opts.ws} onChange={(v) => set({ ws: v })} />
            <Num id="o-ml" label="X12 max loss (0 = off)" value={opts.ml} min={0} max={MAX_LOSS} step={0.5} unit="pts" onChange={(v) => set({ ml: clampMaxLoss(v ?? 0) })} />

            <H>Scalp (separate strategy)</H>
            <NativeSelect
              size="sm"
              className="w-full text-xs"
              aria-label="Scalp preset"
              value={opts.scalp}
              onChange={(e) => {
                set({ scalp: e.target.value as ScalpId });
                setLayer({ scalp: true });
              }}
            >
              {SCALP_IDS.map((id) => (
                <NativeSelectOption key={id} value={id}>
                  {SCALP_NAMES[id]}
                </NativeSelectOption>
              ))}
            </NativeSelect>

            <Separator className="my-2.5" />
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-muted-foreground" title={active}>
                {active || "Defaults"}
              </span>
              <Button size="xs" variant="ghost" onClick={() => onChange({ opts: DEFAULT_OPTS })}>
                Reset
              </Button>
            </div>
            {rs?.zones === false && layers.zones && <p className="text-muted-foreground">This rule set doesn&apos;t track S/R zones.</p>}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
