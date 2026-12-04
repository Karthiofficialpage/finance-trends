# Trend for TradingView and Investing.com (Chrome extension)

Two things:

- **TradingView:** draws the Trend strategy on your live TradingView 1-minute chart, with alerts (below).
- **Investing.com:** sends the Nifty 50 **5-minute** candles of an Investing.com chart to the Trend app, which saves
  each day as a CSV and runs the Working Strategy on them ([Investing.com](#investingcom-5-minute-candles)).

Draws the Trend strategy on your live TradingView chart: starting line, 50-point levels, entries,
exits, skipped signals and (v3) resistance/support zones, plus a small panel with any open trade.
It alerts you the moment a candle closes with something to act on: a detailed card on the chart,
a chime, and a desktop notification. Pick the rule set (v1, v2, v3) in the extension's popup.

This only tells you; it never places orders.

It reads the candles that are already on your TradingView chart. It needs no API, no backend and no
account, and it sends nothing anywhere. It only draws on a transparent layer above the chart, so your
TradingView drawings and saved layouts are not touched.

The same engine and alerts power **Replay with alerts** in the web app (`/strategy`), so you can practise
on any past day exactly as the extension would have alerted you live.

## Install

The one-click launcher (`Start Trend.command` on macOS, `Start Trend.bat` on Windows) builds the
extension into `extension/dist` every time its code changes, and prints the steps below on the first
run. To build it by hand instead:

```bash
cd extension
npm install
npm run build
```

Then, once, in Chrome: `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → pick
`extension/dist`. After rebuilding, click the reload icon on the extension's card and refresh the
TradingView tab.

## Use

1. Open a chart on `tradingview.com/chart`, symbol **NIFTY** (NSE), timeframe **1 minute**.
2. Click the Trend icon in Chrome's toolbar and choose a rule set. Toggle what is drawn.
3. The panel (bottom-left of the chart) shows the starting line, any open trade with its target and
   stop line, and the day's tally. Click its header to collapse it.

## Alerts

Alerts are **order instructions**, one per entry and one per exit, fired when the candle closes:

| When | Alert |
|---|---|
| An entry candle closes | **BUY · Enter long** or **SELL · Enter short**: entry price, target (+points), stop line (−points: exit when a candle *closes* past it), reward : risk, and why |
| The trade ends | **SELL · Exit long** or **BUY · Exit short**, with *target hit*, *stop hit* or *end of day*: the result in points, entry → exit, minutes held, today's total, and why |

Optional extras (off by default, under "Also alert" in the popup): the start line at 09:16, v3
resistance / support zones, and skipped signals.

- **Cards** sit in the chart's top-right corner: the newest alert in full, older ones collapsed to one
  line (action, time, price or points). Entries and exits stay until you close them; the optional
  extras fade after 30 seconds. The panel keeps the last few as "Recent alerts".
- **Desktop notifications** come from Chrome. Clicking one brings the TradingView tab to the front.
  If none appear, allow notifications for Google Chrome in macOS System Settings → Notifications
  (or Windows Settings → System → Notifications). Use **Send a test alert** in the popup to check.
- **Sound** plays a rising chime for UP entries, falling for DOWN, and two notes for an exit. Chrome
  only allows sound after you have clicked once on the TradingView page.
- **Each alert fires once.** If you open or reload the chart mid-session, it doesn't replay the morning;
  it shows only a trade that is still open ("Open trade · …").
- **Background tabs:** alerts keep working while the TradingView tab is in the background. After
  about 5 minutes hidden, Chrome checks only once a minute, so an alert can arrive up to a minute
  late. Keep the tab visible, for example in its own window, for the fastest alerts.

How it behaves:

- **From 09:17:** as soon as the 09:15 and 09:16 candles have closed, the start line and the 50-pt
  grid are drawn and announced. Signals are checked from the 09:17 candle on.
- **Today only:** it evaluates the session of the chart's last candle. If the 09:15 candle isn't
  loaded yet, it asks TradingView for older candles automatically.
- **Closed candles only:** while the market is open, the forming candle is ignored, so a signal only
  appears once its candle closes. A trade still open is shown as open, not closed at the last candle.
  The rule book's X3 (close at end of day) only applies after 15:29.
- **Delayed data:** TradingView's free NIFTY data is 15 minutes delayed, and so is everything drawn.
- **Time zone:** the panel shows IST. The chart's time axis follows your TradingView time zone setting.

## How it works

| Path | What |
|---|---|
| `../frontend/src/lib/trend-core/` | the strategy and alert engine, shared with the web app's replay (imported as `@trend/core`): a line-for-line TypeScript port of `backend/app/ml/strategy.py` and `zones.py` |
| `src/page/tv.ts` | the only file that touches TradingView's internal (undocumented) chart objects |
| `src/page/main.ts` | page script: reads candles every second, runs the rules, repaints |
| `src/page/overlay.ts`, `panel.ts` | the canvas overlay and the info card |
| `…/trend-core/alerts.ts` | which alerts a result contains, and which ones are new (tested by replaying real days minute by minute) |
| `src/page/alerts-ui.ts` | the alert cards and the chime |
| `src/background.ts` | service worker that shows the desktop notifications |
| `src/content/bridge.ts` | passes settings from `chrome.storage` to the page, status back to the popup |
| `src/popup/` | rule set picker and layer toggles |

TradingView has no public API for this. `src/page/tv.ts` uses the objects the chart page itself runs
on. If a TradingView update breaks the extension, the panel says "Can't read this chart's candles",
and that file is the place to fix it.

## Keeping the rules in sync

The rules exist twice: in Python (the web app) and in TypeScript (here). After changing a rule or
adding a rule set:

1. Make the same change in `frontend/src/lib/trend-core/` (and add the rule set to `RULESETS` in
   `strategy.ts`). The web app's replay and this extension both pick it up.
2. Regenerate the fixture and run the parity test:

   ```bash
   cd backend && uv run python -m scripts.export_parity_fixture --real 500
   cd ../extension && npm test
   ```

   `parity.synthetic.json` (generated candles) is committed and runs in CI.
   `--real N` also writes `parity.real.json` from N random days in `backend/data`. That file is
   git-ignored because it contains market data.

The test compares every trade, skip and zone exactly, for every rule set.

## Develop

```bash
npm run watch      # rebuild on save
npm run check      # typecheck + tests + build
```

## Investing.com: 5-minute candles

1. Open the Nifty 50 chart on investing.com (for example `investing.com/indices/s-p-cnx-nifty-chart`) and switch it
   to **5m**. If it already shows 5m, reload the page once so the extension sees the candles load.
2. A small **Trend** panel (bottom right) shows how many Nifty 50 5-minute candles it has picked up and their range.
   Scroll the chart back in time to pick up older ones (each page the chart loads is added).
3. Click **Send 5-min candles to Trend** (or **Send candles to the Trend app** in the popup). The Trend app must be
   running on this computer.

The app keeps only closed session candles (09:15 to 15:25 starts, IST) and saves every trading day in the send as
`backend/data/investing/nifty_5m_<day>.csv` (`date,open,high,low,close,volume`); sending the same day again rewrites
its file with the merged candles. In the app, pick **Candles: 5 min · sent** (only these) or **5 min** (the history
rolled up to 5 minutes, with these over it) on the Working Strategy page or the Chart page. The Data page shows what
has been sent.

How it works: Investing.com's chart loads its candles in pages from its own API
(`…/instruments/17940/charts/candles/pt5m?…`, JSON `{"candles":[{"t","o","h","l","c","v"}]}`). The extension makes no
requests of its own; `src/investing/hook.ts` keeps a copy of the candle pages the chart reads (it wraps
`Response.text()/json()` and XHR for those URLs only) and `src/investing/capture.ts` parses and merges them. Nothing is
sent until you click Send, and only to the Trend app on localhost. If an Investing.com update changes those URLs or
the response, `capture.ts` is the place to fix it (`tests/investing.test.ts` covers it).

| Path | What |
|---|---|
| `src/investing/capture.ts` | which URLs are candle pages, parsing them, merging pages by time |
| `src/investing/hook.ts` | page script (from `document_start`): captures the candles, draws the Send panel |
| `src/investing/bridge.ts` | passes a send to the service worker; answers the popup on Investing.com tabs |
| `src/background.ts` | posts the candles to `POST /api/v1/data/investing` (in parts of 20,000) |
