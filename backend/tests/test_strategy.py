import pandas as pd
import pytest

from app.ml.strategy import RULESETS, Color, Outcome, Side, opening_anchor, run_day


def _day(rows: list[tuple[float, float, float, float]]) -> pd.DataFrame:
    idx = pd.date_range("2026-11-02 09:15", periods=len(rows), freq="1min")
    return pd.DataFrame(rows, index=idx, columns=["open", "high", "low", "close"])


@pytest.mark.parametrize(
    ("c1", "c2", "anchor", "src"),
    [
        ((100, 101, 90, 92), (92, 95, 91, 94), 90, "Red Low"),  # red -> green
        ((90, 101, 89, 100), (100, 100, 95, 96), 101, "Green High"),  # green -> red
        ((90, 101, 89, 100), (100, 104, 99, 103), 89, "Green Low"),  # green -> green
        ((100, 101, 90, 92), (92, 93, 85, 86), 101, "Red High"),  # red -> red
    ],
)
def test_opening_anchor_table(c1: tuple[float, ...], c2: tuple[float, ...], anchor: float, src: str) -> None:
    bars = _day([c1, c2])
    res = opening_anchor(bars.iloc[0], bars.iloc[1])
    assert res is not None
    assert res[1:] == (anchor, src)


def test_doji_opening_has_no_anchor() -> None:
    bars = _day([(100, 101, 99, 100), (100, 102, 99, 101)])
    assert opening_anchor(bars.iloc[0], bars.iloc[1]) is None


def test_down_trade_hits_target() -> None:
    # anchor 90 (red->green) -> levels ... 40, 90, 140
    res = run_day(
        _day(
            [
                (100, 101, 90, 92),
                (92, 95, 91, 94),
                (80, 81, 79, 80),  # green? no: open==close-ish; flat bar, no signal
                (80, 80, 73, 74),  # red close 74 crosses 90-15=75 -> DOWN, target 40
                (74, 74, 39, 45),  # touches 40 -> target
            ]
        )
    )
    assert res is not None
    assert res.combo == (Color.RED, Color.GREEN)
    (t,) = res.trades
    assert (t.side, t.level, t.target, t.outcome) == (Side.DOWN, 90, 40, Outcome.TARGET)
    assert t.points == 34


def test_down_trade_near_miss_within_tolerance_hits_target() -> None:
    # low 41.5 stops 1.5 pts short of target 40 -> counts as a touch, exit at the low
    res = run_day(_day([(100, 101, 90, 92), (92, 95, 91, 94), (80, 80, 73, 74), (74, 74, 41.5, 45)]))
    assert res is not None
    (t,) = res.trades
    assert (t.outcome, t.exit_price) == (Outcome.TARGET, 41.5)
    assert t.points == 32.5


def test_down_trade_miss_beyond_tolerance_stays_open() -> None:
    # low 42.5 is 2.5 pts short of target 40 -> not a touch, closed at end of day
    res = run_day(_day([(100, 101, 90, 92), (92, 95, 91, 94), (80, 80, 73, 74), (74, 74, 42.5, 45)]))
    assert res is not None
    (t,) = res.trades
    assert t.outcome is Outcome.EOD


def test_near_miss_needs_exact_touch_when_x5_is_off() -> None:
    res = run_day(
        _day([(100, 101, 90, 92), (92, 95, 91, 94), (80, 80, 73, 74), (74, 74, 41.5, 45)]), tolerance=False
    )
    assert res is not None
    (t,) = res.trades
    assert t.outcome is Outcome.EOD


def test_up_trade_near_miss_within_tolerance_hits_target() -> None:
    # anchor 101 (green->red, 1st High) -> levels 101, 151; green close 117 crosses 116 -> UP, target 151
    res = run_day(_day([(95, 101, 94, 100), (100, 100, 96, 97), (100, 118, 99, 117), (117, 149, 116, 140)]))
    assert res is not None
    (t,) = res.trades
    assert (t.side, t.target, t.outcome, t.exit_price) == (Side.UP, 151, Outcome.TARGET, 149)


def test_down_trade_fails_on_close_back_above_level() -> None:
    res = run_day(
        _day(
            [
                (100, 101, 90, 92),
                (92, 95, 91, 94),
                (80, 80, 73, 74),  # DOWN at level 90
                (74, 92, 70, 91),  # closes above 90 -> failed
            ]
        )
    )
    assert res is not None
    (t,) = res.trades
    assert t.outcome is Outcome.FAILED
    assert t.points == -17


def test_up_trade_and_eod() -> None:
    # anchor 89 (green->green) -> levels 89, 139
    res = run_day(
        _day(
            [
                (90, 101, 89, 100),
                (100, 104, 99, 103),
                (103, 105, 102, 104),  # green close 104 crosses 89+15 -> UP, target 139
                (104, 120, 103, 118),
            ]
        )
    )
    assert res is not None
    (t,) = res.trades
    assert (t.side, t.level, t.target, t.outcome) == (Side.UP, 89, 139, Outcome.EOD)
    assert t.points == 14


def _big_down_day() -> pd.DataFrame:
    # anchor 90 (red->green). 09:17 red closes 65 = 25 pts below level 90 -> too big for E2.
    return _day(
        [
            (100, 101, 90, 92),
            (92, 95, 91, 94),
            (80, 80, 64, 65),
            (65, 66, 39, 45),
        ]
    )


def test_e2_skips_close_more_than_20_past_level() -> None:
    res = run_day(_big_down_day(), RULESETS["v2"])
    assert res is not None
    assert res.trades == []
    (s,) = res.skipped
    assert (s.rule, s.side, s.level, s.trigger_distance) == ("E2", Side.DOWN, 90, 25)


def test_v1_takes_the_same_big_close() -> None:
    res = run_day(_big_down_day(), RULESETS["v1"])
    assert res is not None
    (t,) = res.trades
    assert t.outcome is Outcome.TARGET
    assert res.skipped == []


def test_e2_allows_exactly_20() -> None:
    res = run_day(
        _day([(100, 101, 90, 92), (92, 95, 91, 94), (80, 80, 69, 70), (70, 70, 39, 45)]), RULESETS["v2"]
    )
    assert res is not None
    (t,) = res.trades
    assert t.trigger_distance == 20


def test_e3_skips_signal_while_trade_open() -> None:
    # anchor 89 (green->green): UP at 104 (level 89, target 139); 09:18 green crosses 89+15 again
    # after dipping (close 103 stays above 89, so the trade is still open) -> E3 skip.
    res = run_day(
        _day(
            [
                (90, 101, 89, 100),
                (100, 104, 99, 103),
                (103, 105, 102, 104),
                (104, 104, 95, 96),
                (96, 106, 95, 105),
            ]
        ),
        RULESETS["v2"],
    )
    assert res is not None
    assert len(res.trades) == 1
    assert [s.rule for s in res.skipped] == ["E3"]


# --- R1-R5: resistance/support at the 15-point lines ----------------------------------------
# anchor 90 (red->green): level 90's +15 line is 105 (resistance), its -15 line is 75 (support).
OPEN = [(100, 101, 90, 92), (92, 95, 91, 94)]
AWAY = (95, 98, 94, 96)  # fully below 105
PUSH = (96, 110, 95, 102)  # pushes 5 pts past 105, closes below it
PUSH2 = (96, 107, 95, 100)  # same range (past 105), a lower high
DROP = (102, 103, 96, 97)  # next candle closes > 5 below the high -> rejected


def _v3(rows: list[tuple[float, float, float, float]], rs: str = "v3"):  # type: ignore[no-untyped-def]
    res = run_day(_day([*OPEN, *rows]), RULESETS[rs])
    assert res is not None
    return res


def test_r1_single_occurrence_is_not_a_zone() -> None:
    assert _v3([AWAY, PUSH, DROP, AWAY]).zones == []


def test_r2_same_line_with_different_highs_confirms() -> None:
    res = _v3([AWAY, PUSH, DROP, AWAY, PUSH2, DROP, AWAY])
    (z,) = res.zones
    assert (z.kind, z.bottom, z.top) == ("resistance", 105, 110)
    assert [(o.price, o.n) for o in z.occurrences] == [(110, 1), (107, 2)]


def test_r2_needs_price_back_below_the_line_between() -> None:
    stays_up = (102, 106, 96, 104)  # high 106 still past 105
    assert _v3([AWAY, PUSH, stays_up, PUSH2, DROP, AWAY]).zones == []


def test_r1_too_far_past_the_line_is_not_this_range() -> None:
    far = (96, 130, 95, 100)  # 25 pts past 105
    assert _v3([AWAY, far, DROP, AWAY, far, DROP, AWAY]).zones == []


def test_r4_third_occurrence_bets_down() -> None:
    fall = (102, 102, 50, 55)
    res = _v3([AWAY, PUSH, DROP, AWAY, PUSH2, DROP, AWAY, PUSH, fall])
    (t,) = [t for t in res.trades if t.rule == "R4"]
    assert (t.side, t.entry_price, t.level, t.target, t.outcome) == (Side.DOWN, 102, 110, 52, Outcome.TARGET)
    (z,) = res.zones
    assert [o.n for o in z.occurrences] == [1, 2, 3]
    assert z.end_reason == "third"


def test_r4_wrong_when_close_above_highest_high() -> None:
    res = _v3([AWAY, PUSH, DROP, AWAY, PUSH2, DROP, AWAY, PUSH, (102, 112, 101, 111)])
    (t,) = [t for t in res.trades if t.rule == "R4"]
    assert t.outcome is Outcome.FAILED


def test_r5_close_above_highest_high_breaks() -> None:
    res = _v3([AWAY, PUSH, DROP, AWAY, PUSH2, DROP, AWAY, (96, 113, 96, 112), AWAY, PUSH, DROP])
    # the old zone is broken; the count starts over, so the later rejections build a fresh zone
    assert [z.end_reason for z in res.zones] == ["broken", "open"]
    assert [len(z.occurrences) for z in res.zones] == [2, 2]
    assert [t for t in res.trades if t.rule == "R4"] == []


def test_support_is_the_mirror() -> None:
    away = (85, 86, 82, 84)  # fully above 75
    push = (84, 85, 70, 78)  # pushes 5 pts below 75, closes above it
    bounce = (78, 84, 77, 83)  # next closes > 5 above the low
    rise = (78, 130, 78, 128)
    res = _v3([away, push, bounce, away, push, bounce, away, push, rise])
    (t,) = [t for t in res.trades if t.rule == "R4"]
    assert (t.side, t.entry_price, t.level, t.target, t.outcome) == (Side.UP, 78, 70, 128, Outcome.TARGET)


def test_v2_ignores_zones() -> None:
    assert _v3([AWAY, PUSH, DROP, AWAY, PUSH2, DROP, AWAY, PUSH], rs="v2").zones == []


def test_near_miss_distance_is_adjustable() -> None:
    # low 41.5 is 1.5 pts short of target 40: a touch at 2 pts, not at 1 pt; 2.5 short is a touch at 3 pts
    near = _day([(100, 101, 90, 92), (92, 95, 91, 94), (80, 80, 73, 74), (74, 74, 41.5, 45)])
    assert run_day(near, near_miss=1).trades[0].outcome is Outcome.EOD  # type: ignore[union-attr]
    far = _day([(100, 101, 90, 92), (92, 95, 91, 94), (80, 80, 73, 74), (74, 74, 42.5, 45)])
    (t,) = run_day(far, near_miss=3).trades  # type: ignore[union-attr]
    assert (t.outcome, t.exit_price) == (Outcome.TARGET, 42.5)
    assert run_day(far, tolerance=False, near_miss=3).trades[0].outcome is Outcome.EOD  # type: ignore[union-attr]


# --- E4: opening watch ----------------------------------------------------------------------
DOWN_DAY = [(100, 101, 90, 92), (92, 95, 91, 94), (80, 80, 73, 74), (74, 74, 39, 45)]  # DOWN at 09:17


def test_e4_skips_entries_in_the_opening_watch() -> None:
    res = run_day(_day(DOWN_DAY), watch=30)
    assert res is not None and res.trades == []
    (s,) = res.skipped
    assert (s.rule, s.side, s.level) == ("E4", Side.DOWN, 90)
    assert s.reason == "Signal during the opening watch (first 30 min)"


def test_e4_entries_resume_once_the_watch_ends() -> None:
    assert len(run_day(_day(DOWN_DAY), watch=2).trades) == 1  # type: ignore[union-attr]  # 09:17 is past it
    assert run_day(_day(DOWN_DAY), watch=3).trades == []  # type: ignore[union-attr]
    assert len(run_day(_day(DOWN_DAY), watch=0).trades) == 1  # type: ignore[union-attr]  # 0 = off


def test_e4_zones_keep_counting_during_the_watch() -> None:
    # the 3rd occurrence lands at 09:24: skipped inside a 10-min watch, but the zone is still confirmed
    rows = [AWAY, PUSH, DROP, AWAY, PUSH2, DROP, AWAY, PUSH, (102, 102, 50, 55)]
    res = run_day(_day([*OPEN, *rows]), RULESETS["v3"], watch=10)
    assert res is not None and res.trades == []
    assert res.skipped[0].rule == "E4" and res.skipped[0].reason.startswith("3rd resistance occurrence")
    assert [o.n for o in res.zones[0].occurrences] == [1, 2, 3]
    # a 5-min watch is over by then, so the R4 bet is taken
    assert [t.rule for t in run_day(_day([*OPEN, *rows]), RULESETS["v3"], watch=5).trades] == ["R4"]  # type: ignore[union-attr]


# --- E5: fair value gap entry filter ----------------------------------------------------------
def test_e5_takes_an_entry_that_leaves_a_fair_value_gap() -> None:
    # 09:17 high 80 is 10 pts below the 09:15 low 90: a bearish gap, so the DOWN entry stands
    res = run_day(_day(DOWN_DAY), fvg=True)
    assert res is not None and [t.rule for t in res.trades] == ["E1"]


def test_e5_skips_an_entry_without_a_fair_value_gap() -> None:
    # same DOWN signal, but the 09:17 high (92) overlaps the 09:15 low (90): no gap
    rows = [DOWN_DAY[0], DOWN_DAY[1], (80, 92, 73, 74), DOWN_DAY[3]]
    res = run_day(_day(rows), fvg=True)
    assert res is not None and res.trades == []
    (s,) = res.skipped
    assert (s.rule, s.side, s.level) == ("E5", Side.DOWN, 90)
    assert s.reason == "No bearish fair value gap on this candle or the 2 before"
    assert len(run_day(_day(rows)).trades) == 1  # type: ignore[union-attr]  # off by default


def test_e5_a_gap_up_to_two_candles_earlier_counts() -> None:
    # anchor 90; 09:18 low 99 is 4 pts above the 09:16 high 95: a bullish gap.
    # The UP signal (close 106 past 105) comes 2 candles later at 09:20 -> taken.
    head = [
        (100, 101, 90, 92),
        (92, 95, 91, 94),
        (94, 100, 94, 99),
        (99, 104, 99, 103),
        (103, 104, 102, 103.5),
    ]
    up = (103.5, 107, 103, 106)
    res = run_day(_day([*head, up]), fvg=True)
    assert res is not None and [(t.side, t.level) for t in res.trades] == [(Side.UP, 90)]
    # one more quiet candle in between: the gap is 3 candles old, too old
    late = run_day(_day([*head, (103.5, 104, 103, 103.6), up]), fvg=True)
    assert late is not None and late.trades == [] and [s.rule for s in late.skipped] == ["E5"]


# --- E6: wait after a failure ----------------------------------------------------------------
# anchor 90: DOWN at 09:17 (level 90, target 40) fails at 09:18 (close 91 back above 90).
# E6 then waits for 40 (the failed target) or 140 (the level 50 above) to be touched.
FAIL_HEAD = [(100, 101, 90, 92), (92, 95, 91, 94), (80, 80, 73, 74), (74, 92, 70, 91)]
RESIGNAL = (91, 91, 73, 74)  # red close 74 crosses 75 again: DOWN at 90


def test_e6_skips_signals_until_a_target_is_touched() -> None:
    rows = [*FAIL_HEAD, RESIGNAL, (76, 138.5, 75, 78), (78, 78, 73, 74)]
    res = run_day(_day(rows), fail_wait=True)
    assert res is not None
    assert [t.outcome for t in res.trades] == [Outcome.FAILED, Outcome.EOD]
    (s,) = res.skipped
    assert (s.rule, s.side, s.level) == ("E6", Side.DOWN, 90)
    assert s.reason == "Signal after a failed trade, waiting for 40.00 or 140.00 to be touched"
    # 09:20 high 138.5 is within the X5 2 pts of 140: released, so the 09:21 signal is taken
    assert res.trades[1].entry_time == pd.Timestamp("2026-11-02 09:21")
    # off (the engine default): the 09:19 signal is taken straight away
    off = run_day(_day(rows))
    assert off is not None and off.trades[1].entry_time == pd.Timestamp("2026-11-02 09:19")


def test_e6_keeps_waiting_without_a_touch() -> None:
    # 09:20 high 137 is 3 pts short of 140 (beyond X5 2 pts) and low 73 is nowhere near 40
    rows = [*FAIL_HEAD, RESIGNAL, (76, 137, 75, 78), (78, 78, 73, 74)]
    res = run_day(_day(rows), fail_wait=True)
    assert res is not None and [t.outcome for t in res.trades] == [Outcome.FAILED]
    assert [s.rule for s in res.skipped] == ["E6", "E6"]


DOWN_16 = [(100, 101, 90, 92), (92, 95, 91, 94), (80, 80, 73, 74), (74, 74, 39, 45)]  # close 16 pts past 90


# --- E7: trend with the day -------------------------------------------------------------------
# day open 100, anchor 90; a red gap candle to 130 (no signal), then a red close 124 crosses 125:
# DOWN at level 140, but 124 is above the day's open, so it goes against the day.
AGAINST = [(100, 101, 90, 92), (92, 95, 91, 94), (131, 131, 129, 130), (130, 130, 123, 124)]


def test_e7_skips_an_entry_against_the_day() -> None:
    res = run_day(_day(AGAINST), trend=True)
    assert res is not None and res.trades == []
    (s,) = res.skipped
    assert (s.rule, s.side, s.level) == ("E7", Side.DOWN, 140)
    assert s.reason == "DOWN against the day: close 124.00 is not below the open 100.00"
    off = run_day(_day(AGAINST))
    assert off is not None and [(t.side, t.level) for t in off.trades] == [(Side.DOWN, 140)]


def test_e7_takes_an_entry_with_the_day() -> None:
    # close 74 is below the day's open 100: DOWN goes with the day
    res = run_day(_day(DOWN_16), trend=True)
    assert res is not None and [t.outcome for t in res.trades] == [Outcome.TARGET]


# --- E8: entry window -------------------------------------------------------------------------


def test_e8_skips_a_close_outside_the_window() -> None:
    res = run_day(_day(DOWN_16), entry_min=17, entry_max=25)
    assert res is not None and res.trades == []
    (s,) = res.skipped
    assert (s.rule, s.trigger_distance) == ("E8", 16)
    assert s.reason == "Closed 16.00 pts past the level, outside the 17-25 entry window"
    capped = run_day(_day(DOWN_16), entry_max=15)
    assert capped is not None and capped.skipped[0].reason.endswith("outside the 15-15 entry window")


def test_e8_takes_a_close_inside_the_window() -> None:
    res = run_day(_day(DOWN_16), entry_min=16, entry_max=25)
    assert res is not None and len(res.trades) == 1 and res.skipped == []


# --- E9: daily limit --------------------------------------------------------------------------
def test_e9_stops_entries_after_the_daily_limit() -> None:
    rows = [*FAIL_HEAD, RESIGNAL]  # a failed trade, then a 2nd signal at 09:19
    res = run_day(_day(rows), max_trades=1)
    assert res is not None and [t.outcome for t in res.trades] == [Outcome.FAILED]
    (s,) = res.skipped
    assert (s.rule, s.reason) == ("E9", "Signal, daily limit of 1 trade reached")
    two = run_day(_day(rows), max_trades=2)
    assert two is not None and len(two.trades) == 2


# --- E10: next-candle confirmation ------------------------------------------------------------
# anchor 90 (red->green); 09:17 red closes 74, past 90-15 -> DOWN signal on level 90 (candle high 80)
E10_HEAD = [(100, 101, 90, 92), (92, 95, 91, 94), (80, 80, 73, 74)]


def test_e10_same_enters_on_the_next_red_candle() -> None:
    res = run_day(_day([*E10_HEAD, (74, 75, 70, 71), (71, 71, 39, 45)]), confirm="same")
    assert res is not None
    (t,) = res.trades
    assert (t.rule, t.side, t.level, t.target, t.entry_price) == ("E1", Side.DOWN, 90, 40, 71)
    assert t.entry_time == pd.Timestamp("2026-11-02 09:18") and t.outcome is Outcome.TARGET


def test_e10_same_skips_when_the_next_candle_disagrees() -> None:
    res = run_day(_day([*E10_HEAD, (74, 78, 73, 77), (77, 77, 39, 45)]), confirm="same")
    assert res is not None and res.trades == []
    (s,) = res.skipped
    assert (s.rule, s.side, s.reason) == ("E10", Side.DOWN, "The next candle was green, no entry")


def test_e10_follow_bets_back_to_the_broken_level() -> None:
    res = run_day(_day([*E10_HEAD, (74, 78, 73, 77), (77, 88.5, 76, 85)]), confirm="follow")
    assert res is not None
    (t,) = res.trades
    # UP from 77 back to level 90; wrong only below the next level 40. X5: 88.5 is within 2 pts
    assert (t.rule, t.side, t.level, t.target, t.entry_price) == ("E10", Side.UP, 40, 90, 77)
    assert (t.outcome, t.exit_price) == (Outcome.TARGET, 88.5)


def test_e10_follow_flip_survives_a_dip_below_the_trigger_low() -> None:
    # closes 72 and 70 go below the trigger candle's low 73 but stay above level 40; 89 then reaches 90 - 2
    rows = [*E10_HEAD, (74, 78, 73, 77), (77, 77, 70, 72), (72, 72, 69, 70), (70, 89, 70, 86)]
    res = run_day(_day(rows), confirm="follow")
    assert res is not None
    (t,) = res.trades
    assert (t.side, t.outcome, t.exit_price) == (Side.UP, Outcome.TARGET, 89)


def test_e10_follow_flip_fails_below_the_next_level() -> None:
    res = run_day(_day([*E10_HEAD, (74, 78, 73, 77), (77, 77, 38, 39)]), confirm="follow")
    assert res is not None
    (t,) = res.trades
    assert (t.side, t.outcome, t.points) == (Side.UP, Outcome.FAILED, -38)


# --- E11: re-arm after target -----------------------------------------------------------------
# DOWN on level 90 hits target 40 at 09:18; red candles climb back (no UP signal) to 78 without touching
# 90, then a red close at 74 crosses 75 again: a second DOWN signal on the same level
REARM_HEAD = [*E10_HEAD, (74, 74, 39, 45), (70, 72, 60, 66), (82, 82, 76, 78), (78, 80, 73, 74)]


def test_e11_skips_the_same_line_until_the_level_is_touched() -> None:
    off = run_day(_day(REARM_HEAD))
    assert off is not None and len(off.trades) == 2
    res = run_day(_day(REARM_HEAD), rearm=True)
    assert res is not None and len(res.trades) == 1
    (s,) = res.skipped
    assert (s.rule, s.side, s.level) == ("E11", Side.DOWN, 90)
    assert s.reason == "DOWN on 90.00 already reached its target; waiting for price to touch 90.00 again"


def test_e11_re_arms_once_price_touches_the_level() -> None:
    # the 09:20 high 91 touches 90, so the 09:21 signal is allowed
    rows = [*E10_HEAD, (74, 74, 39, 45), (70, 72, 60, 66), (82, 91, 76, 78), (78, 80, 73, 74)]
    res = run_day(_day(rows), rearm=True)
    assert res is not None and len(res.trades) == 2 and res.skipped == []


def test_e10_doji_skips_the_signal() -> None:
    res = run_day(_day([*E10_HEAD, (74, 75, 73, 74)]), confirm="follow")
    assert res is not None and res.trades == []
    assert [s.rule for s in res.skipped] == ["E10"]


def test_e10_rejects_unknown_mode() -> None:
    with pytest.raises(ValueError, match="confirm"):
        run_day(_day(E10_HEAD), confirm="maybe")


# --- X6: quick exit when the next candle closes against the trade ------------------------------
# E10_HEAD enters DOWN at 74 on level 90 (target 40); the next candle closes 78, above the entry close
QUICK = [*E10_HEAD, (74, 80, 72, 78), (78, 79, 60, 62)]


def test_x6_closes_when_the_next_candle_closes_against_the_trade() -> None:
    off = run_day(_day(QUICK))
    assert off is not None and [t.outcome for t in off.trades] == [Outcome.EOD]
    res = run_day(_day(QUICK), quick_exit=True)
    assert res is not None
    t = res.trades[0]  # (09:19 crosses 75 again, a fresh entry)
    assert (t.outcome, t.exit_rule, t.exit_price, t.points) == (Outcome.FAILED, "X6", 78.0, -4.0)
    assert t.exit_time == pd.Timestamp("2026-11-02 09:18")


def test_x6_leaves_a_trade_whose_next_candle_closes_its_way_or_flat() -> None:
    for nxt in [(74, 76, 70, 72), (74, 76, 70, 74)]:
        res = run_day(_day([*E10_HEAD, nxt, (72, 80, 71, 79)]), quick_exit=True)
        assert res is not None and [t.exit_rule for t in res.trades] == [""]
        assert res.trades[0].outcome is Outcome.EOD  # a later candle closing higher does not count


def test_x6_target_touch_on_the_next_candle_still_wins() -> None:
    res = run_day(_day([*E10_HEAD, (74, 80, 40, 78)]), quick_exit=True)
    assert res is not None and [t.outcome for t in res.trades] == [Outcome.TARGET]


def test_x6_up_trade_closes_on_a_lower_next_close() -> None:
    # mirror: anchor 90, a green candle closes 106 past 90+15 -> UP on level 90; the next closes 103
    rows = [(100, 101, 90, 92), (92, 95, 91, 94), (94, 107, 94, 106), (106, 108, 102, 103)]
    res = run_day(_day(rows), quick_exit=True)
    assert res is not None
    (t,) = res.trades
    assert (t.side, t.outcome, t.exit_rule, t.exit_price) == (Side.UP, Outcome.FAILED, "X6", 103.0)


# --- E12: no new entries from 15:00 ---------------------------------------------------------------
FLAT = (94, 95, 93, 94)  # between the 75 and 105 trigger lines: no signal


def _late_day(signal_at: int) -> list[tuple[float, float, float, float]]:
    """OPEN, flat candles, a DOWN trigger at day minute `signal_at` (09:17 = 2), then a drop to target."""
    return [*OPEN, *[FLAT] * (signal_at - 2), (80, 80, 73, 74), (74, 74, 39, 45)]


def test_e12_skips_a_signal_at_15_00() -> None:
    res = run_day(_day(_late_day(345)))  # 09:15 + 345 min = 15:00
    assert res is not None and res.trades == []
    (s,) = res.skipped
    assert (s.rule, s.side, s.level, s.time.strftime("%H:%M")) == ("E12", Side.DOWN, 90, "15:00")
    assert s.reason == "Signal at or after the 15:00 entry cutoff"


def test_e12_a_trade_entered_before_15_00_keeps_running() -> None:
    res = run_day(_day(_late_day(344)))  # entry at 14:59, target touched at 15:00
    assert res is not None
    (t,) = res.trades
    assert t.entry_time.strftime("%H:%M") == "14:59" and t.outcome is Outcome.TARGET
    assert t.exit_time.strftime("%H:%M") == "15:00"


# X7 / X8 (optional, off by default): DOWN from 74 on level 90, target 40; with X5 25 the take-profit is 65
X78_HEAD = [(100, 101, 90, 92), (92, 95, 91, 94), (80, 80, 73, 74)]


def test_x8_fills_a_win_at_the_take_profit_not_the_candle_low() -> None:
    bars = _day([*X78_HEAD, (74, 74, 50, 70)])
    (t,) = run_day(bars, near_miss=25, limit_fill=True).trades  # type: ignore[union-attr]
    assert (t.outcome, t.exit_price, t.take_profit, t.points) == (Outcome.TARGET, 65, 65, 9)
    (o,) = run_day(bars, near_miss=25).trades  # type: ignore[union-attr]
    assert (o.outcome, o.exit_price, o.take_profit) == (Outcome.TARGET, 50, 40)  # off: the original low


def test_x8_skips_an_entry_already_past_its_take_profit() -> None:
    # DOWN close 64 on level 90 (26 past it): the take-profit 65 is above the entry
    bars = _day([(100, 101, 90, 92), (92, 95, 91, 94), (80, 80, 63, 64), (64, 66, 60, 62)])
    res = run_day(bars, near_miss=25, limit_fill=True)
    assert res is not None and res.trades == []
    assert [(s.rule, s.side) for s in res.skipped] == [("X5", Side.DOWN)]
    assert run_day(bars, near_miss=25).trades  # type: ignore[union-attr]  # off: taken, as originally


def test_x8_e10_skips_a_confirmation_already_past_its_take_profit() -> None:
    bars = _day([*X78_HEAD, (74, 75, 59, 60), (60, 62, 58, 61)])
    res = run_day(bars, near_miss=25, confirm="same", limit_fill=True)
    assert res is not None and res.trades == []
    assert [s.rule for s in res.skipped] == ["X5"]


def test_x7_a_wick_into_the_range_is_not_enough() -> None:
    # the wick reaches 60 (inside the range) but the candle closes at 70, above 65
    (t,) = run_day(_day([*X78_HEAD, (74, 74, 60, 70)]), near_miss=25, close_exit=True).trades  # type: ignore[union-attr]
    assert t.outcome is Outcome.EOD


def test_x7_wins_on_a_close_in_the_range_and_exits_at_the_wick_low() -> None:
    bars = _day([*X78_HEAD, (74, 74, 60, 70), (70, 70, 58, 63)])
    (t,) = run_day(bars, near_miss=25, close_exit=True).trades  # type: ignore[union-attr]
    assert (t.outcome, t.exit_price, t.exit_rule, t.points) == (Outcome.TARGET, 58, "X7", 16)
    (x,) = run_day(bars, near_miss=25, close_exit=True, limit_fill=True).trades  # type: ignore[union-attr]
    assert (x.exit_price, x.points) == (65, 9)  # with X8: at the take-profit


def test_x9_books_a_win_at_the_candle_close() -> None:
    (t,) = run_day(_day([*X78_HEAD, (74, 74, 50, 70)]), near_miss=25, close_book=True).trades  # type: ignore[union-attr]
    assert (t.outcome, t.exit_rule, t.exit_price, t.points) == (Outcome.TARGET, "X9", 70, 4)


def test_x9_a_touch_that_closes_behind_the_entry_is_wrong() -> None:
    (t,) = run_day(_day([*X78_HEAD, (74, 82, 50, 80)]), near_miss=25, close_book=True).trades  # type: ignore[union-attr]
    assert (t.outcome, t.exit_rule, t.exit_price, t.points) == (Outcome.FAILED, "X9", 80, -6)


def test_x10_needs_a_close_inside_the_target_range() -> None:
    # target 40, its range reaches 55: the 1st candle wicks into it but closes at 60, the 2nd closes at 54
    bars = _day([*X78_HEAD, (74, 74, 50, 60), (60, 60, 52, 54)])
    (t,) = run_day(bars, near_miss=25, zone_close=True).trades  # type: ignore[union-attr]
    assert (t.outcome, t.exit_rule, t.exit_time.minute, t.exit_price) == (Outcome.TARGET, "X10", 19, 52)
    (b,) = run_day(bars, near_miss=25, zone_close=True, close_book=True).trades  # type: ignore[union-attr]
    assert (b.exit_price, b.points, b.take_profit) == (54, 20, 55)


def test_x10_skips_an_entry_already_inside_the_target_range() -> None:
    bars = _day([(100, 101, 90, 92), (92, 95, 91, 94), (80, 80, 53, 54), (54, 56, 50, 52)])
    res = run_day(bars, zone_close=True)
    assert res is not None and res.trades == []
    assert [(s.rule, s.side) for s in res.skipped] == [("X5", Side.DOWN)]


def test_x11_a_wick_through_the_wrong_line_exits_at_the_close() -> None:
    bars = _day([*X78_HEAD, (74, 91, 70, 85), (85, 86, 80, 82)])
    (t,) = run_day(bars, wick_stop=True).trades  # type: ignore[union-attr]
    assert (t.outcome, t.exit_rule, t.exit_price, t.points) == (Outcome.FAILED, "X11", 85, -11)
    (o,) = run_day(bars).trades  # type: ignore[union-attr]  # off: the close stayed below 90, so it runs on
    assert o.outcome is Outcome.EOD


def test_x11_a_target_touch_on_the_same_candle_still_wins() -> None:
    (t,) = run_day(_day([*X78_HEAD, (74, 91, 38, 85)]), wick_stop=True).trades  # type: ignore[union-attr]
    assert t.outcome is Outcome.TARGET


def test_x12_a_wick_reaching_the_max_loss_stops_the_trade_there() -> None:
    # DOWN from 74: the stop order sits at 84; the wick reaches 86 but the candle closes at 80
    bars = _day([*X78_HEAD, (74, 86, 72, 80), (80, 81, 78, 79)])
    (t,) = run_day(bars, max_loss=10).trades  # type: ignore[union-attr]
    assert (t.outcome, t.exit_rule, t.exit_price, t.points) == (Outcome.FAILED, "X12", 84, -10)


def test_x12_fills_at_the_open_when_price_gaps_past_the_stop() -> None:
    (t,) = run_day(_day([*X78_HEAD, (87, 88, 85, 86)]), max_loss=10).trades  # type: ignore[union-attr]
    assert (t.exit_price, t.points) == (87, -13)


def test_x12_a_candle_touching_the_stop_and_the_target_counts_as_the_stop() -> None:
    (t,) = run_day(_day([*X78_HEAD, (74, 85, 38, 60)]), max_loss=10).trades  # type: ignore[union-attr]
    assert (t.outcome, t.exit_rule) == (Outcome.FAILED, "X12")
