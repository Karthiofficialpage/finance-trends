"""Scalp lab, part 3: buy support and sell resistance at the grid's ±15 lines.

Usage: PYTHONPATH=. uv run python scripts/scalp_sr_lab.py data/<file>.parquet [OUT.csv]

The lines are the edges of the grid's ±15 zones (level ± 15, from the opening-combo starting line);
`--levels` style variants also use the 50-pt level lines themselves.

Support (BUY) at candle j: a green candle closes back above a line X, at most `max_in` pts above it,
after this candle's or the previous candle's low went through X by up to `pierce` pts (or came within
2 pts of it). Resistance (SELL) is the mirror: a red close back below X after a high went up to
`pierce` pts through it. `pierce` is the "dynamic" part: how far a wick may go through the line and
still count as the line holding.

Exits: take-profit `tp` pts from the entry (a limit order); stop either a fixed `sl` pts, or
"wick": 2 pts beyond the wick that tested the line (at least 5, at most 20 pts from the entry).
A candle touching both counts as a stop. One scalp at a time; the grid guard as in `scalp_lab.py`.
"""

import itertools
import sys
from dataclasses import dataclass

import numpy as np
import pandas as pd

import app.ml.strategy as S  # noqa: N812
from scripts.scalp_lab import _grid_sides

GRID, BAND = S.GRID, S.TRIGGER


@dataclass
class Day:
    times: pd.DatetimeIndex
    t: np.ndarray
    o: np.ndarray
    h: np.ndarray
    lo: np.ndarray
    c: np.ndarray
    anchor: float | None
    year: int
    grid: np.ndarray


def load(path: str) -> list[Day]:
    b = pd.read_parquet(path)
    days = []
    for d, g in b.groupby(pd.DatetimeIndex(b.index).normalize()):
        if len(g) < 60:
            continue
        idx = pd.DatetimeIndex(g.index)
        op = S.opening_anchor(g.iloc[0], g.iloc[1])
        days.append(
            Day(
                idx,
                (idx.hour * 60 + idx.minute).to_numpy(),
                *(g[k].to_numpy(float) for k in ("open", "high", "low", "close")),
                op[1] if op else None,
                d.year,
                _grid_sides(g),
            )
        )
    return days


def signals(d: Day, pierce: float, max_in: float, with_levels: bool) -> list[tuple[int, int, float, float]]:
    """(candle, +1 BUY / -1 SELL, line, wick extreme) in time order."""
    if d.anchor is None:
        return []
    a, o, h, lo, c = d.anchor, d.o, d.h, d.lo, d.c
    offs = (-BAND, 0.0, BAND) if with_levels else (-BAND, BAND)
    out = []
    for j in range(3, len(c)):
        k = round((c[j] - a) / GRID)
        lines = [a + kk * GRID + off for kk in (k - 1, k, k + 1) for off in offs]
        if c[j] > o[j]:  # support: close back above a line the low went through
            low = min(lo[j], lo[j - 1])
            best = [x for x in lines if 0 < c[j] - x <= max_in and x - pierce <= low <= x + 2]
            if best:
                x = max(best)
                out.append((j, 1, x, low))
        elif c[j] < o[j]:  # resistance: close back below a line the high went through
            high = max(h[j], h[j - 1])
            best = [x for x in lines if 0 < x - c[j] <= max_in and x - 2 <= high <= x + pierce]
            if best:
                x = min(best)
                out.append((j, -1, x, high))
    return out


def simulate(
    days: list[Day],
    pierce: float,
    max_in: float,
    levels: bool,
    tp: float,
    stop: str,
    start: int,
    cutoff: int,
    guard: str,
    max_n: int,
) -> np.ndarray:
    rows = []
    for di, d in enumerate(days):
        busy, n = -1, 0
        for j, side, _x, wick in signals(d, pierce, max_in, levels):
            if j <= busy or d.t[j] < d.t[0] + start or d.t[j] >= cutoff or (max_n and n >= max_n):
                continue
            if guard == "flat" and d.grid[j]:
                continue
            e = d.c[j]
            if stop == "wick":
                dist = min(20.0, max(5.0, (e - wick + 2) if side == 1 else (wick + 2 - e)))
            else:
                dist = float(stop)
            h, lo = d.h[j + 1 :], d.lo[j + 1 :]
            win, loss = (h >= e + tp, lo <= e - dist) if side == 1 else (lo <= e - tp, h >= e + dist)
            hit = win | loss
            if hit.any():
                k = int(hit.argmax())
                pts, oc = (-dist, 1) if loss[k] else (tp, 0)
                busy = j + 1 + k
            else:
                pts, oc = round(float((d.c[-1] - e) * side), 2), 2
                busy = len(d.c)
            rows.append((di, d.year, pts, oc))
            n += 1
    return np.array(rows, float).reshape(-1, 4)


def metrics(tr: np.ndarray, sessions: int, cost: float) -> dict[str, object]:
    if not len(tr):
        return {"trades": 0}
    p = tr[:, 2] - cost
    eq = np.cumsum(p)
    by_year = pd.Series(p).groupby(tr[:, 1].astype(int)).sum()
    by_day = pd.Series(p).groupby(tr[:, 0].astype(int)).sum()
    recent = p[tr[:, 1] >= 2023]
    return {
        "trades": len(p),
        "per_day": round(len(p) / sessions, 2),
        "win%": round(100 * float((tr[:, 3] == 0).mean()), 1),
        "avg_loss": round(float(tr[tr[:, 3] == 1, 2].mean()), 1) if (tr[:, 3] == 1).any() else 0.0,
        "pts": round(float(p.sum())),
        "per_trade": round(float(p.mean()), 2),
        "since23": round(float(recent.mean()), 2) if len(recent) else None,
        "green_days%": round(100 * float((by_day > 0).mean()), 1),
        "yrs_up": f"{int((by_year > 0).sum())}/{len(by_year)}",
        "max_dd": round(float((np.maximum.accumulate(eq) - eq).max())),
    }


def main() -> None:
    days = load(sys.argv[1])
    sessions = len(days)

    # the user's examples on 2 Dec 2026
    ex = next(d for d in days if d.times[0].date().isoformat() == "2026-12-02")
    print("2026-12-02 signals (pierce 10, close within 10 of the line):")
    for j, side, x, wick in signals(ex, 10, 10, False):
        if "11:55" <= ex.times[j].strftime("%H:%M") <= "14:40":
            print(
                f"  {ex.times[j]:%H:%M} {'BUY ' if side == 1 else 'SELL'} {ex.c[j]:.2f}",
                f"line {x:.2f} wick {wick:.2f}",
            )
    print()

    rows = []
    for pierce, max_in, levels, (tp, stop), start, cutoff, guard, max_n in itertools.product(
        (5, 10, 15),
        (5, 10),
        (False, True),
        ((15, "15"), (15, "10"), (15, "wick"), (20, "wick")),
        (15, 60),
        (15 * 60 + 15,),
        ("flat", "none"),
        (0, 3),
    ):
        tr = simulate(days, pierce, max_in, levels, tp, stop, start, cutoff, guard, max_n)
        rows.append(
            {
                "pierce": pierce,
                "close_in": max_in,
                "lines": "±15+level" if levels else "±15",
                "tp/stop": f"{tp}/{stop}",
                "from": "09:30" if start == 15 else "10:15",
                "guard": guard,
                "max/day": max_n,
                **metrics(tr, sessions, 1.0),
            }
        )
    df = pd.DataFrame(rows).sort_values("per_trade", ascending=False)
    df.to_csv(sys.argv[2] if len(sys.argv) > 2 else "scalp_sr_leaderboard.csv", index=False)
    pd.set_option("display.width", 240)
    pd.set_option("display.max_columns", 30)
    print("== top 15 (1 pt cost) ==")
    print(df.head(15).to_string(index=False))
    print("\n== plain: ±15 lines, ±15 bracket, all day from 09:30, guard flat, no limit ==")
    plain = (
        (df.lines == "±15")
        & (df["tp/stop"] == "15/15")
        & (df["from"] == "09:30")
        & (df.guard == "flat")
        & (df["max/day"] == 0)
    )
    print(df[plain].to_string(index=False))


if __name__ == "__main__":
    main()
