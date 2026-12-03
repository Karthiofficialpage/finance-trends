"""Scalp lab: a stand-alone scalping strategy with a fixed ±15-point bracket, separate from the grid.

Usage: PYTHONPATH=. uv run python scripts/scalp_lab.py data/<file>.parquet [OUT.csv]

The scalp entries below use none of the grid (no starting line, no 50-pt levels, no E1 trigger).
They run on their own book: one scalp at a time, alongside whatever the grid strategy is doing.

Exits: every scalp fills at the signal candle's close. From the next candle on it exits at the first
touch of entry ± TP (limit) or entry ∓ SL (stop). A candle touching both counts as a loss. Still
open at the last candle: closed there. Costs are subtracted per trade when scored.

Entries:
  ema_pull   trend pullback: EMA20 above EMA50 and the close above EMA50; the candle dips to EMA20
             (low at or under it) and closes green above it -> UP. Mirror for DOWN.
  orb        opening-range breakout: range of 09:15-09:29; the first close above its high -> UP,
             the first close below its low -> DOWN (once per side per day).
  ema_cross  EMA9 crosses EMA21 on this candle, and the close is beyond both -> that direction.
  burst      momentum burst: close above the highest high of the prior 10 candles with EMA20 above
             EMA50 -> UP (mirror DOWN), and the candle's body is at least 60% of its range.
  rsi_fade   mean reversion: RSI(7) under 20 and a green candle -> UP; over 80 and red -> DOWN.

Guard against the grid strategy (so the two never bet against each other):
  none   the scalp ignores the grid trade
  same   while a grid trade is open, only scalps in its direction
  flat   no scalps while a grid trade is open
The grid trades are the lab's recommended preset "Trend + FVG, one a day".
"""

import itertools
import sys
from dataclasses import dataclass

import numpy as np
import pandas as pd

import app.ml.strategy as S  # noqa: N812

ENTRIES = ("ema_pull", "orb", "ema_cross", "burst", "rsi_fade")
GRID_PRESET = dict(watch=90, fvg=True, trend=True, entry_min=17.0, entry_max=25.0, max_trades=1)


@dataclass
class Day:
    t: np.ndarray  # minute of day
    h: np.ndarray
    lo: np.ndarray
    c: np.ndarray
    year: int
    sig: dict[str, np.ndarray]  # entry -> +1 / -1 / 0 per candle
    grid: np.ndarray  # grid strategy's open side per candle (+1 / -1 / 0)


def _rsi(c: pd.Series, n: int) -> pd.Series:
    d = c.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False).mean()
    return 100 - 100 / (1 + up / dn.replace(0, np.nan))


def _signals(g: pd.DataFrame, t: np.ndarray) -> dict[str, np.ndarray]:
    o, h, lo, c = (g[k] for k in ("open", "high", "low", "close"))
    e9, e20, e21, e50 = (c.ewm(span=s, adjust=False).mean() for s in (9, 20, 21, 50))
    green, red = (c > o).to_numpy(), (c < o).to_numpy()
    up_tr, dn_tr = ((e20 > e50) & (c > e50)).to_numpy(), ((e20 < e50) & (c < e50)).to_numpy()
    out: dict[str, np.ndarray] = {}

    pull = np.zeros(len(g), int)
    pull[up_tr & (lo <= e20).to_numpy() & (c > e20).to_numpy() & green] = 1
    pull[dn_tr & (h >= e20).to_numpy() & (c < e20).to_numpy() & red] = -1
    out["ema_pull"] = pull

    orb = np.zeros(len(g), int)
    first = t < t[0] + 15
    if first.any() and (~first).any():
        rh, rl = h[first].max(), lo[first].min()
        cc = c.to_numpy()
        after = np.where(~first)[0]
        ups = after[cc[after] > rh]
        dns = after[cc[after] < rl]
        if len(ups):
            orb[ups[0]] = 1
        if len(dns):
            orb[dns[0]] = -1
    out["orb"] = orb

    diff = (e9 - e21).to_numpy()
    prev = np.r_[0.0, diff[:-1]]
    cross = np.zeros(len(g), int)
    cc = c.to_numpy()
    cross[(prev <= 0) & (diff > 0) & (cc > np.maximum(e9, e21).to_numpy())] = 1
    cross[(prev >= 0) & (diff < 0) & (cc < np.minimum(e9, e21).to_numpy())] = -1
    cross[:21] = 0  # EMAs settle
    out["ema_cross"] = cross

    hh = h.shift(1).rolling(10).max().to_numpy()
    ll = lo.shift(1).rolling(10).min().to_numpy()
    rng = (h - lo).to_numpy()
    body = (c - o).abs().to_numpy() >= 0.6 * np.where(rng > 0, rng, np.inf)
    burst = np.zeros(len(g), int)
    burst[(cc > hh) & up_tr & green & body] = 1
    burst[(cc < ll) & dn_tr & red & body] = -1
    out["burst"] = burst

    r = _rsi(c, 7).to_numpy()
    fade = np.zeros(len(g), int)
    fade[(r < 20) & green] = 1
    fade[(r > 80) & red] = -1
    fade[:8] = 0
    out["rsi_fade"] = fade
    return out


def _grid_sides(g: pd.DataFrame) -> np.ndarray:
    """+1/-1 on candles where the grid strategy holds a trade (from its entry candle to its exit)."""
    side = np.zeros(len(g), int)
    res = S.run_day(g, S.RULESETS["v1"], True, S.TARGET_TOLERANCE, **GRID_PRESET)  # type: ignore[arg-type]
    if res is None:
        return side
    idx = pd.DatetimeIndex(g.index)
    for tr in res.trades:
        a, b = idx.get_loc(tr.entry_time), idx.get_loc(tr.exit_time)
        side[a : b + 1] = 1 if tr.side is S.Side.UP else -1
    return side


def load(path: str) -> list[Day]:
    b = pd.read_parquet(path)
    days = []
    for d, g in b.groupby(pd.DatetimeIndex(b.index).normalize()):
        if len(g) < 60:
            continue
        idx = pd.DatetimeIndex(g.index)
        t = (idx.hour * 60 + idx.minute).to_numpy()
        days.append(
            Day(
                t,
                g["high"].to_numpy(float),
                g["low"].to_numpy(float),
                g["close"].to_numpy(float),
                d.year,
                _signals(g, t),
                _grid_sides(g),
            )
        )
    return days


def simulate(
    days: list[Day], kind: str, tp: float, sl: float, watch: int, max_n: int, cutoff: int, guard: str
) -> np.ndarray:
    """-> rows (day index, year, points, outcome 0 tp / 1 sl / 2 eod)."""
    rows = []
    for di, d in enumerate(days):
        sig = d.sig[kind]
        busy, n = -1, 0
        start = d.t[0] + watch
        for i in np.flatnonzero(sig):
            side = sig[i]
            if i <= busy or d.t[i] < start or d.t[i] >= cutoff or (max_n and n >= max_n):
                continue
            if guard == "flat" and d.grid[i]:
                continue
            if guard == "same" and d.grid[i] and d.grid[i] != side:
                continue
            e = d.c[i]
            h, lo = d.h[i + 1 :], d.lo[i + 1 :]
            win, loss = (h >= e + tp, lo <= e - sl) if side == 1 else (lo <= e - tp, h >= e + sl)
            hit = win | loss
            if hit.any():
                j = int(hit.argmax())
                pts, oc = (-sl, 1) if loss[j] else (tp, 0)
                busy = i + 1 + j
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
    print(f"{sessions} sessions, {days[0].year}-{days[-1].year}\n")
    rows = []
    for kind, (tp, sl), watch, max_n, cutoff, guard in itertools.product(
        ENTRIES,
        ((15, 15), (15, 10), (20, 10)),
        (0, 15, 60),
        (0, 1, 3),
        (15 * 60 + 30, 14 * 60 + 30),
        ("none", "same", "flat"),
    ):
        tr = simulate(days, kind, tp, sl, watch, max_n, cutoff, guard)
        rows.append(
            {
                "entry": kind,
                "tp/sl": f"{tp}/{sl}",
                "watch": watch,
                "max/day": max_n,
                "cutoff": f"{cutoff // 60}:{cutoff % 60:02d}",
                "guard": guard,
                **metrics(tr, sessions, 1.0),
            }
        )
    df = pd.DataFrame(rows).sort_values("per_trade", ascending=False)
    df.to_csv(sys.argv[2] if len(sys.argv) > 2 else "scalp_leaderboard.csv", index=False)
    pd.set_option("display.width", 220)
    pd.set_option("display.max_columns", 30)
    print("== best 4 per entry, 1 pt cost per trade ==")
    print(df.groupby("entry").head(4).to_string(index=False))
    print("\n== plain 15/15, no filters, no guard ==")
    plain = (df["tp/sl"] == "15/15") & (df.watch == 0) & (df["max/day"] == 0) & (df.cutoff == "15:30")
    print(df[plain & (df.guard == "none")].to_string(index=False))


if __name__ == "__main__":
    main()
