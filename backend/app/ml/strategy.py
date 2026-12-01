"""Opening-combo 50-point grid strategy.

The written rules live in `app.ml.rulebook` (shown in the UI). This module enforces them.
Rule IDs in comments match the rule book.

S1  Opening combo = first two 1-minute candles of the session (09:15, 09:16).
S2  Starting line from the 1st candle: R->G Low, G->R High, G->G Low, R->R High.
S3  A doji in the opening combo means no starting line, no trades that day.
L1  Levels every 50 points from the starting line.
E1  DOWN: a red candle closes at/below (level - 15), freshly crossing it.
    UP:   a green candle closes at/above (level + 15), freshly crossing it.
E2  (v2+) The trigger close must be at most 20 points past the level; bigger closes are skipped.
E3  One trade at a time: signals while a trade is open are skipped.
E4  (optional, any rule set) Opening watch: no entries (E1, R4, B3) in the first `watch` minutes of the
    session (30 by default in the API and UIs, 0 = off); zones and bands keep observing meanwhile.
R1-R5 (v3) Resistance/support: repeated rejections past the same ±15 line; see `app.ml.zones`.
    R4 bets the other way at a zone's 3rd occurrence.
B1-B3 (v4) 3rd near-touch inside a 50-point band that no wick has reached; see `app.ml.bands`.
    B3 buys the 3rd near-touch of the lower level (sells the upper), target the other level.
X1  Right: a candle's low (DOWN) / high (UP) touches the target (next level 50 pts away; for R4 bets,
    50 pts from entry). The close does not matter.
X2  Wrong: a candle closes back across the broken level (for R4 bets, beyond the zone's extreme).
X3  End of day: still open at the last candle, closed there.
X4  If one candle both touches the target and closes back across, it counts as Right.
X5  (optional, on by default, any rule set) A low/high within `near_miss` pts (2 by default) of the
    target counts as a touch; the exit is then at that low/high.
"""

from dataclasses import dataclass, field
from enum import StrEnum
from math import ceil, floor

import pandas as pd

from app.ml.bands import BandSide, BandTracker
from app.ml.zones import Zone, ZoneEnd, ZoneKind, ZoneTracker

GRID = 50.0
TRIGGER = 15.0
TARGET_TOLERANCE = 2.0  # X5 default: a wick this close to the target counts as a touch
MAX_TARGET_TOLERANCE = 25.0  # X5: the largest near-miss distance the API and UIs accept
OPENING_WATCH = 30  # E4 default (API and UIs): minutes after the open with no entries
MAX_OPENING_WATCH = 180  # E4: the longest watch the API and UIs accept


class Color(StrEnum):
    GREEN = "green"
    RED = "red"
    DOJI = "doji"


class Side(StrEnum):
    UP = "up"
    DOWN = "down"


class Outcome(StrEnum):
    TARGET = "target"
    FAILED = "failed"
    EOD = "eod"


@dataclass(frozen=True, slots=True)
class RuleSet:
    id: str
    name: str
    description: str
    rule_ids: tuple[str, ...]
    max_trigger_distance: float | None = None  # E2
    zones: bool = False  # R1-R5
    bands: bool = False  # B1-B3


BASE_RULES = ("S1", "S2", "S3", "L1", "E1", "E3", "X1", "X2", "X3", "X4")
ZONE_RULES = ("R1", "R2", "R3", "R4", "R5")
BAND_RULES = ("B1", "B2", "B3")

RULESETS: dict[str, RuleSet] = {
    "v1": RuleSet("v1", "Original", "Any close 15+ points past a level is an entry.", BASE_RULES),
    "v2": RuleSet(
        "v2",
        "15-20 entry window",
        "Entry only when the close is 15 to 20 points past the level. Bigger closes are skipped.",
        (*BASE_RULES, "E2"),
        max_trigger_distance=20.0,
    ),
    "v3": RuleSet(
        "v3",
        "3rd resistance / support",
        "v2, plus zones from rejected candles: wait after the 2nd occurrence, bet the other way on the 3rd.",
        (*BASE_RULES, "E2", *ZONE_RULES),
        max_trigger_distance=20.0,
        zones=True,
    ),
    "v4": RuleSet(
        "v4",
        "3rd near-touch in the band",
        "v2, plus: while no wick reaches either 50-pt level, buy the 3rd near-touch of the lower level "
        "(sell the upper), target the other level.",
        (*BASE_RULES, "E2", *BAND_RULES),
        max_trigger_distance=20.0,
        bands=True,
    ),
}
DEFAULT_RULESET = "v1"


@dataclass(frozen=True, slots=True)
class Trade:
    side: Side
    level: float  # the line whose close-back marks the trade wrong
    target: float
    entry_time: pd.Timestamp
    entry_price: float
    exit_time: pd.Timestamp
    exit_price: float
    outcome: Outcome
    rule: str = "E1"  # E1 grid entry, R4 third-occurrence bet, B3 3rd near-touch

    @property
    def points(self) -> float:
        sign = 1.0 if self.side is Side.UP else -1.0
        return round(sign * (self.exit_price - self.entry_price), 2)

    @property
    def trigger_distance(self) -> float:
        d = self.entry_price - self.level if self.side is Side.UP else self.level - self.entry_price
        return round(d, 2)


@dataclass(frozen=True, slots=True)
class Skip:
    """A signal that was not taken, and the rule that blocked it."""

    side: Side
    level: float
    time: pd.Timestamp
    price: float
    rule: str
    reason: str

    @property
    def trigger_distance(self) -> float:
        d = self.price - self.level if self.side is Side.UP else self.level - self.price
        return round(d, 2)


@dataclass(frozen=True, slots=True)
class ZoneOccurrence:
    time: pd.Timestamp
    price: float
    n: int


@dataclass(frozen=True, slots=True)
class ZoneResult:
    """A resistance/support zone that reached its 2nd occurrence (R2)."""

    kind: ZoneKind
    top: float
    bottom: float
    start: pd.Timestamp
    end: pd.Timestamp
    end_reason: ZoneEnd
    occurrences: list[ZoneOccurrence]


@dataclass(frozen=True, slots=True)
class DayResult:
    day: pd.Timestamp
    ruleset: str
    combo: tuple[Color, Color]
    anchor: float
    anchor_source: str
    trades: list[Trade]
    skipped: list[Skip] = field(default_factory=list)
    zones: list[ZoneResult] = field(default_factory=list)


def candle_color(open_: float, close: float) -> Color:
    if close > open_:
        return Color.GREEN
    if close < open_:
        return Color.RED
    return Color.DOJI


def opening_anchor(c1: pd.Series, c2: pd.Series) -> tuple[tuple[Color, Color], float, str] | None:
    """S2/S3: (combo, anchor price, description), or None when a doji makes the combo undefined."""
    combo = (candle_color(c1["open"], c1["close"]), candle_color(c2["open"], c2["close"]))
    if Color.DOJI in combo:
        return None
    use_low = combo in {(Color.RED, Color.GREEN), (Color.GREEN, Color.GREEN)}
    src = f"{combo[0].value.title()} {'Low' if use_low else 'High'}"
    return combo, float(c1["low"] if use_low else c1["high"]), src


def _down_level(anchor: float, prev_close: float, close: float) -> float | None:
    """Nearest grid level above the close whose (level - 15) line this close crossed downward."""
    k = ceil((close + TRIGGER - anchor) / GRID)
    level = anchor + k * GRID
    return level if close <= level - TRIGGER < prev_close else None


def _up_level(anchor: float, prev_close: float, close: float) -> float | None:
    """Nearest grid level below the close whose (level + 15) line this close crossed upward."""
    k = floor((close - TRIGGER - anchor) / GRID)
    level = anchor + k * GRID
    return level if prev_close < level + TRIGGER <= close else None


def _signal(anchor: float, o: float, prev_close: float, close: float) -> tuple[Side, float] | None:
    """E1: the 15-point trigger, in the direction of the candle's color."""
    color = candle_color(o, close)
    if color is Color.RED:
        lvl = _down_level(anchor, prev_close, close)
        return (Side.DOWN, lvl) if lvl is not None else None
    if color is Color.GREEN:
        lvl = _up_level(anchor, prev_close, close)
        return (Side.UP, lvl) if lvl is not None else None
    return None


@dataclass(slots=True)
class _Open:
    side: Side
    level: float
    target: float
    entry_i: int
    rule: str


def run_day(
    bars: pd.DataFrame,
    ruleset: RuleSet | None = None,
    tolerance: bool = True,
    near_miss: float = TARGET_TOLERANCE,
    watch: int = 0,
) -> DayResult | None:
    """Apply the strategy to one session of 1-minute OHLC bars (DatetimeIndex, sorted).

    `tolerance` switches the optional X5 near-miss rule (on by default, works with every rule set);
    `near_miss` is its distance in points. `watch` is the optional E4 opening watch in minutes
    (0 here = off; the API and UIs default to OPENING_WATCH).
    """
    rs = ruleset or RULESETS[DEFAULT_RULESET]
    tol = float(near_miss) if tolerance else 0.0
    watch = int(watch)
    if len(bars) < 3:
        return None
    opening = opening_anchor(bars.iloc[0], bars.iloc[1])
    if opening is None:
        return None
    combo, anchor, src = opening

    times = bars.index
    o, h, lo, c = (bars[col].to_numpy(dtype=float) for col in ("open", "high", "low", "close"))
    n = len(bars)
    trades: list[Trade] = []
    skipped: list[Skip] = []
    cur: _Open | None = None
    trackers = (
        (ZoneTracker(ZoneKind.RESISTANCE, anchor, h, lo, c), ZoneTracker(ZoneKind.SUPPORT, anchor, h, lo, c))
        if rs.zones
        else ()
    )
    bands = BandTracker(anchor) if rs.bands else None
    watch_until = times[0] + pd.Timedelta(minutes=watch)  # E4: entries from this candle on
    watching = f"during the opening watch (first {watch:g} min)"

    def close_trade(t: _Open, j: int, px: float, outcome: Outcome) -> None:
        trades.append(
            Trade(
                t.side,
                t.level,
                t.target,
                times[t.entry_i],
                float(c[t.entry_i]),
                times[j],
                float(px),
                outcome,
                t.rule,
            )
        )

    for i in range(2, n):
        exited = False
        if cur is not None:
            if cur.side is Side.DOWN:
                hit, reached = lo[i] <= cur.target + tol, max(lo[i], cur.target)
            else:
                hit, reached = h[i] >= cur.target - tol, min(h[i], cur.target)
            failed = c[i] > cur.level if cur.side is Side.DOWN else c[i] < cur.level
            if hit:  # X1/X5 (and X4: target wins a same-candle tie)
                close_trade(cur, i, reached, Outcome.TARGET)
                cur, exited = None, True
            elif failed:  # X2
                close_trade(cur, i, c[i], Outcome.FAILED)
                cur, exited = None, True

        sig = _signal(anchor, o[i], c[i - 1], c[i])

        # R3 is judged on the zones before this candle (a breakout candle also breaks them, R5)
        blocker: Zone | None = None
        if trackers and sig is not None:
            side_, level_ = sig
            entry_, target_ = c[i], (level_ - GRID if side_ is Side.DOWN else level_ + GRID)
            for tr in trackers:
                if (tr.res and side_ is Side.UP) or (not tr.res and side_ is Side.DOWN):
                    blocker = tr.blocking(entry_, target_)

        third = None
        for tr in trackers:
            t = tr.step(i)
            if t is not None and third is None:
                third = t

        band_bets = bands.step(h[i], lo[i]) if bands is not None else []

        if exited:  # no new entries on the candle that closed a trade
            continue

        if watch > 0 and times[i] < watch_until:  # E4: observe only
            for bet in band_bets:
                sup = bet.side is BandSide.SUPPORT
                stop = bet.lower if sup else bet.upper
                skipped.append(
                    Skip(
                        Side.UP if sup else Side.DOWN,
                        stop,
                        times[i],
                        float(c[i]),
                        "E4",
                        f"3rd near-touch of the {bet.side.value} at {stop:,.2f}, {watching}",
                    )
                )
            if third is not None:
                z = third.zone
                skipped.append(
                    Skip(
                        Side.DOWN if z.res else Side.UP,
                        z.edge,
                        times[i],
                        float(c[i]),
                        "E4",
                        f"3rd {'resistance' if z.res else 'support'} occurrence, {watching}",
                    )
                )
            if sig is not None:
                skipped.append(Skip(sig[0], sig[1], times[i], float(c[i]), "E4", f"Signal {watching}"))
            continue

        bet_taken = False
        for bet in band_bets:  # B3
            sup = bet.side is BandSide.SUPPORT
            bet_side = Side.UP if sup else Side.DOWN
            stop, target = (bet.lower, bet.upper) if sup else (bet.upper, bet.lower)
            what = f"{bet.side.value} at {stop:,.2f}"
            if cur is not None:
                skipped.append(
                    Skip(
                        bet_side,
                        stop,
                        times[i],
                        float(c[i]),
                        "E3",
                        f"3rd near-touch of the {what}, but a trade was already open",
                    )
                )
            else:
                cur = _Open(bet_side, stop, target, i, "B3")
                bet_taken = True
        if bet_taken:
            continue

        if third is not None:  # R4
            z = third.zone
            bet_side = Side.DOWN if z.res else Side.UP
            what = "resistance" if z.res else "support"
            if cur is not None:
                skipped.append(
                    Skip(
                        bet_side,
                        z.edge,
                        times[i],
                        float(c[i]),
                        "E3",
                        f"3rd {what} occurrence, but a trade was already open",
                    )
                )
            else:
                target = c[i] - GRID if z.res else c[i] + GRID
                cur = _Open(bet_side, z.edge, target, i, "R4")
                continue

        if sig is None:
            continue
        side, level = sig

        if cur is not None:  # E3
            skipped.append(Skip(side, level, times[i], float(c[i]), "E3", "A trade was already open"))
            continue

        if blocker is not None:  # R3
            what = "Resistance" if blocker.res else "Support"
            skipped.append(
                Skip(
                    side,
                    level,
                    times[i],
                    float(c[i]),
                    "R3",
                    f"{what} zone {blocker.bottom:,.2f}-{blocker.top:,.2f} has 2 occurrences, "
                    "waiting for the 3rd",
                )
            )
            continue

        dist = c[i] - level if side is Side.UP else level - c[i]
        cap = rs.max_trigger_distance
        if cap is not None and dist > cap:  # E2
            skipped.append(
                Skip(
                    side,
                    level,
                    times[i],
                    float(c[i]),
                    "E2",
                    f"Closed {dist:.2f} pts past the level, over {cap:g}",
                )
            )
            continue

        target = level - GRID if side is Side.DOWN else level + GRID
        cur = _Open(side, level, target, i, "E1")

    if cur is not None:  # X3
        close_trade(cur, n - 1, c[-1], Outcome.EOD)

    zones = [
        ZoneResult(
            z.kind,
            z.top,
            z.bottom,
            times[z.occurrences[0].i],
            times[z.end_i if z.end_i is not None else n - 1],
            z.end,
            [ZoneOccurrence(times[x.i], x.price, x.n) for x in z.occurrences],
        )
        for tr in trackers
        for z in tr.finish(n - 1)
    ]
    zones.sort(key=lambda z: z.start)
    return DayResult(times[0].normalize(), rs.id, combo, anchor, src, trades, skipped, zones)


def run(
    bars: pd.DataFrame,
    ruleset: RuleSet | None = None,
    tolerance: bool = True,
    near_miss: float = TARGET_TOLERANCE,
    watch: int = 0,
) -> list[DayResult]:
    """Run every session in a multi-day 1-minute OHLC frame."""
    results = []
    for _, day in bars.groupby(pd.DatetimeIndex(bars.index).normalize()):
        res = run_day(day, ruleset, tolerance, near_miss, watch)
        if res is not None:
            results.append(res)
    return results
