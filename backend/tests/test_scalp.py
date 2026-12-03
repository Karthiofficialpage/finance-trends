import numpy as np
import pandas as pd

from app.ml.scalp import Guard, ScalpConfig, ScalpOutcome, run_scalp_day
from app.ml.strategy import Outcome, Side, Trade
from app.services.bar_store import BarStore
from app.services.lab import SCALPS, LabScalpConfig, combine, replay_scalp

FLAT = (100.0, 105.0, 95.0, 100.0)  # range 95-105


def _bars(rows: list[tuple[float, float, float, float]], day: str = "2026-11-02") -> pd.DataFrame:
    idx = pd.date_range(f"{day} 09:15", periods=len(rows), freq="1min")
    return pd.DataFrame(rows, index=idx, columns=["open", "high", "low", "close"]).astype(float)


def _day(after: list[tuple[float, float, float, float]], quiet: int = 60) -> pd.DataFrame:
    """15 range candles, quiet inside-range candles up to `quiet` minutes, then `after`."""
    return _bars([FLAT] * 15 + [(100, 102, 98, 100)] * (quiet - 15) + after)


CFG = ScalpConfig(guard=Guard.NONE)


def test_late_break_up_hits_the_take_profit() -> None:
    (t,) = run_scalp_day(_day([(100, 107, 100, 106), (106, 121.5, 105, 120)]), CFG)
    assert (t.side, t.entry_price, t.exit_price, t.outcome, t.points) == (
        Side.UP,
        106,
        121,
        ScalpOutcome.TARGET,
        15,
    )
    assert t.entry_time == pd.Timestamp("2026-11-02 10:15")


def test_a_candle_touching_both_sides_is_a_stop() -> None:
    (t,) = run_scalp_day(_day([(100, 100, 93, 94), (94, 120, 78, 100)]), CFG)
    assert (t.side, t.outcome, t.points) == (Side.DOWN, ScalpOutcome.STOP, -15)


def test_an_early_break_uses_up_that_side() -> None:
    # breaks up at 09:31 (before 10:15): the later break up is not taken, the later break down is
    early = [(100, 107, 100, 106), *[(100, 102, 98, 100)] * 10, (100, 108, 100, 107), (100, 100, 90, 93)]
    trades = run_scalp_day(_bars([*[FLAT] * 15, *early]), ScalpConfig(start=20, guard=Guard.NONE))
    assert [t.side for t in trades] == [Side.DOWN]


def test_open_at_the_close_exits_end_of_day() -> None:
    (t,) = run_scalp_day(_day([(100, 107, 100, 106), (106, 110, 104, 109)]), CFG)
    assert (t.outcome, t.points) == (ScalpOutcome.EOD, 3)


def _grid(side: Side, bars: pd.DataFrame) -> list[Trade]:
    ts = bars.index
    return [Trade(side, 0.0, 0.0, ts[50], 100.0, ts[-1], 100.0, Outcome.EOD)]


def test_guard_keeps_the_scalp_out_of_the_grid_trade() -> None:
    bars = _day([(100, 107, 100, 106), (106, 121.5, 105, 120)])
    assert run_scalp_day(bars, ScalpConfig(guard=Guard.FLAT), _grid(Side.UP, bars)) == []
    assert len(run_scalp_day(bars, ScalpConfig(guard=Guard.SAME), _grid(Side.UP, bars))) == 1
    assert run_scalp_day(bars, ScalpConfig(guard=Guard.SAME), _grid(Side.DOWN, bars)) == []
    assert len(run_scalp_day(bars, ScalpConfig(guard=Guard.FLAT), [])) == 1


def test_lab_replays_scalps_and_combines_them_in_time_order() -> None:
    bars = _day([(100, 107, 100, 106), (106, 121.5, 105, 120)])
    store = BarStore(bars)
    t = replay_scalp(store, LabScalpConfig(CFG))
    assert t.tolist() == [[0, 10 * 60 + 15, 15.0, 0]]
    both = combine(t, np.array([[0, 9 * 60 + 50, -5.0, 1]]))
    assert both[:, 1].tolist() == [9 * 60 + 50, 10 * 60 + 15]


def test_scalp_presets_have_unique_ids_and_keys() -> None:
    assert len({s.id for s in SCALPS}) == len(SCALPS)
    assert len({s.config.key for s in SCALPS}) == len(SCALPS)


def test_scalp_day_reports_the_range_bracket_and_trades() -> None:
    from app.services.strategy_view import scalp_day

    out = scalp_day(_day([(100, 107, 100, 106), (106, 121.5, 105, 120)]), None)
    assert out is not None
    assert (out.top, out.bottom, out.take_profit, out.stop, out.guard) == (105, 95, 15, 15, "flat")
    assert out.trade_from - out.range_start == 60 * 60
    (t,) = out.trades
    assert (t.take_profit, t.stop, t.outcome, t.points, t.minutes) == (121, 91, "target", 15, 1)
    assert out.net_points == 15


def test_day_detail_uses_the_chosen_scalp() -> None:
    from datetime import date as date_

    from app.services.strategy_view import day_detail

    times = pd.date_range("2026-11-02 09:15", periods=120, freq="1min")
    close = [100.0] * 15 + [100.0 + i for i in range(1, 106)]
    bars = pd.DataFrame(
        {"open": close, "high": [c + 0.5 for c in close], "low": [c - 0.5 for c in close], "close": close},
        index=times,
    )
    store = BarStore(bars)
    d = date_(2026, 11, 2)
    late = day_detail(store, d).scalp
    early = day_detail(store, d, scalp=ScalpConfig(start=15, take_profit=20.0, stop=10.0)).scalp
    assert late is not None and early is not None
    assert (late.take_profit, late.stop) == (15.0, 15.0)
    assert (early.take_profit, early.stop) == (20.0, 10.0)
    assert early.trade_from < late.trade_from
