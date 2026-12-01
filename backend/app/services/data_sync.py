"""Keep the source CSV (data/raw/<name>.csv) up to date with new 1-minute NIFTY 50 bars.

A sync pulls bars from Yahoo Finance (or takes an uploaded CSV), adds the minutes the source file
does not have yet, rebuilds its Parquet file and hands the API a freshly loaded BarStore.

- Yahoo keeps only ~30 days of 1-minute history, so a gap older than that has to be filled by upload.
- Only closed minutes of the session (09:15-15:29 IST) are written; a sync during market hours adds
  the rest of the day next time.
- Rows the source already has are never changed: existing data wins on overlap.
"""

import asyncio
import json
import os
import shutil
import threading
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any, BinaryIO, Literal
from zoneinfo import ZoneInfo

import pandas as pd

from app.core.config import Settings
from app.core.logging import get_logger
from app.ml.data import OHLC, load_csv, slug

logger = get_logger(__name__)

IST = ZoneInfo("Asia/Kolkata")
SYMBOL = "^NSEI"
SESSION_OPEN = time(9, 15)
SESSION_LAST = time(15, 29)  # last 1-minute bar of the session
# a day counts as complete from here: Yahoo's bars freeze around 15:15 and are trimmed (trim_frozen_tail)
DAY_COMPLETE = time(15, 10)
YAHOO_WINDOW_DAYS = 29  # Yahoo serves 1-minute bars for the last 30 days, counting today
YAHOO_CHUNK_DAYS = 7  # and at most ~8 days per request
CSV_HEADER = "date,open,high,low,close,volume\n"
STATE_FILE = "sync_state.json"
FROZEN_MIN_RUN = 3  # identical flat bars at the end of a day that count as Yahoo freezing
FROZEN_MAX_AFTER = 2  # close bars Yahoo may put after the frozen run

Source = Literal["yahoo", "upload"]


class SyncBusyError(RuntimeError):
    """Another sync is still running."""


@dataclass
class SyncResult:
    ok: bool
    source: Source
    trigger: str  # "manual", "auto", "startup", "upload"
    started: str
    finished: str
    message: str
    rows_added: int = 0
    days_added: list[str] = field(default_factory=list)
    requested_from: str | None = None
    requested_to: str | None = None
    last_bar_before: str | None = None
    last_bar_after: str | None = None


def now_ist() -> datetime:
    """Current IST wall-clock time, naive (the CSV stores naive IST timestamps)."""
    return datetime.now(IST).replace(tzinfo=None)


def last_session_day(now: datetime) -> date:
    """The latest weekday whose session has closed (holidays are not known, so they look like sessions)."""
    d = now.date()
    if now.time() <= SESSION_LAST:
        d -= timedelta(days=1)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d


def read_last_bar(path: Path) -> datetime | None:
    """Timestamp of the last row, read from the end of the file (the source CSV is ~60 MB)."""
    if not path.exists() or path.stat().st_size == 0:
        return None
    with path.open("rb") as f:
        f.seek(0, os.SEEK_END)
        size = f.tell()
        f.seek(max(0, size - 4096))
        lines = [ln for ln in f.read().decode("utf-8", "replace").splitlines() if ln.strip()]
    for line in reversed(lines):
        try:
            return datetime.fromisoformat(line.split(",", 1)[0].strip())
        except ValueError:
            continue
    return None


def read_first_bar(path: Path) -> datetime | None:
    if not path.exists():
        return None
    with path.open("r", encoding="utf-8", errors="replace") as f:
        f.readline()
        line = f.readline()
    try:
        return datetime.fromisoformat(line.split(",", 1)[0].strip())
    except ValueError:
        return None


def fetch_yahoo(start: date, end: date) -> pd.DataFrame:
    """1-minute bars from start to end (inclusive dates), as naive IST timestamps."""
    import yfinance as yf  # imported lazily: slow to import and only needed for a sync

    parts = []
    s = pd.Timestamp(start)
    e = pd.Timestamp(end) + pd.Timedelta(days=1)
    while s < e:
        chunk_end = min(s + pd.Timedelta(days=YAHOO_CHUNK_DAYS), e)
        raw = yf.Ticker(SYMBOL).history(start=s, end=chunk_end, interval="1m", auto_adjust=False)
        if not raw.empty:
            parts.append(raw)
        s = chunk_end
    if not parts:
        return pd.DataFrame(columns=OHLC, index=pd.DatetimeIndex([], name="dt")).astype("float64")
    df = pd.concat(parts)
    df.columns = [c.lower() for c in df.columns]
    df.index = pd.DatetimeIndex(df.index).tz_convert(IST).tz_localize(None)
    df.index.name = "dt"
    out: pd.DataFrame = df[OHLC].astype("float64")
    return out


def clean_bars(df: pd.DataFrame, now: datetime | None = None) -> pd.DataFrame:
    """Session minutes only, closed minutes only, no gaps in OHLC, prices to 2 decimals."""
    df = df.dropna(subset=OHLC)
    df = df[~df.index.duplicated(keep="last")].sort_index()
    t = pd.DatetimeIndex(df.index)
    in_session = (t.time >= SESSION_OPEN) & (t.time <= SESSION_LAST)
    df = df[in_session]
    if now is not None:
        df = df[pd.DatetimeIndex(df.index) + pd.Timedelta(minutes=1) <= pd.Timestamp(now)]
    out: pd.DataFrame = df[OHLC].round(2)
    return out


def _frozen_run(day: pd.DataFrame) -> int:
    """Length of the run of identical flat bars (o=h=l=c) that ends the day."""
    o, h, low, c = (day[k].to_numpy() for k in OHLC)
    n = 0
    for i in range(len(day) - 1, -1, -1):
        if not (o[i] == h[i] == low[i] == c[i] == c[-1]):
            break
        n += 1
    return n


def trim_frozen_tail(df: pd.DataFrame, min_run: int = FROZEN_MIN_RUN) -> pd.DataFrame:
    """Drop Yahoo's frozen end of day.

    Yahoo's ^NSEI minute bars often stop updating around 15:15 (o=h=l=c, same price for ~14 minutes),
    then jumps to the official close in the last one or two bars. Neither is a real minute candle,
    so the day is cut at the last real bar. A pull during the session drops a frozen run at the end
    the same way.
    """
    if df.empty:
        return df
    keep = []
    for _, day in df.groupby(pd.DatetimeIndex(df.index).date, sort=True):
        cut = len(day)
        # the frozen run may be followed by up to two close bars (e.g. a jump at 15:28, flat 15:29)
        for after in range(FROZEN_MAX_AFTER + 1):
            if len(day) - after < min_run:
                break
            run = _frozen_run(day.iloc[: len(day) - after])
            if run >= min_run:
                cut = len(day) - after - run
                break
        keep.append(day.iloc[:cut])
    out: pd.DataFrame = pd.concat(keep)
    return out


def _format_rows(df: pd.DataFrame) -> str:
    out = df[OHLC].copy()
    out["volume"] = 0
    out.index = pd.DatetimeIndex(out.index).strftime("%Y-%m-%d %H:%M:%S")
    return out.to_csv(header=False, lineterminator="\n")


def merge_into_csv(new: pd.DataFrame, path: Path) -> pd.DataFrame:
    """Add rows of `new` whose timestamps `path` lacks. Returns the rows that were added.

    New rows after the last one are appended in place; rows that fall inside the existing range
    (e.g. an uploaded file filling a gap) rewrite the file atomically, keeping a `.bak` copy.
    """
    if new.empty:
        return new
    last = read_last_bar(path)
    if last is None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(CSV_HEADER + _format_rows(new))
        return new
    if pd.DatetimeIndex(new.index).min() > pd.Timestamp(last):
        with path.open("a", encoding="utf-8") as f:
            f.write(_format_rows(new))
        return new

    existing = pd.read_csv(path, engine="pyarrow")
    existing.columns = [c.strip().lower() for c in existing.columns]
    date_col = existing.columns[0]
    existing_idx = pd.DatetimeIndex(pd.to_datetime(existing[date_col], errors="coerce"))
    added = new[~pd.DatetimeIndex(new.index).isin(existing_idx)]
    if added.empty:
        return added
    existing = existing.set_index(existing_idx)[OHLC]
    merged = pd.concat([existing, added[OHLC]]).sort_index()
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(CSV_HEADER + _format_rows(merged))
    shutil.copy2(path, path.with_name(f"{path.name}.bak"))
    tmp.replace(path)
    return added


class DataSync:
    """Runs one sync at a time and remembers the last result (in data/sync_state.json)."""

    def __init__(self, settings: Settings, on_change: Callable[[], None]) -> None:
        self.settings = settings
        self.on_change = on_change
        self._lock = threading.Lock()
        self._state_path = settings.data_dir / STATE_FILE
        self.last: SyncResult | None = self._load_state()
        self.next_auto: datetime | None = None

    @property
    def source(self) -> Path:
        return self.settings.source_path

    @property
    def running(self) -> bool:
        return self._lock.locked()

    def status(self) -> dict[str, Any]:
        src = self.source
        now = now_ist()
        last = read_last_bar(src)
        first = read_first_bar(src)
        expected = last_session_day(now)
        yahoo_from = now.date() - timedelta(days=YAHOO_WINDOW_DAYS)
        gap_from = (last.date() + timedelta(days=1)) if last else None
        unreachable = None
        if gap_from and gap_from < yahoo_from and gap_from <= expected:
            unreachable = {"from": gap_from.isoformat(), "to": (yahoo_from - timedelta(days=1)).isoformat()}
        return {
            "source_file": src.name,
            "source_path": str(src),
            "exists": src.exists(),
            "size_mb": round(src.stat().st_size / 1e6, 1) if src.exists() else 0,
            "first_bar": first.isoformat(sep=" ") if first else None,
            "last_bar": last.isoformat(sep=" ") if last else None,
            "now_ist": now.isoformat(sep=" ", timespec="seconds"),
            "expected_day": expected.isoformat(),
            "up_to_date": not self.needs_sync(),
            "yahoo_from": yahoo_from.isoformat(),
            "unreachable_gap": unreachable,
            "running": self.running,
            "auto_sync": self.settings.auto_sync,
            "auto_sync_time": self.settings.auto_sync_time,
            "next_auto": self.next_auto.isoformat(sep=" ", timespec="minutes") if self.next_auto else None,
            "last_sync": asdict(self.last) if self.last else None,
        }

    def needs_sync(self) -> bool:
        last = read_last_bar(self.source)
        expected = last_session_day(now_ist())
        if last is None:
            return True
        return last.date() < expected or (last.date() == expected and last.time() < DAY_COMPLETE)

    def pull(self, start: date | None = None, end: date | None = None, trigger: str = "manual") -> SyncResult:
        """Pull from Yahoo. Default range: the day of the last bar (to finish a partial day) to today."""
        now = now_ist()
        last = read_last_bar(self.source)
        earliest = now.date() - timedelta(days=YAHOO_WINDOW_DAYS)
        only_newer = start is None and last is not None  # default range: skip rows the file already has
        start = start or (last.date() if last else earliest)
        end = min(end or now.date(), now.date())
        notes = []
        if start < earliest:
            notes.append(
                f"Yahoo keeps only ~30 days of 1-minute bars, so the pull starts at {earliest:%d %b %Y}"
                f" instead of {start:%d %b %Y}."
            )
            start = earliest
        if start > end:
            raise ValueError(f"Start {start} is after end {end}.")

        def work() -> tuple[pd.DataFrame, str]:
            bars = trim_frozen_tail(clean_bars(fetch_yahoo(start, end), now))
            if bars.empty:
                return bars, "Yahoo returned no bars for that range (holiday, weekend or not traded yet)."
            if only_newer and last is not None:
                bars = bars[pd.DatetimeIndex(bars.index) > pd.Timestamp(last)]
            return merge_into_csv(bars, self.source), ""

        return self._run("yahoo", trigger, work, start, end, last, notes)

    def upload(self, data: BinaryIO) -> SyncResult:
        last = read_last_bar(self.source)

        def work() -> tuple[pd.DataFrame, str]:
            try:
                bars = load_csv(data)
            except Exception as e:  # pyarrow raises several types for a malformed file
                raise ValueError(f"Could not read the CSV: {e}") from e
            if bars.empty:
                raise ValueError("The file has no rows with a date and open/high/low/close.")
            return merge_into_csv(clean_bars(bars), self.source), ""

        return self._run("upload", "upload", work, None, None, last, [])

    def _run(
        self,
        source: Source,
        trigger: str,
        work: Callable[[], tuple[pd.DataFrame, str]],
        start: date | None,
        end: date | None,
        last: datetime | None,
        notes: list[str],
    ) -> SyncResult:
        if not self._lock.acquire(blocking=False):
            raise SyncBusyError("A data update is already running.")
        started = now_ist()
        try:
            try:
                added, empty_note = work()
            except ValueError:
                raise
            except Exception as e:
                logger.exception("Data sync failed", extra={"source": source, "trigger": trigger})
                msg = f"Update failed: {e}"
                result = self._result(False, source, trigger, started, msg, start, end, last)
                self._save(result)
                return result
            days = sorted({d.isoformat() for d in pd.DatetimeIndex(added.index).date})
            if len(added):
                self._rebuild()
                msg = f"Added {len(added):,} bars across {len(days)} day{'s' * (len(days) != 1)}."
            else:
                msg = empty_note or "Already up to date: no new bars."
            result = self._result(True, source, trigger, started, " ".join([msg, *notes]), start, end, last)
            result.rows_added = len(added)
            result.days_added = days
            self._save(result)
            logger.info(
                msg, extra={"source": source, "trigger": trigger, "rows": len(added), "days": len(days)}
            )
            return result
        finally:
            self._lock.release()

    def _result(
        self,
        ok: bool,
        source: Source,
        trigger: str,
        started: datetime,
        message: str,
        start: date | None,
        end: date | None,
        last: datetime | None,
    ) -> SyncResult:
        after = read_last_bar(self.source)
        return SyncResult(
            ok=ok,
            source=source,
            trigger=trigger,
            started=started.isoformat(sep=" ", timespec="seconds"),
            finished=now_ist().isoformat(sep=" ", timespec="seconds"),
            message=message,
            requested_from=start.isoformat() if start else None,
            requested_to=end.isoformat() if end else None,
            last_bar_before=last.isoformat(sep=" ") if last else None,
            last_bar_after=after.isoformat(sep=" ") if after else None,
        )

    def _rebuild(self) -> None:
        """Re-convert the source CSV to Parquet and reload the API's bars."""
        src = self.source
        out = self.settings.data_dir / f"nifty_1m_{slug(src.stem)}.parquet"
        tmp = out.with_name(f".{out.name}.tmp")
        load_csv(src).to_parquet(tmp, compression="zstd")
        tmp.replace(out)
        self.on_change()

    def _save(self, result: SyncResult) -> None:
        self.last = result
        try:
            self._state_path.write_text(json.dumps(asdict(result), indent=2))
        except OSError:
            logger.warning("Could not write %s", self._state_path)

    def _load_state(self) -> SyncResult | None:
        try:
            return SyncResult(**json.loads(self._state_path.read_text()))
        except (OSError, ValueError, TypeError):
            return None

    # --- daily auto-update -------------------------------------------------------------------

    def next_run_after(self, now: datetime) -> datetime:
        hh, mm = (int(x) for x in self.settings.auto_sync_time.split(":"))
        run = datetime.combine(now.date(), time(hh, mm))
        if run <= now:
            run += timedelta(days=1)
        while run.weekday() >= 5:
            run += timedelta(days=1)
        return run

    async def auto_loop(self) -> None:
        """Catch up once on startup if behind, then pull every weekday at `auto_sync_time` IST."""
        if self.needs_sync():
            await self._auto("startup")
        while True:
            self.next_auto = self.next_run_after(now_ist())
            await asyncio.sleep(max(1.0, (self.next_auto - now_ist()).total_seconds()))
            await self._auto("auto")

    async def _auto(self, trigger: str) -> None:
        try:
            await asyncio.to_thread(self.pull, trigger=trigger)
        except SyncBusyError:
            pass
        except Exception:
            logger.exception("Automatic data update failed", extra={"trigger": trigger})
