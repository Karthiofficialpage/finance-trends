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
    body = client.get("/api/v1/strategy/days/2026-11-02?watch=0").json()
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
    body = client.get("/api/v1/strategy/months/2026-11?watch=0").json()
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
    on = client.get("/api/v1/strategy/days/2026-11-02?watch=0").json()
    assert on["tolerance"] is True and on["rules"]["target_tolerance"] == 2
    off = client.get("/api/v1/strategy/days/2026-11-02?tolerance=false&watch=0").json()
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


def test_opening_watch(client: TestClient) -> None:
    # E4 on by default (30 min): the 09:17 signal is only watched, not traded
    body = client.get("/api/v1/strategy/days/2026-11-02").json()
    assert body["rules"]["opening_watch"] == 30
    assert body["trades"] == []
    (s,) = body["skipped"]
    assert s["rule"] == "E4" and "first 30 min" in s["reason"]
    # a 2-minute watch ends at 09:17, so that candle can enter again
    two = client.get("/api/v1/strategy/days/2026-11-02?watch=2").json()
    assert len(two["trades"]) == 1 and two["skipped"] == []
    three = client.get("/api/v1/strategy/days/2026-11-02?watch=3").json()
    assert three["trades"] == []
    month = client.get("/api/v1/strategy/months/2026-11?watch=45").json()
    assert month["opening_watch"] == 45 and month["skipped"] == 1
    assert client.get("/api/v1/strategy/days/2026-11-02?watch=-1").status_code == 422
    assert client.get("/api/v1/strategy/days/2026-11-02?watch=181").status_code == 422


def test_fair_value_gap(client: TestClient) -> None:
    # E5 off by default; on, the 09:17 DOWN entry stands because it leaves a bearish gap
    body = client.get("/api/v1/strategy/days/2026-11-02?watch=0").json()
    assert body["rules"]["fair_value_gap"] is False
    on = client.get("/api/v1/strategy/days/2026-11-02?watch=0&fvg=true").json()
    assert on["rules"]["fair_value_gap"] is True and len(on["trades"]) == 1
    month = client.get("/api/v1/strategy/months/2026-11?watch=0&fvg=true").json()
    assert month["fair_value_gap"] is True


def test_rules_endpoint_has_fair_value_gap() -> None:
    with TestClient(app) as c:
        body = c.get("/api/v1/strategy/rules").json()
    ids = {r["id"]: r for cat in body["categories"] for r in cat["rules"]}
    assert ids["E5"]["optional"] is True
    assert ids["E5"]["rulesets"] == ["v1", "v2", "v3"]


def test_rules_endpoint_has_opening_watch() -> None:
    with TestClient(app) as c:
        body = c.get("/api/v1/strategy/rules").json()
    ids = {r["id"]: r for cat in body["categories"] for r in cat["rules"]}
    assert ids["E4"]["optional"] is True
    assert ids["E4"]["rulesets"] == ["v1", "v2", "v3"]


def test_fail_wait_is_off_by_default(client: TestClient) -> None:
    body = client.get("/api/v1/strategy/days/2026-11-02").json()
    assert body["rules"]["fail_wait"] is False
    on = client.get("/api/v1/strategy/days/2026-11-02?fail_wait=true").json()
    assert on["rules"]["fail_wait"] is True
    month = client.get("/api/v1/strategy/months/2026-11?fail_wait=true").json()
    assert month["fail_wait"] is True


def test_rules_endpoint_has_fail_wait() -> None:
    with TestClient(app) as c:
        body = c.get("/api/v1/strategy/rules").json()
    ids = {r["id"]: r for cat in body["categories"] for r in cat["rules"]}
    assert ids["E6"]["optional"] is True
    assert ids["E6"]["rulesets"] == ["v1", "v2", "v3"]


def test_entry_filters_are_off_by_default_and_echoed(client: TestClient) -> None:
    body = client.get("/api/v1/strategy/days/2026-11-02?watch=0").json()
    r = body["rules"]
    assert (r["trend"], r["entry_min"], r["entry_max"], r["max_trades"]) == (False, None, None, 0)
    q = "watch=0&trend=true&entry_min=17&entry_max=25&max_trades=1"
    on = client.get(f"/api/v1/strategy/days/2026-11-02?{q}").json()
    assert (on["rules"]["trend"], on["rules"]["entry_min"], on["rules"]["max_trades"]) == (True, 17, 1)
    # the DOWN entry closed 16 pts past the level: outside 17-25
    assert on["trades"] == [] and [s["rule"] for s in on["skipped"]] == ["E8"]
    month = client.get(f"/api/v1/strategy/months/2026-11?{q}").json()
    assert month["trend"] is True and month["entry_max"] == 25


def test_entry_window_must_be_in_order(client: TestClient) -> None:
    res = client.get("/api/v1/strategy/days/2026-11-02?entry_min=25&entry_max=17")
    assert res.status_code == 422


def test_lab_lists_every_preset(client: TestClient) -> None:
    body = client.get("/api/v1/strategy/lab?cost=0").json()
    assert body["first"] == "2026-11-02" and body["cost"] == 0
    ids = [p["id"] for p in body["presets"]]
    assert ids[0] == "current" and "one-a-day" in ids
    current = body["presets"][0]
    assert current["config"]["watch"] == 30 and current["metrics"]["sessions"] == 2


def test_lab_evaluates_any_options(client: TestClient) -> None:
    body = client.get("/api/v1/strategy/lab/evaluate?ruleset=v1&watch=0&cost=1").json()
    m = body["metrics"]
    # DOWN at 90 touches 40: booked at that candle's close (X9, on by default), 45 (74 - 45 = 29), minus 1 pt
    assert (m["trades"], m["net_points"], m["win_rate"]) == (1, 28.0, 100.0)
    assert m["equity"] == [{"month": "2026-11", "points": 28.0}]
    assert body["config"]["near_miss"] == 2 and body["config"]["max_trades"] == 0


def test_rules_endpoint_has_the_entry_filters() -> None:
    with TestClient(app) as c:
        body = c.get("/api/v1/strategy/rules").json()
    ids = {r["id"]: r for cat in body["categories"] for r in cat["rules"]}
    for rid in ("E7", "E8", "E9"):
        assert ids[rid]["optional"] is True and ids[rid]["rulesets"] == ["v1", "v2", "v3"]


def test_scalp_param(client: TestClient) -> None:
    for scalp in ("late-orb", "late-orb-20-10", "late-orb-no-guard", "early-orb"):
        assert client.get(f"/api/v1/strategy/days/2026-11-02?scalp={scalp}").status_code == 200
    assert client.get("/api/v1/strategy/days/2026-11-02?scalp=nope").status_code == 422
