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
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { hhmm, price, signed, tone } from "@/lib/format";
import { type ReplayFrame, replayFrame } from "@/lib/replay";
import { type Alert, AlertTracker, type Tone } from "@/lib/trend-core/alerts";
import { chime } from "@/lib/trend-core/chime";
import type { DayDetail } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Candles per second. */
const SPEEDS = [1, 2, 5, 10, 30] as const;
const AUTO_HIDE_MS = 30_000;
const MAX_CARDS = 5;

export type AlertPrefs = { cards: boolean; sound: boolean; notify: boolean; zones: boolean; skips: boolean };

type Card = { alert: Alert; at: number };

export type Replay = {
  on: boolean;
  count: number;
  total: number;
  playing: boolean;
  speed: number;
  frame: ReplayFrame | null;
  cards: Card[];
  recent: Alert[];
  prefs: AlertPrefs;
  start: () => void;
  stop: () => void;
  toggle: () => void;
  step: (by: number) => void;
  seek: (count: number) => void;
  setSpeed: (s: number) => void;
  setPrefs: (p: AlertPrefs) => void;
  dismiss: (id: string | null) => void;
};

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
  const [cards, setCards] = useState<Card[]>([]);
  const [recent, setRecent] = useState<Alert[]>([]);
  const [prefs, setPrefs] = useState<AlertPrefs>({ cards: true, sound: true, notify: false, zones: true, skips: false });
  const tracker = useRef(new AlertTracker());
  const epoch = useRef(0); // bumped on every jump: a new tracker key = a silent baseline

  const dayKey = `${detail.summary.date}/${detail.ruleset}`;
  const [seenDay, setSeenDay] = useState(dayKey);
  if (seenDay !== dayKey) {
    // another day or rule set: leave replay (state adjusted during render, no effect)
    setSeenDay(dayKey);
    setOn(false);
    setPlaying(false);
    setCards([]);
    setRecent([]);
  }

  const filter = useMemo(() => ({ zones: prefs.zones, skips: prefs.skips }), [prefs.zones, prefs.skips]);
  const frame = useMemo(() => (on ? replayFrame(detail, count, filter) : null), [on, detail, count, filter]);

  const trackKey = () => `${dayKey}|${filter.zones}|${filter.skips}|${epoch.current}`;

  const deliver = useCallback(
    (alerts: Alert[]) => {
      if (alerts.length === 0) return;
      setRecent((r) => [...alerts.slice().reverse(), ...r].slice(0, 8));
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

  // non-sticky cards fade after a while
  useEffect(() => {
    if (!cards.some((c) => !c.alert.sticky)) return;
    const id = setInterval(() => {
      const now = Date.now();
      setCards((cs) => (cs.some((c) => !c.alert.sticky && now - c.at > AUTO_HIDE_MS) ? cs.filter((c) => c.alert.sticky || now - c.at <= AUTO_HIDE_MS) : cs));
    }, 1000);
    return () => clearInterval(id);
  }, [cards]);

  const start = useCallback(() => {
    epoch.current++;
    tracker.current = new AlertTracker();
    setCards([]);
    setRecent([]);
    setCount(0);
    setOn(true);
    setPlaying(true);
  }, []);
  const stop = useCallback(() => {
    setOn(false);
    setPlaying(false);
    setCards([]);
  }, []);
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
  const dismiss = useCallback((id: string | null) => setCards((cs) => (id === null ? [] : cs.filter((c) => c.alert.id !== id))), []);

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
  const setPref = (k: keyof AlertPrefs, v: boolean) => {
    if (k === "notify" && v && typeof Notification !== "undefined" && Notification.permission !== "granted") {
      void Notification.requestPermission().then((p) => r.setPrefs({ ...r.prefs, notify: p === "granted" }));
      return;
    }
    r.setPrefs({ ...r.prefs, [k]: v });
  };
  const notifyBlocked = typeof Notification !== "undefined" && Notification.permission === "denied";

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
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Alerts</span>
        <Pref label="Cards" checked={r.prefs.cards} onChange={(v) => setPref("cards", v)} />
        <Pref
          label={r.prefs.sound ? "Sound" : "Sound off"}
          icon={r.prefs.sound ? <Volume2Icon className="size-3.5" /> : <VolumeOffIcon className="size-3.5" />}
          checked={r.prefs.sound}
          onChange={(v) => setPref("sound", v)}
        />
        <Pref
          label={notifyBlocked ? "Notifications blocked in browser settings" : "Desktop notifications"}
          icon={r.prefs.notify ? <BellIcon className="size-3.5" /> : <BellOffIcon className="size-3.5" />}
          checked={r.prefs.notify}
          disabled={notifyBlocked}
          onChange={(v) => setPref("notify", v)}
        />
        <Pref label="S/R zones" checked={r.prefs.zones} onChange={(v) => setPref("zones", v)} />
        <Pref label="Skipped signals" checked={r.prefs.skips} onChange={(v) => setPref("skips", v)} />
        <span className="ml-auto hidden items-center gap-1 md:flex">
          <Kbd>Space</Kbd> play/pause <Kbd>←</Kbd>
          <Kbd>→</Kbd> step <Kbd>Esc</Kbd> exit
        </span>
      </div>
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

const TONE: Record<Tone, string> = {
  up: "border-l-up [&_.t]:text-up",
  down: "border-l-down [&_.t]:text-down",
  good: "border-l-up [&_.t]:text-up",
  bad: "border-l-down [&_.t]:text-down",
  neutral: "border-l-anchor [&_.t]:text-anchor",
};

/** Detailed alert cards over the chart's top-right corner (same content as the extension's). */
export function AlertStack({ r }: { r: Replay }) {
  if (!r.on || r.cards.length === 0) return null;
  return (
    <div className="pointer-events-none absolute top-2 right-2 z-20 flex w-[340px] max-w-[calc(100%-1rem)] flex-col gap-2" aria-live="polite">
      {r.cards.length > 1 && (
        <Button variant="outline" size="xs" className="pointer-events-auto self-end bg-background" onClick={() => r.dismiss(null)}>
          Dismiss all
        </Button>
      )}
      {r.cards.map(({ alert: a }) => (
        <div
          key={a.id}
          role="status"
          className={cn(
            "pointer-events-auto animate-in rounded-lg border border-l-4 bg-background/95 px-3 py-2 text-xs shadow-lg backdrop-blur fade-in slide-in-from-top-1",
            TONE[a.tone],
          )}
        >
          <div className="flex items-baseline gap-2">
            <span className="t text-[13px] font-semibold">{a.title}</span>
            <span className="ml-auto shrink-0 font-mono text-muted-foreground">{hhmm(a.time)} IST</span>
            <button className="text-muted-foreground hover:text-foreground" onClick={() => r.dismiss(a.id)} aria-label="Dismiss">
              <XIcon className="size-3.5" />
            </button>
          </div>
          {a.catchUp && <div className="text-muted-foreground">Already running at this point</div>}
          {a.details.length > 0 && (
            <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
              {a.details.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      ))}
    </div>
  );
}

/** Footer during replay: the open trade, the day so far, the latest alerts. */
export function ReplayStatus({ r }: { r: Replay }) {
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
          <p className="text-muted-foreground">Press play: alerts appear as each candle closes.</p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {r.recent.slice(0, 3).map((a) => (
              <li key={a.id} className="truncate">
                <span className="mr-2 font-mono text-muted-foreground">{hhmm(a.time)}</span>
                {a.title}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
