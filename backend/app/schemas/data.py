from datetime import date

from pydantic import BaseModel


class SyncResultOut(BaseModel):
    ok: bool
    source: str
    trigger: str
    started: str
    finished: str
    message: str
    rows_added: int
    days_added: list[str]
    requested_from: str | None
    requested_to: str | None
    last_bar_before: str | None
    last_bar_after: str | None


class DateRange(BaseModel):
    start: date | None = None
    end: date | None = None


class TvStatus(BaseModel):
    rows: int
    days: int
    first_day: str | None
    last_day: str | None
    last_ingest: str | None


class TvBar(BaseModel):
    time: int  # Unix seconds (UTC) of the candle's open, as TradingView gives it
    open: float
    high: float
    low: float
    close: float


class TvIngest(BaseModel):
    symbol: str
    bars: list[TvBar]


class TvIngestOut(BaseModel):
    received: int
    kept: int
    changed: int
    days: list[str]
    rebuilt: bool


class SentBar(BaseModel):
    time: int  # Unix seconds (UTC) of the candle's start
    open: float
    high: float
    low: float
    close: float
    volume: float = 0.0


class InvestingIngest(BaseModel):
    symbol: str  # Investing.com instrument id (17940) or name (Nifty 50)
    interval: str  # only "5m" is stored
    bars: list[SentBar]


class InvestingIngestOut(BaseModel):
    received: int
    kept: int
    changed: int
    days: list[str]
    files: list[str]  # the day CSVs written, under backend/data/


class SentStatus(BaseModel):
    rows: int
    days: int
    first_day: str | None
    last_day: str | None
    last_ingest: str | None
    folder: str


class DataStatus(BaseModel):
    source_file: str
    source_path: str
    exists: bool
    size_mb: float
    first_bar: str | None
    last_bar: str | None
    now_ist: str
    expected_day: str
    up_to_date: bool
    yahoo_from: str
    unreachable_gap: dict[str, str] | None
    running: bool
    auto_sync: bool
    auto_sync_time: str
    next_auto: str | None
    last_sync: SyncResultOut | None
    tradingview: TvStatus | None = None
    investing: SentStatus | None = None
