"""Legacy power analytics ported from frontend/src/utils/power.ts."""

from __future__ import annotations

from .energy import DEFAULT_ENERGY_CONFIG
from .numbers import clamp, js_round, round1, round2

P = DEFAULT_ENERGY_CONFIG
POWER_MODEL = {
    "capacityMah": P["batteryCapacityMah"],
    "nominalVoltageV": P["batteryVoltageV"],
    "chemistry": "Configurable battery assumption (synthetic model)",
    "peakCurrentMa": P["rfTransmitMa"],
    "txPeakPowerW": (P["batteryVoltageV"] * P["rfTransmitMa"]) / 1000,
    "sleepCurrentMa": P["standbyElectronicsMa"],
    "burstDurationMs": P["rfBurstDurationMs"],
}

MEASUREMENT_NOTICE = (
    "All power values are estimates from a configurable synthetic power model using simulation "
    "assumptions. No actual hardware measurements are available: the payload is a ground-based "
    "simulation replica. See Power Analytics for the component-level Phase 4 model."
)


def average_current_ma(tx_interval_sec: float, burst_duration_ms: float | None = None) -> float:
    burst = POWER_MODEL["burstDurationMs"] if burst_duration_ms is None else burst_duration_ms
    duty = min(1, burst / 1000 / tx_interval_sec)
    return POWER_MODEL["peakCurrentMa"] * duty + POWER_MODEL["sleepCurrentMa"] * (1 - duty)


def build_power_analytics(
    beacon_id: str,
    battery_percent: float,
    tx_interval_sec: float,
    burst_duration_ms: float | None = None,
    capacity_mah: float | None = None,
) -> dict:
    burst = POWER_MODEL["burstDurationMs"] if burst_duration_ms is None else burst_duration_ms
    capacity = POWER_MODEL["capacityMah"] if capacity_mah is None else capacity_mah
    peak = POWER_MODEL["peakCurrentMa"]
    sleep = POWER_MODEL["sleepCurrentMa"]
    battery = clamp(battery_percent, 0, 100)

    active_sec = burst / 1000
    interval = max(5, tx_interval_sec)
    duty_cycle_percent = (active_sec / interval) * 100
    avg_current = peak * (active_sec / interval) + sleep * (1 - active_sec / interval)

    life_at_full = capacity / avg_current
    remaining_hours = life_at_full * (battery / 100)

    modes = [
        {"key": "standard", "mode": "Standard distress", "intervalSec": 50, "note": "COSPAS-SARSAT-style nominal rate"},
        {"key": "extended", "mode": "Extended interval", "intervalSec": 120, "note": "Lower duty cycle, slower alert refresh"},
        {"key": "power-save", "mode": "Power-save", "intervalSec": 300, "note": "Maximum endurance, 5-minute refresh"},
        {"key": "continuous", "mode": "Continuous TX (no sleep)", "intervalSec": None, "note": "Not recommended: rapid battery drain"},
    ]

    mode_comparison = []
    for m in modes:
        if m["intervalSec"] is None:
            avg = peak
            duty = 100
        else:
            avg = average_current_ma(m["intervalSec"], burst)
            duty = (active_sec / m["intervalSec"]) * 100
        mode_comparison.append(
            {
                "key": m["key"],
                "mode": m["mode"],
                "txIntervalSec": m["intervalSec"],
                "dutyCyclePercent": round2(duty),
                "avgCurrentMa": round2(avg),
                "estimatedLifeHours": js_round(capacity / avg),
                "note": m["note"],
            }
        )

    def avg_of(key: str) -> float:
        for m in mode_comparison:
            if m["key"] == key:
                return m["avgCurrentMa"]
        return avg_current

    hourly_series = []
    h = 0
    while h <= 24:
        hourly_series.append(
            {
                "hour": h,
                "standardMah": round1(avg_of("standard") * h),
                "extendedMah": round1(avg_of("extended") * h),
                "powerSaveMah": round1(avg_of("power-save") * h),
            }
        )
        h += 2

    battery_series = []
    drain_per_hour = (avg_current / capacity) * 100
    h = 0
    while h <= 168:
        battery_series.append({"hour": h, "percent": max(0, round1(battery - drain_per_hour * h))})
        h += 6

    return {
        "beaconId": beacon_id,
        "batteryPercent": round1(battery),
        "capacityMah": capacity,
        "nominalVoltageV": POWER_MODEL["nominalVoltageV"],
        "chemistry": POWER_MODEL["chemistry"],
        "estimatedRemainingHours": js_round(remaining_hours),
        "estimatedLifeAtFullHours": js_round(life_at_full),
        "averageCurrentMa": round2(avg_current),
        "peakCurrentMa": peak,
        "txPeakPowerW": POWER_MODEL["txPeakPowerW"],
        "txIntervalSec": interval,
        "burstDurationMs": burst,
        "activeModeSec": round2(active_sec),
        "sleepModeSec": round2(max(0, interval - active_sec)),
        "dutyCyclePercent": round2(duty_cycle_percent),
        "energyUsedMah": js_round(capacity * (1 - battery / 100)),
        "sourceLabel": "Estimated · synthetic power model (not a hardware measurement)",
        "measurementNotice": MEASUREMENT_NOTICE,
        "hourlySeries": hourly_series,
        "batterySeries": battery_series,
        "modeComparison": mode_comparison,
    }
