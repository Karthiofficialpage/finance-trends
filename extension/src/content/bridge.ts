/**
 * Isolated-world content script: the page script can't use chrome.* APIs, so this passes
 * settings from chrome.storage to the page, and the page's status back to the popup.
 */
import { normalizeSettings, SOURCE, STORAGE_KEY, type PageMessage, type Status } from "../shared";

let status: Status = { state: "waiting", message: "Waiting for the TradingView chart…" };

const post = (msg: PageMessage) => window.postMessage(msg, window.location.origin);

async function sendSettings() {
  const got = await chrome.storage.sync.get(STORAGE_KEY);
  post({ source: SOURCE, type: "settings", settings: normalizeSettings(got[STORAGE_KEY]) });
}

window.addEventListener("message", (e: MessageEvent) => {
  if (e.source !== window || e.origin !== window.location.origin) return;
  const m = e.data as PageMessage | undefined;
  if (m?.source !== SOURCE) return;
  if (m.type === "hello") void sendSettings();
  if (m.type === "status" && m.status && typeof m.status.message === "string") status = m.status;
  if (m.type === "notify" && m.notice) {
    const n = m.notice;
    const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
    void chrome.runtime.sendMessage({
      type: "trend-notify",
      notice: {
        id: str(n.id, 120),
        title: str(n.title, 120),
        message: str(n.message, 400),
        context: str(n.context, 120),
        sticky: n.sticky === true,
      },
    });
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && STORAGE_KEY in changes) void sendSettings();
});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "trend-status") reply(status);
  if (msg?.type === "trend-test") {
    post({ source: SOURCE, type: "test-alert" });
    reply(true);
  }
});

void sendSettings();
