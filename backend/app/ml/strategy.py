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
E4  (optional, any rule set) Opening watch: no entries (E1, R4) in the first `watch` minutes of the
    session (30 by default in the API and UIs, 0 = off); zones keep observing meanwhile.
E5  (optional, off by default, any rule set) Fair value gap: an E1 entry needs a fair value gap in its
    direction left by the entry candle or one of the FVG_LOOKBACK candles before it. A bullish gap at
    candle j: low[j] is at least FVG_MIN_GAP pts above high[j-2]; a bearish gap: high[j] at least
    FVG_MIN_GAP pts below low[j-2].
E6  (optional, off by default, any rule set) Wait after a failure: once a trade
    fails (X2), no entries (E1, R4) until price touches one of the two targets 50 pts away: for a grid
    trade the levels 50 pts above and below its broken level, for an R4 bet 50 pts above and below its
    entry. The X5 near-miss distance applies to that touch.
E7  (optional, off by default, any rule set) Trend with the day: a grid entry (E1) goes UP only when its close
    is above the session's first open (the 09:15 candle's open) and DOWN only when it is below.
E8  (optional, off by default, any rule set) Entry window: a grid entry (E1) needs its close to be between
    `entry_min` and `entry_max` pts past the level (either bound may be left off).
E9  (optional, off by default, any rule set) Daily limit: after `max_trades` entries (E1 or R4) in a
    session, no more entries that day.
E10 (optional, off by default, any rule set) Next-candle confirmation: a grid entry (E1) is not taken
    on the trigger candle; the next candle decides. "same": enter at its close if its color agrees with the
    signal, else skip. "follow": enter at its close in its color's direction. Same way = the usual E1
    trade; the other way = a bet back to the broken level, wrong if a candle closes past the next 50-pt
    level the other way. A doji, or a close already at the target or past that line, skips.
E11 (optional, off by default, any rule set) Re-arm after target: once a grid trade (E1) reaches its
    target, signals on the same level in the same direction are skipped until a later candle touches
    that level again (DOWN: high >= level, UP: low <= level).
E12 Entry cutoff: no new entries (E1, R4, E10) from the 15:00 candle on. Candles after it are still
    shown, and a trade already open still runs to X1/X2/X6 or X3.
R1-R5 (v3) Resistance/support: repeated rejections past the same ±15 line; see `app.ml.zones`.
    R4 bets the other way at a zone's 3rd occurrence.
X1  Right: a candle's low (DOWN) / high (UP) touches the target (next level 50 pts away; for R4 bets,
    50 pts from entry). The close does not matter.
X2  Wrong: a candle closes back across the broken level (for R4 bets, beyond the zone's extreme).
X3  End of day: still open at the last candle, closed there.
X4  If one candle both touches the target and closes back across, it counts as Right.
X5  (optional, on by default, any rule set) A low/high within `near_miss` pts (2 by default) of the
    target counts as a touch; the exit is then at that low/high.
X6  (optional, off by default, any rule set) Quick exit: if the candle right after the entry candle closes
    against the trade (DOWN: above the entry close, UP: below it), the trade is closed at that close as
    Wrong. A target touch on that candle still wins (X1/X4).
X7  (optional, off by default, any rule set) Close in the take-profit range: a wick reaching the X5
    take-profit (`target -/+ near_miss`) is not enough; the trade is Right only when a candle CLOSES at
    or beyond it. The exit is still booked as X5 books it: at that candle's low/high (capped at the
    target; X8 fills at the take-profit instead). Entries whose take-profit is not beyond the entry
    price are skipped (X5), as with X8.
X8  (optional, off by default, any rule set) Limit-order fill: a win exits at exactly the take-profit
    `target -/+ near_miss`, as a resting limit order fills, instead of at the candle's low/high (only
    known once the candle closed). Entries whose take-profit is not beyond the entry price are skipped
    (X5): they could only book a "win" at or behind the entry.
X9  (optional, off by default, any rule set) Book at the close: a win is booked at the close of the candle
    that reached the take-profit, not at its low/high or the limit price, as a trade managed after each
    candle closes would get it. A win whose close is behind the entry is booked as Wrong (exit rule X9).
X10 (optional, off by default, any rule set) Body in the target's range: on top of the X5 touch, the trade is
    Right only when a candle CLOSES inside the target's ±15 range or beyond (DOWN: close at or below
    target + 15, UP: at or above target - 15). Entries already inside that range are skipped (X5).
X11 (optional, off by default, any rule set) Wick stop: a candle whose high (DOWN) or low (UP) reaches the
    wrong line (the broken level; for E10 flips the next level beyond, for R4 bets the zone edge) closes
    the trade at that candle's close as Wrong, without waiting for a close across it. A target touch on
    that candle still wins (X4).
X12 (optional, off by default, any rule set) Max loss: a resting stop order `max_loss` pts from the entry
    price (DOWN: entry + max_loss, UP: entry - max_loss). A wick reaching it closes the trade there as Wrong
    (at the candle's open if it gapped past it). A candle reaching both it and the take-profit counts as
    the stop: 1-minute candles can't tell which came first.
"""

from dataclasses import dataclass, field
from enum import StrEnum
from math import ceil, floor

import numpy as np
import numpy.typing as npt
import pandas as pd

from app.ml.zones import Zone, ZoneEnd, ZoneKind, ZoneTracker

GRID = 50.0
TRIGGER = 15.0
TARGET_TOLERANCE = 2.0  # X5 default: a wick this close to the target counts as a touch
MAX_TARGET_TOLERANCE = 25.0  # X5: the largest near-miss distance the API and UIs accept
OPENING_WATCH = 30  # E4 default (API and UIs): minutes after the open with no entries
MAX_OPENING_WATCH = 180  # E4: the longest watch the API and UIs accept
FVG_MIN_GAP = 3.0  # E5: the smallest gap that counts
FVG_LOOKBACK = 2  # E5: the gap may be left by the entry candle or up to this many candles before it
MAX_ENTRY_DISTANCE = 100.0  # E8: the largest window bound the API and UIs accept
MAX_TRADES_PER_DAY = 20  # E9: the largest daily limit the API and UIs accept
MAX_LOSS = 100.0  # X12: the largest max-loss distance the API and UIs accept
CONFIRM_MODES = ("off", "same", "follow")  # E10
ENTRY_CUTOFF = 15 * 60  # E12: no new entries from this time of day (minutes, IST): 15:00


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


BASE_RULES = ("S1", "S2", "S3", "L1", "E1", "E3", "X1", "X2", "X3", "X4")
ZONE_RULES = ("R1", "R2", "R3", "R4", "R5")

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
}
DEFAULT_RULESET = "v1"


@dataclass(frozen=True, slots=True)
class EntryFilters:
    """The optional E7-E11 entry filters and X6-X11 exits, all off by default except X9 (see `run_day`)."""

    trend: bool = False  # E7
    entry_min: float | None = None  # E8
    entry_max: float | None = None
    max_trades: int = 0  # E9
    confirm: str = "off"  # E10: "off", "same" or "follow"
    rearm: bool = False  # E11
    quick_exit: bool = False  # X6
    close_exit: bool = False  # X7
    limit_fill: bool = False  # X8
    close_book: bool = True  # X9: on by default (the API, pages and lab presets book wins at the close)
    zone_close: bool = False  # X10
    wick_stop: bool = False  # X11
    max_loss: float = 0.0  # X12: hard stop this many pts from the entry (0 = off)

    @property
    def active(self) -> bool:
        return (
            self.trend
            or self.entry_min is not None
            or self.entry_max is not None
            or self.max_trades > 0
            or self.confirm != "off"
            or self.rearm
            or self.quick_exit
            or self.close_exit
            or self.limit_fill
            or not self.close_book
            or self.zone_close
            or self.wick_stop
            or self.max_loss > 0
        )


NO_FILTERS = EntryFilters()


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
    rule: str = "E1"  # E1 grid entry, R4 third-occurrence bet, E10 bet the next candle's way
    exit_rule: str = ""  # "X6" quick exit, "X7" close in range, "X9" booked at the close, "X10" close in the
    # target's range, "X11" wick stop, "X12" max-loss stop, else "" (outcome tells X1-X3)
    take_profit: float | None = None  # X7/X8: the price that makes a win (the target when both are off)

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


def fair_value_gap(h: npt.NDArray[np.float64], lo: npt.NDArray[np.float64], j: int) -> Side | None:
    """E5: the direction of the fair value gap the 3 candles j-2..j leave, if any."""
    if j < 2:
        return None
    if lo[j] - h[j - 2] >= FVG_MIN_GAP:
        return Side.UP
    if lo[j - 2] - h[j] >= FVG_MIN_GAP:
        return Side.DOWN
    return None


@dataclass(slots=True)
class _Open:
    side: Side
    level: float
    target: float
    entry_i: int
    rule: str


def take_profit(side: Side, target: float, tol: float) -> float:
    """X5: the edge of the near-miss range, `tol` pts before the target (X7/X8 take-profit)."""
    return target + tol if side is Side.DOWN else target - tol


def has_room(side: Side, entry: float, target: float, tol: float) -> bool:
    """The take-profit is beyond the entry price, so a win is a gain (X7/X8; tol 0 = the target)."""
    tp = take_profit(side, target, tol)
    return tp < entry if side is Side.DOWN else tp > entry


def _flip(
    p_side: Side,
    p_level: float,
    i: int,
    c: npt.NDArray[np.float64],
    tol: float = 0.0,
) -> _Open | None:
    """E10 follow: the next candle went against the signal, so bet its way, back to the broken level.

    Wrong if a candle closes past the next 50-pt level the other way (UP: below level - 50, DOWN: above
    level + 50). None when the confirming candle already closed at the take-profit (X5) or beyond that line.
    """
    up = p_side is Side.DOWN
    stop = p_level - GRID if up else p_level + GRID
    side = Side.UP if up else Side.DOWN
    if not has_room(side, float(c[i]), p_level, tol) or (c[i] < stop if up else c[i] > stop):
        return None
    return _Open(side, stop, p_level, i, "E10")


def run_day(
    bars: pd.DataFrame,
    ruleset: RuleSet | None = None,
    tolerance: bool = True,
    near_miss: float = TARGET_TOLERANCE,
    watch: int = 0,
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
    """Apply the strategy to one session of 1-minute OHLC bars (DatetimeIndex, sorted).

    `tolerance` switches the optional X5 near-miss rule (on by default, works with every rule set);
    `near_miss` is its distance in points. `watch` is the optional E4 opening watch in minutes
    (0 here = off; the API and UIs default to OPENING_WATCH). `fvg` switches the optional E5
    fair value gap entry filter (off by default). `fail_wait` switches the optional E6 wait after a
    failed trade (off by default). `trend` switches E7 (grid entries only in the direction of price vs the
    day's open), `entry_min`/`entry_max` set the E8 entry window in points past the level (None = no bound)
    and `max_trades` the E9 daily limit (0 = no limit); all off by default. `confirm` is the E10 mode:
    "off", "same" (enter on the next candle only if its color agrees) or "follow" (enter on the next
    candle in its color's direction, see `_flip` when that is against the signal). `rearm` switches E11
    and `quick_exit` the X6 next-candle exit. `close_exit` (X7) needs a candle close at or past the
    take-profit, not just a wick (the exit is still at that candle's low/high). `limit_fill` (X8)
    books a win at the take-profit price instead of the candle's low/high. Either one skips entries
    with no room to win. `close_book` (X9) books every win at its candle's close, `zone_close` (X10)
    needs that close inside the target's ±15 range, and `wick_stop` (X11) exits at the close of a candle
    whose wick reaches the wrong line. `max_loss` (X12, 0 = off) is a resting stop order that many points
    from the entry.
    """
    if confirm not in CONFIRM_MODES:
        raise ValueError(f"confirm must be one of {CONFIRM_MODES}")
    rs = ruleset or RULESETS[DEFAULT_RULESET]
    tol = float(near_miss) if tolerance else 0.0
    guard = close_exit or limit_fill or zone_close  # X7/X8/X10: skip entries with no room to win
    # off: only a close already at/past the target itself blocks (E10); X10 needs room to the ±15 range
    room = max(tol if close_exit or limit_fill else 0.0, TRIGGER if zone_close else 0.0)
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
    watch_until = times[0] + pd.Timedelta(minutes=watch)  # E4: entries from this candle on
    cutoff = times[0].normalize() + pd.Timedelta(minutes=ENTRY_CUTOFF)  # E12: no entries from this candle on
    watching = f"during the opening watch (first {watch:g} min)"
    retouch: tuple[float, float] | None = None  # E6: (below, above) targets to touch after a failure
    day_open = float(o[0])  # E7
    max_trades = int(max_trades)
    entered = 0  # E9: entries so far today
    spent: dict[tuple[Side, float], int] = {}  # E11: (side, level) of a won E1 trade -> exit candle
    pending: tuple[Side, float, int] | None = None  # E10: (side, level, trigger candle) to decide

    def close_trade(t: _Open, j: int, px: float, outcome: Outcome, exit_rule: str = "") -> None:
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
                exit_rule,
                take_profit(t.side, t.target, room),
            )
        )

    for i in range(2, n):
        for key, j0 in list(spent.items()):  # E11: price is back at the level -> its line is live again
            if j0 < i and (h[i] >= key[1] if key[0] is Side.DOWN else lo[i] <= key[1]):
                del spent[key]
        if retouch is not None and (lo[i] <= retouch[0] + tol or h[i] >= retouch[1] - tol):  # E6 released
            retouch = None
        exited = False
        if cur is not None:
            tp = take_profit(cur.side, cur.target, tol)  # X5: the edge of the near-miss range
            down = cur.side is Side.DOWN
            # X7: the close, not the wick, must reach the take-profit
            px_lo, px_hi = (c[i], c[i]) if close_exit else (lo[i], h[i])
            hit = px_lo <= tp if down else px_hi >= tp
            if zone_close:  # X10: and the close must be inside the target's ±15 range (or beyond)
                hit = hit and (c[i] <= cur.target + TRIGGER if down else c[i] >= cur.target - TRIGGER)
            if close_book:  # X9: booked at the close, as a trade managed after each close gets it
                fill = c[i]
            elif limit_fill:  # X8: a resting limit order fills at the take-profit
                fill = tp
            else:  # X5 (and X7): at that candle's low/high, capped at the target
                fill = max(lo[i], cur.target) if down else min(h[i], cur.target)
            failed = c[i] > cur.level if down else c[i] < cur.level
            wicked = wick_stop and (h[i] >= cur.level if down else lo[i] <= cur.level)  # X11
            entry_close = c[cur.entry_i]
            # X12: a resting stop order `max_loss` pts from the entry, filled when a wick reaches it
            hard = (entry_close + max_loss if down else entry_close - max_loss) if max_loss > 0 else None
            stopped = hard is not None and (h[i] >= hard if down else lo[i] <= hard)
            quick = (
                quick_exit
                and i == cur.entry_i + 1
                and (c[i] > entry_close if cur.side is Side.DOWN else c[i] < entry_close)
            )
            if stopped:  # X12 (first: a candle touching it and the take-profit counts as the stop)
                assert hard is not None
                close_trade(cur, i, max(hard, o[i]) if down else min(hard, o[i]), Outcome.FAILED, "X12")
                if fail_wait:  # E6
                    mid = cur.level if cur.rule == "E1" else float(c[cur.entry_i])
                    retouch = (mid - GRID, mid + GRID)
                cur, exited = None, True
            elif hit:  # X1/X5 (and X4: target wins a same-candle tie)
                gain = fill - c[cur.entry_i] if not down else c[cur.entry_i] - fill
                if close_book and gain < 0:  # X9: the close is behind the entry, so it is a loss
                    close_trade(cur, i, fill, Outcome.FAILED, "X9")
                else:
                    rule = "X10" if zone_close else "X7" if close_exit else "X9" if close_book else ""
                    close_trade(cur, i, fill, Outcome.TARGET, rule)
                if rearm and cur.rule == "E1":  # E11
                    spent[(cur.side, cur.level)] = i
                cur, exited = None, True
            elif failed or wicked:  # X2, or X11: a wick reached the wrong line
                close_trade(cur, i, c[i], Outcome.FAILED, "" if failed else "X11")
                if fail_wait:  # E6
                    mid = cur.level if cur.rule == "E1" else float(c[cur.entry_i])
                    retouch = (mid - GRID, mid + GRID)
                cur, exited = None, True
            elif quick:  # X6: the next candle closed against the trade
                close_trade(cur, i, c[i], Outcome.FAILED, "X6")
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

        if exited:  # no new entries on the candle that closed a trade
            continue

        if times[i] >= cutoff:  # E12: observe only
            late = f"at or after the {ENTRY_CUTOFF // 60:02d}:{ENTRY_CUTOFF % 60:02d} entry cutoff"
            if pending is not None:
                skipped.append(
                    Skip(
                        pending[0],
                        pending[1],
                        times[pending[2]],
                        float(c[pending[2]]),
                        "E12",
                        f"Confirmation {late}",
                    )
                )
                pending = None
            if third is not None:
                z = third.zone
                skipped.append(
                    Skip(
                        Side.DOWN if z.res else Side.UP,
                        z.edge,
                        times[i],
                        float(c[i]),
                        "E12",
                        f"3rd {'resistance' if z.res else 'support'} occurrence {late}",
                    )
                )
            if sig is not None:
                skipped.append(Skip(sig[0], sig[1], times[i], float(c[i]), "E12", f"Signal {late}"))
            continue

        if pending is not None:  # E10: this candle's color decides the direction
            p_side, p_level, p_i = pending
            pending = None
            color = candle_color(o[i], c[i])
            if color is not Color.DOJI:
                side = Side.UP if color is Color.GREEN else Side.DOWN
                if side is p_side or confirm == "follow":
                    if side is p_side:
                        tgt = p_level - GRID if side is Side.DOWN else p_level + GRID
                        cur = _Open(side, p_level, tgt, i, "E1") if has_room(side, c[i], tgt, room) else None
                        tp_ = take_profit(side, tgt, room)
                    else:
                        cur = _flip(p_side, p_level, i, c, room)
                        tp_ = take_profit(side, p_level, room)
                    if cur is None and room > 0 and not has_room(side, c[i], tp_, 0.0):  # X7/X8: no room
                        skipped.append(
                            Skip(
                                side,
                                p_level,
                                times[i],
                                float(c[i]),
                                "X5",
                                f"Confirmed at {c[i]:,.2f}, already past the take-profit {tp_:,.2f}",
                            )
                        )
                        continue
                if cur is not None:
                    entered += 1
                    continue
            nxt = {Color.DOJI: "was a doji", Color.GREEN: "was green", Color.RED: "was red"}[color]
            skipped.append(
                Skip(p_side, p_level, times[p_i], float(c[p_i]), "E10", f"The next candle {nxt}, no entry")
            )

        if watch > 0 and times[i] < watch_until:  # E4: observe only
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

        if retouch is not None:  # E6: observe only
            waiting = (
                f"after a failed trade, waiting for {retouch[0]:,.2f} or {retouch[1]:,.2f} to be touched"
            )
            if third is not None:
                z = third.zone
                skipped.append(
                    Skip(
                        Side.DOWN if z.res else Side.UP,
                        z.edge,
                        times[i],
                        float(c[i]),
                        "E6",
                        f"3rd {'resistance' if z.res else 'support'} occurrence {waiting}",
                    )
                )
            if sig is not None:
                skipped.append(Skip(sig[0], sig[1], times[i], float(c[i]), "E6", f"Signal {waiting}"))
            continue

        if max_trades > 0 and entered >= max_trades:  # E9: observe only
            limit = f"daily limit of {max_trades} trade{'s' if max_trades > 1 else ''} reached"
            if third is not None:
                z = third.zone
                skipped.append(
                    Skip(
                        Side.DOWN if z.res else Side.UP,
                        z.edge,
                        times[i],
                        float(c[i]),
                        "E9",
                        f"3rd {'resistance' if z.res else 'support'} occurrence, {limit}",
                    )
                )
            if sig is not None:
                skipped.append(Skip(sig[0], sig[1], times[i], float(c[i]), "E9", f"Signal, {limit}"))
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
                entered += 1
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

        if (side, level) in spent:  # E11
            dir_ = "DOWN" if side is Side.DOWN else "UP"
            skipped.append(
                Skip(
                    side,
                    level,
                    times[i],
                    float(c[i]),
                    "E11",
                    f"{dir_} on {level:,.2f} already reached its target; waiting for price to touch "
                    f"{level:,.2f} again",
                )
            )
            continue

        if trend and not (c[i] > day_open if side is Side.UP else c[i] < day_open):  # E7
            skipped.append(
                Skip(
                    side,
                    level,
                    times[i],
                    float(c[i]),
                    "E7",
                    f"{'UP' if side is Side.UP else 'DOWN'} against the day: close {c[i]:,.2f} is "
                    f"{'not above' if side is Side.UP else 'not below'} the open {day_open:,.2f}",
                )
            )
            continue

        if fvg and all(fair_value_gap(h, lo, i - k) is not side for k in range(FVG_LOOKBACK + 1)):  # E5
            skipped.append(
                Skip(
                    side,
                    level,
                    times[i],
                    float(c[i]),
                    "E5",
                    f"No {'bullish' if side is Side.UP else 'bearish'} fair value gap "
                    f"on this candle or the {FVG_LOOKBACK} before",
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

        if (entry_min is not None and dist < entry_min) or (entry_max is not None and dist > entry_max):  # E8
            lo_txt = f"{entry_min:g}" if entry_min is not None else f"{TRIGGER:g}"
            hi_txt = f"{entry_max:g}" if entry_max is not None else "any"
            skipped.append(
                Skip(
                    side,
                    level,
                    times[i],
                    float(c[i]),
                    "E8",
                    f"Closed {dist:.2f} pts past the level, outside the {lo_txt}-{hi_txt} entry window",
                )
            )
            continue

        if confirm != "off":  # E10: decide on the next candle
            pending = (side, level, i)
            continue
        target = level - GRID if side is Side.DOWN else level + GRID
        if guard and not has_room(side, c[i], target, room):  # X7/X8/X10: no room to win
            skipped.append(
                Skip(
                    side,
                    level,
                    times[i],
                    float(c[i]),
                    "X5",
                    f"Take-profit {take_profit(side, target, room):,.2f} is not beyond the entry {c[i]:,.2f}",
                )
            )
            continue
        cur = _Open(side, level, target, i, "E1")
        entered += 1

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
) -> list[DayResult]:
    """Run every session in a multi-day 1-minute OHLC frame."""
    results = []
    for _, day in bars.groupby(pd.DatetimeIndex(bars.index).normalize()):
        res = run_day(
            day,
            ruleset,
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
        if res is not None:
            results.append(res)
    return results
