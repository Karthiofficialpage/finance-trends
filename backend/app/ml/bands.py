"""3rd near-touch inside a 50-point band (rules B1-B3, rule set v4).

B1  Band: price stays strictly between two neighbouring grid levels L and U = L + 50: no wick reaches
    either level. A candle whose range reaches L or U (or leaves the band) resets the count.
B2  Near-touch: a low within NEAR pts above L (support) or a high within NEAR pts below U (resistance).
    Back-to-back candles in that strip are one near-touch; price must pull back more than NEAR pts
    from the level before the next one counts. The first candle of a band is never a near-touch.
B3  3rd near-touch: bet at that candle's close, BUY at support (target U, wrong if a candle closes
    below L) or SELL at resistance (target L, wrong if a candle closes above U). The count starts over.
"""

from dataclasses import dataclass
from enum import StrEnum
from math import floor

GRID = 50.0
NEAR = 10.0  # B2: how close a wick must get to the level to count as a near-touch


class BandSide(StrEnum):
    SUPPORT = "support"
    RESISTANCE = "resistance"


@dataclass(frozen=True, slots=True)
class BandBet:
    side: BandSide
    lower: float  # L
    upper: float  # U


@dataclass(slots=True)
class _Count:
    n: int = 0
    armed: bool = False  # price has pulled back more than NEAR from the level since the last near-touch

    def step(self, near: bool) -> bool:
        """Feed one candle; True on the 3rd near-touch (the count then starts over)."""
        if not near:
            self.armed = True
            return False
        if not self.armed:
            return False
        self.armed = False
        self.n += 1
        if self.n < 3:
            return False
        self.n = 0
        return True


class BandTracker:
    """Feeds candles one by one and keeps the counts of the band price is in."""

    def __init__(self, anchor: float, near: float = NEAR) -> None:
        self.anchor = anchor
        self.near = near
        self.k: int | None = None  # band index: L = anchor + k * GRID
        self.sup = _Count()
        self.res = _Count()

    def step(self, high: float, low: float) -> list[BandBet]:
        k = floor((low - self.anchor) / GRID)
        lower = self.anchor + k * GRID
        upper = lower + GRID
        if not (lower < low and high < upper):  # B1: a wick reached a level
            self.k = None
            return []
        if k != self.k:  # entered a new band: counts start from zero
            self.k, self.sup, self.res = k, _Count(), _Count()
        bets = []
        if self.sup.step(low <= lower + self.near):  # B2/B3
            bets.append(BandBet(BandSide.SUPPORT, lower, upper))
        if self.res.step(high >= upper - self.near):
            bets.append(BandBet(BandSide.RESISTANCE, lower, upper))
        return bets
