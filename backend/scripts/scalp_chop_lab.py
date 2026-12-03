"""Scalp lab, part 4: the support/resistance scalp (scalp_sr_lab.py) only on sideways days.

Usage: PYTHONPATH=. uv run python scripts/scalp_chop_lab.py data/<file>.parquet [OUT.csv]

Each filter uses only candles up to the signal candle, so it could run live:
  er<N> < x     efficiency ratio of the last N closes: |net move| / sum of |candle-to-candle moves|.
                Near 0 = back and forth (sideways), near 1 = one-way (trending).
  cross >= k    times today a close has crossed one of the ±15 lines (or a level line) so far.
  drift <= p    the close is within p pts of the day's open (the day hasn't gone anywhere yet).
  stops <= s    no more scalps after s stops today (a day that keeps breaking lines is trending).

Picked on 2015-2022 ("train"), then checked on 2023-2026 ("test"), which the choice never saw.
"""

import itertools
import sys

import numpy as np
import pandas as pd

import app.ml.strategy as S  # noqa: N812
from scripts.scalp_sr_lab import Day, load, signals

GRID, BAND = S.GRID, S.TRIGGER


def features(d: Day) -> dict[str, np.ndarray]:
    c = d.c
    diff = np.abs(np.diff(c, prepend=c[0]))
    out: dict[str, np.ndarray] = {}
    for n in (20, 40, 60):
        net = np.abs(c - np.r_[np.full(n, c[0]), c[:-n]])
        path = pd.Series(diff).rolling(n, min_periods=1).sum().to_numpy()
        out[f"er{n}"] = np.where(path > 0, net / path, 1.0)
    if d.anchor is None:
        out["cross"] = np.zeros(len(c))
    else:
        # lines every 15/35 pts alternate (level-15, level+15, ...); count closes that cross any of them
        a = d.anchor
        lines_dn = np.floor((c - a + BAND) / GRID)  # which band cell the close sits in
        pos = (c - a + BAND) - lines_dn * GRID  # 0..50 within the cell; the ±15 lines are at 0 and 30
        cell = lines_dn * 2 + (pos >= 2 * BAND)
        out["cross"] = np.r_[0, np.cumsum(cell[1:] != cell[:-1])]
    out["drift"] = np.abs(c - d.o[0])
    return out


def run(
    days: list[Day],
    feats: list[dict[str, np.ndarray]],
    er: str | None,
    er_max: float,
    cross_min: int,
    drift_max: float,
    stops_max: int,
    tp: float,
    sl: float,
) -> np.ndarray:
    rows = []
    for di, (d, f) in enumerate(zip(days, feats, strict=True)):
        busy, stops = -1, 0
        for j, side, _x, _w in signals(d, 10, 10, False):
            if j <= busy or d.t[j] < d.t[0] + 15 or d.t[j] >= 15 * 60 + 15 or d.grid[j]:
                continue
            if stops_max and stops >= stops_max:
                break
            if er is not None and f[er][j] > er_max:
                continue
            if f["cross"][j] < cross_min or (drift_max and f["drift"][j] > drift_max):
                continue
            e = d.c[j]
            h, lo = d.h[j + 1 :], d.lo[j + 1 :]
            win, loss = (h >= e + tp, lo <= e - sl) if side == 1 else (lo <= e - tp, h >= e + sl)
            hit = win | loss
            if hit.any():
                k = int(hit.argmax())
                pts, oc = (-sl, 1) if loss[k] else (tp, 0)
                busy = j + 1 + k
                stops += oc == 1
            else:
                pts, oc = float((d.c[-1] - e) * side), 2
                busy = len(d.c)
            rows.append((di, d.year, pts, oc))
    return np.array(rows, float).reshape(-1, 4)


def stats(tr: np.ndarray, sessions: int, cost: float = 1.0) -> dict[str, object]:
    if not len(tr):
        return {"n": 0, "per_day": 0.0, "win%": 0.0, "per_trade": 0.0, "pts": 0}
    p = tr[:, 2] - cost
    return {
        "n": len(p),
        "per_day": round(len(p) / sessions, 2),
        "win%": round(100 * float((tr[:, 3] == 0).mean()), 1),
        "per_trade": round(float(p.mean()), 2),
        "pts": round(float(p.sum())),
    }


def main() -> None:
    days = load(sys.argv[1])
    feats = [features(d) for d in days]
    train_days = sum(d.year < 2023 for d in days)
    test_days = len(days) - train_days
    rows = []
    for (er, er_max), cross_min, drift_max, stops_max, (tp, sl) in itertools.product(
        (
            (None, 1.0),
            ("er20", 0.2),
            ("er20", 0.3),
            ("er40", 0.15),
            ("er40", 0.25),
            ("er60", 0.1),
            ("er60", 0.2),
        ),
        (0, 4, 8, 12),
        (0, 30, 60),
        (0, 1, 2),
        ((15, 15), (15, 10)),
    ):
        tr = run(days, feats, er, er_max, cross_min, drift_max, stops_max, tp, sl)
        tr_train, tr_test = tr[tr[:, 1] < 2023], tr[tr[:, 1] >= 2023]
        tr_m, te_m = stats(tr_train, train_days), stats(tr_test, test_days)
        by_year = (
            pd.Series(tr[:, 2] - 1).groupby(tr[:, 1].astype(int)).sum() if len(tr) else pd.Series(dtype=float)
        )
        rows.append(
            {
                "er": f"{er}<{er_max:g}" if er else "-",
                "cross>=": cross_min,
                "drift<=": drift_max or "-",
                "stops<=": stops_max or "-",
                "tp/sl": f"{tp}/{sl}",
                "train_n": tr_m["n"],
                "train_pt": tr_m["per_trade"],
                "train_win%": tr_m["win%"],
                "test_n": te_m["n"],
                "test_pt": te_m["per_trade"],
                "test_win%": te_m["win%"],
                "test_per_day": te_m["per_day"],
                "yrs_up": f"{int((by_year > 0).sum())}/{len(by_year)}",
            }
        )
    df = pd.DataFrame(rows)
    df.to_csv(sys.argv[2] if len(sys.argv) > 2 else "scalp_chop_leaderboard.csv", index=False)
    pd.set_option("display.width", 240)
    pd.set_option("display.max_columns", 30)
    enough = df[df.train_n >= 1000]
    print(f"train 2015-2022: {train_days} sessions, test 2023-2026: {test_days} sessions; 1 pt cost\n")
    print("== top 15 by TRAIN pts/trade (at least 1,000 train scalps), with their TEST result ==")
    print(enough.sort_values("train_pt", ascending=False).head(15).to_string(index=False))
    print("\n== no filter ==")
    print(
        df[(df.er == "-") & (df["cross>="] == 0) & (df["drift<="] == "-") & (df["stops<="] == "-")].to_string(
            index=False
        )
    )
    print(
        f"\nconfigs with train > 0: {(enough.train_pt > 0).sum()} of {len(enough)}; "
        f"of those, test > 0: {((enough.train_pt > 0) & (enough.test_pt > 0)).sum()}"
    )


if __name__ == "__main__":
    main()
