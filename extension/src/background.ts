/**
 * Service worker: shows desktop notifications for the page (pages can't use chrome.notifications)
 * and brings the TradingView tab to the front when one is clicked.
 */
import type { Notice } from "./shared";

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
