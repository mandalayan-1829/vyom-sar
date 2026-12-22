"""Rescue helpers ported from frontend/src/utils/rescue.ts."""

from __future__ import annotations

import math
from datetime import datetime

from .drift import ellipse_axes_km
from .estimation import observations_for
from .geo import distance_km
from .timeutil import to_iso


def predicted_region_at(prediction: dict | None, hours: float, fallback: dict) -> dict:
    if not prediction or not prediction.get("points"):
        return {"position": fallback, "radiusKm": 0}
    points = sorted(prediction["points"], key=lambda p: p["hours"])
    if hours <= points[0]["hours"]:
        return {"position": points[0]["position"], "radiusKm": points[0]["uncertaintyKm"]}
    last = points[-1]
    if hours >= last["hours"]:
        return {"position": last["position"], "radiusKm": last["uncertaintyKm"]}
    for i in range(len(points) - 1):
        a, b = points[i], points[i + 1]
        if a["hours"] <= hours <= b["hours"]:
            f = (hours - a["hours"]) / (b["hours"] - a["hours"])
            return {
                "position": {
                    "lat": a["position"]["lat"] + (b["position"]["lat"] - a["position"]["lat"]) * f,
                    "lon": a["position"]["lon"] + (b["position"]["lon"] - a["position"]["lon"]) * f,
                },
                "radiusKm": a["uncertaintyKm"] + (b["uncertaintyKm"] - a["uncertaintyKm"]) * f,
            }
    return {"position": last["position"], "radiusKm": last["uncertaintyKm"]}


def estimate_interception(prediction: dict | None, fallback: dict, asset: dict) -> dict:
    if not prediction or asset["speedKnots"] <= 0:
        return {
            "distanceKm": distance_km(asset["position"], fallback),
            "etaMinutes": 0,
            "interceptionPoint": fallback,
            "searchRadiusKm": 0,
            "valid": False,
        }
    hours = 0.0
    target = fallback
    for _ in range(3):
        region = predicted_region_at(prediction, hours, fallback)
        target = region["position"]
        distance = distance_km(asset["position"], target)
        hours = distance / (asset["speedKnots"] * 1.852)
    final_region = predicted_region_at(prediction, hours, fallback)
    final_distance = distance_km(asset["position"], final_region["position"])
    return {
        "distanceKm": final_distance,
        "etaMinutes": (final_distance / (asset["speedKnots"] * 1.852)) * 60,
        "interceptionPoint": final_region["position"],
        "searchRadiusKm": final_region["radiusKm"],
        "valid": True,
    }


def is_mission_closed(status: str) -> bool:
    return status in ("resolved", "complete")


def mission_timeline_entry(now: datetime, seq: int, title: str, detail: str, severity: str) -> dict:
    return {
        "id": f"tl-{int(now.timestamp() * 1000)}-{seq}",
        "timestamp": to_iso(now),
        "title": title,
        "detail": detail,
        "severity": severity,
    }


def build_mission_summary(snapshot: dict, mission: dict, resolved_at: str) -> dict:
    vessel = next((v for v in snapshot["vessels"] if v["id"] == mission["vesselId"]), None)
    signal = next((s for s in snapshot["distressSignals"] if s["id"] == mission["signalId"]), None)
    beacon_id = (
        signal["beaconId"]
        if signal
        else next((b["id"] for b in snapshot["beacons"] if b.get("vesselId") == mission["vesselId"]), "")
    )
    obs = observations_for(snapshot.get("observations"), mission["vesselId"], beacon_id)
    latest = obs[0] if obs else None
    prediction = next(
        (p for p in snapshot["driftPredictions"] if p["vesselId"] == mission["vesselId"]), None
    )
    six_hour = next((p for p in (prediction or {}).get("points", []) if p["hours"] == 6), None)
    axes = ellipse_axes_km(six_hour) if six_hour else None
    if latest:
        final_position = {"lat": latest["lat"], "lon": latest["lon"]}
    elif vessel:
        final_position = {
            "lat": vessel["lastKnownPosition"]["lat"],
            "lon": vessel["lastKnownPosition"]["lon"],
        }
    else:
        final_position = {"lat": 0, "lon": 0}
    assigned = mission["assets"]
    from .timeutil import parse_iso

    started = parse_iso(signal["receivedAt"] if signal else mission["openedAt"]).timestamp() * 1000
    ended = parse_iso(resolved_at).timestamp() * 1000
    return {
        "missionId": mission["id"],
        "missionCode": mission["code"],
        "vesselId": mission["vesselId"],
        "vesselName": vessel["name"] if vessel else mission["vesselId"],
        "beaconId": beacon_id,
        "signalId": mission["signalId"],
        "detectedAt": signal["receivedAt"] if signal else mission["openedAt"],
        "confirmedAt": mission.get("confirmedAt"),
        "assignedAt": mission.get("assignedAt"),
        "dispatchedAt": mission.get("dispatchedAt"),
        "rescueConfirmedAt": mission.get("rescueConfirmedAt"),
        "resolvedAt": resolved_at,
        "totalDurationSeconds": max(0, int((ended - started) / 1000 + 0.5)),
        "assignedAssetIds": [a["id"] for a in assigned],
        "assignedAssetNames": [a["name"] for a in assigned],
        "finalKnownPosition": final_position,
        "observationCount": len(obs),
        "finalSearchAreaRadiusKm": six_hour["uncertaintyKm"]
        if six_hour
        else mission["searchAreaRadiusKm"],
        "finalSearchAreaSemiMajorKm": axes["semiMajorKm"]
        if axes
        else mission["searchAreaRadiusKm"] * 1.16,
        "finalSearchAreaSemiMinorKm": axes["semiMinorKm"]
        if axes
        else mission["searchAreaRadiusKm"] / 1.16,
        "finalSearchAreaKm2": axes["areaKm2"]
        if axes
        else math.pi * mission["searchAreaRadiusKm"] ** 2,
        "finalSearchAreaAt": six_hour["eta"] if six_hour else None,
        "generatedAt": resolved_at,
        "notice": (
            "Simulated exercise data. All assets, positions, timestamps, ETAs and search areas are "
            "synthetic model outputs, not real rescue operations."
        ),
    }
