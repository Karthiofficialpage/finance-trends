"""Working Strategy: the one final version we are building up to adopt, one rule at a time.

It is kept apart from `app.ml.strategy` (the research engine with every rule set and switch) so the
version we adopt stays small and readable. Rules so far:

S1  Opening combo: the colors of the first two 1-minute candles (09:15 and 09:16).
S2  Starting line from the 1st candle: Red->Green Low, Green->Red High, Green->Green Low, Red->Red High.
S3  If either opening candle is a doji (open = close), there is no starting line and no trades that day.
L1  A level every `grid` points (50 by default) above and below the starting line.
L2  Each level has a range of `band` points (15 by default) above and below it.
E1  Entry: a red candle closes `band`+ points below a level, crossing that line on this candle -> sell
    (DOWN). A green candle closes `band`+ points above a level, crossing it -> buy (UP). Entry at the close.
E2  One trade at a time: signals while a trade is open, or on the candle that closed one, are skipped.
E3  Opening watch: no entries in the first `watch` minutes from 09:15 (30 by default, 0 = off).
E4  Entry cutoff: no new entries from the 15:00 candle on (on by default).
E5  Direction: take both sides (default), only buys or only sells.
E6  Next candle (off by default): the trade is not entered on the signal candle; the next candle decides
    and the entry is at its close. "same": enter only if its color agrees with the signal (red for a sell,
    green for a buy), else skip. "follow": enter in its color's direction. If that is against the signal,
    it is a bet back to the broken level (the target), stopped by a close at or past the next level the
    other way. A doji skips the signal; so does a close already at the take-profit or the stop. E3-E5
    apply to the entry candle and the direction actually taken.
X1  Target: the next level `grid` points past the broken level. A win as soon as a candle's low (sell)
    or high (buy) touches it; the exit is at the target.
X2  Stop loss: the broken level (for an E6 flip, the next level beyond it). Out when a candle CLOSES at
    or back across it; the exit is at that close.
X3  If one candle both touches the target and closes at the stop, the target wins.
X4  End of day: a trade still open at the last candle is closed at its close.
X6  Max loss (0 = off): a resting stop order `max_loss` points from the entry. A wick reaching it stops
    the trade there (at the open if the candle gapped past it). A candle touching both it and the
    take-profit counts as a stop: 1-minute candles can't tell which came first.
E7  Min reward (0 = off): skip an entry whose take-profit is closer than `min_reward` points.
X5  Near miss (0 = off): a low (sell) or high (buy) within `near` points of the target counts as reaching
    it, and the win is taken there, at target -/+ `near`, as a resting limit order would fill. A signal
    whose take-profit is not beyond its entry price is skipped: its "win" would not be a gain.
X7  Book at the close (off by default): a win is booked at the close of the candle that reached the
    take-profit, not at the take-profit itself, as a trade managed after each close gets it. If that close
    is behind the entry, the trade is a stop (a loss).
X8  Body in the target's range (off by default): on top of the touch, a win needs the candle to CLOSE inside
    the target's `band` range or beyond (sell: close at or below target + band; buy: at or above target -
    band). A signal whose close is already there is skipped.
X9  Wick stop (off by default): a candle whose high (sell) or low (buy) reaches the stop line closes the
    trade at that candle's close, without waiting for a close across it. A target win on that candle comes
    first (X3).
"""

from dataclasses import dataclass
from enum import StrEnum
from math import ceil, floor

import pandas as pd

GRID = 50.0  # L1 default
BAND = 15.0  # L2 default
MIN_GRID = 5.0
MAX_GRID = 500.0
MAX_BAND = 250.0  # also never more than half the grid, so ranges don't overlap
WATCH = 30  # E3 default, minutes
MAX_WATCH = 180
CUTOFF = 15 * 60  # E4: minutes after midnight (IST), 15:00
SIDES = ("both", "up", "down")  # E5
CONFIRMS = ("off", "same", "follow")  # E6
MAX_NEAR = 25.0  # X5
MAX_LOSS = 100.0  # X6
MAX_MIN_REWARD = 50.0  # E7


class Color(StrEnum):
    GREEN = "green"
    RED = "red"
    DOJI = "doji"


@dataclass(frozen=True, slots=True)
class Params:
    grid: float = GRID
    band: float = BAND
    watch: int = WATCH  # E3
    cutoff: bool = True  # E4
    side: str = "both"  # E5
    near: float = 0.0  # X5
    max_loss: float = 0.0  # X6: hard stop this many points from the entry (0 = off)
    min_reward: float = 0.0  # E7: skip entries whose take-profit is closer than this (0 = off)
    confirm: str = "off"  # E6: "off", "same" or "follow"
    close_book: bool = False  # X7: wins booked at the candle's close
    zone_close: bool = False  # X8: a win needs a close inside the target's range
    wick_stop: bool = False  # X9: a wick reaching the stop exits at the close

    def check(self) -> None:
        if not MIN_GRID <= self.grid <= MAX_GRID:
            raise ValueError(f"Level gap must be between {MIN_GRID:g} and {MAX_GRID:g} points")
        if not 0 <= self.band <= min(MAX_BAND, self.grid / 2):
            raise ValueError(f"Range must be between 0 and half the level gap ({self.grid / 2:g} points)")
        if not 0 <= self.watch <= MAX_WATCH:
            raise ValueError(f"Opening watch must be between 0 and {MAX_WATCH} minutes")
        if not 0 <= self.near <= MAX_NEAR or self.near >= self.grid - self.band:
            raise ValueError(
                f"Near miss must be between 0 and {MAX_NEAR:g} points and less than the gap minus the range "
                f"({self.grid - self.band:g})"
            )
        if not 0 <= self.max_loss <= MAX_LOSS:
            raise ValueError(f"Max loss must be between 0 and {MAX_LOSS:g} points")
        if not 0 <= self.min_reward <= MAX_MIN_REWARD:
            raise ValueError(f"Min reward must be between 0 and {MAX_MIN_REWARD:g} points")
        if self.side not in SIDES:
            raise ValueError(f"Side must be one of: {', '.join(SIDES)}")
        if self.confirm not in CONFIRMS:
            raise ValueError(f"Next candle must be one of: {', '.join(CONFIRMS)}")


@dataclass(frozen=True, slots=True)
class Candle:
    time: pd.Timestamp
    open: float
    high: float
    low: float
    close: float

    @property
    def color(self) -> Color:
        if self.close > self.open:
            return Color.GREEN
        if self.close < self.open:
            return Color.RED
        return Color.DOJI


@dataclass(frozen=True, slots=True)
class Setup:
    """S1-S3: the opening candles and, unless one is a doji, the starting line."""

    first: Candle
    second: Candle
    anchor: float | None  # None: S3, no starting line
    uses: str | None  # "low" or "high" of the 1st candle

    @property
    def combo(self) -> tuple[Color, Color]:
        return self.first.color, self.second.color


@dataclass(frozen=True, slots=True)
class Level:
    price: float
    step: int  # levels away from the starting line (0 = the starting line)
    upper: float  # L2: top of the range
    lower: float  # L2: bottom of the range


def _candle(t: pd.Timestamp, row: pd.Series) -> Candle:
    return Candle(t, float(row["open"]), float(row["high"]), float(row["low"]), float(row["close"]))


def setup(bars: pd.DataFrame) -> Setup | None:
    """S1-S3 for one session's 1-minute bars (sorted). None when the session has fewer than 2 candles."""
    if len(bars) < 2:
        return None
    c1 = _candle(bars.index[0], bars.iloc[0])
    c2 = _candle(bars.index[1], bars.iloc[1])
    if Color.DOJI in (c1.color, c2.color):
        return Setup(c1, c2, None, None)
    # S2: the 2nd candle green -> the 1st candle's Low; red -> its High
    uses = "low" if c2.color is Color.GREEN else "high"
    return Setup(c1, c2, c1.low if uses == "low" else c1.high, uses)


def levels(anchor: float, low: float, high: float, p: Params) -> list[Level]:
    """L1/L2: every level whose range reaches into [low, high], plus one beyond each side."""
    k_lo = floor((low - p.band - anchor) / p.grid)
    k_hi = ceil((high + p.band - anchor) / p.grid)
    out: list[Level] = []
    for k in range(k_lo, k_hi + 1):
        px = round(anchor + k * p.grid, 2)
        out.append(Level(px, k, round(px + p.band, 2), round(px - p.band, 2)))
    return out


class Side(StrEnum):
    UP = "up"
    DOWN = "down"


class Outcome(StrEnum):
    TARGET = "target"  # X1
    STOP = "stop"  # X2
    EOD = "eod"  # X4


@dataclass(frozen=True, slots=True)
class Trade:
    side: Side
    level: float  # the broken level
    target: float  # X1
    take_profit: float  # X5: where a win fills (the target when the near miss is 0)
    stop: float  # X2: a close at or past this line stops the trade out
    entry_time: pd.Timestamp
    entry_price: float
    exit_time: pd.Timestamp
    exit_price: float
    outcome: Outcome
    rule: str = "E1"  # E1 entered on the signal candle; E6 entered on the next candle (confirmed)
    flip: bool = False  # E6 follow: the next candle went the other way, so this bets back to the level
    exit_rule: str = ""  # "X6" max-loss stop, "X7" booked at the close, "X9" wick stop; else the outcome says

    @property
    def points(self) -> float:
        d = self.exit_price - self.entry_price
        return round(d if self.side is Side.UP else -d, 2)

    @property
    def distance(self) -> float:
        """How far past the level the entry candle closed (negative for an E6 flip, still short of it)."""
        d = self.entry_price - self.level
        return round(d if self.side is Side.UP else -d, 2)


@dataclass(frozen=True, slots=True)
class Skip:
    side: Side
    level: float
    time: pd.Timestamp
    price: float
    rule: str
    reason: str


def signal(anchor: float, p: Params, o: float, prev_close: float, close: float) -> tuple[Side, float] | None:
    """E1: the level whose `band` line this candle's close crossed, in the candle's color."""
    if close < o:  # red: the nearest level above the close whose (level - band) line was crossed down
        k = ceil((close + p.band - anchor) / p.grid)
        level = anchor + k * p.grid
        return (Side.DOWN, level) if close <= level - p.band < prev_close else None
    if close > o:  # green: the nearest level below the close whose (level + band) line was crossed up
        k = floor((close - p.band - anchor) / p.grid)
        level = anchor + k * p.grid
        return (Side.UP, level) if prev_close < level + p.band <= close else None
    return None


@dataclass(frozen=True, slots=True)
class _Plan:
    """A trade about to be opened: which way, from which level, aiming where, stopped where."""

    side: Side
    level: float
    target: float
    stop: float
    rule: str
    flip: bool = False


def _past(side: Side, price: float, line: float) -> bool:
    """`price` is at or beyond `line` in the trade's direction (DOWN: at or below)."""
    return price <= line if side is Side.DOWN else price >= line


def run(bars: pd.DataFrame, anchor: float, p: Params) -> tuple[list[Trade], list[Skip]]:
    """E1-E7 and X1-X9 over one session's 1-minute bars, from the 3rd candle on."""
    o = bars["open"].to_numpy(float)
    h = bars["high"].to_numpy(float)
    lo = bars["low"].to_numpy(float)
    c = bars["close"].to_numpy(float)
    times = pd.DatetimeIndex(bars.index)
    n = len(bars)
    start = times[0] if n else None
    trades: list[Trade] = []
    skips: list[Skip] = []
    cur: tuple[_Plan, int] | None = None  # the open trade and its entry candle
    pending: tuple[Side, float, int] | None = None  # E6: a signal waiting for the next candle

    def tp_of(plan: _Plan) -> float:
        """X5: the take-profit, `near` points before the target."""
        return plan.target + p.near if plan.side is Side.DOWN else plan.target - p.near

    def zone_of(plan: _Plan) -> float:
        """X8: the near edge of the target's range."""
        return plan.target + p.band if plan.side is Side.DOWN else plan.target - p.band

    def close(i: int, px: float, outcome: Outcome, exit_rule: str = "") -> None:
        assert cur is not None
        plan, j = cur
        trades.append(
            Trade(
                plan.side, plan.level, plan.target, tp_of(plan), plan.stop,
                times[j], c[j], times[i], px, outcome, plan.rule, plan.flip, exit_rule,
            )
        )  # fmt: skip

    def grid_plan(side: Side, level: float, rule: str) -> _Plan:
        """E1: on to the next level, stopped at the broken one."""
        target = level - p.grid if side is Side.DOWN else level + p.grid
        return _Plan(side, level, target, level, rule)

    def blocked(i: int, plan: _Plan) -> tuple[str, str] | None:
        """E3-E5 and X5 for an entry at candle i's close; None when the trade can be taken."""
        minutes = (times[i] - start).total_seconds() / 60 if start is not None else 0
        clock = times[i].hour * 60 + times[i].minute
        if minutes < p.watch:
            return ("E3", f"inside the {p.watch}-minute opening watch")
        if p.cutoff and clock >= CUTOFF:
            return ("E4", "at or after the 15:00 entry cutoff")
        if p.side != "both" and plan.side.value != p.side:
            return ("E5", f"only {'buys' if p.side == 'up' else 'sells'} are taken")
        if _past(plan.side, c[i], tp_of(plan)):
            return ("X5", "the close is already at the take-profit")
        if p.zone_close and _past(plan.side, c[i], zone_of(plan)):
            return ("X8", "the close is already inside the target's range")
        if _past(plan.side, plan.stop, c[i]):  # the close is at or back past the stop
            return ("X2", "the close is already at the stop")
        reward = abs(tp_of(plan) - c[i])
        if p.min_reward and reward < p.min_reward:
            return ("E7", f"the take-profit is only {reward:.2f} pts away (min {p.min_reward:g})")
        return None

    def confirm(i: int, side: Side, level: float) -> _Plan | tuple[str, str]:
        """E6: what the candle after a signal (candle i) makes of it."""
        color = Color.GREEN if c[i] > o[i] else Color.RED if c[i] < o[i] else Color.DOJI
        if color is Color.DOJI:
            return ("E6", "the next candle is a doji")
        agrees = (color is Color.RED) == (side is Side.DOWN)
        if agrees:
            return grid_plan(side, level, "E6")
        if p.confirm == "same":
            return ("E6", "the next candle went the other way")
        # follow: bet the next candle's way, back to the broken level; wrong past the next level beyond it
        back = Side.UP if side is Side.DOWN else Side.DOWN
        stop = level - p.grid if side is Side.DOWN else level + p.grid
        return _Plan(back, level, level, stop, "E6", flip=True)

    for i in range(2, n):
        exited = False
        if cur is not None:
            plan, j = cur
            down = plan.side is Side.DOWN
            hit = lo[i] <= tp_of(plan) if down else h[i] >= tp_of(plan)
            if p.zone_close:  # X8: and the close inside the target's range
                hit = hit and _past(plan.side, c[i], zone_of(plan))
            stop = c[i] >= plan.stop if down else c[i] <= plan.stop
            wick = p.wick_stop and (h[i] >= plan.stop if down else lo[i] <= plan.stop)  # X9
            # X6: a resting stop order `max_loss` points from the entry, filled when a wick reaches it
            hard = (c[j] + p.max_loss if down else c[j] - p.max_loss) if p.max_loss else None
            if hard is not None and (h[i] >= hard if down else lo[i] <= hard):
                # a gap past it fills at the open; a candle touching it and the take-profit counts as a
                # stop, since 1-minute candles can't tell which came first
                close(i, max(hard, o[i]) if down else min(hard, o[i]), Outcome.STOP, "X6")
                cur, exited = None, True
            elif hit:  # X1/X5 (X3: wins a tie with the stop)
                if p.close_book:  # X7: at the close; a loss if that is behind the entry
                    behind = c[i] > c[j] if down else c[i] < c[j]
                    close(i, c[i], Outcome.STOP if behind else Outcome.TARGET, "X7")
                else:
                    close(i, tp_of(plan), Outcome.TARGET)
                cur, exited = None, True
            elif stop or wick:  # X2, or X9: a wick reached the stop
                close(i, c[i], Outcome.STOP, "" if stop else "X9")
                cur, exited = None, True

        entered = False
        if pending is not None:  # E6: this candle decides the signal before it
            side, level, _ = pending
            pending = None
            made = confirm(i, side, level)
            reason = made if isinstance(made, tuple) else blocked(i, made)
            if reason is not None:
                skips.append(Skip(side, level, times[i], float(c[i]), *reason))
            else:
                assert isinstance(made, _Plan)
                cur, entered = (made, i), True

        sig = signal(anchor, p, o[i], c[i - 1], c[i])
        if sig is None:
            continue
        side, level = sig
        if cur is not None or exited:
            why = (
                "a trade was entered on this candle"
                if entered
                else "a trade is already open"
                if cur is not None
                else "a trade closed on this candle"
            )
            skips.append(Skip(side, level, times[i], float(c[i]), "E2", why))
            continue
        if p.confirm != "off":  # E6: wait for the next candle
            if i == n - 1:
                skips.append(Skip(side, level, times[i], float(c[i]), "E6", "no candle after it"))
            else:
                pending = (side, level, i)
            continue
        plan = grid_plan(side, level, "E1")
        reason = blocked(i, plan)
        if reason is not None:
            skips.append(Skip(side, level, times[i], float(c[i]), *reason))
            continue
        cur = (plan, i)

    if cur is not None:  # X4
        close(n - 1, c[-1], Outcome.EOD)
    return trades, skips
