"use client";

import { ArrowDownRightIcon, ArrowUpRightIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { hhmm, price, signed, tone } from "@/lib/format";
import type { Side, WorkingDay, WorkingTrade } from "@/lib/types";
import { cn } from "@/lib/utils";

export const RESULT = {
  target: {
    label: "Target",
    rule: "X1",
    className: "border-up/40 bg-up/10 text-up",
  },
  stop: {
    label: "Stop loss",
    rule: "X2",
    className: "border-down/40 bg-down/10 text-down",
  },
  eod: {
    label: "Day end",
    rule: "X4",
    className: "border-eod/40 bg-eod/10 text-eod",
  },
} as const satisfies Record<WorkingTrade["outcome"], { label: string; rule: string; className: string }>;

/** Level Break's exits (T1-T4, day end) by name; the rest are the Working Strategy's. */
const LEVEL_BREAK_EXITS: Record<string, { label: string; className: string }> = {
  T1: { label: "Target", className: RESULT.target.className },
  T2: { label: "Time exit", className: RESULT.stop.className },
  T3: { label: "Stop loss", className: RESULT.stop.className },
  T4: { label: "Range stop", className: RESULT.stop.className },
  EOD: { label: "Day end", className: RESULT.eod.className },
};

/** How a trade ended, with the max-loss hard stop (X6) told apart from the stop on close (X2). */
export const resultOf = (t: WorkingTrade): { label: string; rule: string; className: string } => {
  if (t.exit_rule === "X6") return { label: "Max loss", rule: "X6", className: RESULT.stop.className };
  const lb = t.rule === "B4" ? LEVEL_BREAK_EXITS[t.exit_rule] : undefined;
  if (lb) return { ...lb, rule: t.exit_rule === "EOD" ? "T5" : t.exit_rule };
  return RESULT[t.outcome];
};

function SideBadge({ side }: { side: Side }) {
  return (
    <Badge variant="outline" className={cn("gap-1", side === "up" ? "text-up" : "text-down")}>
      {side === "up" ? <ArrowUpRightIcon /> : <ArrowDownRightIcon />}
      {side === "up" ? "Buy" : "Sell"}
    </Badge>
  );
}

type Props = {
  day: WorkingDay;
  selected: number | null;
  onSelect: (i: number | null) => void;
};

/** The selected day's trades, or the signals the rules skipped. */
export function DayResults({ day, selected, onSelect }: Props) {
  const { trades, skipped } = day;
  const [show, setShow] = useState<"trades" | "skipped">("trades");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Click a trade to highlight it on the chart and zoom to it.</p>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={0}
          value={show}
          onValueChange={(v) => v && setShow(v as "trades" | "skipped")}
        >
          <ToggleGroupItem value="trades" className="px-3">
            Trades · {trades.length}
          </ToggleGroupItem>
          <ToggleGroupItem value="skipped" className="px-3">
            Skipped · {skipped.length}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      {show === "trades" &&
        (trades.length === 0 ? (
          <Nothing title="No trades" text={day.note ?? "No candle closed past a level's range under these rules."} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">#</TableHead>
                <TableHead>Side</TableHead>
                <TableHead>Entry</TableHead>
                <TableHead className="text-right">Entry price</TableHead>
                <TableHead className="text-right">Past level</TableHead>
                <TableHead className="text-right">Target</TableHead>
                <TableHead className="text-right">Stop</TableHead>
                <TableHead>Exit</TableHead>
                <TableHead className="text-right">Exit price</TableHead>
                <TableHead>Result</TableHead>
                <TableHead className="text-right">Points</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {trades.map((t, i) => (
                <TableRow
                  key={t.entry_time}
                  data-state={selected === i ? "selected" : undefined}
                  aria-selected={selected === i}
                  className={cn("cursor-pointer", selected === i && "bg-muted hover:bg-muted")}
                  onClick={() => onSelect(selected === i ? null : i)}
                >
                  <TableCell className="font-mono text-muted-foreground tabular-nums">{i + 1}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <SideBadge side={t.side} />
                      {t.rule === "B4" && t.flip && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Badge variant="secondary" className="cursor-help font-mono">
                              B4 back
                            </Badge>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-64">
                            Against the break: a bet back toward the broken level.
                          </TooltipContent>
                        </Tooltip>
                      )}
                      {t.rule === "E6" && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Badge variant="secondary" className="cursor-help font-mono">
                              {t.flip ? "E6 flip" : "E6"}
                            </Badge>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-64">
                            {t.flip
                              ? "The next candle went the other way: a bet back to the broken level, stopped past the next level beyond it."
                              : "Confirmed by the next candle and entered at its close."}
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono tabular-nums">{hhmm(t.entry_time)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{price(t.entry_price)}</TableCell>
                  <TableCell className="text-right font-mono text-muted-foreground tabular-nums">
                    {t.distance.toFixed(2)}
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{price(t.target)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{price(t.stop)}</TableCell>
                  <TableCell className="font-mono tabular-nums">
                    {hhmm(t.exit_time)}
                    <span className="ml-1.5 text-xs text-muted-foreground">{t.minutes}m</span>
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{price(t.exit_price)}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className={resultOf(t).className}>
                      {resultOf(t).label}
                    </Badge>
                  </TableCell>
                  <TableCell className={cn("text-right font-mono font-medium tabular-nums", tone(t.points))}>
                    {signed(t.points)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ))}
      {show === "skipped" &&
        (skipped.length === 0 ? (
          <Nothing title="Nothing skipped" text="Every signal of the day became a trade." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Side</TableHead>
                <TableHead className="text-right">Close</TableHead>
                <TableHead className="text-right">Level</TableHead>
                <TableHead className="text-right">Past level</TableHead>
                <TableHead>Rule</TableHead>
                <TableHead>Why</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {skipped.map((k) => (
                <TableRow key={k.time}>
                  <TableCell className="font-mono tabular-nums">{hhmm(k.time)}</TableCell>
                  <TableCell>
                    <SideBadge side={k.side} />
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{price(k.price)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{price(k.level)}</TableCell>
                  <TableCell className="text-right font-mono text-muted-foreground tabular-nums">
                    {k.distance.toFixed(2)}
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="font-mono">
                      {k.rule}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{k.reason}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ))}
    </div>
  );
}

function Nothing({ title, text }: { title: string; text: string }) {
  return (
    <Empty className="border border-dashed py-8">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** The day's result in a few numbers, for the chart header. */
export function DayStats({ day }: { day: WorkingDay }) {
  const s = day.summary;
  const items = [
    { label: "Trades", value: String(s.trades), className: "" },
    {
      label: "Target",
      value: String(s.wins),
      className: s.wins ? "text-up" : "",
    },
    {
      label: "Stop",
      value: String(s.stops),
      className: s.stops ? "text-down" : "",
    },
    {
      label: "Win rate",
      value: s.trades ? `${Math.round((s.wins / s.trades) * 100)}%` : "—",
      className: "",
    },
    {
      label: "Points",
      value: s.trades ? signed(s.points) : "—",
      className: tone(s.points),
    },
  ];
  return (
    <dl className="flex flex-wrap items-center divide-x rounded-lg border">
      {items.map((it) => (
        <div key={it.label} className="flex flex-col px-3 py-1.5">
          <dt className="text-[11px] text-muted-foreground">{it.label}</dt>
          <dd className={cn("font-mono text-sm font-medium tabular-nums", it.className)}>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}
