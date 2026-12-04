"""Facts about the history for the chart's Insights panel: where price stands, how it usually moves.

Everything is computed from day candles (built from the intraday history) plus, for the intraday
profile, the 1-minute (or 5-minute) bars themselves. Percentages are plain numbers (1.5 = 1.5%).
"""

from datetime import date
from typing import Any

import numpy as np
import pandas as pd

WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"]
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
SLOT = 30  # minutes per bucket of the intraday profile


def _r(x: float | None, n: int = 2) -> float | None:
    if x is None or not np.isfinite(x):
        return None
    return round(float(x), n)


def pivots(h: float, lo: float, c: float) -> dict[str, dict[str, float | None]]:
    """Classic, Fibonacci and Camarilla pivot levels from one day's high, low and close."""
    p = (h + lo + c) / 3
    rng = h - lo
    return {
        "classic": {
            "R3": _r(h + 2 * (p - lo)),
            "R2": _r(p + rng),
            "R1": _r(2 * p - lo),
            "P": _r(p),
            "S1": _r(2 * p - h),
            "S2": _r(p - rng),
            "S3": _r(lo - 2 * (h - p)),
        },
        "fibonacci": {
            "R3": _r(p + rng),
            "R2": _r(p + 0.618 * rng),
            "R1": _r(p + 0.382 * rng),
            "P": _r(p),
            "S1": _r(p - 0.382 * rng),
            "S2": _r(p - 0.618 * rng),
            "S3": _r(p - rng),
        },
        "camarilla": {
            "R4": _r(c + rng * 1.1 / 2),
            "R3": _r(c + rng * 1.1 / 4),
            "R2": _r(c + rng * 1.1 / 6),
            "R1": _r(c + rng * 1.1 / 12),
            "S1": _r(c - rng * 1.1 / 12),
            "S2": _r(c - rng * 1.1 / 6),
            "S3": _r(c - rng * 1.1 / 4),
            "S4": _r(c - rng * 1.1 / 2),
        },
    }


def _ret(close: pd.Series, since: pd.Timestamp) -> float | None:
    before = close[close.index <= since]
    if before.empty:
        return None
    return _r((close.iloc[-1] / before.iloc[-1] - 1) * 100)


def insights(daily: pd.DataFrame, intraday: pd.DataFrame, upto: date | None = None) -> dict[str, Any]:
    """`daily`: day candles (open/high/low/close, indexed by day); `intraday`: the bars they came from."""
    if upto is not None:
        daily = daily[daily.index <= pd.Timestamp(upto)]
        intraday = intraday[intraday.index < pd.Timestamp(upto) + pd.Timedelta(days=1)]
    if len(daily) < 2:
        return {"ok": False, "message": "Not enough days of data for insights yet."}

    d = daily[["open", "high", "low", "close"]].astype(float)
    idx = pd.DatetimeIndex(d.index)
    close = d["close"]
    last, prev = d.iloc[-1], d.iloc[-2]
    last_day = idx[-1]
    chg = close.iloc[-1] - close.iloc[-2]

    # ---- where price stands
    year = d[idx > last_day - pd.Timedelta(days=365)]
    hi52, lo52 = float(year["high"].max()), float(year["low"].min())
    ath_i = int(np.argmax(d["high"].to_numpy()))
    perf = {
        "1W": _ret(close, last_day - pd.Timedelta(days=7)),
        "1M": _ret(close, last_day - pd.DateOffset(months=1)),
        "3M": _ret(close, last_day - pd.DateOffset(months=3)),
        "6M": _ret(close, last_day - pd.DateOffset(months=6)),
        "YTD": _ret(close, pd.Timestamp(last_day.year - 1, 12, 31)),
        "1Y": _ret(close, last_day - pd.DateOffset(years=1)),
        "3Y": _ret(close, last_day - pd.DateOffset(years=3)),
        "5Y": _ret(close, last_day - pd.DateOffset(years=5)),
    }

    # ---- volatility
    pc = close.shift(1)
    tr = pd.concat([d["high"] - d["low"], (d["high"] - pc).abs(), (d["low"] - pc).abs()], axis=1).max(axis=1)
    atr14 = float(tr.tail(14).mean())
    rets = close.pct_change() * 100
    vol20 = float(rets.tail(20).std() * np.sqrt(252))
    rng20 = float((d["high"] - d["low"]).tail(20).mean())

    # ---- gaps (open vs the previous close), over the last year
    gap = d["open"] - pc
    y = d.index > last_day - pd.Timedelta(days=365)
    g = gap[y].dropna()
    gd = d[y].loc[g.index]
    pcy = pc[y].loc[g.index]
    up_gaps = g > 0
    filled = np.where(up_gaps, gd["low"] <= pcy, gd["high"] >= pcy)
    sizable = g.abs() >= 0.001 * pcy  # gaps of 0.1% or more
    gaps = {
        "last": _r(float(gap.iloc[-1])),
        "last_pct": _r(float(gap.iloc[-1] / pc.iloc[-1] * 100)),
        "avg_abs": _r(float(g.abs().mean())) if len(g) else None,
        "up_share": _r(float(up_gaps.mean() * 100), 1) if len(g) else None,
        "fill_rate": _r(float(filled[sizable.to_numpy()].mean() * 100), 1) if sizable.any() else None,
        "days": len(g),
    }

    # ---- streak of up / down closes
    sign = np.sign(close.diff().dropna().to_numpy())
    streak = 0
    for s in sign[::-1]:
        if s == 0 or (streak and np.sign(streak) != s):
            break
        streak += int(s)

    # ---- seasonality
    five = d[idx > last_day - pd.DateOffset(years=5)]
    five_ret = rets.loc[five.index].dropna()
    wk = pd.DatetimeIndex(five_ret.index).day_of_week
    by_weekday = [
        {
            "label": WEEKDAYS[i],
            "avg": _r(float(five_ret[wk == i].mean()), 3) if (wk == i).any() else None,
            "up": _r(float((five_ret[wk == i] > 0).mean() * 100), 1) if (wk == i).any() else None,
            "days": int((wk == i).sum()),
        }
        for i in range(5)
    ]
    monthly = close.groupby([idx.year, idx.month]).last()
    mret = (monthly.pct_change() * 100).dropna()
    by_month = []
    for m in range(1, 13):
        x = mret[mret.index.get_level_values(1) == m]
        by_month.append(
            {
                "label": MONTHS[m - 1],
                "avg": _r(float(x.mean()), 2) if len(x) else None,
                "up": _r(float((x > 0).mean() * 100), 1) if len(x) else None,
                "years": len(x),
            }
        )

    # ---- intraday profile: when the day's high and low are made, and how much each half hour moves
    profile: list[dict[str, Any]] = []
    opening: dict[str, Any] = {}
    if not intraday.empty:
        it = intraday[intraday.index >= last_day - pd.Timedelta(days=365)][["open", "high", "low", "close"]]
        ti = pd.DatetimeIndex(it.index)
        day = ti.normalize()
        mins = (ti - day).total_seconds() // 60 - (9 * 60 + 15)
        slot = (mins // SLOT).astype(int)
        it = it.assign(_day=day, _slot=slot)
        g_day = it.groupby("_day")
        hi_slot = it.loc[g_day["high"].idxmax(), "_slot"].value_counts()
        lo_slot = it.loc[g_day["low"].idxmin(), "_slot"].value_counts()
        ndays = it["_day"].nunique()
        per = it.groupby(["_day", "_slot"]).agg(high=("high", "max"), low=("low", "min"))
        move = (per["high"] - per["low"]).groupby(level=1).mean()
        for s in sorted(set(slot)):
            if s < 0 or s > 12:
                continue
            start = 9 * 60 + 15 + s * SLOT
            profile.append(
                {
                    "label": f"{start // 60:02d}:{start % 60:02d}",
                    "high": _r(float(hi_slot.get(s, 0) / ndays * 100), 1),
                    "low": _r(float(lo_slot.get(s, 0) / ndays * 100), 1),
                    "range": _r(float(move.get(s, np.nan)), 1),
                }
            )
        first15 = it[mins < 15].groupby("_day").agg(high=("high", "max"), low=("low", "min"))
        daily_rng = g_day["high"].max() - g_day["low"].min()
        or15 = first15["high"] - first15["low"]
        opening = {
            "range15": _r(float(or15.mean()), 1),
            "share_of_day": _r(float((or15 / daily_rng.loc[first15.index]).mean() * 100), 1),
            "days": int(ndays),
        }

    green = (d["close"] > d["open"]).tail(250)
    return {
        "ok": True,
        "day": last_day.date().isoformat(),
        "last": {
            "open": _r(last["open"]),
            "high": _r(last["high"]),
            "low": _r(last["low"]),
            "close": _r(last["close"]),
            "change": _r(chg),
            "change_pct": _r(chg / close.iloc[-2] * 100),
        },
        "prev": {
            "date": idx[-2].date().isoformat(),
            "open": _r(prev["open"]),
            "high": _r(prev["high"]),
            "low": _r(prev["low"]),
            "close": _r(prev["close"]),
        },
        "pivots_next": pivots(float(last["high"]), float(last["low"]), float(last["close"])),
        "pivots_today": pivots(float(prev["high"]), float(prev["low"]), float(prev["close"])),
        "performance": perf,
        "range52": {
            "high": _r(hi52),
            "low": _r(lo52),
            "position": _r((close.iloc[-1] - lo52) / (hi52 - lo52) * 100, 1) if hi52 > lo52 else None,
        },
        "all_time": {"high": _r(float(d["high"].iloc[ath_i])), "date": idx[ath_i].date().isoformat()},
        "volatility": {
            "atr14": _r(atr14),
            "atr14_pct": _r(atr14 / close.iloc[-1] * 100),
            "range20": _r(rng20),
            "annualized20": _r(vol20),
        },
        "gaps": gaps,
        "streak": streak,
        "green_share": _r(float(green.mean() * 100), 1),
        "by_weekday": by_weekday,
        "by_month": by_month,
        "profile": profile,
        "opening": opening,
        "days": len(d),
    }
