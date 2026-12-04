from collections.abc import Iterator
from datetime import datetime
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.api.v1.routes.chart import get_sent
from app.api.v1.routes.strategy import get_store
from app.main import app
from app.services.bar_store import BarStore
from app.services.candles import resample
from app.services.investing import IST_OFFSET, SentBars


def _minutes(day: str, start: str, n: int, base: float = 100.0) -> pd.DataFrame:
    idx = pd.date_range(f"{day} {start}", periods=n, freq="1min")
    px = [base + i for i in range(n)]
    return pd.DataFrame(
        {
            "open": px,
            "high": [p + 0.5 for p in px],
            "low": [p - 0.5 for p in px],
            "close": [p + 0.25 for p in px],
        },
        index=idx,
    )


def test_resample_counts_from_the_open() -> None:
    bars = _minutes("2026-11-02", "09:15", 375)  # the whole session, 09:15-15:29
    five = resample(bars, "5m")
    assert len(five) == 75
    first = five.iloc[0]
    assert five.index[0] == pd.Timestamp("2026-11-02 09:15")
    assert (first["open"], first["high"], first["low"], first["close"]) == (100, 104.5, 99.5, 104.25)
    hours = resample(bars, "1h")
    assert [t.strftime("%H:%M") for t in hours.index] == [
        "09:15", "10:15", "11:15", "12:15", "13:15", "14:15", "15:15",
    ]  # fmt: skip
    assert resample(bars, "30m").index[1] == pd.Timestamp("2026-11-02 09:45")


def test_resample_days_weeks_months_use_the_first_trading_day() -> None:
    bars = pd.concat([_minutes(d, "09:15", 3) for d in ("2026-11-03", "2026-11-04", "2026-11-10")])
    days = resample(bars, "1D")
    assert list(days.index.strftime("%Y-%m-%d")) == ["2026-11-03", "2026-11-04", "2026-11-10"]
    weeks = resample(bars, "1W")
    assert list(weeks.index.strftime("%Y-%m-%d")) == ["2026-11-03", "2026-11-10"]  # Tue, not Mon
    assert weeks.iloc[0]["close"] == days.iloc[1]["close"]
    months = resample(bars, "1M")
    assert len(months) == 1 and months.index[0] == pd.Timestamp("2026-11-03")


def _epoch(ts: str) -> int:
    return int(pd.Timestamp(ts).value // 1_000_000_000) - IST_OFFSET  # IST wall time -> Unix s (UTC)


def _sent_rows(day: str, n: int, base: float) -> list[dict[str, float]]:
    out = []
    for i in range(n):
        t = pd.Timestamp(f"{day} 09:15") + pd.Timedelta(minutes=5 * i)
        o = base + 10 * i
        out.append(
            {"time": _epoch(str(t)), "open": o, "high": o + 8, "low": o - 3, "close": o + 5, "volume": 1000.0}
        )
    return out


def test_sent_candles_are_cleaned_and_saved_one_csv_a_day(tmp_path: Path) -> None:
    now = datetime(2026, 11, 3, 9, 31)  # 09:30 candle is still forming
    sent = SentBars(tmp_path, now=lambda: now)
    rows = _sent_rows("2026-11-02", 3, 100) + _sent_rows("2026-11-03", 4, 200)
    rows.append({"time": _epoch("2026-11-02 09:17"), "open": 1, "high": 1, "low": 1, "close": 1})  # off grid
    rows.append({"time": _epoch("2026-11-02 08:00"), "open": 1, "high": 1, "low": 1, "close": 1})  # pre-open
    r = sent.ingest(rows)
    assert (r.received, r.kept, r.changed) == (9, 6, 6)
    assert r.days == ["2026-11-02", "2026-11-03"]
    assert r.files == ["investing/nifty_5m_2026-11-02.csv", "investing/nifty_5m_2026-11-03.csv"]
    text = (tmp_path / "investing/nifty_5m_2026-11-02.csv").read_text().splitlines()
    assert text[0] == "date,open,high,low,close,volume"
    assert text[1] == "2026-11-02 09:15:00,100.0,108.0,97.0,105.0,1000"
    assert len(text) == 4
    # the same candles again change nothing; a later send fills in the rest of the day
    assert sent.ingest(rows).changed == 0
    # a new process reads the files back
    again = SentBars(tmp_path, now=lambda: now)
    assert len(again.bars) == 6 and again.status()["days"] == 2


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    hist = pd.concat([_minutes("2026-11-02", "09:15", 60, 100), _minutes("2026-11-03", "09:15", 60, 300)])
    store = BarStore(hist)
    sent = SentBars(tmp_path, now=lambda: datetime(2026, 12, 1, 18, 0))
    app.dependency_overrides[get_store] = lambda: store
    app.dependency_overrides[get_sent] = lambda: sent
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def test_candles_page_back_in_time(client: TestClient) -> None:
    body = client.get("/api/v1/chart/candles?tf=5m&limit=5").json()
    assert len(body["bars"]) == 5 and body["has_more"] and body["total"] == 24
    older = client.get(f"/api/v1/chart/candles?tf=5m&limit=100&before={body['bars'][0]['time']}").json()
    assert len(older["bars"]) == 19 and not older["has_more"]
    assert older["bars"][-1]["time"] < body["bars"][0]["time"]
    assert client.get("/api/v1/chart/candles?tf=7m").status_code == 422
    assert client.get("/api/v1/chart/candles?tf=1m&candles=5m-sent").status_code == 422


def test_sent_candles_win_and_run_the_working_strategy(client: TestClient) -> None:
    rows = _sent_rows("2026-11-03", 12, 1000)
    r = client.post("/api/v1/data/investing", json={"symbol": "17940", "interval": "5m", "bars": rows})
    assert r.status_code == 200 and r.json()["changed"] == 12
    assert client.post(
        "/api/v1/data/investing", json={"symbol": "AAPL", "interval": "5m", "bars": rows}
    ).status_code == 422  # fmt: skip

    mixed = client.get("/api/v1/chart/candles?tf=5m&candles=5m&limit=100").json()["bars"]
    by_time = {b["time"]: b for b in mixed}
    t0 = int(pd.Timestamp("2026-11-03 09:15").value // 1_000_000_000)
    assert by_time[t0]["open"] == 1000  # the sent candle, not the history's 300
    assert client.get("/api/v1/working/days?candles=5m-sent").json()["days"] == ["2026-11-03"]
    day = client.get("/api/v1/working/days/2026-11-03?candles=5m-sent").json()
    assert day["setup"]["first"]["time"] == t0 and len(day["bars"]) == 12
    assert "09:20 candle" in day["setup"]["steps"][0]
    status = client.get("/api/v1/data/status").json()["investing"]
    assert status["rows"] == 12 and status["last_day"] == "2026-11-03"


def test_insights(client: TestClient) -> None:
    body = client.get("/api/v1/chart/insights").json()
    assert body["ok"] and body["day"] == "2026-11-03"
    assert body["prev"]["date"] == "2026-11-02"
    assert set(body["pivots_next"]) == {"classic", "fibonacci", "camarilla"}
    assert body["profile"][0]["label"] == "09:15"


def test_candles_after_reaches_back_in_one_request(client: TestClient) -> None:
    t0 = int(pd.Timestamp("2026-11-02 09:30").value // 1_000_000_000)
    body = client.get(f"/api/v1/chart/candles?tf=5m&limit=2&after={t0}").json()
    # 09:30 is the 4th candle of the first day: 2 more before it for warm-up, then everything after
    assert body["bars"][0]["time"] == t0 - 2 * 300
    assert len(body["bars"]) == 24 - 1 and body["has_more"]
