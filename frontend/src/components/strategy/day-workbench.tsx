"use client";

import { ArrowDownIcon, ArrowUpIcon, PlayIcon, ScanIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { OUTCOME_LABEL, hhmm, price, signed, tone } from "@/lib/format";
import { cn } from "@/lib/utils";
import { canReplay } from "@/lib/replay";
import type { DayDetail, LevelBreakTrade, Outcome, ScalpOutcome, Side } from "@/lib/types";

import { type Live, LiveBar } from "./live";
import type { Layers } from "./overlay";
import { AlertStack, ReplayBar, ReplayStatus, useReplay } from "./replay";
import { type Focus, StrategyChart } from "./strategy-chart";

const OUTCOME_BADGE: Record<Outcome, string> = {
  target: "border-transparent bg-up/15 text-up",
  failed: "border-transparent bg-down/15 text-down",
  eod: "border-transparent bg-muted text-muted-foreground",
};

const SCALP_BADGE: Record<ScalpOutcome, { label: string; className: string }> = {
  target: { label: "Take-profit", className: "border-transparent bg-up/15 text-up" },
  stop: { label: "Stop", className: "border-transparent bg-down/15 text-down" },
  eod: { label: "Open at close", className: "border-transparent bg-muted text-muted-foreground" },
};

const LAYERS: { key: keyof Layers; label: string }[] = [
  { key: "zones", label: "±15 zones" },
  { key: "paths", label: "Trade paths" },
  { key: "sr", label: "Res / sup zones" },
  { key: "fvg", label: "Fair value gaps" },
  { key: "skips", label: "Skipped" },
  { key: "scalp", label: "Scalps" },
  { key: "lb", label: "Level Break" },
  { key: "labels", label: "Labels" },
];

const RULE_LABEL: Record<string, string> = {
  E2: "Over the 20-pt window",
  E3: "Trade already open",
  E4: "Opening watch",
  E5: "No fair value gap",
  E6: "Waiting after a failure",
  R3: "Waiting for 3rd occurrence",
};

const pad = 25 * 60;

const LB_EXIT: Record<string, { label: string; className: string }> = {
  T1: { label: "Target", className: "border-transparent bg-up/15 text-up" },
  T2: { label: "Time exit", className: "border-transparent bg-down/15 text-down" },
  T3: { label: "Stop loss", className: "border-transparent bg-down/15 text-down" },
  T4: { label: "Range stop", className: "border-transparent bg-down/15 text-down" },
  EOD: { label: "Day end", className: "border-transparent bg-muted text-muted-foreground" },
};

const LB_EXIT_TEXT: Record<string, string> = {
  T1: "reached the target (T1)",
  T2: "time exit: a close behind the entry (T2)",
  T3: "hit the stop loss (T3)",
  T4: "closed back inside the range it left (T4)",
  EOD: "closed at the end of the day",
};

function SideCell({ side }: { side: Side }) {
  return (
    <TableCell className={side === "up" ? "text-up" : "text-down"}>
      <span className="inline-flex items-center gap-1">
        {side === "up" ? <ArrowUpIcon className="size-3.5" /> : <ArrowDownIcon className="size-3.5" />}
        {side === "up" ? "UP" : "DOWN"}
      </span>
    </TableCell>
  );
}

/** `live`: the live page's session; it replaces the replay controls. */
export function DayWorkbench({ detail: full, live }: { detail: DayDetail; live?: Live }) {
  const replay = useReplay(full);
  // replay or live: everything below shows only what was known after the latest candle
  const view = live ?? replay;
  const detail = view.frame?.detail ?? full;
  const skipRules = useMemo(() => Object.keys(detail.summary.skipped_by_rule).sort(), [detail]);
  const defaultFilter = skipRules[0] ?? "all";

  const [selected, setSelected] = useState<number | null>(null);
  const [selectedSkip, setSelectedSkip] = useState<number | null>(null);
  const [selectedScalp, setSelectedScalp] = useState<number | null>(null);
  const [selectedLb, setSelectedLb] = useState<number | null>(null);
  const [layers, setLayers] = useState<Layers>({
    lb: true,
    zones: true,
    paths: true,
    labels: true,
    skips: true,
    sr: true,
    fvg: detail.rules.fair_value_gap, // E5 on: show the gaps it uses; the toggle works either way
    scalp: true,
  });
  // switching E5 on or off follows with the gap boxes (state adjusted during render, no effect)
  const [fvgRule, setFvgRule] = useState(detail.rules.fair_value_gap);
  if (fvgRule !== detail.rules.fair_value_gap) {
    setFvgRule(detail.rules.fair_value_gap);
    setLayers((cur) => ({ ...cur, fvg: detail.rules.fair_value_gap }));
  }
  const layerList = detail.zones.length > 0 ? LAYERS : LAYERS.filter((l) => l.key !== "sr");
  const [focus, setFocus] = useState<Focus>(null);
  const [skipFilter, setSkipFilter] = useState(defaultFilter);
  const [dayKey, setDayKey] = useState(`${detail.summary.date}/${detail.ruleset}/${detail.rules.target_tolerance}/${detail.rules.opening_watch}/${detail.rules.fair_value_gap}/${detail.rules.fail_wait}/${view.on}`);

  // reset per-day state when the day or rule set changes (state adjusted during render, no effect)
  const key = `${detail.summary.date}/${detail.ruleset}/${detail.rules.target_tolerance}/${detail.rules.opening_watch}/${detail.rules.fair_value_gap}/${detail.rules.fail_wait}/${view.on}`;
  if (key !== dayKey) {
    setDayKey(key);
    setSelected(null);
    setSelectedSkip(null);
    setSelectedScalp(null);
    setSelectedLb(null);
    setSkipFilter(defaultFilter);
  }

  const visibleSkips = useMemo(
    () => detail.skipped.filter((s) => skipFilter === "all" || s.rule === skipFilter),
    [detail, skipFilter],
  );

  const onChartSelect = useCallback((i: number | null) => {
    setSelected(i);
    setSelectedSkip(null);
    setSelectedScalp(null);
    setSelectedLb(null);
  }, []);

  const pickTrade = (i: number | null) => {
    setSelectedSkip(null);
    setSelectedScalp(null);
    setSelectedLb(null);
    setSelected(i);
    const t = i !== null ? detail.trades[i] : null;
    setFocus((f) => {
      const k = (f?.key ?? 0) + 1;
      return t ? { from: t.entry_time - pad, to: t.exit_time + pad, key: k } : { fit: true, key: k };
    });
  };

  const pickSkip = (i: number | null) => {
    setSelected(null);
    setSelectedScalp(null);
    setSelectedLb(null);
    setSelectedSkip(i);
    const s = i !== null ? visibleSkips[i] : null;
    setFocus((f) => {
      const k = (f?.key ?? 0) + 1;
      return s ? { from: s.time - pad, to: s.time + pad, key: k } : { fit: true, key: k };
    });
  };

  const scalps = detail.scalp?.trades ?? [];
  const pickScalp = (i: number | null) => {
    setSelected(null);
    setSelectedSkip(null);
    setSelectedLb(null);
    setSelectedScalp(i);
    const t = i !== null ? scalps[i] : null;
    setFocus((f) => {
      const k = (f?.key ?? 0) + 1;
      return t ? { from: t.entry_time - pad, to: t.exit_time + pad, key: k } : { fit: true, key: k };
    });
  };

  const lbTrades: LevelBreakTrade[] = detail.level_break?.trades ?? [];
  const pickLb = (i: number | null) => {
    setSelected(null);
    setSelectedSkip(null);
    setSelectedScalp(null);
    setSelectedLb(i);
    const t = i !== null ? lbTrades[i] : null;
    setFocus((f) => {
      const k = (f?.key ?? 0) + 1;
      return t ? { from: t.entry_time - pad, to: t.exit_time + pad, key: k } : { fit: true, key: k };
    });
  };
  const lbSel = selectedLb !== null ? (lbTrades[selectedLb] ?? null) : null;
  // "Only Level Break": the chart leaves out the grid's trades, skips and running trade
  const hideGrid = !!full.hide_grid;
  const chartDetail = hideGrid ? { ...detail, trades: [], skipped: [] } : detail;

  const sel = selected !== null ? detail.trades[selected] : null;
  const scalpSel = selectedScalp !== null ? (scalps[selectedScalp] ?? null) : null;
  const skip = selectedSkip !== null ? visibleSkips[selectedSkip] : null;

  return (
    <div className="flex flex-col gap-4">
      <Card className="gap-0 overflow-hidden py-0">
        <CardHeader className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b !py-3">
          <Legend />
          <CardAction className="flex flex-wrap items-center gap-2">
            <ToggleGroup
              type="multiple"
              variant="outline"
              size="sm"
              value={layerList.filter((l) => layers[l.key]).map((l) => l.key)}
              onValueChange={(v) =>
                setLayers((cur) => ({
                  zones: v.includes("zones"),
                  paths: v.includes("paths"),
                  labels: v.includes("labels"),
                  skips: v.includes("skips"),
                  sr: layerList.some((l) => l.key === "sr") ? v.includes("sr") : cur.sr,
                  fvg: v.includes("fvg"),
                  scalp: v.includes("scalp"),
                  lb: v.includes("lb"),
                }))
              }
              aria-label="Chart layers"
            >
              {layerList.filter((l) => l.key !== "lb" || full.level_break).map((l) => (
                <ToggleGroupItem key={l.key} value={l.key} className="text-muted-foreground data-[state=on]:border-foreground/40 data-[state=on]:text-foreground">
                  {l.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Button variant="outline" size="sm" onClick={() => pickTrade(null)}>
              <ScanIcon />
              Fit day
            </Button>
            {!view.on && (
              <Button
                size="sm"
                onClick={replay.start}
                disabled={!canReplay(full.ruleset) || full.bars.length < 3}
                title={canReplay(full.ruleset) ? "Play the day candle by candle, with live alerts" : "This rule set isn't in the replay engine yet"}
              >
                <PlayIcon />
                Replay with alerts
              </Button>
            )}
          </CardAction>
        </CardHeader>
        {live ? <LiveBar l={live} /> : replay.on && <ReplayBar r={replay} />}
        <div className="relative">
          <AlertStack r={view} />
          <StrategyChart
            open={hideGrid ? null : (view.frame?.open ?? null)}
            scalpOpen={view.frame?.scalpOpen ?? null}
            selectedScalp={selectedScalp}
            lbOpen={view.frame?.lbOpen ?? null}
            selectedLb={selectedLb}
            detail={chartDetail}
            skips={hideGrid ? [] : visibleSkips}
            zones={detail.zones}
            selected={selected}
            selectedSkip={selectedSkip}
            layers={layers}
            onSelect={onChartSelect}
            focus={focus}
          />
        </div>
        <CardFooter className="min-h-12 border-t !py-3 text-sm" aria-live="polite">
          {view.on && !sel && !skip && !scalpSel && !lbSel ? (
            <ReplayStatus r={view} idle={live ? "Alerts appear here as each candle closes." : undefined} />
          ) : lbSel && selectedLb !== null ? (
            <p className="tabular-nums">
              <span className="font-semibold text-lb">L{selectedLb + 1}</span>{" "}
              <span className={lbSel.side === "up" ? "text-up" : "text-down"}>{lbSel.side === "up" ? "BUY" : "SELL"}</span> Level
              Break · corridor candle after the break of {price(lbSel.level)}
              {lbSel.flip ? ", back toward the level" : ""} · entered {hhmm(lbSel.entry_time)} @ {price(lbSel.entry_price)} ·
              target {price(lbSel.take_profit)}
              {lbSel.stop !== null ? `, stop ${price(lbSel.stop)}` : ""} · {LB_EXIT_TEXT[lbSel.exit_rule] ?? "exited"} at{" "}
              {hhmm(lbSel.exit_time)} @ {price(lbSel.exit_price)} after {lbSel.minutes} min ·{" "}
              <span className={cn("font-semibold", tone(lbSel.points))}>{signed(lbSel.points)} pts</span>
            </p>
          ) : scalpSel && selectedScalp !== null ? (
            <p className="tabular-nums">
              <span className="font-semibold text-scalp">S{selectedScalp + 1}</span>{" "}
              <span className={scalpSel.side === "up" ? "text-up" : "text-down"}>{scalpSel.side === "up" ? "BUY" : "SELL"}</span>{" "}
              scalp · closed {scalpSel.side === "up" ? "above the range high" : "below the range low"}{" "}
              {price(scalpSel.side === "up" ? (detail.scalp?.top ?? 0) : (detail.scalp?.bottom ?? 0))} at {hhmm(scalpSel.entry_time)} @{" "}
              {price(scalpSel.entry_price)} · take-profit {price(scalpSel.take_profit)}, stop {price(scalpSel.stop)} ·{" "}
              {scalpSel.outcome === "target" ? "hit the take-profit" : scalpSel.outcome === "stop" ? "stopped out" : "still open at close"} at{" "}
              {hhmm(scalpSel.exit_time)} after {scalpSel.minutes} min ·{" "}
              <span className={cn("font-semibold", tone(scalpSel.points))}>{signed(scalpSel.points)} pts</span>
            </p>
          ) : sel && selected !== null ? (
            <p className="tabular-nums">
              <span className="font-semibold">#{selected + 1}</span>{" "}
              <span className={sel.side === "up" ? "text-up" : "text-down"}>{sel.side === "up" ? "UP" : "DOWN"}</span>{" "}
              ·{" "}
              {sel.rule === "R4" ? (
                <>
                  3rd {sel.side === "down" ? "resistance" : "support"} occurrence (wrong if a close goes{" "}
                  {sel.side === "down" ? "above" : "below"} {price(sel.level)}), entered at{" "}
                  {hhmm(sel.entry_time)} @ {price(sel.entry_price)} · aiming for{" "}
                </>
              ) : sel.rule === "E10" ? (
                <>
                  next candle went {sel.side === "up" ? "green" : "red"} against the signal (wrong if a close goes{" "}
                  {sel.side === "down" ? "above" : "below"} {price(sel.level)}), entered at {hhmm(sel.entry_time)} @{" "}
                  {price(sel.entry_price)} · aiming back for{" "}
                </>
              ) : (
                <>
                  {sel.side === "up" ? "green" : "red"} candle closed {sel.trigger_distance.toFixed(2)} pts{" "}
                  {sel.side === "up" ? "above" : "below"} {price(sel.level)} at {hhmm(sel.entry_time)} · aiming for{" "}
                </>
              )}
              {price(sel.target)} ·{" "}
              {sel.outcome === "target"
                ? sel.exit_rule === "X10"
                  ? `a candle closed inside its ±15 range (X10), exit at ${price(sel.exit_price)}`
                  : sel.exit_rule === "X9"
                  ? `reached it, booked at that candle's close ${price(sel.exit_price)} (X9)`
                  : sel.exit_rule === "X7"
                  ? `a candle closed ${sel.side === "down" ? "at or below" : "at or above"} ${price(sel.take_profit ?? sel.target)} (X7), exit at its ${sel.side === "down" ? "low" : "high"} ${price(sel.exit_price)}`
                  : sel.take_profit !== undefined && sel.take_profit !== sel.target
                  ? `took profit at ${price(sel.take_profit)} (X8)`
                  : "reached it"
                : sel.outcome === "failed"
                  ? sel.exit_rule === "X6"
                    ? "X6 quick exit: the next candle closed against it"
                    : sel.exit_rule === "X9"
                    ? `touched the take-profit but closed behind the entry, booked at ${price(sel.exit_price)} (X9)`
                    : sel.exit_rule === "X12"
                    ? `hit the max-loss stop (X12), out at ${price(sel.exit_price)}`
                    : sel.exit_rule === "X11"
                    ? `a wick reached ${price(sel.level)}, out at that candle's close (X11)`
                    : `closed back across ${price(sel.level)}`
                  : "still open at close"}{" "}
              at {hhmm(sel.exit_time)} after {sel.minutes} min ·{" "}
              <span className={cn("font-semibold", tone(sel.points))}>{signed(sel.points)} pts</span>
            </p>
          ) : skip ? (
            <p className="tabular-nums">
              <Badge variant="outline" className="mr-1.5 font-mono">
                {skip.rule}
              </Badge>
              Skipped {skip.side === "up" ? "UP" : "DOWN"} at {hhmm(skip.time)} ·{" "}
              {skip.side === "up" ? "green" : "red"} candle closed {skip.trigger_distance.toFixed(2)} pts{" "}
              {skip.side === "up" ? "above" : "below"} {price(skip.level)} · {skip.reason}.{" "}
              <Link href={`/rules#${skip.rule}`} className="underline underline-offset-4">
                Rule {skip.rule}
              </Link>
            </p>
          ) : (
            <p className="text-muted-foreground">
              Click a trade or a skipped signal on the chart or in the lists below to see what happened.
            </p>
          )}
        </CardFooter>
      </Card>

      <Card className="gap-0 py-0">
        <Tabs defaultValue={full.level_break ? "lb" : "trades"} className="gap-0">
          <CardHeader className="flex flex-wrap items-center justify-between gap-3 border-b !py-3">
            <TabsList>
              <TabsTrigger value="trades">Trades ({detail.trades.length})</TabsTrigger>
              <TabsTrigger value="skipped">Skipped ({detail.skipped.length})</TabsTrigger>
              <TabsTrigger value="scalps">Scalps ({scalps.length})</TabsTrigger>
              {full.level_break && <TabsTrigger value="lb">Level Break ({lbTrades.length})</TabsTrigger>}
            </TabsList>
            <span className="text-xs text-muted-foreground">Click a row to zoom the chart to it</span>
          </CardHeader>

          <TabsContent value="trades">
            <CardContent className="px-0">
              {detail.trades.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>No trades this day</EmptyTitle>
                    <EmptyDescription>
                      No candle met the entry rules, or the day had no starting line.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <Table className="font-mono text-[13px] tabular-nums">
                  <TableHeader>
                    <TableRow>
                      {["#", "Rule", "Bet", "Level / line", "Past level", "Entry", "Target", "Exit", "Held", "Result", "Points"].map(
                        (h, i) => (
                          <TableHead key={h} className={cn("font-sans", i === 0 && "pl-6", i === 10 && "pr-6 text-right")}>
                            {h}
                          </TableHead>
                        ),
                      )}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detail.trades.map((t, i) => (
                      <TableRow
                        key={t.entry_time}
                        data-state={i === selected ? "selected" : undefined}
                        onClick={() => pickTrade(i === selected ? null : i)}
                        className="cursor-pointer"
                      >
                        <TableCell className="pl-6">{i + 1}</TableCell>
                        <TableCell>
                          <Badge variant={t.rule === "E1" ? "outline" : "secondary"} asChild>
                            <Link href={`/rules#${t.rule}`} onClick={(e) => e.stopPropagation()}>
                              {t.rule}
                            </Link>
                          </Badge>
                        </TableCell>
                        <SideCell side={t.side} />
                        <TableCell>{price(t.level)}</TableCell>
                        <TableCell>{(t.side === "up" ? "+" : "−") + t.trigger_distance.toFixed(2)}</TableCell>
                        <TableCell>
                          {hhmm(t.entry_time)} <span className="text-muted-foreground">@</span> {price(t.entry_price)}
                        </TableCell>
                        <TableCell>{price(t.target)}</TableCell>
                        <TableCell>
                          {hhmm(t.exit_time)} <span className="text-muted-foreground">@</span> {price(t.exit_price)}
                        </TableCell>
                        <TableCell>{t.minutes}m</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={cn("font-sans", OUTCOME_BADGE[t.outcome])}>
                            {OUTCOME_LABEL[t.outcome]}
                          </Badge>
                        </TableCell>
                        <TableCell className={cn("pr-6 text-right font-semibold", tone(t.points))}>
                          {signed(t.points)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </TabsContent>

          <TabsContent value="scalps">
            <CardContent className="flex flex-col gap-3 px-0 pt-3">
              <p className="px-6 text-xs text-muted-foreground">
                A separate strategy, not part of the grid: after{" "}
                {detail.scalp ? hhmm(detail.scalp.trade_from) : "10:15"}, the first close outside the 09:15-09:29 range
                {detail.scalp && (
                  <>
                    {" "}
                    ({price(detail.scalp.bottom)} – {price(detail.scalp.top)})
                  </>
                )}{" "}
                buys or sells, with a +{detail.scalp?.take_profit ?? 15} take-profit and −{detail.scalp?.stop ?? 15} stop.{" "}
                {detail.scalp?.guard === "none"
                  ? "It ignores the grid."
                  : detail.scalp?.guard === "same"
                    ? "While a grid trade is open, only scalps in its direction."
                    : "No scalp while a grid trade is open."}{" "}
                <Link href="/lab#scalp" className="underline underline-offset-4">
                  Rules and results in the lab
                </Link>
                {detail.scalp && scalps.length > 0 && (
                  <>
                    {" "}
                    · day: <span className={cn("font-semibold", tone(detail.scalp.net_points))}>{signed(detail.scalp.net_points)} pts</span>
                  </>
                )}
              </p>
              {scalps.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>No scalps this day</EmptyTitle>
                    <EmptyDescription>
                      {view.on && view.frame?.scalpOpen
                        ? "A scalp is running; it appears here when it exits."
                        : "No close outside the opening range after the wait, or the grid trade was open at the time."}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <Table className="font-mono text-[13px] tabular-nums">
                  <TableHeader>
                    <TableRow>
                      {["#", "Bet", "Entry", "Take-profit", "Stop", "Exit", "Held", "Result", "Points"].map((h, i) => (
                        <TableHead key={h} className={cn("font-sans", i === 0 && "pl-6", i === 8 && "pr-6 text-right")}>
                          {h}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {scalps.map((t, i) => (
                      <TableRow
                        key={t.entry_time}
                        data-state={i === selectedScalp ? "selected" : undefined}
                        onClick={() => pickScalp(i === selectedScalp ? null : i)}
                        className="cursor-pointer"
                      >
                        <TableCell className="pl-6 text-scalp">S{i + 1}</TableCell>
                        <SideCell side={t.side} />
                        <TableCell>
                          {hhmm(t.entry_time)} <span className="text-muted-foreground">@</span> {price(t.entry_price)}
                        </TableCell>
                        <TableCell>{price(t.take_profit)}</TableCell>
                        <TableCell>{price(t.stop)}</TableCell>
                        <TableCell>
                          {hhmm(t.exit_time)} <span className="text-muted-foreground">@</span> {price(t.exit_price)}
                        </TableCell>
                        <TableCell>{t.minutes}m</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={cn("font-sans", SCALP_BADGE[t.outcome].className)}>
                            {SCALP_BADGE[t.outcome].label}
                          </Badge>
                        </TableCell>
                        <TableCell className={cn("pr-6 text-right font-semibold", tone(t.points))}>{signed(t.points)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </TabsContent>

          {full.level_break && (
            <TabsContent value="lb">
              <CardContent className="flex flex-col gap-3 px-0 pt-3">
                <p className="px-6 text-xs text-muted-foreground">
                  On this day&apos;s starting line and 50-pt grid: a candle touches a level, the next candle to close past its ±15
                  range breaks it, and the candle after that, if it stays in the corridor, sets the side.{" "}
                  <Link href="/level-break" className="underline underline-offset-4">
                    Rules and settings
                  </Link>
                  {lbTrades.length > 0 && detail.level_break && (
                    <>
                      {" "}
                      · day:{" "}
                      <span className={cn("font-semibold", tone(detail.level_break.net_points))}>
                        {signed(detail.level_break.net_points)} pts
                      </span>
                    </>
                  )}
                </p>
                {lbTrades.length === 0 ? (
                  <Empty>
                    <EmptyHeader>
                      <EmptyTitle>No Level Break trades</EmptyTitle>
                      <EmptyDescription>
                        {view.on && view.frame?.lbOpen
                          ? "A trade is running; it appears here when it exits."
                          : "No break was followed by a candle that stayed in the corridor, or the watch / cutoff skipped it."}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <Table className="font-mono text-[13px] tabular-nums">
                    <TableHeader>
                      <TableRow>
                        {["#", "Bet", "Entry", "Broken level", "Target", "Stop", "Exit", "Held", "Result", "Points"].map((h, i) => (
                          <TableHead key={h} className={cn("font-sans", i === 0 && "pl-6", i === 9 && "pr-6 text-right")}>
                            {h}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {lbTrades.map((t, i) => (
                        <TableRow
                          key={t.entry_time}
                          data-state={i === selectedLb ? "selected" : undefined}
                          onClick={() => pickLb(i === selectedLb ? null : i)}
                          className="cursor-pointer"
                        >
                          <TableCell className="pl-6 text-lb">L{i + 1}</TableCell>
                          <SideCell side={t.side} />
                          <TableCell>
                            {hhmm(t.entry_time)} <span className="text-muted-foreground">@</span> {price(t.entry_price)}
                          </TableCell>
                          <TableCell>
                            {price(t.level)}
                            {t.flip && <span className="text-muted-foreground"> · back</span>}
                          </TableCell>
                          <TableCell>{price(t.take_profit)}</TableCell>
                          <TableCell>{t.stop !== null ? price(t.stop) : "—"}</TableCell>
                          <TableCell>
                            {hhmm(t.exit_time)} <span className="text-muted-foreground">@</span> {price(t.exit_price)}
                          </TableCell>
                          <TableCell>{t.minutes}m</TableCell>
                          <TableCell>
                            <Badge variant="outline" className={cn("font-sans", (LB_EXIT[t.exit_rule] ?? LB_EXIT.EOD).className)}>
                              {(LB_EXIT[t.exit_rule] ?? LB_EXIT.EOD).label}
                            </Badge>
                          </TableCell>
                          <TableCell className={cn("pr-6 text-right font-semibold", tone(t.points))}>{signed(t.points)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </TabsContent>
          )}

          <TabsContent value="skipped">
            <CardContent className="flex flex-col gap-3 px-0 pt-3">
              {detail.skipped.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 px-6 text-xs text-muted-foreground">
                  Show on chart and list
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    size="sm"
                    value={skipFilter}
                    onValueChange={(v) => {
                      if (!v) return;
                      setSkipFilter(v);
                      setSelectedSkip(null);
                    }}
                    aria-label="Filter skipped signals by rule"
                  >
                    <ToggleGroupItem value="all" className="text-muted-foreground data-[state=on]:border-foreground/40 data-[state=on]:text-foreground">All ({detail.skipped.length})</ToggleGroupItem>
                    {skipRules.map((r) => (
                      <ToggleGroupItem key={r} value={r} className="text-muted-foreground data-[state=on]:border-foreground/40 data-[state=on]:text-foreground">
                        <span className="font-mono">{r}</span> {RULE_LABEL[r] ?? ""} ({detail.summary.skipped_by_rule[r]})
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </div>
              )}
              {visibleSkips.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>Nothing skipped</EmptyTitle>
                    <EmptyDescription>Every 15-point signal this day became a trade.</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <Table className="font-mono text-[13px] tabular-nums">
                  <TableHeader>
                    <TableRow>
                      {["Time", "Bet", "Level", "Close", "Past level", "Rule", "Why skipped"].map((h, i) => (
                        <TableHead key={h} className={cn("font-sans", i === 0 && "pl-6")}>
                          {h}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleSkips.map((s, i) => (
                      <TableRow
                        key={`${s.time}-${s.rule}`}
                        data-state={i === selectedSkip ? "selected" : undefined}
                        onClick={() => pickSkip(i === selectedSkip ? null : i)}
                        className="cursor-pointer"
                      >
                        <TableCell className="pl-6">{hhmm(s.time)}</TableCell>
                        <SideCell side={s.side} />
                        <TableCell>{price(s.level)}</TableCell>
                        <TableCell>{price(s.price)}</TableCell>
                        <TableCell>{(s.side === "up" ? "+" : "−") + s.trigger_distance.toFixed(2)}</TableCell>
                        <TableCell>
                          <Badge variant="outline" asChild>
                            <Link href={`/rules#${s.rule}`} onClick={(e) => e.stopPropagation()}>
                              {s.rule}
                            </Link>
                          </Badge>
                        </TableCell>
                        <TableCell className="font-sans text-muted-foreground">{s.reason}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </TabsContent>
        </Tabs>
      </Card>
    </div>
  );
}

function Legend() {
  const item = "flex items-center gap-1.5";
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
      <span className={item}>
        <i className="inline-block w-5 border-t-2 border-anchor" /> Starting line
      </span>
      <span className={item}>
        <i className="inline-block w-5 border-t border-level" /> 50-pt level
      </span>
      <span className={item}>
        <i className="inline-block h-2.5 w-5 border-y border-dashed border-[var(--zone-edge)] bg-[var(--zone)]" /> ±15
        zone
      </span>
      <span className={item}>
        <i className="inline-block size-2.5 rounded-full bg-up" /> Right
      </span>
      <span className={item}>
        <i className="inline-block size-2.5 rounded-full bg-down" /> Wrong
      </span>
      <span className={item}>
        <i className="inline-block size-2.5 rounded-full bg-eod" /> Open at close
      </span>
      <span className={item}>
        <i className="inline-block h-2.5 w-5 border border-down bg-down/10" /> Resistance zone
      </span>
      <span className={item}>
        <i className="inline-block h-2.5 w-5 border border-up bg-up/10" /> Support zone
      </span>
      <span className={item} title="Fair value gap: dashed = not used, solid = the gap that let an E5 entry through">
        <i className="inline-block h-2.5 w-5 border border-dashed border-up/60 bg-up/15" />
        <i className="-ml-1 inline-block h-2.5 w-5 border border-dashed border-down/60 bg-down/15" /> Fair value gap
      </span>
      <span className={item} title="Scalp: a separate strategy on the opening range (SC1-SC5)">
        <i className="inline-block size-2.5 rotate-45 bg-scalp" /> Scalp
        <i className="ml-1 inline-block h-2.5 w-5 border-y border-dashed border-scalp bg-scalp/10" /> Scalp range
      </span>
      <span className={item}>
        <i className="inline-flex size-3 items-center justify-center rounded-full border-[1.5px] border-muted-foreground text-[8px] leading-none">
          ×
        </i>{" "}
        Skipped
      </span>
    </div>
  );
}
