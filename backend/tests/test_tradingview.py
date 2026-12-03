from datetime import datetime
from pathlib import Path

import pandas as pd
from fastapi.testclient import TestClient

from app.main import app
from app.services.bar_store import BarStore
from app.services.tradingview import IST_OFFSET, TvBars, is_nifty, tv_path

DAY = "2026-11-02"


def _unix(hhmm: str, day: str = DAY) -> int:
    return int(pd.Timestamp(f"{day} {hhmm}").timestamp()) - IST_OFFSET  # TradingView sends UTC seconds


def _bar(hhmm: str, px: float, day: str = DAY) -> dict[str, float]:
    return {"time": _unix(hhmm, day), "open": px, "high": px + 2, "low": px - 2, "close": px + 1}


def _tv(tmp_path: Path, now: str, calls: list[int]) -> TvBars:
    return TvBars(tmp_path, on_change=lambda: calls.append(1), now=lambda: datetime.fromisoformat(now))


def test_symbol_check() -> None:
    assert is_nifty("NSE:NIFTY") and is_nifty("NIFTY")
    assert not is_nifty("NSE:NIFTY1!") and not is_nifty("NSE:BANKNIFTY")


def test_ingest_keeps_closed_session_minutes_in_ist(tmp_path: Path) -> None:
    calls: list[int] = []
    tv = _tv(tmp_path, f"{DAY} 10:00:30", calls)
    res = tv.ingest([_bar("09:14", 1), _bar("09:15", 100), _bar("09:59", 101), _bar("10:00", 102)])
    # 09:14 is before the session, 10:00 is still forming at 10:00:30
    assert (res.received, res.kept, res.changed, res.days) == (4, 2, 2, [DAY])
    assert [t.strftime("%H:%M") for t in tv.bars.index] == ["09:15", "09:59"]
    assert tv_path(tmp_path).read_text().splitlines()[1] == f"{DAY} 09:15:00,100.0,102.0,98.0,101.0,0"
    assert calls == [] and not res.rebuilt  # the session is still running: no store rebuild yet


def test_same_candles_change_nothing_and_new_values_replace(tmp_path: Path) -> None:
    tv = _tv(tmp_path, f"{DAY} 16:00", [])
    tv.ingest([_bar("09:15", 100), _bar("09:16", 110)])
    assert tv.ingest([_bar("09:15", 100), _bar("09:16", 110)]).changed == 0
    res = tv.ingest([_bar("09:15", 100), _bar("09:16", 111)])
    assert res.changed == 1 and float(tv.bars["open"].iloc[1]) == 111


def test_store_rebuilds_once_the_day_is_over(tmp_path: Path) -> None:
    calls: list[int] = []
    clock = {"now": f"{DAY} 15:00:30"}
    tv = TvBars(tmp_path, on_change=lambda: calls.append(1), now=lambda: datetime.fromisoformat(clock["now"]))
    tv.ingest([_bar("14:59", 100)])
    assert calls == []
    clock["now"] = f"{DAY} 15:30:05"
    res = tv.ingest([_bar("15:29", 101)])
    assert res.rebuilt and calls == [1] and tv.pending == set()


def test_tradingview_candles_win_in_the_store(tmp_path: Path) -> None:
    idx = pd.date_range(f"{DAY} 09:15", periods=3, freq="1min")
    yahoo = pd.DataFrame({"open": 1.0, "high": 1.0, "low": 1.0, "close": 1.0}, index=idx)
    yahoo.to_parquet(tmp_path / "nifty_1m_test.parquet")
    TvBars(tmp_path, on_change=lambda: None, now=lambda: datetime.fromisoformat(f"{DAY} 16:00")).ingest(
        [_bar("09:16", 100)]
    )
    bars = BarStore.from_dir(tmp_path).bars(pd.Timestamp(DAY).date())
    assert bars["open"].tolist() == [1.0, 100.0, 1.0]


def test_live_overlay(tmp_path: Path) -> None:
    tv = _tv(tmp_path, f"{DAY} 16:00", [])
    tv.ingest([_bar("09:16", 100)])
    idx = pd.date_range(f"{DAY} 09:15", periods=2, freq="1min")
    closed = pd.DataFrame({"open": 1.0, "high": 1.0, "low": 1.0, "close": 1.0}, index=idx)
    assert tv.overlay(closed)["open"].tolist() == [1.0, 100.0]


def test_endpoint_refuses_other_symbols() -> None:
    with TestClient(app) as c:
        r = c.post("/api/v1/data/tradingview", json={"symbol": "NSE:BANKNIFTY", "bars": []})
        assert r.status_code == 422
        assert "tradingview" in c.get("/api/v1/data/status").json()
