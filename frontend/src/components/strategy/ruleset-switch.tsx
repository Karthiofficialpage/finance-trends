"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { strategyHref } from "@/lib/strategy-url";
import type { RuleSet } from "@/lib/types";

type Props = { day: string; current: string; rulesets: RuleSet[]; tolerance: boolean };

export function RulesetSwitch({ day, current, rulesets, tolerance }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const go = (rs: string, tol: boolean) => start(() => router.push(strategyHref(day, rs, tol)));
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Rule set</span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={current}
          onValueChange={(v) => v && go(v, tolerance)}
          aria-label="Rule set"
        >
          {rulesets.map((r) => (
            <ToggleGroupItem
              key={r.id}
              value={r.id}
              title={r.description}
              className="group data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
            >
              <span className="font-mono opacity-60">{r.id}</span> {r.name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div
        className="flex items-center gap-2"
        title="Rule X5: a candle's low/high within 2 points of the target counts as a touch. Works with every rule set."
      >
        <Switch id="x5" size="sm" checked={tolerance} onCheckedChange={(on) => go(current, on)} />
        <Label htmlFor="x5" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">X5</span> Near-miss target (±2 pts)
        </Label>
      </div>
      {pending && <Spinner className="text-muted-foreground" />}
    </div>
  );
}
