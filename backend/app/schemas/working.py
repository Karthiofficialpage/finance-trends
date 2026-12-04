import datetime as dt

from pydantic import BaseModel

from app.ml.working import Color, Outcome, Side
from app.schemas.strategy import Bar


class WorkingParams(BaseModel):
    candles: str = "1m"  # which candles the day was run on: 1m, 5m or 5m-sent (not a rule)
    grid: float  # L1: points between levels
    band: float  # L2: range above and below each level
    watch: int  # E3: minutes after 09:15 with no entries
    cutoff: bool  # E4: no entries from 15:00
    side: str  # E5: "both", "up" or "down"
    near: float  # X5: near-miss distance in points (0 = off)
    confirm: str  # E6: "off", "same" or "follow"
    max_loss: float  # X6: hard stop distance from the entry (0 = off)
    min_reward: float  # E7: smallest distance to the take-profit for an entry (0 = off)
    close_book: bool = False  # X7: wins booked at the candle's close
    zone_close: bool = False  # X8: a win needs a close inside the target's range
    wick_stop: bool = False  # X9: a wick reaching the stop exits at the close


class WorkingRule(BaseModel):
    id: str
    title: str
    text: str  # plain-language explanation, with the current numbers filled in


class WorkingStage(BaseModel):
    id: str
    name: str
    summary: str
    rules: list[WorkingRule]


class WorkingRules(BaseModel):
    name: str
    tagline: str
    params: WorkingParams
    defaults: WorkingParams
    limits: dict[str, float]  # min_grid, max_grid, max_band, max_watch, max_near, max_loss, max_min_reward
    stages: list[WorkingStage]


class OpeningCandle(BaseModel):
    time: int
    open: float
    high: float
    low: float
    close: float
    color: Color


class WorkingSetup(BaseModel):
    first: OpeningCandle
    second: OpeningCandle
    anchor: float | None  # None: S3 (a doji), no starting line
    uses: str | None  # "low" or "high" of the 1st candle
    steps: list[str]  # how today's starting line was found, step by step


class WorkingLevel(BaseModel):
    price: float
    step: int  # levels from the starting line (0 = the starting line)
    upper: float
    lower: float


class WorkingDay(BaseModel):
    date: dt.date
    prev_date: dt.date | None
    next_date: dt.date | None
    params: WorkingParams
    setup: WorkingSetup | None  # None: fewer than 2 candles
    levels: list[WorkingLevel]
    bars: list[Bar]
    trades: list["WorkingTrade"]
    skipped: list["WorkingSkip"]
    summary: "WorkingSummary"
    note: str | None  # why there are no levels, if there are none


class WorkingTrade(BaseModel):
    side: Side
    level: float  # the broken level
    target: float  # X1
    stop: float  # X2: the broken level, or for an E6 flip the next level beyond it
    take_profit: float  # X5: where a win fills (the target when the near miss is 0)
    entry_time: int
    entry_price: float
    distance: float  # how far past the level the entry candle closed
    exit_time: int
    exit_price: float
    outcome: Outcome
    points: float
    minutes: int
    rule: str  # E1 on the signal candle, E6 on the next candle
    flip: bool  # E6 follow: bets back to the broken level
    exit_rule: str  # X1, X2, X4, or X6 for the max-loss hard stop
    hard_stop: float | None  # X6: the hard stop price (None when off)


class WorkingSkip(BaseModel):
    side: Side
    level: float
    time: int
    price: float
    distance: float
    rule: str
    reason: str


class WorkingSummary(BaseModel):
    trades: int
    wins: int  # X1
    stops: int  # X2
    eod: int  # X4
    points: float
    skipped: int


class PeriodRow(BaseModel):
    key: str  # 2026-11-03, 2026-11 or 2026
    label: str
    start: dt.date
    end: dt.date
    sessions: int
    traded_days: int
    green_days: int  # days that ended with points > 0
    trades: int
    wins: int
    stops: int
    eod: int
    points: float
    win_rate: float | None  # wins / trades
    avg: float | None  # points per trade
    cumulative: float  # running total of points through this row


class WorkingPerformance(BaseModel):
    view: str  # month, months or years
    title: str
    cost: float  # points charged per trade; every points figure here is net of it
    params: WorkingParams
    rows: list[PeriodRow]
    total: PeriodRow
    max_drawdown: float  # largest fall of the running points total, day by day
    best_day: PeriodRow | None
    worst_day: PeriodRow | None
