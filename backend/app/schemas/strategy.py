from datetime import date

from pydantic import BaseModel

from app.ml.strategy import Color, Outcome, Side
from app.ml.zones import ZoneEnd, ZoneKind


class Bar(BaseModel):
    time: int  # IST wall-clock as epoch seconds
    open: float
    high: float
    low: float
    close: float


class TradeOut(BaseModel):
    side: Side
    level: float
    target: float
    entry_time: int
    entry_price: float
    trigger_distance: float  # how far past the level the trigger candle closed
    exit_time: int
    exit_price: float
    outcome: Outcome
    points: float
    minutes: int
    rule: str  # E1 grid entry, R4 third-occurrence bet
    exit_rule: str = ""  # "X6" quick exit, "X7" close in the take-profit range
    take_profit: float  # X5: the limit price a win fills at (the target when X5 is off)


class SkipOut(BaseModel):
    side: Side
    level: float
    time: int
    price: float
    trigger_distance: float
    rule: str
    reason: str


class ZoneOccurrenceOut(BaseModel):
    time: int
    price: float
    n: int


class ZoneOut(BaseModel):
    kind: ZoneKind
    top: float
    bottom: float
    start: int
    end: int
    end_reason: ZoneEnd
    occurrences: list[ZoneOccurrenceOut]


class DaySummary(BaseModel):
    date: date
    combo: tuple[Color, Color] | None
    trades: int
    right: int
    wrong: int
    eod: int
    skipped: int
    skipped_by_rule: dict[str, int]
    net_points: float
    win_rate: float | None  # right / (right + wrong)


class StrategyRules(BaseModel):
    grid: float
    trigger: float
    max_trigger_distance: float | None
    target_tolerance: float  # X5 near-miss distance in points: 0 when switched off
    opening_watch: int = 0  # E4: minutes after the open with no entries, 0 = off
    fair_value_gap: bool = False  # E5: entries need a fair value gap in their direction
    fail_wait: bool = False  # E6: after a failed trade, wait for a target 50 pts away to be touched
    trend: bool = False  # E7: grid entries only in the direction of price vs the day's open
    entry_min: float | None = None  # E8: entry window, pts past the level (None = no bound)
    entry_max: float | None = None
    max_trades: int = 0  # E9: entries a day, 0 = no limit
    confirm: str = "off"  # E10: next-candle confirmation, "off", "same" or "follow"
    rearm: bool = False  # E11: re-arm a level only after price touches it again
    quick_exit: bool = False  # X6: close if the candle after the entry closes against the trade
    close_exit: bool = False  # X7: a win needs a close at/past the take-profit
    limit_fill: bool = False  # X8: a win fills at the take-profit, not the low/high
    close_book: bool = False  # X9: a win is booked at its candle's close
    zone_close: bool = False  # X10: a win needs a close inside the target's ±15 range
    wick_stop: bool = False  # X11: a wick reaching the wrong line exits at the close
    max_loss: float = 0.0  # X12: hard stop this many pts from the entry (0 = off)


class RuleSetOut(BaseModel):
    id: str
    name: str
    description: str
    rule_ids: list[str]
    is_default: bool
    tracks_zones: bool


class ScalpTradeOut(BaseModel):
    side: Side
    entry_time: int
    entry_price: float
    take_profit: float  # price
    stop: float  # price
    exit_time: int
    exit_price: float
    outcome: str  # target, stop or eod
    points: float
    minutes: int


class ScalpDayOut(BaseModel):
    """The separate scalp strategy (SC1-SC5) on this day, guarded against this page's grid trades."""

    top: float  # SC1 opening range
    bottom: float
    range_start: int
    range_end: int
    trade_from: int  # SC2: breakouts trade from this candle
    take_profit: float  # SC3 bracket in points
    stop: float
    guard: str  # SC5
    trades: list[ScalpTradeOut]
    net_points: float


class LevelBreakTradeOut(BaseModel):
    side: Side
    level: float  # the broken level
    entry_time: int
    entry_price: float
    take_profit: float  # T1 target price
    stop: float | None  # T3 stop-loss price (None when off)
    exit_time: int
    exit_price: float
    outcome: str  # target, stop or eod
    exit_rule: str  # T1 target, T2 time exit, T3 stop loss, T4 range stop, EOD
    flip: bool  # against the break: a bet back toward the broken level
    points: float
    minutes: int


class LevelBreakDayOut(BaseModel):
    """Level Break (B1-B5, T1-T5) on this day, on the Working Strategy's starting line and grid."""

    anchor: float
    params: dict[str, str | float | int | bool]  # the settings it ran with
    trades: list[LevelBreakTradeOut]
    net_points: float


class DayDetail(BaseModel):
    ruleset: str
    tolerance: bool
    summary: DaySummary
    anchor: float | None
    anchor_source: str | None
    note: str | None
    rules: StrategyRules
    levels: list[float]
    bars: list[Bar]
    trades: list[TradeOut]
    skipped: list[SkipOut]
    zones: list[ZoneOut]
    scalp: ScalpDayOut | None = None
    level_break: LevelBreakDayOut | None = None
    prev_date: date | None
    next_date: date | None


class LiveOut(BaseModel):
    """The latest session so far: the strategy on its closed minutes, plus the minute still forming."""

    market: str  # "pre" (before 09:15 IST), "open" or "closed"
    fetched_at: int  # IST wall-clock as epoch seconds, like bar times
    session_date: date | None
    detail: DayDetail | None  # None when Yahoo has no bars for the session yet
    forming: Bar | None  # the minute still forming, while the market is open


class DaysIndex(BaseModel):
    first: date | None
    last: date | None
    count: int
    days: list[date]


class MonthSummary(BaseModel):
    ruleset: str
    tolerance: bool
    target_tolerance: float  # X5 near-miss distance in points: 0 when switched off
    opening_watch: int = 0  # E4: minutes after the open with no entries, 0 = off
    fair_value_gap: bool = False  # E5: entries need a fair value gap in their direction
    fail_wait: bool = False  # E6: after a failed trade, wait for a target 50 pts away to be touched
    trend: bool = False  # E7
    entry_min: float | None = None  # E8
    entry_max: float | None = None
    max_trades: int = 0  # E9
    confirm: str = "off"  # E10
    rearm: bool = False  # E11
    quick_exit: bool = False  # X6
    close_exit: bool = False  # X7: a win needs a close at/past the take-profit
    limit_fill: bool = False  # X8: a win fills at the take-profit, not the low/high
    close_book: bool = False  # X9: a win is booked at its candle's close
    zone_close: bool = False  # X10: a win needs a close inside the target's ±15 range
    wick_stop: bool = False  # X11: a wick reaching the wrong line exits at the close
    max_loss: float = 0.0  # X12: hard stop this many pts from the entry (0 = off)
    month: str
    days: list[DaySummary]
    trades: int
    right: int
    wrong: int
    eod: int
    skipped: int
    net_points: float


class RuleOut(BaseModel):
    id: str
    title: str
    detail: str
    added: date
    note: str | None
    rulesets: list[str]  # rule sets that enforce this rule (all of them for an optional rule)
    optional: bool = False  # on/off switch (`tolerance` query param for X5), independent of the rule set


class CategoryOut(BaseModel):
    id: str
    name: str
    summary: str
    rules: list[RuleOut]


class RuleBookOut(BaseModel):
    engine: str  # changes whenever the strategy code or rule book changes; use it as a cache key
    default_ruleset: str
    rulesets: list[RuleSetOut]
    categories: list[CategoryOut]


class LabConfigOut(BaseModel):
    ruleset: str
    tolerance: bool
    near_miss: float  # X5 distance, 0 when X5 is off
    watch: int
    fvg: bool
    fail_wait: bool
    trend: bool
    entry_min: float | None
    entry_max: float | None
    max_trades: int
    confirm: str = "off"
    rearm: bool = False
    quick_exit: bool = False
    close_exit: bool = False  # X7: a win needs a close at/past the take-profit
    limit_fill: bool = False  # X8: a win fills at the take-profit, not the low/high
    close_book: bool = False  # X9: a win is booked at its candle's close
    zone_close: bool = False  # X10: a win needs a close inside the target's ±15 range
    wick_stop: bool = False  # X11: a wick reaching the wrong line exits at the close
    max_loss: float = 0.0  # X12: hard stop this many pts from the entry (0 = off)


class EquityPoint(BaseModel):
    month: str  # YYYY-MM
    points: float  # cumulative, after costs


class YearPoints(BaseModel):
    year: int
    points: float


class LabMetricsOut(BaseModel):
    sessions: int
    trades: int
    trades_per_day: float
    active_days: float  # % of sessions with a trade
    win_rate: float  # % of trades that made money after costs
    avg_win: float
    avg_loss: float
    per_trade: float
    net_points: float
    green_days: float  # % of days with trades that ended up
    green_months: float
    years_up: int
    years: int
    max_drawdown: float
    equity: list[EquityPoint]
    by_year: list[YearPoints]


class LabPresetOut(BaseModel):
    id: str
    name: str
    summary: str
    tag: str  # baseline, recommended, alternative, caution
    config: LabConfigOut
    metrics: LabMetricsOut


class ScalpConfigOut(BaseModel):
    take_profit: float  # SC3
    stop: float
    range_minutes: int  # SC1
    start: int  # SC2: minutes after the open
    cutoff: str  # SC4: HH:MM
    guard: str  # SC5: none, same or flat
    grid: str  # id of the grid preset the guard watches


class LabScalpOut(BaseModel):
    id: str
    name: str
    summary: str
    tag: str
    config: ScalpConfigOut
    metrics: LabMetricsOut


class LabCombinedOut(BaseModel):
    """A grid preset and a scalp traded side by side, as one account."""

    grid: str  # preset id
    scalp: str  # scalp id
    metrics: LabMetricsOut


class LabOut(BaseModel):
    engine: str
    cost: float  # points charged per trade
    since: date | None
    first: date | None  # first and last session in the data
    last: date | None
    presets: list[LabPresetOut]
    scalps: list[LabScalpOut]
    combined: LabCombinedOut


class LabEvalOut(BaseModel):
    cost: float
    since: date | None
    config: LabConfigOut
    metrics: LabMetricsOut
