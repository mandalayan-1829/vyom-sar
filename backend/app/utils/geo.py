"""Geo helpers ported from frontend/src/utils/geo.ts."""

from __future__ import annotations

import math

KM_PER_DEG_LAT = 110.574
NM_PER_KM = 0.539957
KM_PER_NM = 1.852

_COMPASS_16 = [
    "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
    "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
]


def to_rad(deg: float) -> float:
    return (deg * math.pi) / 180


def to_deg(rad: float) -> float:
    return (rad * 180) / math.pi


def km_per_deg_lon(lat: float) -> float:
    return 111.32 * math.cos(to_rad(lat))


def distance_km(a: dict, b: dict) -> float:
    radius = 6371
    d_lat = to_rad(b["lat"] - a["lat"])
    d_lon = to_rad(b["lon"] - a["lon"])
    h = (
        math.sin(d_lat / 2) ** 2
        + math.cos(to_rad(a["lat"])) * math.cos(to_rad(b["lat"])) * math.sin(d_lon / 2) ** 2
    )
    return 2 * radius * math.asin(min(1, math.sqrt(h)))


def bearing_deg(a: dict, b: dict) -> float:
    y = math.sin(to_rad(b["lon"] - a["lon"])) * math.cos(to_rad(b["lat"]))
    x = (
        math.cos(to_rad(a["lat"])) * math.sin(to_rad(b["lat"]))
        - math.sin(to_rad(a["lat"])) * math.cos(to_rad(b["lat"])) * math.cos(to_rad(b["lon"] - a["lon"]))
    )
    return (to_deg(math.atan2(y, x)) + 360) % 360


def offset_point(origin: dict, bearing: float, distance: float) -> dict:
    d_lat = (distance * math.cos(to_rad(bearing))) / KM_PER_DEG_LAT
    d_lon = (distance * math.sin(to_rad(bearing))) / km_per_deg_lon(origin["lat"])
    return {"lat": origin["lat"] + d_lat, "lon": origin["lon"] + d_lon}


def compass_label(deg: float) -> str:
    norm = ((deg % 360) + 360) % 360
    return _COMPASS_16[int(math.floor(norm / 22.5 + 0.5)) % 16]


def normalize_deg(deg: float) -> float:
    return ((deg % 360) + 360) % 360
