"""Convert every CSV in data/raw/ into data/nifty_1m_<name>.parquet (skips unchanged files).

Usage: uv run python -m scripts.prepare_data
"""

import re
import sys

from app.core.config import get_settings
from app.ml.data import load_csv


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


def main() -> int:
    data_dir = get_settings().data_dir
    raw_dir = data_dir / "raw"
    sources = sorted(p for p in raw_dir.glob("*.csv") if not p.name.endswith(".example.csv"))
    if not sources:
        print(f"No CSV files in {raw_dir}. See {raw_dir / 'README.md'}.")
        return 0
    for src in sources:
        out = data_dir / f"nifty_1m_{slug(src.stem)}.parquet"
        if out.exists() and out.stat().st_mtime >= src.stat().st_mtime:
            print(f"up to date  {out.name}")
            continue
        df = load_csv(src)
        df.to_parquet(out, compression="zstd")
        print(f"converted   {src.name} -> {out.name}: {len(df):,} bars, {df.index[0]} -> {df.index[-1]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
