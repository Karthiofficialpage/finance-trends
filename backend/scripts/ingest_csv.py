"""Convert a raw 1-minute OHLC CSV into the Parquet format the API serves from data/.

Usage: uv run python -m scripts.ingest_csv "../.project-docs/old/NIFTY 50_minute.csv" nifty_1m_history
"""

import sys
from pathlib import Path

from app.core.config import get_settings
from app.ml.data import load_csv

if __name__ == "__main__":
    src, name = Path(sys.argv[1]), sys.argv[2]
    df = load_csv(src)
    out = get_settings().data_dir / f"{name}.parquet"
    df.to_parquet(out, compression="zstd")
    print(
        f"{len(df):,} bars {df.index[0]} -> {df.index[-1]} -> {out.name} ({out.stat().st_size / 1e6:.1f} MB)"
    )
