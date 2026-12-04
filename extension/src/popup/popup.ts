import { INVESTING_TAB } from "../shared-investing";
import { RULESETS } from "@trend/core/strategy";
import { clampNearMiss, clampWatch, normalizeSettings, parseWindow, windowValue, STORAGE_KEY, type AlertSettings, type Layers, type Settings, type SendResult, type Status } from "../shared";

declare const __BUILD__: string;

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

let settings: Settings;
const TV_CHART = /^https:\/\/([a-z0-9-]+\.)?tradingview\.com\/chart/;
/**
 * Whether the tab may be a TradingView chart. Without the "tabs" permission Chrome hides `tab.url`,
 * so an unknown address is let through: the message to the tab fails if the extension isn't on it.
 */
const maybeChart = (tab: chrome.tabs.Tab | undefined): tab is chrome.tabs.Tab & { id: number } =>
  tab?.id !== undefined && (tab.url === undefined || tab.url === "" || TV_CHART.test(tab.url) || INVESTING_TAB.test(tab.url));
const NOT_ON_CHART =
  "Open your TradingView or Investing.com chart on this tab (reload it if it's already open), then try again.";

async function save(patch: Partial<Settings>) {
  settings = { ...settings, ...patch };
  await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
}

function renderRulesets() {
  $("#rulesets").innerHTML = Object.values(RULESETS)
    .map(
      (rs) => `<label>
        <input type="radio" name="rs" value="${rs.id}" ${rs.id === settings.ruleset ? "checked" : ""} />
        <b>${esc(rs.id)} · ${esc(rs.name)}</b>
        <small>${esc(rs.description)}</small>
      </label>`,
    )
    .join("");
  document.querySelectorAll<HTMLInputElement>('input[name="rs"]').forEach((el) =>
    el.addEventListener("change", () => void save({ ruleset: el.value }).then(refreshStatus)),
  );
}

function bindToggles() {
  const enabled = $<HTMLInputElement>("#enabled");
  enabled.checked = settings.enabled;
  enabled.addEventListener("change", () => void save({ enabled: enabled.checked }).then(refreshStatus));

  const tolerance = $<HTMLInputElement>("#tolerance");
  tolerance.checked = settings.targetTolerance;
  const nearMiss = $<HTMLInputElement>("#near-miss");
  const renderX5 = () => {
    nearMiss.value = String(settings.nearMiss);
    nearMiss.disabled = !settings.targetTolerance;
    document.querySelectorAll("#x5-info .n").forEach((el) => (el.textContent = String(settings.nearMiss)));
    $("#x5-state").textContent = settings.targetTolerance ? `On · ±${settings.nearMiss} pts` : "Off · exact touch";
  };
  renderX5();
  tolerance.addEventListener("change", () =>
    void save({ targetTolerance: tolerance.checked }).then(() => (renderX5(), refreshStatus())),
  );
  // applied on change (Enter / blur), not on every keystroke
  nearMiss.addEventListener("change", () =>
    void save({ nearMiss: clampNearMiss(nearMiss.value) }).then(() => (renderX5(), refreshStatus())),
  );
  const watch = $<HTMLInputElement>("#watch");
  const renderE4 = () => {
    watch.value = String(settings.openingWatch);
    document.querySelectorAll("#e4-info .m").forEach((el) => (el.textContent = String(settings.openingWatch)));
    $("#e4-state").textContent = settings.openingWatch > 0 ? `On · ${settings.openingWatch} min` : "Off";
  };
  renderE4();
  watch.addEventListener("change", () =>
    void save({ openingWatch: clampWatch(watch.value) }).then(() => (renderE4(), refreshStatus())),
  );
  const fvg = $<HTMLInputElement>("#fvg");
  const renderE5 = () => {
    fvg.checked = settings.fairValueGap;
    $("#e5-state").textContent = settings.fairValueGap ? "On" : "Off";
  };
  renderE5();
  fvg.addEventListener("change", () =>
    // the gap boxes follow the E5 switch (they can still be toggled on their own under "Show on chart")
    void save({ fairValueGap: fvg.checked, layers: { ...settings.layers, fvg: fvg.checked } }).then(() => {
      renderE5();
      $<HTMLInputElement>('input[data-layer="fvg"]').checked = settings.layers.fvg;
      refreshStatus();
    }),
  );
  const fw = $<HTMLInputElement>("#failwait");
  const renderE6 = () => {
    fw.checked = settings.failWait;
    $("#e6-state").textContent = settings.failWait ? "On" : "Off";
  };
  renderE6();
  fw.addEventListener("change", () =>
    void save({ failWait: fw.checked }).then(() => (renderE6(), refreshStatus())),
  );
  const trend = $<HTMLInputElement>("#trend");
  const renderE7 = () => {
    trend.checked = settings.trend;
    $("#e7-state").textContent = settings.trend ? "On" : "Off";
  };
  renderE7();
  trend.addEventListener("change", () => void save({ trend: trend.checked }).then(() => (renderE7(), refreshStatus())));

  const win = $<HTMLSelectElement>("#window");
  const renderE8 = () => {
    const v = windowValue(settings);
    if (v && ![...win.options].some((o) => o.value === v)) win.add(new Option(`${v.replace("-", "–")} pts`, v));
    win.value = v;
    $("#e8-state").textContent = v ? `${v.replace("-", "–")} pts` : "Off";
  };
  renderE8();
  win.addEventListener("change", () => {
    const [entryMin, entryMax] = parseWindow(win.value);
    void save({ entryMin, entryMax }).then(() => (renderE8(), refreshStatus()));
  });

  const maxTrades = $<HTMLSelectElement>("#max-trades");
  const renderE9 = () => {
    const v = String(settings.maxTrades);
    if (![...maxTrades.options].some((o) => o.value === v)) maxTrades.add(new Option(`At most ${v}`, v));
    maxTrades.value = v;
    $("#e9-state").textContent = settings.maxTrades > 0 ? `${settings.maxTrades} a day` : "Off";
  };
  renderE9();
  maxTrades.addEventListener("change", () =>
    void save(normalizeSettings({ ...settings, maxTrades: Number(maxTrades.value) })).then(() => (renderE9(), refreshStatus())),
  );

  const confirm = $<HTMLSelectElement>("#confirm");
  const renderE10 = () => {
    confirm.value = settings.confirm;
    $("#e10-state").textContent = confirm.selectedOptions[0]?.textContent ?? "Off";
  };
  renderE10();
  confirm.addEventListener("change", () =>
    void save(normalizeSettings({ ...settings, confirm: confirm.value })).then(() => (renderE10(), refreshStatus())),
  );
  const rearm = $<HTMLInputElement>("#rearm");
  const renderE11 = () => {
    rearm.checked = settings.rearm;
    $("#e11-state").textContent = settings.rearm ? "On" : "Off";
  };
  renderE11();
  rearm.addEventListener("change", () => void save({ rearm: rearm.checked }).then(() => (renderE11(), refreshStatus())));
  const quickExit = $<HTMLInputElement>("#quick-exit");
  const renderX6 = () => {
    quickExit.checked = settings.quickExit;
    $("#x6-state").textContent = settings.quickExit ? "On" : "Off";
  };
  renderX6();
  quickExit.addEventListener("change", () => void save({ quickExit: quickExit.checked }).then(() => (renderX6(), refreshStatus())));
  const closeExit = $<HTMLInputElement>("#close-exit");
  const renderX7 = () => {
    closeExit.checked = settings.closeExit;
    $("#x7-state").textContent = settings.closeExit ? "On" : "Off";
  };
  renderX7();
  closeExit.addEventListener("change", () => void save({ closeExit: closeExit.checked }).then(() => (renderX7(), refreshStatus())));
  const limitFill = $<HTMLInputElement>("#limit-fill");
  const renderX8 = () => {
    limitFill.checked = settings.limitFill;
    $("#x8-state").textContent = settings.limitFill ? "On" : "Off";
  };
  renderX8();
  limitFill.addEventListener("change", () => void save({ limitFill: limitFill.checked }).then(() => (renderX8(), refreshStatus())));
  for (const id of ["x5", "e4", "e5", "e6", "e7", "e8", "e9", "e10", "e11", "x6", "x7", "x8"]) {
    const infoToggle = $<HTMLButtonElement>(`#${id}-info-toggle`);
    infoToggle.addEventListener("click", () => {
      const open = infoToggle.getAttribute("aria-expanded") !== "true";
      infoToggle.setAttribute("aria-expanded", String(open));
      $(`#${id}-info`).hidden = !open;
    });
  }

  const panel = $<HTMLInputElement>("#panel");
  panel.checked = settings.panel;
  panel.addEventListener("change", () => void save({ panel: panel.checked }));

  document.querySelectorAll<HTMLInputElement>("input[data-layer]").forEach((el) => {
    const k = el.dataset.layer as keyof Layers;
    el.checked = settings.layers[k];
    el.addEventListener("change", () => void save({ layers: { ...settings.layers, [k]: el.checked } }));
  });

  document.querySelectorAll<HTMLInputElement>("input[data-alert]").forEach((el) => {
    const k = el.dataset.alert as keyof AlertSettings;
    el.checked = settings.alerts[k];
    el.addEventListener("change", () => void save({ alerts: { ...settings.alerts, [k]: el.checked } }));
  });

  $<HTMLButtonElement>("#send").addEventListener("click", async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const btn = $<HTMLButtonElement>("#send");
    if (!maybeChart(tab)) {
      showSent({ ok: false, message: "Open your TradingView or Investing.com chart tab first, then send from there." });
      return;
    }
    btn.disabled = true;
    $("#sent").textContent = "Sending…";
    try {
      const r = (await chrome.tabs.sendMessage(tab.id, { type: "trend-send-candles" })) as SendResult | undefined;
      showSent(r ?? { ok: false, message: "No answer from the chart. Refresh the TradingView tab." });
    } catch {
      showSent({ ok: false, message: NOT_ON_CHART });
    } finally {
      btn.disabled = false;
    }
  });

  $<HTMLButtonElement>("#test").addEventListener("click", async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const box = $("#status");
    if (!maybeChart(tab)) {
      box.textContent = "Open your TradingView chart tab first, then send the test from there.";
      return;
    }
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "trend-test" });
      box.textContent = "Test sent. No desktop notification? Allow notifications for Chrome in your system settings.";
    } catch {
      box.textContent = NOT_ON_CHART;
    }
  });
}

function showSent(r: SendResult) {
  $("#sent").innerHTML = r.ok
    ? `<b class="up">Sent ${r.sent ?? 0} candles for ${esc(r.date ?? "")}</b>` +
      (r.changed ? ` · ${r.changed} new or changed in the app` : " · the app already had them all")
    : `<b class="down">Not sent:</b> ${esc(r.message ?? "unknown error")}`;
}

async function refreshStatus() {
  const box = $("#status");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!maybeChart(tab)) return;
  // give the page a moment to apply a just-changed setting
  await new Promise((r) => setTimeout(r, 400));
  try {
    const s = (await chrome.tabs.sendMessage(tab.id, { type: "trend-status" })) as
      | (Status & { lastSend?: SendResult | null })
      | undefined;
    if (!s) return;
    if (s.lastSend) showSent(s.lastSend);
    // The chart keeps the script it loaded with until the tab is refreshed: an older one ignores newer settings.
    $("#stale").hidden = s.build === __BUILD__;
    const pts = s.points ?? 0;
    box.innerHTML = [
      `<b>${esc(s.symbol ?? "")}</b> ${esc(s.message)}`,
      s.state === "ok"
        ? `${s.trades} closed trade${s.trades === 1 ? "" : "s"}, <b class="${pts >= 0 ? "up" : "down"}">${pts >= 0 ? "+" : ""}${pts.toFixed(2)} pts</b>`
        : "",
      s.open ? `Open: <b>${esc(s.open)}</b>` : "",
    ]
      .filter(Boolean)
      .join("<br>");
  } catch {
    box.textContent = NOT_ON_CHART;
  }
}

async function main() {
  const got = await chrome.storage.sync.get(STORAGE_KEY);
  settings = normalizeSettings(got[STORAGE_KEY]);
  renderRulesets();
  bindToggles();
  await refreshStatus();
}

void main();
