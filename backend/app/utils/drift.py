"""Drift prediction model ported from frontend/src/utils/drift.ts."""

from __future__ import annotations

from datetime import datetime

from .geo import compass_label, normalize_deg, offset_point, to_rad
from .numbers import clamp, round1, round2, round4
from .timeutil import to_iso

FORECAST_HOURS = [0, 1, 3, 6, 12, 24]
DEFAULT_INITIAL_UNCERTAINTY_KM = 0.5
FORECAST_ALONG_TRACK_FRACTION = 0.15
FORECAST_BASE_ERROR_KM_PER_H = 0.25
ELLIPSE_ELONGATION = 1.35


def normalize_drift_inputs(inputs: dict) -> dict:
    return {
        "currentSpeedKnots": clamp(inputs.get("currentSpeedKnots", 0), 0, 20),
        "currentToDirectionDeg": normalize_deg(inputs.get("currentToDirectionDeg", 0)),
        "windSpeedKnots": clamp(inputs.get("windSpeedKnots", 0), 0, 150),
        "windToDirectionDeg": normalize_deg(inputs.get("windToDirectionDeg", 0)),
        "leewayPercent": clamp(inputs.get("leewayPercent", 0), 0, 20),
    }


def environment_drift_inputs(environment: dict, leeway_percent: float = 3.5) -> dict:
    return {
        "currentSpeedKnots": environment["current"]["speedKnots"],
        "currentToDirectionDeg": environment["current"]["toDirectionDeg"],
        "windSpeedKnots": environment["wind"]["speedKnots"],
        "windToDirectionDeg": normalize_deg(environment["wind"]["fromDirectionDeg"] + 180),
        "leewayPercent": leeway_percent,
    }


def compute_drift_prediction(config: dict, raw_inputs: dict, base_time: datetime) -> dict:
    inputs = normalize_drift_inputs(raw_inputs)
    current_rad = to_rad(inputs["currentToDirectionDeg"])
    wind_rad = to_rad(inputs["windToDirectionDeg"])
    leeway_knots = (inputs["windSpeedKnots"] * inputs["leewayPercent"]) / 100

    east_knots = inputs["currentSpeedKnots"] * __import__("math").sin(current_rad) + leeway_knots * __import__("math").sin(wind_rad)
    north_knots = inputs["currentSpeedKnots"] * __import__("math").cos(current_rad) + leeway_knots * __import__("math").cos(wind_rad)

    total_drift_knots = __import__("math").hypot(east_knots, north_knots)
    heading = (
        (__import__("math").atan2(east_knots, north_knots) * 180) / __import__("math").pi
        if total_drift_knots > 1e-9
        else 0.0
    )
    norm_heading = (heading + 360) % 360

    origin = {"lat": round4(config["origin"]["lat"]), "lon": round4(config["origin"]["lon"])}
    obs_count = max(1, int(__import__("math").floor(config.get("observationCount", 1) + 0.5)))
    observation_factor = clamp(1 / __import__("math").sqrt(obs_count), 0.55, 1)
    initial_radius = max(0, config.get("initialUncertaintyKm", DEFAULT_INITIAL_UNCERTAINTY_KM)) * observation_factor

    points = []
    for hours in config["hours"]:
        distance_km = total_drift_knots * 1.852 * hours
        position = origin if hours == 0 else offset_point(origin, norm_heading, distance_km)

        along_track_error = distance_km * FORECAST_ALONG_TRACK_FRACTION
        time_error = FORECAST_BASE_ERROR_KM_PER_H * hours
        forecast_error = __import__("math").hypot(along_track_error, time_error)
        radius_km = __import__("math").hypot(initial_radius, forecast_error)

        semi_major = radius_km * __import__("math").sqrt(ELLIPSE_ELONGATION)
        semi_minor = radius_km / __import__("math").sqrt(ELLIPSE_ELONGATION)
        area_km2 = __import__("math").pi * radius_km * radius_km
        relative_score = js_round_score(clamp(100 * __import__("math").exp(-radius_km / 20) * (0.9 + 0.1 * observation_factor), 5, 98))

        points.append(
            {
                "hours": hours,
                "eta": to_iso(datetime.fromtimestamp(base_time.timestamp() + hours * 3600, tz=base_time.tzinfo)),
                "position": {"lat": round4(position["lat"]), "lon": round4(position["lon"])},
                "uncertaintyKm": round2(radius_km),
                "semiMajorKm": round2(semi_major),
                "semiMinorKm": round2(semi_minor),
                "areaKm2": round1(area_km2),
                "speedKnots": round1(total_drift_knots),
                "headingDeg": int(norm_heading + 0.5),
                "confidencePercent": relative_score,
            }
        )

    return {
        "vesselId": config["vesselId"],
        "beaconId": config["beaconId"],
        "generatedAt": config["generatedAt"],
        "model": config["model"],
        "modelVersion": config["modelVersion"],
        "leewayPercent": inputs["leewayPercent"],
        "leewayDriftKnots": round1(leeway_knots),
        "totalDriftKnots": round1(total_drift_knots),
        "driftHeadingDeg": int(norm_heading + 0.5),
        "inputs": inputs,
        "observationCount": obs_count,
        "initialUncertaintyKm": round2(initial_radius),
        "points": points,
        "assumptions": config["assumptions"],
    }


def js_round_score(value: float) -> int:
    from .numbers import js_round

    return js_round(value)


def drift_summary(inputs: dict, base_time: datetime | None = None) -> dict:
    norm = normalize_drift_inputs(inputs)
    current_rad = to_rad(norm["currentToDirectionDeg"])
    wind_rad = to_rad(norm["windToDirectionDeg"])
    leeway_knots = (norm["windSpeedKnots"] * norm["leewayPercent"]) / 100
    import math

    east = norm["currentSpeedKnots"] * math.sin(current_rad) + leeway_knots * math.sin(wind_rad)
    north = norm["currentSpeedKnots"] * math.cos(current_rad) + leeway_knots * math.cos(wind_rad)
    total = math.hypot(east, north)
    heading = (math.atan2(east, north) * 180) / math.pi if total > 1e-9 else 0.0
    deg = (heading + 360) % 360
    return {"speedKnots": round1(total), "headingDeg": int(deg + 0.5), "label": compass_label(deg)}


def ellipse_axes_km(point: dict) -> dict:
    radius_km = max(0, point.get("uncertaintyKm") or 0)
    semi_major = point.get("semiMajorKm")
    if semi_major is None:
        semi_major = radius_km * __import__("math").sqrt(ELLIPSE_ELONGATION)
    semi_minor = point.get("semiMinorKm")
    if semi_minor is None:
        semi_minor = radius_km / __import__("math").sqrt(ELLIPSE_ELONGATION)
    area_km2 = point.get("areaKm2")
    if area_km2 is None:
        area_km2 = __import__("math").pi * radius_km * radius_km
    return {"radiusKm": radius_km, "semiMajorKm": semi_major, "semiMinorKm": semi_minor, "areaKm2": area_km2}
