from collections.abc import Iterator

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.api.v1.routes.strategy import get_store
from app.main import app
from app.services.bar_store import BarStore


def _bars() -> pd.DataFrame:
    rows = {
        # day 1: red -> green, starting line = 1st candle's low 90
        "2026-11-02 09:15": (100, 101, 90, 92),
        "2026-11-02 09:16": (92, 95, 91, 94),
        "2026-11-02 09:17": (80, 80, 73, 74),
        "2026-11-02 09:18": (74, 74, 39, 45),
        # day 2: doji opening -> no starting line
        "2026-11-03 09:15": (100, 101, 99, 100),
        "2026-11-03 09:16": (100, 102, 99, 101),
        # day 3: green -> red, starting line = 1st candle's high 105
        "2026-11-04 09:15": (100, 105, 99, 104),
        "2026-11-04 09:16": (104, 104, 98, 99),
    }
    idx = pd.DatetimeIndex(list(rows))
    return pd.DataFrame(list(rows.values()), index=idx, columns=["open", "high", "low", "close"]).astype(
        float
    )


@pytest.fixture
def client() -> Iterator[TestClient]:
    store = BarStore(_bars())
    app.dependency_overrides[get_store] = lambda: store
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def test_setup_and_default_levels(client: TestClient) -> None:
    body = client.get("/api/v1/working/days/2026-11-02").json()
    assert body["params"] == {
        "candles": "1m",
        "grid": 50,
        "band": 15,
        "watch": 30,
        "cutoff": True,
        "side": "both",
        "near": 0,
        "confirm": "off",
        "max_loss": 0,
        "min_reward": 0,
        "close_book": False,
        "zone_close": False,
        "wick_stop": False,
    }
    s = body["setup"]
    assert (s["first"]["color"], s["second"]["color"]) == ("red", "green")
    assert s["anchor"] == 90 and s["uses"] == "low"
    prices = [L["price"] for L in body["levels"]]
    assert 90 in prices and 40 in prices and all((p - 90) % 50 == 0 for p in prices)
    start = next(L for L in body["levels"] if L["step"] == 0)
    assert (start["lower"], start["upper"]) == (75, 105)
    assert body["next_date"] == "2026-11-03"


def test_grid_and_band_are_adjustable(client: TestClient) -> None:
    body = client.get("/api/v1/working/days/2026-11-02?grid=20&band=5").json()
    assert body["params"]["grid"] == 20 and body["params"]["band"] == 5
    prices = [L["price"] for L in body["levels"]]
    assert prices == sorted(prices) and all((p - 90) % 20 == 0 for p in prices)
    assert all(L["upper"] - L["price"] == 5 for L in body["levels"])
    assert min(prices) <= 39 - 5 and max(prices) >= 101 + 5  # covers the day's range plus the band


def test_red_second_candle_uses_high(client: TestClient) -> None:
    s = client.get("/api/v1/working/days/2026-11-04").json()["setup"]
    assert s["anchor"] == 105 and s["uses"] == "high"


def test_doji_means_no_line(client: TestClient) -> None:
    body = client.get("/api/v1/working/days/2026-11-03").json()
    assert body["setup"]["anchor"] is None
    assert body["levels"] == [] and "S3" in body["note"]


def test_band_over_half_grid_rejected(client: TestClient) -> None:
    r = client.get("/api/v1/working/days/2026-11-02?grid=20&band=11")
    assert r.status_code == 422


def test_rules_fill_in_numbers(client: TestClient) -> None:
    body = client.get("/api/v1/working/rules?grid=40&band=10").json()
    assert body["name"] == "Working Strategy"
    ids = [r["id"] for st in body["stages"] for r in st["rules"]]
    assert ids == [
        "S1",
        "S2",
        "S3",
        "L1",
        "L2",
        "E1",
        "E2",
        "E3",
        "E4",
        "E5",
        "E6",
        "E7",
        "X1",
        "X2",
        "X3",
        "X4",
        "X5",
        "X6",
        "X7",
        "X8",
        "X9",
    ]
    assert "40 points" in body["stages"][1]["rules"][0]["text"]
    assert body["defaults"]["grid"] == 50 and body["defaults"]["band"] == 15


def test_unknown_day(client: TestClient) -> None:
    assert client.get("/api/v1/working/days/2020-01-01").status_code == 404


def test_trades_and_summary(client: TestClient) -> None:
    # 09:17 red close 74 is 16 below the 90 level -> sell; 09:18 low 39 touches the 40 target
    body = client.get("/api/v1/working/days/2026-11-02?watch=0").json()
    [t] = body["trades"]
    assert (t["side"], t["level"], t["target"], t["entry_price"]) == ("down", 90, 40, 74)
    assert (t["outcome"], t["exit_price"], t["points"]) == ("target", 40, 34)
    assert body["summary"] == {"trades": 1, "wins": 1, "stops": 0, "eod": 0, "points": 34, "skipped": 0}


def test_watch_skips_with_reason(client: TestClient) -> None:
    body = client.get("/api/v1/working/days/2026-11-02").json()  # default 30-minute watch
    assert body["trades"] == []
    assert [k["rule"] for k in body["skipped"]] == ["E3"]


def test_bad_side_rejected(client: TestClient) -> None:
    assert client.get("/api/v1/working/days/2026-11-02?side=sideways").status_code == 422


def test_near_miss_param(client: TestClient) -> None:
    [t] = client.get("/api/v1/working/days/2026-11-02?watch=0&near=2").json()["trades"]
    assert (t["take_profit"], t["exit_price"], t["points"]) == (42, 42, 32)
    assert client.get("/api/v1/working/days/2026-11-02?near=40").status_code == 422


def test_performance_month(client: TestClient) -> None:
    body = client.get("/api/v1/working/performance?day=2026-11-04&view=month&watch=0").json()
    assert body["title"] == "November 2026"
    assert [r["key"] for r in body["rows"]] == ["2026-11-02", "2026-11-03", "2026-11-04"]
    t = body["total"]
    assert (t["sessions"], t["traded_days"], t["trades"], t["wins"], t["points"]) == (3, 1, 1, 1, 34)
    assert body["rows"][-1]["cumulative"] == 34 and body["best_day"]["key"] == "2026-11-02"


def test_performance_months_and_years(client: TestClient) -> None:
    months = client.get("/api/v1/working/performance?day=2026-11-04&view=months&watch=0").json()
    assert [r["key"] for r in months["rows"]] == ["2026-11"] and months["title"] == "Dec 2025 to Nov 2026"
    years = client.get("/api/v1/working/performance?day=2026-11-04&view=years&watch=0").json()
    assert [r["key"] for r in years["rows"]] == ["2026"] and years["total"]["points"] == 34


def test_twelve_months_of_december_is_the_calendar_year() -> None:
    days = ["2023-12-01 09:15", "2023-12-01 09:16", "2024-01-02 09:15", "2024-01-02 09:16"]
    days += ["2024-12-31 09:15", "2024-12-31 09:16"]
    bars = pd.DataFrame(
        [(100, 101, 90, 92), (92, 95, 91, 94)] * 3,
        index=pd.DatetimeIndex(days),
        columns=["open", "high", "low", "close"],
    ).astype(float)
    store = BarStore(bars)
    app.dependency_overrides[get_store] = lambda: store
    with TestClient(app) as c:
        body = c.get("/api/v1/working/performance?day=2024-12-31&view=months").json()
    app.dependency_overrides.clear()
    assert body["title"] == "Jan 2024 to Dec 2024"
    assert [r["key"] for r in body["rows"]] == ["2024-01", "2024-12"]


def test_next_candle_param(client: TestClient) -> None:
    # day 1: the red 09:18 candle confirms the 09:17 sell, entered at its close (45). It is the day's last
    # candle, so the trade closes there too (X4)
    body = client.get("/api/v1/working/days/2026-11-02?watch=0&confirm=same").json()
    [t] = body["trades"]
    assert (t["rule"], t["entry_price"], t["stop"], t["flip"], t["outcome"]) == ("E6", 45, 90, False, "eod")
    rules = client.get("/api/v1/working/rules?confirm=follow").json()
    e6 = next(r for st in rules["stages"] for r in st["rules"] if r["id"] == "E6")
    assert e6["title"] == "Next candle: follow"
    assert client.get("/api/v1/working/days/2026-11-02?confirm=maybe").status_code == 422


def test_cost_is_charged_per_trade(client: TestClient) -> None:
    body = client.get("/api/v1/working/performance?day=2026-11-04&view=month&watch=0&cost=1.5").json()
    assert body["cost"] == 1.5 and body["total"]["points"] == 32.5  # 34 gross, one trade


def test_max_loss_and_min_reward_params(client: TestClient) -> None:
    [t] = client.get("/api/v1/working/days/2026-11-02?watch=0&max_loss=20").json()["trades"]
    assert (t["hard_stop"], t["exit_rule"]) == (94, "X1")
    body = client.get("/api/v1/working/days/2026-11-02?watch=0&min_reward=40").json()
    assert body["trades"] == [] and [k["rule"] for k in body["skipped"]] == ["E7"]
