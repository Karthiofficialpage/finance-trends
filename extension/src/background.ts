/**
 * Service worker: shows desktop notifications for the page (pages can't use chrome.notifications)
 * and brings the TradingView tab to the front when one is clicked. It also posts a day's candles to the
 * Trend app on localhost when the popup's "Send this day" is clicked (only it has that host permission),
 * and the 5-minute candles of an Investing.com chart when its "Send to Trend" is clicked.
 */
import { APP_URLS, CANDLES_PATH, type Notice } from "./shared";
import { INVESTING_CHUNK, INVESTING_PATH } from "./shared-investing";

const TAB_KEY = (id: string) => `notice:${id}`;

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== "trend-notify" || !sender.tab?.id) return;
  const n = msg.notice as Notice;
  const id = `${n.id}@${Date.now()}`;
  chrome.notifications.create(id, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/128.png"),
    title: n.title,
    message: n.message,
    contextMessage: n.context,
    priority: 2,
    requireInteraction: n.sticky,
  });
  void chrome.storage.session.set({ [TAB_KEY(id)]: { tabId: sender.tab.id, windowId: sender.tab.windowId } });
});

chrome.notifications.onClicked.addListener(async (id) => {
  const got = await chrome.storage.session.get(TAB_KEY(id));
  const where = got[TAB_KEY(id)] as { tabId: number; windowId: number } | undefined;
  chrome.notifications.clear(id);
  if (!where) return;
  try {
    await chrome.tabs.update(where.tabId, { active: true });
    await chrome.windows.update(where.windowId, { focused: true });
  } catch {
    // the tab was closed
  }
});

chrome.notifications.onClosed.addListener((id) => void chrome.storage.session.remove(TAB_KEY(id)));

type CandlesReply = { ok: boolean; changed?: number; message?: string };

async function postCandles(symbol: string, bars: unknown[]): Promise<CandlesReply> {
  let last = "";
  for (const base of APP_URLS) {
    try {
      const r = await fetch(base + CANDLES_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol, bars }),
      });
      if (!r.ok) return { ok: false, message: `Trend app answered ${r.status}: ${(await r.text()).slice(0, 200)}` };
      const body = (await r.json()) as { changed?: number };
      return { ok: true, changed: body.changed ?? 0 };
    } catch (e) {
      last = String(e);
    }
  }
  return { ok: false, message: `Trend app not reachable on ${APP_URLS[0]} (${last})` };
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== "trend-candles" || !Array.isArray(msg.bars)) return;
  void postCandles(String(msg.symbol), msg.bars).then(reply);
  return true; // reply is async
});

// ---- Investing.com: 5-minute candles from the chart on investing.com, saved by the Trend app as day CSVs

type InvestingReply = { ok: boolean; message?: string; sent?: number; changed?: number; days?: string[]; files?: string[] };

async function postInvesting(symbol: string, interval: string, bars: unknown[]): Promise<InvestingReply> {
  let base: string | null = null;
  let last = "";
  const out: InvestingReply = { ok: true, sent: 0, changed: 0, days: [], files: [] };
  for (let i = 0; i < bars.length || i === 0; i += INVESTING_CHUNK) {
    const part = bars.slice(i, i + INVESTING_CHUNK);
    let answered = false;
    const bases: string[] = base ? [base] : APP_URLS;
    for (const b of bases) {
      try {
        const r = await fetch(b + INVESTING_PATH, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ symbol, interval, bars: part }),
        });
        base = b;
        answered = true;
        if (!r.ok) return { ok: false, message: `Trend app answered ${r.status}: ${(await r.text()).slice(0, 200)}` };
        const body = (await r.json()) as { changed?: number; days?: string[]; files?: string[] };
        out.sent! += part.length;
        out.changed! += body.changed ?? 0;
        out.days = [...new Set([...(out.days ?? []), ...(body.days ?? [])])].sort();
        out.files = [...new Set([...(out.files ?? []), ...(body.files ?? [])])].sort();
        break;
      } catch (e) {
        last = String(e);
      }
    }
    if (!answered) return { ok: false, message: `Trend app not reachable on ${APP_URLS[0]} (${last}). Is it running?` };
  }
  return out;
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== "trend-investing-candles" || !Array.isArray(msg.bars)) return;
  void postInvesting(String(msg.symbol), String(msg.interval), msg.bars).then(reply);
  return true; // reply is async
});
