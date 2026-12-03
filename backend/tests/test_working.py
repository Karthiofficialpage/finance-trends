"""Working Strategy engine: entry (E1-E5) and exit (X1-X4) rules."""

import pandas as pd

from app.ml.working import Outcome, Params, Side, run

ANCHOR = 90.0  # levels every 50: ..., 40, 90, 140, ...
NOW = Params(watch=0)  # no opening watch, so entries can start at the 3rd candle


def bars(rows: list[tuple[float, float, float, float]], start: str = "2026-11-02 09:15") -> pd.DataFrame:
    idx = pd.date_range(start, periods=len(rows), freq="1min")
    return pd.DataFrame(rows, index=idx, columns=["open", "high", "low", "close"]).astype(float)


OPEN = [(100, 101, 90, 92), (92, 95, 91, 94)]  # red -> green: line at the 1st candle's low, 90
SELL = (80, 80, 73, 74)  # red, closes 16 below 90 (crosses the 75 line) -> sell, target 40, stop 90


def test_sell_reaches_target() -> None:
    [t], skips = run(bars([*OPEN, SELL, (74, 74, 40, 45)]), ANCHOR, NOW)
    assert (t.side, t.level, t.target, t.entry_price) == (Side.DOWN, 90, 40, 74)
    assert (t.outcome, t.exit_price, t.points) == (Outcome.TARGET, 40, 34)
    assert skips == []


def test_close_at_the_level_stops_out() -> None:
    [t], _ = run(bars([*OPEN, SELL, (74, 92, 70, 90)]), ANCHOR, NOW)
    assert (t.outcome, t.exit_price, t.points) == (Outcome.STOP, 90, -16)


def test_wick_through_the_stop_is_not_a_stop() -> None:
    [t], _ = run(bars([*OPEN, SELL, (74, 95, 70, 80), (80, 82, 60, 70)]), ANCHOR, NOW)
    assert (t.outcome, t.exit_price) == (Outcome.EOD, 70)


def test_target_wins_a_tie_with_the_stop() -> None:
    [t], _ = run(bars([*OPEN, SELL, (74, 95, 40, 91)]), ANCHOR, NOW)
    assert (t.outcome, t.exit_price) == (Outcome.TARGET, 40)


def test_buy_mirror() -> None:
    # green closes 16 above 90 (crosses 105) -> buy, target 140, stop 90
    [t], _ = run(bars([*OPEN, (95, 107, 95, 106), (106, 140, 104, 120)]), ANCHOR, NOW)
    assert (t.side, t.target, t.outcome, t.points) == (Side.UP, 140, Outcome.TARGET, 34)


def test_needs_a_fresh_cross() -> None:
    # the previous close is already below the 75 line: no signal
    trades, skips = run(bars([*OPEN, (80, 80, 70, 74), (74, 74, 72, 73)]), ANCHOR, NOW)
    assert [t.entry_price for t in trades] == [74] and skips == []


def test_one_trade_at_a_time() -> None:
    # a 100-pt grid keeps the first sell (target -10) open; price climbs back above the 75 line and a
    # second red close crosses it again while that trade is still running
    p = Params(grid=100, band=15, watch=0)
    rows = [*OPEN, SELL, (74, 80, 74, 78), (78, 78, 70, 72)]
    trades, skips = run(bars(rows), ANCHOR, p)
    assert len(trades) == 1 and [k.rule for k in skips] == ["E2"]


def test_opening_watch() -> None:
    trades, skips = run(bars([*OPEN, SELL]), ANCHOR, Params(watch=30))
    assert trades == [] and [k.rule for k in skips] == ["E3"]


def test_entry_cutoff() -> None:
    rows = [*OPEN, SELL]
    late = bars(rows, start="2026-11-02 14:58")  # the signal candle is 15:00
    trades, skips = run(late, ANCHOR, NOW)
    assert trades == [] and [k.rule for k in skips] == ["E4"]
    trades, _ = run(late, ANCHOR, Params(watch=0, cutoff=False))
    assert len(trades) == 1


def test_direction_filter() -> None:
    trades, skips = run(bars([*OPEN, SELL]), ANCHOR, Params(watch=0, side="up"))
    assert trades == [] and [k.rule for k in skips] == ["E5"]


def test_near_miss_takes_profit_early() -> None:
    # the low stops 3 short of the 40 target: no win without a near miss, a win at 43 with near=3
    rows = [*OPEN, SELL, (74, 74, 43, 50)]
    [t], _ = run(bars(rows), ANCHOR, NOW)
    assert t.outcome is Outcome.EOD
    [t], _ = run(bars(rows), ANCHOR, Params(watch=0, near=3))
    assert (t.outcome, t.exit_price, t.take_profit, t.points) == (Outcome.TARGET, 43, 43, 31)


def test_near_miss_without_room_is_skipped() -> None:
    # entry 30 past the level: with near=21 the take-profit (61) is above the 60 entry
    rows = [*OPEN, (80, 80, 59, 60)]
    trades, skips = run(bars(rows), ANCHOR, Params(watch=0, near=21))
    assert trades == [] and [k.rule for k in skips] == ["X5"]


SAME = Params(watch=0, confirm="same")
FOLLOW = Params(watch=0, confirm="follow")


def test_same_enters_on_an_agreeing_next_candle() -> None:
    # the sell signal at 74 waits; the next candle is red too, so the sell is taken at its close (70)
    [t], skips = run(bars([*OPEN, SELL, (74, 74, 69, 70), (70, 70, 40, 45)]), ANCHOR, SAME)
    assert (t.side, t.rule, t.entry_price, t.target, t.stop, t.outcome) == (
        Side.DOWN,
        "E6",
        70,
        40,
        90,
        Outcome.TARGET,
    )
    assert skips == []


def test_same_skips_when_the_next_candle_disagrees() -> None:
    trades, skips = run(bars([*OPEN, SELL, (74, 78, 73, 77)]), ANCHOR, SAME)
    assert trades == [] and [(k.rule, k.reason) for k in skips] == [
        ("E6", "the next candle went the other way")
    ]


def test_doji_next_candle_skips() -> None:
    trades, skips = run(bars([*OPEN, SELL, (74, 76, 72, 74)]), ANCHOR, FOLLOW)
    assert trades == [] and skips[0].reason == "the next candle is a doji"


def test_follow_flips_back_to_the_broken_level() -> None:
    # sell signal, then a green candle: buy at 77 back to the 90 level, stopped by a close at or below 40
    [t], _ = run(bars([*OPEN, SELL, (74, 78, 73, 77), (77, 91, 76, 85)]), ANCHOR, FOLLOW)
    assert (t.side, t.flip, t.entry_price, t.target, t.stop) == (Side.UP, True, 77, 90, 40)
    assert (t.outcome, t.exit_price, t.points) == (Outcome.TARGET, 90, 13)


def test_follow_flip_stops_past_the_next_level() -> None:
    [t], _ = run(bars([*OPEN, SELL, (74, 78, 73, 77), (77, 77, 38, 40)]), ANCHOR, FOLLOW)
    assert (t.outcome, t.exit_price) == (Outcome.STOP, 40)


def test_follow_respects_the_side_filter_on_the_flip() -> None:
    p = Params(watch=0, confirm="follow", side="down")
    trades, skips = run(bars([*OPEN, SELL, (74, 78, 73, 77)]), ANCHOR, p)
    assert trades == [] and [k.rule for k in skips] == ["E5"]


def test_signal_on_the_last_candle_has_nothing_to_confirm() -> None:
    trades, skips = run(bars([*OPEN, SELL]), ANCHOR, SAME)
    assert trades == [] and [(k.rule, k.reason) for k in skips] == [("E6", "no candle after it")]


def test_max_loss_stops_on_the_wick() -> None:
    # sell at 74 with a 10-pt hard stop at 84: the wick to 86 stops it at 84 although the close is lower
    [t], _ = run(bars([*OPEN, SELL, (74, 86, 70, 80)]), ANCHOR, Params(watch=0, max_loss=10))
    assert (t.outcome, t.exit_rule, t.exit_price, t.points) == (Outcome.STOP, "X6", 84, -10)


def test_max_loss_fills_at_the_open_after_a_gap() -> None:
    [t], _ = run(bars([*OPEN, SELL, (88, 89, 80, 85)]), ANCHOR, Params(watch=0, max_loss=10))
    assert (t.exit_rule, t.exit_price, t.points) == ("X6", 88, -14)


def test_max_loss_wins_a_tie_with_the_target() -> None:
    [t], _ = run(bars([*OPEN, SELL, (74, 85, 39, 60)]), ANCHOR, Params(watch=0, max_loss=10))
    assert (t.outcome, t.exit_rule) == (Outcome.STOP, "X6")


def test_min_reward_skips_a_close_target() -> None:
    # the take-profit is 34 pts from the 74 entry
    trades, skips = run(bars([*OPEN, SELL]), ANCHOR, Params(watch=0, min_reward=35))
    assert trades == [] and [k.rule for k in skips] == ["E7"]
    trades, _ = run(bars([*OPEN, SELL]), ANCHOR, Params(watch=0, min_reward=34))
    assert len(trades) == 1


def test_x7_books_a_win_at_the_close() -> None:
    # the wick reaches the target 40, the candle closes at 50
    [t], _ = run(bars([*OPEN, SELL, (74, 74, 40, 50)]), ANCHOR, Params(watch=0, close_book=True))
    assert (t.outcome, t.exit_price, t.points, t.exit_rule) == (Outcome.TARGET, 50, 24, "X7")


def test_x7_a_touch_that_closes_behind_the_entry_is_a_stop() -> None:
    p = Params(watch=0, near=25, close_book=True)  # take-profit 65: the wick reaches it, the close is 80
    [t], _ = run(bars([*OPEN, (80, 80, 69, 70), (70, 82, 60, 80)]), ANCHOR, p)
    assert (t.outcome, t.exit_price, t.points, t.exit_rule) == (Outcome.STOP, 80, -10, "X7")


def test_x8_needs_a_close_inside_the_target_range() -> None:
    # target 40, range up to 55: both candles wick to 40; the 1st closes at 60, the 2nd at 54
    rows = [*OPEN, SELL, (74, 74, 40, 60), (60, 60, 40, 54)]
    [t], _ = run(bars(rows), ANCHOR, Params(watch=0, zone_close=True))
    assert (t.outcome, t.exit_time.minute, t.exit_price) == (Outcome.TARGET, 19, 40)
    [b], _ = run(bars(rows), ANCHOR, Params(watch=0, zone_close=True, close_book=True))
    assert (b.exit_price, b.points) == (54, 20)


def test_x8_skips_a_signal_already_inside_the_target_range() -> None:
    trades, skips = run(
        bars([*OPEN, (80, 80, 53, 54), (54, 56, 50, 52)]), ANCHOR, Params(watch=0, zone_close=True)
    )
    assert trades == [] and [k.rule for k in skips] == ["X8"]


def test_x9_a_wick_through_the_stop_exits_at_the_close() -> None:
    rows = [*OPEN, SELL, (74, 95, 70, 80), (80, 82, 78, 79)]
    [t], _ = run(bars(rows), ANCHOR, Params(watch=0, wick_stop=True))
    assert (t.outcome, t.exit_price, t.points, t.exit_rule) == (Outcome.STOP, 80, -6, "X9")
