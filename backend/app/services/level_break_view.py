"""Turns the Level Break engine (`app.ml.level_break`) into API responses, in the Working Strategy's shape.

The day setup (S1-S3) and grid (L1-L2) are the Working Strategy's, so they come from `working_view`; only the
trades, skipped signals and the entry / exit rules are Level Break's own.
"""

from datetime import date
from functools import lru_cache

from app.ml import working
from app.ml.level_break import (
    MAX_AFTER,
    MAX_STOP,
    MAX_TARGET_PTS,
    Params,
    Skip,
    Trade,
    run,
)
from app.ml.working import MAX_GRID, MAX_WATCH, MIN_GRID, Outcome, Side, setup
from app.schemas.level_break import LevelBreakDay, LevelBreakParams, LevelBreakPerformance, LevelBreakRules
from app.schemas.working import WorkingRule, WorkingSkip, WorkingStage, WorkingSummary, WorkingTrade
from app.services import working_view
from app.services.bar_store import BarStore
from app.services.working_view import DayResult, period_stats

NAME = "Level Break"
TAGLINE = "Touch a level, break its range, and let the next candle in the corridor pick the side."

OUTCOME = {
    "T1": Outcome.TARGET,
    "T2": Outcome.STOP,
    "T3": Outcome.STOP,
    "T4": Outcome.STOP,
    "EOD": Outcome.EOD,
}


def _n(x: float) -> str:
    return f"{x:g}"


def params_out(p: Params) -> LevelBreakParams:
    pts = not isinstance(p.target, str)
    return LevelBreakParams(
        grid=p.grid,
        band=p.band,
        watch=p.watch,
        cutoff=p.cutoff,
        side=p.side,
        body_cross=p.body_cross,
        same_candle=p.same_candle,
        direction=p.direction,
        target="points" if pts else str(p.target),
        target_pts=float(p.target) if pts else 20.0,
        after=p.after,
        stop=p.stop,
        range_stop=p.range_stop,
    )


def _target_text(p: Params) -> str:
    if p.target == "level":
        return "the grid level on that side of the corridor (a buy: the level above, a sell: the level below)"
    if p.target == "edge":
        return (
            f"the near edge of that level's ±{_n(p.band)} range (a buy: the level above minus {_n(p.band)})"
        )
    return f"{_n(float(p.target))} points from the entry"


def rules(p: Params) -> LevelBreakRules:
    b = _n(p.band)
    base = working_view.rules(working.Params(grid=p.grid, band=p.band))
    keep = [s for s in base.stages if s.id in ("setup", "levels")]
    side = {
        "color": "The corridor candle's color: green → buy, red → sell.",
        "fade": "Always back toward the broken level, whatever the corridor candle's color.",
        "break": "Always the break's way, whatever the corridor candle's color.",
    }[p.direction]
    entry = WorkingStage(
        id="entry",
        name="Entry",
        summary="Touch a level, break its range, then the next candle decides.",
        rules=[
            WorkingRule(
                id="B1",
                title="Touch",
                text="A candle's range reaches a level (low ≤ level ≤ high). That level is now "
                "watched; a later touch of another level moves the watch there.",
            ),
            WorkingRule(
                id="B2",
                title="Break",
                text=f"The first candle {'from the touch on' if p.same_candle else 'after the touch'} "
                f"that closes past the level's ±{b} range."
                + (
                    " Its body must cross that range line (it opened on the level's side of it); "
                    "a close past the range that doesn't cross with its body drops the watch."
                    if p.body_cross
                    else " Any close past the range counts, even after a gap."
                ),
            ),
            WorkingRule(
                id="B3",
                title="Corridor candle",
                text="The candle right after the break must open and close between the broken range and "
                f"the next level's range (for an up break: level + {b} to level + {_n(p.grid - p.band)}). "
                "Anything else, or a doji, drops the watch.",
            ),
            WorkingRule(id="B4", title="Side", text=side + " The entry is at the corridor candle's close."),
            WorkingRule(
                id="B5",
                title="When",
                text=f"One trade at a time. No entries in the first {p.watch} minutes"
                + (", and none from 15:00 on." if p.cutoff else ".")
                + ("" if p.side == "both" else f" Only {'buys' if p.side == 'up' else 'sells'}."),
            ),
        ],
    )
    exit_ = WorkingStage(
        id="exit",
        name="Exit",
        summary="A target, a time exit, and stops to cap the loss.",
        rules=[
            WorkingRule(
                id="T1",
                title="Target",
                text=f"The target is {_target_text(p)}. A win as soon as a high (buy) "
                "or low (sell) reaches it.",
            ),
            WorkingRule(
                id="T2",
                title=f"Time exit: {'after ' + str(p.after) + ' candles' if p.after else 'off'}",
                text=f"From the {p.after}th candle after the entry on, the first close behind "
                "the entry price exits at that close."
                if p.after
                else "Off: a trade waits for the target or a stop.",
            ),
            WorkingRule(
                id="T3",
                title=f"Stop loss: {_n(p.stop) + ' pts' if p.stop else 'off'}",
                text=f"A resting stop {_n(p.stop)} points from the entry; a wick reaching it exits "
                "there (at the open if the candle gapped past it)."
                if p.stop
                else "Off: nothing caps a loss but the time exit and the day's end.",
            ),
            WorkingRule(
                id="T4",
                title=f"Range stop: {'on' if p.range_stop else 'off'}",
                text="A close back inside the range the trade moved away from exits at that close."
                if p.range_stop
                else "Off.",
            ),
            WorkingRule(
                id="T5",
                title="Ties and day end",
                text="A candle that reaches both the target and a stop counts as a stop "
                "(1-minute candles can't tell which came first). "
                "A trade still open at the last candle closes at its close.",
            ),
        ],
    )
    defaults = Params()
    return LevelBreakRules(
        name=NAME,
        tagline=TAGLINE,
        params=params_out(p),
        defaults=params_out(defaults),
        limits={
            "min_grid": MIN_GRID,
            "max_grid": MAX_GRID,
            "max_watch": MAX_WATCH,
            "max_after": MAX_AFTER,
            "max_stop": MAX_STOP,
            "max_target_pts": MAX_TARGET_PTS,
        },
        stages=[*keep, entry, exit_],
    )


def _trade(t: Trade, p: Params) -> WorkingTrade:
    up = t.side is Side.UP
    hard = round(t.entry_price - p.stop if up else t.entry_price + p.stop, 2) if p.stop else None
    d = t.entry_price - t.level
    return WorkingTrade(
        side=t.side,
        level=round(t.level, 2),
        target=round(t.target, 2),
        stop=hard if hard is not None else round(t.level, 2),
        take_profit=round(t.target, 2),
        entry_time=working_view._epoch(t.entry_time),
        entry_price=round(t.entry_price, 2),
        distance=round(d if up else -d, 2),
        exit_time=working_view._epoch(t.exit_time),
        exit_price=round(t.exit_price, 2),
        outcome=OUTCOME[t.exit_rule],
        points=t.points,
        minutes=int((t.exit_time - t.entry_time).total_seconds() // 60),
        rule="B4",
        flip=not t.with_break,
        exit_rule=t.exit_rule,
        hard_stop=hard,
    )


def _skip(k: Skip) -> WorkingSkip:
    d = k.price - k.level
    return WorkingSkip(
        side=k.side,
        level=round(k.level, 2),
        time=working_view._epoch(k.time),
        price=round(k.price, 2),
        distance=round(d if k.side is Side.UP else -d, 2),
        rule=k.rule,
        reason=k.reason,
    )


def day(store: BarStore, d: date, p: Params) -> LevelBreakDay:
    # the setup, levels and candles are the Working Strategy's
    base = working_view.day(store, d, working.Params(grid=p.grid, band=p.band))
    trades: list[WorkingTrade] = []
    skipped: list[WorkingSkip] = []
    if base.setup is not None and base.setup.anchor is not None:
        skips: list[Skip] = []
        done = run(store.bars(d), base.setup.anchor, p, skips)
        trades = [_trade(t, p) for t in done]
        skipped = [_skip(k) for k in skips]
    return LevelBreakDay(
        date=base.date,
        prev_date=base.prev_date,
        next_date=base.next_date,
        params=params_out(p),
        setup=base.setup,
        levels=base.levels,
        bars=base.bars,
        trades=trades,
        skipped=skipped,
        summary=WorkingSummary(
            trades=len(trades),
            wins=sum(t.outcome is Outcome.TARGET for t in trades),
            stops=sum(t.outcome is Outcome.STOP for t in trades),
            eod=sum(t.outcome is Outcome.EOD for t in trades),
            points=round(sum(t.points for t in trades), 2),
            skipped=len(skipped),
        ),
        note=base.note,
    )


@lru_cache(maxsize=100_000)
def _day_result(store: BarStore, d: date, p: Params) -> DayResult:
    bars = store.bars(d)
    s = setup(bars)
    if s is None or s.anchor is None:
        return DayResult(d, 0, 0, 0, 0, 0.0)
    trades = run(bars, s.anchor, p)
    return DayResult(
        d,
        len(trades),
        sum(t.exit_rule == "T1" for t in trades),
        sum(t.exit_rule in ("T2", "T3", "T4") for t in trades),
        sum(t.exit_rule == "EOD" for t in trades),
        round(sum(t.points for t in trades), 2),
    )


def performance(store: BarStore, d: date, view: str, p: Params, cost: float = 0.0) -> LevelBreakPerformance:
    stats = period_stats(store, d, view, lambda x: _day_result(store, x, p), cost)
    return LevelBreakPerformance(view=view, cost=cost, params=params_out(p), **stats)
