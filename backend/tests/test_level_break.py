"""Level Break engine: touch (B1), break (B2), corridor candle (B3/B4) and exits (T1-T5)."""

import pandas as pd

from app.ml.level_break import Params, run
from app.ml.working import Side

ANCHOR = 90.0  # levels every 50: ..., 40, 90, 140, ...; ranges ±15
NOW = Params(watch=0, after=0)


def bars(rows: list[tuple[float, float, float, float]]) -> pd.DataFrame:
    idx = pd.date_range("2026-11-02 09:15", periods=len(rows), freq="1min")
    return pd.DataFrame(rows, index=idx, columns=["open", "high", "low", "close"]).astype(float)


OPEN = [(100, 101, 95, 96), (96, 97, 94, 95)]  # anything: the anchor is given
TOUCH = (95, 96, 88, 94)  # reaches 90
BREAK_UP = (94, 107, 93, 106)  # opens under 105, closes past 90 + 15
GREEN_IN = (106, 112, 105, 110)  # opens and closes in the corridor 105..125, green -> buy, target 140
RED_IN = (110, 111, 106, 107)  # red -> sell back to 90


def test_green_corridor_candle_buys_to_the_next_level() -> None:
    [t] = run(bars([*OPEN, TOUCH, BREAK_UP, GREEN_IN, (110, 141, 109, 135)]), ANCHOR, NOW)
    assert (t.side, t.level, t.entry_price, t.target) == (Side.UP, 90, 110, 140)
    assert (t.exit_rule, t.exit_price, t.points, t.with_break) == ("T1", 140, 30, True)


def test_red_corridor_candle_sells_back_to_the_level() -> None:
    [t] = run(bars([*OPEN, TOUCH, BREAK_UP, RED_IN, (107, 108, 89, 92)]), ANCHOR, NOW)
    assert (t.side, t.target, t.exit_rule, t.points, t.with_break) == (Side.DOWN, 90, "T1", 17, False)


def test_no_entry_without_a_touch_first() -> None:
    assert run(bars([*OPEN, (95, 96, 93, 94), BREAK_UP, GREEN_IN]), ANCHOR, NOW) == []


def test_break_must_cross_with_its_body() -> None:
    gap = (106, 108, 104, 107)  # opens already past 105
    assert run(bars([*OPEN, TOUCH, gap, GREEN_IN]), ANCHOR, NOW) == []
    assert (
        len(run(bars([*OPEN, TOUCH, gap, GREEN_IN, GREEN_IN]), ANCHOR, Params(watch=0, body_cross=False)))
        == 1
    )


def test_corridor_candle_must_stay_between_the_ranges() -> None:
    too_far = (110, 128, 109, 127)  # closes in the next level's range (125+)
    back_in = (106, 107, 100, 102)  # closes back inside the broken range
    assert run(bars([*OPEN, TOUCH, BREAK_UP, too_far]), ANCHOR, NOW) == []
    assert run(bars([*OPEN, TOUCH, BREAK_UP, back_in]), ANCHOR, NOW) == []


def test_time_exit_from_the_fifth_candle() -> None:
    flat = (110, 112, 108, 111)
    under = (111, 111, 108, 109)  # closes below the 110 entry
    rows = [*OPEN, TOUCH, BREAK_UP, GREEN_IN, under, under, flat, flat, under]
    [t] = run(bars(rows), ANCHOR, Params(watch=0))  # after = 5: candles 1 and 2 under the entry don't count
    assert (t.exit_rule, t.exit_i - t.entry_i, t.exit_price) == ("T2", 5, 109)


def test_stop_loss_and_tie_counts_as_stop() -> None:
    rows = [*OPEN, TOUCH, BREAK_UP, GREEN_IN, (110, 141, 95, 120)]
    [t] = run(bars(rows), ANCHOR, Params(watch=0, after=0, stop=10))
    assert (t.exit_rule, t.exit_price, t.points) == ("T3", 100, -10)


def test_fade_always_bets_back_to_the_level() -> None:
    [t] = run(
        bars([*OPEN, TOUCH, BREAK_UP, GREEN_IN, (110, 111, 89, 95)]),
        ANCHOR,
        Params(watch=0, direction="fade"),
    )
    assert (t.side, t.target, t.exit_rule) == (Side.DOWN, 90, "T1")
