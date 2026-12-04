"""Level Break strategy: touch a level, break its range, let the next candle in the corridor pick the side.

Same day setup and grid as the Working Strategy (`app.ml.working`: S1-S3 starting line, L1 levels every
`grid` points, L2 a `band`-point range around each). Only entries and exits differ.

B1  Touch: a candle's range reaches a level (low <= level <= high). That level is now watched. A later
    touch of another level moves the watch there.
B2  Break: the first candle AFTER the touch that closes past the level's range (close >= level + band, or
    <= level - band). With `body_cross` (default) its body must cross that range line: it opened on the
    level's side of it. A first close past the range that does not cross with its body drops the watch.
B3  Corridor: the candle right after the break must open AND close between the broken range and the next
    level's range (up break: level + band .. level + grid - band; down break mirrored). Anything else
    drops the watch. A doji drops it too.
B4  Side (`direction`): "color" (default) is that candle's color, green -> buy (UP), red -> sell (DOWN).
    "fade" always bets back toward the broken level; "break" always bets on the break's way. Entry at
    the corridor candle's close.
B5  One trade at a time; no entries in the first `watch` minutes, none from 15:00 on (`cutoff`).
T1  Target (`target`):
      "level": the grid level on that side of the corridor (UP: the upper level, DOWN: the lower one).
      "edge":  the near edge of that level's range (UP: upper level - band, DOWN: lower level + band).
      a number: that many points from the entry.
    A win as soon as a high (buy) or low (sell) reaches it; the exit is at the target.
T2  Time exit (`after`, 5 by default, 0 = off): from the `after`-th candle after the entry on, the first
    close behind the entry price (a buy closing below it, a sell above it) exits at that close.
T3  Stop loss (`stop`, points, 0 = off): a resting stop `stop` points from the entry; a wick reaching it
    exits there (at the open if the candle gapped past it).
T4  Range stop (`range_stop`, off by default): a close back inside the range the trade moved away from
    exits at that close (UP: close <= the corridor's lower line, DOWN: close >= its upper line).
T5  A candle that reaches both the target and a stop counts as a stop (1-minute candles can't tell
    which came first). A trade still open at the last candle closes at its close.
"""

from dataclasses import dataclass
from math import floor

import numpy as np
import pandas as pd

from app.ml.working import CUTOFF, MAX_GRID, MAX_WATCH, MIN_GRID, SIDES, Side

GRID = 50.0
BAND = 15.0
TARGETS = ("level", "edge")  # T1, or a number of points
DIRECTIONS = ("color", "fade", "break")  # B4
MAX_AFTER = 60  # T2, candles
MAX_STOP = 100.0  # T3, points
MAX_TARGET_PTS = 100.0  # T1, points


@dataclass(frozen=True, slots=True)
class Params:
    grid: float = GRID
    band: float = BAND
    watch: int = 30  # B5: minutes after 09:15 with no entries
    cutoff: bool = True  # B5: no entries from 15:00
    body_cross: bool = True  # B2
    same_candle: bool = False  # B2: the touching candle may itself be the break
    target: str | float = "level"  # T1
    after: int = 5  # T2 (0 = off)
    stop: float = 0.0  # T3 (0 = off)
    range_stop: bool = False  # T4
    side: str = "both"  # "both", "up", "down"
    with_break: str = "any"  # "any"; "with": only trades the break's way; "against": only back to the level
    direction: str = "color"  # B4: "color" (the corridor candle's), "fade" (back to the level), "break"

    def check(self) -> None:
        if not MIN_GRID <= self.grid <= MAX_GRID:
            raise ValueError(f"Level gap must be between {MIN_GRID:g} and {MAX_GRID:g} points")
        if not 0 < self.band < self.grid / 2:
            raise ValueError(f"Range must be above 0 and under half the level gap ({self.grid / 2:g} points)")
        if not 0 <= self.watch <= MAX_WATCH:
            raise ValueError(f"Opening watch must be between 0 and {MAX_WATCH} minutes")
        if isinstance(self.target, str):
            if self.target not in TARGETS:
                raise ValueError(f"Target must be one of {', '.join(TARGETS)} or a number of points")
        elif not 0 < self.target <= MAX_TARGET_PTS:
            raise ValueError(f"A target in points must be above 0 and at most {MAX_TARGET_PTS:g}")
        if not 0 <= self.after <= MAX_AFTER:
            raise ValueError(f"Time exit must be between 0 and {MAX_AFTER} candles")
        if not 0 <= self.stop <= MAX_STOP:
            raise ValueError(f"Stop loss must be between 0 and {MAX_STOP:g} points")
        if self.side not in SIDES:
            raise ValueError(f"Side must be one of: {', '.join(SIDES)}")
        if self.direction not in DIRECTIONS:
            raise ValueError(f"Direction must be one of: {', '.join(DIRECTIONS)}")


@dataclass(frozen=True, slots=True)
class Entry:
    i: int  # the corridor candle (entry at its close)
    side: Side
    level: float  # the broken level
    up_break: bool  # the break was upward
    lower: float  # corridor's lower line
    upper: float  # corridor's upper line
    level_lo: float  # grid level below the corridor
    level_hi: float  # grid level above the corridor


@dataclass(frozen=True, slots=True)
class Trade:
    side: Side
    level: float
    entry_i: int
    entry_time: pd.Timestamp
    entry_price: float
    target: float
    exit_i: int
    exit_time: pd.Timestamp
    exit_price: float
    exit_rule: str  # "T1" target, "T2" time exit, "T3" stop, "T4" range stop, "EOD"
    with_break: bool  # traded the same way as the break

    @property
    def points(self) -> float:
        d = self.exit_price - self.entry_price
        return round(d if self.side is Side.UP else -d, 2)


def entries(
    o: np.ndarray, h: np.ndarray, lo: np.ndarray, c: np.ndarray, anchor: float, p: Params
) -> list[Entry]:
    """B1-B4 over one session: every corridor candle that qualifies (ignores open trades and the clock)."""
    g, b = p.grid, p.band
    out: list[Entry] = []
    n = len(c)

    def broke(i: int, lv: float) -> bool | None:
        """B2: did candle i close past level lv's range? Records the entry (B3/B4) when it qualifies."""
        up = c[i] >= lv + b
        if not (up or c[i] <= lv - b):
            return None
        crossed = (o[i] < lv + b) if up else (o[i] > lv - b)
        j = i + 1
        if (crossed or not p.body_cross) and j < n:
            lower, upper = (lv + b, lv + g - b) if up else (lv - g + b, lv - b)
            if lower <= o[j] <= upper and lower <= c[j] <= upper and c[j] != o[j]:
                if p.direction == "fade":
                    side = Side.DOWN if up else Side.UP
                elif p.direction == "break":
                    side = Side.UP if up else Side.DOWN
                else:
                    side = Side.UP if c[j] > o[j] else Side.DOWN
                lv_lo, lv_hi = (lv, lv + g) if up else (lv - g, lv)
                out.append(Entry(j, side, lv, up, lower, upper, lv_lo, lv_hi))
        return True

    watched: float | None = None
    for i in range(2, n):
        if watched is not None and broke(i, watched):
            watched = None
            continue
        # B1: levels this candle's range reaches; watch the one nearest its close
        k_lo = int(np.ceil((lo[i] - anchor) / g))
        k_hi = floor((h[i] - anchor) / g)
        if k_lo <= k_hi:
            k = min(range(k_lo, k_hi + 1), key=lambda k: abs(anchor + k * g - c[i]))
            watched = anchor + k * g
            if p.same_candle and broke(i, watched):
                watched = None
    return out


def _target(e: Entry, entry_px: float, p: Params) -> float:
    up = e.side is Side.UP
    if p.target == "level":
        return e.level_hi if up else e.level_lo
    if p.target == "edge":
        return e.level_hi - p.band if up else e.level_lo + p.band
    pts = float(p.target)
    return entry_px + pts if up else entry_px - pts


def exit_of(
    o: np.ndarray, h: np.ndarray, lo: np.ndarray, c: np.ndarray, e: Entry, p: Params
) -> tuple[int, float, str, float]:
    """T1-T5 for one entry: (exit candle, exit price, rule, target)."""
    j = e.i
    px = c[j]
    up = e.side is Side.UP
    tgt = _target(e, px, p)
    hard = (px - p.stop if up else px + p.stop) if p.stop else None
    n = len(c)
    for i in range(j + 1, n):
        if hard is not None and (lo[i] <= hard if up else h[i] >= hard):
            return i, (min(hard, o[i]) if up else max(hard, o[i])), "T3", tgt
        if h[i] >= tgt if up else lo[i] <= tgt:
            return i, tgt, "T1", tgt
        if p.range_stop and (c[i] <= e.lower if up else c[i] >= e.upper):
            return i, c[i], "T4", tgt
        if p.after and i - j >= p.after and (c[i] < px if up else c[i] > px):
            return i, c[i], "T2", tgt
    return n - 1, c[n - 1], "EOD", tgt


@dataclass(frozen=True, slots=True)
class Skip:
    """A corridor candle (B3/B4) that was not traded, and why."""

    side: Side
    level: float
    time: pd.Timestamp
    price: float
    rule: str
    reason: str


def run(bars: pd.DataFrame, anchor: float, p: Params, skips: list[Skip] | None = None) -> list[Trade]:
    """B1-B5 and T1-T5 over one session's bars. Pass `skips` to collect the signals that were not traded."""
    o = bars["open"].to_numpy(float)
    h = bars["high"].to_numpy(float)
    lo = bars["low"].to_numpy(float)
    c = bars["close"].to_numpy(float)
    times = pd.DatetimeIndex(bars.index)
    if len(c) < 3:
        return []
    start = times[0]
    trades: list[Trade] = []
    free_from = -1  # B5: the candle of the last exit; nothing is entered up to it

    def skip(e: Entry, rule: str, reason: str) -> None:
        if skips is not None:
            skips.append(Skip(e.side, e.level, times[e.i], float(c[e.i]), rule, reason))

    for e in entries(o, h, lo, c, anchor, p):
        t = times[e.i]
        same_way = (e.side is Side.UP) == e.up_break
        if e.i <= free_from:
            skip(e, "B5", "a trade was open (or closed on this candle)")
        elif (t - start).total_seconds() / 60 < p.watch:
            skip(e, "B5", f"inside the {p.watch}-minute opening watch")
        elif p.cutoff and t.hour * 60 + t.minute >= CUTOFF:
            skip(e, "B5", "at or after the 15:00 entry cutoff")
        elif p.side != "both" and e.side.value != p.side:
            skip(e, "B5", f"only {'buys' if p.side == 'up' else 'sells'} are taken")
        elif (p.with_break == "with" and not same_way) or (p.with_break == "against" and same_way):
            skip(e, "B4", "against the chosen direction filter")
        elif e.i >= len(c) - 1:
            skip(e, "B5", "no candle after it")
        elif (_target(e, c[e.i], p) - c[e.i]) * (1 if e.side is Side.UP else -1) <= 0:
            skip(e, "T1", "the close is already at the target")
        else:
            xi, xpx, rule, tgt = exit_of(o, h, lo, c, e, p)
            trades.append(
                Trade(e.side, e.level, e.i, t, float(c[e.i]), tgt, xi, times[xi], float(xpx), rule, same_way)
            )
            free_from = xi
    return trades
