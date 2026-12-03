"use client";

import { ArrowRightIcon, CircleAlertIcon, PlayIcon } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";

import { evaluateAction } from "@/app/lab/actions";
import { AdoptButton } from "@/components/lab/adopt-button";
import { EquitySpark } from "@/components/lab/equity-spark";
import { MetricGrid } from "@/components/lab/metric-grid";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  CONFIRM_CHOICES,
  clampNearMiss,
  clampWatch,
  optsLabel,
  parseConfirm,
  parseWindow,
  type StrategyOpts,
  strategyHref,
  windowParam,
} from "@/lib/strategy-url";
import { MAX_OPENING_WATCH, MAX_TARGET_TOLERANCE } from "@/lib/trend-core/strategy";
import type { LabEvaluation, RuleSet } from "@/lib/types";

const WINDOWS = ["", "15-20", "17-25", "17-30", "20-30"];
const DAILY_LIMITS = [0, 1, 2, 3, 5];

type Props = {
  rulesets: RuleSet[];
  initialRuleset: string;
  initialOpts: StrategyOpts;
  cost: number;
  since: string | null;
  adoptedName: string | null;
};

/** Pick any combination of rules, replay it over the whole history and adopt it if it is the best. */
export function LabBuilder({ rulesets, initialRuleset, initialOpts, cost, since, adoptedName }: Props) {
  const [ruleset, setRuleset] = useState(initialRuleset);
  const [opts, setOpts] = useState(initialOpts);
  const [result, setResult] = useState<{ ruleset: string; opts: StrategyOpts; data: LabEvaluation } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<StrategyOpts>) => setOpts((o) => ({ ...o, ...patch }));

  const run = () =>
    start(async () => {
      setError(null);
      const out = await evaluateAction(ruleset, opts, cost, since);
      if (out.ok) setResult({ ruleset, opts, data: out.result });
      else setError(out.error);
    });

  const name = (rs: string, o: StrategyOpts) => `Custom: ${rs}${optsLabel(o) ? ` + ${optsLabel(o)}` : ""}`;
  const stale = result !== null && (result.ruleset !== ruleset || JSON.stringify(result.opts) !== JSON.stringify(opts));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Build your own</CardTitle>
        <CardDescription>
          Switch rules on and off, then run it over every session. A new combination takes 5-10 seconds the first
          time; after that it is instant.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="flex flex-col gap-3 text-sm">
          <Field label="Rule set" htmlFor="b-rs">
            <NativeSelect id="b-rs" size="sm" value={ruleset} onChange={(e) => setRuleset(e.target.value)}>
              {rulesets.map((r) => (
                <NativeSelectOption key={r.id} value={r.id}>
                  {r.id} · {r.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field label={<><Code>X5</Code> Take profit early by</>} htmlFor="b-x5">
            <div className="flex items-center gap-2">
              <Switch id="b-x5" size="sm" checked={opts.on} onCheckedChange={(on) => set({ on })} aria-label="X5 on" />
              <Input
                type="number"
                min={0}
                max={MAX_TARGET_TOLERANCE}
                step={1}
                value={opts.pts}
                disabled={!opts.on}
                onChange={(e) => set({ pts: clampNearMiss(Number(e.target.value)) })}
                aria-label="X5 points before the target"
                className="h-7 w-16 px-2 text-right tabular-nums"
              />
              <span className="text-muted-foreground">pts</span>
            </div>
          </Field>
          <Field label={<><Code>E4</Code> Opening watch</>} htmlFor="b-e4">
            <div className="flex items-center gap-2">
              <Input
                id="b-e4"
                type="number"
                min={0}
                max={MAX_OPENING_WATCH}
                step={15}
                value={opts.watch}
                onChange={(e) => set({ watch: clampWatch(Number(e.target.value)) })}
                className="h-7 w-16 px-2 text-right tabular-nums"
              />
              <span className="text-muted-foreground">min</span>
            </div>
          </Field>
          <Toggle id="b-e5" code="E5" label="Fair value gap" checked={opts.fvg} onChange={(fvg) => set({ fvg })} />
          <Toggle id="b-e6" code="E6" label="Wait after a failure" checked={opts.fw} onChange={(fw) => set({ fw })} />
          <Toggle id="b-e7" code="E7" label="Trend with the day" checked={opts.trend} onChange={(trend) => set({ trend })} />
          <Field label={<><Code>E8</Code> Entry window</>} htmlFor="b-e8">
            <NativeSelect
              id="b-e8"
              size="sm"
              value={windowParam(opts)}
              onChange={(e) => {
                const [emin, emax] = parseWindow(e.target.value);
                set({ emin, emax });
              }}
            >
              {[...new Set([...WINDOWS, windowParam(opts)])].map((w) => (
                <NativeSelectOption key={w} value={w}>
                  {w ? `${w.replace("-", "–")} pts past the level` : "Off"}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field label={<><Code>E9</Code> Trades a day</>} htmlFor="b-e9">
            <NativeSelect id="b-e9" size="sm" value={String(opts.maxn)} onChange={(e) => set({ maxn: Number(e.target.value) })}>
              {[...new Set([...DAILY_LIMITS, opts.maxn])].sort((a, b) => a - b).map((n) => (
                <NativeSelectOption key={n} value={String(n)}>
                  {n === 0 ? "No limit" : `At most ${n}`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field label={<><Code>E10</Code> Next candle</>} htmlFor="b-e10">
            <NativeSelect id="b-e10" size="sm" value={opts.conf} onChange={(e) => set({ conf: parseConfirm(e.target.value) })}>
              {CONFIRM_CHOICES.map(([v, label]) => (
                <NativeSelectOption key={v} value={v}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Toggle id="b-e11" code="E11" label="Re-arm after target" checked={opts.rearm} onChange={(rearm) => set({ rearm })} />
          <Toggle id="b-x6" code="X6" label="Quick exit (next candle against)" checked={opts.qx} onChange={(qx) => set({ qx })} />
          <Toggle id="b-x7" code="X7" label="Close in the take-profit range" checked={opts.cx} onChange={(cx) => set({ cx })} />
          <Toggle id="b-x8" code="X8" label="Limit-order fill at the take-profit" checked={opts.lf} onChange={(lf) => set({ lf })} />
          <Toggle id="b-x9" code="X9" label="Book wins at the candle close" checked={opts.cb} onChange={(cb) => set({ cb })} />
          <Toggle id="b-x10" code="X10" label="Body in the target's ±15 range" checked={opts.zc} onChange={(zc) => set({ zc })} />
          <Toggle id="b-x11" code="X11" label="Wick stop at the wrong line" checked={opts.ws} onChange={(ws) => set({ ws })} />
          <label className="flex items-center gap-2 text-sm">
            <span className="font-mono text-muted-foreground">X12</span> Max loss
            <select
              className="rounded-md border bg-background px-2 py-1 text-sm"
              value={String(opts.ml)}
              onChange={(e) => set({ ml: Number(e.target.value) })}
              aria-label="X12 max-loss stop in points"
            >
              {[0, 5, 8, 10, 12, 15, 20, 25, 30].map((n) => (
                <option key={n} value={String(n)}>
                  {n === 0 ? "Off" : `${n} pts`}
                </option>
              ))}
            </select>
          </label>
          <Button onClick={run} disabled={pending} className="mt-1 w-fit">
            {pending ? <Spinner /> : <PlayIcon />} {pending ? "Replaying every session…" : "Run backtest"}
          </Button>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {error && (
            <Alert variant="destructive">
              <CircleAlertIcon />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {result ? (
            <div className={stale ? "opacity-50 transition-opacity" : undefined}>
              <p className="mb-3 font-mono text-xs text-muted-foreground">
                {result.ruleset}
                {optsLabel(result.opts) ? ` + ${optsLabel(result.opts)}` : ""}
                {stale && " · settings changed, run again"}
              </p>
              <MetricGrid m={result.data.metrics} />
              <EquitySpark equity={result.data.metrics.equity} className="mt-4" />
            </div>
          ) : (
            <div className="flex min-h-40 items-center justify-center rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              Pick the rules on the left and press Run backtest to see the win rate, points per trade, trades a day and
              green days for that combination.
            </div>
          )}
        </div>
      </CardContent>
      {result && !stale && (
        <CardFooter className="flex flex-wrap gap-2">
          <AdoptButton
            name={name(result.ruleset, result.opts)}
            ruleset={result.ruleset}
            opts={result.opts}
            adopted={adoptedName === name(result.ruleset, result.opts)}
          />
          <Button size="sm" variant="outline" asChild>
            <Link href={strategyHref(null, result.ruleset, result.opts)}>
              Open in replay <ArrowRightIcon />
            </Link>
          </Button>
        </CardFooter>
      )}
    </Card>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-muted-foreground">{children}</span>;
}

function Field({ label, htmlFor, children }: { label: React.ReactNode; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Label htmlFor={htmlFor} className="font-normal">
        {label}
      </Label>
      {children}
    </div>
  );
}

function Toggle({
  id,
  code,
  label,
  checked,
  onChange,
}: {
  id: string;
  code: string;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Label htmlFor={id} className="font-normal">
        <Code>{code}</Code> {label}
      </Label>
      <Switch id={id} size="sm" checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
