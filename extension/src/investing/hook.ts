/**
 * Page script on investing.com (MAIN world, from document_start): keeps a copy of the candles the
 * Investing.com chart loads (see capture.ts) and shows a small "Send to Trend" panel. The chart reads
 * its candle pages with Response.text() / .json() (and could use XHR), so those are wrapped to look at
 * the bodies of candle URLs only; every other response passes through untouched.
 *
 * Sending goes page -> bridge (isolated world) -> service worker -> the Trend app on localhost.
 */
import { type Candle, CandleStore, INSTRUMENTS, NIFTY, type Summary, istDay, istTime, parseCandleUrl, parseCandles } from "./capture";
import { INVESTING_SOURCE as SRC, type InvestingMessage, type InvestingResult, type InvestingStatus } from "../shared-investing";

declare global {
  interface Window {
    __trendInvesting?: boolean;
  }
}

const SEND_INTERVAL = "5m";

if (!window.__trendInvesting) {
  window.__trendInvesting = true;
  const store = new CandleStore();
  let last: InvestingResult | null = null;
  let sending = false;

  // ---- capture --------------------------------------------------------------------------------
  const take = (url: string, body: unknown) => {
    const key = parseCandleUrl(url);
    if (!key) return;
    const candles = parseCandles(body);
    if (store.add(key, candles) >= 0 && candles.length) schedule();
  };

  const wrap = (name: "text" | "json") => {
    const orig = Response.prototype[name] as (this: Response) => Promise<unknown>;
    Object.defineProperty(Response.prototype, name, {
      configurable: true,
      writable: true,
      value: function (this: Response) {
        const p = orig.call(this);
        try {
          if (this.url && parseCandleUrl(this.url)) {
            const url = this.url;
            void p.then((v) => {
              try {
                take(url, typeof v === "string" ? JSON.parse(v) : v);
              } catch {
                // not JSON: not a candle page after all
              }
            }, () => undefined);
          }
        } catch {
          // never get in the chart's way
        }
        return p;
      },
    });
  };
  wrap("text");
  wrap("json");

  const xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    const u = String(url);
    if (parseCandleUrl(u)) {
      this.addEventListener("load", () => {
        try {
          const body = this.responseType === "json" ? this.response : JSON.parse(this.responseText);
          take(u, body);
        } catch {
          // ignore
        }
      });
    }
    return (xhrOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;

  // ---- talking to the bridge -------------------------------------------------------------------
  const post = (m: InvestingMessage) => window.postMessage(m, window.location.origin);

  const target = (): Summary | undefined => store.summaries().find((s) => s.instrument === NIFTY && s.interval === SEND_INTERVAL);

  function status(): InvestingStatus {
    const sums = store.summaries();
    const t = target();
    return {
      captured: sums.map((s) => ({ name: s.name, interval: s.interval, count: s.count, first: istDay(s.first), last: `${istDay(s.last)} ${istTime(s.last)}` })),
      ready: t ? t.count : 0,
      last,
    };
  }

  function send() {
    const t = target();
    if (sending) return;
    if (!t) {
      const r = { ok: false, message: "No Nifty 50 5-minute candles yet. Switch this chart to Nifty 50 · 5m (reload the page if it already is)." };
      finish(r);
      post({ source: SRC, type: "send-failed", result: r });
      return;
    }
    sending = true;
    render();
    const bars: Candle[] = store.candles(t);
    post({ source: SRC, type: "send", symbol: t.instrument, name: INSTRUMENTS[t.instrument] ?? t.name, interval: SEND_INTERVAL, bars });
  }

  function finish(r: InvestingResult) {
    sending = false;
    last = r;
    render();
    post({ source: SRC, type: "status", status: status() });
  }

  window.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== window || e.origin !== window.location.origin) return;
    const m = e.data as InvestingMessage | undefined;
    if (m?.source !== SRC) return;
    if (m.type === "send-request") send();
    if (m.type === "result") finish(m.result);
    if (m.type === "status-request") post({ source: SRC, type: "status", status: status() });
  });

  // ---- the panel -------------------------------------------------------------------------------
  let host: HTMLDivElement | null = null;
  let root: ShadowRoot | null = null;
  let collapsed = sessionStorage.getItem("trend-investing-collapsed") === "1";
  let timer: number | undefined;

  function schedule() {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      render();
      post({ source: SRC, type: "status", status: status() });
    }, 300);
  }

  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

  function render() {
    if (!document.body) return;
    // only on chart pages, or once a chart somewhere on the page has loaded candles
    if (!store.summaries().length && !/chart/i.test(location.pathname)) {
      host?.remove();
      host = null;
      return;
    }
    if (!host) {
      host = document.createElement("div");
      host.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483646;";
      root = host.attachShadow({ mode: "open" });
      document.body.appendChild(host);
    }
    const sums = store.summaries();
    const t = target();
    const others = sums.filter((s) => !(s.instrument === NIFTY && s.interval === SEND_INTERVAL));
    const res = last
      ? last.ok
        ? `<div class="ok">Saved ${last.changed ?? 0} new or changed candles${last.days?.length ? ` · ${last.days.length} day${last.days.length > 1 ? "s" : ""} (${esc(last.days[0])}${last.days.length > 1 ? ` to ${esc(last.days[last.days.length - 1])}` : ""})` : ""}${
            last.files?.length ? `<br><span class="dim">${last.files.length} CSV file${last.files.length > 1 ? "s" : ""} in backend/data/investing/</span>` : ""
          }${(last.changed ?? 0) === 0 ? `<br><span class="dim">The app already had them all.</span>` : ""}</div>`
        : `<div class="err">Not sent: ${esc(last.message ?? "unknown error")}</div>`
      : "";
    root!.innerHTML = `
      <style>
        :host { all: initial; }
        .card { font: 12px/1.4 -apple-system, system-ui, sans-serif; color: #131722; background: #fff; border: 1px solid #d1d4dc;
          border-radius: 8px; box-shadow: 0 4px 18px rgba(0,0,0,.14); width: 270px; overflow: hidden; }
        .hd { display: flex; align-items: center; gap: 6px; padding: 7px 10px; background: #f8f9fd; border-bottom: 1px solid #e0e3eb; cursor: pointer; user-select: none; }
        .logo { width: 14px; height: 14px; border-radius: 3px; background: #f59e0b; display: inline-block; }
        .hd b { font-weight: 600; } .hd .n { margin-left: auto; color: #787b86; }
        .bd { padding: 9px 10px; display: flex; flex-direction: column; gap: 7px; }
        .row b { font-variant-numeric: tabular-nums; }
        .dim { color: #787b86; }
        button { font: inherit; font-weight: 600; color: #fff; background: #2962ff; border: 0; border-radius: 6px; padding: 7px 10px; cursor: pointer; }
        button:disabled { background: #9db2ff; cursor: default; }
        .ok { color: #089981; } .err { color: #f23645; }
        ul { margin: 0; padding-left: 16px; color: #787b86; }
      </style>
      <div class="card">
        <div class="hd" id="hd"><span class="logo"></span><b>Trend</b> <span class="dim">· Investing.com candles</span><span class="n">${collapsed ? (t ? t.count.toLocaleString() : "▴") : "▾"}</span></div>
        ${
          collapsed
            ? ""
            : `<div class="bd">
          ${
            t
              ? `<div class="row"><b>Nifty 50 · 5 min</b>: <b>${t.count.toLocaleString()}</b> candles<br><span class="dim">${istDay(t.first)} to ${istDay(t.last)} ${istTime(t.last)} IST</span></div>`
              : `<div class="dim">Switch this chart to <b>Nifty 50 · 5m</b> to pick up its candles (reload the page if it already shows 5m). Scroll back in time to pick up older ones.</div>`
          }
          ${others.length ? `<ul>${others.map((s) => `<li>${esc(s.name)} · ${esc(s.interval)}: ${s.count.toLocaleString()}</li>`).join("")}</ul>` : ""}
          <button id="send" ${!t || sending ? "disabled" : ""}>${sending ? "Sending…" : "Send 5-min candles to Trend"}</button>
          ${res}
          <div class="dim">Sent only to the Trend app on this computer. Each day is saved as its own CSV and the Working Strategy can run on it (Candles: 5 min).</div>
        </div>`
        }
      </div>`;
    root!.getElementById("hd")?.addEventListener("click", () => {
      collapsed = !collapsed;
      sessionStorage.setItem("trend-investing-collapsed", collapsed ? "1" : "0");
      render();
    });
    root!.getElementById("send")?.addEventListener("click", send);
  }

  const start = () => {
    render();
    post({ source: SRC, type: "hello" });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
}
