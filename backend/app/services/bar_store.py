"""In-memory store of 1-minute bars, loaded once at startup from data/*.parquet."""

from datetime import date
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

from app.core.logging import get_logger
from app.ml.strategy import DEFAULT_RULESET, OPENING_WATCH, RULESETS, TARGET_TOLERANCE, DayResult, run_day
from app.services.tradingview import load_tv

logger = get_logger(__name__)

PATTERN = "nifty_1m_*.parquet"


class BarStore:
    def __init__(self, bars: pd.DataFrame) -> None:
        bars = bars[~bars.index.duplicated(keep="last")].sort_index()
        self._bars = bars
        idx = pd.DatetimeIndex(bars.index)
        day_keys = idx.normalize()
        # day -> (start, stop) row positions, so a day lookup is a slice, not a scan
        starts = (
            np.flatnonzero(np.r_[True, day_keys[1:] != day_keys[:-1]]) if len(bars) else np.array([], int)
        )
        stops = np.r_[starts[1:], len(bars)][: len(starts)]
        self._days: list[date] = [day_keys[int(s)].date() for s in starts]
        self._slices = {d: (int(a), int(b)) for d, a, b in zip(self._days, starts, stops, strict=True)}
        self._result = lru_cache(maxsize=8192)(self._compute)

    @classmethod
    def from_dir(cls, data_dir: Path) -> "BarStore":
        files = sorted(data_dir.glob(PATTERN))
        tv = load_tv(data_dir)  # TradingView candles from the extension: loaded last, so they win
        if not files and tv.empty:
            logger.warning("No bar files matching %s in %s", PATTERN, data_dir)
            empty = pd.DataFrame(columns=["open", "high", "low", "close"], index=pd.DatetimeIndex([]))
            return cls(empty.astype("float64"))
        bars = pd.concat([*(pd.read_parquet(f) for f in files), tv])
        store = cls(bars)
        logger.info(
            "Loaded %s bars, %s days from %s files and %s TradingView candles",
            f"{len(bars):,}",
            len(store.days),
            len(files),
            f"{len(tv):,}",
            extra={"bars": len(bars), "days": len(store.days), "files": len(files), "tradingview": len(tv)},
        )
        return store

    @property
    def frame(self) -> pd.DataFrame:
        """Every bar, sorted by time (read-only: do not modify)."""
        return self._bars

    @property
    def days(self) -> list[date]:
        return self._days

    def has(self, d: date) -> bool:
        return d in self._slices

    def bars(self, d: date) -> pd.DataFrame:
        a, b = self._slices[d]
        return self._bars.iloc[a:b]

    def neighbours(self, d: date) -> tuple[date | None, date | None]:
        i = self._days.index(d)
        prev = self._days[i - 1] if i > 0 else None
        nxt = self._days[i + 1] if i + 1 < len(self._days) else None
        return prev, nxt

    def result(
        self,
        d: date,
        ruleset: str = DEFAULT_RULESET,
        tolerance: bool = True,
        near_miss: float = TARGET_TOLERANCE,
        watch: int = OPENING_WATCH,
        fvg: bool = False,
        fail_wait: bool = False,
        trend: bool = False,
        entry_min: float | None = None,
        entry_max: float | None = None,
        max_trades: int = 0,
        confirm: str = "off",
        rearm: bool = False,
        quick_exit: bool = False,
        close_exit: bool = False,
        limit_fill: bool = False,
        close_book: bool = False,
        zone_close: bool = False,
        wick_stop: bool = False,
        max_loss: float = 0.0,
    ) -> DayResult | None:
        # X5 off ignores the distance, so share one cache entry for every off request
        return self._result(
            d,
            ruleset,
            tolerance,
            float(near_miss) if tolerance else 0.0,
            int(watch),
            bool(fvg),
            bool(fail_wait),
            bool(trend),
            None if entry_min is None else float(entry_min),
            None if entry_max is None else float(entry_max),
            int(max_trades),
            str(confirm),
            bool(rearm),
            bool(quick_exit),
            bool(close_exit),
            bool(limit_fill),
            bool(close_book),
            bool(zone_close),
            bool(wick_stop),
            float(max_loss),
        )

    def _compute(
        self,
        d: date,
        ruleset: str,
        tolerance: bool,
        near_miss: float,
        watch: int,
        fvg: bool,
        fail_wait: bool,
        trend: bool,
        entry_min: float | None,
        entry_max: float | None,
        max_trades: int,
        confirm: str,
        rearm: bool,
        quick_exit: bool,
        close_exit: bool,
        limit_fill: bool,
        close_book: bool,
        zone_close: bool,
        wick_stop: bool,
        max_loss: float,
    ) -> DayResult | None:
        return run_day(
            self.bars(d),
            RULESETS[ruleset],
            tolerance,
            near_miss,
            watch,
            fvg,
            fail_wait,
            trend,
            entry_min,
            entry_max,
            max_trades,
            confirm,
            rearm,
            quick_exit,
            close_exit,
            limit_fill,
            close_book,
            zone_close,
            wick_stop,
            max_loss,
        )
