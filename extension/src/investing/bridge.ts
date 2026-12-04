/**
 * Isolated-world content script on investing.com: the page script can't use chrome.* APIs, so this
 * passes its candles to the service worker (which alone may reach the Trend app on localhost), and
 * answers the popup's "status" and "send" on Investing.com tabs.
 */
import type { SendResult, Status } from "../shared";
import { INVESTING_SOURCE as SRC, type InvestingMessage, type InvestingResult, type InvestingStatus } from "../shared-investing";

declare const __BUILD__: string;

let status: InvestingStatus = { captured: [], ready: 0, last: null };
let waiting: ((r: SendResult) => void) | null = null; // the popup waiting for its Send

const post = (m: InvestingMessage) => window.postMessage(m, window.location.origin);

function toPopup(r: InvestingResult): SendResult {
  const days = r.days ?? [];
  return {
    ok: r.ok,
    message: r.message,
    sent: r.sent,
    changed: r.changed,
    date: days.length ? (days.length > 1 ? `${days[0]} to ${days[days.length - 1]}` : days[0]) : "Nifty 50 · 5 min",
  };
}

window.addEventListener("message", (e: MessageEvent) => {
  if (e.source !== window || e.origin !== window.location.origin) return;
  const m = e.data as InvestingMessage | undefined;
  if (m?.source !== SRC) return;
  if (m.type === "status" && m.status) status = m.status;
  if (m.type === "send-failed") {
    waiting?.(toPopup(m.result));
    waiting = null;
  }
  if (m.type === "send" && Array.isArray(m.bars)) {
    chrome.runtime
      .sendMessage({ type: "trend-investing-candles", symbol: String(m.symbol).slice(0, 40), interval: String(m.interval).slice(0, 8), bars: m.bars })
      .then((r: InvestingResult | undefined) => r ?? { ok: false, message: "No answer from the extension" })
      .catch((err: unknown) => ({ ok: false, message: String(err) }) as InvestingResult)
      .then((r) => {
        post({ source: SRC, type: "result", result: r });
        waiting?.(toPopup(r));
        waiting = null;
      });
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "trend-status") {
    const s: Status & { lastSend?: SendResult | null } = {
      state: "waiting",
      symbol: "Investing.com",
      message: status.captured.length
        ? `candles picked up: ${status.captured.map((c) => `${c.name} ${c.interval} ${c.count.toLocaleString()}`).join(", ")}.` +
          (status.ready ? " Use Send below (or the panel on the page) to save the Nifty 50 5-minute candles." : " Switch the chart to Nifty 50 · 5m to pick up 5-minute candles.")
        : "no chart candles yet. Open a Nifty 50 chart on 5m (reload it if it's open).",
      build: __BUILD__,
      lastSend: status.last ? toPopup(status.last) : null,
    };
    reply(s);
  }
  if (msg?.type === "trend-send-candles") {
    waiting?.({ ok: false, message: "Replaced by a newer send" });
    waiting = reply;
    post({ source: SRC, type: "send-request" });
    return true; // reply when the app answers
  }
});

post({ source: SRC, type: "status-request" });
