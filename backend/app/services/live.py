"""Live session: today's 1-minute NIFTY 50 bars from Yahoo, refetched every few seconds.

The strategy only ever sees closed minutes (as in the replay and the extension); the minute still
forming is returned separately so the chart can draw it like a live TradingView candle.
"""

import threading
import time as clock
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, time

import pandas as pd

from app.core.logging import get_logger
from app.ml.data import OHLC
from app.services.data_sync import IST, SESSION_LAST, SESSION_OPEN, SYMBOL, now_ist, trim_frozen_tail

logger = get_logger(__name__)

CACHE_SECONDS = 5.0  # every open tab polls; Yahoo is asked at most once per this many seconds


@dataclass(frozen=True)
class LiveBars:
    closed: pd.DataFrame  # closed session minutes of the latest session, naive IST index
    forming: pd.Series | None  # the minute still forming (open/high/low/close), None outside the session
    forming_time: datetime | None
    fetched_at: datetime  # naive IST
    market: str  # "pre" (before 09:15), "open", "closed"


def market_state(now: datetime) -> str:
    if now.weekday() >= 5:
        return "closed"
    if now.time() < SESSION_OPEN:
        return "pre"
    if now.time() <= time(SESSION_LAST.hour, SESSION_LAST.minute, 59):
        return "open"
    return "closed"


def fetch_today() -> pd.DataFrame:
    """The latest session's 1-minute bars (today while trading, else the last session), naive IST."""
    import yfinance as yf  # imported lazily: slow to import

    raw = yf.Ticker(SYMBOL).history(period="1d", interval="1m", auto_adjust=False)
    if raw.empty:
        return pd.DataFrame(columns=OHLC, index=pd.DatetimeIndex([], name="dt")).astype("float64")
    raw.columns = [c.lower() for c in raw.columns]
    raw.index = pd.DatetimeIndex(raw.index).tz_convert(IST).tz_localize(None)
    raw.index.name = "dt"
    out: pd.DataFrame = raw[OHLC].astype("float64")
    return out


def split_bars(raw: pd.DataFrame, now: datetime) -> LiveBars:
    """Closed session minutes, and the minute still forming at `now`."""
    df = raw.dropna(subset=OHLC)
    df = df[~df.index.duplicated(keep="last")].sort_index()
    t = pd.DatetimeIndex(df.index)
    df = df[(t.time >= SESSION_OPEN) & (t.time <= SESSION_LAST)].round(2)
    ends = pd.DatetimeIndex(df.index) + pd.Timedelta(minutes=1)
    closed = df[ends <= pd.Timestamp(now)]
    rest = df[ends > pd.Timestamp(now)]
    # Yahoo freezes ^NSEI near 15:15; those flat minutes are not real candles (see trim_frozen_tail)
    closed = trim_frozen_tail(closed) if not closed.empty else closed
    state = market_state(now)
    forming = rest.iloc[-1] if state == "open" and not rest.empty else None
    forming_time = pd.Timestamp(rest.index[-1]).to_pydatetime() if forming is not None else None
    return LiveBars(closed[OHLC], forming, forming_time, now, state)


class LiveFeed:
    """Today's bars from Yahoo, shared by every request and refreshed at most every CACHE_SECONDS."""

    def __init__(
        self,
        fetch: Callable[[], pd.DataFrame] = fetch_today,
        now: Callable[[], datetime] = now_ist,
        ttl: float = CACHE_SECONDS,
    ) -> None:
        self._fetch = fetch
        self._now = now
        self._ttl = ttl
        self._lock = threading.Lock()
        self._raw: pd.DataFrame | None = None
        self._at = 0.0

    def get(self) -> LiveBars:
        with self._lock:
            if self._raw is None or clock.monotonic() - self._at >= self._ttl:
                try:
                    self._raw = self._fetch()
                    self._at = clock.monotonic()
                except Exception:
                    if self._raw is None:
                        raise
                    self._at = clock.monotonic()  # retry after the next interval, not on every request
                    logger.warning("Live fetch from Yahoo failed; serving the previous bars", exc_info=True)
            raw = self._raw
        return split_bars(raw, self._now())
