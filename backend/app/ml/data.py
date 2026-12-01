"""OHLC bar loading.

The raw minute CSV is ~55 MB; it is converted once to Parquet (columnar, typed, compressed)
so every later load is a fast, typed read instead of a CSV parse.
"""

import re
from pathlib import Path
from typing import BinaryIO

import pandas as pd

OHLC = ["open", "high", "low", "close"]


def slug(name: str) -> str:
    """File stem -> the `<name>` in data/nifty_1m_<name>.parquet."""
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


def load_csv(path: Path | BinaryIO) -> pd.DataFrame:
    df = pd.read_csv(path, engine="pyarrow")
    df.columns = [c.strip().lower() for c in df.columns]
    date_col = next((c for c in ("date", "datetime", "timestamp", "time") if c in df.columns), df.columns[0])
    df[date_col] = pd.to_datetime(df[date_col], errors="coerce")
    df = df.dropna(subset=[date_col]).sort_values(date_col).drop_duplicates(date_col)
    df = df.rename(columns={date_col: "dt"}).set_index("dt")
    return df[OHLC].astype("float64")


def load_bars(csv_path: Path, cache_dir: Path) -> pd.DataFrame:
    """Load bars, using a Parquet cache next to the data that is rebuilt when the CSV changes."""
    cache = cache_dir / f"{csv_path.stem}.parquet"
    if cache.exists() and cache.stat().st_mtime >= csv_path.stat().st_mtime:
        return pd.read_parquet(cache)
    df = load_csv(csv_path)
    cache_dir.mkdir(parents=True, exist_ok=True)
    df.to_parquet(cache, compression="zstd")
    return df
