"""Seeded synthetic scenario ported from frontend/src/data/scenario.ts.

IDs, vessels, beacons, timestamps, drift predictions, missions and energy states
match the frontend demonstration scenario.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta

from ..providers.environment import (
    SCENARIO_DRIFT_INPUTS,
    EnvironmentalDataProvider,
    SyntheticEnvironmentProvider,
)
from ..utils import energy as energy_mod
from ..utils.drift import FORECAST_HOURS, compute_drift_prediction, drift_summary
from ..utils.geo import compass_label, offset_point
from ..utils.numbers import js_round, round1, round2, round4
from ..utils.power import build_power_analytics
from ..utils.timeutil import ago, to_iso

SCENARIO_NAME = "Bay of Bengal · MFV Sagarkanya"
PRIMARY_VESSEL_ID = "vessel-sagarkanya"
SECONDARY_VESSEL_ID = "vessel-meenakshi"
MERCHANT_VESSEL_ID = "vessel-coromandel"
STANDBY_VESSEL_ID = "vessel-kanyakumari"
PRIMARY_BEACON_ID = "EPIRB-IND-04172"
SECONDARY_BEACON_ID = "EPIRB-IND-07733"
TEST_BEACON_ID = "PLB-IND-11029"
STANDBY_BEACON_ID = "EPIRB-IND-05208"
PRIMARY_SIGNAL_ID = "DS-2701"
SECONDARY_SIGNAL_ID = "DS-2702"
PRIMARY_MISSION_ID = "MS-2701"
SECONDARY_MISSION_ID = "MS-2702"
PRIMARY_FRAME_HEX = "9C 4F 2A 1D 6E 3A 41 7B 0C 52 1F 88 03 A6"
MAX_EVENTS = 40
MAX_RF_HISTORY = 16
MAX_SERIES = 40
MAX_NOTIFICATIONS = 14
MAX_OBSERVATIONS = 80


def _imul(a: int, b: int) -> int:
    return ((a & 0xFFFFFFFF) * (b & 0xFFFFFFFF)) & 0xFFFFFFFF


def _mulberry32(seed: int):
    a = seed & 0xFFFFFFFF

    def random() -> float:
        nonlocal a
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = _imul(a ^ (a >> 15), 1 | a)
        old_t = t
        t = ((old_t + _imul(old_t ^ (old_t >> 7), 61 | old_t)) & 0xFFFFFFFF)
        t = (t ^ old_t) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296

    return random


def _build_waveform(seed: int, count: int = 360) -> list[float]:
    rng = _mulberry32(seed)
    burst_start = 0.1
    burst_end = 0.62
    window_sec = 0.72
    values: list[float] = []
    for i in range(count):
        t = (i / (count - 1)) * window_sec
        env = 0.0
        if burst_start <= t <= burst_end:
            rise = min(1, (t - burst_start) / 0.03)
            fall = min(1, (burst_end - t) / 0.03)
            env = min(rise, fall)
        carrier = math.sin(2 * math.pi * 56 * t + math.sin(2 * math.pi * 9 * t) * 0.7) * env
        noise = (rng() * 2 - 1) * 0.16
        value = max(-1, min(1, 0.8 * carrier + noise + env * 0.12 * math.sin(2 * math.pi * 23 * t)))
        values.append(round_to_3(value))
    return values


def round_to_3(value: float) -> float:
    from ..utils.numbers import round3

    return round3(value)


def _build_rf_series(now: datetime, seed: int, count: int = 29) -> list[dict]:
    rng = _mulberry32(seed)
    series: list[dict] = []
    for k in range(count):
        ts = now - timedelta(seconds=(count - 1 - k) * 30)
        iso = to_iso(ts)
        shape = math.exp(-(((k - 14) / 5.2) ** 2))
        rssi = -113 + 9.2 * shape + (rng() * 2 - 1) * 0.9
        snr = 1.6 + 8.4 * shape + (rng() * 2 - 1) * 0.45
        series.append(
            {
                "time": iso[11:19],
                "timestamp": iso,
                "rssiDbm": round1(rssi),
                "snrDb": round1(snr),
            }
        )
    return series


def create_initial_snapshot(
    now: datetime,
    environment_provider: EnvironmentalDataProvider | None = None,
) -> dict:
    provider = environment_provider or SyntheticEnvironmentProvider()
    now_ms = now.timestamp() * 1000

    def ago_(minutes: float, seconds: float = 0) -> str:
        return ago(now, minutes, seconds)

    vessels = [
        {
            "id": PRIMARY_VESSEL_ID,
            "name": "MFV Sagarkanya",
            "type": "Motor fishing vessel (trawler)",
            "registration": "IND-OD-PRD-2241",
            "callSign": "OR-7A-2241",
            "flag": "India",
            "crewCount": 7,
            "homePort": "Paradip, Odisha",
            "lengthM": 25.4,
            "status": "distressed",
            "lastKnownPosition": {
                "lat": 20.418,
                "lon": 87.624,
                "timestamp": ago_(2, 10),
                "accuracyKm": 0.9,
                "source": "EPIRB-IND-04172 · GNSS-encoded position (simulated)",
            },
            "headingDeg": 48,
            "speedKnots": 0.4,
            "notes": "Engine failure and water ingress reported in the 406 MHz alert. Vessel adrift without propulsion. Crew of 7 in life jackets, life raft unconfirmed.",
        },
        {
            "id": SECONDARY_VESSEL_ID,
            "name": "FV Meenakshi",
            "type": "Fishing vessel",
            "registration": "IND-TN-NPT-0918",
            "callSign": "TN-4B-0918",
            "flag": "India",
            "crewCount": 5,
            "homePort": "Nagapattinam, Tamil Nadu",
            "lengthM": 18.2,
            "status": "adrift",
            "lastKnownPosition": {
                "lat": 19.835,
                "lon": 88.51,
                "timestamp": ago_(11),
                "accuracyKm": 2.6,
                "source": "EPIRB-IND-07733 · GNSS-encoded position (simulated, weak)",
            },
            "headingDeg": 60,
            "speedKnots": 0.8,
            "notes": "Weak burst decoded. Position estimate only. Second burst awaited to confirm the alert.",
        },
        {
            "id": MERCHANT_VESSEL_ID,
            "name": "MV Coromandel Star",
            "type": "General cargo ship",
            "registration": "IND-MUM-55210",
            "callSign": "VTCS-9",
            "flag": "India",
            "crewCount": 18,
            "homePort": "Mumbai, Maharashtra",
            "lengthM": 142,
            "status": "rescue-en-route",
            "lastKnownPosition": {
                "lat": 20.145,
                "lon": 86.92,
                "timestamp": ago_(1),
                "accuracyKm": 0.3,
                "source": "Simulated AIS track",
            },
            "headingDeg": 64,
            "speedKnots": 12.5,
            "notes": "Diverted by MRCC to assist. ETA to datum about 70 min. Has a fast rescue boat and searchlights.",
        },
        {
            "id": STANDBY_VESSEL_ID,
            "name": "FV Kanyakumari",
            "type": "Fishing vessel (gillnetter)",
            "registration": "IND-PY-KKI-3184",
            "callSign": "PY-2C-3184",
            "flag": "India",
            "crewCount": 6,
            "homePort": "Karaikal, Puducherry",
            "lengthM": 17.6,
            "status": "underway",
            "lastKnownPosition": {
                "lat": 19.964,
                "lon": 87.092,
                "timestamp": ago_(0, 25),
                "accuracyKm": 0.5,
                "source": "Simulated AIS track",
            },
            "headingDeg": 225,
            "speedKnots": 6.4,
            "notes": 'Transiting south-west off Paradip. Standby 406 MHz EPIRB registered to this vessel. Use "Simulate SOS" to activate it (simulated).',
        },
    ]

    beacons = [
        {
            "id": PRIMARY_BEACON_ID,
            "shortId": "BCN-4172",
            "kind": "EPIRB",
            "vesselId": PRIMARY_VESSEL_ID,
            "frequencyMhz": 406.0372,
            "protocol": "406 MHz distress · synthetic COSPAS-SARSAT-style burst",
            "status": "distress",
            "mode": "active",
            "batteryPercent": 76,
            "batteryCapacityMah": 2600,
            "txIntervalSec": 50,
            "burstDurationMs": 520,
            "lastTransmission": ago_(0, 34),
            "nextTransmissionSec": 16,
            "signalStrengthDbm": -103.8,
            "snrDb": 9.8,
            "registeredTo": "MFV Sagarkanya · Paradip, Odisha",
        },
        {
            "id": SECONDARY_BEACON_ID,
            "shortId": "BCN-7733",
            "kind": "EPIRB",
            "vesselId": SECONDARY_VESSEL_ID,
            "frequencyMhz": 406.0418,
            "protocol": "406 MHz distress · synthetic COSPAS-SARSAT-style burst",
            "status": "distress",
            "mode": "active",
            "batteryPercent": 14,
            "batteryCapacityMah": 1800,
            "txIntervalSec": 50,
            "burstDurationMs": 520,
            "lastTransmission": ago_(1, 40),
            "nextTransmissionSec": 34,
            "signalStrengthDbm": -116.6,
            "snrDb": 2.6,
            "registeredTo": "FV Meenakshi · Nagapattinam, Tamil Nadu",
        },
        {
            "id": TEST_BEACON_ID,
            "shortId": "BCN-1029",
            "kind": "PLB",
            "vesselId": None,
            "frequencyMhz": 406.0295,
            "protocol": "406 MHz test transmission · synthetic",
            "status": "test",
            "mode": "test",
            "batteryPercent": 92,
            "batteryCapacityMah": 1200,
            "txIntervalSec": 120,
            "burstDurationMs": 520,
            "lastTransmission": ago_(4, 5),
            "nextTransmissionSec": 78,
            "signalStrengthDbm": -91.7,
            "snrDb": 14.1,
            "registeredTo": "Coast Guard Station Paradip · test beacon (simulated)",
        },
        {
            "id": STANDBY_BEACON_ID,
            "shortId": "BCN-5208",
            "kind": "EPIRB",
            "vesselId": STANDBY_VESSEL_ID,
            "frequencyMhz": 406.0332,
            "protocol": "406 MHz distress · synthetic COSPAS-SARSAT-style burst",
            "status": "standby",
            "mode": "sleep",
            "batteryPercent": 88,
            "batteryCapacityMah": 2400,
            "txIntervalSec": 50,
            "burstDurationMs": 520,
            "lastTransmission": ago_(3, 12),
            "nextTransmissionSec": 50,
            "signalStrengthDbm": -101.5,
            "snrDb": 11.2,
            "registeredTo": "FV Kanyakumari · Karaikal, Puducherry · standby (simulated)",
        },
    ]
    primary_beacon = beacons[0]

    distress_signals = [
        {
            "id": PRIMARY_SIGNAL_ID,
            "beaconId": PRIMARY_BEACON_ID,
            "vesselId": PRIMARY_VESSEL_ID,
            "receivedAt": ago_(38),
            "severity": "critical",
            "status": "confirmed",
            "category": "406 MHz distress alert",
            "summary": "Manual activation. Engine failure and water ingress. Vessel adrift, 7 crew on board.",
            "frequencyMhz": 406.0372,
            "modulation": "BPSK · 400 bps (simulated)",
            "rssiDbm": -103.8,
            "snrDb": 9.8,
            "decoded": True,
            "satellitePass": "SIM-PASS-0412",
        },
        {
            "id": SECONDARY_SIGNAL_ID,
            "beaconId": SECONDARY_BEACON_ID,
            "vesselId": SECONDARY_VESSEL_ID,
            "receivedAt": ago_(11),
            "severity": "high",
            "status": "unverified",
            "category": "406 MHz distress alert · weak burst",
            "summary": "Single burst decoded at low SNR. Position matches FV Meenakshi. Second burst awaited for confirmation.",
            "frequencyMhz": 406.0418,
            "modulation": "BPSK · 400 bps (simulated)",
            "rssiDbm": -116.6,
            "snrDb": 2.6,
            "decoded": True,
            "satellitePass": "SIM-PASS-0417",
        },
    ]

    environment = provider.get_conditions(now)
    env_inputs = SCENARIO_DRIFT_INPUTS
    drift_leeway_inputs = provider.get_drift_inputs(environment, 3.5)
    # The frontend scenario stores wind toward 048° from the meteorological value 228°.
    drift_leeway_inputs["windToDirectionDeg"] = env_inputs["windToDirectionDeg"]

    model_name = "Leeway ensemble (synthetic, 500 members)"
    assumptions = [
        "Drift = ocean current toward 041° (1.4 kn) + leeway 3.5% of wind toward 048° (17 kn). Vectors add east/north; 1 kn = 1.852 km/h.",
        "Vessel assumed fully adrift with high windage (fishing trawler, nets stowed).",
        "Observed vessel velocity is not added to the environmental drift forecast (no double counting).",
        "Uncertainty combines initial fix uncertainty (accuracy ÷ √observation count) with forecast error that grows with horizon and drift distance.",
        "Synthetic model for the prototype. Not a certified SAR drift system.",
    ]
    primary_prediction = compute_drift_prediction(
        {
            "vesselId": PRIMARY_VESSEL_ID,
            "beaconId": PRIMARY_BEACON_ID,
            "generatedAt": ago_(2),
            "model": model_name,
            "modelVersion": "v0.4-sim",
            "origin": {"lat": 20.418, "lon": 87.624},
            "hours": FORECAST_HOURS,
            "initialUncertaintyKm": 0.9,
            "observationCount": 3,
            "assumptions": assumptions,
        },
        drift_leeway_inputs,
        now - timedelta(minutes=2),
    )
    secondary_prediction = compute_drift_prediction(
        {
            "vesselId": SECONDARY_VESSEL_ID,
            "beaconId": SECONDARY_BEACON_ID,
            "generatedAt": ago_(11),
            "model": model_name,
            "modelVersion": "v0.4-sim",
            "origin": {"lat": 19.835, "lon": 88.51},
            "hours": FORECAST_HOURS,
            "initialUncertaintyKm": 2.6,
            "observationCount": 3,
            "assumptions": [
                "Weak bursts only: origin uncertainty is high.",
                "Drift model uses the same simulated environment as the primary contact.",
            ],
        },
        drift_leeway_inputs,
        now - timedelta(minutes=11),
    )

    rescue_assets = [
        {
            "id": "asset-samudra-prahari",
            "name": "Simulated Patrol Vessel Alpha",
            "type": "patrol-vessel",
            "operator": "Simulated maritime patrol service",
            "status": "en route",
            "position": {"lat": 20.245, "lon": 87.21},
            "speedKnots": 18,
            "etaMinutes": 83,
            "distanceKm": 46.2,
            "maxRangeKm": 1400,
            "serviceStatus": "operational",
            "availability": "assigned",
            "assignedMissionId": PRIMARY_MISSION_ID,
            "destination": None,
            "assignedAt": ago_(27),
            "dispatchedAt": ago_(27),
            "etaAt": to_iso(now + timedelta(minutes=83)),
            "notes": "Simulated long-range surface unit.",
            "simulated": True,
        },
        {
            "id": "asset-dornier-228",
            "name": "Simulated Search Aircraft A-1",
            "type": "aircraft",
            "operator": "Simulated maritime air unit",
            "status": "en route",
            "position": {"lat": 20.32, "lon": 86.98},
            "speedKnots": 135,
            "etaMinutes": 27,
            "distanceKm": 62.5,
            "maxRangeKm": 900,
            "serviceStatus": "operational",
            "availability": "assigned",
            "assignedMissionId": PRIMARY_MISSION_ID,
            "destination": None,
            "assignedAt": ago_(14),
            "dispatchedAt": ago_(14),
            "etaAt": to_iso(now + timedelta(minutes=27)),
            "notes": "Simulated fixed-wing search aircraft.",
            "simulated": True,
        },
        {
            "id": "asset-jaladhi",
            "name": "FV Jaladhi (assistance vessel)",
            "type": "assistance-vessel",
            "operator": "Simulated nearby fishing fleet",
            "status": "on scene",
            "position": {"lat": 20.312, "lon": 87.512},
            "speedKnots": 5,
            "etaMinutes": 0,
            "distanceKm": 0,
            "maxRangeKm": 500,
            "serviceStatus": "operational",
            "availability": "assigned",
            "assignedMissionId": PRIMARY_MISSION_ID,
            "destination": {"lat": 20.418, "lon": 87.624},
            "assignedAt": ago_(20),
            "dispatchedAt": ago_(20),
            "arrivedAt": ago_(9),
            "etaAt": None,
            "notes": "Simulated nearby vessel providing local assistance.",
            "simulated": True,
        },
        {
            "id": "asset-rashmoni",
            "name": "Simulated Patrol Vessel Gamma",
            "type": "patrol-vessel",
            "operator": "Simulated maritime patrol service",
            "status": "available",
            "position": {"lat": 19.35, "lon": 85.78},
            "speedKnots": 20,
            "etaMinutes": 0,
            "distanceKm": 0,
            "maxRangeKm": 1800,
            "serviceStatus": "operational",
            "availability": "available",
            "assignedMissionId": None,
            "destination": None,
            "notes": "Simulated patrol vessel on standby.",
            "simulated": True,
        },
        {
            "id": "asset-heli-1",
            "name": "Simulated Rescue Helicopter H-1",
            "type": "helicopter",
            "operator": "Simulated maritime air unit",
            "status": "available",
            "position": {"lat": 19.99, "lon": 87.08},
            "speedKnots": 110,
            "etaMinutes": 0,
            "distanceKm": 0,
            "maxRangeKm": 420,
            "serviceStatus": "operational",
            "availability": "available",
            "assignedMissionId": None,
            "destination": None,
            "notes": "Simulated rescue helicopter on southern standby. Limited range.",
            "simulated": True,
        },
        {
            "id": "asset-patrol-2",
            "name": "Simulated Patrol Vessel Beta",
            "type": "patrol-vessel",
            "operator": "Simulated maritime patrol service",
            "status": "available",
            "position": {"lat": 19.95, "lon": 87.35},
            "speedKnots": 24,
            "etaMinutes": 0,
            "distanceKm": 0,
            "maxRangeKm": 1500,
            "serviceStatus": "operational",
            "availability": "available",
            "assignedMissionId": None,
            "destination": None,
            "notes": "Simulated patrol vessel in the central search area.",
            "simulated": True,
        },
        {
            "id": "asset-sagarmitra",
            "name": "FV Sagarmitra (assistance vessel)",
            "type": "assistance-vessel",
            "operator": "Simulated nearby fishing fleet",
            "status": "available",
            "position": {"lat": 20.08, "lon": 87.18},
            "speedKnots": 9.5,
            "etaMinutes": 0,
            "distanceKm": 0,
            "maxRangeKm": 650,
            "serviceStatus": "operational",
            "availability": "available",
            "assignedMissionId": None,
            "destination": None,
            "notes": "Simulated nearby vessel available to assist.",
            "simulated": True,
        },
        {
            "id": "asset-heli-maint",
            "name": "Simulated Rescue Helicopter H-2",
            "type": "helicopter",
            "operator": "Simulated maritime air unit",
            "status": "unavailable",
            "position": {"lat": 20.2, "lon": 86.7},
            "speedKnots": 110,
            "etaMinutes": 0,
            "distanceKm": 0,
            "maxRangeKm": 420,
            "serviceStatus": "maintenance",
            "availability": "unavailable",
            "assignedMissionId": None,
            "destination": None,
            "notes": "Simulated maintenance status. Not available for tasking.",
            "simulated": True,
        },
    ]
    mission_assets = [a for a in rescue_assets if a["assignedMissionId"] == PRIMARY_MISSION_ID]

    missions = [
        {
            "id": PRIMARY_MISSION_ID,
            "code": "MS-2701",
            "title": "Operation Sagarkanya",
            "vesselId": PRIMARY_VESSEL_ID,
            "signalId": PRIMARY_SIGNAL_ID,
            "severity": "critical",
            "status": "searching",
            "openedAt": ago_(36),
            "confirmedAt": ago_(38),
            "assignedAt": ago_(27),
            "dispatchedAt": ago_(27),
            "coordinator": "Cmdr. A. Nair",
            "coordinationCentre": "MRCC Chennai (simulated)",
            "commsChannel": "VHF Ch 16 · SAR-TAC-02",
            "searchAreaRadiusKm": 4.2,
            "notes": "Search datum at +6 h forecast position. FV Jaladhi is on scene and starts a visual search. Other simulated assets are en route to the datum.",
            "assets": mission_assets,
            "timeline": [
                {"id": "tl-2701-7", "timestamp": ago_(2), "title": "Position update received", "detail": "EPIRB-IND-04172 burst decoded. Position 20.4180° N, 087.6240° E. Drift model refreshed.", "severity": "info"},
                {"id": "tl-2701-6", "timestamp": ago_(9), "title": "FV Jaladhi on scene", "detail": "Fishing vessel arrived 14 km south-west of datum. Visual search started along the drift line. No sighting yet.", "severity": "success"},
                {"id": "tl-2701-5", "timestamp": ago_(14), "title": "CG Dornier 228 airborne", "detail": "Coast Guard aircraft departed Bhubaneswar. ETA to datum 32 min. Electro-optical search to start on arrival.", "severity": "info"},
                {"id": "tl-2701-4", "timestamp": ago_(21), "title": "Drift prediction refreshed", "detail": "Leeway ensemble predicts drift NE at 2.0 kn. Search radius at +24 h is 13.8 km.", "severity": "info"},
                {"id": "tl-2701-3", "timestamp": ago_(27), "title": "ICGS Samudra Prahari tasked", "detail": "Coast Guard ship diverted from patrol. ETA to datum 83 min at 18 kn.", "severity": "info"},
                {"id": "tl-2701-2", "timestamp": ago_(37), "title": "Mission opened", "detail": "MRCC opened rescue mission MS-2701 after alert confirmation. Distress severity set to CRITICAL.", "severity": "critical"},
                {"id": "tl-2701-1", "timestamp": ago_(38), "title": "Distress alert decoded", "detail": "406 MHz burst from EPIRB-IND-04172 decoded with valid CRC. Manual activation, position enclosed.", "severity": "critical"},
            ],
        },
        {
            "id": SECONDARY_MISSION_ID,
            "code": "MS-2702",
            "title": "Operation Meenakshi · monitoring",
            "vesselId": SECONDARY_VESSEL_ID,
            "signalId": SECONDARY_SIGNAL_ID,
            "severity": "high",
            "status": "awaiting-assignment",
            "openedAt": ago_(8),
            "coordinator": "Lt. S. Verma",
            "coordinationCentre": "MRCC Chennai (simulated)",
            "commsChannel": "VHF Ch 16 · watch channel",
            "searchAreaRadiusKm": 7.6,
            "notes": "Weak single burst from EPIRB-IND-07733. Battery at 14 %. Mission is awaiting asset assignment until a second burst confirms the alert.",
            "assets": [],
            "timeline": [
                {"id": "tl-2702-4", "timestamp": ago_(4), "title": "Assets placed on warning", "detail": "ICGS Rani Rashmoni warned at Gopalpur. No tasking until the alert is confirmed.", "severity": "info"},
                {"id": "tl-2702-3", "timestamp": ago_(8), "title": "Coordination started", "detail": "MS-2702 opened to track the unverified contact. Next beacon burst expected within 50 s.", "severity": "high"},
                {"id": "tl-2702-2", "timestamp": ago_(11), "title": "Weak burst decoded", "detail": "EPIRB-IND-07733 burst decoded at SNR 2.6 dB. CRC valid. Battery field reports 14 %.", "severity": "high"},
            ],
        },
    ]

    rf_history = [
        {"id": "rf-01", "timestamp": ago_(0, 38), "beaconId": PRIMARY_BEACON_ID, "frequencyMhz": 406.0371, "rssiDbm": -103.8, "snrDb": 9.8, "elevationDeg": 61.4, "durationMs": 520, "frames": 2, "status": "decoded"},
        {"id": "rf-02", "timestamp": ago_(1, 28), "beaconId": PRIMARY_BEACON_ID, "frequencyMhz": 406.0373, "rssiDbm": -105.1, "snrDb": 8.9, "elevationDeg": 58.2, "durationMs": 520, "frames": 2, "status": "decoded"},
        {"id": "rf-03", "timestamp": ago_(2, 18), "beaconId": PRIMARY_BEACON_ID, "frequencyMhz": 406.0372, "rssiDbm": -106.4, "snrDb": 7.6, "elevationDeg": 54.9, "durationMs": 520, "frames": 1, "status": "partial"},
        {"id": "rf-04", "timestamp": ago_(3, 8), "beaconId": PRIMARY_BEACON_ID, "frequencyMhz": 406.0370, "rssiDbm": -104.6, "snrDb": 9.1, "elevationDeg": 50.8, "durationMs": 520, "frames": 2, "status": "decoded"},
        {"id": "rf-05", "timestamp": ago_(4, 5), "beaconId": TEST_BEACON_ID, "frequencyMhz": 406.0295, "rssiDbm": -91.7, "snrDb": 14.1, "elevationDeg": 72.0, "durationMs": 520, "frames": 2, "status": "decoded"},
        {"id": "rf-06", "timestamp": ago_(4, 46), "beaconId": PRIMARY_BEACON_ID, "frequencyMhz": 406.0374, "rssiDbm": -110.2, "snrDb": 4.8, "elevationDeg": 31.5, "durationMs": 520, "frames": 0, "status": "crc-error"},
        {"id": "rf-07", "timestamp": ago_(7, 40), "beaconId": SECONDARY_BEACON_ID, "frequencyMhz": 406.0418, "rssiDbm": -116.6, "snrDb": 2.6, "elevationDeg": 22.4, "durationMs": 520, "frames": 1, "status": "decoded"},
        {"id": "rf-08", "timestamp": ago_(8, 30), "beaconId": PRIMARY_BEACON_ID, "frequencyMhz": 406.0372, "rssiDbm": -101.9, "snrDb": 10.6, "elevationDeg": 66.2, "durationMs": 520, "frames": 2, "status": "decoded"},
        {"id": "rf-09", "timestamp": ago_(10, 12), "beaconId": PRIMARY_BEACON_ID, "frequencyMhz": 406.0373, "rssiDbm": -108.7, "snrDb": 6.2, "elevationDeg": 44.0, "durationMs": 520, "frames": 1, "status": "partial"},
        {"id": "rf-10", "timestamp": ago_(12, 5), "beaconId": SECONDARY_BEACON_ID, "frequencyMhz": 406.0419, "rssiDbm": -118.9, "snrDb": 1.8, "elevationDeg": 18.1, "durationMs": 520, "frames": 0, "status": "crc-error"},
    ]

    decoded_messages = [
        {"field": "Message type", "value": "Distress alert · short message (simulated)"},
        {"field": "Beacon ID", "value": "EPIRB-IND-04172 · hex 9C4F2A1"},
        {"field": "Activation", "value": "Manual (water-immersion switch: dry)"},
        {"field": "Position source", "value": "Internal GNSS (simulated)"},
        {"field": "Latitude", "value": "20.4180° N"},
        {"field": "Longitude", "value": "087.6240° E"},
        {"field": "Course over ground", "value": "048°"},
        {"field": "Speed over ground", "value": "0.4 kn"},
        {"field": "Battery", "value": "76 %"},
        {"field": "Test flag", "value": "No · live distress"},
        {"field": "CRC", "value": "Valid (24-bit, simulated)"},
    ]

    receiver = {
        "stationId": "GS-REPLICA-01",
        "name": "Ground Payload Replica · Paradip",
        "location": "Paradip, Odisha, India · 20.316° N, 086.611° E",
        "mode": "simulated",
        "status": "online",
        "bandLabel": "406 MHz uplink · L-band downlink (simulated)",
        "downlinkMhz": 1544.5,
        "antenna": "Yagi array + LNA (replica)",
        "antennaGainDbi": 12,
        "lnaGainDb": 20,
        "noiseFloorDbm": -118,
        "uptimeSec": 5 * 3600 + 27 * 60 + 12,
        "lastSync": ago_(0, 6),
        "packetsReceived": 1284,
        "packetsDecoded": 1279,
        "packetsDropped": 5,
        "cpuLoadPercent": 23,
        "temperatureC": 41.2,
        "firmware": "replica-fw 0.9.2-sim",
        "notice": "Ground-based simulation replica. No live satellite link or real RF reception is used.",
    }

    events = [
        {"id": "ev-01", "timestamp": ago_(0, 40), "category": "signal", "severity": "info", "message": "Burst received from EPIRB-IND-04172 · RSSI −103.8 dBm · SNR 9.8 dB", "source": "GS-REPLICA-01"},
        {"id": "ev-02", "timestamp": ago_(6), "category": "weather", "severity": "info", "message": "Environment model refreshed · wind SW 17 kn, current NE 1.4 kn", "source": "ENV-SIM"},
        {"id": "ev-03", "timestamp": ago_(9), "category": "mission", "severity": "success", "message": "FV Jaladhi on scene · visual search started 14 km SW of datum", "source": "MS-2701"},
        {"id": "ev-04", "timestamp": ago_(11), "category": "signal", "severity": "warning", "message": "Weak burst decoded from EPIRB-IND-07733 · SNR 2.6 dB · alert unverified", "source": "GS-REPLICA-01"},
        {"id": "ev-05", "timestamp": ago_(14), "category": "mission", "severity": "info", "message": "CG Dornier 228 airborne from Bhubaneswar · ETA 32 min", "source": "MS-2701"},
        {"id": "ev-06", "timestamp": ago_(21), "category": "system", "severity": "info", "message": "Drift prediction #3 generated · search radius 13.8 km at +24 h", "source": "DRIFT-SIM"},
        {"id": "ev-07", "timestamp": ago_(27), "category": "mission", "severity": "info", "message": "ICGS Samudra Prahari tasked · ETA 83 min", "source": "MS-2701"},
        {"id": "ev-08", "timestamp": ago_(36), "category": "mission", "severity": "critical", "message": "Rescue mission MS-2701 opened · Operation Sagarkanya", "source": "MRCC-SIM"},
        {"id": "ev-09", "timestamp": ago_(38), "category": "signal", "severity": "critical", "message": "406 MHz distress alert decoded · EPIRB-IND-04172 · 20.4180° N 087.6240° E", "source": "GS-REPLICA-01"},
        {"id": "ev-10", "timestamp": ago_(52), "category": "power", "severity": "warning", "message": "EPIRB-IND-07733 battery low · 14 % (estimated)", "source": "POWER-SIM"},
        {"id": "ev-11", "timestamp": ago_(71), "category": "system", "severity": "success", "message": "Ground payload replica GS-REPLICA-01 online · simulation mode", "source": "GS-REPLICA-01"},
        {"id": "ev-12", "timestamp": ago_(95), "category": "system", "severity": "info", "message": "Receiver self-test complete · noise floor −118 dBm", "source": "GS-REPLICA-01"},
    ]

    notifications = [
        {"id": "nt-01", "timestamp": ago_(38), "title": "Critical distress alert", "body": "EPIRB-IND-04172 · MFV Sagarkanya · 7 crew · 20.4180° N, 087.6240° E", "severity": "critical", "read": False},
        {"id": "nt-02", "timestamp": ago_(11), "title": "Unverified distress burst", "body": "EPIRB-IND-07733 · FV Meenakshi · weak signal, confirmation pending", "severity": "high", "read": False},
        {"id": "nt-03", "timestamp": ago_(9), "title": "FV Jaladhi on scene", "body": "First rescue asset reached the search area of mission MS-2701", "severity": "success", "read": False},
        {"id": "nt-04", "timestamp": ago_(52), "title": "Beacon battery low", "body": "EPIRB-IND-07733 battery at 14 % (estimated from model)", "severity": "high", "read": True},
    ]

    power = build_power_analytics(
        primary_beacon["id"],
        primary_beacon["batteryPercent"],
        primary_beacon["txIntervalSec"],
        primary_beacon["burstDurationMs"],
        primary_beacon["batteryCapacityMah"],
    )

    primary_drift = drift_summary(env_inputs, now)
    primary_back_heading = (primary_drift["headingDeg"] + 180) % 360

    def primary_fix_at(minutes_ago: float) -> dict:
        return offset_point(
            {"lat": 20.418, "lon": 87.624},
            primary_back_heading,
            primary_drift["speedKnots"] * 1.852 * (minutes_ago / 60),
        )

    def secondary_fix_at(minutes_ago: float) -> dict:
        return offset_point(
            {"lat": 19.835, "lon": 88.51},
            (primary_drift["headingDeg"] + 180) % 360,
            primary_drift["speedKnots"] * 1.852 * (minutes_ago / 60),
        )

    fix_primary1 = primary_fix_at(32)
    fix_primary2 = primary_fix_at(16)
    fix_secondary1 = secondary_fix_at(28)
    fix_secondary2 = secondary_fix_at(19)
    fix_secondary3 = secondary_fix_at(11)

    observations = [
        {"id": "obs-s3", "timestamp": ago_(11), "beaconId": SECONDARY_BEACON_ID, "vesselId": SECONDARY_VESSEL_ID, "lat": fix_secondary3["lat"], "lon": fix_secondary3["lon"], "accuracyKm": 2.6, "source": "EPIRB-IND-07733 · decoded GNSS burst (simulated, weak)", "signalId": SECONDARY_SIGNAL_ID, "kind": "gnss"},
        {"id": "obs-s2", "timestamp": ago_(19), "beaconId": SECONDARY_BEACON_ID, "vesselId": SECONDARY_VESSEL_ID, "lat": fix_secondary2["lat"], "lon": fix_secondary2["lon"], "accuracyKm": 2.6, "source": "EPIRB-IND-07733 · decoded GNSS burst (simulated, weak)", "signalId": SECONDARY_SIGNAL_ID, "kind": "gnss"},
        {"id": "obs-s1", "timestamp": ago_(28), "beaconId": SECONDARY_BEACON_ID, "vesselId": SECONDARY_VESSEL_ID, "lat": fix_secondary1["lat"], "lon": fix_secondary1["lon"], "accuracyKm": 2.6, "source": "EPIRB-IND-07733 · decoded GNSS burst (simulated, weak)", "signalId": SECONDARY_SIGNAL_ID, "kind": "gnss"},
        {"id": "obs-p3", "timestamp": ago_(2, 10), "beaconId": PRIMARY_BEACON_ID, "vesselId": PRIMARY_VESSEL_ID, "lat": 20.418, "lon": 87.624, "accuracyKm": 0.9, "source": "EPIRB-IND-04172 · GNSS-encoded position (simulated)", "signalId": PRIMARY_SIGNAL_ID, "kind": "gnss"},
        {"id": "obs-p2", "timestamp": ago_(16), "beaconId": PRIMARY_BEACON_ID, "vesselId": PRIMARY_VESSEL_ID, "lat": fix_primary2["lat"], "lon": fix_primary2["lon"], "accuracyKm": 0.9, "source": "EPIRB-IND-04172 · decoded GNSS burst (simulated)", "signalId": PRIMARY_SIGNAL_ID, "kind": "gnss"},
        {"id": "obs-p1", "timestamp": ago_(32), "beaconId": PRIMARY_BEACON_ID, "vesselId": PRIMARY_VESSEL_ID, "lat": fix_primary1["lat"], "lon": fix_primary1["lon"], "accuracyKm": 0.9, "source": "EPIRB-IND-04172 · decoded GNSS burst (simulated)", "signalId": PRIMARY_SIGNAL_ID, "kind": "gnss"},
    ]

    primary_series = _build_rf_series(now, 20270412)

    energy_states = []
    for beacon in beacons:
        beacon_obs = sorted(o["timestamp"] for o in observations if o["beaconId"] == beacon["id"])
        energy_states.append(
            energy_mod.create_beacon_energy_state(
                beacon,
                energy_mod.DEFAULT_ENERGY_CONFIG,
                now_ms,
                {
                    "observationsReceived": len(beacon_obs),
                    "transmissions": len([r for r in rf_history if r["beaconId"] == beacon["id"]]),
                    "lastObservationAt": beacon_obs[-1] if beacon_obs else None,
                },
            )
        )
    energy = energy_mod.build_energy_snapshot(energy_mod.DEFAULT_ENERGY_CONFIG, energy_states, now_ms)

    return {
        "scenario": {
            "name": SCENARIO_NAME,
            "description": "Stranded fishing vessel in the Bay of Bengal. All telemetry is simulated by the ground payload replica.",
            "region": "Bay of Bengal · off Paradip, Odisha",
            "synthetic": True,
        },
        "generatedAt": to_iso(now),
        "tick": 0,
        "vessels": vessels,
        "beacons": beacons,
        "distressSignals": distress_signals,
        "environment": environment,
        "driftPredictions": [primary_prediction, secondary_prediction],
        "rfHistory": rf_history,
        "rfStrengthSeries": primary_series,
        "rfStrengthByBeacon": {
            PRIMARY_BEACON_ID: primary_series,
            SECONDARY_BEACON_ID: _build_rf_series(now, 7733, 12),
            TEST_BEACON_ID: _build_rf_series(now, 1029, 10),
            STANDBY_BEACON_ID: [],
        },
        "observations": observations,
        "waveform": _build_waveform(2701),
        "decodedMessages": decoded_messages,
        "power": power,
        "energy": energy,
        "missions": missions,
        "rescueAssets": rescue_assets,
        "receiver": receiver,
        "events": events,
        "notifications": notifications,
    }
