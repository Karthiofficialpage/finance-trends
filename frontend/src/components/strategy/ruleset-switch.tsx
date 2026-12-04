"use client";

import { ArrowRightIcon, InfoIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useState, useTransition } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  CONFIRM_CHOICES,
  clampNearMiss,
  clampWatch,
  parseConfirm,
  parseScalp,
  parseWindow,
  SCALP_IDS,
  SCALP_NAMES,
  type StrategyOpts,
  liveHref,
  strategyHref,
  windowParam,
} from "@/lib/strategy-url";
import {
  FVG_LOOKBACK,
  GRID,
  FVG_MIN_GAP,
  MAX_OPENING_WATCH,
  MAX_TARGET_TOLERANCE,
  OPENING_WATCH,
  TARGET_TOLERANCE,
} from "@/lib/trend-core/strategy";
import type { Rule, RuleSet } from "@/lib/types";

import { LevelBreakControls } from "./level-break-controls";
import { useReportLoading } from "./loading-indicator";

type Props = {
  /** the replay day; ignored on the live page, which is always today */
  day: string;
  /** the page the controls navigate on */
  page?: "strategy" | "live";
  current: string;
  rulesets: RuleSet[];
  opts: StrategyOpts;
  x5Rule?: Rule;
  e4Rule?: Rule;
  e5Rule?: Rule;
  e6Rule?: Rule;
  e7Rule?: Rule;
  e8Rule?: Rule;
  e9Rule?: Rule;
  e10Rule?: Rule;
  e11Rule?: Rule;
  x6Rule?: Rule;
  x7Rule?: Rule;
  x8Rule?: Rule;
  x9Rule?: Rule;
  x10Rule?: Rule;
  x11Rule?: Rule;
  x12Rule?: Rule;
};

/** E8 windows offered in the picker (pts past the level); the one in the URL is added when it is not listed. */
const WINDOWS = ["", "15-20", "17-25", "17-30", "20-30"];
const DAILY_LIMITS = [0, 1, 2, 3, 5];
/** X12 max-loss stops offered in the picker (pts from the entry, 0 = off); the one in the URL is added when not listed. */
const MAX_LOSSES = [0, 5, 8, 10, 12, 15, 20, 25, 30];

export function RulesetSwitch({ day, page = "strategy", current: urlRuleset, rulesets, opts: urlOpts, x5Rule, e4Rule, e5Rule, e6Rule, e7Rule, e8Rule, e9Rule, e10Rule, e11Rule, x6Rule, x7Rule, x8Rule, x9Rule, x10Rule, x11Rule, x12Rule }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  useReportLoading(pending);
  // the controls show a change at once, while the page with its results loads; the next change builds on it
  // (not on the URL's settings, which would undo a change made a moment before)
  const [view, setView] = useOptimistic({ rs: urlRuleset, opts: urlOpts });
  const current = view.rs;
  const opts = view.opts;
  const go = (rs: string, n: StrategyOpts) =>
    start(() => {
      setView({ rs, opts: n });
      // stay where the page is: a settings change should not jump back to the top
      router.push(page === "live" ? liveHref(rs, n) : strategyHref(day, rs, n), { scroll: false });
    });

  // the typed value; applied on Enter / blur so the page does not reload on every keystroke
  const [draft, setDraft] = useState(String(opts.pts));
  const [shown, setShown] = useState(opts.pts);
  if (shown !== opts.pts) {
    // the URL changed (back button, another link): follow it (state adjusted during render, no effect)
    setShown(opts.pts);
    setDraft(String(opts.pts));
  }
  const apply = () => {
    const pts = clampNearMiss(Number(draft));
    setDraft(String(pts));
    if (pts !== opts.pts) go(current, { ...opts, pts });
  };

  // E4 minutes, same draft-then-apply pattern
  const [watchDraft, setWatchDraft] = useState(String(opts.watch));
  const [watchShown, setWatchShown] = useState(opts.watch);
  if (watchShown !== opts.watch) {
    setWatchShown(opts.watch);
    setWatchDraft(String(opts.watch));
  }
  const applyWatch = () => {
    const watch = clampWatch(Number(watchDraft));
    setWatchDraft(String(watch));
    if (watch !== opts.watch) go(current, { ...opts, watch });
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
          onValueChange={(v) => v && go(v, opts)}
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
          checked={opts.on}
          onCheckedChange={(on) => go(current, { ...opts, on })}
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
            disabled={!opts.on}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={apply}
            onKeyDown={(e) => {
              if (e.key === "Enter") apply();
              if (e.key === "Escape") setDraft(String(opts.pts));
            }}
            aria-label="X5 near-miss distance in points"
            className="h-7 w-16 px-2 text-right tabular-nums"
          />
          <span>pts</span>
        </div>
        <X5Info rule={x5Rule} opts={opts} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="e4" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">E4</span> Opening watch
        </Label>
        <div className="flex items-center gap-1 text-sm text-muted-foreground">
          <Input
            id="e4"
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_OPENING_WATCH}
            step={5}
            value={watchDraft}
            onChange={(e) => setWatchDraft(e.target.value)}
            onBlur={applyWatch}
            onKeyDown={(e) => {
              if (e.key === "Enter") applyWatch();
              if (e.key === "Escape") setWatchDraft(String(opts.watch));
            }}
            aria-label="E4 opening watch in minutes (0 = off)"
            className="h-7 w-16 px-2 text-right tabular-nums"
          />
          <span>min</span>
        </div>
        <E4Info rule={e4Rule} opts={opts} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          id="e5"
          size="sm"
          checked={opts.fvg}
          onCheckedChange={(fvg) => go(current, { ...opts, fvg })}
          aria-label="E5 fair value gap entry filter"
        />
        <Label htmlFor="e5" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">E5</span> Fair value gap
        </Label>
        <E5Info rule={e5Rule} opts={opts} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          id="e6"
          size="sm"
          checked={opts.fw}
          onCheckedChange={(fw) => go(current, { ...opts, fw })}
          aria-label="E6 wait after a failed trade"
        />
        <Label htmlFor="e6" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">E6</span> Wait after a failure
        </Label>
        <E6Info rule={e6Rule} opts={opts} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          id="e7"
          size="sm"
          checked={opts.trend}
          onCheckedChange={(trend) => go(current, { ...opts, trend })}
          aria-label="E7 trend with the day"
        />
        <Label htmlFor="e7" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">E7</span> Trend with the day
        </Label>
        <RuleInfo id="E7" rule={e7Rule} state={opts.trend ? "On" : "Off"} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="e8" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">E8</span> Entry window
        </Label>
        <NativeSelect
          id="e8"
          size="sm"
          value={windowParam(opts)}
          onChange={(e) => {
            const [emin, emax] = parseWindow(e.target.value);
            go(current, { ...opts, emin, emax });
          }}
        >
          {[...new Set([...WINDOWS, windowParam(opts)])].map((w) => (
            <NativeSelectOption key={w} value={w}>
              {w ? `${w.replace("-", "–")} pts` : "Off"}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <RuleInfo id="E8" rule={e8Rule} state={windowParam(opts) ? `${windowParam(opts)} pts` : "Off"} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="e9" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">E9</span> Trades a day
        </Label>
        <NativeSelect
          id="e9"
          size="sm"
          value={String(opts.maxn)}
          onChange={(e) => go(current, { ...opts, maxn: Number(e.target.value) })}
        >
          {[...new Set([...DAILY_LIMITS, opts.maxn])].sort((a, b) => a - b).map((n) => (
            <NativeSelectOption key={n} value={String(n)}>
              {n === 0 ? "No limit" : `At most ${n}`}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <RuleInfo id="E9" rule={e9Rule} state={opts.maxn > 0 ? `${opts.maxn} a day` : "Off"} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="e10" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">E10</span> Next candle
        </Label>
        <NativeSelect
          id="e10"
          size="sm"
          value={opts.conf}
          onChange={(e) => go(current, { ...opts, conf: parseConfirm(e.target.value) })}
        >
          {CONFIRM_CHOICES.map(([v, label]) => (
            <NativeSelectOption key={v} value={v}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <RuleInfo id="E10" rule={e10Rule} state={CONFIRM_CHOICES.find(([v]) => v === opts.conf)?.[1] ?? "Off"} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          id="e11"
          size="sm"
          checked={opts.rearm}
          onCheckedChange={(rearm) => go(current, { ...opts, rearm })}
          aria-label="E11 re-arm after target"
        />
        <Label htmlFor="e11" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">E11</span> Re-arm after target
        </Label>
        <RuleInfo id="E11" rule={e11Rule} state={opts.rearm ? "On" : "Off"} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          id="x6"
          size="sm"
          checked={opts.qx}
          onCheckedChange={(qx) => go(current, { ...opts, qx })}
          aria-label="X6 quick exit"
        />
        <Label htmlFor="x6" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">X6</span> Quick exit
        </Label>
        <RuleInfo id="X6" rule={x6Rule} state={opts.qx ? "On" : "Off"} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          id="x7"
          size="sm"
          checked={opts.cx}
          onCheckedChange={(cx) => go(current, { ...opts, cx })}
          aria-label="X7 close in the take-profit range"
        />
        <Label htmlFor="x7" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">X7</span> Close in range
        </Label>
        <RuleInfo id="X7" rule={x7Rule} state={opts.cx ? "On" : "Off"} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          id="x8"
          size="sm"
          checked={opts.lf}
          onCheckedChange={(lf) => go(current, { ...opts, lf })}
          aria-label="X8 limit-order fill"
        />
        <Label htmlFor="x8" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">X8</span> Limit fill
        </Label>
        <RuleInfo id="X8" rule={x8Rule} state={opts.lf ? "On" : "Off"} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          id="x9"
          size="sm"
          checked={opts.cb}
          onCheckedChange={(cb) => go(current, { ...opts, cb })}
          aria-label="X9 book wins at the candle close"
        />
        <Label htmlFor="x9" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">X9</span> Book at close
        </Label>
        <RuleInfo id="X9" rule={x9Rule} state={opts.cb ? "On" : "Off"} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          id="x10"
          size="sm"
          checked={opts.zc}
          onCheckedChange={(zc) => go(current, { ...opts, zc })}
          aria-label="X10 body in the target's range"
        />
        <Label htmlFor="x10" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">X10</span> Body in target range
        </Label>
        <RuleInfo id="X10" rule={x10Rule} state={opts.zc ? "On" : "Off"} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          id="x11"
          size="sm"
          checked={opts.ws}
          onCheckedChange={(ws) => go(current, { ...opts, ws })}
          aria-label="X11 wick stop"
        />
        <Label htmlFor="x11" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">X11</span> Wick stop
        </Label>
        <RuleInfo id="X11" rule={x11Rule} state={opts.ws ? "On" : "Off"} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="x12" className="text-sm font-normal">
          <span className="font-mono text-muted-foreground">X12</span> Max loss
        </Label>
        <NativeSelect
          id="x12"
          size="sm"
          value={String(opts.ml)}
          onChange={(e) => go(current, { ...opts, ml: Number(e.target.value) })}
          aria-label="X12 max-loss stop in points from the entry"
        >
          {[...new Set([...MAX_LOSSES, opts.ml])].sort((a, b) => a - b).map((n) => (
            <NativeSelectOption key={n} value={String(n)}>
              {n === 0 ? "Off" : `${n} pts`}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <RuleInfo id="X12" rule={x12Rule} state={opts.ml > 0 ? `${opts.ml} pts` : "Off"} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="scalp" className="text-sm font-normal">
          Scalp
        </Label>
        <NativeSelect
          id="scalp"
          size="sm"
          value={opts.scalp}
          onChange={(e) => go(current, { ...opts, scalp: parseScalp(e.target.value) ?? opts.scalp })}
        >
          {SCALP_IDS.map((id) => (
            <NativeSelectOption key={id} value={id}>
              {SCALP_NAMES[id]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      {page === "strategy" && <LevelBreakControls opts={opts} go={(n) => go(current, n)} />}
    </div>
  );
}

/** Rule-book card for X5: what it does, why it exists and where it is applied. */
function X5Info({ rule, opts }: { rule?: Rule; opts: StrategyOpts }) {
  const n = opts.pts;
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
          <Badge variant="outline">{opts.on ? `On · ±${n} pts` : "Off · exact touch"}</Badge>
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
            <li>Every rule set (v1-v3). Entries and skipped signals are not affected.</li>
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

/** Rule-book card for E4: no entries while the open is watched. */
function E4Info({ rule, opts }: { rule?: Rule; opts: StrategyOpts }) {
  const m = opts.watch;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label="About rule E4" className="text-muted-foreground">
          <InfoIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] gap-3 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="font-mono">
            E4
          </Badge>
          <span className="font-medium">{rule?.title ?? "Opening watch"}</span>
          <Badge variant="outline">{m > 0 ? `On · ${m} min` : "Off"}</Badge>
        </div>

        <Section title="Rule">
          {m > 0 ? (
            <>
              No entries in the first <b className="text-foreground">{m} minutes</b> after 09:15. Signals in that time
              are skipped (E4); the first entry can come on the candle that opens {m} minutes after 09:15.
            </>
          ) : (
            "Off: entries are allowed from the 3rd candle (09:17)."
          )}{" "}
          0 switches it off; up to {MAX_OPENING_WATCH} minutes. Default {OPENING_WATCH}.
        </Section>

        <Section title="Why">
          The open is noisy. We watch it first to see that price respects the day&apos;s 50-pt grid before trading it.
        </Section>

        <Section title="Where it is applied">
          <ul className="flex list-disc flex-col gap-1 pl-4">
            <li>Grid entries (E1) and 3rd-occurrence bets (R4).</li>
            <li>
              Zones (R1-R5) keep counting during the watch, so a pattern that forms then can still
              trade after it.
            </li>
            <li>Every rule set (v1-v3). Exits are not affected.</li>
            <li>
              On this page: the chart, replay, alerts, the rule-set comparison and the month strip. The extension has
              its own setting in its popup.
            </li>
          </ul>
        </Section>

        <Separator />
        <Button variant="outline" size="sm" className="w-fit" asChild>
          <Link href="/rules#E4">
            Open in rule book <ArrowRightIcon />
          </Link>
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** Rule-book card for E5: grid entries need a fair value gap in their direction. */
function E5Info({ rule, opts }: { rule?: Rule; opts: StrategyOpts }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label="About rule E5" className="text-muted-foreground">
          <InfoIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] gap-3 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="font-mono">
            E5
          </Badge>
          <span className="font-medium">{rule?.title ?? "Fair value gap"}</span>
          <Badge variant="outline">{opts.fvg ? "On" : "Off"}</Badge>
        </div>

        <Section title="Rule">
          A grid entry is taken only if the entry candle or one of the {FVG_LOOKBACK} before it leaves a fair value
          gap in the trade&apos;s direction. UP: that candle&apos;s low is at least {FVG_MIN_GAP} pts above the high
          two candles earlier. DOWN: its high is at least {FVG_MIN_GAP} pts below the low two candles earlier.
          Breakouts without that push are skipped (E5).
        </Section>

        <Section title="Why">
          A gap means price moved so fast it left no trades behind: a real push, not a drift across the line. On
          2015-2026 backtests it halved the trades and doubled the points per trade in v1 and v2 (about 0.35 to 0.74),
          for the same total points. In v3 it lowered the win rate, so leave it off there.
        </Section>

        <Section title="Where it is applied">
          <ul className="flex list-disc flex-col gap-1 pl-4">
            <li>Grid entries (E1) only. R4 bets and exits are not affected.</li>
            <li>
              On the chart, the Fair value gaps layer shades every gap (green up, red down). A solid box marked E5 is the
              gap that let a trade in; it runs until price fills it.
            </li>
            <li>Every rule set (v1-v3). Off by default.</li>
            <li>
              On this page: the chart, replay, alerts, the rule-set comparison and the month strip. The extension has
              its own setting in its popup.
            </li>
          </ul>
        </Section>

        <Separator />
        <Button variant="outline" size="sm" className="w-fit" asChild>
          <Link href="/rules#E5">
            Open in rule book <ArrowRightIcon />
          </Link>
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** Rule-book card for E6: after a failed trade, wait for a target 50 pts away to be touched. */
function E6Info({ rule, opts }: { rule?: Rule; opts: StrategyOpts }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label="About rule E6" className="text-muted-foreground">
          <InfoIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] gap-3 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="font-mono">
            E6
          </Badge>
          <span className="font-medium">{rule?.title ?? "Wait after a failure"}</span>
          <Badge variant="outline">{opts.fw ? "On" : "Off"}</Badge>
        </div>

        <Section title="Rule">
          When a trade fails (X2), no new entries until price touches a target {GRID} pts away, up or down: for a
          grid trade the levels {GRID} pts above and below its broken level, for an R4 bet {GRID} pts above and below
          its entry. The X5 near-miss distance counts for that touch. Signals before it are skipped (E6).
        </Section>

        <Section title="Why">
          A failure means price is chopping around the level. Waiting for it to reach the next level either way lets
          the market pick a direction before we trade again, instead of re-entering the same chop. On 2015-2026
          backtests it raised the win rate slightly but skipped mostly winners, so v1 and v2 lost points with it.
        </Section>

        <Section title="Where it is applied">
          <ul className="flex list-disc flex-col gap-1 pl-4">
            <li>Grid entries (E1) and R4 bets. Zones keep counting while waiting.</li>
            <li>Every rule set (v1-v3). Off by default.</li>
            <li>
              On this page: the chart, replay, alerts, the rule-set comparison and the month strip. The extension has
              its own setting in its popup.
            </li>
          </ul>
        </Section>

        <Separator />
        <Button variant="outline" size="sm" className="w-fit" asChild>
          <Link href="/rules#E6">
            Open in rule book <ArrowRightIcon />
          </Link>
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** Rule-book card for the strategy lab rules (E7-E9): the rule book's own words and the current state. */
function RuleInfo({ id, rule, state }: { id: string; rule?: Rule; state: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={`About rule ${id}`} className="text-muted-foreground">
          <InfoIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] gap-3 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="font-mono">
            {id}
          </Badge>
          <span className="font-medium">{rule?.title ?? id}</span>
          <Badge variant="outline">{state}</Badge>
        </div>
        {rule && <Section title="Rule">{rule.detail}</Section>}
        {rule?.note && <Section title="Why">{rule.note}</Section>}
        <Separator />
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" className="w-fit" asChild>
            <Link href={`/rules#${id}`}>
              Open in rule book <ArrowRightIcon />
            </Link>
          </Button>
          <Button variant="outline" size="sm" className="w-fit" asChild>
            <Link href="/lab">
              Compare in Strategy lab <ArrowRightIcon />
            </Link>
          </Button>
        </div>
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
