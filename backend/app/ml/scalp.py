"""Late range-breakout scalp: a separate strategy that runs next to the grid, with its own rules.

It uses none of the grid (no starting line, no 50-point levels, no E1 trigger) and keeps its own book:
one scalp at a time, whatever the grid is doing. The only link is the guard (SC5), which keeps the two
from betting against each other.

SC1 Opening range: the high and low of the first `range_minutes` candles (09:15-09:29 by default).
SC2 Late breakout: from `start` minutes after the open (60, so 10:15, by default), the first candle that
    closes above the range high is an UP scalp, the first that closes below the range low a DOWN scalp.
    Each side trades at most once a day; a break before `start` uses that side up, so it isn't taken late.
SC3 Bracket: entry at the breakout close; exit at the first touch of entry ± `take_profit` (a limit order)
    or entry ∓ `stop` (a stop order), from the next candle on. A candle touching both counts as a stop.
SC4 End of day: a scalp still open at the last candle is closed at its close. No entries from `cutoff`.
SC5 Guard against the grid: "flat" (default) takes no scalp while a grid trade is open; "same" only
    scalps in the open grid trade's direction; "none" ignores the grid.
"""

from dataclasses import dataclass
from enum import StrEnum

import numpy as np
import numpy.typing as npt
import pandas as pd

from app.ml.strategy import Side, Trade


class Guard(StrEnum):
    NONE = "none"
    SAME = "same"
    FLAT = "flat"


class ScalpOutcome(StrEnum):
    TARGET = "target"
    STOP = "stop"
    EOD = "eod"


@dataclass(frozen=True, slots=True)
class ScalpConfig:
    take_profit: float = 15.0  # SC3
    stop: float = 15.0
    range_minutes: int = 15  # SC1
    start: int = 60  # SC2: minutes after the open before a breakout can trade
    cutoff: str = "15:30"  # SC4: no entries from this time (HH:MM)
    guard: Guard = Guard.FLAT  # SC5

    @property
    def key(self) -> str:
        return (
            f"scalp|tp={self.take_profit:g}|sl={self.stop:g}|range={self.range_minutes}|start={self.start}"
            f"|cut={self.cutoff}|guard={self.guard.value}"
        )


@dataclass(frozen=True, slots=True)
class ScalpTrade:
    side: Side
    entry_time: pd.Timestamp
    entry_price: float
    exit_time: pd.Timestamp
    exit_price: float
    outcome: ScalpOutcome

    @property
    def points(self) -> float:
        sign = 1.0 if self.side is Side.UP else -1.0
        return round(sign * (self.exit_price - self.entry_price), 2)


@dataclass(frozen=True, slots=True)
class OpeningRange:
    top: float
    bottom: float
    start: pd.Timestamp  # first and last candle of the range
    end: pd.Timestamp


def opening_range(bars: pd.DataFrame, config: ScalpConfig = ScalpConfig()) -> OpeningRange | None:
    """SC1: the range of the first `range_minutes` candles, or None when the session has nothing after it."""
    times = pd.DatetimeIndex(bars.index)
    if len(times) == 0:
        return None
    in_range = times < times[0] + pd.Timedelta(minutes=config.range_minutes)
    if in_range.all():
        return None
    return OpeningRange(
        float(bars["high"].to_numpy()[in_range].max()),
        float(bars["low"].to_numpy()[in_range].min()),
        times[0],
        times[in_range][-1],
    )


def grid_sides(bars: pd.DataFrame, grid_trades: list[Trade]) -> npt.NDArray[np.int_]:
    """+1/-1 on the candles where a grid trade is open (its entry candle through its exit candle), else 0."""
    side = np.zeros(len(bars), dtype=int)
    idx = pd.DatetimeIndex(bars.index)
    for t in grid_trades:
        a, b = idx.searchsorted(t.entry_time), idx.searchsorted(t.exit_time)
        side[a : b + 1] = 1 if t.side is Side.UP else -1
    return side


def run_scalp_day(
    bars: pd.DataFrame, config: ScalpConfig = ScalpConfig(), grid_trades: list[Trade] | None = None
) -> list[ScalpTrade]:
    """Scalps for one session of 1-minute OHLC bars (DatetimeIndex, sorted)."""
    c_ = config
    n = len(bars)
    rng = opening_range(bars, c_)
    if rng is None:
        return []
    top, bottom = rng.top, rng.bottom  # SC1
    times = pd.DatetimeIndex(bars.index)
    h, lo, c = (bars[k].to_numpy(dtype=float) for k in ("high", "low", "close"))
    t0 = times[0]
    in_range = times < t0 + pd.Timedelta(minutes=c_.range_minutes)
    start = t0 + pd.Timedelta(minutes=c_.start)
    hh, mm = (int(x) for x in c_.cutoff.split(":"))
    cutoff = t0.normalize() + pd.Timedelta(hours=hh, minutes=mm)
    grid = grid_sides(bars, grid_trades or []) if c_.guard is not Guard.NONE else np.zeros(n, dtype=int)

    trades: list[ScalpTrade] = []
    used = {Side.UP: False, Side.DOWN: False}
    busy_until = -1
    for i in map(int, np.flatnonzero(~in_range)):
        side = Side.UP if c[i] > top else Side.DOWN if c[i] < bottom else None
        if side is None or used[side]:
            continue
        used[side] = True  # SC2: only the first break of each side counts, taken or not
        if times[i] < start or times[i] >= cutoff or i <= busy_until:
            continue
        g = grid[i]
        if g and (c_.guard is Guard.FLAT or (1 if side is Side.UP else -1) != g):  # SC5
            continue
        entry = float(c[i])
        up = side is Side.UP
        tp = entry + c_.take_profit if up else entry - c_.take_profit
        sl = entry - c_.stop if up else entry + c_.stop
        fh, fl = h[i + 1 :], lo[i + 1 :]
        win = fh >= tp if up else fl <= tp
        loss = fl <= sl if up else fh >= sl
        hit = win | loss
        if hit.any():  # SC3 (a candle touching both is a stop)
            j = i + 1 + int(hit.argmax())
            stopped = bool(loss[j - i - 1])
            px, outcome = (sl, ScalpOutcome.STOP) if stopped else (tp, ScalpOutcome.TARGET)
        else:  # SC4
            j, px, outcome = n - 1, float(c[-1]), ScalpOutcome.EOD
        trades.append(ScalpTrade(side, times[i], entry, times[j], px, outcome))
        busy_until = j
    return trades
