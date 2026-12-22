"""Environmental data provider interface.

Phase 1 uses a clearly labelled synthetic provider. The interface is replaceable
with cleaned historical datasets or future real-time weather/current providers
without changing the snapshot, simulation or API code.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime

from ..utils.geo import compass_label, normalize_deg
from ..utils.numbers import round1
from ..utils.timeutil import ago

SCENARIO_DRIFT_INPUTS = {
    "currentSpeedKnots": 1.4,
    "currentToDirectionDeg": 41,
    "windSpeedKnots": 17,
    "windToDirectionDeg": 48,
    "leewayPercent": 3.5,
}

SYNTHETIC_ENVIRONMENT_SOURCE = (
    "Synthetic environment model · INCOIS-style climatology (simulated)"
)


class EnvironmentalDataProvider(ABC):
    """Source of environment conditions used by the scenario and drift model."""

    @abstractmethod
    def get_conditions(self, now: datetime) -> dict:
        """Return an EnvironmentalConditions-compatible dict."""

    @abstractmethod
    def get_drift_inputs(self, environment: dict, leeway_percent: float = 3.5) -> dict:
        """Return DriftInputs-compatible drift inputs for the given environment."""


class SyntheticEnvironmentProvider(EnvironmentalDataProvider):
    """Deterministic synthetic Bay of Bengal environment. Clearly labelled simulated."""

    def get_conditions(self, now: datetime) -> dict:
        inputs = SCENARIO_DRIFT_INPUTS
        wind_from = 228
        current_to = inputs["currentToDirectionDeg"]
        return {
            "observedAt": ago(now, 15),
            "source": SYNTHETIC_ENVIRONMENT_SOURCE,
            "validForHours": 6,
            "wind": {
                "speedKmh": round1(inputs["windSpeedKnots"] * 1.852),
                "speedKnots": inputs["windSpeedKnots"],
                "fromDirectionDeg": wind_from,
                "fromLabel": compass_label(wind_from),
                "gustKmh": 42,
            },
            "current": {
                "speedKnots": inputs["currentSpeedKnots"],
                "toDirectionDeg": current_to,
                "toLabel": compass_label(current_to),
                "seaSurfaceTempC": 28.6,
            },
            "waveHeightM": 1.8,
            "visibilityKm": 9,
            "airTempC": 27.4,
            "pressureHpa": 1006,
            "cloudCoverPercent": 70,
        }

    def get_drift_inputs(self, environment: dict, leeway_percent: float = 3.5) -> dict:
        return {
            "currentSpeedKnots": environment["current"]["speedKnots"],
            "currentToDirectionDeg": environment["current"]["toDirectionDeg"],
            "windSpeedKnots": environment["wind"]["speedKnots"],
            "windToDirectionDeg": normalize_deg(environment["wind"]["fromDirectionDeg"] + 180),
            "leewayPercent": leeway_percent,
        }


def create_environment_provider(name: str = "synthetic") -> EnvironmentalDataProvider:
    if name != "synthetic":
        raise ValueError(f"Unsupported ENV_PROVIDER '{name}'. Only 'synthetic' is available in Phase 1.")
    return SyntheticEnvironmentProvider()
