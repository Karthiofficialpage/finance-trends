"use client";

import { CircleAlertIcon, PauseIcon, PlayIcon, RefreshCwIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { dayLabel, hhmm, price, signed, tone } from "@/lib/format";
import { canReplay, liveFrame } from "@/lib/replay";
import { AlertTracker } from "@/lib/trend-core/alerts";
import type { LiveData } from "@/lib/types";
import { cn } from "@/lib/utils";

import { DayWorkbench } from "./day-workbench";
import { type AlertPrefs, AlertPrefsRow, type AlertView, DEFAULT_PREFS, useAlertDelivery } from "./replay";

/** Seconds between polls while the market is open (the API asks Yahoo at most every 5 s). */
const POLL_OPEN = 5;
const POLL_CLOSED = 60;

export type Live = AlertView & {
  data: LiveData | null;
  error: string | null;
  /** browser time of the last successful poll */
  updated: number | null;
  paused: boolean;
  setPaused: (p: boolean) => void;
  refresh: () => void;
};

/**
 * Polls today's session and runs the same engine and alert tracker as the replay and the Chrome
 * extension on its closed candles. Opening the page mid-session reports the latest candle and a
 * trade that is still running, like opening the chart in TradingView.
 */
export function useLive(query: string): Live {
  const [data, setData] = useState<LiveData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updated, setUpdated] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [prefs, setPrefs] = useState<AlertPrefs>(DEFAULT_PREFS);
  const { cards, setCards, recent, setRecent, deliver, dismiss } = useAlertDelivery(prefs);
  const tracker = useRef(new AlertTracker());
  const [tick, setTick] = useState(0);

  const [seenQuery, setSeenQuery] = useState(query);
  if (seenQuery !== query) {
    // another strategy from the controls: drop the old one's bars and alerts (state adjusted during render)
    setSeenQuery(query);
    setData(null);
    setCards([]);
    setRecent([]);
  }

  const filter = useMemo(
    () => ({ start: prefs.start, zones: prefs.zones, skips: prefs.skips }),
    [prefs.start, prefs.zones, prefs.skips],
  );
  const frame = useMemo(() => (data ? liveFrame(data, filter) : null), [data, filter]);

  // fetch, then schedule the next poll (faster while trading)
  useEffect(() => {
    if (paused) return;
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      let market: LiveData["market"] | null = null;
      try {
        const res = await fetch(`/api/live?${query}`, { cache: "no-store", signal: ctl.signal });
        if (!res.ok) {
          // FastAPI and the proxy put the reason in `detail`
          const err = (await res.json().catch(() => ({}))) as { detail?: unknown };
          throw new Error(typeof err.detail === "string" ? err.detail : `HTTP ${res.status}`);
        }
        const body = (await res.json()) as LiveData;
        market = body.market;
        setData(body);
        setError(null);
        setUpdated(Date.now());
      } catch (err) {
        if (ctl.signal.aborted) return;
        setError(err instanceof Error ? err.message : String(err));
      }
      timer = setTimeout(poll, 1000 * (market === "closed" ? POLL_CLOSED : POLL_OPEN));
    };
    void poll();
    return () => {
      ctl.abort();
      clearTimeout(timer);
    };
  }, [query, paused, tick]);

  // new candles: raise the alerts they bring
  const count = data?.detail?.bars.length ?? 0;
  useEffect(() => {
    if (!frame || !data) return;
    const key = `${data.session_date}|${query}|${filter.start}|${filter.zones}|${filter.skips}`;
    deliver(tracker.current.update(key, frame.alerts, frame.clock, data.market === "open"));
    // only a new closed candle (or other alert options) can bring new alerts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, data?.session_date, data?.market, query, filter]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  return {
    on: true,
    count,
    frame,
    cards,
    recent,
    prefs,
    setPrefs,
    dismiss,
    data,
    error,
    updated,
    paused,
    setPaused,
    refresh,
  };
}

const MARKET = {
  open: { label: "LIVE", dot: "bg-up animate-pulse" },
  pre: { label: "Pre-open", dot: "bg-eod" },
  closed: { label: "Market closed", dot: "bg-muted-foreground" },
} as const;

/** Above the chart: market state, last price, last update, pause, and the alert options. */
export function LiveBar({ l }: { l: Live }) {
  const d = l.data;
  const m = MARKET[d?.market ?? "closed"];
  const bars = l.frame?.detail.bars ?? [];
  const last = bars.length ? bars[bars.length - 1] : null;
  const first = bars.length ? bars[0] : null;
  const change = last && first ? last.close - first.open : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const ago = l.updated !== null ? Math.max(0, Math.round((now - l.updated) / 1000)) : null;

  return (
    <div className="flex flex-col gap-3 border-b bg-muted/30 px-4 py-3 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <i className={cn("inline-block size-2.5 rounded-full", l.paused ? "bg-muted-foreground" : m.dot)} />
          {l.paused ? "Paused" : m.label}
        </span>
        {last && (
          <span className="font-mono text-sm tabular-nums">
            NIFTY {price(last.close)}{" "}
            {change !== null && (
              <span className={tone(change)}>
                {signed(change)} ({signed((100 * change) / (first?.open ?? 1))}%)
              </span>
            )}
          </span>
        )}
        <span className="text-xs text-muted-foreground tabular-nums">
          {d?.forming ? `candle ${hhmm(d.forming.time)} forming · ` : ""}
          {l.frame?.clock ? `last close ${hhmm(l.frame.clock)} IST · ` : ""}
          {ago !== null ? `updated ${ago}s ago` : "connecting…"}
        </span>
        {l.error && (
          <span className="text-xs text-down" title={l.error}>
            update failed, retrying
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={l.refresh} disabled={l.paused}>
            <RefreshCwIcon /> Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={() => l.setPaused(!l.paused)}>
            {l.paused ? <PlayIcon /> : <PauseIcon />}
            {l.paused ? "Resume" : "Pause"}
          </Button>
        </div>
      </div>
      <AlertPrefsRow prefs={l.prefs} setPrefs={l.setPrefs}>
        <span className="ml-auto hidden md:inline">Yahoo Finance ^NSEI, 1-minute candles · refreshes every {POLL_OPEN}s</span>
      </AlertPrefsRow>
    </div>
  );
}

/** The live page: today's NIFTY session with the adopted strategy running on it. */
export function LiveWorkbench({ query, ruleset }: { query: string; ruleset: string }) {
  const live = useLive(query);
  const d = live.data;
  const detail = live.frame?.detail ?? null;

  if (!canReplay(ruleset)) {
    return (
      <Alert>
        <CircleAlertIcon />
        <AlertTitle>Rule set {ruleset} can&apos;t run live yet</AlertTitle>
        <AlertDescription>Pick v1, v2 or v3 in the Strategy lab.</AlertDescription>
      </Alert>
    );
  }
  if (!d) {
    return live.error ? (
      <Alert variant="destructive">
        <CircleAlertIcon />
        <AlertTitle>No live data</AlertTitle>
        <AlertDescription>{live.error}. Retrying every few seconds.</AlertDescription>
      </Alert>
    ) : (
      <div className="flex flex-col gap-4" aria-busy>
        <Skeleton className="h-24" />
        <Skeleton className="h-[600px]" />
      </div>
    );
  }
  if (!detail) {
    return (
      <Alert>
        <CircleAlertIcon />
        <AlertTitle>Waiting for the first candle</AlertTitle>
        <AlertDescription>The session opens at 09:15 IST; the chart starts when the first minute closes.</AlertDescription>
      </Alert>
    );
  }

  const s = detail.summary;
  const o = live.frame?.open ?? null;
  const lastClose = detail.bars.length ? detail.bars[detail.bars.length - 1].close : null;
  const pnl = o && lastClose !== null ? (o.side === "up" ? lastClose - o.entry_price : o.entry_price - lastClose) : null;
  const stats: { label: string; value: React.ReactNode; sub: string }[] = [
    {
      label: "Session",
      value: d.session_date ? dayLabel(d.session_date, { year: "numeric" }) : "—",
      sub: d.market === "open" ? "trading now" : d.market === "pre" ? "last session (opens 09:15)" : "last session",
    },
    { label: "Starting line", value: detail.anchor !== null ? price(detail.anchor) : "—", sub: detail.anchor_source ?? "after 09:16 closes" },
    {
      label: "Open trade",
      value: o ? <span className={o.side === "up" ? "text-up" : "text-down"}>{o.side === "up" ? "▲ BUY" : "▼ SELL"}</span> : "None",
      sub: o ? `${price(o.entry_price)} → ${price(o.target)}` : "waiting for a signal",
    },
    {
      label: "Open P&L",
      value: pnl !== null ? <span className={tone(pnl)}>{signed(pnl)}</span> : "—",
      sub: o ? `since ${hhmm(o.entry_time)}` : "no open trade",
    },
    {
      label: "Right / Wrong",
      value: (
        <>
          <span className="text-up">{s.right}</span>
          <span className="text-muted-foreground"> / </span>
          <span className="text-down">{s.wrong}</span>
        </>
      ),
      sub: `${s.trades} closed · ${s.skipped} skipped`,
    },
    { label: "Net points", value: <span className={tone(s.net_points)}>{signed(s.net_points)}</span>, sub: "closed trades, before costs" },
  ];

  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {stats.map((x) => (
          <Card key={x.label} size="sm" className="gap-1">
            <CardHeader>
              <CardDescription className="text-xs font-medium tracking-wide uppercase">{x.label}</CardDescription>
              <CardTitle className="font-mono text-lg tabular-nums">{x.value}</CardTitle>
              <CardDescription className="text-xs">{x.sub}</CardDescription>
            </CardHeader>
          </Card>
        ))}
      </div>
      <DayWorkbench detail={detail} live={live} />
    </>
  );
}
