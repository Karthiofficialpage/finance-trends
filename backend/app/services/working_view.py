"""Turns the Working Strategy engine (`app.ml.working`) into API responses with plain explanations."""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from functools import lru_cache
from typing import Any

import pandas as pd

from app.ml.working import (
    MAX_BAND,
    MAX_GRID,
    MAX_LOSS,
    MAX_MIN_REWARD,
    MAX_NEAR,
    MAX_WATCH,
    MIN_GRID,
    Candle,
    Color,
    Outcome,
    Params,
    Side,
    levels,
    run,
    setup,
)
from app.schemas.strategy import Bar
from app.schemas.working import (
    OpeningCandle,
    PeriodRow,
    WorkingDay,
    WorkingLevel,
    WorkingParams,
    WorkingPerformance,
    WorkingRule,
    WorkingRules,
    WorkingSetup,
    WorkingSkip,
    WorkingStage,
    WorkingSummary,
    WorkingTrade,
)
from app.services.bar_store import BarStore

NAME = "Working Strategy"
MINUS = "\u2212"  # the typographic minus the UI uses
TAGLINE = "The one version we are building to adopt, rule by rule."


def _epoch(t: pd.Timestamp) -> int:
    return int(t.value // 1_000_000_000)


def _n(x: float) -> str:
    return f"{x:g}"


def _px(x: float) -> str:
    return f"{x:,.2f}"


def _max_loss_text(p: Params) -> str:
    """X6 in plain words."""
    if not p.max_loss:
        return (
            "Only the close-based stop (X2) limits a loss, so a fast candle can close far past it. "
            "Set a max loss in the toolbar to cap every trade."
        )
    return (
        f"A resting stop order {_n(p.max_loss)} points from the entry. A wick reaching it stops the trade "
        "there (at the open if the candle gapped past it), before the close-based stop (X2) can run further. "
        "A candle touching both it and the take-profit counts as a stop: 1-minute candles can't tell which "
        "came first."
    )


def _confirm_text(p: Params) -> str:
    """E6 in plain words, for the chosen mode."""
    decide = "The signal candle is not traded; the next candle decides and the entry is at its close. "
    text = {
        "off": "The trade is entered on the signal candle's close.",
        "same": decide + "Enter only if its color agrees (red for a sell, green for a buy); "
        "otherwise skip the signal.",
        "follow": decide + "The trade follows its color. Same way as the signal: the usual trade. "
        f"The other way: a bet back to the broken level, stopped by a close at or past the next level "
        f"{_n(p.grid)} points beyond it.",
    }[p.confirm]
    if p.confirm != "off":
        text += " A doji skips the signal, and so does a close already at the take-profit or the stop."
    return text


def _params(p: Params) -> WorkingParams:
    return WorkingParams(
        grid=p.grid,
        band=p.band,
        watch=p.watch,
        cutoff=p.cutoff,
        side=p.side,
        near=p.near,
        confirm=p.confirm,
        max_loss=p.max_loss,
        min_reward=p.min_reward,
        close_book=p.close_book,
        zone_close=p.zone_close,
        wick_stop=p.wick_stop,
    )


def rules(p: Params) -> WorkingRules:
    g, b = _n(p.grid), _n(p.band)
    stages = [
        WorkingStage(
            id="setup",
            name="Setup",
            summary="How each day's starting line is found.",
            rules=[
                WorkingRule(
                    id="S1",
                    title="Opening combo",
                    text="Look at the first two 1-minute candles of the session (09:15 and 09:16) "
                    "and note their colors: green if it closed above its open, red if below.",
                ),
                WorkingRule(
                    id="S2",
                    title="Starting line",
                    text="Take the line from the 1st candle. If the 2nd candle is green, use the 1st "
                    "candle's Low (Red → Green, Green → Green). If the 2nd candle is red, use its High "
                    "(Green → Red, Red → Red).",
                ),
                WorkingRule(
                    id="S3",
                    title="Doji opening",
                    text="If either opening candle is a doji (open = close), there is no starting line "
                    "and no trades that day.",
                ),
            ],
        ),
        WorkingStage(
            id="levels",
            name="Level and Range",
            summary="The grid that every later rule is measured from.",
            rules=[
                WorkingRule(
                    id="L1",
                    title=f"A level every {g} points",
                    text=f"From the starting line, mark a level every {g} points above and below it "
                    "for the whole day.",
                ),
                WorkingRule(
                    id="L2",
                    title=f"±{b}-point range",
                    text=f"Around every level, mark a range {b} points above and {b} points below it. "
                    f"A close beyond this range is a real move past the level; inside it is noise.",
                ),
            ],
        ),
        WorkingStage(
            id="entry",
            name="Entry",
            summary="When a candle close becomes a trade.",
            rules=[
                WorkingRule(
                    id="E1",
                    title=f"Close {b} points past a level",
                    text=f"Sell when a red candle closes {b} or more points below a level, crossing "
                    f"that {MINUS}{b} line on this candle: we expect it to fall to the next level down. "
                    f"Buy when a green candle closes {b} or more points above a level, crossing its "
                    f"+{b} line. The entry is at that candle's close.",
                ),
                WorkingRule(
                    id="E2",
                    title="One trade at a time",
                    text="While a trade is open, new signals are skipped. So is a signal on the candle that "
                    "closed a trade.",
                ),
                WorkingRule(
                    id="E3",
                    title="Opening watch",
                    text=f"No entries in the first {p.watch} minutes from 09:15; we only watch the open."
                    if p.watch
                    else "Off: entries can start from the 3rd candle (09:17).",
                ),
                WorkingRule(
                    id="E4",
                    title="Entry cutoff at 15:00",
                    text="No new entries from the 15:00 candle on. A trade already open keeps running."
                    if p.cutoff
                    else "Off: entries are allowed until the last candle.",
                ),
                WorkingRule(
                    id="E5",
                    title="Direction",
                    text={
                        "both": "Both buys and sells are taken.",
                        "up": "Only buys are taken; sell signals are skipped.",
                        "down": "Only sells are taken; buy signals are skipped.",
                    }[p.side],
                ),
                WorkingRule(
                    id="E6",
                    title={
                        "off": "Next candle: off",
                        "same": "Next candle: same color",
                        "follow": "Next candle: follow",
                    }[p.confirm],
                    text=_confirm_text(p),
                ),
                WorkingRule(
                    id="E7",
                    title=f"Min reward: {_n(p.min_reward)} points" if p.min_reward else "Min reward: off",
                    text=f"Skip an entry whose take-profit is less than {_n(p.min_reward)} points from the "
                    "entry price: the trade could make too little for the risk it takes."
                    if p.min_reward
                    else "Any distance to the take-profit is accepted. Set a minimum in the toolbar to skip "
                    "trades that start right next to their target.",
                ),
            ],
        ),
        WorkingStage(
            id="exit",
            name="Exit",
            summary="Where a trade takes profit or stops out.",
            rules=[
                WorkingRule(
                    id="X1",
                    title=f"Target: the next level, {g} points on",
                    text=f"The target is the level {g} points past the broken level (below it for a sell, "
                    "above for a buy). The trade wins as soon as a candle's low (sell) or high (buy) "
                    "touches it; the close does not matter. The exit is at the target.",
                ),
                WorkingRule(
                    id="X2",
                    title="Stop loss: the broken level",
                    text=f"The stop is the level the entry broke, about {b} points behind the entry. "
                    "The trade stops out when a candle closes at or back across it (a wick alone does not). "
                    "The exit is at that close."
                    + (
                        f" A follow flip (E6) is stopped by a close at or past the next level {g} points "
                        "beyond the broken one."
                        if p.confirm == "follow"
                        else ""
                    ),
                ),
                WorkingRule(
                    id="X3",
                    title="Same-candle tie",
                    text="If one candle touches the target and also closes at the stop, the target wins.",
                ),
                WorkingRule(
                    id="X4",
                    title="End of day",
                    text="A trade still open at the session's last candle is closed at its close.",
                ),
                WorkingRule(
                    id="X5",
                    title=f"Near miss: {_n(p.near)} points" if p.near else "Near miss: off",
                    text=f"A low (sell) or high (buy) within {_n(p.near)} points of the target counts as "
                    f"reaching it, and the win is taken there, {_n(p.near)} points before the target, as a "
                    "resting limit order would fill. A signal whose take-profit is not beyond its entry is "
                    "skipped."
                    if p.near
                    else "The target must actually be touched. Set a near-miss distance in the toolbar to "
                    "take profit a few points before it.",
                ),
                WorkingRule(
                    id="X6",
                    title=f"Max loss: {_n(p.max_loss)} points" if p.max_loss else "Max loss: off",
                    text=_max_loss_text(p),
                ),
                WorkingRule(
                    id="X7",
                    title=f"Book at the close: {'on' if p.close_book else 'off'}",
                    text="A win is booked at the close of the candle that reached the take-profit, "
                    "the price a trade managed after each close actually gets. If that close is behind "
                    "the entry, it is a stop (a loss)."
                    if p.close_book
                    else "A win is booked at the take-profit itself. Switch it on to book wins at the "
                    "candle's close instead.",
                ),
                WorkingRule(
                    id="X8",
                    title=f"Body in the target's range: {'on' if p.zone_close else 'off'}",
                    text=f"A wick reaching the take-profit is not enough: the candle must also close "
                    f"inside the target's ±{b} range or beyond. A signal whose close is already there "
                    "is skipped."
                    if p.zone_close
                    else "A wick reaching the take-profit is enough for a win.",
                ),
                WorkingRule(
                    id="X9",
                    title=f"Wick stop: {'on' if p.wick_stop else 'off'}",
                    text="A candle whose high (sell) or low (buy) reaches the stop line closes the trade at "
                    "its close, without waiting for a close across the line. A target win on that candle "
                    "comes first."
                    if p.wick_stop
                    else "Only a close at or across the stop line stops the trade out (X2).",
                ),
            ],
        ),
    ]
    return WorkingRules(
        name=NAME,
        tagline=TAGLINE,
        params=_params(p),
        defaults=_params(Params()),
        limits={
            "min_grid": MIN_GRID,
            "max_grid": MAX_GRID,
            "max_band": MAX_BAND,
            "max_watch": MAX_WATCH,
            "max_near": MAX_NEAR,
            "max_loss": MAX_LOSS,
            "max_min_reward": MAX_MIN_REWARD,
        },
        stages=stages,
    )


def _opening(c: Candle) -> OpeningCandle:
    return OpeningCandle(
        time=_epoch(c.time), open=c.open, high=c.high, low=c.low, close=c.close, color=c.color
    )


def _color(c: Color) -> str:
    return c.value.title()


def day(store: BarStore, d: date, p: Params) -> WorkingDay:
    bars = store.bars(d)
    prev_d, next_d = store.neighbours(d)
    s = setup(bars)

    out_setup: WorkingSetup | None = None
    out_levels: list[WorkingLevel] = []
    trades: list[WorkingTrade] = []
    skipped: list[WorkingSkip] = []
    note: str | None = None
    if s is None:
        note = "This session has fewer than two candles, so there is no opening combo."
    else:
        c1, c2 = s.first, s.second
        steps = [
            f"S1 · {c1.time:%H:%M} candle: open {_px(c1.open)}, close {_px(c1.close)} → {_color(c1.color)}. "
            f"{c2.time:%H:%M} candle: open {_px(c2.open)}, close {_px(c2.close)} → {_color(c2.color)}.",
        ]
        if s.anchor is None:
            doji = f"{c1.time:%H:%M}" if c1.color is Color.DOJI else f"{c2.time:%H:%M}"
            steps.append(f"S3 · The {doji} candle is a doji, so there is no starting line today.")
            note = "Rule S3: one of the two opening candles is a doji (open = close), so no starting line."
        else:
            which = "Low" if s.uses == "low" else "High"
            steps.append(
                f"S2 · {_color(c1.color)} → {_color(c2.color)}: the 2nd candle is {c2.color.value}, "
                f"so take the 1st candle's {which}: {_px(s.anchor)}. That is today's starting line."
            )
            lo, hi = float(bars["low"].min()), float(bars["high"].max())
            out_levels = [
                WorkingLevel(price=L.price, step=L.step, upper=L.upper, lower=L.lower)
                for L in levels(s.anchor, lo, hi, p)
            ]
            steps.append(
                f"L1 · Levels every {_n(p.grid)} points from {_px(s.anchor)}: "
                f"{len(out_levels)} levels cover today's range ({_px(lo)} to {_px(hi)})."
            )
            steps.append(f"L2 · Each level gets a ±{_n(p.band)}-point range around it.")
            done, skips = run(bars, s.anchor, p)
            trades = [
                WorkingTrade(
                    side=t.side,
                    level=round(t.level, 2),
                    target=round(t.target, 2),
                    stop=round(t.stop, 2),
                    take_profit=round(t.take_profit, 2),
                    entry_time=_epoch(t.entry_time),
                    entry_price=round(t.entry_price, 2),
                    distance=t.distance,
                    exit_time=_epoch(t.exit_time),
                    exit_price=round(t.exit_price, 2),
                    outcome=t.outcome,
                    points=t.points,
                    minutes=int((t.exit_time - t.entry_time).total_seconds() // 60),
                    rule=t.rule,
                    flip=t.flip,
                    exit_rule=t.exit_rule
                    or {Outcome.TARGET: "X1", Outcome.STOP: "X2", Outcome.EOD: "X4"}[t.outcome],
                    hard_stop=round(t.entry_price + (p.max_loss if t.side is Side.DOWN else -p.max_loss), 2)
                    if p.max_loss
                    else None,
                )
                for t in done
            ]
            skipped = [
                WorkingSkip(
                    side=k.side,
                    level=round(k.level, 2),
                    time=_epoch(k.time),
                    price=round(k.price, 2),
                    distance=round(k.price - k.level if k.side is Side.UP else k.level - k.price, 2),
                    rule=k.rule,
                    reason=k.reason,
                )
                for k in skips
            ]
        out_setup = WorkingSetup(
            first=_opening(c1), second=_opening(c2), anchor=s.anchor, uses=s.uses, steps=steps
        )

    return WorkingDay(
        date=d,
        prev_date=prev_d,
        next_date=next_d,
        params=_params(p),
        setup=out_setup,
        levels=out_levels,
        bars=[
            Bar(time=_epoch(t), open=o, high=h, low=lo_, close=c)
            for t, o, h, lo_, c in bars[["open", "high", "low", "close"]].itertuples()
        ],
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
        note=note,
    )


# ---- performance over many days -------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class DayResult:
    """One session's result: what the performance tables add up."""

    d: date
    trades: int
    wins: int
    stops: int
    eod: int
    points: float


@lru_cache(maxsize=100_000)
def _day_result(store: BarStore, d: date, p: Params) -> DayResult:
    """One session under these settings, cached: the whole history takes a couple of seconds once."""
    bars = store.bars(d)
    s = setup(bars)
    if s is None or s.anchor is None:
        return DayResult(d, 0, 0, 0, 0, 0.0)
    trades, _ = run(bars, s.anchor, p)
    return DayResult(
        d,
        len(trades),
        sum(t.outcome is Outcome.TARGET for t in trades),
        sum(t.outcome is Outcome.STOP for t in trades),
        sum(t.outcome is Outcome.EOD for t in trades),
        round(sum(t.points for t in trades), 2),
    )


def _net(x: DayResult, cost: float) -> DayResult:
    """The day after charging `cost` points a trade (brokerage + slippage)."""
    return (
        DayResult(x.d, x.trades, x.wins, x.stops, x.eod, round(x.points - cost * x.trades, 2)) if cost else x
    )


def _row(key: str, label: str, days: list[DayResult], before: float) -> PeriodRow:
    trades = sum(x.trades for x in days)
    wins = sum(x.wins for x in days)
    pts = round(sum(x.points for x in days), 2)
    return PeriodRow(
        key=key,
        label=label,
        start=days[0].d,
        end=days[-1].d,
        sessions=len(days),
        traded_days=sum(x.trades > 0 for x in days),
        green_days=sum(x.points > 0 for x in days),
        trades=trades,
        wins=wins,
        stops=sum(x.stops for x in days),
        eod=sum(x.eod for x in days),
        points=pts,
        win_rate=round(wins / trades, 4) if trades else None,
        avg=round(pts / trades, 2) if trades else None,
        cumulative=round(before + pts, 2),
    )


VIEWS = ("month", "months", "years")


def performance(store: BarStore, d: date, view: str, p: Params, cost: float = 0.0) -> WorkingPerformance:
    """The settings replayed over a month (by day), the 12 months to `d` (by month) or every year."""
    stats = period_stats(store, d, view, lambda x: _day_result(store, x, p), cost)
    return WorkingPerformance(view=view, cost=cost, params=_params(p), **stats)


def period_stats(
    store: BarStore, d: date, view: str, result: Callable[[date], DayResult], cost: float = 0.0
) -> dict[str, Any]:
    """The month / 12 months / years tables for any strategy: `result` replays one session."""
    if view == "month":
        days = [x for x in store.days if (x.year, x.month) == (d.year, d.month)]
        title = d.strftime("%B %Y")

        def key(x: date) -> tuple[str, str]:
            return x.isoformat(), x.strftime("%a %d %b")
    elif view == "months":
        first = date(d.year, 1, 1) if d.month == 12 else date(d.year - 1, d.month + 1, 1)  # 12 months
        days = [x for x in store.days if first <= x and (x.year, x.month) <= (d.year, d.month)]
        title = f"{first.strftime('%b %Y')} to {d.strftime('%b %Y')}"

        def key(x: date) -> tuple[str, str]:
            return x.strftime("%Y-%m"), x.strftime("%b %Y")
    else:
        days = list(store.days)
        title = f"{days[0].year} to {days[-1].year}" if days else "All years"

        def key(x: date) -> tuple[str, str]:
            return str(x.year), str(x.year)

    results = [_net(result(x), cost) for x in days]
    groups: dict[str, tuple[str, list[DayResult]]] = {}
    for r in results:
        k, label = key(r.d)
        groups.setdefault(k, (label, []))[1].append(r)
    rows: list[PeriodRow] = []
    run_total = 0.0
    for k, (label, group) in groups.items():
        row = _row(k, label, group, run_total)
        run_total = row.cumulative
        rows.append(row)

    peak = total = drawdown = 0.0
    for r in results:  # day by day, so a bad stretch inside a month still shows
        total += r.points
        peak = max(peak, total)
        drawdown = max(drawdown, peak - total)
    traded = [r for r in results if r.trades]
    best = max(traded, key=lambda r: r.points, default=None)
    worst = min(traded, key=lambda r: r.points, default=None)

    def one(r: DayResult | None) -> PeriodRow | None:
        return _row(r.d.isoformat(), r.d.strftime("%a %d %b %Y"), [r], 0.0) if r else None

    empty = DayResult(d, 0, 0, 0, 0, 0.0)
    return {
        "title": title,
        "rows": rows,
        "total": _row("total", "Total", results or [empty], 0.0),
        "max_drawdown": round(drawdown, 2),
        "best_day": one(best),
        "worst_day": one(worst),
    }
