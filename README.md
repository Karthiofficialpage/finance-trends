# Trend

NIFTY 50 trend-prediction workbench. A FastAPI service replays rule-based strategies on 1-minute
candles; a Next.js app shows every trade, skipped signal and resistance/support zone on a chart.

```
backend/              FastAPI + strategy engine (Python 3.13, managed by uv)
frontend/             Next.js (App Router, TypeScript, Tailwind, shadcn/ui)
backend/data/raw/     drop CSV datasets here (git-ignored; see its README)
.project-docs/old/    legacy script + original dataset (git-ignored, local only)
dev.sh                one script to install and run everything (dev mode)
launcher/             one-click production launcher (Start Trend.command / .bat)
extension/            Chrome extension: the same strategy drawn on your live TradingView chart
```

**Chart:** `/chart` is a full chart of the whole history: 1m to 1M timeframes (candles are counted from the
09:15 open, so 5m is 09:15, 09:20, … and 1h is 09:15, 10:15, …), seven chart types (candles, hollow, Heikin Ashi,
bars, line, area, baseline), 22 indicators in the price pane and their own panes (SMA/EMA/WMA, session VWAP,
Bollinger, Keltner, Donchian, Supertrend, Parabolic SAR, Ichimoku, daily pivot points, auto support/resistance,
candlestick patterns, volume, OBV, RSI, MACD, Stochastic, ATR, ADX, CCI, Williams %R), drawing tools (trend line,
ray, extended and horizontal lines, rectangle, Fibonacci, measure, long/short position, text; magnet, undo/redo),
range buttons (1D to All), go to any date, log scale, screenshot, CSV download and full screen. Older candles load as
you scroll back. **Working Strategy** draws the strategy on the session in view (1m or 5m), and the side panel has
**Insights** (performance, 52-week range, pivots, volatility, opening gaps, when the day's high and low are made,
day-of-week and month seasonality), **Technicals** (a buy/sell reading of 7 oscillators and 12 moving averages on
the loaded candles) and the day's **Strategy** trades. Settings and drawings are kept in the browser.
API: `GET /api/v1/chart/candles?tf=5m&candles=1m&before=…&limit=…` and `GET /api/v1/chart/insights`.

**5-minute candles from Investing.com:** with the [extension](extension/README.md) installed, open the Nifty 50 chart
on investing.com on **5m** and click **Send 5-min candles to Trend** in the panel it adds (or Send in the popup).
Every trading day in the send is saved as its own CSV, `backend/data/investing/nifty_5m_<day>.csv` (a later send of
the same day rewrites it), and the Working Strategy runs on them: pick **Candles** in its toolbar or on the chart:
`1 min` (the history), `5 min` (the history rolled up to 5 minutes, with the sent candles put over it) or
`5 min · sent` (only the sent candles). The strategy's rules are the same; on 5-minute candles the opening combo is
the 09:15 and 09:20 candles. API: `POST /api/v1/data/investing`; `candles=` on every `/api/v1/working/…` route.

**Strategies and Bar Replay on the chart:** the chart's **Strategy** menu draws the Working Strategy or any Strategy
replay rule set with every replay option (X5-X12, E4-E11, scalp, skipped signals, S/R zones). **Replay** works like
TradingView's Bar Replay: click it, click a candle to cut the chart there, then play forward (0.5 to 20 candles a
second), step with ←/→, Space to play/pause, Esc to leave. Indicators and the strategy only see the candles up to the
cut, and a rule set raises the same BUY / SELL alert cards as the replay page.

**Are the sources the same?** `cd backend && uv run python -m scripts.compare_sources [day]` compares the Yahoo
history, TradingView candles sent by the extension and Investing.com candles on the days they share (5-minute
candles, OHLC agreement, and the Working Strategy's trades on each).

**Live:** `/live` shows today's NIFTY 1-minute chart from Yahoo Finance (^NSEI), refreshed every 5 seconds,
with the strategy you adopted in the lab (grid + scalp) running on each candle as it closes. The minute still
forming is drawn like on TradingView; trades, skips and zones update as candles close, and entries and exits raise
the same BUY / SELL cards, chime and desktop notifications as the replay. Paper trading only: nothing is ordered.
Yahoo's index feed can lag the exchange by a minute or so. API: `GET /api/v1/strategy/live` (same options as `days/{date}`).

**Replay with alerts:** on `/strategy`, press **Replay with alerts** to play any day candle by candle
(1× to 30×, step, scrub). The chart, trade list and skips show only what was known at that minute, and
the same alerts as the extension fire as each candle closes: a **BUY / SELL** card for every entry
(price, target, stop, reward : risk) and exit (result, today's total), a chime and, if you allow them,
desktop notifications. Start line, zone and skipped-signal alerts are optional. Keys: Space play/pause, ←/→ step, Esc exit.

**Strategy lab:** `/lab` replays every preset strategy over all sessions and scores it after a cost per
trade (win rate, points per trade, trades a day, green days and months, worst drop), with wins booked at the
take-profit price a live order would get. Build your own combination of rules (E4-E9, X5) and **Adopt** the
one you want: `/strategy` then opens with it. Replays are cached in `backend/artifacts/lab/`.

**Scalp:** a separate strategy (`backend/app/ml/scalp.py`, rules SC1-SC5), scored in the lab's Scalp section
on its own and together with the grid. It buys or sells the first close outside the 09:15-09:29 range from
10:15 on, with a +15 take-profit and -15 stop, and takes no scalp while a grid trade is open.
`backend/scripts/scalp_lab.py` is the research sweep behind it.

**On TradingView:** the [Chrome extension](extension/README.md) applies v1/v2/v3 to the live
1-minute NIFTY chart on tradingview.com, using the candles already on the page (no backend needed),
and alerts you on every entry and exit (chart card, chime, desktop notification). `Start Trend`
builds it into `extension/dist`; load that folder once in Chrome (`chrome://extensions` → Developer
mode → Load unpacked).

## How to run

Works on macOS and Windows. You need [Node.js](https://nodejs.org) 20.9 or newer (LTS is fine).
Python is handled for you by [uv](https://docs.astral.sh/uv/), which the start script offers to install.

**1. Get the code**

```bash
git clone https://github.com/Karthiofficialpage/finance-trends.git
cd finance-trends
```

or click **Code → Download ZIP** on GitHub and unzip it.

**2. Add market data** (the repo ships without it). Pick one:

- Got a zip from a friend made with `make package`? It already includes the data; skip this step.
- Put a 1-minute NIFTY 50 CSV in `backend/data/raw/` (format: [backend/data/raw/README.md](backend/data/raw/README.md)).
  It is converted automatically on start.
- Download the last ~30 days from Yahoo Finance (run from the `backend` folder, after the first start
  has installed uv):

  ```bash
  cd backend
  uv run --extra live python scripts/fetch_yahoo_1m.py 2026-11-01 2026-11-28
  ```

Without data the app still starts and shows how to add some.

**3. Start it**

| | |
|---|---|
| macOS | double-click **`Start Trend.command`** (first time: right-click → **Open**) |
| Windows | double-click **`Start Trend.bat`** (if SmartScreen warns: **More info → Run anyway**) |

The first start installs everything and builds the app (a few minutes). The browser then opens
http://localhost:3000/strategy. Later starts take seconds. Close the window to stop it.
Problems? Look in `backend/logs/api.jsonl` and `frontend/logs/ui.jsonl`.

From a terminal the same thing is `./"Start Trend.command"` (macOS) or `"Start Trend.bat"` (Windows).
Details and options: [One-click app](#one-click-app-for-friends).

## Development (hot reload)

Requirements: [uv](https://docs.astral.sh/uv/) and Node.js ≥ 20.9. uv installs Python 3.13 itself.
`dev.sh` needs a bash shell (macOS, Linux, or Git Bash / WSL on Windows).

```bash
cp ".project-docs/old/NIFTY 50_minute.csv" backend/data/raw/   # or any CSV in the same format
./dev.sh
```

`./dev.sh` installs missing dependencies, creates `.env` files from the examples, converts the CSVs in
`backend/data/raw/` to Parquet, and starts both servers:

- App: http://localhost:3000/strategy
- Rule book: http://localhost:3000/rules
- API docs: http://localhost:8000/docs

Ctrl-C stops both. Other commands:

| Command | What it does |
|---|---|
| `./dev.sh setup` | install backend + frontend dependencies, create env files |
| `./dev.sh data` | convert CSVs in `backend/data/raw/` to Parquet (skips unchanged files) |
| `./dev.sh fetch 2026-11-01 2026-11-28` | add recent days from Yahoo Finance (~30 days of 1-minute bars) |
| `./dev.sh sync` | append new bars from Yahoo to the source CSV (what the Data page does) |
| `./dev.sh start` | start API + web only (`API_PORT=… WEB_PORT=…` to change ports) |
| `./dev.sh check` | ruff, mypy, pytest, eslint, tsc |

The same commands exist as `make dev`, `make install`, `make data`, `make start`, `make check`.

## One-click app (for friends)

Runs the **production build** of API + web on localhost, on macOS and Windows. No terminal needed.

| | |
|---|---|
| macOS | double-click **`Start Trend.command`** |
| Windows | double-click **`Start Trend.bat`** |

The first run installs [uv](https://docs.astral.sh/uv/) if it is missing (it asks first; uv brings
Python 3.13), checks for Node.js 20.9+ (offers Homebrew / winget, else opens nodejs.org), installs
dependencies, builds the frontend and opens http://localhost:3000/strategy. Later runs skip anything
already up to date, so they start in seconds. If port 8000 or 3000 is taken, the next free port is used.
Closing the window or Ctrl-C stops both servers.

### Logs (JSON Lines)

Every log line is one JSON object, so you can `grep`, `jq` or load the files into any log tool.
Each run starts fresh files; the previous run is kept as `*.prev.jsonl`.

| File | What's in it |
|---|---|
| `backend/logs/api.jsonl` | API: app + uvicorn, plus one record per request (`method`, `path`, `status`, `duration_ms`) |
| `backend/logs/setup.jsonl` | CSV → Parquet data preparation |
| `frontend/logs/ui.jsonl` | UI server (`source: "server"`: API calls with timings, render errors) and the browser (`source: "browser"`: uncaught errors, promise rejections, navigations) |
| `frontend/logs/build.jsonl` | `npm ci` + `next build` |

```json
{"ts":"2026-11-29T14:31:02.120Z","level":"info","service":"api","logger":"app.http","msg":"GET /api/v1/health 200","method":"GET","path":"/api/v1/health","status":200,"duration_ms":1.4}
```

Everything goes through one logger per side:

- **API:** `backend/app/core/logging.py`. Use `get_logger(__name__)`; `extra={...}` fields become
  top-level keys. `APP_LOG_FORMAT=json|text`, `APP_LOG_LEVEL`.
- **UI:** `frontend/src/lib/logger.ts`. Use `createLogger("name").info("msg", { fields })` in server or
  client code. In the browser, entries are batched to `POST /api/log` and written by the UI server.
  `LOG_FORMAT=json|text`, `LOG_LEVEL`.
- **Launcher:** `JsonlLog` in `launcher/launch.py` writes the files. JSON lines pass through; any other
  output (Next.js banner, a crash traceback, npm) is wrapped into a record, so every line parses.

`./dev.sh` keeps readable text logs in the terminal (`*_LOG_FORMAT=text`).

**Sharing:** `make package` (or `uv run --project backend python launcher/launch.py package`) writes
`dist/Trend-<date>.zip` with the code and the prepared market data (`backend/data/*.parquet`, ~14 MB).
Your friends unzip it and double-click the start file.

- macOS may block a downloaded `.command` ("cannot verify the developer"): right-click → **Open** once,
  or run `xattr -dr com.apple.quarantine <unzipped folder>`.
- Windows SmartScreen may warn about the `.bat`: **More info → Run anyway**.
- Options: `--rebuild` forces a fresh frontend build, `--no-browser`, `--api-port`, `--web-port`.

## Data

The app reads `backend/data/nifty_1m_*.parquet`. Without data it still starts and shows how to add some.
The dataset format and steps are in [backend/data/raw/README.md](backend/data/raw/README.md).

### Keeping data up to date

The **Data** page (http://localhost:3000/data) keeps the source CSV (`backend/data/raw/NIFTY 50_minute.csv`,
the largest CSV there) current:

- **Pull latest data** fetches 1-minute bars from Yahoo Finance from the last bar to now and appends them.
  During market hours it adds the minutes closed so far. The replay sees the new days at once.
- **Daily auto-update**: while the API runs it pulls every weekday at 15:45 IST, and once at startup if the
  file is behind. `APP_AUTO_SYNC=false` turns it off, `APP_AUTO_SYNC_TIME=HH:MM` moves it (`backend/.env`).
- **Pull a date range** re-fetches chosen days; **Upload a CSV** merges any 1-minute export, for example
  to fill days Yahoo no longer has (it keeps only ~30 days). Existing rows are never changed; a merge
  that inserts rows mid-file rewrites it and keeps the previous version as `<name>.csv.bak`.
- **Start Trend** (macOS and Windows) pulls missing data before starting (`--no-sync` skips it).
- Without the app: `./dev.sh sync` (or schedule it with cron / Task Scheduler).
- Yahoo's minute bars freeze from about 15:15 IST and then jump to the official close; those bars are
  dropped, so Yahoo days end at their last real minute (about 15:14) instead of 15:29.

The API is `GET /api/v1/data/status`, `POST /api/v1/data/refresh` (`{"start","end"}` optional) and
`POST /api/v1/data/upload` (CSV body). The last result is kept in `backend/data/sync_state.json`.

## Strategy

- Engine: `backend/app/ml/strategy.py` (grid entries, rule sets) and `backend/app/ml/zones.py`
  (3rd resistance/support).
- Rule book text: `backend/app/ml/rulebook.py`, shown at `/rules`. Every rule has an ID the replay
  uses to explain trades and skipped signals.
- Rule sets `v1`, `v2`, `v3` replay old and new rules on the same data; the replay page compares them.
- API under `/api/v1/strategy`: `days`, `days/{date}?ruleset=`, `months/{yyyy-mm}?ruleset=`, `rules`.
