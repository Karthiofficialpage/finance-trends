import io
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from app.schemas.data import DataStatus, DateRange, SyncResultOut
from app.services.data_sync import DataSync, SyncBusyError, SyncResult

router = APIRouter(prefix="/data", tags=["data"])

MAX_UPLOAD = 200 * 1024 * 1024


def get_sync(request: Request) -> DataSync:
    sync: DataSync = request.app.state.sync
    return sync


Sync = Annotated[DataSync, Depends(get_sync)]


def _out(result: SyncResult) -> SyncResultOut:
    return SyncResultOut.model_validate(result, from_attributes=True)


@router.get("/status", response_model=DataStatus)
def status(sync: Sync) -> DataStatus:
    return DataStatus.model_validate(sync.status())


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
