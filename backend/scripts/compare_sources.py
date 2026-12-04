"""Compare the NIFTY 50 candles of every data source on the days they share.

Sources (whichever exist):
  yahoo        the 1-minute history (data/nifty_1m_*.parquet)
  tradingview  1-minute candles sent from TradingView (data/tradingview/nifty_1m.csv)
  investing    5-minute candles sent from Investing.com (data/investing/nifty_5m_*.csv)

Every source is rolled up to 5-minute candles counted from 09:15 (the finest timeframe all share), then each
pair is compared candle by candle: how often open / high / low / close agree within 0.05 points, the typical
and largest gaps, and candles only one side has. It also runs the Working Strategy (defaults) on each
source's 5-minute candles and shows the day's trades, so you can see whether a difference changes a trade.

    uv run python -m scripts.compare_sources            # every shared day
    uv run python -m scripts.compare_sources 2026-12-03 # one day
"""

import sys
from itertools import combinations
from pathlib import Path

import pandas as pd

from app.core.config import get_settings
from app.ml.data import OHLC
from app.ml.working import Params, run, setup
from app.services.candles import resample
from app.services.investing import SentBars
from app.services.tradingview import load_tv

SAME = 0.05


def sources(data_dir: Path) -> dict[str, pd.DataFrame]:
    out: dict[str, pd.DataFrame] = {}
    files = sorted(data_dir.glob("nifty_1m_*.parquet"))
    if files:
        out["yahoo"] = resample(pd.concat(pd.read_parquet(f) for f in files)[OHLC], "5m")
    tv = load_tv(data_dir)
    if not tv.empty:
        out["tradingview"] = resample(tv[OHLC], "5m")
    inv = SentBars(data_dir).bars
    if not inv.empty:
        out["investing"] = inv[OHLC]
    return out


def day_of(df: pd.DataFrame) -> pd.Index:
    return pd.DatetimeIndex(df.index).normalize()


def compare(a: pd.DataFrame, b: pd.DataFrame) -> dict[str, str]:
    j = a.add_suffix("_a").join(b.add_suffix("_b"), how="outer")
    both = j.dropna()
    only_a, only_b = j["open_b"].isna().sum(), j["open_a"].isna().sum()
    row = {"candles": f"{len(both)} shared, {only_a} only in the 1st, {only_b} only in the 2nd"}
    for c in OHLC:
        d = (both[f"{c}_a"] - both[f"{c}_b"]).abs()
        if d.empty:
            continue
        row[c] = f"{(d <= SAME).mean() * 100:5.1f}% same, median {d.median():5.2f}, max {d.max():6.2f}"
    return row


def trades(df: pd.DataFrame) -> str:
    s = setup(df)
    if s is None or s.anchor is None:
        return "no starting line"
    done, _ = run(df, s.anchor, Params())
    pts = sum(t.points for t in done)
    sides = " ".join(
        f"{t.side.value[0].upper()}{t.entry_time:%H:%M}{'+' if t.points >= 0 else ''}{t.points:.0f}"
        for t in done
    )
    return f"start {s.anchor:,.2f} · {len(done)} trades · {pts:+.2f} pts · {sides}"


def main() -> None:
    data_dir = get_settings().data_dir
    src = sources(data_dir)
    only = pd.Timestamp(sys.argv[1]) if len(sys.argv) > 1 else None
    print("Sources:", ", ".join(f"{k} ({len(set(day_of(v)))} days)" for k, v in src.items()) or "none")
    if len(src) < 2:
        print("Need at least two sources. Send a day from TradingView or Investing.com with the extension.")
        return
    for (na, a), (nb, b) in combinations(src.items(), 2):
        shared = sorted(set(day_of(a)) & set(day_of(b)))
        if only is not None:
            shared = [d for d in shared if d == only]
        print(f"\n=== {na} vs {nb}: {len(shared)} shared day(s)")
        for d in shared:
            da, db = a[day_of(a) == d], b[day_of(b) == d]
            print(f"\n{d.date()}")
            for k, v in compare(da, db).items():
                print(f"  {k:8s} {v}")
            print(f"  strategy {na:11s} {trades(da)}")
            print(f"  strategy {nb:11s} {trades(db)}")


if __name__ == "__main__":
    main()
