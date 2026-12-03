/**
 * Runs in the TradingView page itself (MAIN world), where the chart's objects live.
 * Every second: read the active chart's candles, run the chosen rule set on today's session,
 * repaint the overlay when anything moved, and raise alerts for what is new.
 * Settings arrive from the bridge content script; notifications go out through it.
 */
import { AlertTracker, collectAlerts, type Alert } from "@trend/core/alerts";
import { fairValueGaps } from "@trend/core/fvg";
import { istClock, istDate, pickSession } from "@trend/core/session";
import { levelsFor, NO_FILTERS, openingAnchor, RULESETS, runDay } from "@trend/core/strategy";
import { points, type DayResult } from "@trend/core/types";
import { DEFAULT_SETTINGS, normalizeSettings, SOURCE, optsSuffix, type PageMessage, type Settings, type Status } from "../shared";
import { AlertCards, chime } from "./alerts-ui";
import { Overlay, type Scene } from "./overlay";
import { Panel } from "./panel";
import { TvChart } from "./tv";
import { dayCandles } from "./upload";

declare const __BUILD__: string;

declare global {
  interface Window {
    __trendExt?: boolean;
  }
}

const TICK_MS = 1000;
const MORE_BARS = 400;
const RECENT = 6; // alerts listed in the panel

function start() {
  if (window.__trendExt) return; // injected twice (e.g. extension reloaded)
  window.__trendExt = true;

  let settings: Settings = DEFAULT_SETTINGS;
  let scene: Scene | null = null;
  let version = 0;
  let dataKey = "";
  let lastStatus = "";
  let lastMoreRequest = 0;
  let headline = "";
  let live = false;
  let lastClose: number | null = null;
  let recent: Alert[] = [];
  const overlay = new Overlay(() => TvChart.active());
  const panel = new Panel();
  const cards = new AlertCards();
  const tracker = new AlertTracker();
  const post = (msg: PageMessage) => window.postMessage(msg, window.location.origin);

  const report = (raw: Status) => {
    const status: Status = { ...raw, build: __BUILD__ };
    const s = JSON.stringify(status);
    if (s === lastStatus) return;
    lastStatus = s;
    post({ source: SOURCE, type: "status", status });
  };

  const clear = (status: Status) => {
    scene = null;
    dataKey = "";
    overlay.destroy();
    report(status);
  };

  /** Shows new alerts on the chart, plays the chime, sends the desktop notification. */
  function deliver(alerts: Alert[], tv: TvChart, symbol: string) {
    if (alerts.length === 0) return;
    recent = [...alerts.slice().reverse(), ...recent].slice(0, RECENT);
    if (!settings.alerts.enabled) return;
    cards.show(tv.paneCanvas()?.parentElement ?? null, alerts, tv.isDark());
    const loudest = alerts.find((a) => a.kind === "entry") ?? alerts.find((a) => a.kind === "exit") ?? alerts[0];
    if (settings.alerts.sound) chime(loudest.kind, loudest.tone);
    if (settings.alerts.notify) {
      for (const a of alerts) {
        post({
          source: SOURCE,
          type: "notify",
          notice: {
            id: a.id,
            title: `${a.title}`,
            message: a.summary,
            context: `${symbol.replace(/^.*:/, "")} · ${istClock(a.time)} IST · ${settings.ruleset}`,
            sticky: a.sticky,
          },
        });
      }
    }
  }

  window.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== window || e.origin !== window.location.origin) return;
    const m = e.data as PageMessage | undefined;
    if (m?.source !== SOURCE) return;
    if (m.type === "settings") {
      settings = normalizeSettings(m.settings);
      dataKey = ""; // recompute with the new rule set / layers
      tick();
    }
    if (m.type === "test-alert") testAlert();
    if (m.type === "send-candles") sendDay();
  });

  /** From the popup's "Send a test alert": proves cards, sound and notifications work. */
  function testAlert() {
    const tv = TvChart.active();
    if (!tv) return;
    const now = Math.floor(Date.now() / 1000);
    const a: Alert = {
      id: `test:${now}`,
      kind: "test",
      time: now,
      tone: "neutral",
      title: "Test alert · Trend is watching",
      summary: `Alerts work. Entries and exits for ${settings.ruleset} will look like this, the moment their candle closes.`,
      details: [
        ["Chart", tv.symbol()],
        ["Rule set", `${settings.ruleset} · ${RULESETS[settings.ruleset].name}${optsSuffix(settings)}`],
        ["Status", headline || "waiting for candles"],
      ],
      sticky: false,
    };
    const was = settings.alerts.enabled;
    settings.alerts.enabled = true; // a test always shows its card
    deliver([a], tv, tv.symbol());
    settings.alerts.enabled = was;
  }

  /** The popup's "Send this day to the Trend app": the shown session's closed candles, once. */
  function sendDay() {
    const fail = (message: string) => post({ source: SOURCE, type: "candles-result", result: { ok: false, message } });
    const tv = TvChart.active();
    if (!tv) return fail("No TradingView chart found on this tab");
    const read = tv.readBars();
    if (!read) return fail("Could not read this chart's candles");
    const day = dayCandles(tv.symbol(), tv.resolution(), read.bars, !tv.marketOpen());
    if (!day.ok) return fail(day.message);
    post({ source: SOURCE, type: "candles", symbol: tv.symbol(), date: day.date, bars: day.bars });
  }

  function tick() {
    try {
      run();
    } catch (err) {
      clear({ state: "error", message: `Trend extension error: ${String(err)}` });
    }
  }

  function run() {
    const tv = TvChart.active();
    if (!settings.enabled) {
      panel.destroy();
      cards.destroy();
      return clear({ state: "off", message: "Turned off" });
    }
    if (!tv) {
      panel.destroy();
      return clear({ state: "waiting", message: "Waiting for the TradingView chart…" });
    }
    const container = tv.paneCanvas()?.parentElement ?? null;
    const symbol = tv.symbol();
    cards.refresh(container, tv.isDark());
    const show = (text: string, result: DayResult | null) => {
      headline = text;
      if (!settings.panel) return panel.destroy();
      panel.render(
        container,
        { ruleset: settings.ruleset, x5: optsSuffix(settings), headline: text, live, result, lastClose, recent, alerts: settings.alerts.enabled },
        tv.isDark(),
      );
    };

    if (tv.resolution() !== "1") {
      live = false;
      show("Switch the chart to the 1-minute timeframe", null);
      return clear({ state: "wrong-interval", message: "Needs the 1-minute timeframe", symbol });
    }

    const read = tv.readBars();
    if (!read) {
      show("Can't read this chart's candles", null);
      return clear({ state: "error", message: "Could not read candles (TradingView changed?)", symbol });
    }
    const forming = tv.marketOpen();
    const last = read.bars[read.bars.length - 1];
    const key = `${settings.ruleset}|${settings.targetTolerance}|${JSON.stringify(settings.layers)}|${JSON.stringify(settings.alerts)}|${symbol}|${read.bars.length}|${last?.time}|${last?.close}|${forming}`;

    if (key !== dataKey) {
      dataKey = key;
      const s = pickSession(read.bars, !forming);
      if (s.kind === "needs-history") {
        const now = Date.now();
        if (now - lastMoreRequest > 3000) {
          lastMoreRequest = now;
          tv.requestMore(MORE_BARS);
        }
        live = false;
        show("Loading today's candles from 09:15…", null);
        dataKey = ""; // keep asking until 09:15 arrives
        return clear({ state: "loading", message: "Loading candles back to 09:15", symbol });
      }
      if (s.kind !== "ok") {
        live = false;
        show(forming ? "Waiting for the 09:15 candle" : "No 09:15 candle for this session", null);
        return clear({ state: "no-open", message: "This session has no 09:15 candle", symbol });
      }

      const rs = RULESETS[settings.ruleset];
      const result = runDay(s.bars, rs, s.final, settings.targetTolerance, settings.nearMiss, settings.openingWatch, settings.fairValueGap, settings.failWait, {
        ...NO_FILTERS,
        trend: settings.trend,
        entryMin: settings.entryMin,
        entryMax: settings.entryMax,
        maxTrades: settings.maxTrades,
        confirm: settings.confirm,
        rearm: settings.rearm,
        quickExit: settings.quickExit,
        closeExit: settings.closeExit,
        limitFill: settings.limitFill,
      });
      const lastBar = s.bars[s.bars.length - 1] ?? null;
      const date = istDate((s.bars[0] ?? s.forming)!.time);
      const doji = s.bars.length >= 2 && openingAnchor(s.bars[0], s.bars[1]) === null;
      live = forming && !s.final;
      lastClose = s.forming?.close ?? lastBar?.close ?? null;
      scene = {
        result,
        bars: s.bars,
        index: read.index,
        levels: result ? levelsFor(s.bars, result.anchor) : [],
        gaps:
          result && settings.layers.fvg
            ? fairValueGaps(
                s.bars,
                settings.fairValueGap
                  ? [...result.trades, ...(result.open ? [result.open] : [])]
                      .filter((t) => t.rule === "E1")
                      .map((t) => ({ time: t.entryTime, side: t.side }))
                  : [],
              )
            : [],
        layers: settings.layers,
      };
      version++;

      const text = doji
        ? "Doji in the opening combo: no trades today (S3)"
        : !result
          ? `${date} · waiting for the 09:15 and 09:16 candles to close`
          : s.final
            ? `${date} · session closed`
            : `${date} · ${forming ? "live · last closed" : "market closed · candles up to"} ${lastBar ? istClock(lastBar.time) : "—"} IST`;

      // alerts: only what is new since the last tick (see AlertTracker)
      const alerts = collectAlerts(
        result,
        {
          ruleset: rs,
          symbol: symbol.replace(/^.*:/, ""),
          lastClose: lastBar?.close ?? null,
          lastClosedTime: lastBar?.time ?? null,
          openingTime: s.bars.length >= 2 ? s.bars[1].time : null,
          doji,
          barTimes: s.bars.map((b) => b.time),
        },
        settings.alerts,
      );
      const trackKey = `${symbol}|${s.day}|${rs.id}|${settings.alerts.start}|${settings.alerts.skips}|${settings.alerts.zones}`;
      deliver(tracker.update(trackKey, alerts, lastBar?.time ?? null, live), tv, symbol);
      show(text, result);

      const pts = result ? result.trades.reduce((a, t) => a + points(t, t.exitPrice), 0) : 0;
      report({
        state: result ? "ok" : doji ? "doji" : "loading",
        message: text,
        symbol,
        date,
        ruleset: rs.id,
        trades: result?.trades.length ?? 0,
        points: Math.round(pts * 100) / 100,
        open: result?.open
          ? `${result.open.side.toUpperCase()} from ${result.open.entryPrice} → ${result.open.takeProfit}`
          : null,
      });
    }
    overlay.paint(scene, version);
  }

  // Candles and alerts on a timer: unlike animation frames it keeps running while the tab is in
  // the background (Chrome slows it to once a minute after ~5 hidden minutes; candles are 1 minute).
  setInterval(tick, TICK_MS);
  // repaint smoothly while the user scrolls/zooms (only while the tab is visible)
  const frame = () => {
    if (scene && settings.enabled) overlay.paint(scene, version);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  tick();
  post({ source: SOURCE, type: "hello" }); // ask the bridge for settings
}

start();
