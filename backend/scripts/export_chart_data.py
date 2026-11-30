"""Export bars + strategy trades per day as compact JSON for the chart page.

Times are IST wall-clock encoded as epoch seconds (treated as UTC), which is what
lightweight-charts expects for showing exchange-local times.
Usage: uv run python -m scripts.export_chart_data data/<file>.parquet out.json
"""

import json
import sys
from pathlib import Path

import pandas as pd

from app.ml.strategy import run


def ts(t: pd.Timestamp) -> int:
    return int(t.value // 1_000_000_000)


def main(src: Path, out: Path) -> None:
    bars = pd.read_parquet(src)
    days = []
    for r in run(bars):
        d = bars.loc[bars.index.normalize() == r.day]
        days.append(
            {
                "day": f"{r.day:%Y-%m-%d}",
                "combo": [c.value for c in r.combo],
                "anchor": round(r.anchor, 2),
                "anchorSource": r.anchor_source,
                "bars": [
                    [ts(t), round(o, 2), round(h, 2), round(lo, 2), round(c, 2)]
                    for t, o, h, lo, c in d[["open", "high", "low", "close"]].itertuples()
                ],
                "trades": [
                    {
                        "side": t.side.value,
                        "level": round(t.level, 2),
                        "target": round(t.target, 2),
                        "entryT": ts(t.entry_time),
                        "entryPx": round(t.entry_price, 2),
                        "exitT": ts(t.exit_time),
                        "exitPx": round(t.exit_price, 2),
                        "outcome": t.outcome.value,
                        "points": t.points,
                    }
                    for t in r.trades
                ],
            }
        )
    out.write_text(json.dumps({"symbol": "NIFTY 50", "interval": "1m", "days": days}, separators=(",", ":")))
    print(f"{len(days)} days -> {out} ({out.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
