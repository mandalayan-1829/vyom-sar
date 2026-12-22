"""Adaptive energy and power model ported from frontend/src/utils/energy.ts.

All values are configurable SIMULATION ASSUMPTIONS from a synthetic model.
They are not measured hardware values. The feedback channel is hypothetical.
"""

from __future__ import annotations

import json
import math

from .numbers import clamp, js_round, round1, round2, round_to

ENERGY_MODEL_NOTICE = (
    "All power, battery, policy and reception values are configurable simulation assumptions from "
    "a synthetic model. They are not measured hardware specifications. The feedback channel is "
    "hypothetical. This simulation does not claim compliance with certified EPIRB or "
    "COSPAS-SARSAT transmission standards."
)

ENERGY_EQUATIONS = [
    "Power (mW) = voltage (V) × current (mA).",
    "Energy (Wh) = power (W) × time (h) = charge (mAh) × voltage (V) ÷ 1000.",
    "Charge used (mAh) = current (mA) × time (s) ÷ 3600.",
    "Average current (mA) = sum over components of component current (mA) × active time fraction. Each component is counted once; overlapping activity is merged before accounting.",
    "Battery state of charge (%) = remaining usable charge (mAh) ÷ usable capacity (mAh) × 100.",
    "Estimated remaining operating time (h) = remaining usable charge (mAh) ÷ average current of the active schedule (mA). This is an estimate, not a measured runtime.",
    "Energy savings (%) = (baseline energy − adaptive energy) ÷ baseline energy × 100. It is shown as — when baseline energy is zero.",
    "Comparison uncertainty (km) = fix accuracy (km) + growth rate (km/h) × time since the last successful observation (h). Synthetic.",
]

ENERGY_ASSUMPTIONS = [
    "Component currents, battery capacity, voltage and usable fraction are configurable model assumptions, not measured datasheet values.",
    "Microcontroller active time is the union of RF burst, GNSS acquisition, GNSS tracking and feedback listening windows. It is never counted twice.",
    "RF transmission, GNSS acquisition, GNSS tracking, standby electronics and the optional feedback receiver are separate loads. Concurrent loads add in current.",
    "GNSS tracking is modelled as a fixed tracking window after each acquisition window.",
    "The beacon does not know whether its burst reached the ground unless the hypothetical feedback channel is enabled. That channel has an explicit receiver current and listening window cost.",
    "Synthetic reception is deterministic for a given seed and transmission attempt number. It is clearly synthetic, not a link-budget prediction.",
    "Battery depletion clamps remaining charge at zero. A depleted beacon stops transmitting and sampling.",
    "The fixed versus adaptive comparison uses the same battery, hardware assumptions, duration, initial conditions and matched synthetic reception sequence for each strategy.",
    "This simulation does not claim compliance with certified EPIRB transmission standards or real-world operational performance.",
]

DEFAULT_ENERGY_CONFIG = {
    "policyMode": "adaptive",
    "batteryCapacityMah": 2600,
    "batteryVoltageV": 7.2,
    "usableCapacityPercent": 90,
    "mcuActiveMa": 12,
    "mcuSleepMa": 0.05,
    "gnssAcquisitionMa": 28,
    "gnssTrackingMa": 18,
    "rfTransmitMa": 1100,
    "standbyElectronicsMa": 0.15,
    "receiverCircuitMa": 4.5,
    "rfBurstDurationMs": 520,
    "gnssAcquisitionDurationSec": 12,
    "gnssTrackingDurationSec": 8,
    "baseTxIntervalSec": 50,
    "baseGnssSamplingIntervalSec": 30,
    "minTxIntervalSec": 10,
    "maxTxIntervalSec": 300,
    "minGnssIntervalSec": 20,
    "maxGnssIntervalSec": 300,
    "minPolicyDwellSec": 10,
    "lowBatteryThresholdPercent": 25,
    "criticalBatteryPercent": 10,
    "emergencyOverride": False,
    "feedbackChannelEnabled": True,
    "feedbackWindowSec": 4,
    "receptionProbability": 1,
    "syntheticSeed": 2701,
    "uncertaintyGrowthKmPerHour": 0.8,
    "comparisonDurationHours": 6,
}

ENERGY_POLICY_LABELS = {
    "standby": "Standby",
    "emergency-acquisition": "Emergency acquisition",
    "confirmed-distress": "Confirmed distress tracking",
    "rescue-approach": "Rescue approach",
    "low-battery": "Low-battery conservation",
    "test-mode": "Test mode",
    "resolved": "Resolved incident",
}


def _num(value, fallback: float, low: float, high: float) -> float:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return clamp(float(value), low, high)
    return fallback


def normalize_energy_config(raw: dict | None = None) -> dict:
    d = DEFAULT_ENERGY_CONFIG
    src = raw or {}
    min_tx = _num(src.get("minTxIntervalSec"), d["minTxIntervalSec"], 1, 3600)
    max_tx = max(min_tx, _num(src.get("maxTxIntervalSec"), d["maxTxIntervalSec"], min_tx, 7200))
    raw_min_gnss = _num(src.get("minGnssIntervalSec"), d["minGnssIntervalSec"], 1, 3600)
    max_gnss = max(raw_min_gnss, _num(src.get("maxGnssIntervalSec"), d["maxGnssIntervalSec"], raw_min_gnss, 7200))
    acq_dur = _num(src.get("gnssAcquisitionDurationSec"), d["gnssAcquisitionDurationSec"], 0, 600)
    track_dur = _num(src.get("gnssTrackingDurationSec"), d["gnssTrackingDurationSec"], 0, 600)
    min_gnss = max(raw_min_gnss, acq_dur + track_dur, 1)
    low = _num(src.get("lowBatteryThresholdPercent"), d["lowBatteryThresholdPercent"], 1, 60)
    critical = min(low, _num(src.get("criticalBatteryPercent"), d["criticalBatteryPercent"], 1, 60))
    usable = _num(src.get("usableCapacityPercent"), d["usableCapacityPercent"], 10, 100)
    return {
        "policyMode": "fixed" if src.get("policyMode") == "fixed" else "adaptive",
        "batteryCapacityMah": _num(src.get("batteryCapacityMah"), d["batteryCapacityMah"], 100, 20000),
        "batteryVoltageV": _num(src.get("batteryVoltageV"), d["batteryVoltageV"], 1, 24),
        "usableCapacityPercent": usable,
        "mcuActiveMa": _num(src.get("mcuActiveMa"), d["mcuActiveMa"], 0, 5000),
        "mcuSleepMa": _num(src.get("mcuSleepMa"), d["mcuSleepMa"], 0, 5000),
        "gnssAcquisitionMa": _num(src.get("gnssAcquisitionMa"), d["gnssAcquisitionMa"], 0, 5000),
        "gnssTrackingMa": _num(src.get("gnssTrackingMa"), d["gnssTrackingMa"], 0, 5000),
        "rfTransmitMa": _num(src.get("rfTransmitMa"), d["rfTransmitMa"], 0, 10000),
        "standbyElectronicsMa": _num(src.get("standbyElectronicsMa"), d["standbyElectronicsMa"], 0, 1000),
        "receiverCircuitMa": _num(src.get("receiverCircuitMa"), d["receiverCircuitMa"], 0, 1000),
        "rfBurstDurationMs": _num(src.get("rfBurstDurationMs"), d["rfBurstDurationMs"], 1, 5000),
        "gnssAcquisitionDurationSec": acq_dur,
        "gnssTrackingDurationSec": track_dur,
        "baseTxIntervalSec": _num(src.get("baseTxIntervalSec"), d["baseTxIntervalSec"], min_tx, max_tx),
        "baseGnssSamplingIntervalSec": max(
            min_gnss,
            _num(src.get("baseGnssSamplingIntervalSec"), d["baseGnssSamplingIntervalSec"], min_gnss, max_gnss),
        ),
        "minTxIntervalSec": min_tx,
        "maxTxIntervalSec": max_tx,
        "minGnssIntervalSec": min_gnss,
        "maxGnssIntervalSec": max(min_gnss, max_gnss),
        "minPolicyDwellSec": _num(src.get("minPolicyDwellSec"), d["minPolicyDwellSec"], 0, 3600),
        "lowBatteryThresholdPercent": low,
        "criticalBatteryPercent": critical,
        "emergencyOverride": bool(src.get("emergencyOverride", False)),
        "feedbackChannelEnabled": (
            d["feedbackChannelEnabled"]
            if src.get("feedbackChannelEnabled") is None
            else bool(src.get("feedbackChannelEnabled"))
        ),
        "feedbackWindowSec": _num(src.get("feedbackWindowSec"), d["feedbackWindowSec"], 0, 120),
        "receptionProbability": _num(src.get("receptionProbability"), d["receptionProbability"], 0, 1),
        "syntheticSeed": _num(src.get("syntheticSeed"), d["syntheticSeed"], 0, 4294967295),
        "uncertaintyGrowthKmPerHour": _num(
            src.get("uncertaintyGrowthKmPerHour"), d["uncertaintyGrowthKmPerHour"], 0, 50
        ),
        "comparisonDurationHours": _num(
            src.get("comparisonDurationHours"), d["comparisonDurationHours"], 0.25, 48
        ),
    }


def usable_capacity_mah(config: dict) -> float:
    return config["batteryCapacityMah"] * (config["usableCapacityPercent"] / 100)


def power_mw(voltage_v: float, current_ma: float) -> float:
    return voltage_v * current_ma


def charge_mah(current_ma: float, seconds: float) -> float:
    return (current_ma * max(0, seconds)) / 3600


def energy_wh(charge_mah_value: float, voltage_v: float) -> float:
    return (charge_mah_value * voltage_v) / 1000


def energy_savings_percent(baseline_wh: float, adaptive_wh: float) -> float | None:
    if baseline_wh <= 0:
        return None
    return ((baseline_wh - adaptive_wh) / baseline_wh) * 100


def state_of_charge_percent(remaining_mah: float, usable_mah: float) -> float:
    if usable_mah <= 0:
        return 0
    return clamp((remaining_mah / usable_mah) * 100, 0, 100)


def estimated_remaining_hours(remaining_mah: float, average_current_ma: float) -> float | None:
    if average_current_ma <= 0 or remaining_mah <= 0:
        return 0 if remaining_mah <= 0 else None
    return remaining_mah / average_current_ma


def merge_intervals(intervals: list[dict]) -> list[dict]:
    valid = [
        {"start": i["start"], "end": i["end"]}
        for i in intervals
        if i["end"] > i["start"] and math.isfinite(i["start"]) and math.isfinite(i["end"])
    ]
    valid.sort(key=lambda i: i["start"])
    merged: list[dict] = []
    for interval in valid:
        if merged and interval["start"] <= merged[-1]["end"] + 1e-9:
            merged[-1]["end"] = max(merged[-1]["end"], interval["end"])
        else:
            merged.append(dict(interval))
    return merged


def union_seconds(intervals: list[dict], window_start: float = -math.inf, window_end: float = math.inf) -> float:
    total = 0.0
    for interval in merge_intervals(intervals):
        start = max(interval["start"], window_start)
        end = min(interval["end"], window_end)
        if end > start:
            total += end - start
    return total


def _is_active_at(intervals: list[dict], t: float) -> bool:
    return any(i["start"] <= t < i["end"] for i in intervals)


def compute_energy_for_intervals(
    intervals: dict,
    config: dict,
    window_sec: float,
    sample_at_sec: float | None = None,
) -> dict:
    window = max(0.0, window_sec)
    rf = merge_intervals(intervals["rfTx"])
    acq = merge_intervals(intervals["gnssAcq"])
    track = merge_intervals(intervals["gnssTrack"])
    feedback = merge_intervals(intervals["feedbackRx"])
    mcu_intervals = merge_intervals([*rf, *acq, *track, *feedback])

    rf_sec = union_seconds(rf, 0, window)
    acq_sec = union_seconds(acq, 0, window)
    track_sec = union_seconds(track, 0, window)
    feedback_sec = union_seconds(feedback, 0, window)
    mcu_active_sec = union_seconds(mcu_intervals, 0, window)
    mcu_sleep_sec = max(0.0, window - mcu_active_sec)
    standby_sec = window

    mcu_charge = charge_mah(config["mcuActiveMa"], mcu_active_sec) + charge_mah(
        config["mcuSleepMa"], mcu_sleep_sec
    )
    gnss_acq_charge = charge_mah(config["gnssAcquisitionMa"], acq_sec)
    gnss_track_charge = charge_mah(config["gnssTrackingMa"], track_sec)
    rf_charge = charge_mah(config["rfTransmitMa"], rf_sec)
    receiver_charge = charge_mah(config["receiverCircuitMa"], feedback_sec)
    standby_charge = charge_mah(config["standbyElectronicsMa"], standby_sec)
    total_charge = (
        mcu_charge + gnss_acq_charge + gnss_track_charge + rf_charge + receiver_charge + standby_charge
    )
    total_energy = energy_wh(total_charge, config["batteryVoltageV"])
    average_current = total_charge * 3600 / window if window > 0 else 0

    t_sample = sample_at_sec if sample_at_sec is not None else max(0.0, window - 1e-6)
    rf_active = _is_active_at(rf, t_sample)
    acq_active = _is_active_at(acq, t_sample)
    track_active = _is_active_at(track, t_sample)
    feedback_active = _is_active_at(feedback, t_sample)
    mcu_active = _is_active_at(mcu_intervals, t_sample)
    instantaneous_current = (
        (config["rfTransmitMa"] if rf_active else 0)
        + (config["gnssAcquisitionMa"] if acq_active else 0)
        + (config["gnssTrackingMa"] if track_active else 0)
        + (config["receiverCircuitMa"] if feedback_active else 0)
        + (config["mcuActiveMa"] if mcu_active else config["mcuSleepMa"])
        + config["standbyElectronicsMa"]
    )

    return {
        "windowSec": window,
        "mcuActiveSec": mcu_active_sec,
        "mcuSleepSec": mcu_sleep_sec,
        "rfTransmitSec": rf_sec,
        "gnssAcquisitionSec": acq_sec,
        "gnssTrackingSec": track_sec,
        "feedbackRxSec": feedback_sec,
        "standbySec": standby_sec,
        "chargeMahByComponent": {
            "mcu": mcu_charge,
            "gnssAcquisition": gnss_acq_charge,
            "gnssTracking": gnss_track_charge,
            "rfTransmit": rf_charge,
            "receiver": receiver_charge,
            "standby": standby_charge,
        },
        "totalChargeMah": total_charge,
        "totalEnergyWh": total_energy,
        "averageCurrentMa": average_current,
        "averagePowerMw": power_mw(config["batteryVoltageV"], average_current),
        "instantaneousCurrentMa": instantaneous_current,
        "instantaneousPowerMw": power_mw(config["batteryVoltageV"], instantaneous_current),
    }


def _hash_string(seed: int, key: str, attempt: int) -> float:
    h = (int(seed) & 0xFFFFFFFF) ^ 0x9E3779B9
    for ch in key:
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xFFFFFFFF
    h = ((h ^ (attempt + 0x7F4A7C15)) * 0x85EBCA6B) & 0xFFFFFFFF
    h ^= h >> 13
    h = (h * 0xC2B2AE35) & 0xFFFFFFFF
    h ^= h >> 16
    return (h & 0xFFFFFFFF) / 4294967296


def synthetic_reception_roll(seed: int, key: str, attempt: int) -> float:
    return _hash_string(seed, key, max(0, int(attempt)))


def synthetic_reception_success(config: dict, key: str, attempt: int) -> bool:
    if config["receptionProbability"] >= 1:
        return True
    if config["receptionProbability"] <= 0:
        return False
    return synthetic_reception_roll(config["syntheticSeed"], key, attempt) < config["receptionProbability"]


def synthetic_reception_opportunity(now_ms: float, config: dict | None = None) -> float:
    cycle_sec = 180
    t = (((now_ms / 1000) % cycle_sec) + cycle_sec) % cycle_sec
    return 0.5 + 0.5 * math.sin((2 * math.pi * t) / cycle_sec)


def _policy_switch_allowed(candidate: str, previous: str | None) -> bool:
    if not previous or candidate == previous:
        return True
    immediate = ["resolved", "standby", "test-mode", "emergency-acquisition", "low-battery"]
    return candidate in immediate or previous in immediate


def evaluate_energy_policy(inp: dict, raw_config: dict) -> dict:
    config = normalize_energy_config(raw_config)
    acq_sec = config["gnssAcquisitionDurationSec"]
    track_sec = config["gnssTrackingDurationSec"]
    min_gnss = max(config["minGnssIntervalSec"], acq_sec + track_sec)
    max_gnss = max(min_gnss, config["maxGnssIntervalSec"])

    def clamp_tx(v: float) -> float:
        return round_to(clamp(v, config["minTxIntervalSec"], config["maxTxIntervalSec"]), 1)

    def clamp_gnss(v: float) -> float:
        return round_to(clamp(v, min_gnss, max_gnss), 1)

    base_tx = clamp_tx(config["baseTxIntervalSec"])
    base_gnss = clamp_gnss(max(config["baseGnssSamplingIntervalSec"], min_gnss))
    feedback_active = (
        config["feedbackChannelEnabled"] and not inp["isTestBeacon"] and not inp["incidentResolved"]
    )
    override_requested = (
        config["emergencyOverride"]
        and not inp["isTestBeacon"]
        and not inp["incidentResolved"]
        and inp["beaconStatus"] == "distress"
        and inp["beaconMode"] == "active"
    )
    gap_sec = inp["timeSinceLastReceptionSec"] if feedback_active else inp["timeSinceLastGnssFixSec"]
    uncertainty = max(0.0, inp["positionUncertaintyKm"]) if math.isfinite(inp["positionUncertaintyKm"]) else 0.0
    opportunity = clamp(inp["receptionOpportunity"], 0, 1)

    if inp["incidentResolved"]:
        candidate = "resolved"
        tx_interval = base_tx
        gnss_interval = base_gnss
        transmitting = False
        gnss_enabled = False
        explanation = (
            "Incident resolved. The controller stops transmissions and GNSS sampling and keeps only "
            "standby electronics powered. Historical battery and observation data are preserved."
        )
    elif inp["isTestBeacon"]:
        candidate = "test-mode"
        tx_interval = clamp_tx(max(base_tx, 120))
        gnss_interval = base_gnss
        transmitting = True
        gnss_enabled = False
        explanation = (
            f"Test mode. Transmits test frames only every {tx_interval:.0f} s (within safety bounds) with "
            "GNSS sampling off. Test mode never raises a distress alert or mission and emergency override "
            "is ignored."
        )
    elif inp["beaconStatus"] in ("standby", "offline"):
        candidate = "standby"
        tx_interval = base_tx
        gnss_interval = base_gnss
        transmitting = False
        gnss_enabled = False
        explanation = (
            "Standby. The beacon is armed but not transmitting and not sampling GNSS. Only standby "
            "electronics draw current until SOS activation or a test transmission."
        )
    elif override_requested:
        candidate = "emergency-acquisition"
        tx_interval = clamp_tx(config["minTxIntervalSec"])
        gnss_interval = clamp_gnss(min_gnss)
        transmitting = True
        gnss_enabled = True
        explanation = (
            f"Emergency override active. Distress detection and localisation take priority: transmission "
            f"every {tx_interval:.0f} s and GNSS every {gnss_interval:.0f} s at the configured minimum "
            "safety bounds. Urgent transmissions are not reduced for energy saving."
        )
    elif (
        inp.get("missionSeverity") == "critical"
        and inp["batteryPercent"] <= config["criticalBatteryPercent"]
        and not inp["hasPositionFix"]
    ):
        candidate = "emergency-acquisition"
        tx_interval = clamp_tx(max(config["minTxIntervalSec"], min(20, base_tx)))
        gnss_interval = clamp_gnss(max(min_gnss, min(20, base_gnss)))
        transmitting = True
        gnss_enabled = True
        explanation = (
            f"Battery is critical ({inp['batteryPercent']:.0f}%) and no position fix exists. The controller "
            "keeps emergency acquisition active so distress and localisation are not suppressed to save energy."
        )
    elif not inp["hasPositionFix"]:
        candidate = "emergency-acquisition"
        tx_interval = clamp_tx(max(config["minTxIntervalSec"], min(20, base_tx)))
        gnss_interval = clamp_gnss(max(min_gnss, min(20, base_gnss)))
        transmitting = True
        gnss_enabled = True
        explanation = (
            f"Emergency acquisition. Distress is active but no local GNSS position fix is available yet. "
            f"The beacon uses a short {tx_interval:.0f} s transmission interval and {gnss_interval:.0f} s GNSS "
            "sampling interval to acquire a fix quickly."
            + (
                " The hypothetical feedback channel is active."
                if feedback_active
                else " Policy uses locally available information only."
            )
        )
    elif inp["batteryPercent"] <= config["lowBatteryThresholdPercent"]:
        candidate = "low-battery"
        tx_interval = clamp_tx(max(base_tx * 1.5, 75))
        gnss_interval = clamp_gnss(max(base_gnss * 2, 60))
        transmitting = True
        gnss_enabled = True
        explanation = (
            f"Low-battery conservation. Battery state of charge is {inp['batteryPercent']:.1f}% "
            f"(threshold {config['lowBatteryThresholdPercent']}%). Transmissions continue every "
            f"{tx_interval:.0f} s and GNSS every {gnss_interval:.0f} s inside safety bounds. Urgent "
            "transmissions are never fully suppressed; this stretches endurance at a slower update rate."
        )
    elif (
        feedback_active
        and inp.get("missionStatus")
        and inp["missionStatus"] in ("dispatched", "en-route", "searching", "rescue-confirmed")
    ):
        candidate = "rescue-approach"
        tx_interval = clamp_tx(max(base_tx * 2, 100))
        gnss_interval = clamp_gnss(max(base_gnss * 2, 90))
        transmitting = True
        gnss_enabled = True
        explanation = (
            f'Rescue approach. The hypothetical feedback channel reports mission status "{inp["missionStatus"]}". '
            f"Rescuers are tasked or on scene near the estimated position, so the controller relaxes to "
            f"{tx_interval:.0f} s transmission and {gnss_interval:.0f} s GNSS intervals. Feedback listening "
            f"costs {config['receiverCircuitMa']} mA for {config['feedbackWindowSec']} s after each burst."
        )
    elif inp["hasPositionFix"]:
        candidate = "confirmed-distress"
        gap_label = "unknown (local-only policy)" if gap_sec is None else f"{js_round(gap_sec)} s"
        urgent = uncertainty > 4 or (gap_sec is not None and gap_sec > 240)
        relaxed = not urgent and uncertainty < 1.5 and gap_sec is not None and gap_sec < 120
        tx = base_tx * 0.6 if urgent else (base_tx * 1.8 if relaxed else base_tx * 1.4)
        gnss = base_gnss * 0.6 if urgent else (base_gnss * 1.8 if relaxed else base_gnss * 1.5)
        opportunity_note = ""
        if opportunity >= 0.75 and not relaxed:
            tx *= 0.85
            opportunity_note = " A synthetic high reception opportunity shortens the transmission interval to use the pass."
        elif opportunity <= 0.25 and not urgent:
            tx *= 1.25
            opportunity_note = " A synthetic low reception opportunity lengthens the transmission interval to avoid wasted bursts."
        tx_interval = clamp_tx(tx)
        gnss_interval = clamp_gnss(gnss)
        transmitting = True
        gnss_enabled = True
        explanation = (
            f"Confirmed distress tracking. Position is localised. Position uncertainty {uncertainty:.1f} km "
            f"and observation gap {gap_label} select "
            f"{'a faster' if urgent else ('a relaxed' if relaxed else 'a nominal')} schedule: transmission "
            f"every {tx_interval:.0f} s, GNSS every {gnss_interval:.0f} s. "
            + (
                "Uses the hypothetical feedback channel for reception and mission status."
                if feedback_active
                else "Beacon-local policy: uses only local GNSS timing, battery state and activation state."
            )
            + opportunity_note
        )
    else:
        candidate = "emergency-acquisition"
        tx_interval = clamp_tx(max(config["minTxIntervalSec"], min(20, base_tx)))
        gnss_interval = clamp_gnss(max(min_gnss, min(20, base_gnss)))
        transmitting = True
        gnss_enabled = True
        explanation = "Emergency acquisition fallback. Distress is active and the beacon is acquiring a position fix."

    if inp["depleted"]:
        tx_interval = base_tx
        gnss_interval = base_gnss
        transmitting = False
        gnss_enabled = False
        explanation = (
            "Battery depleted (0% usable charge). The beacon cannot transmit or sample until the battery "
            "is replaced or the scenario is reset."
        )

    held_by_dwell = False
    prev = inp.get("previous")
    if prev and prev["policy"] != candidate and not inp["depleted"] and not override_requested:
        from .timeutil import parse_iso

        elapsed_sec = (inp["nowMs"] - parse_iso(prev["policySince"]).timestamp() * 1000) / 1000
        dwell = config["minPolicyDwellSec"]
        if math.isfinite(elapsed_sec) and elapsed_sec < dwell and not _policy_switch_allowed(candidate, prev["policy"]):
            held_by_dwell = True
            explanation = (
                f'Minimum policy dwell ({dwell:.0f} s) holds "{ENERGY_POLICY_LABELS[prev["policy"]]}" for '
                f"{max(0, math.ceil(dwell - elapsed_sec))} s more. Candidate policy "
                f'"{ENERGY_POLICY_LABELS[candidate]}" was deferred. Current battery '
                f"{inp['batteryPercent']:.1f}%."
            )
            tx_interval = clamp_tx(prev["txIntervalSec"])
            gnss_interval = clamp_gnss(prev["gnssSamplingIntervalSec"])
            held_policy = prev["policy"]
            return {
                "policy": held_policy,
                "policyLabel": ENERGY_POLICY_LABELS[held_policy],
                "explanation": explanation,
                "txIntervalSec": tx_interval,
                "gnssSamplingIntervalSec": gnss_interval,
                "transmitting": held_policy not in ("standby", "resolved"),
                "gnssEnabled": held_policy not in ("standby", "resolved", "test-mode"),
                "overrideActive": False,
                "feedbackActive": feedback_active,
                "heldByDwell": held_by_dwell,
                "candidatePolicy": candidate,
            }

    return {
        "policy": candidate,
        "policyLabel": ENERGY_POLICY_LABELS[candidate],
        "explanation": explanation,
        "txIntervalSec": tx_interval,
        "gnssSamplingIntervalSec": gnss_interval,
        "transmitting": transmitting,
        "gnssEnabled": gnss_enabled,
        "overrideActive": override_requested,
        "feedbackActive": feedback_active,
        "heldByDwell": held_by_dwell,
        "candidatePolicy": candidate,
    }


def fixed_policy_decision(inp: dict, raw_config: dict) -> dict:
    config = normalize_energy_config(raw_config)
    acq_sec = config["gnssAcquisitionDurationSec"]
    track_sec = config["gnssTrackingDurationSec"]
    min_gnss = max(config["minGnssIntervalSec"], acq_sec + track_sec)
    tx_interval_sec = round_to(clamp(config["baseTxIntervalSec"], config["minTxIntervalSec"], config["maxTxIntervalSec"]), 1)
    gnss_interval_sec = round_to(
        clamp(
            max(config["baseGnssSamplingIntervalSec"], min_gnss),
            min_gnss,
            max(min_gnss, config["maxGnssIntervalSec"]),
        ),
        1,
    )
    override_active = (
        config["emergencyOverride"]
        and not inp["isTestBeacon"]
        and not inp["incidentResolved"]
        and inp["beaconStatus"] == "distress"
        and inp["beaconMode"] == "active"
    )

    def result(policy, label, explanation, tx, gnss, transmitting, gnss_enabled, override, feedback):
        return {
            "policy": policy,
            "policyLabel": label,
            "explanation": explanation,
            "txIntervalSec": tx,
            "gnssSamplingIntervalSec": gnss,
            "transmitting": transmitting,
            "gnssEnabled": gnss_enabled,
            "overrideActive": override,
            "feedbackActive": feedback,
            "heldByDwell": False,
            "candidatePolicy": policy,
        }

    if inp["incidentResolved"]:
        return result(
            "resolved",
            ENERGY_POLICY_LABELS["resolved"],
            "Incident resolved. Fixed-interval policy is inactive; transmissions and GNSS sampling stop. Historical data is preserved.",
            tx_interval_sec,
            gnss_interval_sec,
            False,
            False,
            False,
            False,
        )
    if inp["isTestBeacon"]:
        return result(
            "test-mode",
            ENERGY_POLICY_LABELS["test-mode"],
            f"Fixed-interval policy in test mode: test frames every {tx_interval_sec:.0f} s, GNSS off, no distress alert and no mission.",
            tx_interval_sec,
            gnss_interval_sec,
            True,
            False,
            False,
            False,
        )
    if inp["beaconStatus"] in ("standby", "offline"):
        return result(
            "standby",
            ENERGY_POLICY_LABELS["standby"],
            "Fixed-interval policy in standby: the beacon is armed but transmits nothing and does not sample GNSS.",
            tx_interval_sec,
            gnss_interval_sec,
            False,
            False,
            False,
            False,
        )
    if override_active:
        min_tx = round_to(clamp(config["minTxIntervalSec"], config["minTxIntervalSec"], config["maxTxIntervalSec"]), 1)
        return result(
            "emergency-acquisition",
            ENERGY_POLICY_LABELS["emergency-acquisition"],
            f"Fixed-interval mode with emergency override active: minimum safety bounds ({min_tx:.1f} s transmission, {round_to(min_gnss, 1):.1f} s GNSS) take priority.",
            min_tx,
            round_to(min_gnss, 1),
            True,
            True,
            True,
            False,
        )
    policy = "confirmed-distress" if inp["hasPositionFix"] else "emergency-acquisition"
    label = (
        "Confirmed distress tracking (fixed interval)"
        if inp["hasPositionFix"]
        else "Emergency acquisition (fixed interval)"
    )
    explanation = (
        f"Fixed-interval policy selected in System Settings. Transmission every {tx_interval_sec:.0f} s and GNSS every {gnss_interval_sec:.0f} s stay constant regardless of battery, uncertainty or reception. Adaptive controller is bypassed."
        if inp["hasPositionFix"]
        else f"Fixed-interval policy selected in System Settings. Transmission every {tx_interval_sec:.0f} s and GNSS every {gnss_interval_sec:.0f} s stay constant while awaiting a position fix."
    )
    return result(policy, label, explanation, tx_interval_sec, gnss_interval_sec, True, True, False, False)


def _collect_offsets(next_sec: float, interval_sec: float, dt_sec: float) -> tuple[list[float], float]:
    offsets: list[float] = []
    interval = max(1, interval_sec if math.isfinite(interval_sec) else 1)
    start = max(0, next_sec if math.isfinite(next_sec) else 0)
    dt = max(0, dt_sec)
    if start > dt + 1e-9:
        return offsets, start - dt
    t = start
    guard = 0
    while t <= dt + 1e-9 and guard < 1000:
        offsets.append(t)
        t += interval
        guard += 1
    return offsets, max(0, t - dt)


def _collect_prior_offsets(next_sec: float, interval_sec: float, duration_sec: float) -> list[float]:
    if not duration_sec > 0:
        return []
    interval = max(1, interval_sec if math.isfinite(interval_sec) else 1)
    nxt = max(0, next_sec if math.isfinite(next_sec) else 0)
    starts: list[float] = []
    start = nxt - interval
    guard = 0
    while start + duration_sec > 1e-9 and guard < 1000:
        starts.append(start)
        start -= interval
        guard += 1
    return starts


def build_tick_schedule(input_data: dict) -> dict:
    config = input_data["config"]
    dt = max(0, input_data["dtSec"])
    burst_sec = config["rfBurstDurationMs"] / 1000
    acq_sec = config["gnssAcquisitionDurationSec"]
    track_sec = config["gnssTrackingDurationSec"]

    if input_data["transmitting"]:
        tx_offsets, next_tx = _collect_offsets(
            input_data["nextTransmissionSec"], input_data["txIntervalSec"], dt
        )
    else:
        tx_offsets, next_tx = [], input_data["nextTransmissionSec"]
    if input_data["gnssEnabled"]:
        gnss_offsets, next_gnss = _collect_offsets(
            input_data["nextGnssSampleSec"], input_data["gnssSamplingIntervalSec"], dt
        )
    else:
        gnss_offsets, next_gnss = [], input_data["nextGnssSampleSec"]

    prior_tx = (
        _collect_prior_offsets(
            input_data["nextTransmissionSec"],
            input_data["txIntervalSec"],
            burst_sec + (config["feedbackWindowSec"] if input_data["feedbackActive"] else 0),
        )
        if input_data.get("hasPriorTransmission")
        else []
    )
    prior_gnss = (
        _collect_prior_offsets(
            input_data["nextGnssSampleSec"], input_data["gnssSamplingIntervalSec"], acq_sec + track_sec
        )
        if input_data.get("hasPriorGnss")
        else []
    )
    all_tx = [*prior_tx, *tx_offsets]
    all_gnss = [*prior_gnss, *gnss_offsets]
    intervals = {
        "rfTx": [{"start": o, "end": o + burst_sec} for o in all_tx],
        "gnssAcq": [{"start": o, "end": o + acq_sec} for o in all_gnss],
        "gnssTrack": [{"start": o + acq_sec, "end": o + acq_sec + track_sec} for o in all_gnss],
        "feedbackRx": (
            [{"start": o + burst_sec, "end": o + burst_sec + config["feedbackWindowSec"]} for o in all_tx]
            if input_data["feedbackActive"]
            else []
        ),
    }
    energy = compute_energy_for_intervals(intervals, config, dt)
    return {
        "txOffsetsSec": tx_offsets,
        "gnssOffsetsSec": gnss_offsets,
        "nextTransmissionSec": next_tx,
        "nextGnssSampleSec": next_gnss,
        "intervals": intervals,
        "energy": energy,
    }


def estimate_component_breakdown(config: dict, state: dict) -> list[dict]:
    burst_sec = config["rfBurstDurationMs"] / 1000
    acq_sec = config["gnssAcquisitionDurationSec"]
    track_sec = config["gnssTrackingDurationSec"]
    tx_interval = (
        max(burst_sec, state["txIntervalSec"])
        if state["transmitting"] and state["txIntervalSec"] > 0
        else math.inf
    )
    gnss_interval = (
        max(acq_sec + track_sec, state["gnssSamplingIntervalSec"])
        if state["gnssEnabled"] and state["gnssSamplingIntervalSec"] > 0
        else math.inf
    )
    rf_duty = min(1, burst_sec / tx_interval) if state["transmitting"] else 0
    acq_duty = min(1, acq_sec / gnss_interval) if state["gnssEnabled"] else 0
    track_duty = min(1, track_sec / gnss_interval) if state["gnssEnabled"] else 0
    feedback_duty = (
        min(1, config["feedbackWindowSec"] / tx_interval)
        if state["feedbackActive"] and state["transmitting"]
        else 0
    )
    mcu_active_duty = 1 - (1 - rf_duty) * (1 - acq_duty) * (1 - track_duty) * (1 - feedback_duty)
    mcu_sleep_duty = max(0, 1 - mcu_active_duty)

    rows = [
        {"key": "mcu-active", "label": "Microcontroller · active", "currentMa": config["mcuActiveMa"], "duty": mcu_active_duty, "assumption": "Awake during RF, GNSS and feedback windows (union)"},
        {"key": "mcu-sleep", "label": "Microcontroller · sleep", "currentMa": config["mcuSleepMa"], "duty": mcu_sleep_duty, "assumption": "Sleep current outside active windows"},
        {"key": "gnss-acq", "label": "GNSS acquisition", "currentMa": config["gnssAcquisitionMa"], "duty": acq_duty, "assumption": f"{config['gnssAcquisitionDurationSec']} s per sample"},
        {"key": "gnss-track", "label": "GNSS tracking", "currentMa": config["gnssTrackingMa"], "duty": track_duty, "assumption": f"{config['gnssTrackingDurationSec']} s after acquisition"},
        {"key": "rf", "label": "RF transmission", "currentMa": config["rfTransmitMa"], "duty": rf_duty, "assumption": f"{config['rfBurstDurationMs']} ms burst"},
        {"key": "receiver", "label": "Feedback receiver (hypothetical)", "currentMa": config["receiverCircuitMa"], "duty": feedback_duty, "assumption": f"{config['feedbackWindowSec']} s listening after each burst"},
        {"key": "standby", "label": "Standby electronics", "currentMa": config["standbyElectronicsMa"], "duty": 1, "assumption": "Always powered while battery has charge"},
    ]
    result = []
    for row in rows:
        avg_current = row["currentMa"] * row["duty"]
        result.append(
            {
                "key": row["key"],
                "label": row["label"],
                "currentMa": row["currentMa"],
                "dutyPercent": round_to(row["duty"] * 100, 3),
                "averageCurrentMa": round_to(avg_current, 4),
                "energyWhPerDay": round_to(energy_wh(avg_current * 24, config["batteryVoltageV"]), 4),
                "assumption": row["assumption"],
            }
        )
    return result


def _initial_policy_for(beacon: dict, config: dict, has_observations: bool) -> str:
    if beacon["status"] == "test" or beacon["mode"] == "test":
        return "test-mode"
    if beacon["status"] in ("standby", "offline"):
        return "standby"
    if beacon["batteryPercent"] <= config["lowBatteryThresholdPercent"] and has_observations:
        return "low-battery"
    return "confirmed-distress" if has_observations else "emergency-acquisition"


def create_beacon_energy_state(
    beacon: dict,
    raw_config: dict,
    now_ms: float,
    context: dict | None = None,
) -> dict:
    from .timeutil import to_iso, from_ms

    config = normalize_energy_config(raw_config)
    usable = usable_capacity_mah(config)
    percent = clamp(beacon["batteryPercent"] if math.isfinite(beacon["batteryPercent"]) else 100, 0, 100)
    remaining_mah = usable * (percent / 100)
    iso = to_iso(from_ms(now_ms))
    obs_count = max(0, math.floor((context or {}).get("observationsReceived") or 0))
    tx_count = max(obs_count, max(0, math.floor((context or {}).get("transmissions") or 0)))
    last_obs = (context or {}).get("lastObservationAt")
    policy = _initial_policy_for(beacon, config, obs_count > 0)
    acq_sec = config["gnssAcquisitionDurationSec"]
    track_sec = config["gnssTrackingDurationSec"]
    min_gnss = max(config["minGnssIntervalSec"], acq_sec + track_sec)
    gnss_interval = clamp(
        max(config["baseGnssSamplingIntervalSec"], min_gnss),
        min_gnss,
        max(min_gnss, config["maxGnssIntervalSec"]),
    )
    tx_interval = clamp(beacon["txIntervalSec"], config["minTxIntervalSec"], config["maxTxIntervalSec"])
    transmitting = policy not in ("standby", "resolved")
    gnss_enabled = transmitting and policy != "test-mode"
    burst_sec = config["rfBurstDurationMs"] / 1000
    tx_duty = min(1, burst_sec / max(1, tx_interval)) if transmitting else 0
    acq_duty = min(1, acq_sec / max(1, gnss_interval)) if gnss_enabled else 0
    track_duty = min(1, track_sec / max(1, gnss_interval)) if gnss_enabled else 0
    feedback_duty = (
        min(1, config["feedbackWindowSec"] / max(1, tx_interval))
        if transmitting and config["feedbackChannelEnabled"]
        else 0
    )
    mcu_duty = 1 - (1 - tx_duty) * (1 - acq_duty) * (1 - track_duty) * (1 - feedback_duty)
    average_current = (
        config["mcuActiveMa"] * mcu_duty
        + config["mcuSleepMa"] * (1 - mcu_duty)
        + config["gnssAcquisitionMa"] * acq_duty
        + config["gnssTrackingMa"] * track_duty
        + config["rfTransmitMa"] * tx_duty
        + config["receiverCircuitMa"] * feedback_duty
        + config["standbyElectronicsMa"]
    )
    if policy == "test-mode":
        explanation = "Initial scenario state: test mode. Test frames are logged but never raise a distress alert or mission."
    elif policy == "standby":
        explanation = "Initial scenario state: standby. The beacon is armed but not transmitting."
    elif policy == "low-battery":
        explanation = (
            f"Initial scenario state: low-battery conservation because state of charge {percent:.0f}% is below the {config['lowBatteryThresholdPercent']}% threshold."
        )
    elif policy == "confirmed-distress":
        explanation = "Initial scenario state: confirmed distress tracking with a known position."
    else:
        explanation = "Initial scenario state: emergency acquisition while awaiting a position fix."

    return {
        "beaconId": beacon["id"],
        "capacityMah": config["batteryCapacityMah"],
        "usableCapacityMah": round2(usable),
        "remainingMah": round_to(remaining_mah, 4),
        "batteryPercent": round2(percent),
        "policy": policy,
        "policyLabel": ENERGY_POLICY_LABELS[policy],
        "policyExplanation": explanation,
        "policySince": iso,
        "policySwitches": 0,
        "overrideActive": False,
        "feedbackActive": config["feedbackChannelEnabled"] and transmitting and policy != "test-mode",
        "transmitting": transmitting,
        "gnssEnabled": gnss_enabled,
        "txIntervalSec": round_to(tx_interval, 1),
        "gnssSamplingIntervalSec": round_to(gnss_interval, 1),
        "nextTransmissionSec": max(0, js_round(beacon["nextTransmissionSec"])) if transmitting else 0,
        "nextGnssSampleSec": max(0, js_round(min(5, gnss_interval))) if gnss_enabled else 0,
        "transmissions": tx_count,
        "observationsReceived": obs_count,
        "gnssSamples": 0,
        "cumulativeChargeMah": 0,
        "cumulativeEnergyWh": 0,
        "instantaneousPowerMw": round_to(power_mw(config["batteryVoltageV"], average_current), 3),
        "averageCurrentMa": round_to(average_current, 3),
        "averagePowerMw": round_to(power_mw(config["batteryVoltageV"], average_current), 3),
        "estimatedRemainingHours": estimated_remaining_hours(remaining_mah, average_current),
        "energyPerObservationWh": None,
        "depleted": remaining_mah <= 0,
        "lastTransmissionAt": beacon.get("lastTransmission"),
        "lastObservationAt": last_obs,
        "lastGnssSampleAt": last_obs,
        "lastAckAt": last_obs if config["feedbackChannelEnabled"] else None,
        "incidentResolved": False,
        "batteryHistory": [{"timestamp": iso, "percent": round2(percent), "policy": policy}],
        "timeline": [],
    }


def _create_sim_state(config: dict, strategy: str) -> dict:
    usable = usable_capacity_mah(config)
    return {
        "remainingMah": usable,
        "cumulativeChargeMah": 0,
        "policy": "emergency-acquisition",
        "policySinceMs": None,
        "policyChanges": 0,
        "txIntervalSec": config["baseTxIntervalSec"] if strategy == "fixed" else config["minTxIntervalSec"],
        "gnssIntervalSec": (
            max(config["baseGnssSamplingIntervalSec"], config["minGnssIntervalSec"])
            if strategy == "fixed"
            else config["minGnssIntervalSec"]
        ),
        "nextTxSec": 0,
        "nextGnssSec": 0,
        "transmissions": 0,
        "observations": 0,
        "lastObsTimeSec": None,
        "firstObsTimeSec": None,
        "maxGapSec": None,
        "sumGapSec": 0,
        "gapCount": 0,
        "lastGnssFixSec": None,
        "localized": False,
        "depletedAtSec": None,
        "sumUncertaintyKm": 0,
        "maxUncertaintyKm": 0,
        "uncertaintyKm": 0.6,
    }


def simulate_comparison_strategy(
    strategy: str,
    raw_config: dict,
    duration_hours: float | None = None,
) -> tuple[dict, list[dict]]:
    from .timeutil import to_iso, from_ms

    config = normalize_energy_config(raw_config)
    hours = max(0.01, duration_hours if duration_hours is not None else config["comparisonDurationHours"])
    duration_sec = int(hours * 3600 + 0.5)
    state = _create_sim_state(config, strategy)
    usable = usable_capacity_mah(config)
    fix_accuracy_km = 0.6
    series: list[dict] = []
    sample_every_sec = max(60, int(duration_sec / 72 + 0.5))

    def current_policy_input(t_sec: float) -> dict:
        now_ms = t_sec * 1000
        gap = (
            t_sec - state["lastObsTimeSec"]
            if config["feedbackChannelEnabled"] and state["lastObsTimeSec"] is not None
            else None
        )
        return {
            "nowMs": now_ms,
            "beaconStatus": "distress",
            "beaconMode": "active",
            "isTestBeacon": False,
            "incidentResolved": False,
            "batteryPercent": state_of_charge_percent(state["remainingMah"], usable),
            "depleted": state["remainingMah"] <= 0,
            "missionStatus": "searching" if config["feedbackChannelEnabled"] else None,
            "missionSeverity": "critical",
            "positionUncertaintyKm": state["uncertaintyKm"],
            "timeSinceLastReceptionSec": gap,
            "timeSinceLastGnssFixSec": (
                t_sec - state["lastGnssFixSec"] if state["lastGnssFixSec"] is not None else None
            ),
            "hasPositionFix": state["localized"],
            "receptionOpportunity": synthetic_reception_opportunity(now_ms, config),
            "previous": {
                "policy": state["policy"],
                "policySince": (
                    to_iso(from_ms(state["policySinceMs"]))
                    if state["policySinceMs"] is not None
                    else to_iso(from_ms(0))
                ),
                "txIntervalSec": state["txIntervalSec"],
                "gnssSamplingIntervalSec": state["gnssIntervalSec"],
            },
        }

    for t in range(duration_sec):
        if state["remainingMah"] <= 0 and state["depletedAtSec"] is None:
            state["depletedAtSec"] = t
        if state["remainingMah"] <= 0:
            decision = {
                "policy": state["policy"],
                "txIntervalSec": state["txIntervalSec"],
                "gnssSamplingIntervalSec": state["gnssIntervalSec"],
                "transmitting": False,
                "gnssEnabled": False,
                "overrideActive": False,
                "feedbackActive": False,
            }
        elif strategy == "fixed":
            decision = fixed_policy_decision(current_policy_input(t), config)
        else:
            decision = evaluate_energy_policy(current_policy_input(t), config)

        if decision["policy"] != state["policy"]:
            if strategy == "adaptive" and (state["policySinceMs"] is not None or t > 0):
                state["policyChanges"] += 1
            state["policy"] = decision["policy"]
            state["policySinceMs"] = t * 1000
        state["txIntervalSec"] = decision["txIntervalSec"]
        state["gnssIntervalSec"] = decision["gnssSamplingIntervalSec"]
        state["nextTxSec"] = min(state["nextTxSec"], decision["txIntervalSec"])
        state["nextGnssSec"] = min(state["nextGnssSec"], decision["gnssSamplingIntervalSec"])

        schedule = build_tick_schedule(
            {
                "nextTransmissionSec": state["nextTxSec"],
                "nextGnssSampleSec": state["nextGnssSec"],
                "dtSec": 1,
                "txIntervalSec": decision["txIntervalSec"],
                "gnssSamplingIntervalSec": decision["gnssSamplingIntervalSec"],
                "transmitting": decision["transmitting"] and state["remainingMah"] > 0,
                "gnssEnabled": decision["gnssEnabled"] and state["remainingMah"] > 0,
                "feedbackActive": decision["feedbackActive"] if strategy == "adaptive" else False,
                "hasPriorTransmission": state["transmissions"] > 0,
                "hasPriorGnss": state["lastGnssFixSec"] is not None,
                "config": config,
            }
        )
        state["remainingMah"] = max(0, state["remainingMah"] - schedule["energy"]["totalChargeMah"])
        state["cumulativeChargeMah"] += schedule["energy"]["totalChargeMah"]
        if state["remainingMah"] <= 0 and state["depletedAtSec"] is None:
            state["depletedAtSec"] = t + 1
        state["nextTxSec"] = schedule["nextTransmissionSec"]
        state["nextGnssSec"] = schedule["nextGnssSampleSec"]

        for offset in schedule["gnssOffsetsSec"]:
            sample_time = t + offset
            if state["lastGnssFixSec"] is None:
                state["localized"] = True
            state["lastGnssFixSec"] = sample_time
        for offset in schedule["txOffsetsSec"]:
            event_time = t + offset
            state["transmissions"] += 1
            attempt = state["transmissions"]
            received = synthetic_reception_success(config, "matched-comparison", attempt)
            if received:
                state["observations"] += 1
                if state["firstObsTimeSec"] is None:
                    state["firstObsTimeSec"] = event_time
                if state["lastObsTimeSec"] is not None:
                    gap = max(0, event_time - state["lastObsTimeSec"])
                    state["sumGapSec"] += gap
                    state["gapCount"] += 1
                    state["maxGapSec"] = gap if state["maxGapSec"] is None else max(state["maxGapSec"], gap)
                state["lastObsTimeSec"] = event_time

        elapsed_for_gap = (t + 1) if state["lastObsTimeSec"] is None else t + 1 - state["lastObsTimeSec"]
        state["uncertaintyKm"] = fix_accuracy_km + config["uncertaintyGrowthKmPerHour"] * (elapsed_for_gap / 3600)
        state["sumUncertaintyKm"] += state["uncertaintyKm"]
        state["maxUncertaintyKm"] = max(state["maxUncertaintyKm"], state["uncertaintyKm"])

        if (t + 1) % sample_every_sec == 0 or t == duration_sec - 1:
            point = {
                "hour": round_to((t + 1) / 3600, 3),
                "fixedPercent": 0,
                "adaptivePercent": 0,
                "fixedUncertaintyKm": 0,
                "adaptiveUncertaintyKm": 0,
            }
            if strategy == "fixed":
                point["fixedPercent"] = round2(state_of_charge_percent(state["remainingMah"], usable))
                point["fixedUncertaintyKm"] = round_to(state["uncertaintyKm"], 3)
                series.append(point)
            else:
                point["adaptivePercent"] = round2(state_of_charge_percent(state["remainingMah"], usable))
                point["adaptiveUncertaintyKm"] = round_to(state["uncertaintyKm"], 3)
                series.append(point)

    effective_duration_sec = (
        max(1, state["depletedAtSec"]) if state["depletedAtSec"] is not None else duration_sec
    )
    avg_current = (
        (state["cumulativeChargeMah"] * 3600) / effective_duration_sec if effective_duration_sec > 0 else 0
    )
    remaining_percent = state_of_charge_percent(state["remainingMah"], usable)
    metrics = {
        "strategy": strategy,
        "cumulativeEnergyWh": round_to(energy_wh(state["cumulativeChargeMah"], config["batteryVoltageV"]), 4),
        "remainingMah": round_to(state["remainingMah"], 3),
        "remainingPercent": round2(remaining_percent),
        "estimatedLifetimeHours": estimated_remaining_hours(state["remainingMah"], avg_current),
        "transmissions": state["transmissions"],
        "observations": state["observations"],
        "meanObservationIntervalSec": state["sumGapSec"] / state["gapCount"] if state["gapCount"] > 0 else None,
        "maxObservationGapSec": state["maxGapSec"],
        "detectionLatencySec": state["firstObsTimeSec"],
        "updateLatencySec": state["sumGapSec"] / state["gapCount"] if state["gapCount"] > 0 else None,
        "finalPositionUncertaintyKm": round_to(state["uncertaintyKm"], 3),
        "maxPositionUncertaintyKm": round_to(state["maxUncertaintyKm"], 3),
        "meanPositionUncertaintyKm": round(state["sumUncertaintyKm"] / max(1, duration_sec), 3),
        "finalPolicy": state["policy"],
        "policyChanges": state["policyChanges"] if strategy == "adaptive" else 0,
    }
    return metrics, series


_comparison_cache: dict[str, dict] = {}


def run_energy_comparison(raw_config: dict, now_ms: float) -> dict:
    from .timeutil import to_iso, from_ms

    config = normalize_energy_config(raw_config)
    key = json.dumps(config, sort_keys=True)
    cached = _comparison_cache.get(key)
    if cached is None:
        fixed, fixed_series = simulate_comparison_strategy("fixed", config)
        adaptive, adaptive_series = simulate_comparison_strategy("adaptive", config)
        length = min(len(fixed_series), len(adaptive_series))
        combined = []
        for i in range(length):
            combined.append(
                {
                    "hour": fixed_series[i]["hour"],
                    "fixedPercent": fixed_series[i]["fixedPercent"],
                    "adaptivePercent": adaptive_series[i]["adaptivePercent"],
                    "fixedUncertaintyKm": fixed_series[i]["fixedUncertaintyKm"],
                    "adaptiveUncertaintyKm": adaptive_series[i]["adaptiveUncertaintyKm"],
                }
            )
        savings = energy_savings_percent(fixed["cumulativeEnergyWh"], adaptive["cumulativeEnergyWh"])
        cached = {
            "baseline": fixed,
            "adaptive": adaptive,
            "energySavingsPercent": None if savings is None else round2(savings),
            "durationHours": config["comparisonDurationHours"],
            "notice": (
                "Fair comparison model: same battery, component assumptions, initial conditions, simulation "
                "duration and matched synthetic reception sequence. The adaptive side uses the configured "
                "controller and pays the feedback channel cost when enabled. Fixed and adaptive outcomes "
                "depend on the configured assumptions and are not measured savings."
            ),
            "equations": ENERGY_EQUATIONS,
            "series": combined,
        }
        if len(_comparison_cache) >= 8:
            _comparison_cache.pop(next(iter(_comparison_cache)))
        _comparison_cache[key] = cached
    return {**cached, "generatedAt": to_iso(from_ms(now_ms))}


def build_energy_snapshot(raw_config: dict, states: list[dict], now_ms: float) -> dict:
    config = normalize_energy_config(raw_config)
    return {
        "config": config,
        "states": states,
        "comparison": run_energy_comparison(config, now_ms),
        "modelNotice": ENERGY_MODEL_NOTICE,
        "equations": ENERGY_EQUATIONS,
        "assumptions": ENERGY_ASSUMPTIONS,
    }


def energy_timeline_event(
    now_ms: float, seq: int, kind: str, label: str, detail: str
) -> dict:
    from .timeutil import to_iso, from_ms

    return {
        "id": f"en-{js_round(now_ms)}-{seq}",
        "timestamp": to_iso(from_ms(now_ms)),
        "kind": kind,
        "label": label,
        "detail": detail,
    }


def clamp_battery_percent(value: float) -> float:
    return clamp(value, 0, 100) if math.isfinite(value) else 0
