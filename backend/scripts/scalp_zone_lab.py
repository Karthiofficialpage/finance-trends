"""Scalp lab, part 2: scalps on the ±15 band around the grid line price is trading at, all day.

Usage: PYTHONPATH=. uv run python scripts/scalp_zone_lab.py data/<file>.parquet [OUT.csv]

The "band" is level ± 15 for the 50-pt grid level nearest the close (the grid's own L1 zones, from the
opening-combo starting line). Entries, all re-arming through the day (one scalp at a time, SC3 bracket,
the grid guard and costs as in `scalp_lab.py`):
  band_break<N>  price has closed inside one level's band for N candles in a row, then the first close
                 outside it -> scalp in the break's direction (a consolidation breakout, any time of day)
  edge_fade      a candle pokes past the band's edge (high past L+15 / low past L-15) and closes back
                 inside it, 3+ pts in, on the level's side, in the opposite color -> scalp toward the line
  line_bounce    a candle's low reaches the line (within 2 pts) from above and closes 5+ pts above it,
                 green -> UP (support at the line); mirror for DOWN
  orb_late       the current scalp (opening range 09:15-09:29, from 10:15), for comparison
"""

import itertools
import sys

import numpy as np
import pandas as pd

import app.ml.strategy as S  # noqa: N812
from scripts.scalp_lab import Day, _grid_sides, _signals, metrics, simulate

GRID, BAND = S.GRID, S.TRIGGER


def _zone_signals(
    o: np.ndarray, h: np.ndarray, lo: np.ndarray, c: np.ndarray, anchor: float
) -> dict[str, np.ndarray]:
    n = len(c)
    lvl = anchor + np.round((c - anchor) / GRID) * GRID  # nearest level to each close
    inside = np.abs(c - lvl) < BAND
    green, red = c > o, c < o
    out: dict[str, np.ndarray] = {}

    for need in (5, 10, 15):
        sig = np.zeros(n, int)
        run_lvl, run = np.nan, 0
        for i in range(2, n):
            if inside[i]:
                run = run + 1 if lvl[i] == run_lvl else 1
                run_lvl = lvl[i]
                continue
            if run >= need and abs(c[i] - run_lvl) >= BAND:  # left the band it sat in
                sig[i] = 1 if c[i] > run_lvl else -1
            run, run_lvl = 0, np.nan
        out[f"band_break{need}"] = sig

    fade = np.zeros(n, int)
    fade[(h >= lvl + BAND) & (c <= lvl + BAND - 3) & (c > lvl) & red] = -1
    fade[(lo <= lvl - BAND) & (c >= lvl - BAND + 3) & (c < lvl) & green] = 1
    fade[:2] = 0
    out["edge_fade"] = fade

    bounce = np.zeros(n, int)
    bounce[(lo <= lvl + 2) & (lo >= lvl - 5) & (c >= lvl + 5) & green] = 1
    bounce[(h >= lvl - 2) & (h <= lvl + 5) & (c <= lvl - 5) & red] = -1
    bounce[:2] = 0
    out["line_bounce"] = bounce
    return out


def load(path: str) -> list[Day]:
    b = pd.read_parquet(path)
    days = []
    for d, g in b.groupby(pd.DatetimeIndex(b.index).normalize()):
        if len(g) < 60:
            continue
        idx = pd.DatetimeIndex(g.index)
        t = (idx.hour * 60 + idx.minute).to_numpy()
        o, h, lo, c = (g[k].to_numpy(float) for k in ("open", "high", "low", "close"))
        sig = {"orb_late": _signals(g, t)["orb"]}
        op = S.opening_anchor(g.iloc[0], g.iloc[1])
        zs = _zone_signals(o, h, lo, c, op[1]) if op else {}
        for k in ("band_break5", "band_break10", "band_break15", "edge_fade", "line_bounce"):
            sig[k] = zs.get(k, np.zeros(len(g), int))
        days.append(Day(t, h, lo, c, d.year, sig, _grid_sides(g)))
    return days


def main() -> None:
    days = load(sys.argv[1])
    sessions = len(days)
    print(f"{sessions} sessions\n")
    rows = []
    entries = ("band_break5", "band_break10", "band_break15", "edge_fade", "line_bounce", "orb_late")
    for kind, (tp, sl), watch, max_n, cutoff, guard in itertools.product(
        entries,
        ((15, 15), (15, 10), (20, 10)),
        (15, 60),
        (0, 3),
        (15 * 60 + 15, 13 * 60),
        ("flat", "none"),
    ):
        tr = simulate(days, kind, tp, sl, watch, max_n, cutoff, guard)
        rows.append(
            {
                "entry": kind,
                "tp/sl": f"{tp}/{sl}",
                "from": "09:30" if watch == 15 else "10:15",
                "max/day": max_n,
                "cutoff": f"{cutoff // 60}:{cutoff % 60:02d}",
                "guard": guard,
                **metrics(tr, sessions, 1.0),
            }
        )
    df = pd.DataFrame(rows).sort_values("per_trade", ascending=False)
    df.to_csv(sys.argv[2] if len(sys.argv) > 2 else "scalp_zone_leaderboard.csv", index=False)
    pd.set_option("display.width", 230)
    pd.set_option("display.max_columns", 30)
    print("== best 4 per entry (1 pt cost) ==")
    print(df.groupby("entry").head(4).to_string(index=False))
    print("\n== full day (09:30-15:15), ±15, no daily limit, guard flat ==")
    full = (df["tp/sl"] == "15/15") & (df["from"] == "09:30") & (df["max/day"] == 0) & (df.cutoff == "15:15")
    print(df[full & (df.guard == "flat")].to_string(index=False))


if __name__ == "__main__":
    main()
