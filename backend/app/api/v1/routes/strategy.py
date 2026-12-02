import re
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from app.ml.strategy import (
    DEFAULT_RULESET,
    MAX_OPENING_WATCH,
    MAX_TARGET_TOLERANCE,
    OPENING_WATCH,
    RULESETS,
    TARGET_TOLERANCE,
)
from app.schemas.strategy import DayDetail, DaysIndex, MonthSummary, RuleBookOut
from app.services.bar_store import BarStore
from app.services.strategy_view import day_detail, month_summary, rulebook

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
) -> DayDetail:
    if not store.has(day):
        raise HTTPException(status_code=404, detail=f"No trading data for {day}")
    return day_detail(store, day, ruleset, tolerance, near_miss, watch, fvg, fail_wait)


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
) -> MonthSummary:
    if not MONTH_RE.match(month):
        raise HTTPException(status_code=422, detail="Month must look like 2026-11")
    return month_summary(store, month, ruleset, tolerance, near_miss, watch, fvg, fail_wait)
