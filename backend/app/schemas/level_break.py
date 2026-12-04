import datetime as dt

from pydantic import BaseModel

from app.schemas.strategy import Bar
from app.schemas.working import (
    PeriodRow,
    WorkingLevel,
    WorkingSetup,
    WorkingSkip,
    WorkingStage,
    WorkingSummary,
    WorkingTrade,
)


class LevelBreakParams(BaseModel):
    candles: str = "1m"  # which candles the day was run on: 1m, 5m or 5m-sent (not a rule)
    grid: float  # L1
    band: float  # L2
    watch: int  # B5: minutes after 09:15 with no entries
    cutoff: bool  # B5: no entries from 15:00
    side: str  # "both", "up" or "down"
    body_cross: bool  # B2: the break candle's body crosses the range line
    same_candle: bool  # B2: the touching candle may itself be the break
    direction: str  # B4: "color", "fade" or "break"
    target: str  # T1: "level", "edge" or "points"
    target_pts: float  # T1 when target is "points"
    after: int  # T2: candles before the time exit can run (0 = off)
    stop: float  # T3: stop loss in points (0 = off)
    range_stop: bool  # T4


class LevelBreakRules(BaseModel):
    name: str
    tagline: str
    params: LevelBreakParams
    defaults: LevelBreakParams
    limits: dict[str, float]  # min_grid, max_grid, max_watch, max_after, max_stop, max_target_pts
    stages: list[WorkingStage]


class LevelBreakDay(BaseModel):
    """One session under Level Break, in the Working Strategy's shape so the same chart and tables draw it."""

    date: dt.date
    prev_date: dt.date | None
    next_date: dt.date | None
    params: LevelBreakParams
    setup: WorkingSetup | None
    levels: list[WorkingLevel]
    bars: list[Bar]
    trades: list[WorkingTrade]  # rule "B4"; flip: bets back toward the broken level; exit_rule T1-T4 or EOD
    skipped: list[WorkingSkip]
    summary: WorkingSummary  # wins: T1, stops: T2-T4, eod: EOD
    note: str | None


class LevelBreakPerformance(BaseModel):
    view: str
    title: str
    cost: float
    params: LevelBreakParams
    rows: list[PeriodRow]
    total: PeriodRow
    max_drawdown: float
    best_day: PeriodRow | None
    worst_day: PeriodRow | None
