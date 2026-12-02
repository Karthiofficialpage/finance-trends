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


class RuleSetOut(BaseModel):
    id: str
    name: str
    description: str
    rule_ids: list[str]
    is_default: bool
    tracks_zones: bool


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
    prev_date: date | None
    next_date: date | None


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
