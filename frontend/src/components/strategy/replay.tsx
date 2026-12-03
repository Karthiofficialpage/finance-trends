"use client";

import {
  BellIcon,
  BellOffIcon,
  ChevronFirstIcon,
  ChevronLastIcon,
  PauseIcon,
  PlayIcon,
  StepBackIcon,
  StepForwardIcon,
  Volume2Icon,
  VolumeOffIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { hhmm, price, signed, tone } from "@/lib/format";
import { type ReplayFrame, replayFrame } from "@/lib/replay";
import { type Alert, AlertTracker } from "@/lib/trend-core/alerts";
import { chime } from "@/lib/trend-core/chime";
import type { DayDetail } from "@/lib/types";
import { cn } from "@/lib/utils";

import { AlertCard } from "./alert-card";

/** Candles per second. */
const SPEEDS = [1, 2, 5, 10, 30] as const;
const AUTO_HIDE_MS = 30_000;
const MAX_CARDS = 4;

export type AlertPrefs = { cards: boolean; sound: boolean; notify: boolean; start: boolean; zones: boolean; skips: boolean };

export type Card = { alert: Alert; at: number };

export const DEFAULT_PREFS: AlertPrefs = { cards: true, sound: true, notify: false, start: false, zones: false, skips: false };

/** What the alert cards and the status footer need: a replay or the live session. */
export type AlertView = {
  on: boolean;
  /** closed candles so far */
  count: number;
  frame: ReplayFrame | null;
  cards: Card[];
  recent: Alert[];
  prefs: AlertPrefs;
  setPrefs: (p: AlertPrefs) => void;
  dismiss: (id: string | null) => void;
};

export type Replay = AlertView & {
  total: number;
  playing: boolean;
  speed: number;
  start: () => void;
  stop: () => void;
  toggle: () => void;
  step: (by: number) => void;
  seek: (count: number) => void;
  setSpeed: (s: number) => void;
};

/**
 * Alert delivery shared by the replay and the live page: cards over the chart (newest first,
 * non-sticky ones fade), the recent list, a chime and desktop notifications.
 */
export function useAlertDelivery(prefs: AlertPrefs) {
  const [cards, setCards] = useState<Card[]>([]);
  const [recent, setRecent] = useState<Alert[]>([]);

  const deliver = useCallback(
    (alerts: Alert[]) => {
      if (alerts.length === 0) return;
      // an alert raised again (after switching strategy) moves to the top instead of showing twice
      setRecent((r) => [...alerts.slice().reverse(), ...r.filter((x) => !alerts.some((a) => a.id === x.id))].slice(0, 8));
      if (prefs.cards) {
        const now = Date.now();
        setCards((cs) => {
          let next = [...alerts.map((a) => ({ alert: a, at: now })).reverse(), ...cs.filter((c) => !alerts.some((a) => a.id === c.alert.id))];
          while (next.length > MAX_CARDS) {
            const i = next.map((c) => c.alert.sticky).lastIndexOf(false);
            next = next.filter((_, j) => j !== (i >= 0 ? i : next.length - 1));
          }
          return next;
        });
      }
      const loud = alerts.find((a) => a.kind === "entry") ?? alerts.find((a) => a.kind === "exit") ?? alerts[0];
      if (prefs.sound) chime(loud.kind, loud.tone);
      if (prefs.notify && typeof Notification !== "undefined" && Notification.permission === "granted") {
        for (const a of alerts) new Notification(a.title, { body: a.summary, tag: a.id });
      }
    },
    [prefs],
  );

  // non-sticky cards fade after a while
  useEffect(() => {
    if (!cards.some((c) => !c.alert.sticky)) return;
    const id = setInterval(() => {
      const now = Date.now();
      setCards((cs) => (cs.some((c) => !c.alert.sticky && now - c.at > AUTO_HIDE_MS) ? cs.filter((c) => c.alert.sticky || now - c.at <= AUTO_HIDE_MS) : cs));
    }, 1000);
    return () => clearInterval(id);
  }, [cards]);

  const dismiss = useCallback((id: string | null) => setCards((cs) => (id === null ? [] : cs.filter((c) => c.alert.id !== id))), []);
  return { cards, setCards, recent, setRecent, deliver, dismiss };
}

/**
 * Plays a day back candle by candle. Each step runs the same engine and alert tracker as the
 * Chrome extension, so the alerts are exactly what the extension raises on a live chart.
 * Stepping forward one candle raises that candle's alerts; jumping (slider, back, restart)
 * starts a fresh baseline and stays quiet, like opening the chart mid-session.
 */
export function useReplay(detail: DayDetail): Replay {
  const total = detail.bars.length;
  const [on, setOn] = useState(false);
  const [count, setCount] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(2);
  const [prefs, setPrefs] = useState<AlertPrefs>(DEFAULT_PREFS);
  const { cards, setCards, recent, setRecent, deliver, dismiss } = useAlertDelivery(prefs);
  const tracker = useRef(new AlertTracker());
  const epoch = useRef(0); // bumped on every jump: a new tracker key = a silent baseline

  const dayKey = `${detail.summary.date}/${detail.ruleset}/${detail.rules.target_tolerance}/${detail.rules.opening_watch}/${detail.rules.fair_value_gap}/${detail.rules.fail_wait}`;
  const [seenDay, setSeenDay] = useState(dayKey);
  if (seenDay !== dayKey) {
    // another day or rule set: leave replay (state adjusted during render, no effect)
    setSeenDay(dayKey);
    setOn(false);
    setPlaying(false);
    setCards([]);
    setRecent([]);
  }

  const filter = useMemo(
    () => ({ start: prefs.start, zones: prefs.zones, skips: prefs.skips }),
    [prefs.start, prefs.zones, prefs.skips],
  );
  const frame = useMemo(() => (on ? replayFrame(detail, count, filter) : null), [on, detail, count, filter]);

  const trackKey = () => `${dayKey}|${filter.start}|${filter.zones}|${filter.skips}|${epoch.current}`;

  /** Move to `to` candles. `live` = one candle forward, which raises that candle's alerts. */
  const goTo = useCallback(
    (to: number, live: boolean) => {
      const next = Math.max(0, Math.min(total, to));
      const f = replayFrame(detail, next, filter);
      if (!live) {
        epoch.current++;
        setCards([]); // cards belong to the moment they fired; a jump moves away from it
      }
      const clock = f.detail.bars.length ? f.detail.bars[f.detail.bars.length - 1].time : null;
      const fresh = tracker.current.update(trackKey(), f.alerts, clock, live);
      setCount(next);
      if (live) deliver(fresh);
      if (next >= total) setPlaying(false);
    },
    // trackKey reads refs and the same inputs listed here
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [detail, filter, total, deliver, dayKey],
  );

  // the clock: one candle per tick while playing
  const countRef = useRef(count);
  useEffect(() => {
    countRef.current = count;
  }, [count]);
  useEffect(() => {
    if (!on || !playing) return;
    const id = setInterval(() => goTo(countRef.current + 1, true), 1000 / speed);
    return () => clearInterval(id);
  }, [on, playing, speed, goTo]);

  const start = useCallback(() => {
    epoch.current++;
    tracker.current = new AlertTracker();
    setCards([]);
    setRecent([]);
    setCount(0);
    setOn(true);
    setPlaying(true);
  }, [setCards, setRecent]);
  const stop = useCallback(() => {
    setOn(false);
    setPlaying(false);
    setCards([]);
  }, [setCards]);
  const toggle = useCallback(() => {
    if (count >= total) {
      goTo(0, false);
      setPlaying(true);
    } else setPlaying((p) => !p);
  }, [count, total, goTo]);
  const step = useCallback(
    (by: number) => {
      setPlaying(false);
      if (by === 1) goTo(count + 1, true);
      else goTo(count + by, false);
    },
    [count, goTo],
  );
  const seek = useCallback(
    (to: number) => {
      if (to === count + 1) goTo(to, true);
      else goTo(to, false);
    },
    [count, goTo],
  );
  // keyboard: space play/pause, ←/→ step, Esc leave
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (e.key === " ") {
        e.preventDefault();
        toggle();
      } else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "Escape") stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on, toggle, step, stop]);

  return { on, count, total, playing, speed, frame, cards, recent, prefs, start, stop, toggle, step, seek, setSpeed, setPrefs, dismiss };
}

export function ReplayBar({ r }: { r: Replay }) {
  const clock = r.frame?.clock;

  return (
    <div className="flex flex-col gap-3 border-b bg-muted/30 px-4 py-3 sm:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" onClick={() => r.seek(0)} aria-label="Restart from 09:15">
            <ChevronFirstIcon />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => r.step(-1)} disabled={r.count === 0} aria-label="One candle back">
            <StepBackIcon />
          </Button>
          <Button size="sm" onClick={r.toggle} aria-label={r.playing ? "Pause" : "Play"} className="w-24">
            {r.playing ? <PauseIcon /> : <PlayIcon />}
            {r.playing ? "Pause" : r.count >= r.total ? "Replay" : "Play"}
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => r.step(1)} disabled={r.count >= r.total} aria-label="Next candle">
            <StepForwardIcon />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => r.seek(r.total)} aria-label="Jump to the close">
            <ChevronLastIcon />
          </Button>
        </div>
        <div className="flex min-w-[12rem] flex-1 items-center gap-3">
          <Slider
            value={[r.count]}
            min={0}
            max={r.total}
            step={1}
            onValueChange={([v]) => r.seek(v)}
            aria-label="Replay position"
            // the ui/slider styles target data-horizontal; radix sets data-orientation
            className="[&_[data-slot=slider-range]]:h-full [&_[data-slot=slider-track]]:h-1.5 [&_[data-slot=slider-track]]:bg-foreground/15"
          />
          <span className="shrink-0 font-mono text-sm tabular-nums" aria-live="off">
            {clock !== null && clock !== undefined ? `${hhmm(clock)} IST` : "09:15 –"}
            <span className="text-muted-foreground"> · {r.count}/{r.total}</span>
          </span>
        </div>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={String(r.speed)}
          onValueChange={(v) => v && r.setSpeed(Number(v))}
          aria-label="Replay speed (candles per second)"
        >
          {SPEEDS.map((s) => (
            <ToggleGroupItem key={s} value={String(s)} className="font-mono text-muted-foreground data-[state=on]:border-foreground/40 data-[state=on]:text-foreground">
              {s}×
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button variant="ghost" size="sm" onClick={r.stop}>
          <XIcon /> Exit replay
        </Button>
      </div>
      <AlertPrefsRow prefs={r.prefs} setPrefs={r.setPrefs}>
        <span className="ml-auto hidden items-center gap-1 md:flex">
          <Kbd>Space</Kbd> play/pause <Kbd>←</Kbd>
          <Kbd>→</Kbd> step <Kbd>Esc</Kbd> exit
        </span>
      </AlertPrefsRow>
    </div>
  );
}

/** Which alerts fire and how: cards, sound, desktop notifications, and the optional kinds. */
export function AlertPrefsRow({
  prefs,
  setPrefs,
  children,
}: {
  prefs: AlertPrefs;
  setPrefs: (p: AlertPrefs) => void;
  children?: React.ReactNode;
}) {
  const setPref = (k: keyof AlertPrefs, v: boolean) => {
    if (k === "notify" && v && typeof Notification !== "undefined" && Notification.permission !== "granted") {
      void Notification.requestPermission().then((p) => setPrefs({ ...prefs, notify: p === "granted" }));
      return;
    }
    setPrefs({ ...prefs, [k]: v });
  };
  const notifyBlocked = typeof Notification !== "undefined" && Notification.permission === "denied";
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">Order alerts</span>
      <Pref label="Cards" checked={prefs.cards} onChange={(v) => setPref("cards", v)} />
      <Pref
        label={prefs.sound ? "Sound" : "Sound off"}
        icon={prefs.sound ? <Volume2Icon className="size-3.5" /> : <VolumeOffIcon className="size-3.5" />}
        checked={prefs.sound}
        onChange={(v) => setPref("sound", v)}
      />
      <Pref
        label={notifyBlocked ? "Notifications blocked in browser settings" : "Desktop notifications"}
        icon={prefs.notify ? <BellIcon className="size-3.5" /> : <BellOffIcon className="size-3.5" />}
        checked={prefs.notify}
        disabled={notifyBlocked}
        onChange={(v) => setPref("notify", v)}
      />
      <Separator orientation="vertical" className="hidden h-4 sm:block" />
      <span className="font-medium text-foreground">Also alert</span>
      <Pref label="Start line" checked={prefs.start} onChange={(v) => setPref("start", v)} />
      <Pref label="S/R zones" checked={prefs.zones} onChange={(v) => setPref("zones", v)} />
      <Pref label="Skipped signals" checked={prefs.skips} onChange={(v) => setPref("skips", v)} />
      {children}
    </div>
  );
}

function Pref({
  label,
  icon,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  icon?: React.ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className={cn("flex cursor-pointer items-center gap-2", disabled && "cursor-not-allowed opacity-60")}>
      <Switch size="sm" checked={checked} disabled={disabled} onCheckedChange={onChange} />
      {icon}
      {label}
    </label>
  );
}

/** Alert cards over the chart's top-right corner, newest first. */
export function AlertStack({ r }: { r: AlertView }) {
  if (!r.on || r.cards.length === 0) return null;
  return (
    <div className="pointer-events-none absolute top-3 right-3 z-20 flex max-h-[calc(100%-1.5rem)] w-[360px] max-w-[calc(100%-1.5rem)] flex-col gap-2 overflow-hidden" aria-live="polite">
      {r.cards.length > 1 && (
        <Button variant="outline" size="xs" className="pointer-events-auto self-end bg-background" onClick={() => r.dismiss(null)}>
          Dismiss all
        </Button>
      )}
      {/* newest in full, older ones collapsed to one line */}
      {r.cards.map(({ alert }, i) => (
        <AlertCard key={alert.id} alert={alert} compact={i > 0} onDismiss={() => r.dismiss(alert.id)} />
      ))}
    </div>
  );
}

/** Footer during replay: the open trade, the day so far, the latest alerts. */
export function ReplayStatus({ r, idle = "Press play: alerts appear as each candle closes." }: { r: AlertView; idle?: string }) {
  const f = r.frame;
  if (!f) return null;
  const s = f.detail.summary;
  const lastClose = f.detail.bars.length ? f.detail.bars[f.detail.bars.length - 1].close : null;
  const o = f.open;
  const pnl = o && lastClose !== null ? (o.side === "up" ? lastClose - o.entry_price : o.entry_price - lastClose) : null;
  return (
    <div className="grid w-full gap-3 text-sm md:grid-cols-[1fr_1fr_1.2fr]">
      <div className="tabular-nums">
        <div className="text-xs text-muted-foreground">Open trade</div>
        {o ? (
          <p>
            <span className={cn("font-semibold", o.side === "up" ? "text-up" : "text-down")}>
              {o.side === "up" ? "▲ UP" : "▼ DOWN"} {o.rule}
            </span>{" "}
            from {price(o.entry_price)} at {hhmm(o.entry_time)} · target <span className="text-up">{price(o.target)}</span> · wrong
            if a close goes {o.side === "down" ? "above" : "below"} <span className="text-down">{price(o.level)}</span>
            {pnl !== null && <span className={cn("ml-1 font-semibold", tone(pnl))}> {signed(pnl)} pts</span>}
          </p>
        ) : (
          <p className="text-muted-foreground">
            {f.detail.anchor !== null ? `None · start line ${price(f.detail.anchor)}` : r.count < 2 ? "Waiting for 09:15 and 09:16 to close" : "No start line today"}
          </p>
        )}
      </div>
      <div className="tabular-nums">
        <div className="text-xs text-muted-foreground">So far{f.done ? " (session closed)" : ""}</div>
        <p>
          {s.trades} closed · <span className="text-up">{s.right} right</span> · <span className="text-down">{s.wrong} wrong</span> · {s.skipped} skipped ·{" "}
          <span className={cn("font-semibold", tone(s.net_points))}>{signed(s.net_points)} pts</span>
        </p>
      </div>
      <div>
        <div className="text-xs text-muted-foreground">Recent alerts</div>
        {r.recent.length === 0 ? (
          <p className="text-muted-foreground">{idle}</p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {r.recent.slice(0, 3).map((a) => (
              <li key={a.id} className="truncate">
                <span className="mr-2 font-mono text-muted-foreground">{hhmm(a.time)}</span>
                {a.order ? (
                  <>
                    <span className={cn("font-mono font-semibold", a.order.action === "BUY" ? "text-up" : "text-down")}>
                      {a.order.action}
                    </span>
                    {a.title.slice(a.order.action.length)}
                  </>
                ) : (
                  a.title
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
