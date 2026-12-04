from collections.abc import Iterator

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.api.v1.routes.strategy import get_store
from app.main import app
from app.services.bar_store import BarStore


def _bars() -> pd.DataFrame:
    rows = [
        (100, 101, 90, 92),  # red -> green: starting line at the 1st candle's low, 90
        (92, 95, 91, 94),
        (95, 96, 88, 94),  # touches 90
        (94, 107, 93, 106),  # breaks up past 105, body crossing
        (106, 112, 105, 110),  # green in the corridor 105..125 -> buy at 110, target 140
        (110, 141, 109, 135),  # reaches 140
    ]
    idx = pd.date_range("2026-11-02 09:15", periods=len(rows), freq="1min")
    return pd.DataFrame(rows, index=idx, columns=["open", "high", "low", "close"]).astype(float)


@pytest.fixture
def client() -> Iterator[TestClient]:
    store = BarStore(_bars())
    app.dependency_overrides[get_store] = lambda: store
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def test_day_has_the_trade_in_working_shape(client: TestClient) -> None:
    r = client.get("/api/v1/level-break/days/2026-11-02?watch=0")
    assert r.status_code == 200
    body = r.json()
    [t] = body["trades"]
    assert (t["side"], t["entry_price"], t["target"], t["exit_rule"], t["outcome"]) == (
        "up",
        110,
        140,
        "T1",
        "target",
    )
    assert body["summary"]["wins"] == 1
    assert body["setup"]["anchor"] == 90


def test_watch_skips_the_signal(client: TestClient) -> None:
    body = client.get("/api/v1/level-break/days/2026-11-02").json()
    assert body["trades"] == []
    assert [k["rule"] for k in body["skipped"]] == ["B5"]


def test_performance_and_rules(client: TestClient) -> None:
    p = client.get("/api/v1/level-break/performance?day=2026-11-02&view=years&watch=0&cost=1").json()
    assert p["total"]["trades"] == 1 and p["total"]["points"] == 29
    rules = client.get("/api/v1/level-break/rules?target=points&target_pts=10&stop=20").json()
    assert rules["params"]["target"] == "points" and rules["params"]["target_pts"] == 10
    assert [s["id"] for s in rules["stages"]] == ["setup", "levels", "entry", "exit"]


def test_bad_numbers_are_422(client: TestClient) -> None:
    assert client.get("/api/v1/level-break/days/2026-11-02?band=40").status_code == 422


def test_replay_day_carries_level_break_when_asked(client: TestClient) -> None:
    off = client.get("/api/v1/strategy/days/2026-11-02").json()
    assert off["level_break"] is None
    on = client.get("/api/v1/strategy/days/2026-11-02?lb=true&lb_watch=0&lb_stop=12").json()
    lb = on["level_break"]
    assert lb["anchor"] == 90 and lb["net_points"] == 30
    [t] = lb["trades"]
    assert (t["side"], t["entry_price"], t["take_profit"], t["stop"], t["exit_rule"], t["outcome"]) == (
        "up",
        110,
        140,
        98,
        "T1",
        "target",
    )
