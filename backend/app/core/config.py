from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Runtime configuration, read from environment variables / backend/.env."""

    model_config = SettingsConfigDict(env_file=BACKEND_ROOT / ".env", env_prefix="APP_", extra="ignore")

    name: str = "Trend API"
    version: str = "0.1.0"
    env: Literal["local", "staging", "production"] = "local"
    debug: bool = False
    log_level: str = "INFO"
    log_format: Literal["json", "text"] = "json"

    api_prefix: str = "/api/v1"
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:3000"])

    data_dir: Path = BACKEND_ROOT / "data"
    artifacts_dir: Path = BACKEND_ROOT / "artifacts"

    # Market-data sync (the Data page and the daily auto-update)
    source_csv: Path | None = None  # default: the largest CSV in data/raw/, else data/raw/NIFTY 50_minute.csv
    auto_sync: bool = True  # pull new 1-minute bars on startup (if behind) and every weekday after the close
    auto_sync_time: str = "15:45"  # IST, HH:MM

    # Strategy lab
    lab_warm: bool = True  # replay the lab presets in the background at startup
    lab_cache: bool = True  # keep replayed lab trades in artifacts/lab/ between restarts

    @property
    def source_path(self) -> Path:
        if self.source_csv:
            return self.source_csv
        raw = self.data_dir / "raw"
        csvs = [p for p in raw.glob("*.csv") if not p.name.endswith(".example.csv")]
        return max(csvs, key=lambda p: p.stat().st_size) if csvs else raw / "NIFTY 50_minute.csv"

    @property
    def is_production(self) -> bool:
        return self.env == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()
