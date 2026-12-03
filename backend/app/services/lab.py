"""Strategy lab: whole-history results for named presets and for any custom set of options.

Each option set (a `LabConfig`) is replayed once over every session in the store; its trades are kept
in memory (and on disk, keyed by engine version and data) as a compact array, so scoring them for a
different cost per trade or period is instant.

Exits are booked as a live order would fill them. With the X5 near miss on, the engine closes a
winning trade at the candle's best low/high once it comes within `near_miss` of the target; live, that
is a limit order at `target -/+ near_miss`, so the lab books wins there instead (X8 makes the engine
itself fill there). Failures (X2) and end-of-day exits (X3) are at candle closes already.
"""

import hashlib
import threading
import weakref
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import asdict, dataclass, field, replace
from datetime import date
from pathlib import Path
from typing import ClassVar

import numpy as np
import numpy.typing as npt
import pandas as pd

from app.core.logging import get_logger
from app.ml.scalp import Guard, ScalpConfig, ScalpOutcome, run_scalp_day
from app.ml.strategy import (
    NO_FILTERS,
    OPENING_WATCH,
    RULESETS,
    TARGET_TOLERANCE,
    EntryFilters,
    Outcome,
    Side,
    run_day,
)
from app.services.bar_store import BarStore

logger = get_logger(__name__)

# trade columns: session index, entry minute of day, points (realistic exit, before costs), outcome
OUTCOME_CODE = {Outcome.TARGET: 0, Outcome.FAILED: 1, Outcome.EOD: 2}
Trades = npt.NDArray[np.float64]


@dataclass(frozen=True, slots=True)
class LabConfig:
    ruleset: str = "v1"
    tolerance: bool = True
    near_miss: float = TARGET_TOLERANCE
    watch: int = OPENING_WATCH
    fvg: bool = False
    fail_wait: bool = False
    filters: EntryFilters = field(default=NO_FILTERS)

    def normalized(self) -> "LabConfig":
        """X5 off ignores its distance, so every "off" config shares one cache entry."""
        near = float(self.near_miss) if self.tolerance else 0.0
        return LabConfig(
            self.ruleset, self.tolerance, near, int(self.watch), self.fvg, self.fail_wait, self.filters
        )

    @property
    def key(self) -> str:
        c = self.normalized()
        f = c.filters
        return (
            f"{c.ruleset}|x5={c.tolerance}:{c.near_miss:g}|watch={c.watch}|fvg={c.fvg}|fw={c.fail_wait}"
            f"|trend={f.trend}|win={f.entry_min}-{f.entry_max}|max={f.max_trades}|confirm={f.confirm}|rearm={f.rearm}"
            f"|qx={f.quick_exit}|cx={f.close_exit}|lf={f.limit_fill}"
            f"|cb={f.close_book}|zc={f.zone_close}|ws={f.wick_stop}|ml={f.max_loss:g}"
        )


@dataclass(frozen=True, slots=True)
class Preset:
    id: str
    name: str
    summary: str
    tag: str  # "baseline", "recommended", "alternative" or "caution"
    config: LabConfig


REC_FILTERS = EntryFilters(trend=True, entry_min=17.0, entry_max=25.0, max_trades=1)

PRESETS: tuple[Preset, ...] = (
    Preset(
        "current",
        "Current default",
        "v1 with the defaults the replay page uses: every 15-point breakout after a 30-minute watch.",
        "baseline",
        LabConfig(),
    ),
    Preset(
        "one-a-day",
        "Trend + FVG, one a day",
        "Only the first setup of the day that goes with the day's direction (E7), closes 17-25 pts past "
        "the level (E8) and leaves a fair value gap (E5), after a 90-minute watch. At most one trade (E9).",
        "recommended",
        LabConfig(watch=90, fvg=True, filters=REC_FILTERS),
    ),
    Preset(
        "trend-fvg",
        "Trend + FVG, every setup",
        "The same filters without the daily limit: about one trade a day on average, more points in total, "
        "a lower edge per trade.",
        "alternative",
        LabConfig(watch=90, fvg=True, filters=EntryFilters(trend=True, entry_min=17.0, entry_max=25.0)),
    ),
    Preset(
        "trend-only",
        "Trend filter only",
        "v1 with only the day-direction filter (E7) added. The simplest change that helps.",
        "alternative",
        LabConfig(filters=EntryFilters(trend=True)),
    ),
    Preset(
        "fvg-only",
        "Fair value gap only",
        "v1 with only the fair value gap filter (E5).",
        "alternative",
        LabConfig(fvg=True),
    ),
    Preset(
        "e10-same",
        "Next candle, same color",
        "v1 with E10 in 'same' mode: a breakout is entered on the next candle's close only if that candle "
        "has the signal's color. A third fewer trades and the win rate up about 7 points (59% in 2026), but "
        "still short of break-even after costs.",
        "alternative",
        LabConfig(filters=EntryFilters(confirm="same")),
    ),
    Preset(
        "e10-follow",
        "Next candle, follow its color",
        "v1 with E10 in 'follow' mode: enter the way the next candle went; when it turns against the signal, "
        "bet back to the broken level, stopped only past the next 50-pt level. Wins about 62% of trades (65% "
        "in 2026), but the small reversal wins do not cover the bigger losses.",
        "caution",
        LabConfig(filters=EntryFilters(confirm="follow")),
    ),
    Preset(
        "trend-same",
        "Trend + next candle",
        "E7 trend with the day plus E10 'same': the best points per trade of the E10 options without a "
        "daily limit, at about 4 trades a day.",
        "alternative",
        LabConfig(filters=EntryFilters(trend=True, confirm="same")),
    ),
    Preset(
        "one-a-day-same",
        "One a day + next candle",
        "The recommended one-a-day filters, then E10 'same' on top: the win rate rises to about 59%, with "
        "fewer trades and a bit less per trade; weaker than one-a-day alone in 2025-2026.",
        "alternative",
        LabConfig(watch=90, fvg=True, filters=replace(REC_FILTERS, confirm="same")),
    ),
    Preset(
        "follow-rearm",
        "Follow + re-arm, ±3 target",
        "The Dec 2 replay view: v1, E4 30 min, E10 follow (reversals stopped only past the next level), E11 "
        "re-arm after target, X5 at 3 pts. Wins 55-65% of trades every year, but the losses are bigger than "
        "the wins: after costs it is down in all 12 years (-0.7 pts a trade in 2026).",
        "caution",
        LabConfig(near_miss=3.0, filters=EntryFilters(confirm="follow", rearm=True)),
    ),
    Preset(
        "close-target",
        "High win rate, closer target",
        "The one-a-day filters with the take-profit 15 pts closer (X5 at 15). More than 60% of trades win, "
        "but the wins shrink so much that it barely makes money.",
        "caution",
        LabConfig(near_miss=15.0, watch=90, fvg=True, filters=REC_FILTERS),
    ),
    Preset(
        "v2",
        "v2, 15-20 entry window",
        "Rule set v2 with the replay page's defaults, for comparison.",
        "baseline",
        LabConfig(ruleset="v2"),
    ),
)
PRESET_IDS = {p.id: p for p in PRESETS}


@dataclass(frozen=True, slots=True)
class LabScalpConfig:
    """A scalp (`app.ml.scalp`) run next to the grid preset `grid`, which its guard (SC5) watches."""

    scalp: ScalpConfig = field(default_factory=ScalpConfig)
    grid: str = "one-a-day"

    @property
    def key(self) -> str:
        return f"{self.scalp.key}|grid={PRESET_IDS[self.grid].config.key}"


@dataclass(frozen=True, slots=True)
class ScalpPreset:
    id: str
    name: str
    summary: str
    tag: str
    config: LabScalpConfig


SCALPS: tuple[ScalpPreset, ...] = (
    ScalpPreset(
        "late-orb",
        "Late range breakout, ±15",
        "Opening range 09:15-09:29; after 10:15 the first close above its high buys, below its low sells. "
        "+15 take-profit, -15 stop. No scalp while the grid trade is open.",
        "recommended",
        LabScalpConfig(),
    ),
    ScalpPreset(
        "late-orb-20-10",
        "Late range breakout, +20 / -10",
        "The same entry with a wider target and a tighter stop: fewer wins, bigger ones.",
        "alternative",
        LabScalpConfig(ScalpConfig(take_profit=20.0, stop=10.0)),
    ),
    ScalpPreset(
        "late-orb-no-guard",
        "Late range breakout, no guard",
        "±15 without the guard: scalps even while a grid trade is open, in either direction.",
        "alternative",
        LabScalpConfig(ScalpConfig(guard=Guard.NONE)),
    ),
    ScalpPreset(
        "early-orb",
        "Range breakout from 09:30",
        "±15 on the first break of the range, without waiting for 10:15. Early breaks are mostly false.",
        "caution",
        LabScalpConfig(ScalpConfig(start=15)),
    ),
)
SCALP_IDS = {p.id: p for p in SCALPS}
SCALP_OUTCOME = {ScalpOutcome.TARGET: 0, ScalpOutcome.STOP: 1, ScalpOutcome.EOD: 2}
COMBINED = ("one-a-day", "late-orb")  # the grid preset and the scalp shown together


@dataclass(frozen=True, slots=True)
class Metrics:
    sessions: int
    trades: int
    trades_per_day: float
    active_days: float  # % of sessions with at least one trade
    win_rate: float  # % of trades that made money after costs
    avg_win: float
    avg_loss: float
    per_trade: float
    net_points: float
    green_days: float  # % of active days that ended up
    green_months: float  # % of months with trades that ended up
    years_up: int
    years: int
    max_drawdown: float
    equity: list[tuple[str, float]]  # (YYYY-MM, cumulative points at the month's end)
    by_year: list[tuple[int, float]]


def _realistic_points(
    t_side: Side, entry: float, target: float, points: float, outcome: Outcome, tol: float
) -> float:
    if outcome is not Outcome.TARGET or tol == 0:
        return points
    exit_ = target - tol if t_side is Side.UP else target + tol
    return round((exit_ - entry) if t_side is Side.UP else (entry - exit_), 2)


def replay(store: BarStore, config: LabConfig) -> Trades:
    """Every trade of `config` over all sessions in `store`, as a (n, 4) array (see module doc)."""
    c = config.normalized()
    f = c.filters
    rs = RULESETS[c.ruleset]
    rows: list[tuple[float, float, float, float]] = []
    for di, d in enumerate(store.days):
        res = run_day(
            store.bars(d),
            rs,
            c.tolerance,
            c.near_miss,
            c.watch,
            c.fvg,
            c.fail_wait,
            f.trend,
            f.entry_min,
            f.entry_max,
            f.max_trades,
            f.confirm,
            f.rearm,
            f.quick_exit,
            f.close_exit,
            f.limit_fill,
            f.close_book,
            f.zone_close,
            f.wick_stop,
            f.max_loss,
        )
        if res is None:
            continue
        for t in res.trades:
            pts = (  # X9 books wins at the candle close already
                t.points
                if f.close_book
                else _realistic_points(t.side, t.entry_price, t.target, t.points, t.outcome, c.near_miss)
            )
            rows.append((di, t.entry_time.hour * 60 + t.entry_time.minute, pts, OUTCOME_CODE[t.outcome]))
    return np.array(rows, dtype=float).reshape(-1, 4)


def replay_scalp(store: BarStore, config: LabScalpConfig) -> Trades:
    """Every scalp of `config` over all sessions, in the same (n, 4) layout as `replay`."""
    g = PRESET_IDS[config.grid].config.normalized()
    guarded = config.scalp.guard is not Guard.NONE
    rows: list[tuple[float, float, float, float]] = []
    for di, d in enumerate(store.days):
        bars = store.bars(d)
        grid_trades = []
        if guarded:
            f = g.filters
            res = run_day(
                bars,
                RULESETS[g.ruleset],
                g.tolerance,
                g.near_miss,
                g.watch,
                g.fvg,
                g.fail_wait,
                f.trend,
                f.entry_min,
                f.entry_max,
                f.max_trades,
                f.confirm,
                f.rearm,
                f.quick_exit,
                f.close_exit,
                f.limit_fill,
                f.close_book,
                f.zone_close,
                f.wick_stop,
                f.max_loss,
            )
            grid_trades = res.trades if res is not None else []
        for t in run_scalp_day(bars, config.scalp, grid_trades):
            rows.append(
                (di, t.entry_time.hour * 60 + t.entry_time.minute, t.points, SCALP_OUTCOME[t.outcome])
            )
    return np.array(rows, dtype=float).reshape(-1, 4)


def combine(*trades: Trades) -> Trades:
    """Trades of strategies run side by side, in time order."""
    t = np.concatenate(trades) if trades else np.empty((0, 4))
    return t[np.lexsort((t[:, 1], t[:, 0]))]


def score(store: BarStore, trades: Trades, cost: float, since: date | None = None) -> Metrics:
    days = store.days
    first = 0 if since is None else next((i for i, d in enumerate(days) if d >= since), len(days))
    sessions = len(days) - first
    t = trades[trades[:, 0] >= first]
    p = t[:, 2] - cost
    n = len(p)
    day_idx = t[:, 0].astype(int)
    months = np.array([f"{days[i]:%Y-%m}" for i in day_idx]) if n else np.array([], dtype=str)
    years = np.array([days[i].year for i in day_idx], dtype=int)
    by_day = pd.Series(p).groupby(day_idx).sum() if n else pd.Series(dtype=float)
    by_month = pd.Series(p).groupby(months).sum() if n else pd.Series(dtype=float)
    by_year = pd.Series(p).groupby(years).sum() if n else pd.Series(dtype=float)
    curve = np.r_[0.0, np.cumsum(p)]
    wins, losses = p[p > 0], p[p <= 0]
    return Metrics(
        sessions=sessions,
        trades=n,
        trades_per_day=round(n / sessions, 2) if sessions else 0.0,
        active_days=round(100 * len(by_day) / sessions, 1) if sessions else 0.0,
        win_rate=round(100 * len(wins) / n, 1) if n else 0.0,
        avg_win=round(float(wins.mean()), 2) if len(wins) else 0.0,
        avg_loss=round(float(losses.mean()), 2) if len(losses) else 0.0,
        per_trade=round(float(p.mean()), 2) if n else 0.0,
        net_points=round(float(p.sum()), 1),
        green_days=round(100 * float((by_day > 0).mean()), 1) if len(by_day) else 0.0,
        green_months=round(100 * float((by_month > 0).mean()), 1) if len(by_month) else 0.0,
        years_up=int((by_year > 0).sum()),
        years=len(by_year),
        max_drawdown=round(float((np.maximum.accumulate(curve) - curve).max()), 1),
        equity=[(str(m), round(float(v), 1)) for m, v in by_month.cumsum().items()],
        by_year=[(int(str(y)), round(float(v), 1)) for y, v in by_year.items()],
    )


class Lab:
    """Replays configs for one `BarStore`, one at a time in a background thread, and keeps the trades."""

    _labs: ClassVar["weakref.WeakKeyDictionary[BarStore, Lab]"] = weakref.WeakKeyDictionary()
    _labs_lock: ClassVar[threading.Lock] = threading.Lock()

    def __init__(self, store: BarStore, cache_dir: Path | None, engine: str) -> None:
        self.store = store
        self.cache_dir = cache_dir
        self._pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="lab")
        self._jobs: dict[str, Future[Trades]] = {}
        self._lock = threading.Lock()
        days = store.days
        sig = f"{engine}|{len(days)}|{days[0] if days else ''}|{days[-1] if days else ''}"
        self._data_sig = hashlib.sha256(sig.encode()).hexdigest()[:16]

    @classmethod
    def for_store(cls, store: BarStore, cache_dir: Path | None, engine: str) -> "Lab":
        with cls._labs_lock:
            lab = cls._labs.get(store)
            if lab is None:
                lab = cls._labs[store] = cls(store, cache_dir, engine)
            return lab

    @classmethod
    def close_for(cls, store: BarStore) -> None:
        """Stop the replays queued for `store` (its data was replaced)."""
        with cls._labs_lock:
            lab = cls._labs.pop(store, None)
        if lab is not None:
            lab._pool.shutdown(wait=False, cancel_futures=True)

    def _path(self, key: str) -> Path | None:
        if self.cache_dir is None:
            return None
        h = hashlib.sha256(f"{self._data_sig}|{key}".encode()).hexdigest()[:20]
        return self.cache_dir / "lab" / f"{h}.npy"

    def _compute(self, config: "LabConfig | LabScalpConfig") -> Trades:
        path = self._path(config.key)
        if path is not None and path.exists():
            try:
                loaded: Trades = np.load(path)
                return loaded
            except (OSError, ValueError):
                logger.warning("Ignoring unreadable lab cache %s", path)
        trades = (
            replay(self.store, config) if isinstance(config, LabConfig) else replay_scalp(self.store, config)
        )
        if path is not None:
            path.parent.mkdir(parents=True, exist_ok=True)
            np.save(path, trades)
        logger.info("Lab replayed %s: %s trades", config.key, len(trades), extra={"lab_key": config.key})
        return trades

    def submit(self, config: "LabConfig | LabScalpConfig") -> Future[Trades]:
        key = config.key
        with self._lock:
            job = self._jobs.get(key)
            if job is None or (job.done() and job.exception() is not None):
                job = self._jobs[key] = self._pool.submit(self._compute, config)
            return job

    def trades(self, config: "LabConfig | LabScalpConfig") -> Trades:
        return self.submit(config).result()

    def warm(self) -> None:
        """Queue every preset, so the lab page is ready when it is opened."""
        for p in PRESETS:
            self.submit(p.config)
        for sp in SCALPS:
            self.submit(sp.config)

    def evaluate(
        self, config: "LabConfig | LabScalpConfig", cost: float, since: date | None = None
    ) -> Metrics:
        return score(self.store, self.trades(config), cost, since)


def config_dict(config: LabConfig) -> dict[str, object]:
    c = config.normalized()
    return {k: v for k, v in asdict(c).items() if k != "filters"} | asdict(c.filters)


def scalp_config_dict(config: LabScalpConfig) -> dict[str, object]:
    return asdict(config.scalp) | {"guard": config.scalp.guard.value, "grid": config.grid}
