"""5-minute NIFTY 50 candles sent by the Chrome extension from the user's Investing.com chart.

The extension keeps the 5-minute candles the Investing.com chart loads and, when the user clicks
**Send to Trend**, posts them here. Every trading day in a send is saved as its own CSV:

    data/investing/nifty_5m_2026-12-03.csv     date,open,high,low,close,volume (naive IST)

A later send of the same day rewrites that day's file with the merged candles (newer ones win), so
the folder always holds one complete file per day. The Working Strategy and the chart read them as
the `5m-sent` candles, and as the top layer of the `5m` candles (over the 1-minute history rolled up).

- Only closed session candles are kept: 5-minute starts from 09:15 to 15:25 IST, on the 5-minute grid,
  whose 5 minutes are over.
- Investing.com stamps candles in UTC (ISO); the extension converts them to Unix seconds.
"""

import re
import shutil
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from app.core.logging import get_logger
from app.ml.data import OHLC
from app.services.data_sync import CSV_HEADER, now_ist

logger = get_logger(__name__)

SENT_DIR = "investing"
FILE_RE = re.compile(r"^nifty_5m_(\d{4}-\d{2}-\d{2})\.csv$")
IST_OFFSET = 19_800
STEP = pd.Timedelta(minutes=5)
FIRST = 9 * 60 + 15  # 09:15, minutes after midnight
LAST = 15 * 60 + 25  # 15:25, the last 5-minute candle of the session
MAX_BARS = 50_000  # per post
COLUMNS = [*OHLC, "volume"]
# Investing.com's Nifty 50 index: instrument 17940, shown as "Nifty 50" / NSEI
SYMBOLS = {"17940", "NSEI", "NIFTY", "NIFTY50", "NIFTY 50", "^NSEI"}


def is_nifty(symbol: str) -> bool:
    return symbol.rsplit(":", 1)[-1].strip().upper() in SYMBOLS


def _empty() -> pd.DataFrame:
    return pd.DataFrame(columns=COLUMNS, index=pd.DatetimeIndex([], name="dt")).astype("float64")


def _read(path: Path) -> pd.DataFrame:
    df = pd.read_csv(path, parse_dates=["date"]).set_index("date")
    df.index = pd.DatetimeIndex(df.index, name="dt")
    if "volume" not in df.columns:
        df["volume"] = 0.0
    out: pd.DataFrame = df[COLUMNS].astype("float64")
    return out


def to_frame(rows: list[dict[str, float]]) -> pd.DataFrame:
    """Posted candles ({time: Unix s of the candle's start, open, high, low, close, volume}) -> naive IST."""
    if not rows:
        return _empty()
    df = pd.DataFrame(rows)
    if "volume" not in df.columns:
        df["volume"] = 0.0
    idx = pd.to_datetime(df["time"].astype("int64") + IST_OFFSET, unit="s")
    out: pd.DataFrame = df[COLUMNS].astype("float64").fillna({"volume": 0.0})
    out = out.set_axis(pd.DatetimeIndex(idx, name="dt"))
    return out


def clean(df: pd.DataFrame, now: datetime | None) -> pd.DataFrame:
    """Closed session candles on the 5-minute grid, prices to 2 decimals."""
    df = df.dropna(subset=OHLC)
    df = df[~df.index.duplicated(keep="last")].sort_index()
    t = pd.DatetimeIndex(df.index)
    clock = t.hour * 60 + t.minute
    on_grid = ((clock - FIRST) % 5 == 0) & (t.second == 0)
    keep = (clock >= FIRST) & (clock <= LAST) & on_grid & (t.day_of_week < 5)
    if now is not None:
        keep &= t + STEP <= pd.Timestamp(now)
    out = df[keep].copy()
    out[OHLC] = out[OHLC].round(2)
    return out


@dataclass
class SendResult:
    received: int
    kept: int  # closed session candles among them
    changed: int  # new or different from what was stored
    days: list[str] = field(default_factory=list)
    files: list[str] = field(default_factory=list)  # the CSVs written, relative to the data folder


class SentBars:
    """The sent 5-minute candles, on disk (one CSV a day) and in memory. One writer at a time."""

    def __init__(
        self,
        data_dir: Path,
        on_change: Callable[[], None] = lambda: None,
        now: Callable[[], datetime] = now_ist,
    ) -> None:
        self.data_dir = data_dir
        self.dir = data_dir / SENT_DIR
        self.on_change = on_change
        self._now = now
        self._lock = threading.Lock()
        self.version = 0  # bumped on every change, so derived stores know to rebuild
        self.last_send: str | None = None
        self.bars = self._load()

    def _load(self) -> pd.DataFrame:
        files = sorted(p for p in self.dir.glob("nifty_5m_*.csv") if FILE_RE.match(p.name))
        if not files:
            return _empty()
        frames = [_read(p) for p in files]
        df = pd.concat(frames)
        return df[~df.index.duplicated(keep="last")].sort_index()

    def ingest(self, rows: list[dict[str, float]]) -> SendResult:
        now = self._now()
        new = clean(to_frame(rows), now)
        with self._lock:
            old = self.bars
            common = pd.DatetimeIndex(new.index).intersection(pd.DatetimeIndex(old.index))
            same = pd.Series(False, index=new.index)
            if len(common):
                eq = np.isclose(new.loc[common, OHLC].to_numpy(), old.loc[common, OHLC].to_numpy(), atol=1e-6)
                same.loc[common] = eq.all(axis=1)
            changed = new[~same.to_numpy()]
            result = SendResult(len(rows), len(new), len(changed))
            if not changed.empty:
                merged = pd.concat([old.drop(index=changed.index, errors="ignore"), changed]).sort_index()
                days = sorted(set(pd.DatetimeIndex(changed.index).date))
                for d in days:
                    result.files.append(self._write_day(merged, d.isoformat()))
                self.bars = merged
                self.version += 1
                result.days = [d.isoformat() for d in days]
            self.last_send = now.isoformat(sep=" ", timespec="seconds")
        if result.changed:
            logger.info(
                "Stored %s Investing.com 5-minute candles",
                result.changed,
                extra={"days": result.days, "files": len(result.files)},
            )
            self.on_change()
        return result

    def _write_day(self, merged: pd.DataFrame, d: str) -> str:
        idx = pd.DatetimeIndex(merged.index)
        day = merged[idx.normalize() == pd.Timestamp(d)]
        out = day[COLUMNS].copy()
        out[OHLC] = out[OHLC].round(2)
        out["volume"] = out["volume"].round().astype("int64")
        out.index = pd.DatetimeIndex(out.index).strftime("%Y-%m-%d %H:%M:%S")
        path = self.dir / f"nifty_5m_{d}.csv"
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(f".{path.name}.tmp")
        tmp.write_text(CSV_HEADER + out.to_csv(header=False, lineterminator="\n"))
        if path.exists():
            shutil.copy2(path, path.with_name(f"{path.name}.bak"))
        tmp.replace(path)
        return str(path.relative_to(self.data_dir))

    def status(self) -> dict[str, Any]:
        bars = self.bars
        days = sorted(set(pd.DatetimeIndex(bars.index).date)) if len(bars) else []
        return {
            "rows": len(bars),
            "days": len(days),
            "first_day": days[0].isoformat() if days else None,
            "last_day": days[-1].isoformat() if days else None,
            "last_ingest": self.last_send,
            "folder": str(self.dir),
        }
