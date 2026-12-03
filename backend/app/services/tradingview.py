"""1-minute NIFTY 50 candles sent by the Chrome extension from the user's TradingView chart.

Yahoo's minute bars differ a little from TradingView's NSE feed (the 09:15 candle most of all, and
Yahoo stops at ~15:15), so the strategy gave different results on the site and on the chart. The
extension posts a day's closed session candles when the user clicks "Send this day to the Trend app"
in its popup; they are kept in their own small CSV
(data/tradingview/nifty_1m.csv) and win over Yahoo's bars for the same minute, in the replay
(BarStore.from_dir) and on the Live page (`overlay`).

- Only closed session minutes (09:15-15:29 IST) are kept; a later post of the same minute replaces it.
- The store (and the lab built on it) is rebuilt once a changed day is over; a day sent while it is
  still trading shows on the Live page right away and in the replay after 15:29.
"""

import shutil
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from app.core.logging import get_logger
from app.ml.data import OHLC, load_csv
from app.services.data_sync import CSV_HEADER, SESSION_LAST, clean_bars, now_ist

logger = get_logger(__name__)

TV_DIR = "tradingview"
TV_FILE = "nifty_1m.csv"
IST_OFFSET = 19_800  # TradingView bar times are Unix seconds (UTC); the CSV keeps naive IST
SYMBOLS = {"NIFTY", "NIFTY50", "NIFTY 50"}  # TradingView's NSE:NIFTY index (not futures like NIFTY1!)
MAX_BARS = 20_000  # per post


def tv_path(data_dir: Path) -> Path:
    return data_dir / TV_DIR / TV_FILE


def is_nifty(symbol: str) -> bool:
    return symbol.rsplit(":", 1)[-1].strip().upper() in SYMBOLS


def load_tv(data_dir: Path) -> pd.DataFrame:
    path = tv_path(data_dir)
    if not path.exists() or path.stat().st_size <= len(CSV_HEADER):
        return pd.DataFrame(columns=OHLC, index=pd.DatetimeIndex([], name="dt")).astype("float64")
    return load_csv(path)


def to_frame(rows: list[dict[str, float]]) -> pd.DataFrame:
    """Posted bars ({time: Unix s, open, high, low, close}) -> naive IST frame."""
    if not rows:
        return pd.DataFrame(columns=OHLC, index=pd.DatetimeIndex([], name="dt")).astype("float64")
    df = pd.DataFrame(rows)
    idx = pd.to_datetime(df["time"].astype("int64") + IST_OFFSET, unit="s")
    out = df[OHLC].astype("float64").set_axis(pd.DatetimeIndex(idx, name="dt"))
    return out


def day_over(d: date, now: datetime) -> bool:
    return d < now.date() or (d == now.date() and now.time() > SESSION_LAST.replace(second=59))


@dataclass
class IngestResult:
    received: int
    kept: int  # closed session minutes among them
    changed: int  # new or different from what was stored
    days: list[str] = field(default_factory=list)
    rebuilt: bool = False


class TvBars:
    """The TradingView candles on disk and in memory. Thread-safe; one writer at a time."""

    def __init__(
        self, data_dir: Path, on_change: Callable[[], None], now: Callable[[], datetime] = now_ist
    ) -> None:
        self.path = tv_path(data_dir)
        self.on_change = on_change
        self._now = now
        self._lock = threading.Lock()
        self.bars = load_tv(data_dir)
        self.pending: set[date] = set()  # days written but not yet in the BarStore
        self.last_ingest: str | None = None

    def ingest(self, rows: list[dict[str, float]]) -> IngestResult:
        now = self._now()
        new = clean_bars(to_frame(rows), now)
        with self._lock:
            old = self.bars
            common = pd.DatetimeIndex(new.index).intersection(pd.DatetimeIndex(old.index))
            same = pd.Series(False, index=new.index)
            if len(common):
                eq = np.isclose(new.loc[common, OHLC].to_numpy(), old.loc[common, OHLC].to_numpy(), atol=1e-6)
                same.loc[common] = eq.all(axis=1)
            changed = new[~same.to_numpy()]
            result = IngestResult(len(rows), len(new), len(changed))
            if not changed.empty:
                merged = pd.concat([old.drop(index=changed.index, errors="ignore"), changed]).sort_index()
                self._write(merged)
                self.bars = merged
                days = sorted(set(pd.DatetimeIndex(changed.index).date))
                result.days = [d.isoformat() for d in days]
                self.pending.update(days)
            self.last_ingest = now.isoformat(sep=" ", timespec="seconds")
            ready = {d for d in self.pending if day_over(d, now)}
            self.pending -= ready
        if ready:
            self.on_change()  # BarStore.from_dir reads the CSV again
            result.rebuilt = True
        if result.changed:
            logger.info(
                "Stored %s TradingView candles",
                result.changed,
                extra={"days": result.days, "rebuilt": result.rebuilt},
            )
        return result

    def day(self, d: date) -> pd.DataFrame:
        bars = self.bars
        idx = pd.DatetimeIndex(bars.index)
        out: pd.DataFrame = bars[idx.normalize() == pd.Timestamp(d)]
        return out

    def overlay(self, closed: pd.DataFrame) -> pd.DataFrame:
        """Yahoo's closed bars for one session with TradingView's candles of that day put over them."""
        if closed.empty:
            return closed
        tv = self.day(pd.DatetimeIndex(closed.index)[-1].date())
        if tv.empty:
            return closed
        out: pd.DataFrame = pd.concat([closed[OHLC], tv[OHLC]])
        out = out[~out.index.duplicated(keep="last")].sort_index()
        return out

    def status(self) -> dict[str, Any]:
        bars = self.bars
        days = sorted(set(pd.DatetimeIndex(bars.index).date)) if len(bars) else []
        return {
            "rows": len(bars),
            "days": len(days),
            "first_day": days[0].isoformat() if days else None,
            "last_day": days[-1].isoformat() if days else None,
            "last_ingest": self.last_ingest,
        }

    def _write(self, df: pd.DataFrame) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        out = df[OHLC].round(2).copy()
        out["volume"] = 0
        out.index = pd.DatetimeIndex(out.index).strftime("%Y-%m-%d %H:%M:%S")
        tmp = self.path.with_name(f".{self.path.name}.tmp")
        tmp.write_text(CSV_HEADER + out.to_csv(header=False, lineterminator="\n"))
        if self.path.exists():
            shutil.copy2(self.path, self.path.with_name(f"{self.path.name}.bak"))
        tmp.replace(self.path)
