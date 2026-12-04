"use client";

import Link from "next/link";

import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { DEFAULT_LB, LB_PRESETS, type LbOpts, type StrategyOpts } from "@/lib/strategy-url";

const TARGET_PTS = [5, 8, 10, 12, 15, 20, 25, 30, 40, 50];
const AFTERS = [0, 2, 3, 5, 8, 10, 15, 20];
const STOPS = [0, 8, 10, 12, 15, 20, 25, 30, 40, 50];
const WATCHES = [0, 15, 30, 45, 60, 90];

/** The number choices plus the current value, so a value from the URL is always selectable. */
const withValue = (list: number[], v: number) => [...new Set([...list, v])].sort((a, b) => a - b);

type Props = {
  opts: StrategyOpts;
  go: (o: StrategyOpts) => void;
  /** the page with the new settings is loading */
  pending?: boolean;
};

/**
 * Level Break on the replay page: on/off, a preset, and every rule it has (B2, B4, B5, T1-T4). It is
 * drawn next to the grid, like the scalp; "Only Level Break" hides the grid's trades and alerts.
 */
export function LevelBreakControls({ opts, go, pending = false }: Props) {
  const lb = opts.lb;
  const set = (p: Partial<LbOpts>) => go({ ...opts, lb: { ...(lb ?? DEFAULT_LB), ...p } });
  const matches = (p: Partial<LbOpts>) => {
    if (!lb) return false;
    const want = { ...DEFAULT_LB, ...p, only: lb.only };
    return (Object.keys(DEFAULT_LB) as (keyof LbOpts)[]).every((k) => k === "pts" && want.target !== "points" ? true : lb[k] === want[k]);
  };
  const preset = LB_PRESETS.find((x) => matches(x.lb))?.id ?? "custom";

  return (
    <div className="flex basis-full flex-wrap items-center gap-x-4 gap-y-2 border-t pt-2">
      <div className="flex items-center gap-2">
        <Switch id="lb" size="sm" checked={!!lb} onCheckedChange={(on) => go({ ...opts, lb: on ? DEFAULT_LB : null })} />
        <Label htmlFor="lb" className="text-sm font-medium">
          Level Break
        </Label>
        <Link href="/level-break" className="text-xs text-muted-foreground underline underline-offset-4">
          rules
        </Link>
        {pending && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
            <Spinner className="size-3" />
            Updating…
          </span>
        )}
      </div>
      {lb && (
        <>
          <Pick
            id="lb-preset"
            label="Preset"
            value={preset}
            onChange={(v) => {
              const x = LB_PRESETS.find((p) => p.id === v);
              if (x) go({ ...opts, lb: { ...DEFAULT_LB, ...x.lb, only: lb.only } });
            }}
            options={[...LB_PRESETS.map((p) => [p.id, p.label] as [string, string]), ["custom", "Custom"]]}
            disabled={["custom"]}
          />
          <Pick
            id="lb-direction"
            label="B4 Side from"
            value={lb.direction}
            onChange={(v) => set({ direction: v as LbOpts["direction"] })}
            options={[
              ["color", "Candle color"],
              ["fade", "Back to level"],
              ["break", "With break"],
            ]}
          />
          <Pick
            id="lb-target"
            label="T1 Target"
            value={lb.target}
            onChange={(v) => set({ target: v as LbOpts["target"] })}
            options={[
              ["level", "Next level"],
              ["edge", "Range edge"],
              ["points", "Points"],
            ]}
          />
          {lb.target === "points" && (
            <Pick
              id="lb-pts"
              label="Target pts"
              value={String(lb.pts)}
              onChange={(v) => set({ pts: Number(v) })}
              options={withValue(TARGET_PTS, lb.pts).map((n) => [String(n), `+${n}`])}
            />
          )}
          <Pick
            id="lb-after"
            label="T2 Time exit"
            value={String(lb.after)}
            onChange={(v) => set({ after: Number(v) })}
            options={withValue(AFTERS, lb.after).map((n) => [String(n), n === 0 ? "Off" : `${n} candles`])}
          />
          <Pick
            id="lb-stop"
            label="T3 Stop loss"
            value={String(lb.stop)}
            onChange={(v) => set({ stop: Number(v) })}
            options={withValue(STOPS, lb.stop).map((n) => [String(n), n === 0 ? "Off" : `${n} pts`])}
          />
          <Toggle id="lb-rs" label="T4 Range stop" checked={lb.rs} onChange={(rs) => set({ rs })} />
          <Toggle id="lb-body" label="B2 Body crosses" checked={lb.body} onChange={(body) => set({ body })} />
          <Toggle id="lb-same" label="B2 Touch candle can break" checked={lb.same} onChange={(same) => set({ same })} />
          <Pick
            id="lb-watch"
            label="B5 Watch"
            value={String(lb.watch)}
            onChange={(v) => set({ watch: Number(v) })}
            options={withValue(WATCHES, lb.watch).map((n) => [String(n), n === 0 ? "Off" : `${n} min`])}
          />
          <Toggle id="lb-cutoff" label="B5 15:00 cutoff" checked={lb.cutoff} onChange={(cutoff) => set({ cutoff })} />
          <Pick
            id="lb-side"
            label="Side"
            value={lb.side}
            onChange={(v) => set({ side: v as LbOpts["side"] })}
            options={[
              ["both", "Both"],
              ["up", "Buys"],
              ["down", "Sells"],
            ]}
          />
          <Toggle id="lb-only" label="Only Level Break" checked={lb.only} onChange={(only) => set({ only })} />
        </>
      )}
    </div>
  );
}

function Pick({
  id,
  label,
  value,
  onChange,
  options,
  disabled = [],
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
  disabled?: string[];
}) {
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id} className="text-sm font-normal whitespace-nowrap">
        {label}
      </Label>
      <NativeSelect id={id} size="sm" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, text]) => (
          <NativeSelectOption key={v} value={v} disabled={disabled.includes(v)}>
            {text}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  );
}

function Toggle({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-2">
      <Switch id={id} size="sm" checked={checked} onCheckedChange={onChange} />
      <Label htmlFor={id} className="text-sm font-normal whitespace-nowrap">
        {label}
      </Label>
    </div>
  );
}
