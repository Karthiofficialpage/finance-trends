from collections.abc import Iterator
from datetime import datetime

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.api.v1.routes.strategy import get_live
from app.main import app
from app.services.live import LiveFeed, market_state, split_bars


def _raw() -> pd.DataFrame:
    rows = {
        "2026-12-03 09:14": (100, 100, 100, 100),  # pre-open: dropped
        "2026-12-03 09:15": (100, 101, 90, 92),
        "2026-12-03 09:16": (92, 95, 91, 94),
        "2026-12-03 09:17": (80, 80, 73, 74),
        "2026-12-03 09:18": (74, 75, 70, 71),  # still forming at 09:18:30
    }
    idx = pd.DatetimeIndex(list(rows))
    return pd.DataFrame(list(rows.values()), index=idx, columns=["open", "high", "low", "close"]).astype(
        float
    )


NOW = datetime(2026, 12, 3, 9, 18, 30)


def test_market_state() -> None:
    assert market_state(datetime(2026, 12, 3, 9, 0)) == "pre"
    assert market_state(datetime(2026, 12, 3, 12, 0)) == "open"
    assert market_state(datetime(2026, 12, 3, 15, 29, 30)) == "open"
    assert market_state(datetime(2026, 12, 3, 15, 31)) == "closed"
    assert market_state(datetime(2026, 12, 5, 12, 0)) == "closed"  # Saturday


def test_split_keeps_closed_minutes_and_the_forming_one() -> None:
    live = split_bars(_raw(), NOW)
    assert [t.strftime("%H:%M") for t in live.closed.index] == ["09:15", "09:16", "09:17"]
    assert live.forming is not None and live.forming["close"] == 71
    assert live.forming_time == datetime(2026, 12, 3, 9, 18)
    assert live.market == "open"


def test_split_after_the_close_has_no_forming_candle() -> None:
    live = split_bars(_raw(), datetime(2026, 12, 3, 16, 0))
    assert len(live.closed) == 4
    assert live.forming is None


def test_feed_caches_and_survives_a_failed_fetch() -> None:
    calls = 0

    def fetch() -> pd.DataFrame:
        nonlocal calls
        calls += 1
        if calls > 1:
            raise RuntimeError("yahoo down")
        return _raw()

    feed = LiveFeed(fetch=fetch, now=lambda: NOW, ttl=0)
    assert len(feed.get().closed) == 3
    assert len(feed.get().closed) == 3  # the second fetch failed: previous bars served
    assert calls == 2


@pytest.fixture
def client() -> Iterator[TestClient]:
    feed = LiveFeed(fetch=_raw, now=lambda: NOW)
    app.dependency_overrides[get_live] = lambda: feed
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def test_live_endpoint(client: TestClient) -> None:
    body = client.get("/api/v1/strategy/live?ruleset=v1").json()
    assert body["market"] == "open"
    assert body["session_date"] == "2026-12-03"
    assert body["forming"]["close"] == 71
    detail = body["detail"]
    assert len(detail["bars"]) == 3
    assert detail["anchor"] == 90  # red -> green opening, as in the replay tests
