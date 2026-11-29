# Trend

NIFTY 50 trend-prediction workbench. A FastAPI service replays rule-based strategies on 1-minute
candles; a Next.js app shows every trade, skipped signal and resistance/support zone on a chart.

```
backend/              FastAPI + strategy engine (Python 3.13, managed by uv)
frontend/             Next.js (App Router, TypeScript, Tailwind, shadcn/ui)
backend/data/raw/     drop CSV datasets here (git-ignored; see its README)
.project-docs/old/    legacy script + original dataset (git-ignored, local only)
dev.sh                one script to install and run everything
```

## Quick start

Requirements: [uv](https://docs.astral.sh/uv/) and Node.js ≥ 20.9. uv installs Python 3.13 itself.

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
