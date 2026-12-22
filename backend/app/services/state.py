"""Shared in-memory simulation state with Pydantic validation."""

from __future__ import annotations

import logging
import random
from datetime import datetime

from ..config import Settings
from ..models import SarSnapshot
from ..providers.environment import create_environment_provider
from ..utils.timeutil import utcnow
from .scenario import create_initial_snapshot
from .simulation import advance_snapshot

logger = logging.getLogger("vyom.state")


class SimulationState:
    """Owns the current snapshot and advances it on each tick.

    Snapshot output is validated through Pydantic on seed and on every advance.
    If an advance ever fails validation, the previous valid snapshot is kept.
    """

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.provider = create_environment_provider(settings.env_provider)
        self.rng = random.Random(settings.sim_seed) if settings.sim_seed else random.Random()
        seed = create_initial_snapshot(utcnow(), self.provider)
        self._snapshot = SarSnapshot.model_validate(seed).model_dump(mode="json")
        self._ticks = 0

    @property
    def snapshot(self) -> dict:
        return self._snapshot

    @property
    def tick_count(self) -> int:
        return self._ticks

    def advance(self, now: datetime | None = None, dt_sec: float | None = None) -> dict:
        now = now or utcnow()
        dt = self.settings.tick_interval_sec if dt_sec is None else dt_sec
        candidate = advance_snapshot(self._snapshot, now, dt, 1.0, self.rng)
        try:
            validated = SarSnapshot.model_validate(candidate).model_dump(mode="json")
        except Exception:
            logger.exception("Advance produced an invalid snapshot; keeping the previous snapshot.")
            raise
        self._snapshot = validated
        self._ticks += 1
        return validated
