"""Snapshot schema, truth labels and advance invariants."""

from __future__ import annotations

import json
import random
import shutil
import subprocess
from datetime import timedelta
from pathlib import Path

import pytest

from app.models import SarSnapshot
from app.services.scenario import (
    PRIMARY_MISSION_ID,
    PRIMARY_SIGNAL_ID,
    STANDBY_BEACON_ID,
    create_initial_snapshot,
    PRIMARY_BEACON_ID,
)
from app.services.simulation import advance_snapshot
from app.utils.timeutil import parse_iso, to_iso, utcnow

BACKEND_ROOT = Path(__file__).resolve().parents[1]
VALIDATOR = BACKEND_ROOT / "scripts" / "validate_frontend.mjs"


def _validate_frontend(snapshot: dict) -> None:
    if shutil.which("node") is None:
        pytest.skip("Node.js not available for frontend validator check")
    result = subprocess.run(
        ["node", "--experimental-strip-types", str(VALIDATOR)],
        input=json.dumps(snapshot),
        text=True,
        capture_output=True,
        cwd=str(BACKEND_ROOT),
        timeout=60,
    )
    assert result.returncode == 0, f"{result.stdout}\n{result.stderr}"


def test_seed_snapshot_passes_pydantic_schema():
    snapshot = create_initial_snapshot(utcnow())
    validated = SarSnapshot.model_validate(snapshot)
    assert validated.tick == 0
    assert len(validated.vessels) == 4
    assert len(validated.beacons) == 4
    assert len(validated.missions) == 2
    assert len(validated.rescueAssets) == 8


def test_seed_snapshot_passes_frontend_runtime_validation():
    snapshot = create_initial_snapshot(utcnow())
    _validate_frontend(snapshot)


def test_seed_truth_labels_and_conventions():
    snapshot = create_initial_snapshot(utcnow())
    assert snapshot["scenario"]["synthetic"] is True
    assert snapshot["receiver"]["mode"] == "simulated"
    assert all(asset["simulated"] is True for asset in snapshot["rescueAssets"])
    assert all(state["beaconId"] in [b["id"] for b in snapshot["beacons"]] for state in snapshot["energy"]["states"])
    assert snapshot["power"]["beaconId"] == PRIMARY_BEACON_ID
    assert snapshot["power"]["measurementNotice"]
    assert snapshot["scenario"]["synthetic"] is True
    # ID conventions preserved from the frontend.
    assert any(v["id"] == "vessel-sagarkanya" for v in snapshot["vessels"])
    assert any(b["id"] == PRIMARY_BEACON_ID for b in snapshot["beacons"])
    assert any(s["id"] == PRIMARY_SIGNAL_ID for s in snapshot["distressSignals"])
    assert any(m["id"] == PRIMARY_MISSION_ID for m in snapshot["missions"])


def test_power_and_energy_come_from_same_state():
    snapshot = create_initial_snapshot(utcnow())
    primary_beacon = next(b for b in snapshot["beacons"] if b["id"] == PRIMARY_BEACON_ID)
    primary_state = next(
        s for s in snapshot["energy"]["states"] if s["beaconId"] == PRIMARY_BEACON_ID
    )
    assert snapshot["power"]["batteryPercent"] == primary_beacon["batteryPercent"]
    assert snapshot["power"]["capacityMah"] == primary_beacon["batteryCapacityMah"]
    assert primary_state["capacityMah"] == snapshot["energy"]["config"]["batteryCapacityMah"]
    comparison = snapshot["energy"]["comparison"]
    assert comparison["baseline"]["strategy"] == "fixed"
    assert comparison["adaptive"]["strategy"] == "adaptive"
    assert "not measured savings" in comparison["notice"].lower()


def test_rf_series_and_primary_decoded_messages():
    snapshot = create_initial_snapshot(utcnow())
    assert len(snapshot["rfStrengthSeries"]) > 0
    assert set(snapshot["rfStrengthByBeacon"].keys()) == {b["id"] for b in snapshot["beacons"]}
    assert snapshot["rfStrengthSeries"] == snapshot["rfStrengthByBeacon"][PRIMARY_BEACON_ID]
    assert any(m["field"] == "Beacon ID" and "EPIRB-IND-04172" in m["value"] for m in snapshot["decodedMessages"])
    assert len(snapshot["waveform"]) > 0


def test_counter_consistency_seed():
    snapshot = create_initial_snapshot(utcnow())
    for state in snapshot["energy"]["states"]:
        assert state["observationsReceived"] <= state["transmissions"]
        assert 0 <= state["batteryPercent"] <= 100
        assert state["remainingMah"] >= 0
    receiver = snapshot["receiver"]
    assert receiver["packetsDecoded"] <= receiver["packetsReceived"]
    assert receiver["packetsDropped"] <= receiver["packetsReceived"]


def test_advance_updates_tick_and_timestamp_and_stays_valid():
    base = utcnow()
    snapshot = create_initial_snapshot(base)
    rng = random.Random(2701)
    current = snapshot
    for i in range(1, 15):
        current = advance_snapshot(current, base + timedelta(seconds=2 * i), 2.0, 1.0, rng)
        validated = SarSnapshot.model_validate(current)
        assert validated.tick == i
        assert parse_iso(current["generatedAt"]) > parse_iso(snapshot["generatedAt"])
        for state in current["energy"]["states"]:
            assert state["observationsReceived"] <= state["transmissions"]
            assert state["remainingMah"] >= 0
            assert 0 <= state["batteryPercent"] <= 100
        for asset in current["rescueAssets"]:
            if asset["assignedMissionId"] is not None:
                assert asset["availability"] == "assigned"
    _validate_frontend(current)


def test_advance_keeps_mission_lifecycle_valid():
    base = utcnow()
    current = create_initial_snapshot(base)
    rng = random.Random(99)
    for i in range(1, 30):
        current = advance_snapshot(current, base + timedelta(seconds=2 * i), 2.0, 1.0, rng)
    allowed = {
        "awaiting-assignment",
        "asset-assigned",
        "dispatched",
        "en-route",
        "searching",
        "rescue-confirmed",
        "resolved",
    }
    for mission in current["missions"]:
        assert mission["status"] in allowed


def test_standby_beacon_stays_standby():
    snapshot = create_initial_snapshot(utcnow())
    standby = next(b for b in snapshot["beacons"] if b["id"] == STANDBY_BEACON_ID)
    assert standby["status"] == "standby"
    assert standby["simulated"] if "simulated" in standby else True
