"""Turn strategy results into API responses."""

import hashlib
import inspect
from collections import Counter
from datetime import date
from functools import cache
from math import ceil, floor

import pandas as pd

from app.ml import level_break as level_break_module
from app.ml import rulebook as rulebook_module
from app.ml import scalp as scalp_module
from app.ml import strategy as strategy_module
from app.ml import working
from app.ml.rulebook import RULEBOOK
from app.ml.scalp import ScalpConfig, opening_range, run_scalp_day
from app.ml.strategy import (
    DEFAULT_RULESET,
    GRID,
    NO_FILTERS,
    OPENING_WATCH,
    RULESETS,
    TARGET_TOLERANCE,
    TRIGGER,
    DayResult,
    EntryFilters,
    Outcome,
    Side,
)
from app.schemas.strategy import (
    Bar,
    CategoryOut,
    DayDetail,
    DaySummary,
    EquityPoint,
    LabCombinedOut,
    LabConfigOut,
    LabEvalOut,
    LabMetricsOut,
    LabOut,
    LabPresetOut,
    LabScalpOut,
    LevelBreakDayOut,
    LevelBreakTradeOut,
    MonthSummary,
    RuleBookOut,
    RuleOut,
    RuleSetOut,
    ScalpConfigOut,
    ScalpDayOut,
    ScalpTradeOut,
    SkipOut,
    StrategyRules,
    TradeOut,
    YearPoints,
    ZoneOccurrenceOut,
    ZoneOut,
)
from app.services.bar_store import BarStore
from app.services.lab import (
    COMBINED,
    PRESET_IDS,
    PRESETS,
    SCALP_IDS,
    SCALPS,
    Lab,
    LabConfig,
    Metrics,
    combine,
    config_dict,
    scalp_config_dict,
    score,
)

SCALP = SCALP_IDS["late-orb"].config.scalp  # the scalp the replay page shows: the lab's recommended one


def _epoch(t: pd.Timestamp) -> int:
    return int(t.value // 1_000_000_000)


def _result(
    store: BarStore,
    d: date,
    ruleset: str,
    tolerance: bool,
    near_miss: float,
    watch: int,
    fvg: bool,
    fail_wait: bool,
    f: EntryFilters,
) -> DayResult | None:
    return store.result(
        d,
        ruleset,
        tolerance,
        near_miss,
        watch,
        fvg,
        fail_wait,
        f.trend,
        f.entry_min,
        f.entry_max,
        f.max_trades,
        f.confirm,
        f.rearm,
        f.quick_exit,
        f.close_exit,
        f.limit_fill,
        f.close_book,
        f.zone_close,
        f.wick_stop,
        f.max_loss,
    )


def summarize(d: date, res: DayResult | None) -> DaySummary:
    trades = res.trades if res else []
    skipped = res.skipped if res else []
    right = sum(t.outcome is Outcome.TARGET for t in trades)
    wrong = sum(t.outcome is Outcome.FAILED for t in trades)
    return DaySummary(
        date=d,
        combo=res.combo if res else None,
        trades=len(trades),
        right=right,
        wrong=wrong,
        eod=len(trades) - right - wrong,
        skipped=len(skipped),
        skipped_by_rule=dict(Counter(s.rule for s in skipped)),
        net_points=round(sum(t.points for t in trades), 2),
        win_rate=round(right / (right + wrong), 4) if right + wrong else None,
    )


def sign(side: Side) -> float:
    return 1.0 if side is Side.UP else -1.0


def scalp_day(bars: pd.DataFrame, res: DayResult | None, config: ScalpConfig = SCALP) -> ScalpDayOut | None:
    """The scalp on this day; its guard (SC5) watches the grid trades in `res`."""
    rng = opening_range(bars, config)
    if rng is None:
        return None
    trades = [
        ScalpTradeOut(
            side=t.side,
            entry_time=_epoch(t.entry_time),
            entry_price=round(t.entry_price, 2),
            take_profit=round(
                t.entry_price + (config.take_profit if t.side is Side.UP else -config.take_profit), 2
            ),
            stop=round(t.entry_price - (config.stop if t.side is Side.UP else -config.stop), 2),
            exit_time=_epoch(t.exit_time),
            exit_price=round(t.exit_price, 2),
            outcome=t.outcome.value,
            points=t.points,
            minutes=int((t.exit_time - t.entry_time).total_seconds() // 60),
        )
        for t in run_scalp_day(bars, config, res.trades if res else [])
    ]
    return ScalpDayOut(
        top=round(rng.top, 2),
        bottom=round(rng.bottom, 2),
        range_start=_epoch(rng.start),
        range_end=_epoch(rng.end),
        trade_from=_epoch(rng.start + pd.Timedelta(minutes=config.start)),
        take_profit=config.take_profit,
        stop=config.stop,
        guard=config.guard.value,
        trades=trades,
        net_points=round(sum(t.points for t in trades), 2),
    )


def level_break_day(bars: pd.DataFrame, p: level_break_module.Params) -> LevelBreakDayOut | None:
    """Level Break on this day, from the Working Strategy's starting line (S1-S3); None without one."""
    s = working.setup(bars)
    if s is None or s.anchor is None:
        return None
    trades = [
        LevelBreakTradeOut(
            side=t.side.value,
            level=round(t.level, 2),
            entry_time=_epoch(t.entry_time),
            entry_price=round(t.entry_price, 2),
            take_profit=round(t.target, 2),
            stop=round(t.entry_price - p.stop if t.side.value == "up" else t.entry_price + p.stop, 2)
            if p.stop
            else None,
            exit_time=_epoch(t.exit_time),
            exit_price=round(t.exit_price, 2),
            outcome="target" if t.exit_rule == "T1" else "eod" if t.exit_rule == "EOD" else "stop",
            exit_rule=t.exit_rule,
            flip=not t.with_break,
            points=t.points,
            minutes=int((t.exit_time - t.entry_time).total_seconds() // 60),
        )
        for t in level_break_module.run(bars, s.anchor, p)
    ]
    params: dict[str, str | float | int | bool] = {
        "direction": p.direction,
        "target": p.target if isinstance(p.target, str) else "points",
        "target_pts": float(p.target) if not isinstance(p.target, str) else 0.0,
        "after": p.after,
        "stop": p.stop,
        "range_stop": p.range_stop,
        "body_cross": p.body_cross,
        "same_candle": p.same_candle,
        "watch": p.watch,
        "cutoff": p.cutoff,
        "side": p.side,
    }
    return LevelBreakDayOut(
        anchor=round(s.anchor, 2),
        params=params,
        trades=trades,
        net_points=round(sum(t.points for t in trades), 2),
    )


def day_detail(
    store: BarStore,
    d: date,
    ruleset: str = DEFAULT_RULESET,
    tolerance: bool = True,
    near_miss: float = TARGET_TOLERANCE,
    watch: int = OPENING_WATCH,
    fvg: bool = False,
    fail_wait: bool = False,
    filters: EntryFilters = NO_FILTERS,
    scalp: ScalpConfig = SCALP,
    level_break: level_break_module.Params | None = None,
) -> DayDetail:
    bars = store.bars(d)
    res = _result(store, d, ruleset, tolerance, near_miss, watch, fvg, fail_wait, filters)
    prev_d, next_d = store.neighbours(d)

    levels: list[float] = []
    if res is not None:
        lo, hi = float(bars["low"].min()), float(bars["high"].max())
        k_lo = floor((lo - TRIGGER - res.anchor) / GRID)
        k_hi = ceil((hi + TRIGGER - res.anchor) / GRID)
        levels = [round(res.anchor + k * GRID, 2) for k in range(k_lo, k_hi + 1)]

    trades = [
        TradeOut(
            side=t.side,
            level=round(t.level, 2),
            target=round(t.target, 2),
            entry_time=_epoch(t.entry_time),
            entry_price=round(t.entry_price, 2),
            trigger_distance=t.trigger_distance,
            exit_time=_epoch(t.exit_time),
            exit_price=round(t.exit_price, 2),
            outcome=t.outcome,
            points=t.points,
            minutes=int((t.exit_time - t.entry_time).total_seconds() // 60),
            rule=t.rule,
            exit_rule=t.exit_rule,
            take_profit=round(t.take_profit if t.take_profit is not None else t.target, 2),
        )
        for t in (res.trades if res else [])
    ]
    skipped = [
        SkipOut(
            side=s.side,
            level=round(s.level, 2),
            time=_epoch(s.time),
            price=round(s.price, 2),
            trigger_distance=s.trigger_distance,
            rule=s.rule,
            reason=s.reason,
        )
        for s in (res.skipped if res else [])
    ]
    zones = [
        ZoneOut(
            kind=z.kind,
            top=round(z.top, 2),
            bottom=round(z.bottom, 2),
            start=_epoch(z.start),
            end=_epoch(z.end),
            end_reason=z.end_reason,
            occurrences=[
                ZoneOccurrenceOut(time=_epoch(x.time), price=round(x.price, 2), n=x.n) for x in z.occurrences
            ],
        )
        for z in (res.zones if res else [])
    ]
    return DayDetail(
        ruleset=ruleset,
        tolerance=tolerance,
        summary=summarize(d, res),
        anchor=round(res.anchor, 2) if res else None,
        anchor_source=res.anchor_source if res else None,
        note=None
        if res
        else "Rule S3: one of the two opening candles is a doji (open = close), so no starting line.",
        rules=StrategyRules(
            grid=GRID,
            trigger=TRIGGER,
            max_trigger_distance=RULESETS[ruleset].max_trigger_distance,
            target_tolerance=near_miss if tolerance else 0.0,
            opening_watch=watch,
            fair_value_gap=fvg,
            fail_wait=fail_wait,
            trend=filters.trend,
            entry_min=filters.entry_min,
            entry_max=filters.entry_max,
            max_trades=filters.max_trades,
            confirm=filters.confirm,
            rearm=filters.rearm,
            quick_exit=filters.quick_exit,
            close_exit=filters.close_exit,
            limit_fill=filters.limit_fill,
            close_book=filters.close_book,
            zone_close=filters.zone_close,
            wick_stop=filters.wick_stop,
            max_loss=filters.max_loss,
        ),
        levels=levels,
        bars=[
            Bar(time=_epoch(t), open=o, high=h, low=lo_, close=c)
            for t, o, h, lo_, c in bars[["open", "high", "low", "close"]].itertuples()
        ],
        trades=trades,
        skipped=skipped,
        zones=zones,
        scalp=scalp_day(bars, res, scalp),
        level_break=level_break_day(bars, level_break) if level_break else None,
        prev_date=prev_d,
        next_date=next_d,
    )


def month_summary(
    store: BarStore,
    month: str,
    ruleset: str = DEFAULT_RULESET,
    tolerance: bool = True,
    near_miss: float = TARGET_TOLERANCE,
    watch: int = OPENING_WATCH,
    fvg: bool = False,
    fail_wait: bool = False,
    filters: EntryFilters = NO_FILTERS,
) -> MonthSummary:
    days = [
        summarize(d, _result(store, d, ruleset, tolerance, near_miss, watch, fvg, fail_wait, filters))
        for d in store.days
        if f"{d:%Y-%m}" == month
    ]
    return MonthSummary(
        ruleset=ruleset,
        tolerance=tolerance,
        target_tolerance=near_miss if tolerance else 0.0,
        opening_watch=watch,
        fair_value_gap=fvg,
        fail_wait=fail_wait,
        trend=filters.trend,
        entry_min=filters.entry_min,
        entry_max=filters.entry_max,
        max_trades=filters.max_trades,
        confirm=filters.confirm,
        rearm=filters.rearm,
        quick_exit=filters.quick_exit,
        close_exit=filters.close_exit,
        limit_fill=filters.limit_fill,
        close_book=filters.close_book,
        zone_close=filters.zone_close,
        wick_stop=filters.wick_stop,
        max_loss=filters.max_loss,
        month=month,
        days=days,
        trades=sum(x.trades for x in days),
        right=sum(x.right for x in days),
        wrong=sum(x.wrong for x in days),
        eod=sum(x.eod for x in days),
        skipped=sum(x.skipped for x in days),
        net_points=round(sum(x.net_points for x in days), 2),
    )


@cache
def engine_version() -> str:
    """Short hash of the strategy + rule book source, so clients can cache results per version."""
    src = (
        inspect.getsource(strategy_module)
        + inspect.getsource(rulebook_module)
        + inspect.getsource(scalp_module)
        + inspect.getsource(level_break_module)
    )
    return hashlib.sha256(src.encode()).hexdigest()[:12]


def rulebook() -> RuleBookOut:
    return RuleBookOut(
        engine=engine_version(),
        default_ruleset=DEFAULT_RULESET,
        rulesets=[
            RuleSetOut(
                id=r.id,
                name=r.name,
                description=r.description,
                rule_ids=list(r.rule_ids),
                is_default=r.id == DEFAULT_RULESET,
                tracks_zones=r.zones,
            )
            for r in RULESETS.values()
        ],
        categories=[
            CategoryOut(
                id=c.id,
                name=c.name,
                summary=c.summary,
                rules=[
                    RuleOut(
                        id=r.id,
                        title=r.title,
                        detail=r.detail,
                        added=date.fromisoformat(r.added),
                        note=r.note,
                        rulesets=[rs.id for rs in RULESETS.values() if r.optional or r.id in rs.rule_ids],
                        optional=r.optional,
                    )
                    for r in c.rules
                ],
            )
            for c in RULEBOOK
        ],
    )


def _metrics_out(m: Metrics) -> LabMetricsOut:
    return LabMetricsOut(
        **{k: getattr(m, k) for k in LabMetricsOut.model_fields if k not in ("equity", "by_year")},
        equity=[EquityPoint(month=mo, points=p) for mo, p in m.equity],
        by_year=[YearPoints(year=y, points=p) for y, p in m.by_year],
    )


def lab_presets(lab: Lab, cost: float, since: date | None) -> LabOut:
    for p in PRESETS:  # queue them all first, so the slow ones replay back to back
        lab.submit(p.config)
    for sp in SCALPS:
        lab.submit(sp.config)
    grid_id, scalp_id = COMBINED
    both = combine(lab.trades(PRESET_IDS[grid_id].config), lab.trades(SCALP_IDS[scalp_id].config))
    days = lab.store.days
    return LabOut(
        engine=engine_version(),
        cost=cost,
        since=since,
        first=days[0] if days else None,
        last=days[-1] if days else None,
        presets=[
            LabPresetOut(
                id=p.id,
                name=p.name,
                summary=p.summary,
                tag=p.tag,
                config=LabConfigOut.model_validate(config_dict(p.config)),
                metrics=_metrics_out(lab.evaluate(p.config, cost, since)),
            )
            for p in PRESETS
        ],
        scalps=[
            LabScalpOut(
                id=sp.id,
                name=sp.name,
                summary=sp.summary,
                tag=sp.tag,
                config=ScalpConfigOut.model_validate(scalp_config_dict(sp.config)),
                metrics=_metrics_out(lab.evaluate(sp.config, cost, since)),
            )
            for sp in SCALPS
        ],
        combined=LabCombinedOut(
            grid=grid_id, scalp=scalp_id, metrics=_metrics_out(score(lab.store, both, cost, since))
        ),
    )


def lab_evaluate(lab: Lab, config: LabConfig, cost: float, since: date | None) -> LabEvalOut:
    return LabEvalOut(
        cost=cost,
        since=since,
        config=LabConfigOut.model_validate(config_dict(config)),
        metrics=_metrics_out(lab.evaluate(config, cost, since)),
    )
