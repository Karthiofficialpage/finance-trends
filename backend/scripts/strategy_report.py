"""Print the opening-combo grid strategy on 1-minute Parquet bars.

Usage: uv run python scripts/strategy_report.py data/<file>.parquet [YYYY-MM-DD ...]
With dates: full trade list for those days. Without: one summary line per day.
"""

import sys

import pandas as pd

from app.ml.strategy import DayResult, Outcome, run

MARK = {Outcome.TARGET: "RIGHT ", Outcome.FAILED: "WRONG ", Outcome.EOD: "EOD   "}


def detail(r: DayResult) -> None:
    combo = " -> ".join(c.value.title() for c in r.combo)
    print(f"\n=== {r.day:%a %d %b %Y} | opening {combo} | line starts at {r.anchor:,.2f} ({r.anchor_source})")
    print(f"    levels: {', '.join(f'{r.anchor + 50 * k:,.2f}' for k in range(-3, 4))}")
    for t in r.trades:
        print(
            f"  {MARK[t.outcome]} {t.side.value.upper():<4} broke {t.level:,.2f} "
            f"| in {t.entry_time:%H:%M} @ {t.entry_price:,.2f} -> target {t.target:,.2f} "
            f"| out {t.exit_time:%H:%M} @ {t.exit_price:,.2f} ({t.outcome.value}) | {t.points:+.2f} pts"
        )
    pts = sum(t.points for t in r.trades)
    print(f"  day total: {len(r.trades)} trades, {pts:+.2f} pts")


def summary(results: list[DayResult]) -> None:
    rows = []
    for r in results:
        o = [t.outcome for t in r.trades]
        rows.append(
            {
                "day": f"{r.day:%a %d %b}",
                "combo": "".join(c.value[0].upper() for c in r.combo),
                "anchor": r.anchor,
                "trades": len(o),
                "right": o.count(Outcome.TARGET),
                "wrong": o.count(Outcome.FAILED),
                "eod": o.count(Outcome.EOD),
                "pts": round(sum(t.points for t in r.trades), 2),
            }
        )
    df = pd.DataFrame(rows)
    print(df.to_string(index=False))
    print(
        f"\nTOTAL trades {df.trades.sum()} | right {df.right.sum()} | wrong {df.wrong.sum()} "
        f"| eod {df.eod.sum()} | pts {df.pts.sum():+.2f}"
    )


if __name__ == "__main__":
    bars = pd.read_parquet(sys.argv[1])
    results = run(bars)
    days = set(sys.argv[2:])
    if days:
        for r in results:
            if f"{r.day:%Y-%m-%d}" in days:
                detail(r)
    else:
        summary(results)
