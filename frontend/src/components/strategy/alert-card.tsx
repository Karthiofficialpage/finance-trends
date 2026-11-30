"use client";

import { ArrowDownRightIcon, ArrowUpRightIcon, CheckIcon, ClockIcon, InfoIcon, XIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { hhmm, price, signed } from "@/lib/format";
import type { Alert, Order } from "@/lib/trend-core/alerts";
import { cn } from "@/lib/utils";

/**
 * One alert. Entries and exits are order instructions: the action (BUY / SELL), the price, and
 * the numbers that matter for the order: target, stop, reward and risk, or the result.
 * Colour is used only on the action and the numbers, never as decoration.
 */
export function AlertCard({ alert, onDismiss, compact = false }: { alert: Alert; onDismiss: () => void; compact?: boolean }) {
  const o = alert.order;
  return (
    <Card
      size="sm"
      className={cn("pointer-events-auto w-full shrink-0 shadow-lg animate-in fade-in slide-in-from-top-1", compact ? "gap-0" : "gap-3")}
      role="status"
    >
      <CardHeader className="gap-1">
        <div className="flex items-center gap-2.5">
          <ActionIcon alert={alert} />
          <div className="min-w-0">
            <CardTitle className="flex flex-wrap items-center gap-2">
              {o ? (
                <>
                  <ActionBadge order={o} />
                  <span>{headline(o)}</span>
                  {compact && <KeyNumber order={o} />}
                </>
              ) : (
                <span>{alert.title}</span>
              )}
            </CardTitle>
            <CardDescription className="flex items-center gap-1.5 font-mono text-xs tabular-nums">
              <ClockIcon className="size-3" />
              {hhmm(alert.time)} IST
              {o && (
                <>
                  <span aria-hidden>·</span>
                  {o.rule} · {o.ruleset}
                </>
              )}
              {alert.catchUp && <Badge variant="secondary" className="ml-1">Still open</Badge>}
            </CardDescription>
          </div>
        </div>
        <CardAction>
          <Button variant="ghost" size="icon-xs" onClick={onDismiss} aria-label="Dismiss alert">
            <XIcon />
          </Button>
        </CardAction>
      </CardHeader>
      {!compact && (
        <CardContent className="flex flex-col gap-3">
          {o?.intent === "enter" && <EntryBody order={o} />}
          {o?.intent === "exit" && <ExitBody order={o} />}
          {!o && alert.details.length > 0 && <Rows rows={alert.details} />}
        </CardContent>
      )}
    </Card>
  );
}

const headline = (o: Order) =>
  o.intent === "enter"
    ? `Enter ${o.position}`
    : `Exit ${o.position} · ${o.outcome === "target" ? "target hit" : o.outcome === "failed" ? "stop hit" : "end of day"}`;

/** The one number of a collapsed card: entry price, or the result in points. */
function KeyNumber({ order: o }: { order: Order }) {
  if (o.intent === "enter") return <span className="font-mono text-muted-foreground tabular-nums">@ {price(o.entry)}</span>;
  const pts = o.points ?? 0;
  return <span className={cn("font-mono font-semibold tabular-nums", pts >= 0 ? "text-up" : "text-down")}>{signed(pts)}</span>;
}

function ActionBadge({ order: o }: { order: Order }) {
  return (
    <Badge
      className={cn(
        "font-mono tracking-wide",
        o.action === "BUY" ? "bg-up/15 text-up" : "bg-down/15 text-down",
      )}
    >
      {o.action}
    </Badge>
  );
}

function ActionIcon({ alert }: { alert: Alert }) {
  const o = alert.order;
  const tile = "flex size-9 shrink-0 items-center justify-center rounded-lg";
  if (!o) {
    return (
      <span className={cn(tile, "bg-muted text-muted-foreground")}>
        <InfoIcon className="size-4" />
      </span>
    );
  }
  if (o.intent === "exit") {
    const good = (o.points ?? 0) >= 0;
    return (
      <span className={cn(tile, good ? "bg-up/15 text-up" : "bg-down/15 text-down")}>
        {o.outcome === "target" ? <CheckIcon className="size-4" /> : o.outcome === "failed" ? <XIcon className="size-4" /> : <ClockIcon className="size-4" />}
      </span>
    );
  }
  return (
    <span className={cn(tile, o.position === "long" ? "bg-up/15 text-up" : "bg-down/15 text-down")}>
      {o.position === "long" ? <ArrowUpRightIcon className="size-5" /> : <ArrowDownRightIcon className="size-5" />}
    </span>
  );
}

function Stat({ label, value, sub, className }: { label: string; value: string; sub?: string; className?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{label}</span>
      <span className={cn("font-mono text-base font-semibold tabular-nums", className)}>{value}</span>
      {sub && <span className="font-mono text-xs text-muted-foreground tabular-nums">{sub}</span>}
    </div>
  );
}

function EntryBody({ order: o }: { order: Order }) {
  const long = o.position === "long";
  const ratio = o.risk > 0 ? o.reward / o.risk : null;
  const total = o.reward + o.risk || 1;
  return (
    <>
      <div className="grid grid-cols-3 gap-3 rounded-lg bg-muted/50 p-3">
        <Stat label="Entry" value={price(o.entry)} sub="at close" />
        <Stat label="Target" value={price(o.target)} sub={`+${price(o.reward)} pts`} className="text-up" />
        <Stat label="Stop" value={price(o.stop)} sub={`−${price(o.risk)} pts`} className="text-down" />
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between text-xs">
          <span className="text-muted-foreground">Reward : risk</span>
          <span className="font-mono font-medium tabular-nums">{ratio !== null ? `${ratio.toFixed(1)} : 1` : "—"}</span>
        </div>
        <div className="flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="bg-down/70" style={{ width: `${(o.risk / total) * 100}%` }} />
          <div className="bg-up/70" style={{ width: `${(o.reward / total) * 100}%` }} />
        </div>
      </div>
      <Separator />
      <p className="text-xs leading-relaxed text-muted-foreground">
        <span className="font-medium text-foreground">Why: </span>
        {o.reason}. Exit when a candle <span className="font-medium text-foreground">closes {long ? "below" : "above"} {price(o.stop)}</span>, or
        when price touches {price(o.target)}.
      </p>
    </>
  );
}

function ExitBody({ order: o }: { order: Order }) {
  const pts = o.points ?? 0;
  return (
    <>
      <div className="flex items-end justify-between gap-3 rounded-lg bg-muted/50 p-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Result</span>
          <span className={cn("font-mono text-2xl font-semibold tabular-nums", pts >= 0 ? "text-up" : "text-down")}>
            {signed(pts)} <span className="text-sm font-normal">pts</span>
          </span>
        </div>
        <div className="text-right font-mono text-xs text-muted-foreground tabular-nums">
          <div>
            {price(o.entry)} → <span className="text-foreground">{price(o.price)}</span>
          </div>
          <div>held {o.heldMin} min</div>
        </div>
      </div>
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-muted-foreground">Today</span>
        <span className="font-mono tabular-nums">
          <span className={cn("font-semibold", (o.dayPoints ?? 0) >= 0 ? "text-up" : "text-down")}>{signed(o.dayPoints ?? 0)} pts</span>
          <span className="text-muted-foreground"> · {o.dayTrades} trade{o.dayTrades === 1 ? "" : "s"}</span>
        </span>
      </div>
      <Separator />
      <p className="text-xs leading-relaxed text-muted-foreground">
        <span className="font-medium text-foreground">Why: </span>
        {o.reason}.
      </p>
    </>
  );
}

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
