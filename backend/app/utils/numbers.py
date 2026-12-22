"""Numeric helpers that match JavaScript rounding behaviour."""

from __future__ import annotations

import math


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def js_round(value: float) -> int:
    """JavaScript Math.round: half values round toward positive infinity."""
    return int(math.floor(value + 0.5))


def round1(value: float) -> float:
    return js_round(value * 10) / 10


def round2(value: float) -> float:
    return js_round(value * 100) / 100


def round3(value: float) -> float:
    return js_round(value * 1000) / 1000


def round4(value: float) -> float:
    return js_round(value * 10000) / 10000


def round5(value: float) -> float:
    return js_round(value * 100000) / 100000


def round_to(value: float, digits: int) -> float:
    factor = 10 ** digits
    return js_round(value * factor) / factor
