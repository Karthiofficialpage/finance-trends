import io
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from app.api.v1.routes.chart import Sent
from app.schemas.data import (
    DataStatus,
    DateRange,
    InvestingIngest,
    InvestingIngestOut,
    SyncResultOut,
    TvIngest,
    TvIngestOut,
)
from app.services import investing
from app.services.data_sync import DataSync, SyncBusyError, SyncResult
from app.services.tradingview import MAX_BARS, TvBars, is_nifty

router = APIRouter(prefix="/data", tags=["data"])

MAX_UPLOAD = 200 * 1024 * 1024


def get_sync(request: Request) -> DataSync:
    sync: DataSync = request.app.state.sync
    return sync


Sync = Annotated[DataSync, Depends(get_sync)]


def get_tv(request: Request) -> TvBars:
    tv: TvBars = request.app.state.tv
    return tv


Tv = Annotated[TvBars, Depends(get_tv)]


def _out(result: SyncResult) -> SyncResultOut:
    return SyncResultOut.model_validate(result, from_attributes=True)


@router.get("/status", response_model=DataStatus)
def status(sync: Sync, tv: Tv, sent: Sent) -> DataStatus:
    extra = {"tradingview": tv.status(), "investing": sent.status()}
    return DataStatus.model_validate({**sync.status(), **extra})


@router.post("/refresh", response_model=SyncResultOut)
def refresh(sync: Sync, body: DateRange | None = None) -> SyncResultOut:
    """Pull new 1-minute bars from Yahoo into the source CSV (default: from the last bar to now)."""
    body = body or DateRange()
    try:
        return _out(sync.pull(body.start, body.end))
    except SyncBusyError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e


@router.post("/upload", response_model=SyncResultOut)
async def upload(request: Request, sync: Sync) -> SyncResultOut:
    """Merge a raw CSV body (date,open,high,low,close[,volume]) into the source CSV."""
    data = await request.body()
    if not data:
        raise HTTPException(status_code=422, detail="Empty file.")
    if len(data) > MAX_UPLOAD:
        raise HTTPException(status_code=413, detail="File is larger than 200 MB.")
    try:
        return _out(await run_in_threadpool(sync.upload, io.BytesIO(data)))
    except SyncBusyError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e


@router.post("/tradingview", response_model=TvIngestOut)
async def tradingview(body: TvIngest, tv: Tv) -> TvIngestOut:
    """Closed 1-minute NIFTY 50 candles from the extension's TradingView chart. They replace Yahoo's
    bars for the same minutes in the replay and on the Live page."""
    if not is_nifty(body.symbol):
        raise HTTPException(status_code=422, detail=f"Only NSE:NIFTY candles are stored, not {body.symbol}.")
    if len(body.bars) > MAX_BARS:
        raise HTTPException(status_code=413, detail=f"At most {MAX_BARS:,} candles per post.")
    rows = [b.model_dump() for b in body.bars]
    result = await run_in_threadpool(tv.ingest, rows)
    return TvIngestOut.model_validate(result, from_attributes=True)


@router.post("/investing", response_model=InvestingIngestOut)
async def investing_candles(body: InvestingIngest, sent: Sent) -> InvestingIngestOut:
    """5-minute NIFTY 50 candles from the extension's Investing.com chart. Each trading day in the post is
    saved as data/investing/nifty_5m_<day>.csv, and the strategy can run on them (candles=5m or 5m-sent)."""
    if not investing.is_nifty(body.symbol):
        raise HTTPException(status_code=422, detail=f"Only Nifty 50 candles are stored, not {body.symbol}.")
    if body.interval != "5m":
        raise HTTPException(status_code=422, detail=f"Only 5-minute candles are stored, not {body.interval}.")
    if len(body.bars) > investing.MAX_BARS:
        raise HTTPException(status_code=413, detail=f"At most {investing.MAX_BARS:,} candles per post.")
    rows = [b.model_dump() for b in body.bars]
    result = await run_in_threadpool(sent.ingest, rows)
    return InvestingIngestOut.model_validate(result, from_attributes=True)
