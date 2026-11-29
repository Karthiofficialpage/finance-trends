from pathlib import Path

from app.ml.data import load_bars


def test_load_bars_builds_and_reuses_parquet_cache(tmp_path: Path) -> None:
    csv = tmp_path / "bars.csv"
    csv.write_text(
        "date,open,high,low,close,volume\n"
        "2024-01-02 09:16:00,2,3,1,2.5,0\n"
        "2024-01-02 09:15:00,1,2,0.5,1.5,0\n"
    )
    df = load_bars(csv, tmp_path / "cache")
    assert list(df.columns) == ["open", "high", "low", "close"]
    assert df.index.is_monotonic_increasing
    assert (tmp_path / "cache" / "bars.parquet").exists()
    assert load_bars(csv, tmp_path / "cache").equals(df)
