"""Level Break API: the touch-break-corridor strategy on the Working Strategy's grid."""

from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.v1.routes.chart import CandlesParam, CandleStore
from app.ml.level_break import BAND, GRID, MAX_AFTER, MAX_STOP, MAX_TARGET_PTS, Params
from app.ml.working import MAX_GRID, MAX_WATCH, MIN_GRID
from app.schemas.level_break import LevelBreakDay, LevelBreakPerformance, LevelBreakRules
from app.services.level_break_view import day, performance, rules

router = APIRouter(prefix="/level-break", tags=["level-break"])


def get_params(
    grid: Annotated[float, Query(ge=MIN_GRID, le=MAX_GRID, description="L1: points between levels")] = GRID,
    band: Annotated[float, Query(gt=0, description="L2: range above and below each level")] = BAND,
    watch: Annotated[
        int, Query(ge=0, le=MAX_WATCH, description="B5: minutes after 09:15 with no entries")
    ] = 30,
    cutoff: Annotated[bool, Query(description="B5: no new entries from 15:00")] = True,
    side: Annotated[Literal["both", "up", "down"], Query(description="Take buys, sells or both")] = "both",
    body_cross: Annotated[
        bool, Query(description="B2: the break candle's body must cross the range line")
    ] = True,
    same_candle: Annotated[
        bool, Query(description="B2: the touching candle may itself be the break")
    ] = False,
    direction: Annotated[
        Literal["color", "fade", "break"],
        Query(description="B4: the corridor candle's color, back toward the level, or the break's way"),
    ] = "color",
    target: Annotated[
        Literal["level", "edge", "points"],
        Query(description="T1: the next level, the near edge of its range, or `target_pts` points"),
    ] = "level",
    target_pts: Annotated[float, Query(gt=0, le=MAX_TARGET_PTS, description="T1 in points")] = 20.0,
    after: Annotated[
        int, Query(ge=0, le=MAX_AFTER, description="T2: time exit from this candle on (0 = off)")
    ] = 5,
    stop: Annotated[float, Query(ge=0, le=MAX_STOP, description="T3: stop loss in points (0 = off)")] = 0.0,
    range_stop: Annotated[bool, Query(description="T4: a close back inside the left range exits")] = False,
) -> Params:
    p = Params(
        grid=grid,
        band=band,
        watch=watch,
        cutoff=cutoff,
        side=side,
        body_cross=body_cross,
        same_candle=same_candle,
        direction=direction,
        target=target_pts if target == "points" else target,
        after=after,
        stop=stop,
        range_stop=range_stop,
    )
    try:
        p.check()
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    return p


ParamsDep = Annotated[Params, Depends(get_params)]


@router.get("/rules", response_model=LevelBreakRules)
def get_rules(p: ParamsDep, candles: CandlesParam = "1m") -> LevelBreakRules:
    """Level Break's rules in plain words, with the chosen numbers filled in."""
    out = rules(p)
    out.params.candles = candles
    return out


@router.get("/days/{d}", response_model=LevelBreakDay)
def get_day(d: date, store: CandleStore, p: ParamsDep, candles: CandlesParam = "1m") -> LevelBreakDay:
    """One session with Level Break applied. The day list is `/working/days` (same candles)."""
    if not store.has(d):
        raise HTTPException(status_code=404, detail=f"No {candles} candles for {d}")
    out = day(store, d, p)
    out.params.candles = candles
    return out


@router.get("/performance", response_model=LevelBreakPerformance)
def get_performance(
    store: CandleStore,
    p: ParamsDep,
    day: Annotated[date, Query(description="The selected day: its month, or the 12 months up to it")],
    view: Annotated[Literal["month", "months", "years"], Query()] = "month",
    cost: Annotated[float, Query(ge=0, le=20, description="Points charged per trade")] = 0.0,
    candles: CandlesParam = "1m",
) -> LevelBreakPerformance:
    """The chosen settings replayed over a month, 12 months or every year, net of `cost` a trade."""
    out = performance(store, day, view, p, cost)
    out.params.candles = candles
    return out
