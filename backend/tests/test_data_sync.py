from collections.abc import Iterator
from datetime import date, datetime
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import app
from app.services import data_sync
from app.services.data_sync import (
    DataSync,
    clean_bars,
    last_session_day,
    merge_into_csv,
    read_last_bar,
    trim_frozen_tail,
)

HEADER = "date,open,high,low,close,volume\n"


def _bars(*stamps: str) -> pd.DataFrame:
    idx = pd.DatetimeIndex(list(stamps), name="dt")
    return pd.DataFrame(
        [(1.0, 2.0, 0.5, 1.5)] * len(idx), index=idx, columns=["open", "high", "low", "close"]
    )


def test_last_session_day_skips_weekend_and_open_session() -> None:
    assert last_session_day(datetime(2026, 11, 30, 16, 0)) == date(2026, 11, 30)  # Monday after close
    assert last_session_day(datetime(2026, 11, 30, 11, 0)) == date(2026, 11, 27)  # Monday, open -> Friday
    assert last_session_day(datetime(2026, 11, 29, 12, 0)) == date(2026, 11, 27)  # Sunday


def test_clean_bars_keeps_closed_session_minutes() -> None:
    df = _bars("2026-11-30 09:14", "2026-11-30 09:15", "2026-11-30 10:00", "2026-11-30 10:01")
    out = clean_bars(df, now=datetime(2026, 11, 30, 10, 1, 30))
    assert [t.strftime("%H:%M") for t in out.index] == ["09:15", "10:00"]


def test_trim_frozen_tail_drops_yahoo_close_freeze() -> None:
    idx = pd.date_range("2026-11-02 15:10", "2026-11-02 15:29", freq="min")
    rows = [(100.0 + i, 101.0 + i, 99.0 + i, 100.5 + i) for i in range(5)]  # 15:10-15:14 real
    rows += [(105.0, 105.0, 105.0, 105.0)] * 14  # 15:15-15:28 frozen
    rows += [(105.0, 214.0, 105.0, 214.0)]  # 15:29 jumps to the official close
    day = pd.DataFrame(rows, index=idx, columns=["open", "high", "low", "close"])
    normal = _bars("2026-11-03 15:28", "2026-11-03 15:29")
    out = trim_frozen_tail(pd.concat([day, normal]))
    assert out.index[4] == pd.Timestamp("2026-11-02 15:14")
    assert len(out) == 5 + 2
    # variant: frozen until 15:27, jump at 15:28, flat close at 15:29
    late = day.copy()
    late.iloc[18] = (105.0, 214.0, 105.0, 214.0)
    late.iloc[19] = (214.0, 214.0, 214.0, 214.0)
    assert trim_frozen_tail(late).index[-1] == pd.Timestamp("2026-11-02 15:14")
    # mid-session pull: a frozen run at the end is dropped too
    assert len(trim_frozen_tail(day.iloc[:12])) == 5


def test_merge_appends_after_last_bar(tmp_path: Path) -> None:
    csv = tmp_path / "src.csv"
    csv.write_text(HEADER + "2026-11-27 15:29:00,1,2,0.5,1.5,0\n")
    added = merge_into_csv(_bars("2026-11-30 09:15", "2026-11-30 09:16"), csv)
    assert len(added) == 2
    assert csv.read_text().splitlines()[-1] == "2026-11-30 09:16:00,1.0,2.0,0.5,1.5,0"
    assert read_last_bar(csv) == datetime(2026, 11, 30, 9, 16)
    assert not (tmp_path / "src.csv.bak").exists()


def test_merge_fills_gap_and_keeps_existing_rows(tmp_path: Path) -> None:
    csv = tmp_path / "src.csv"
    csv.write_text(HEADER + "2026-11-02 09:15:00,9,9,9,9,0\n2026-11-30 09:15:00,1,2,0.5,1.5,0\n")
    added = merge_into_csv(_bars("2026-11-02 09:15", "2026-11-10 09:15"), csv)
    assert list(added.index.strftime("%Y-%m-%d")) == ["2026-11-10"]
    lines = csv.read_text().splitlines()
    assert lines[0] == HEADER.strip()
    assert [ln[:10] for ln in lines[1:]] == ["2026-11-02", "2026-11-10", "2026-11-30"]
    assert lines[1].startswith("2026-11-02 09:15:00,9.0")  # existing row wins
    assert (tmp_path / "src.csv.bak").exists()


@pytest.fixture
def synced(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[tuple[TestClient, Path]]:
    raw = tmp_path / "raw"
    raw.mkdir()
    src = raw / "NIFTY 50_minute.csv"
    src.write_text(HEADER + "2026-11-27 15:29:00,1,2,0.5,1.5,0\n")
    settings = Settings(data_dir=tmp_path, auto_sync=False)
    monkeypatch.setattr(data_sync, "now_ist", lambda: datetime(2026, 11, 30, 16, 0))
    monkeypatch.setattr(
        data_sync,
        "fetch_yahoo",
        lambda start, end: _bars("2026-11-27 15:29", "2026-11-30 09:15", "2026-11-30 15:29"),
    )
    with TestClient(app) as c:
        reloads: list[int] = []
        app.state.sync = DataSync(settings, on_change=lambda: reloads.append(1))
        yield c, src
        assert reloads, "a sync that adds bars reloads the store"


def test_refresh_endpoint_pulls_new_bars(synced: tuple[TestClient, Path]) -> None:
    client, src = synced
    before = client.get("/api/v1/data/status").json()
    assert before["last_bar"] == "2026-11-27 15:29:00"
    assert before["up_to_date"] is False

    body = client.post("/api/v1/data/refresh").json()
    assert body["ok"] is True
    assert body["rows_added"] == 2
    assert body["days_added"] == ["2026-11-30"]
    assert read_last_bar(src) == datetime(2026, 11, 30, 15, 29)
    assert (src.parent.parent / "nifty_1m_nifty_50_minute.parquet").exists()

    after = client.get("/api/v1/data/status").json()
    assert after["up_to_date"] is True
    assert after["last_sync"]["rows_added"] == 2
    assert client.post("/api/v1/data/refresh").json()["rows_added"] == 0


def test_upload_endpoint_merges_csv(synced: tuple[TestClient, Path]) -> None:
    client, src = synced
    csv = HEADER + "2026-11-30 09:15:00,5,6,4,5.5,0\n2026-11-30 09:16:00,5,6,4,5.5,0\n"
    body = client.post("/api/v1/data/upload", content=csv, headers={"Content-Type": "text/csv"}).json()
    assert body["rows_added"] == 2
    assert read_last_bar(src) == datetime(2026, 11, 30, 9, 16)
    bad = client.post("/api/v1/data/upload", content="nonsense", headers={"Content-Type": "text/csv"})
    assert bad.status_code == 422
