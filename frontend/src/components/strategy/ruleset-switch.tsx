"use client";

import { ArrowRightIcon, InfoIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { clampNearMiss, type NearMiss, strategyHref } from "@/lib/strategy-url";
import { MAX_TARGET_TOLERANCE, TARGET_TOLERANCE } from "@/lib/trend-core/strategy";
import type { Rule, RuleSet } from "@/lib/types";

type Props = { day: string; current: string; rulesets: RuleSet[]; nearMiss: NearMiss; x5Rule?: Rule };

export function RulesetSwitch({ day, current, rulesets, nearMiss, x5Rule }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const go = (rs: string, n: NearMiss) => start(() => router.push(strategyHref(day, rs, n)));

  // the typed value; applied on Enter / blur so the page does not reload on every keystroke
  const [draft, setDraft] = useState(String(nearMiss.pts));
  const [shown, setShown] = useState(nearMiss.pts);
  if (shown !== nearMiss.pts) {
    // the URL changed (back button, another link): follow it (state adjusted during render, no effect)
    setShown(nearMiss.pts);
    setDraft(String(nearMiss.pts));
  }
  const apply = () => {
    const pts = clampNearMiss(Number(draft));
    setDraft(String(pts));
    if (pts !== nearMiss.pts) go(current, { ...nearMiss, pts });
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Rule set</span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={current}
          onValueChange={(v) => v && go(v, nearMiss)}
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
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          id="x5"
          size="sm"
          checked={nearMiss.on}
          onCheckedChange={(on) => go(current, { ...nearMiss, on })}
          aria-label="X5 near-miss target"
        />
        <Label htmlFor="x5" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">X5</span> Near-miss target
        </Label>
        <div className="flex items-center gap-1 text-sm text-muted-foreground">
          <span aria-hidden>±</span>
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            max={MAX_TARGET_TOLERANCE}
            step={0.5}
            value={draft}
            disabled={!nearMiss.on}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={apply}
            onKeyDown={(e) => {
              if (e.key === "Enter") apply();
              if (e.key === "Escape") setDraft(String(nearMiss.pts));
            }}
            aria-label="X5 near-miss distance in points"
            className="h-7 w-16 px-2 text-right tabular-nums"
          />
          <span>pts</span>
        </div>
        <X5Info rule={x5Rule} nearMiss={nearMiss} />
      </div>
      {pending && <Spinner className="text-muted-foreground" />}
    </div>
  );
}

/** Rule-book card for X5: what it does, why it exists and where it is applied. */
function X5Info({ rule, nearMiss }: { rule?: Rule; nearMiss: NearMiss }) {
  const n = nearMiss.pts;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label="About rule X5" className="text-muted-foreground">
          <InfoIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] gap-3 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="font-mono">
            X5
          </Badge>
          <span className="font-medium">{rule?.title ?? "Near-miss target"}</span>
          <Badge variant="outline">{nearMiss.on ? `On · ±${n} pts` : "Off · exact touch"}</Badge>
        </div>

        <Section title="Rule">
          A candle&apos;s low (sell) or high (buy) within <b className="text-foreground">{n} points</b> of the target
          counts as touching it. The exit is at that low/high, the best price actually traded, never past the target.
          {n === 0 && " At 0 pts it is the same as an exact touch (X1)."}
        </Section>

        <Section title="Why">
          Price often turns a point or two before a round target. Without X5 those trades miss X1 and later end as
          wrong (X2) or at end of day (X3). On 2,809 backtest days, the default {TARGET_TOLERANCE} pts raised the win
          rate by 1.2-1.5 points in v1-v3. A larger distance wins more often but books fewer points per win.
        </Section>

        <Section title="Where it is applied">
          <ul className="flex list-disc flex-col gap-1 pl-4">
            <li>
              Exit check, on every 1-minute candle while a trade is open, before the X2 stop check (X4: the target
              wins a same-candle tie).
            </li>
            <li>
              Sell trades: low ≤ target + {n}. Buy trades: high ≥ target − {n}. R4 bets use the same check.
            </li>
            <li>Every rule set (v1, v2, v3). Entries and skipped signals are not affected.</li>
            <li>
              On this page: the chart, replay, alerts, the rule-set comparison and the month strip. The extension has
              its own setting in its popup.
            </li>
          </ul>
        </Section>

        <Separator />
        <Button variant="outline" size="sm" className="w-fit" asChild>
          <Link href="/rules#X5">
            Open in rule book <ArrowRightIcon />
          </Link>
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</span>
      <div className="text-sm leading-relaxed text-muted-foreground">{children}</div>
    </div>
  );
}
