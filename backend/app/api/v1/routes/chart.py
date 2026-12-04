"""The chart page: candles at any timeframe, page by page, and the Insights panel."""

from datetime import date
from typing import Annotated, Any, Literal

import numpy as np
import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from starlette.concurrency import run_in_threadpool

from app.api.v1.routes.strategy import Store
from app.services.bar_store import BarStore
from app.services.candles import TIMEFRAMES, CandleStores
from app.services.insights import insights
from app.services.investing import SentBars

router = APIRouter(prefix="/chart", tags=["chart"])

MAX_LIMIT = 20_000
MAX_SPAN = 400_000  # candles in one `after` request

CandlesParam = Annotated[
    Literal["1m", "5m", "5m-sent"],
    Query(
        description="Which candles: '1m' the 1-minute history; '5m' that history in 5 minutes with "
        "the candles sent from Investing.com over it; '5m-sent' only the sent candles"
    ),
]


def get_sent(request: Request) -> SentBars:
    sent: SentBars = request.app.state.sent
    return sent


def get_candle_stores(request: Request) -> CandleStores:
    cs: CandleStores = request.app.state.candle_stores
    return cs


Sent = Annotated[SentBars, Depends(get_sent)]
Stores = Annotated[CandleStores, Depends(get_candle_stores)]


def get_candle_store(store: Store, sent: Sent, stores: Stores, candles: CandlesParam = "1m") -> BarStore:
    return stores.store(store, sent.bars, sent.version, candles)


CandleStore = Annotated[BarStore, Depends(get_candle_store)]


def _base_minutes(candles: str) -> int:
    return 1 if candles == "1m" else 5


def _frame(stores: CandleStores, src: BarStore, tf: str, candles: str) -> pd.DataFrame:
    t = TIMEFRAMES[tf]
    base = _base_minutes(candles)
    if t.minutes and t.minutes % base:
        detail = f"{t.label} candles can't be built from {base}-minute candles."
        raise HTTPException(status_code=422, detail=detail)
    return stores.frame(src, tf)


@router.get("/candles")
def get_candles(
    src: CandleStore,
    stores: Stores,
    tf: Annotated[str, Query(description="Timeframe: " + ", ".join(TIMEFRAMES))] = "5m",
    candles: CandlesParam = "1m",
    before: Annotated[
        int | None, Query(description="Only candles before this time (Unix s, IST as UTC)")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = 3000,
    after: Annotated[
        int | None,
        Query(
            description="Every candle from this time on (plus `limit` before it for warm-up), up to "
            f"{MAX_SPAN:,}: one request to jump far back"
        ),
    ] = None,
) -> dict[str, Any]:
    """The last `limit` candles (before `before`, to page back in time). Times are IST written as UTC."""
    if tf not in TIMEFRAMES:
        detail = f"Unknown timeframe '{tf}'. Use one of: {', '.join(TIMEFRAMES)}"
        raise HTTPException(status_code=422, detail=detail)
    df = _frame(stores, src, tf, candles)
    times = pd.DatetimeIndex(df.index).as_unit("s").asi8
    end = int(np.searchsorted(times, before, side="left")) if before is not None else len(df)
    start = max(0, end - limit)
    if after is not None:
        start = max(0, min(start, int(np.searchsorted(times, after, side="left")) - limit), end - MAX_SPAN)
    part = df.iloc[start:end]
    t = times[start:end]
    cols = [part[c].to_numpy(float).round(2) for c in ("open", "high", "low", "close")]
    vol = part["volume"].to_numpy(float) if "volume" in part.columns else None
    bars = [
        {"time": int(t[i]), "open": cols[0][i], "high": cols[1][i], "low": cols[2][i], "close": cols[3][i]}
        | ({"volume": float(vol[i])} if vol is not None else {})
        for i in range(len(part))
    ]
    return {
        "tf": tf,
        "candles": candles,
        "bars": bars,
        "has_more": start > 0,
        "total": len(df),
        "first_day": src.days[0].isoformat() if src.days else None,
        "last_day": src.days[-1].isoformat() if src.days else None,
    }


@router.get("/insights")
async def get_insights(
    src: CandleStore,
    stores: Stores,
    candles: CandlesParam = "1m",
    upto: Annotated[date | None, Query(description="Facts as of this day (default: the last day)")] = None,
) -> dict[str, Any]:
    """Where price stands and how it usually moves: pivots, returns, volatility, gaps, seasonality."""

    def work() -> dict[str, Any]:
        daily = stores.frame(src, "1D")
        return insights(daily, src.frame, upto)

    return await run_in_threadpool(work)
