"""Simulation tick ported from frontend/src/services/simulation.ts.

advance_snapshot is pure with respect to the previous snapshot: it returns a new
snapshot dict. Values are synthetic (ground payload replica). Operator commands
belong to Phase 2 and are not implemented here.
"""

from __future__ import annotations

import copy
import math
import random
from datetime import datetime, timedelta

from ..utils import energy as energy_mod
from ..utils.drift import (
    FORECAST_HOURS,
    compute_drift_prediction,
    environment_drift_inputs,
    normalize_drift_inputs,
)
from ..utils.estimation import (
    estimate_velocity_from_observations,
    is_plausible_next_observation,
    latest_observation,
    observations_for,
    round_observation_position,
)
from ..utils.geo import bearing_deg, distance_km, offset_point
from ..utils.numbers import clamp, js_round, round1, round2, round4, round5
from ..utils.power import build_power_analytics
from ..utils.rescue import (
    estimate_interception,
    is_mission_closed,
    mission_timeline_entry,
)
from ..utils.timeutil import from_ms, to_iso, to_ms

RSSI_TARGET = {
    "EPIRB-IND-04172": -103.8,
    "EPIRB-IND-07733": -116.6,
    "PLB-IND-11029": -91.7,
    "EPIRB-IND-05208": -101.5,
}
SNR_TARGET = {
    "EPIRB-IND-04172": 9.8,
    "EPIRB-IND-07733": 2.6,
    "PLB-IND-11029": 14.1,
    "EPIRB-IND-05208": 11.2,
}

MAX_EVENTS = 40
MAX_RF_HISTORY = 16
MAX_SERIES = 40
MAX_NOTIFICATIONS = 14
MAX_OBSERVATIONS = 80
MAX_OBSERVATION_SPEED_KNOTS = 15


def is_test_frame(beacon: dict) -> bool:
    return beacon["status"] == "test" or beacon["mode"] == "test"


def build_assumptions(inputs: dict) -> list[str]:
    return [
        f"Drift = ocean current toward {str(js_round(inputs['currentToDirectionDeg'])).zfill(3)}° "
        f"({inputs['currentSpeedKnots']:.1f} kn) + leeway {inputs['leewayPercent']:.1f}% of wind toward "
        f"{str(js_round(inputs['windToDirectionDeg'])).zfill(3)}° ({inputs['windSpeedKnots']:.0f} kn). "
        "Vectors add east/north; 1 kn = 1.852 km/h.",
        "Origin is the latest estimated position from decoded position observations (simulated).",
        "Observed vessel velocity is not added to the environmental drift forecast, so environmental motion is not counted twice.",
        "Uncertainty combines initial fix uncertainty (accuracy ÷ √observation count) with forecast error that grows with horizon and drift distance.",
        "Synthetic model for the prototype. Not a certified SAR drift system.",
    ]


def _energy_config_of(snapshot: dict) -> dict:
    energy = snapshot.get("energy")
    return energy_mod.normalize_energy_config(
        energy["config"] if energy and energy.get("config") else energy_mod.DEFAULT_ENERGY_CONFIG
    )


def _rescaled_energy_state(state: dict, old_config: dict, new_config: dict) -> dict:
    old_usable = energy_mod.usable_capacity_mah(old_config)
    new_usable = energy_mod.usable_capacity_mah(new_config)
    soc = state["remainingMah"] / old_usable if old_usable > 0 else state["batteryPercent"] / 100
    ratio = max(0, min(1, soc if math.isfinite(soc) else 0))
    remaining = 0 if state["depleted"] else max(0, new_usable * ratio)
    out = dict(state)
    out.update(
        {
            "capacityMah": new_config["batteryCapacityMah"],
            "usableCapacityMah": round2(new_usable),
            "remainingMah": round4(remaining),
            "batteryPercent": round2(energy_mod.state_of_charge_percent(remaining, new_usable)),
            "depleted": state["depleted"] or remaining <= 0,
        }
    )
    return out


def _refresh_state_power_estimate(state: dict, config: dict) -> dict:
    rows = energy_mod.estimate_component_breakdown(config, state)
    average_current = sum(r["averageCurrentMa"] for r in rows)
    out = dict(state)
    out.update(
        {
            "averageCurrentMa": round2(average_current),
            "averagePowerMw": round2(energy_mod.power_mw(config["batteryVoltageV"], average_current)),
            "instantaneousPowerMw": round2(energy_mod.power_mw(config["batteryVoltageV"], average_current)),
            "estimatedRemainingHours": energy_mod.estimated_remaining_hours(
                state["remainingMah"], average_current
            ),
        }
    )
    return out


def _policy_inputs_for_beacon(
    snapshot: dict,
    beacon: dict,
    state: dict,
    config: dict,
    now_ms: float,
) -> dict:
    mission = next((m for m in snapshot["missions"] if m["vesselId"] == beacon.get("vesselId")), None)
    open_mission = mission if mission and not is_mission_closed(mission["status"]) else None
    prediction = next(
        (p for p in snapshot["driftPredictions"] if p["vesselId"] == beacon.get("vesselId")), None
    )
    six_hour = next((p for p in (prediction or {}).get("points", []) if p["hours"] == 6), None)
    first_point = (prediction or {}).get("points", [])[0] if (prediction or {}).get("points") else None
    uncertainty_km = (
        (open_mission["searchAreaRadiusKm"] if open_mission else None)
        or (six_hour["uncertaintyKm"] if six_hour else None)
        or (first_point["uncertaintyKm"] if first_point else None)
        or 1
    )
    has_fix = state["lastGnssSampleAt"] is not None
    feedback_available = config["feedbackChannelEnabled"]
    return {
        "nowMs": now_ms,
        "beaconStatus": beacon["status"],
        "beaconMode": beacon["mode"],
        "isTestBeacon": is_test_frame(beacon),
        "incidentResolved": state["incidentResolved"],
        "batteryPercent": state["batteryPercent"],
        "depleted": state["depleted"] or state["remainingMah"] <= 0,
        "missionStatus": open_mission["status"] if feedback_available and open_mission else None,
        "missionSeverity": open_mission["severity"] if open_mission else (mission["severity"] if mission else None),
        "positionUncertaintyKm": uncertainty_km,
        "timeSinceLastReceptionSec": (
            max(0, (now_ms - to_ms_from_iso(state["lastObservationAt"]))) / 1000
            if feedback_available and state["lastObservationAt"]
            else None
        ),
        "timeSinceLastGnssFixSec": (
            max(0, (now_ms - to_ms_from_iso(state["lastGnssSampleAt"]))) / 1000
            if has_fix and state["lastGnssSampleAt"]
            else None
        ),
        "hasPositionFix": has_fix,
        "receptionOpportunity": energy_mod.synthetic_reception_opportunity(now_ms, config),
        "previous": {
            "policy": state["policy"],
            "policySince": state["policySince"],
            "txIntervalSec": state["txIntervalSec"],
            "gnssSamplingIntervalSec": state["gnssSamplingIntervalSec"],
        },
    }


def to_ms_from_iso(value: str) -> int:
    from ..utils.timeutil import parse_iso

    return to_ms(parse_iso(value))


def _beacon_with_energy(beacon: dict, state: dict, config: dict) -> dict:
    depleted = state["depleted"] or state["remainingMah"] <= 0
    out = dict(beacon)
    out.update(
        {
            "batteryPercent": round2(state["batteryPercent"]),
            "batteryCapacityMah": state["capacityMah"],
            "txIntervalSec": state["txIntervalSec"],
            "burstDurationMs": config["rfBurstDurationMs"],
            "nextTransmissionSec": max(0, js_round(state["nextTransmissionSec"])),
            "lastTransmission": state["lastTransmissionAt"] or beacon["lastTransmission"],
        }
    )
    if depleted and beacon["status"] == "distress":
        out["status"] = "offline"
        out["mode"] = "sleep"
    return out


def _observation_note_for_beacon(snapshot: dict, beacon: dict) -> dict:
    stamps = sorted(o["timestamp"] for o in snapshot.get("observations") or [] if o["beaconId"] == beacon["id"])
    return {
        "count": len(stamps),
        "txCount": len([r for r in snapshot.get("rfHistory") or [] if r["beaconId"] == beacon["id"]]),
        "last": stamps[-1] if stamps else None,
    }


def _energy_states_for_snapshot(prev: dict, now_ms: float) -> list[dict]:
    config = _energy_config_of(prev)
    existing = (prev.get("energy") or {}).get("states") or []
    states = []
    for beacon in prev["beacons"]:
        prior = next((s for s in existing if s["beaconId"] == beacon["id"]), None)
        if prior:
            clone = copy.deepcopy(prior)
            clone["timeline"] = list(prior["timeline"])
            clone["batteryHistory"] = list(prior["batteryHistory"])
            states.append(clone)
        else:
            obs = _observation_note_for_beacon(prev, beacon)
            states.append(
                energy_mod.create_beacon_energy_state(
                    beacon,
                    config,
                    now_ms,
                    {
                        "observationsReceived": obs["count"],
                        "transmissions": obs["txCount"],
                        "lastObservationAt": obs["last"],
                    },
                )
            )
    return states


def _build_forecast(
    prev: dict,
    vessel_id: str,
    beacon_id: str,
    now: datetime,
    opts: dict | None = None,
) -> dict | None:
    opts = opts or {}
    vessel = next((v for v in prev["vessels"] if v["id"] == vessel_id), None)
    source_observations = opts.get("observations")
    if source_observations is None:
        source_observations = prev.get("observations") or []
    latest = latest_observation(source_observations, vessel_id, beacon_id)
    origin = opts.get("origin")
    if origin is None:
        if latest:
            origin = {"lat": latest["lat"], "lon": latest["lon"]}
        elif vessel:
            origin = {
                "lat": vessel["lastKnownPosition"]["lat"],
                "lon": vessel["lastKnownPosition"]["lon"],
            }
    if not origin:
        return None

    existing = next((p for p in prev["driftPredictions"] if p["vesselId"] == vessel_id), None)
    raw_inputs = opts.get("inputs")
    if raw_inputs is None:
        raw_inputs = (
            existing.get("inputs")
            if existing and existing.get("inputs")
            else environment_drift_inputs(
                prev["environment"], (existing or {}).get("leewayPercent", 3.5)
            )
        )
    inputs = normalize_drift_inputs(raw_inputs)
    initial_uncertainty = opts.get("accuracyKm")
    if initial_uncertainty is None:
        if latest:
            initial_uncertainty = latest["accuracyKm"]
        elif vessel:
            initial_uncertainty = vessel["lastKnownPosition"]["accuracyKm"]
        else:
            initial_uncertainty = 0.5
    observation_count = max(1, len(observations_for(source_observations, vessel_id, beacon_id)))

    return compute_drift_prediction(
        {
            "vesselId": vessel_id,
            "beaconId": beacon_id or (existing or {}).get("beaconId", ""),
            "generatedAt": to_iso(now),
            "model": opts.get("model") or (existing or {}).get("model") or "Leeway ensemble (synthetic, 500 members)",
            "modelVersion": (existing or {}).get("modelVersion") or "v0.4-sim",
            "origin": origin,
            "hours": FORECAST_HOURS,
            "initialUncertaintyKm": initial_uncertainty,
            "observationCount": observation_count,
            "assumptions": build_assumptions(inputs),
        },
        inputs,
        now,
    )


def _update_mission_search_radius(missions: list[dict], vessel_id: str, prediction: dict) -> list[dict]:
    points = prediction["points"]
    six_hour = next((p for p in points if p["hours"] == 6), None)
    radius = six_hour["uncertaintyKm"] if six_hour else (points[-1]["uncertaintyKm"] if points else 0)
    return [
        {**m, "searchAreaRadiusKm": radius}
        if m["vesselId"] == vessel_id and not is_mission_closed(m["status"])
        else m
        for m in missions
    ]


def _sync_mission_assets(missions: list[dict], rescue_assets: list[dict]) -> list[dict]:
    return [
        {**m, "assets": [a for a in rescue_assets if a.get("assignedMissionId") == m["id"]]}
        for m in missions
    ]


def _with_series_sample(prev: dict, beacon_id: str, sample: dict) -> dict:
    series_map = dict(prev.get("rfStrengthByBeacon") or {})
    existing = series_map.get(beacon_id)
    if existing is None and beacon_id == prev["power"]["beaconId"]:
        existing = prev["rfStrengthSeries"]
    existing = existing or []
    series_map[beacon_id] = [*existing[-(MAX_SERIES - 1):], sample]
    return series_map


def advance_snapshot(
    prev: dict,
    now: datetime,
    dt_sec: float = 2.0,
    noise_db: float = 1.0,
    rng: random.Random | None = None,
) -> dict:
    rng = rng or random.Random()
    iso = to_iso(now)
    now_ms = now.timestamp() * 1000
    hours = dt_sec / 3600

    def jitter(scale: float = 1.0) -> float:
        return (rng.random() * 2 - 1) * scale * noise_db

    snap = copy.deepcopy(prev)
    new_events: list[dict] = []

    def push_event(category: str, severity: str, message: str, source: str, event_ms: float | None = None) -> None:
        stamp = to_iso(from_ms(event_ms)) if event_ms is not None else iso
        new_events.append(
            {
                "id": f"ev-{js_round(now_ms)}-{len(new_events)}",
                "timestamp": stamp,
                "category": category,
                "severity": severity,
                "message": message,
                "source": source,
            }
        )

    rf_history = snap["rfHistory"]
    rf_strength_series = snap["rfStrengthSeries"]
    rf_strength_by_beacon = snap.get("rfStrengthByBeacon") or {}
    packets_received = snap["receiver"]["packetsReceived"]
    packets_decoded = snap["receiver"]["packetsDecoded"]
    packets_dropped = snap["receiver"]["packetsDropped"]
    observations = snap.get("observations") or []
    drift_predictions = snap["driftPredictions"]
    pending_observations: list[dict] = []

    # Vessels move along the existing forecast.
    vessels_moved: list[dict] = []
    for v in snap["vessels"]:
        prediction = next((p for p in snap["driftPredictions"] if p["vesselId"] == v["id"]), None)
        moved = {"lat": v["lastKnownPosition"]["lat"], "lon": v["lastKnownPosition"]["lon"]}
        if v["status"] in ("distressed", "adrift") and prediction:
            km = prediction["totalDriftKnots"] * 1.852 * hours
            moved = offset_point(v["lastKnownPosition"], prediction["driftHeadingDeg"], km)
        elif v["status"] == "rescue-en-route":
            km = v["speedKnots"] * 1.852 * hours
            moved = offset_point(v["lastKnownPosition"], v["headingDeg"], km)
        last = dict(v["lastKnownPosition"])
        last.update(
            {
                "lat": round5(moved["lat"]),
                "lon": round5(moved["lon"]),
                "timestamp": iso,
            }
        )
        vessels_moved.append({**v, "lastKnownPosition": last})

    energy_config = _energy_config_of(snap)
    prior_energy_states = (snap.get("energy") or {}).get("states") or []
    next_energy_states: list[dict] = []
    beacons: list[dict] = []

    for b in snap["beacons"]:
        prior_state = next((s for s in prior_energy_states if s["beaconId"] == b["id"]), None)
        if prior_state:
            state = copy.deepcopy(prior_state)
            state["timeline"] = list(prior_state["timeline"])
            state["batteryHistory"] = list(prior_state["batteryHistory"])
        else:
            obs_note = _observation_note_for_beacon(snap, b)
            state = energy_mod.create_beacon_energy_state(
                b,
                energy_config,
                now_ms,
                {
                    "observationsReceived": obs_note["count"],
                    "transmissions": obs_note["txCount"],
                    "lastObservationAt": obs_note["last"],
                },
            )

        state = _rescaled_energy_state(state, energy_config, energy_config)
        policy_inputs = _policy_inputs_for_beacon(snap, b, state, energy_config, now_ms)
        decision = (
            energy_mod.fixed_policy_decision(policy_inputs, energy_config)
            if energy_config["policyMode"] == "fixed"
            else energy_mod.evaluate_energy_policy(policy_inputs, energy_config)
        )

        if decision["policy"] != state["policy"]:
            event = energy_mod.energy_timeline_event(
                now_ms,
                len(state["timeline"]),
                "override" if decision["overrideActive"] else "policy",
                f"Policy: {decision['policyLabel']}",
                decision["explanation"],
            )
            state["timeline"] = [event, *state["timeline"]][:80]
            state["policy"] = decision["policy"]
            state["policySince"] = iso
            state["policySwitches"] += 1
            tx_label = f"{decision['txIntervalSec']} s" if decision["transmitting"] else "off"
            gnss_label = (
                f"{decision['gnssSamplingIntervalSec']} s" if decision["gnssEnabled"] else "off"
            )
            override_label = " (emergency override)" if decision["overrideActive"] else ""
            push_event(
                "power",
                "warning" if decision["policy"] in ("low-battery", "emergency-acquisition") else "info",
                f"{b['id']} energy policy → {decision['policyLabel']}{override_label} · TX {tx_label} · GNSS {gnss_label}",
                "ENERGY-SIM",
            )
        state["policyLabel"] = decision["policyLabel"]
        state["policyExplanation"] = decision["explanation"]
        state["overrideActive"] = decision["overrideActive"]
        state["feedbackActive"] = decision["feedbackActive"]
        state["txIntervalSec"] = decision["txIntervalSec"]
        state["gnssSamplingIntervalSec"] = decision["gnssSamplingIntervalSec"]
        state["transmitting"] = decision["transmitting"] and not state["depleted"] and state["remainingMah"] > 0
        state["gnssEnabled"] = decision["gnssEnabled"] and not state["depleted"] and state["remainingMah"] > 0
        if state["transmitting"]:
            state["nextTransmissionSec"] = min(
                max(0, state["nextTransmissionSec"]), math.ceil(decision["txIntervalSec"])
            )
        else:
            state["nextTransmissionSec"] = 0
        if state["gnssEnabled"]:
            state["nextGnssSampleSec"] = min(
                max(0, state["nextGnssSampleSec"]), math.ceil(decision["gnssSamplingIntervalSec"])
            )
        else:
            state["nextGnssSampleSec"] = 0

        schedule = energy_mod.build_tick_schedule(
            {
                "nextTransmissionSec": state["nextTransmissionSec"],
                "nextGnssSampleSec": state["nextGnssSampleSec"],
                "dtSec": dt_sec,
                "txIntervalSec": state["txIntervalSec"],
                "gnssSamplingIntervalSec": state["gnssSamplingIntervalSec"],
                "transmitting": state["transmitting"],
                "gnssEnabled": state["gnssEnabled"],
                "feedbackActive": state["feedbackActive"],
                "hasPriorTransmission": state["transmissions"] > 0,
                "hasPriorGnss": state["gnssSamples"] > 0,
                "config": energy_config,
            }
        )

        charge_used = schedule["energy"]["totalChargeMah"]
        previous_remaining = state["remainingMah"]
        state["remainingMah"] = max(0, state["remainingMah"] - charge_used)
        actual_charge_used = min(charge_used, previous_remaining)
        state["cumulativeChargeMah"] += actual_charge_used
        state["cumulativeEnergyWh"] = (state["cumulativeChargeMah"] * energy_config["batteryVoltageV"]) / 1000
        state["batteryPercent"] = round2(
            energy_mod.state_of_charge_percent(state["remainingMah"], state["usableCapacityMah"])
            if state["usableCapacityMah"] > 0
            else 0
        )
        state["averageCurrentMa"] = round2(schedule["energy"]["averageCurrentMa"])
        state["averagePowerMw"] = round2(schedule["energy"]["averagePowerMw"])
        state["instantaneousPowerMw"] = round2(schedule["energy"]["instantaneousPowerMw"])
        state["estimatedRemainingHours"] = energy_mod.estimated_remaining_hours(
            state["remainingMah"], state["averageCurrentMa"]
        )
        state["nextTransmissionSec"] = schedule["nextTransmissionSec"]
        state["nextGnssSampleSec"] = schedule["nextGnssSampleSec"]
        if state["remainingMah"] <= 0 and not state["depleted"]:
            state["depleted"] = True
            state["transmitting"] = False
            state["gnssEnabled"] = False
            event = energy_mod.energy_timeline_event(
                now_ms,
                len(state["timeline"]),
                "depleted",
                "Battery depleted",
                "Remaining usable charge reached 0 mAh. Transmissions and GNSS sampling stopped. Capacity is clamped at zero.",
            )
            state["timeline"] = [event, *state["timeline"]][:80]
            push_event(
                "power",
                "critical",
                f"{b['id']} battery depleted · transmissions and GNSS stopped · simulated model",
                "ENERGY-SIM",
            )
        state["batteryHistory"] = [
            *state["batteryHistory"],
            {"timestamp": iso, "percent": state["batteryPercent"], "policy": state["policy"]},
        ][-180:]

        for offset in schedule["gnssOffsetsSec"]:
            event_ms = max(0, now_ms - (dt_sec - offset) * 1000)
            state["gnssSamples"] += 1
            state["lastGnssSampleAt"] = to_iso(from_ms(event_ms))
            event = energy_mod.energy_timeline_event(
                event_ms,
                len(state["timeline"]),
                "gnss",
                f"GNSS sample #{state['gnssSamples']}",
                f"Acquisition {energy_config['gnssAcquisitionDurationSec']} s + tracking "
                f"{energy_config['gnssTrackingDurationSec']} s · local fix refreshed "
                f"({state['gnssSamplingIntervalSec']} s schedule)",
            )
            state["timeline"] = [event, *state["timeline"]][:80]

        signal_strength_dbm = b["signalStrengthDbm"]
        snr_db = b["snrDb"]

        for offset in schedule["txOffsetsSec"]:
            event_ms = max(0, now_ms - (dt_sec - offset) * 1000)
            event_iso = to_iso(from_ms(event_ms))
            state["transmissions"] += 1
            state["lastTransmissionAt"] = event_iso
            attempt = state["transmissions"]
            event = energy_mod.energy_timeline_event(
                event_ms,
                len(state["timeline"]),
                "tx",
                f"Transmission #{attempt} · {state['policyLabel']}",
                f"{energy_config['rfBurstDurationMs']} ms burst"
                + (
                    f" + {energy_config['feedbackWindowSec']} s hypothetical feedback listen"
                    if state["feedbackActive"]
                    else ""
                ),
            )
            state["timeline"] = [event, *state["timeline"]][:80]

            received = energy_mod.synthetic_reception_success(energy_config, b["id"], attempt)
            if not received:
                event = energy_mod.energy_timeline_event(
                    event_ms,
                    len(state["timeline"]),
                    "tx",
                    f"Not received #{attempt} · synthetic reception model",
                    "The synthetic reception model did not receive this burst. No RF log entry, packet or position observation was created.",
                )
                state["timeline"] = [event, *state["timeline"]][:80]
                continue

            rssi_target = RSSI_TARGET.get(b["id"], b["signalStrengthDbm"])
            snr_target = SNR_TARGET.get(b["id"], b["snrDb"])
            signal_strength_dbm = round1(clamp(rssi_target + jitter(1.4), rssi_target - 3.2, rssi_target + 3.2))
            snr_db = round1(clamp(snr_target + jitter(0.9), snr_target - 2.2, snr_target + 2.2))

            roll = rng.random()
            status = "decoded"
            if not is_test_frame(b) and b["snrDb"] < 5:
                status = "crc-error" if roll < 0.45 else ("partial" if roll < 0.8 else "decoded")
            elif roll < 0.08:
                status = "partial"

            packets_received += 1
            if status == "decoded":
                packets_decoded += 1
            if status == "crc-error":
                packets_dropped += 1

            rf_observation = {
                "id": f"rf-{js_round(event_ms)}-{b['shortId']}-{attempt}",
                "timestamp": event_iso,
                "beaconId": b["id"],
                "frequencyMhz": round4(b["frequencyMhz"] + (rng.random() - 0.5) * 0.0006),
                "rssiDbm": signal_strength_dbm,
                "snrDb": snr_db,
                "elevationDeg": round1(35 + rng.random() * 35),
                "durationMs": b["burstDurationMs"],
                "frames": 2 if status == "decoded" else (1 if status == "partial" else 0),
                "status": status,
            }
            rf_history = [rf_observation, *rf_history][:MAX_RF_HISTORY]

            sample = {
                "time": event_iso[11:19],
                "timestamp": event_iso,
                "rssiDbm": signal_strength_dbm,
                "snrDb": snr_db,
            }
            rf_strength_by_beacon = _with_series_sample(
                {**snap, "rfStrengthByBeacon": rf_strength_by_beacon}, b["id"], sample
            )
            if b["id"] == snap["power"]["beaconId"]:
                rf_strength_series = [*rf_strength_series[-(MAX_SERIES - 1):], sample]

            if is_test_frame(b):
                push_event(
                    "signal",
                    "info",
                    f"Test burst received from {b['id']} · SNR {snr_db:.1f} dB · no alert raised",
                    "GS-REPLICA-01",
                )
            elif b["status"] == "distress":
                incident = next(
                    (s for s in snap["distressSignals"] if s["beaconId"] == b["id"] and s["status"] != "false-alarm"),
                    None,
                )
                if status == "decoded":
                    message = (
                        f"Burst received from {b['id']} · RSSI {signal_strength_dbm:.1f} dBm · SNR {snr_db:.1f} dB · decoded"
                        + (f" · incident {incident['id']}" if incident else "")
                    )
                elif status == "partial":
                    message = f"Partial burst from {b['id']} · SNR {snr_db:.1f} dB · position field intact"
                else:
                    message = f"CRC error on burst from {b['id']} · SNR {snr_db:.1f} dB · frame dropped"
                push_event("signal", "info" if status == "decoded" else "warning", message, "GS-REPLICA-01")

                if incident and status in ("decoded", "partial"):
                    vessel_moved = next((v for v in vessels_moved if v["id"] == b.get("vesselId")), None)
                    if vessel_moved:
                        accuracy_km = (0.4 if snr_db >= 7 else 0.8) if status == "decoded" else 1.4
                        noisy = offset_point(
                            {
                                "lat": vessel_moved["lastKnownPosition"]["lat"],
                                "lon": vessel_moved["lastKnownPosition"]["lon"],
                            },
                            rng.random() * 360,
                            rng.random() * accuracy_km * 0.2,
                        )
                        pos = round_observation_position(noisy)
                        last_obs = latest_observation(observations, vessel_moved["id"], b["id"])
                        plausible = is_plausible_next_observation(
                            last_obs,
                            {"lat": pos["lat"], "lon": pos["lon"], "timestamp": event_iso},
                            MAX_OBSERVATION_SPEED_KNOTS,
                        )
                        if plausible["ok"]:
                            fix = {
                                "id": f"obs-{js_round(event_ms)}-{b['shortId']}-{attempt}",
                                "timestamp": event_iso,
                                "beaconId": b["id"],
                                "vesselId": vessel_moved["id"],
                                "lat": pos["lat"],
                                "lon": pos["lon"],
                                "accuracyKm": accuracy_km,
                                "source": f"{b['id']} · decoded GNSS burst (simulated)",
                                "signalId": incident["id"],
                                "kind": "gnss",
                            }
                            observations = [fix, *observations][:MAX_OBSERVATIONS]
                            pending_observations.append(fix)
                            state["observationsReceived"] += 1
                            state["lastObservationAt"] = event_iso
                            if state["feedbackActive"]:
                                state["lastAckAt"] = event_iso
                            event = energy_mod.energy_timeline_event(
                                event_ms,
                                len(state["timeline"]),
                                "received",
                                f"Observation #{state['observationsReceived']} received",
                                f"{pos['lat']:.4f}° N, {pos['lon']:.4f}° E · ±{accuracy_km:.1f} km · "
                                f"{state['transmissions']} transmitted burst(s) · "
                                + (
                                    "acknowledgement sent on hypothetical feedback channel"
                                    if state["feedbackActive"]
                                    else "no feedback channel: beacon does not know this burst was received"
                                ),
                            )
                            state["timeline"] = [event, *state["timeline"]][:80]
                            fix_number = len(observations_for(observations, vessel_moved["id"], b["id"]))
                            push_event(
                                "signal",
                                "info",
                                f"Position fix #{fix_number} logged from {b['id']} · {pos['lat']:.4f}° N, "
                                f"{pos['lon']:.4f}° E · ±{accuracy_km:.1f} km · forecast refresh (simulated)",
                                "DRIFT-SIM",
                            )
                        else:
                            push_event(
                                "signal",
                                "warning",
                                f"Position fix from {b['id']} rejected "
                                f"({'duplicate timestamp' if plausible.get('reason') == 'duplicate' else 'implausible jump'}) · trajectory unchanged",
                                "DRIFT-SIM",
                            )

        state["energyPerObservationWh"] = (
            state["cumulativeEnergyWh"] / state["observationsReceived"]
            if state["observationsReceived"] > 0
            else None
        )
        next_energy_states.append(state)
        beacons.append(_beacon_with_energy(b, state, energy_config))

    # Observations -> vessel estimate + forecast.
    vessels = vessels_moved
    refreshed_forecasts: dict[str, dict] = {}
    for fix in pending_observations:
        vessel = next((v for v in vessels if v["id"] == fix["vesselId"]), None)
        if not vessel:
            continue
        source = f"{fix['beaconId']} · GNSS-encoded position (simulated)"
        vessels = [
            {**v, "lastKnownPosition": {**v["lastKnownPosition"], "lat": fix["lat"], "lon": fix["lon"], "timestamp": fix["timestamp"], "accuracyKm": fix["accuracyKm"], "source": source}}
            if v["id"] == vessel["id"]
            else v
            for v in vessels
        ]
        vessel_obs = observations_for(observations, vessel["id"], fix["beaconId"])
        velocity = estimate_velocity_from_observations(vessel_obs)
        if velocity["basis"] == "observations":
            vessels = [
                {**v, "speedKnots": velocity["speedKnots"], "headingDeg": velocity["headingDeg"]}
                if v["id"] == vessel["id"]
                else v
                for v in vessels
            ]
        state_for_forecast = {**snap, "vessels": vessels, "observations": observations, "driftPredictions": drift_predictions}
        prediction = _build_forecast(
            state_for_forecast,
            vessel["id"],
            fix["beaconId"],
            now,
            {
                "origin": {"lat": fix["lat"], "lon": fix["lon"]},
                "accuracyKm": fix["accuracyKm"],
                "observations": observations,
            },
        )
        if prediction:
            if any(p["vesselId"] == vessel["id"] for p in drift_predictions):
                drift_predictions = [
                    prediction if p["vesselId"] == vessel["id"] else p for p in drift_predictions
                ]
            else:
                drift_predictions = [*drift_predictions, prediction]
            refreshed_forecasts[vessel["id"]] = prediction

    # Rescue assets + mission movement.
    rescue_assets = [copy.deepcopy(a) for a in (snap.get("rescueAssets") or [])]
    missions_with_movement: list[dict] = []
    for m in snap["missions"]:
        if is_mission_closed(m["status"]) or m["status"] == "rescue-confirmed":
            missions_with_movement.append(m)
            continue
        target_vessel = next((v for v in vessels if v["id"] == m["vesselId"]), None)
        if not target_vessel:
            missions_with_movement.append(m)
            continue
        prediction = next((p for p in drift_predictions if p["vesselId"] == m["vesselId"]), None)
        fallback = {
            "lat": target_vessel["lastKnownPosition"]["lat"],
            "lon": target_vessel["lastKnownPosition"]["lon"],
        }
        entered: list[dict] = []
        next_status = m["status"]
        arrived_any = False
        moved_any = False

        if m["status"] == "dispatched" and any(
            a.get("assignedMissionId") == m["id"] and a["status"] == "en route" for a in rescue_assets
        ):
            next_status = "en-route"
            entered.append(
                {
                    "title": "Assets en route",
                    "detail": f"Dispatched simulated assets started transit toward the predicted search region of {m['code']}. ETA is updated each tick.",
                    "severity": "info",
                }
            )
            push_event("mission", "info", f"Assets en route · mission {m['code']}", m["code"])

        updated_assets: list[dict] = []
        for asset in rescue_assets:
            if asset.get("assignedMissionId") != m["id"] or asset["status"] != "en route":
                updated_assets.append(asset)
                continue
            estimate = estimate_interception(prediction, fallback, asset)
            if not estimate["valid"]:
                updated_assets.append(asset)
                continue
            target = estimate["interceptionPoint"]
            region_radius_km = max(1, m["searchAreaRadiusKm"] or estimate["searchRadiusKm"])
            remaining = distance_km(asset["position"], target)
            step_km = asset["speedKnots"] * 1.852 * hours
            moved_any = True
            if remaining <= region_radius_km or remaining - step_km <= region_radius_km:
                travel = min(step_km, remaining)
                next_pos = offset_point(asset["position"], bearing_deg(asset["position"], target), travel)
                arrived_any = True
                entered.append(
                    {
                        "title": f"{asset['name']} on scene",
                        "detail": f"Simulated asset entered the search region of {m['code']} (radius {region_radius_km:.1f} km). Search started. Rescue success needs operator confirmation.",
                        "severity": "success",
                    }
                )
                push_event(
                    "mission",
                    "success",
                    f"{asset['name']} reached the search region · mission {m['code']} · operator confirmation required",
                    m["code"],
                )
                updated_assets.append(
                    {
                        **asset,
                        "status": "on scene",
                        "position": {"lat": round5(next_pos["lat"]), "lon": round5(next_pos["lon"])},
                        "destination": target,
                        "etaMinutes": 0,
                        "distanceKm": 0,
                        "etaAt": None,
                        "arrivedAt": iso,
                    }
                )
            else:
                next_pos = offset_point(asset["position"], bearing_deg(asset["position"], target), step_km)
                new_remaining = distance_km(next_pos, target)
                new_eta_min = (new_remaining / (asset["speedKnots"] * 1.852)) * 60
                updated_assets.append(
                    {
                        **asset,
                        "position": {"lat": round5(next_pos["lat"]), "lon": round5(next_pos["lon"])},
                        "destination": target,
                        "distanceKm": round1(new_remaining),
                        "etaMinutes": round1(new_eta_min),
                        "etaAt": to_iso(now + timedelta(minutes=new_eta_min)),
                    }
                )
        rescue_assets = updated_assets

        if arrived_any:
            next_status = "searching"
        elif (
            next_status in ("dispatched", "en-route")
            and moved_any
            and any(
                a.get("assignedMissionId") == m["id"] and a["status"] == "on scene"
                for a in rescue_assets
            )
        ):
            next_status = "searching"

        timeline = list(m["timeline"])
        for entry in entered:
            timeline.insert(0, mission_timeline_entry(now, len(timeline), entry["title"], entry["detail"], entry["severity"]))
        missions_with_movement.append({**m, "status": next_status, "timeline": timeline})

    missions = _sync_mission_assets(missions_with_movement, rescue_assets)
    for vessel_id, prediction in refreshed_forecasts.items():
        missions = _update_mission_search_radius(missions, vessel_id, prediction)
    missions = _sync_mission_assets(missions, rescue_assets)

    receiver = dict(snap["receiver"])
    receiver.update(
        {
            "uptimeSec": snap["receiver"]["uptimeSec"] + dt_sec,
            "lastSync": iso,
            "packetsReceived": packets_received,
            "packetsDecoded": packets_decoded,
            "packetsDropped": packets_dropped,
            "cpuLoadPercent": js_round(clamp(snap["receiver"]["cpuLoadPercent"] + (rng.random() - 0.5) * 4, 12, 48)),
        }
    )

    primary = next((b for b in beacons if b["id"] == snap["power"]["beaconId"]), beacons[0])
    power = build_power_analytics(
        primary["id"],
        primary["batteryPercent"],
        primary["txIntervalSec"],
        primary["burstDurationMs"],
        primary["batteryCapacityMah"],
    )
    energy = energy_mod.build_energy_snapshot(energy_config, next_energy_states, now_ms)
    events = [*reversed(new_events), *snap["events"]][:MAX_EVENTS]

    return {
        **snap,
        "generatedAt": iso,
        "tick": prev["tick"] + 1,
        "beacons": beacons,
        "vessels": vessels,
        "driftPredictions": drift_predictions,
        "missions": missions,
        "rescueAssets": rescue_assets,
        "rfHistory": rf_history,
        "rfStrengthSeries": rf_strength_series,
        "rfStrengthByBeacon": rf_strength_by_beacon,
        "observations": observations,
        "power": power,
        "energy": energy,
        "receiver": receiver,
        "events": events,
    }
