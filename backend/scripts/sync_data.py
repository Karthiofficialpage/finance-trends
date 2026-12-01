"""Pull new 1-minute NIFTY 50 bars from Yahoo into the source CSV, as the Data page does.

Usage (from backend/): uv run python -m scripts.sync_data [FROM [TO]]
With no dates it fetches from the last bar in the file to now. Exit code 1 if the pull failed.
"""

import sys
from datetime import date

from app.core.config import get_settings
from app.services.data_sync import DataSync


def main() -> int:
    args = [date.fromisoformat(a) for a in sys.argv[1:3]]
    sync = DataSync(get_settings(), on_change=lambda: None)
    result = sync.pull(*args, trigger="manual")
    print(result.message)
    print(f"source: {sync.source}\nlast bar: {result.last_bar_before} -> {result.last_bar_after}")
    return 0 if result.ok else 1


if __name__ == "__main__":
    sys.exit(main())
