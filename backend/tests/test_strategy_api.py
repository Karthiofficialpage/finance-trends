from collections.abc import Iterator

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.api.v1.routes.strategy import get_store
from app.main import app
from app.services.bar_store import BarStore


def _bars() -> pd.DataFrame:
    rows = {
        # day 1: red -> green, anchor 90; DOWN at 09:17 hits target 40 at 09:18
        "2026-11-02 09:15": (100, 101, 90, 92),
        "2026-11-02 09:16": (92, 95, 91, 94),
        "2026-11-02 09:17": (80, 80, 73, 74),
        "2026-11-02 09:18": (74, 74, 39, 45),
        # day 2: doji opening -> no anchor
        "2026-11-03 09:15": (100, 101, 99, 100),
        "2026-11-03 09:16": (100, 102, 99, 101),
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


def test_days_index(client: TestClient) -> None:
    body = client.get("/api/v1/strategy/days").json()
    assert body["days"] == ["2026-11-02", "2026-11-03"]
    assert body["first"] == "2026-11-02"


def test_day_detail(client: TestClient) -> None:
    body = client.get("/api/v1/strategy/days/2026-11-02").json()
    assert body["anchor"] == 90
    assert body["anchor_source"] == "Red Low"
    assert 40 in body["levels"] and 90 in body["levels"]
    assert len(body["bars"]) == 4
    (t,) = body["trades"]
    assert t["outcome"] == "target"
    assert t["trigger_distance"] == 16
    assert t["minutes"] == 1
    assert body["summary"]["right"] == 1
    assert body["next_date"] == "2026-11-03"


def test_doji_day_has_note(client: TestClient) -> None:
    body = client.get("/api/v1/strategy/days/2026-11-03").json()
    assert body["anchor"] is None
    assert body["note"]
    assert body["trades"] == []


def test_unknown_day_404(client: TestClient) -> None:
    assert client.get("/api/v1/strategy/days/2026-11-04").status_code == 404


def test_month(client: TestClient) -> None:
    body = client.get("/api/v1/strategy/months/2026-11").json()
    assert [d["date"] for d in body["days"]] == ["2026-11-02", "2026-11-03"]
    assert body["right"] == 1
    assert client.get("/api/v1/strategy/months/nov").status_code == 422


def test_empty_store(tmp_path: object) -> None:
    from pathlib import Path

    store = BarStore.from_dir(Path(str(tmp_path)))
    assert store.days == []


def test_rules_endpoint() -> None:
    with TestClient(app) as c:
        body = c.get("/api/v1/strategy/rules").json()
    assert body["default_ruleset"] == "v1"
    ids = {r["id"]: r for cat in body["categories"] for r in cat["rules"]}
    assert ids["E2"]["rulesets"] == ["v2", "v3"]
    assert ids["X5"]["optional"] is True
    assert ids["X5"]["rulesets"] == ["v1", "v2", "v3"]
    assert ids["R4"]["rulesets"] == ["v3"]
    assert set(ids["E1"]["rulesets"]) == {"v1", "v2", "v3"}


def test_ruleset_param(client: TestClient) -> None:
    v1 = client.get("/api/v1/strategy/days/2026-11-02?ruleset=v1").json()
    v2 = client.get("/api/v1/strategy/days/2026-11-02?ruleset=v2").json()
    assert v1["ruleset"] == "v1" and v2["ruleset"] == "v2"
    assert v2["rules"]["max_trigger_distance"] == 20
    assert v1["rules"]["max_trigger_distance"] is None
    assert client.get("/api/v1/strategy/days/2026-11-02?ruleset=v9").status_code == 422


def test_day_detail_tolerance_switch(client: TestClient) -> None:
    on = client.get("/api/v1/strategy/days/2026-11-02").json()
    assert on["tolerance"] is True and on["rules"]["target_tolerance"] == 2
    off = client.get("/api/v1/strategy/days/2026-11-02?tolerance=false").json()
    assert off["tolerance"] is False and off["rules"]["target_tolerance"] == 0
    assert off["trades"][0]["outcome"] == "target"  # an exact touch still counts


def test_day_detail_near_miss_distance(client: TestClient) -> None:
    three = client.get("/api/v1/strategy/days/2026-11-02?near_miss=3.5").json()
    assert three["rules"]["target_tolerance"] == 3.5
    off = client.get("/api/v1/strategy/days/2026-11-02?tolerance=false&near_miss=3.5").json()
    assert off["rules"]["target_tolerance"] == 0
    month = client.get("/api/v1/strategy/months/2026-11?near_miss=4").json()
    assert month["target_tolerance"] == 4
    assert client.get("/api/v1/strategy/days/2026-11-02?near_miss=-1").status_code == 422
    assert client.get("/api/v1/strategy/days/2026-11-02?near_miss=99").status_code == 422
