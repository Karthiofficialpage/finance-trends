"""Level Break lab: replay `app.ml.level_break` over every session and sweep its entry and exit options.

Usage: PYTHONPATH=. uv run python scripts/level_break_lab.py [data/<file>.parquet] [OUT.csv]

Scores every combination on two halves of the history, so a rule that only fits the past shows up:
  train  sessions up to 2022-12-31
  test   sessions from 2023-01-01
A combination "passes" when both halves have a win rate of 70%+ and gain points per trade.
"""

import itertools
import sys
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from app.ml.level_break import Params, run
from app.ml.working import setup

SPLIT = pd.Timestamp("2023-01-01")
DATA = Path("data/nifty_1m_nifty_50_minute.parquet")

_DAYS: list[tuple[pd.Timestamp, pd.DataFrame, float]] = []


def load(path: Path) -> list[tuple[pd.Timestamp, pd.DataFrame, float]]:
    df = pd.read_parquet(path)
    df = df[~df.index.duplicated(keep="last")].sort_index()
    df = df.between_time("09:15", "15:29")
    out = []
    for d, g in df.groupby(df.index.normalize()):
        if len(g) < 60:
            continue
        s = setup(g)
        if s is None or s.anchor is None:
            continue
        out.append((d, g, s.anchor))
    return out


def _init(path: Path) -> None:
    global _DAYS
    _DAYS = load(path)


def trades_for(p: Params) -> pd.DataFrame:
    rows = []
    for d, g, anchor in _DAYS:
        for t in run(g, anchor, p):
            rows.append(
                (d, t.entry_time, t.side.value, t.with_break, t.entry_price, t.target, t.points, t.exit_rule,
                 t.exit_i - t.entry_i)
            )  # fmt: skip
    return pd.DataFrame(
        rows, columns=["day", "time", "side", "with_break", "entry", "target", "pts", "rule", "bars"]
    )


def score(t: pd.DataFrame, days: int) -> dict[str, float]:
    if t.empty:
        return {"n": 0}
    w, lo = t.pts[t.pts > 0], t.pts[t.pts <= 0]
    gross_loss = -lo.sum()
    return {
        "n": len(t),
        "per_day": round(len(t) / max(days, 1), 2),
        "win": round(100 * len(w) / len(t), 1),
        "avg": round(t.pts.mean(), 2),
        "avg_win": round(w.mean(), 2) if len(w) else 0.0,
        "avg_loss": round(lo.mean(), 2) if len(lo) else 0.0,
        "worst": round(t.pts.min(), 2),
        "p5": round(float(np.percentile(t.pts, 5)), 2),
        "pf": round(w.sum() / gross_loss, 2) if gross_loss > 0 else 99.0,
        "total": round(t.pts.sum(), 1),
        "bars": round(t.bars.mean(), 1),
    }


@dataclass(frozen=True)
class Result:
    params: Params
    train: dict[str, float]
    test: dict[str, float]


def evaluate(p: Params) -> Result:
    t = trades_for(p)
    n_train = sum(1 for d, _, _ in _DAYS if d < SPLIT)
    n_test = len(_DAYS) - n_train
    if t.empty:
        return Result(p, {"n": 0}, {"n": 0})
    return Result(p, score(t[t.day < SPLIT], n_train), score(t[t.day >= SPLIT], n_test))


def grid() -> list[Params]:
    out = []
    for body, same, target, after, stop, rstop, wb in itertools.product(
        (True, False),
        (False, True),
        ("level", "edge", 10.0, 15.0, 20.0),
        (0, 3, 5, 10),
        (0.0, 10.0, 15.0, 20.0, 30.0),
        (False, True),
        ("any", "with", "against"),
    ):
        out.append(
            Params(body_cross=body, same_candle=same, target=target, after=after, stop=stop, range_stop=rstop,
                   with_break=wb)
        )  # fmt: skip
    return out


def main() -> None:
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else DATA
    out_csv = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("artifacts/level_break_lab.csv")
    base = Params()
    configs = [base, *grid()]
    with ProcessPoolExecutor(initializer=_init, initargs=(path,)) as pool:
        results = list(pool.map(evaluate, configs, chunksize=8))
    rows = []
    for r in results:
        p = r.params
        row = {
            "body_cross": p.body_cross, "same_candle": p.same_candle, "target": p.target, "after": p.after,
            "stop": p.stop, "range_stop": p.range_stop, "with_break": p.with_break, "direction": p.direction,
        }  # fmt: skip
        row |= {f"tr_{k}": v for k, v in r.train.items()}
        row |= {f"te_{k}": v for k, v in r.test.items()}
        rows.append(row)
    df = pd.DataFrame(rows)
    out_csv.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(out_csv, index=False)
    pd.set_option("display.width", 250, "display.max_columns", 40)
    print("Your rules as written (target = next level, exit after 5 candles, no stop):")
    print(df.iloc[[0]].T.to_string(header=False))
    ok = df[(df.tr_win >= 70) & (df.te_win >= 70) & (df.tr_avg > 0) & (df.te_avg > 0)]
    print(f"\n{len(ok)} of {len(df) - 1} combinations pass (70%+ win and gaining in both halves)")
    cols = ["body_cross", "same_candle", "target", "after", "stop", "range_stop", "with_break",
            "tr_n", "tr_win", "tr_avg", "tr_avg_loss", "tr_worst", "te_n", "te_per_day", "te_win", "te_avg",
            "te_avg_win", "te_avg_loss", "te_worst", "te_pf", "te_total"]  # fmt: skip
    print(ok.sort_values(["te_avg"], ascending=False).head(40)[cols].to_string(index=False))
    print(f"\nsaved {out_csv}")


if __name__ == "__main__":
    main()
