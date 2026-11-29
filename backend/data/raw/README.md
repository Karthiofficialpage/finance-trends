# Raw market data (placeholder)

Drop 1-minute OHLC CSV files here. They are git-ignored; only this README and the example file are committed.

Expected format (same as the historical NIFTY 50 file, see `nifty_50_minute.example.csv`):

```
date,open,high,low,close,volume
2015-01-09 09:15:00,8285.45,8295.9,8285.45,8292.1,0
```

- `date` is IST wall-clock time, one row per minute, 09:15–15:29.
- `volume` is optional and ignored.

The historical dataset used so far is `NIFTY 50_minute.csv` (Jan 2015 → May 2026). Copy it here:

```bash
cp ".project-docs/old/NIFTY 50_minute.csv" backend/data/raw/
```

Then `./dev.sh data` (or plain `./dev.sh`) converts every CSV here into
`backend/data/nifty_1m_<name>.parquet`, which the API loads at startup. A CSV is only
re-converted when it changes. Recent days can be added from Yahoo Finance with
`./dev.sh fetch 2026-11-01 2026-11-28` (Yahoo keeps ~30 days of 1-minute bars).
