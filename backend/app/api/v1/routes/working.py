"""Working Strategy API: the final version being adopted, kept apart from the research endpoints."""

from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.v1.routes.chart import CandlesParam, CandleStore
from app.ml.working import (
    BAND,
    GRID,
    MAX_BAND,
    MAX_GRID,
    MAX_LOSS,
    MAX_MIN_REWARD,
    MAX_NEAR,
    MAX_WATCH,
    MIN_GRID,
    WATCH,
    Params,
)
from app.schemas.strategy import DaysIndex
from app.schemas.working import WorkingDay, WorkingPerformance, WorkingRules
from app.services.working_view import day, performance, rules

router = APIRouter(prefix="/working", tags=["working"])


def get_params(
    grid: Annotated[
        float, Query(ge=MIN_GRID, le=MAX_GRID, description="Rule L1: points between levels")
    ] = GRID,
    band: Annotated[
        float, Query(ge=0, le=MAX_BAND, description="Rule L2: range above and below each level, in points")
    ] = BAND,
    watch: Annotated[
        int, Query(ge=0, le=MAX_WATCH, description="Rule E3: minutes after 09:15 with no entries (0 = off)")
    ] = WATCH,
    cutoff: Annotated[bool, Query(description="Rule E4: no new entries from 15:00")] = True,
    side: Annotated[
        Literal["both", "up", "down"], Query(description="Rule E5: take buys, sells or both")
    ] = "both",
    near: Annotated[
        float, Query(ge=0, le=MAX_NEAR, description="Rule X5: near-miss distance to the target (0 = off)")
    ] = 0.0,
    confirm: Annotated[
        Literal["off", "same", "follow"],
        Query(description="Rule E6: decide on the next candle ('same' color or 'follow' its color)"),
    ] = "off",
    max_loss: Annotated[
        float,
        Query(ge=0, le=MAX_LOSS, description="Rule X6: hard stop this many points from the entry (0 = off)"),
    ] = 0.0,
    min_reward: Annotated[
        float,
        Query(
            ge=0, le=MAX_MIN_REWARD, description="Rule E7: skip entries whose take-profit is closer (0 = off)"
        ),
    ] = 0.0,
    close_book: Annotated[
        bool, Query(description="Rule X7: book a win at its candle's close (a stop if behind the entry)")
    ] = False,
    zone_close: Annotated[
        bool, Query(description="Rule X8: a win also needs a close inside the target's range")
    ] = False,
    wick_stop: Annotated[
        bool, Query(description="Rule X9: a wick reaching the stop exits at that candle's close")
    ] = False,
) -> Params:
    p = Params(
        grid=grid,
        band=band,
        watch=watch,
        cutoff=cutoff,
        side=side,
        near=near,
        confirm=confirm,
        max_loss=max_loss,
        min_reward=min_reward,
        close_book=close_book,
        zone_close=zone_close,
        wick_stop=wick_stop,
    )
    try:
        p.check()
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    return p


ParamsDep = Annotated[Params, Depends(get_params)]


@router.get("/rules", response_model=WorkingRules)
def get_rules(p: ParamsDep, candles: CandlesParam = "1m") -> WorkingRules:
    """The Working Strategy's rules in plain words, with the chosen numbers filled in."""
    out = rules(p)
    out.params.candles = candles
    return out


@router.get("/days", response_model=DaysIndex)
def list_days(store: CandleStore) -> DaysIndex:
    days = store.days
    return DaysIndex(
        first=days[0] if days else None, last=days[-1] if days else None, count=len(days), days=days
    )


@router.get("/days/{d}", response_model=WorkingDay)
def get_day(d: date, store: CandleStore, p: ParamsDep, candles: CandlesParam = "1m") -> WorkingDay:
    """One session with the Working Strategy applied: its setup, levels and ranges."""
    if not store.has(d):
        raise HTTPException(status_code=404, detail=f"No {candles} candles for {d}")
    out = day(store, d, p)
    out.params.candles = candles
    return out


@router.get("/performance", response_model=WorkingPerformance)
def get_performance(
    store: CandleStore,
    p: ParamsDep,
    day: Annotated[date, Query(description="The selected day: its month, or the 12 months up to it")],
    view: Annotated[
        Literal["month", "months", "years"],
        Query(description="month: by day; months: the 12 months to `day`, by month; years: every year"),
    ] = "month",
    cost: Annotated[
        float, Query(ge=0, le=20, description="Points charged per trade (brokerage + slippage)")
    ] = 0.0,
    candles: CandlesParam = "1m",
) -> WorkingPerformance:
    """The chosen settings replayed over a month, 12 months or every year of data, net of `cost` a trade."""
    out = performance(store, day, view, p, cost)
    out.params.candles = candles
    return out
