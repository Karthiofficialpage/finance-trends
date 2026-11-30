"""Resistance / support at the 15-point lines (rules R1-R5, rule set v3).

Resistance (support is the exact mirror, using lows and the -15 lines):
  R1  Occurrence: a candle pushes up (its high is at least the previous candle's high), its high
      goes 0-20 pts past a level's +15 line, and the very next candle closes more than 5 pts below that
      high. The occurrence belongs to that line, which is the "range". The opening combo candles
      (09:15, 09:16) don't count.
  R2  The 1st occurrence is only marked once a 2nd happens on the same line. Between occurrences
      price must have dropped back fully below the line. The zone runs from the line up to the
      highest occurrence high ("keep the highest point").
  R3  While a line has 2 occurrences, entries whose path crosses the zone are skipped: we wait.
  R4  3rd occurrence: price pushes past the line again -> bet the other way at that candle's close
      (DOWN at resistance), wrong if a candle closes above the zone's highest high.
  R5  A candle closing above the zone's highest high breaks it.
"""

from dataclasses import dataclass, field
from enum import StrEnum
from math import ceil, floor

import numpy as np
import numpy.typing as npt

Prices = npt.NDArray[np.float64]

GRID = 50.0
TRIGGER = 15.0
REJECTION = 5.0  # R1: the next candle must close this far beyond the occurrence's extreme
MAX_PIERCE = 20.0  # R1: the extreme may go at most this far past the line to belong to its range
FIRST_CANDLE = 2  # R1: skip the opening combo candles


class ZoneKind(StrEnum):
    RESISTANCE = "resistance"
    SUPPORT = "support"


class ZoneEnd(StrEnum):
    OPEN = "open"  # still active at the end of the day
    THIRD = "third"  # R4 fired
    BROKEN = "broken"  # R5


@dataclass(slots=True)
class Occurrence:
    i: int  # candle index
    price: float  # its high (resistance) or low (support)
    n: int


@dataclass(slots=True)
class Zone:
    kind: ZoneKind
    level: float
    line: float  # the level's +15 (resistance) or -15 (support) line
    occurrences: list[Occurrence] = field(default_factory=list)
    armed: bool = True  # price is back fully on its side of the line since the last occurrence
    end: ZoneEnd = ZoneEnd.OPEN
    end_i: int | None = None

    @property
    def res(self) -> bool:
        return self.kind is ZoneKind.RESISTANCE

    @property
    def edge(self) -> float:
        """The extreme: highest occurrence high (resistance) / lowest low (support)."""
        prices = [o.price for o in self.occurrences]
        return max(prices) if self.res else min(prices)

    @property
    def top(self) -> float:
        return self.edge if self.res else self.line

    @property
    def bottom(self) -> float:
        return self.line if self.res else self.edge

    @property
    def confirmed(self) -> bool:
        return len(self.occurrences) >= 2

    def pierced_by(self, high: float, low: float) -> bool:
        return high >= self.line if self.res else low <= self.line

    def broken_by(self, close: float) -> bool:
        return close > self.edge if self.res else close < self.edge

    def back_on_side(self, high: float, low: float) -> bool:
        return high < self.line if self.res else low > self.line

    def blocks(self, entry: float, target: float) -> bool:
        """R3: the zone overlaps the path from an entry to its target."""
        lo, hi = sorted((entry, target))
        return self.bottom <= hi and self.top >= lo


@dataclass(slots=True)
class Third:
    zone: Zone
    i: int


class ZoneTracker:
    """Feeds candles one by one and keeps one side's zones, keyed by grid line."""

    def __init__(self, kind: ZoneKind, anchor: float, h: Prices, lo: Prices, c: Prices) -> None:
        self.kind = kind
        self.anchor = anchor
        self.h, self.lo, self.c = h, lo, c
        self.active: dict[int, Zone] = {}
        self.closed: list[Zone] = []

    @property
    def res(self) -> bool:
        return self.kind is ZoneKind.RESISTANCE

    def _zone(self, k: int) -> Zone:
        z = self.active.get(k)
        if z is None:
            level = self.anchor + k * GRID
            line = level + TRIGGER if self.res else level - TRIGGER
            z = self.active[k] = Zone(self.kind, level, line)
        return z

    def _line_k(self, extreme: float) -> int:
        """The line the extreme went past: highest +15 line below a high / lowest -15 line above a low."""
        if self.res:
            return floor((extreme - TRIGGER - self.anchor) / GRID)
        return ceil((extreme + TRIGGER - self.anchor) / GRID)

    def _end(self, k: int, z: Zone, end: ZoneEnd, i: int) -> None:
        z.end, z.end_i = end, i
        del self.active[k]
        if z.confirmed:
            self.closed.append(z)

    def step(self, i: int) -> Third | None:
        """Process candle i (i >= FIRST_CANDLE + 1). Returns the 3rd occurrence (R4) if candle i is one."""
        h, lo, c = self.h, self.lo, self.c
        third: Third | None = None

        for k, z in list(self.active.items()):
            if z.occurrences and z.broken_by(c[i]):  # R5
                self._end(k, z, ZoneEnd.BROKEN, i)
            elif z.confirmed and z.armed and z.pierced_by(h[i], lo[i]):  # R4
                z.occurrences.append(Occurrence(i, float(h[i] if self.res else lo[i]), 3))
                self._end(k, z, ZoneEnd.THIRD, i)
                third = third or Third(z, i)

        # R1/R2: was candle p = i-1 an occurrence (pushed past a line, then rejected by candle i)?
        p = i - 1
        if p >= FIRST_CANDLE:
            extreme = float(h[p] if self.res else lo[p])
            pushed = h[p] >= h[p - 1] if self.res else lo[p] <= lo[p - 1]
            rejected = c[i] < extreme - REJECTION if self.res else c[i] > extreme + REJECTION
            k = self._line_k(extreme)
            line = self.anchor + k * GRID + (TRIGGER if self.res else -TRIGGER)
            near = abs(extreme - line) <= MAX_PIERCE
            if pushed and rejected and near:
                z = self._zone(k)
                if z.armed and len(z.occurrences) < 2 and not (third and third.zone is z):
                    z.occurrences.append(Occurrence(p, extreme, len(z.occurrences) + 1))
                    z.armed = False

        for z in self.active.values():
            if not z.armed and z.back_on_side(h[i], lo[i]):
                z.armed = True
        return third

    def blocking(self, entry: float, target: float) -> Zone | None:
        """R3: a line with 2 occurrences whose zone lies on the path to the target."""
        return next((z for z in self.active.values() if z.confirmed and z.blocks(entry, target)), None)

    def finish(self, last_i: int) -> list[Zone]:
        """All zones that reached a 2nd occurrence today, in order of their 1st occurrence."""
        for z in self.active.values():
            z.end_i = last_i
        zones = [*self.closed, *(z for z in self.active.values() if z.confirmed)]
        return sorted(zones, key=lambda z: z.occurrences[0].i)
