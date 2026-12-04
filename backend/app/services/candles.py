"""Candles at any timeframe, built from the 1-minute history, and the 5-minute stores the strategy runs on.

Intraday candles are counted from the 09:15 open, the way NSE charts draw them: a 5-minute chart has
09:15, 09:20, …; an hourly one 09:15, 10:15, …, 15:15 (a short last hour). Day, week and month candles
are stamped with their first trading day.

Three sets of candles feed the Working Strategy and the chart (`CANDLES`):

- `1m`       the 1-minute history (the BarStore the API already loads)
- `5m`       that history rolled up to 5 minutes, with the 5-minute candles sent from Investing.com
             put over it (theirs win for the same 5 minutes)
- `5m-sent`  only the candles sent from Investing.com
"""

import threading
from dataclasses import dataclass
from typing import Literal

import numpy as np
import pandas as pd

from app.services.bar_store import BarStore

OPEN_OFFSET = pd.Timedelta(hours=9, minutes=15)
Candles = Literal["1m", "5m", "5m-sent"]
CANDLES: tuple[str, ...] = ("1m", "5m", "5m-sent")


@dataclass(frozen=True, slots=True)
class Timeframe:
    id: str
    label: str
    minutes: int  # 0 for day / week / month
    rule: str = ""  # pandas period for day / week / month


TIMEFRAMES: dict[str, Timeframe] = {
    t.id: t
    for t in (
        Timeframe("1m", "1 minute", 1),
        Timeframe("3m", "3 minutes", 3),
        Timeframe("5m", "5 minutes", 5),
        Timeframe("10m", "10 minutes", 10),
        Timeframe("15m", "15 minutes", 15),
        Timeframe("30m", "30 minutes", 30),
        Timeframe("1h", "1 hour", 60),
        Timeframe("2h", "2 hours", 120),
        Timeframe("1D", "1 day", 0, "D"),
        Timeframe("1W", "1 week", 0, "W"),
        Timeframe("1M", "1 month", 0, "M"),
    )
}


def _agg(df: pd.DataFrame, keys: np.ndarray | pd.Index) -> pd.DataFrame:
    spec: dict[str, str] = {"open": "first", "high": "max", "low": "min", "close": "last"}
    if "volume" in df.columns:
        spec["volume"] = "sum"
    out = df.groupby(keys, sort=True).agg(spec)
    out.index = pd.DatetimeIndex(out.index, name="dt")
    return out


def resample(bars: pd.DataFrame, tf: str) -> pd.DataFrame:
    """1-minute (or finer) session bars -> candles of timeframe `tf` (a key of TIMEFRAMES)."""
    t = TIMEFRAMES[tf]
    if bars.empty:
        return bars
    idx = pd.DatetimeIndex(bars.index)
    day = idx.normalize()
    if t.minutes:
        if t.minutes == 1:
            return bars
        step = pd.Timedelta(minutes=t.minutes)
        since_open = idx - day - OPEN_OFFSET
        keys = day + OPEN_OFFSET + (since_open // step) * step
        return _agg(bars, keys.to_numpy())
    if t.rule == "D":
        keys = day
    elif t.rule == "W":
        keys = day - pd.to_timedelta(idx.day_of_week, unit="D")  # Monday of the week
    else:
        keys = day - pd.to_timedelta(idx.day - 1, unit="D")  # 1st of the month
    out = _agg(bars, keys.to_numpy())
    # stamp each candle with its first trading day, not a weekend or a holiday
    first = pd.Series(day, index=keys).groupby(level=0).min()
    out.index = pd.DatetimeIndex(first.reindex(out.index).to_numpy(), name="dt")
    return out


def overlay(base: pd.DataFrame, top: pd.DataFrame) -> pd.DataFrame:
    """`base` with `top`'s candles put over it (top wins for the same time)."""
    if top.empty:
        return base
    if base.empty:
        return top
    out = pd.concat([base, top])
    out = out[~out.index.duplicated(keep="last")].sort_index()
    if "volume" in out.columns:
        out["volume"] = out["volume"].fillna(0.0)
    return out


class CandleStores:
    """The 5-minute stores built from a 1-minute store and the sent candles, rebuilt when either changes."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cache: dict[tuple[int, int, str], BarStore] = {}
        self._frames: dict[tuple[int, str], pd.DataFrame] = {}

    def frame(self, store: BarStore, tf: str) -> pd.DataFrame:
        """The whole 1-minute history of `store` at timeframe `tf` (cached per store)."""
        key = (id(store), tf)
        with self._lock:
            hit = self._frames.get(key)
        if hit is not None:
            return hit
        out = resample(store.frame, tf)
        with self._lock:
            # drop frames of an older store (the Data page reloaded the bars)
            for k in [k for k in self._frames if k[0] != id(store)]:
                del self._frames[k]
            self._frames[key] = out
        return out

    def store(self, base: BarStore, sent: pd.DataFrame, version: int, candles: str) -> BarStore:
        if candles == "1m":
            return base
        key = (id(base), version, candles)
        with self._lock:
            hit = self._cache.get(key)
        if hit is not None:
            return hit
        frame = sent if candles == "5m-sent" else overlay(self.frame(base, "5m"), sent)
        built = BarStore(frame.astype("float64"))
        with self._lock:
            for k in [k for k in self._cache if k[2] == candles]:
                del self._cache[k]
            self._cache[key] = built
        return built
