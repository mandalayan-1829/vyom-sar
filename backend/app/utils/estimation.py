"""Position estimation helpers ported from frontend/src/utils/estimation.ts."""

from __future__ import annotations

from .geo import KM_PER_DEG_LAT, km_per_deg_lon
from .numbers import round1, round5
from .timeutil import parse_iso, to_ms


def _ts_ms(value: str) -> int:
    return to_ms(parse_iso(value))


def observations_for(
    observations: list[dict] | None,
    vessel_id: str | None,
    beacon_id: str | None = None,
) -> list[dict]:
    if not observations or not vessel_id:
        return []
    filtered = [
        o
        for o in observations
        if o.get("vesselId") == vessel_id and (not beacon_id or o.get("beaconId") == beacon_id)
    ]
    return sorted(filtered, key=lambda o: _ts_ms(o["timestamp"]), reverse=True)


def latest_observation(
    observations: list[dict] | None,
    vessel_id: str | None,
    beacon_id: str | None = None,
) -> dict | None:
    items = observations_for(observations, vessel_id, beacon_id)
    return items[0] if items else None


def estimate_velocity_from_observations(observations: list[dict]) -> dict:
    sorted_obs = sorted(
        [
            o
            for o in observations
            if isinstance(o.get("lat"), (int, float))
            and isinstance(o.get("lon"), (int, float))
            and _ts_ms(o["timestamp"]) == _ts_ms(o["timestamp"])
        ],
        key=lambda o: _ts_ms(o["timestamp"]),
    )

    unique: list[dict] = []
    for o in sorted_obs:
        prev = unique[-1] if unique else None
        if prev and _ts_ms(o["timestamp"]) == _ts_ms(prev["timestamp"]):
            unique[-1] = o
        else:
            unique.append(o)

    if len(unique) < 2:
        return {
            "speedKnots": 0,
            "headingDeg": 0,
            "observationCount": len(unique),
            "spanSeconds": 0,
            "fromTimestamp": unique[0]["timestamp"] if unique else None,
            "toTimestamp": unique[-1]["timestamp"] if unique else None,
            "basis": "insufficient",
        }

    used = unique[-6:]
    t0 = _ts_ms(used[0]["timestamp"])
    ts = [(_ts_ms(o["timestamp"]) - t0) / 1000 for o in used]
    span_seconds = ts[-1]
    if span_seconds <= 0:
        return {
            "speedKnots": 0,
            "headingDeg": 0,
            "observationCount": len(used),
            "spanSeconds": 0,
            "fromTimestamp": used[0]["timestamp"],
            "toTimestamp": used[-1]["timestamp"],
            "basis": "insufficient",
        }

    mean_lat = sum(o["lat"] for o in used) / len(used)
    lon_scale = km_per_deg_lon(mean_lat)
    east_km = [o["lon"] * lon_scale for o in used]
    north_km = [o["lat"] * KM_PER_DEG_LAT for o in used]

    mean_t = sum(ts) / len(ts)
    mean_e = sum(east_km) / len(east_km)
    mean_n = sum(north_km) / len(north_km)

    denom = 0.0
    num_e = 0.0
    num_n = 0.0
    for i in range(len(used)):
        dt = ts[i] - mean_t
        denom += dt * dt
        num_e += dt * (east_km[i] - mean_e)
        num_n += dt * (north_km[i] - mean_n)
    if denom <= 0:
        return {
            "speedKnots": 0,
            "headingDeg": 0,
            "observationCount": len(used),
            "spanSeconds": span_seconds,
            "fromTimestamp": used[0]["timestamp"],
            "toTimestamp": used[-1]["timestamp"],
            "basis": "insufficient",
        }

    east_km_per_sec = num_e / denom
    north_km_per_sec = num_n / denom
    import math

    km_per_hour = math.hypot(east_km_per_sec, north_km_per_sec) * 3600
    speed_knots = km_per_hour / 1.852
    heading = (
        (math.atan2(east_km_per_sec, north_km_per_sec) * 180) / math.pi
        if km_per_hour > 1e-9
        else 0.0
    )
    return {
        "speedKnots": round1(speed_knots),
        "headingDeg": int(((heading + 360) % 360) + 0.5),
        "observationCount": len(used),
        "spanSeconds": int(span_seconds + 0.5),
        "fromTimestamp": used[0]["timestamp"],
        "toTimestamp": used[-1]["timestamp"],
        "basis": "observations",
    }


def is_plausible_next_observation(
    previous: dict | None,
    next_obs: dict,
    max_speed_knots: float = 15,
) -> dict:
    import math

    if not isinstance(next_obs.get("lat"), (int, float)) or not isinstance(next_obs.get("lon"), (int, float)):
        return {"ok": False, "reason": "jump"}
    if not previous:
        return {"ok": True}
    prev_time = _ts_ms(previous["timestamp"])
    next_time = _ts_ms(next_obs["timestamp"])
    dt_hours = (next_time - prev_time) / 3600000
    if dt_hours <= 0.0002:
        return {"ok": False, "reason": "duplicate"}
    lat_km = (next_obs["lat"] - previous["lat"]) * KM_PER_DEG_LAT
    lon_km = (next_obs["lon"] - previous["lon"]) * km_per_deg_lon(
        (next_obs["lat"] + previous["lat"]) / 2
    )
    distance = math.hypot(lat_km, lon_km)
    max_km = max_speed_knots * 1.852 * dt_hours + 1
    if distance > max_km:
        return {"ok": False, "reason": "jump"}
    return {"ok": True}


def round_observation_position(point: dict) -> dict:
    return {"lat": round5(point["lat"]), "lon": round5(point["lon"])}
