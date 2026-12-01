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
