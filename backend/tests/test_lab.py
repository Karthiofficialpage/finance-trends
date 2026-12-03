from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from app.ml.strategy import EntryFilters
from app.services.bar_store import BarStore
from app.services.lab import PRESETS, Lab, LabConfig, replay, score


def _store(days: dict[str, list[tuple[float, float, float, float]]]) -> BarStore:
    frames = []
    for d, rows in days.items():
        idx = pd.date_range(f"{d} 09:15", periods=len(rows), freq="1min")
        frames.append(pd.DataFrame(rows, index=idx, columns=["open", "high", "low", "close"]))
    return BarStore(pd.concat(frames).astype(float))


OPEN = [(100.0, 101.0, 90.0, 92.0), (92.0, 95.0, 91.0, 94.0)]  # anchor 90, day open 100
WIN = [*OPEN, (80, 80, 73, 74), (74, 74, 41.5, 45)]  # DOWN at 90, low 41.5 within X5 2 pts of target 40
LOSS = [*OPEN, (80, 80, 73, 74), (74, 92, 70, 91)]  # DOWN at 90 fails: close 91 back above 90


def test_wins_are_booked_at_the_limit_price_not_the_candle_low() -> None:
    store = _store({"2026-11-02": WIN})
    off = LabConfig(watch=0, filters=EntryFilters(close_book=False))  # X9 off
    t = replay(store, off)
    # the engine exits at the low 41.5 (+32.5 pts); a limit order at 40 + 2 fills at 42: +32
    assert t.tolist() == [[0, 9 * 60 + 17, 32.0, 0]]
    # X9 on (the default): booked at that candle's close, 45: +29
    assert replay(store, LabConfig(watch=0)).tolist() == [[0, 9 * 60 + 17, 29.0, 0]]
    # X5 off: 41.5 never touches 40, so the trade is closed at the last close, 45 (X3): +29
    exact = replay(store, LabConfig(tolerance=False, watch=0))
    assert exact.tolist() == [[0, 9 * 60 + 17, 29.0, 2]]


def test_score_counts_costs_days_and_drawdown() -> None:
    store = _store({"2026-11-02": WIN, "2026-11-03": LOSS, "2026-11-04": [*OPEN, (94, 95, 93, 94)]})
    m = score(store, replay(store, LabConfig(watch=0)), cost=1.0)
    assert (m.sessions, m.trades, m.trades_per_day) == (3, 2, 0.67)
    assert m.active_days == pytest.approx(66.7)
    assert (m.win_rate, m.avg_win, m.avg_loss) == (50.0, 28.0, -18.0)  # +29 (X9 close) - 1, (74 - 91) - 1
    assert (m.net_points, m.per_trade, m.green_days, m.max_drawdown) == (10.0, 5.0, 50.0, 18.0)
    assert m.equity == [("2026-11", 10.0)] and m.by_year == [(2026, 10.0)]
    late = score(store, replay(store, LabConfig(watch=0)), cost=1.0, since=date(2026, 11, 3))
    assert (late.sessions, late.trades, late.net_points) == (2, 1, -18.0)


def test_lab_caches_replays_on_disk(tmp_path: Path) -> None:
    store = _store({"2026-11-02": WIN})
    cfg = LabConfig(watch=0, filters=EntryFilters(max_trades=1))
    first = Lab(store, tmp_path, "test").trades(cfg)
    (cached,) = (tmp_path / "lab").glob("*.npy")
    again = Lab(store, tmp_path, "test").trades(cfg)
    assert np.array_equal(first, again) and cached.exists()


def test_x5_off_configs_share_a_key() -> None:
    assert LabConfig(tolerance=False, near_miss=2).key == LabConfig(tolerance=False, near_miss=9).key
    assert LabConfig(near_miss=2).key != LabConfig(near_miss=9).key


def test_presets_have_unique_ids_and_known_rulesets() -> None:
    assert len({p.id for p in PRESETS}) == len(PRESETS)
    assert {p.config.ruleset for p in PRESETS} <= {"v1", "v2", "v3"}
    assert sum(p.tag == "recommended" for p in PRESETS) == 1
