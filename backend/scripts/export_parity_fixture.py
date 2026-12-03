"""Write candles + Python strategy results as JSON, for the Chrome extension's parity test.

The extension (extension/src/core) is a TypeScript port of app.ml.strategy / app.ml.zones.
Its test runs the port on the same candles and must reproduce these results exactly.

Usage (from backend/):
  uv run python -m scripts.export_parity_fixture                 # synthetic days -> committed fixture
  uv run python -m scripts.export_parity_fixture --real 400      # + 400 random real days (git-ignored)
"""

import argparse
import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from app.ml.strategy import RULESETS, DayResult, run_day
from app.services.bar_store import BarStore

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "extension" / "tests" / "fixtures"
DATA = ROOT / "backend" / "data"
NONE: tuple[bool, float | None, float | None, int, str, bool] = (False, None, None, 0, "off", False)  # E7-E11
# E7-X8 before the X9-X11 switches: E10 follow, or everything off
X9 = (False, None, None, 0, "follow", False, False, False, False)
X9OFF = (False, None, None, 0, "off", False, False, False, False)
IST = 19800  # bar times are IST wall clock; the extension works in Unix seconds (UTC)


def epoch(t: pd.Timestamp) -> int:
    return int(t.timestamp()) - IST


def synthetic_day(rng: np.random.Generator, day: pd.Timestamp) -> pd.DataFrame:
    """375 one-minute candles: a random walk with mean-reverting swings, so levels get crossed,
    rejected and retested (exercises E1-E3, X1-X4 and the R1-R5 zones)."""
    n = 375
    price = 20000 + rng.uniform(-500, 500)
    pivot = price
    rows = []
    for _ in range(n):
        drift = (pivot - price) * rng.uniform(0.0, 0.08)
        if rng.random() < 0.03:
            pivot = price + rng.normal(0, 60)
        o = price
        c = o + drift + rng.normal(0, 7)
        hi = max(o, c) + abs(rng.normal(0, 4))
        lo = min(o, c) - abs(rng.normal(0, 4))
        if rng.random() < 0.04:  # a doji now and then
            c = o
        rows.append([o, hi, lo, c])
        price = c
    a = np.round(np.array(rows) / 0.05) * 0.05
    a = np.round(a, 2)
    a[:, 1] = np.maximum(a[:, 1], a[:, [0, 3]].max(axis=1))
    a[:, 2] = np.minimum(a[:, 2], a[:, [0, 3]].min(axis=1))
    idx = pd.date_range(day + pd.Timedelta(hours=9, minutes=15), periods=n, freq="1min")
    return pd.DataFrame(a, index=idx, columns=["open", "high", "low", "close"])


def result_json(r: DayResult | None) -> dict[str, Any] | None:
    if r is None:
        return None
    return {
        "combo": [c.value for c in r.combo],
        "anchor": r.anchor,
        "anchorSource": r.anchor_source,
        "trades": [
            {
                "side": t.side.value,
                "level": t.level,
                "target": t.target,
                "entryTime": epoch(t.entry_time),
                "entryPrice": t.entry_price,
                "exitTime": epoch(t.exit_time),
                "exitPrice": t.exit_price,
                "outcome": t.outcome.value,
                "rule": t.rule,
                **({"exitRule": t.exit_rule} if t.exit_rule else {}),
                "takeProfit": t.take_profit,
            }
            for t in r.trades
        ],
        "skipped": [
            {
                "side": s.side.value,
                "level": s.level,
                "time": epoch(s.time),
                "price": s.price,
                "rule": s.rule,
                "reason": s.reason,
            }
            for s in r.skipped
        ],
        "zones": [
            {
                "kind": z.kind.value,
                "top": z.top,
                "bottom": z.bottom,
                "start": epoch(z.start),
                "end": epoch(z.end),
                "endReason": z.end_reason.value,
                "occurrences": [{"time": epoch(o.time), "price": o.price, "n": o.n} for o in z.occurrences],
            }
            for z in r.zones
        ],
    }


def day_json(label: str, bars: pd.DataFrame) -> dict[str, Any]:
    return {
        "day": label,
        "bars": [
            [epoch(t), o, h, lo, c] for t, o, h, lo, c in bars[["open", "high", "low", "close"]].itertuples()
        ],
        # "v1" = X5 near-miss rule on (default 2 pts), "v1/exact" = X5 off, "v1/near5" = X5 at 5 pts,
        # "v1/watch30" = E4 opening watch of 30 min (the others run without it),
        # "v1/fvg" = E5 fair value gap entry filter on, "v1/failwait" = E6 wait after a failure on,
        # "v1/trend" = E7 trend with the day, "v1/window" = E8 entry window 17-25, "v1/max2" = E9 daily
        # limit of 2, "v1/same" / "v1/follow" = E10 next-candle confirmation, "v1/follow30max2" = E10
        # follow with E4 30 min, E6 and E9 2, "v1/rearm" = E11, "v1/rearmfollow" = E11 + E10 follow + E4 30,
        # "v1/windowsame" = E8 17-25 + E10 same, "v1/quick" = X6 quick exit, "v1/quickfollow" = X6 +
        # E10 follow + E6, "v1/close25" = X7 close in range at X5 25, "v1/close25follow" = X7 + E10 follow
        # at X5 25, "v1/near25follow" = X5 25 + E10 follow,
        # "v1/limit25" = X8 at X5 25, "v1/closelimit25follow" = X7 + X8 + E10 follow at X5 25
        # "v1/book25follow" = X9 + E10 follow at X5 25, "v1/zone" = X10, "v1/wick" = X11,
        # "v1/zonebookwick25follow" = X9 + X10 + X11 + E10 follow at X5 25, "v1/maxloss15" = X12 15 + E6,
        # "v1/maxloss10book25follow" = X12 10 + X9 + E10 follow at X5 25,
        # "v1/maxloss12limit25follow" = X12 12 + X8 + E10 follow at X5 25
        # (the others run without them)
        "results": {
            f"{rs}{suffix}": result_json(run_day(bars, RULESETS[rs], tol, near, watch, fvg, fw, *filters))
            for rs in RULESETS
            for suffix, tol, near, watch, fvg, fw, filters in (
                ("", True, 2.0, 0, False, False, NONE),
                ("/exact", False, 2.0, 0, False, False, NONE),
                ("/near5", True, 5.0, 0, False, False, NONE),
                ("/watch30", True, 2.0, 30, False, False, NONE),
                ("/fvg", True, 2.0, 0, True, False, NONE),
                ("/failwait", True, 2.0, 0, False, True, NONE),
                ("/trend", True, 2.0, 0, False, False, (True, None, None, 0, "off", False)),
                ("/window", True, 2.0, 0, False, False, (False, 17.0, 25.0, 0, "off", False)),
                ("/max2", True, 2.0, 0, False, False, (False, None, None, 2, "off", False)),
                ("/same", True, 2.0, 0, False, False, (False, None, None, 0, "same", False)),
                ("/follow", True, 2.0, 0, False, False, (False, None, None, 0, "follow", False)),
                ("/follow30max2", True, 2.0, 30, False, True, (False, None, None, 2, "follow", False)),
                ("/rearm", True, 2.0, 0, False, False, (False, None, None, 0, "off", True)),
                ("/rearmfollow", True, 2.0, 30, False, False, (False, None, None, 0, "follow", True)),
                ("/windowsame", True, 2.0, 0, False, False, (False, 17.0, 25.0, 0, "same", False)),
                ("/quick", True, 2.0, 0, False, False, (False, None, None, 0, "off", False, True)),
                ("/quickfollow", True, 2.0, 0, False, True, (False, None, None, 0, "follow", False, True)),
                ("/close25", True, 25.0, 0, False, False, (False, None, None, 0, "off", False, False, True)),
                (
                    "/close25follow",
                    True,
                    25.0,
                    0,
                    False,
                    False,
                    (False, None, None, 0, "follow", False, False, True),
                ),
                ("/near25follow", True, 25.0, 0, False, False, (False, None, None, 0, "follow", False)),
                (
                    "/limit25",
                    True,
                    25.0,
                    0,
                    False,
                    False,
                    (False, None, None, 0, "off", False, False, False, True),
                ),
                (
                    "/closelimit25follow",
                    True,
                    25.0,
                    0,
                    False,
                    False,
                    (False, None, None, 0, "follow", False, False, True, True),
                ),
                ("/book25follow", True, 25.0, 0, False, False, (*X9, True, False, False)),
                ("/zone", True, 2.0, 0, False, False, (*X9OFF, False, True, False)),
                ("/wick", True, 2.0, 0, False, False, (*X9OFF, False, False, True)),
                ("/zonebookwick25follow", True, 25.0, 0, False, False, (*X9, True, True, True)),
                ("/maxloss15", True, 2.0, 0, False, True, (*X9OFF, False, False, False, 15.0)),
                ("/maxloss10book25follow", True, 25.0, 0, False, False, (*X9, True, False, False, 10.0)),
                (
                    "/maxloss12limit25follow",
                    True,
                    25.0,
                    0,
                    False,
                    False,
                    (*X9[:8], True, False, False, False, 12.0),
                ),
            )
        },
    }


def write(path: Path, days: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"days": days}, separators=(",", ":")))

    def count(rs: str, key: str) -> int:
        return sum(len((d["results"][rs] or {}).get(key, [])) for d in days)

    counts = {rs: {k: count(rs, k) for k in ("trades", "skipped", "zones")} for rs in RULESETS}
    print(f"wrote {path.relative_to(ROOT)}: {len(days)} days, {counts}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--days", type=int, default=25, help="synthetic days (default 25)")
    ap.add_argument("--real", type=int, default=0, help="also sample this many real days from data/")
    args = ap.parse_args()

    rng = np.random.default_rng(20261130)
    start = pd.Timestamp("2030-01-01")
    synth = [
        day_json(f"synthetic-{i + 1}", synthetic_day(rng, start + pd.Timedelta(days=i)))
        for i in range(args.days)
    ]
    write(FIXTURES / "parity.synthetic.json", synth)

    if args.real:
        store = BarStore.from_dir(DATA)
        if not store.days:
            raise SystemExit("No data in backend/data; add a CSV first (see data/raw/README.md)")
        days = sorted(rng.choice(len(store.days), size=min(args.real, len(store.days)), replace=False))
        real = [day_json(str(store.days[i]), store.bars(store.days[i])) for i in days]
        write(FIXTURES / "parity.real.json", real)  # market data: git-ignored


if __name__ == "__main__":
    main()
