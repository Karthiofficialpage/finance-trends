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

**Replay with alerts:** on `/strategy`, press **Replay with alerts** to play any day candle by candle
(1× to 30×, step, scrub). The chart, trade list and skips show only what was known at that minute, and
the same alerts as the extension fire as each candle closes: a **BUY / SELL** card for every entry
(price, target, stop, reward : risk) and exit (result, today's total), a chime and, if you allow them,
desktop notifications. Start line, zone and skipped-signal alerts are optional. Keys: Space play/pause, ←/→ step, Esc exit.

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

## Strategy

- Engine: `backend/app/ml/strategy.py` (grid entries, rule sets) and `backend/app/ml/zones.py`
  (3rd resistance/support).
- Rule book text: `backend/app/ml/rulebook.py`, shown at `/rules`. Every rule has an ID the replay
  uses to explain trades and skipped signals.
- Rule sets `v1`, `v2`, `v3` replay old and new rules on the same data; the replay page compares them.
- API under `/api/v1/strategy`: `days`, `days/{date}?ruleset=`, `months/{yyyy-mm}?ruleset=`, `rules`.
