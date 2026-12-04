import re
from datetime import date
from typing import Annotated, Literal

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Query, Request

from app.core.config import get_settings
from app.ml import level_break as lb_module
from app.ml.scalp import ScalpConfig
from app.ml.strategy import (
    DEFAULT_RULESET,
    MAX_ENTRY_DISTANCE,
    MAX_LOSS,
    MAX_OPENING_WATCH,
    MAX_TARGET_TOLERANCE,
    MAX_TRADES_PER_DAY,
    OPENING_WATCH,
    RULESETS,
    TARGET_TOLERANCE,
    EntryFilters,
)
from app.schemas.strategy import (
    Bar,
    DayDetail,
    DaysIndex,
    LabEvalOut,
    LabOut,
    LiveOut,
    MonthSummary,
    RuleBookOut,
)
from app.services.bar_store import BarStore
from app.services.lab import SCALP_IDS, Lab, LabConfig
from app.services.live import LiveFeed
from app.services.strategy_view import (
    _epoch,
    day_detail,
    engine_version,
    lab_evaluate,
    lab_presets,
    month_summary,
    rulebook,
)
from app.services.tradingview import TvBars

router = APIRouter(prefix="/strategy", tags=["strategy"])

MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def get_store(request: Request) -> BarStore:
    store: BarStore = request.app.state.bars
    return store


def get_ruleset(
    ruleset: Annotated[str, Query(description="Rule set id, e.g. v1 or v2")] = DEFAULT_RULESET,
) -> str:
    if ruleset not in RULESETS:
        raise HTTPException(
            status_code=422, detail=f"Unknown rule set '{ruleset}'. Use one of: {', '.join(RULESETS)}"
        )
    return ruleset


Store = Annotated[BarStore, Depends(get_store)]
RuleSetId = Annotated[str, Depends(get_ruleset)]
Tolerance = Annotated[
    bool,
    Query(description="Rule X5 on/off: a low/high within `near_miss` pts of the target counts as a touch"),
]
NearMiss = Annotated[
    float,
    Query(
        ge=0, le=MAX_TARGET_TOLERANCE, description="Rule X5 distance in points (used when `tolerance` is on)"
    ),
]

Watch = Annotated[
    int,
    Query(
        ge=0, le=MAX_OPENING_WATCH, description="Rule E4: minutes after the open with no entries (0 = off)"
    ),
]

Fvg = Annotated[
    bool,
    Query(description="Rule E5 on/off: a grid entry needs a fair value gap in its direction"),
]

FailWait = Annotated[
    bool,
    Query(
        description="Rule E6 on/off: after a failed trade, no entries until a target 50 pts away is touched"
    ),
]


def get_filters(
    trend: Annotated[
        bool, Query(description="Rule E7 on/off: grid entries only with the day (price vs its open)")
    ] = False,
    entry_min: Annotated[
        float | None,
        Query(ge=0, le=MAX_ENTRY_DISTANCE, description="Rule E8: the least pts past the level for an entry"),
    ] = None,
    entry_max: Annotated[
        float | None,
        Query(ge=0, le=MAX_ENTRY_DISTANCE, description="Rule E8: the most pts past the level for an entry"),
    ] = None,
    max_trades: Annotated[
        int, Query(ge=0, le=MAX_TRADES_PER_DAY, description="Rule E9: entries a day (0 = no limit)")
    ] = 0,
    confirm: Annotated[
        Literal["off", "same", "follow"],
        Query(
            description="Rule E10: decide a grid entry on the next candle: 'same' enters only if its color "
            "agrees, 'follow' enters in its color's direction"
        ),
    ] = "off",
    rearm: Annotated[
        bool,
        Query(description="Rule E11: after a target, wait for price to touch the level again"),
    ] = False,
    quick_exit: Annotated[
        bool,
        Query(description="Rule X6: close the trade if the candle after the entry closes against it"),
    ] = False,
    close_exit: Annotated[
        bool,
        Query(
            description="Rule X7: a win needs a candle close at/past the X5 take-profit; exit at that close"
        ),
    ] = False,
    limit_fill: Annotated[
        bool,
        Query(description="Rule X8: a win fills at the X5 take-profit (limit order), not the low/high"),
    ] = False,
    close_book: Annotated[
        bool,
        Query(
            description="Rule X9 (default on): book a win at its candle's close, Wrong if behind the entry"
        ),
    ] = True,
    zone_close: Annotated[
        bool,
        Query(description="Rule X10: a win also needs a candle close inside the target's ±15 range"),
    ] = False,
    wick_stop: Annotated[
        bool,
        Query(description="Rule X11: a wick reaching the wrong line exits at that candle's close"),
    ] = False,
    max_loss: Annotated[
        float,
        Query(ge=0, le=MAX_LOSS, description="Rule X12: hard stop this many pts from the entry (0 = off)"),
    ] = 0.0,
) -> EntryFilters:
    if entry_min is not None and entry_max is not None and entry_min > entry_max:
        raise HTTPException(status_code=422, detail="entry_min must not be above entry_max")
    return EntryFilters(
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


Filters = Annotated[EntryFilters, Depends(get_filters)]


def get_scalp(
    scalp: Annotated[str, Query(description="Scalp preset id from the lab, e.g. late-orb")] = "late-orb",
) -> ScalpConfig:
    if scalp not in SCALP_IDS:
        raise HTTPException(
            status_code=422, detail=f"Unknown scalp '{scalp}'. Use one of: {', '.join(SCALP_IDS)}"
        )
    return SCALP_IDS[scalp].config.scalp


Scalp = Annotated[ScalpConfig, Depends(get_scalp)]


def get_level_break(
    lb: Annotated[bool, Query(description="Draw Level Break (B1-B5, T1-T5) next to the grid")] = False,
    lb_direction: Annotated[Literal["color", "fade", "break"], Query(description="B4: side from")] = "color",
    lb_target: Annotated[Literal["level", "edge", "points"], Query(description="T1: target")] = "level",
    lb_target_pts: Annotated[float, Query(gt=0, le=lb_module.MAX_TARGET_PTS)] = 20.0,
    lb_after: Annotated[int, Query(ge=0, le=lb_module.MAX_AFTER, description="T2 (0 = off)")] = 5,
    lb_stop: Annotated[float, Query(ge=0, le=lb_module.MAX_STOP, description="T3 (0 = off)")] = 0.0,
    lb_range_stop: Annotated[bool, Query(description="T4")] = False,
    lb_body_cross: Annotated[bool, Query(description="B2")] = True,
    lb_same_candle: Annotated[bool, Query(description="B2")] = False,
    lb_watch: Annotated[int, Query(ge=0, le=180, description="B5: minutes with no entries")] = 30,
    lb_cutoff: Annotated[bool, Query(description="B5: no entries from 15:00")] = True,
    lb_side: Annotated[Literal["both", "up", "down"], Query()] = "both",
) -> lb_module.Params | None:
    """Level Break's settings for the replay page (off unless `lb=true`)."""
    if not lb:
        return None
    return lb_module.Params(
        watch=lb_watch,
        cutoff=lb_cutoff,
        side=lb_side,
        body_cross=lb_body_cross,
        same_candle=lb_same_candle,
        direction=lb_direction,
        target=lb_target_pts if lb_target == "points" else lb_target,
        after=lb_after,
        stop=lb_stop,
        range_stop=lb_range_stop,
    )


LevelBreak = Annotated[lb_module.Params | None, Depends(get_level_break)]


@router.get("/rules", response_model=RuleBookOut)
def get_rules() -> RuleBookOut:
    return rulebook()


@router.get("/days", response_model=DaysIndex)
def list_days(store: Store) -> DaysIndex:
    days = store.days
    return DaysIndex(
        first=days[0] if days else None, last=days[-1] if days else None, count=len(days), days=days
    )


@router.get("/days/{day}", response_model=DayDetail)
def get_day(
    day: date,
    store: Store,
    ruleset: RuleSetId,
    tolerance: Tolerance = True,
    near_miss: NearMiss = TARGET_TOLERANCE,
    watch: Watch = OPENING_WATCH,
    fvg: Fvg = False,
    fail_wait: FailWait = False,
    filters: Filters = EntryFilters(),  # noqa: B008
    scalp: Scalp = ScalpConfig(),  # noqa: B008
    level_break: LevelBreak = None,
) -> DayDetail:
    if not store.has(day):
        raise HTTPException(status_code=404, detail=f"No trading data for {day}")
    return day_detail(
        store, day, ruleset, tolerance, near_miss, watch, fvg, fail_wait, filters, scalp, level_break
    )


@router.get("/months/{month}", response_model=MonthSummary)
def get_month(
    month: str,
    store: Store,
    ruleset: RuleSetId,
    tolerance: Tolerance = True,
    near_miss: NearMiss = TARGET_TOLERANCE,
    watch: Watch = OPENING_WATCH,
    fvg: Fvg = False,
    fail_wait: FailWait = False,
    filters: Filters = EntryFilters(),  # noqa: B008
) -> MonthSummary:
    if not MONTH_RE.match(month):
        raise HTTPException(status_code=422, detail="Month must look like 2026-11")
    return month_summary(store, month, ruleset, tolerance, near_miss, watch, fvg, fail_wait, filters)


def get_live(request: Request) -> LiveFeed:
    feed: LiveFeed | None = getattr(request.app.state, "live", None)
    if feed is None:
        feed = request.app.state.live = LiveFeed()
    return feed


@router.get("/live", response_model=LiveOut)
def get_live_day(
    request: Request,
    feed: Annotated[LiveFeed, Depends(get_live)],
    ruleset: RuleSetId,
    tolerance: Tolerance = True,
    near_miss: NearMiss = TARGET_TOLERANCE,
    watch: Watch = OPENING_WATCH,
    fvg: Fvg = False,
    fail_wait: FailWait = False,
    filters: Filters = EntryFilters(),  # noqa: B008
    scalp: Scalp = ScalpConfig(),  # noqa: B008
) -> LiveOut:
    """Today's session from Yahoo (refetched every few seconds), with the strategy on its closed minutes."""
    try:
        live = feed.get()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Yahoo Finance didn't answer: {e}") from e
    tv: TvBars | None = getattr(request.app.state, "tv", None)
    closed = tv.overlay(live.closed) if tv is not None else live.closed  # TradingView candles win
    forming = None
    if live.forming is not None and live.forming_time is not None:
        f = live.forming
        forming = Bar(
            time=_epoch(pd.Timestamp(live.forming_time)),
            open=float(f["open"]),
            high=float(f["high"]),
            low=float(f["low"]),
            close=float(f["close"]),
        )
    detail = None
    session = None
    if not closed.empty:
        store = BarStore(closed)
        session = store.days[-1]
        detail = day_detail(
            store, session, ruleset, tolerance, near_miss, watch, fvg, fail_wait, filters, scalp
        )
    elif forming is not None:
        session = live.forming_time.date() if live.forming_time else None
    return LiveOut(
        market=live.market,
        fetched_at=_epoch(pd.Timestamp(live.fetched_at)),
        session_date=session,
        detail=detail,
        forming=forming,
    )


def get_lab(store: Store) -> Lab:
    settings = get_settings()
    return Lab.for_store(store, settings.artifacts_dir if settings.lab_cache else None, engine_version())


LabDep = Annotated[Lab, Depends(get_lab)]
Cost = Annotated[float, Query(ge=0, le=20, description="Points charged per trade (brokerage + slippage)")]
Since = Annotated[date | None, Query(description="Score sessions from this day on (default: all)")]


@router.get("/lab", response_model=LabOut)
def get_lab_presets(lab: LabDep, cost: Cost = 1.0, since: Since = None) -> LabOut:
    """Every preset in the strategy lab, scored over the whole history (or from `since`)."""
    return lab_presets(lab, cost, since)


@router.get("/lab/evaluate", response_model=LabEvalOut)
def evaluate_lab(
    lab: LabDep,
    ruleset: RuleSetId,
    tolerance: Tolerance = True,
    near_miss: NearMiss = TARGET_TOLERANCE,
    watch: Watch = OPENING_WATCH,
    fvg: Fvg = False,
    fail_wait: FailWait = False,
    filters: Filters = EntryFilters(),  # noqa: B008
    cost: Cost = 1.0,
    since: Since = None,
) -> LabEvalOut:
    """Any set of options, replayed over the whole history and scored like the presets."""
    config = LabConfig(ruleset, tolerance, near_miss, watch, fvg, fail_wait, filters)
    return lab_evaluate(lab, config, cost, since)
