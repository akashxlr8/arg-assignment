from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration, overridable via `PV_*` environment variables."""

    model_config = SettingsConfigDict(env_prefix="PV_")

    seed_file: Path = Path(__file__).resolve().parent / "data" / "case_v1.json"
    cors_origin_regex: str = r"http://(localhost|127\.0\.0\.1):\d+"


def get_settings() -> Settings:
    return Settings()
