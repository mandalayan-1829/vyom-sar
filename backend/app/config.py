"""Backend configuration loaded from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass, field

DEFAULT_CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5174",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
]


def _split_origins(value: str | None, fallback: list[str]) -> list[str]:
    if not value:
        return list(fallback)
    return [item.strip().rstrip("/") for item in value.split(",") if item.strip()]


@dataclass
class Settings:
    app_name: str = "VYOM-SAR Backend"
    version: str = "0.1.0"
    contract_version: str = "0.5-draft"
    port: int = field(default_factory=lambda: int(os.getenv("PORT", "8000")))
    tick_interval_sec: float = field(default_factory=lambda: float(os.getenv("TICK_INTERVAL_SEC", "2")))
    cors_origins: list[str] = field(
        default_factory=lambda: _split_origins(os.getenv("CORS_ORIGINS"), DEFAULT_CORS_ORIGINS)
    )
    ws_allowed_origins: list[str] = field(default_factory=list)
    env_provider: str = field(default_factory=lambda: os.getenv("ENV_PROVIDER", "synthetic"))
    sim_seed: int = field(default_factory=lambda: int(os.getenv("SIM_SEED", "2701")))

    def __post_init__(self) -> None:
        if not self.ws_allowed_origins:
            self.ws_allowed_origins = _split_origins(
                os.getenv("WS_ALLOWED_ORIGINS"), self.cors_origins
            )


def load_settings() -> Settings:
    return Settings()
