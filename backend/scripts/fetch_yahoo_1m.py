"""Download recent 1-minute NIFTY 50 bars from Yahoo Finance into data/ as Parquet.

Yahoo keeps ~30 days of 1-minute history and serves at most ~8 days per request.
Usage: uv run --extra live python scripts/fetch_yahoo_1m.py 2026-11-01 2026-11-28
"""

import sys
from pathlib import Path

import pandas as pd
import yfinance as yf

SYMBOL = "^NSEI"
OUT = Path(__file__).resolve().parents[1] / "data"


def fetch(start: str, end: str) -> pd.DataFrame:
    parts = []
    s = pd.Timestamp(start)
    e = pd.Timestamp(end) + pd.Timedelta(days=1)
    while s < e:
        chunk_end = min(s + pd.Timedelta(days=7), e)
        raw = yf.Ticker(SYMBOL).history(start=s, end=chunk_end, interval="1m", auto_adjust=False)
        if not raw.empty:
            parts.append(raw)
        s = chunk_end
    df = pd.concat(parts)
    df.columns = [c.lower() for c in df.columns]
    df.index = df.index.tz_convert("Asia/Kolkata").tz_localize(None)
    df.index.name = "dt"
    df = df[~df.index.duplicated()].sort_index()
    return df[["open", "high", "low", "close"]].astype("float64")


if __name__ == "__main__":
    start, end = sys.argv[1], sys.argv[2]
    df = fetch(start, end)
    OUT.mkdir(exist_ok=True)
    path = OUT / f"nifty_1m_{start}_{end}.parquet"
    df.to_parquet(path, compression="zstd")
    print(f"{len(df):,} bars, {df.index[0]} -> {df.index[-1]}, saved {path.name}")
    print(df.groupby(df.index.date).size().to_string())
