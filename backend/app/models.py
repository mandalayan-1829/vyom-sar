"""Pydantic v2 models that mirror frontend/src/types/index.ts exactly.

Field names use the frontend camelCase names so JSON needs no aliasing.
`extra="forbid"` keeps backend output strict to the approved contract.
"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


Severity = Literal["critical", "high", "medium", "low", "warning", "info", "success"]
VesselStatus = Literal["distressed", "adrift", "underway", "rescue-en-route"]
BeaconKind = Literal["EPIRB", "PLB", "AIS-SART"]
BeaconStatus = Literal["distress", "test", "standby", "offline"]
BeaconMode = Literal["active", "sleep", "test"]
SignalStatus = Literal["confirmed", "unverified", "false-alarm"]
RfStatus = Literal["decoded", "partial", "crc-error"]
MissionStatus = Literal[
    "active",
    "coordinating",
    "standby",
    "complete",
    "awaiting-assignment",
    "asset-assigned",
    "dispatched",
    "en-route",
    "searching",
    "rescue-confirmed",
    "resolved",
]
MissionAssetType = Literal[
    "patrol-vessel",
    "helicopter",
    "assistance-vessel",
    "ship",
    "aircraft",
    "fishing-vessel",
]
RescueAssetStatus = Literal[
    "available", "assigned", "en route", "on scene", "returning", "unavailable"
]
EnergyPolicyKey = Literal[
    "standby",
    "emergency-acquisition",
    "confirmed-distress",
    "rescue-approach",
    "low-battery",
    "test-mode",
    "resolved",
]
EnergyTimelineKind = Literal[
    "tx", "received", "gnss", "policy", "override", "depleted", "resolved"
]


class GeoPoint(StrictModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


class VesselPosition(GeoPoint):
    timestamp: str
    accuracyKm: float = Field(ge=0)
    source: str


class Vessel(StrictModel):
    id: str
    name: str
    type: str
    registration: str
    callSign: str
    flag: str
    crewCount: int = Field(ge=0)
    homePort: str
    lengthM: float = Field(gt=0)
    status: VesselStatus
    lastKnownPosition: VesselPosition
    headingDeg: float = Field(ge=0, le=360)
    speedKnots: float = Field(ge=0)
    notes: Optional[str] = None


class Beacon(StrictModel):
    id: str
    shortId: str
    kind: BeaconKind
    vesselId: Optional[str]
    frequencyMhz: float = Field(gt=0)
    protocol: str
    status: BeaconStatus
    mode: BeaconMode
    batteryPercent: float = Field(ge=0, le=100)
    batteryCapacityMah: float = Field(gt=0)
    txIntervalSec: float = Field(gt=0)
    burstDurationMs: float = Field(gt=0)
    lastTransmission: str
    nextTransmissionSec: float = Field(ge=0)
    signalStrengthDbm: float
    snrDb: float
    registeredTo: str


class DecodedSignalPayload(StrictModel):
    beaconId: str
    beaconKind: BeaconKind
    vesselId: Optional[str]
    position: GeoPoint
    crcValid: bool
    testFlag: bool


class DistressSignal(StrictModel):
    id: str
    beaconId: str
    vesselId: Optional[str]
    receivedAt: str
    severity: Severity
    status: SignalStatus
    category: str
    summary: str
    frequencyMhz: float = Field(gt=0)
    modulation: str
    rssiDbm: float
    snrDb: float
    decoded: bool
    satellitePass: str
    encodedBeaconId: Optional[str] = None
    encodedPosition: Optional[GeoPoint] = None
    decodedPayload: Optional[DecodedSignalPayload] = None
    testTransmission: Optional[bool] = None
    resolvedAt: Optional[str] = None


class RfObservation(StrictModel):
    id: str
    timestamp: str
    beaconId: str
    frequencyMhz: float
    rssiDbm: float
    snrDb: float
    elevationDeg: float
    durationMs: float
    frames: int = Field(ge=0)
    status: RfStatus


class PositionObservation(StrictModel):
    id: str
    timestamp: str
    beaconId: str
    vesselId: Optional[str]
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    accuracyKm: float = Field(ge=0)
    source: str
    signalId: Optional[str] = None
    kind: Optional[Literal["gnss", "estimated"]] = None


class VelocityEstimate(StrictModel):
    speedKnots: float = Field(ge=0)
    headingDeg: float = Field(ge=0, le=360)
    observationCount: int = Field(ge=0)
    spanSeconds: float = Field(ge=0)
    fromTimestamp: Optional[str]
    toTimestamp: Optional[str]
    basis: Literal["observations", "insufficient"]


class DecodedMessage(StrictModel):
    field: str
    value: str


class SignalStrengthSample(StrictModel):
    time: str
    timestamp: str
    rssiDbm: float
    snrDb: float


class WindConditions(StrictModel):
    speedKmh: float
    speedKnots: float = Field(ge=0)
    fromDirectionDeg: float = Field(ge=0, le=360)
    fromLabel: str
    gustKmh: float


class CurrentConditions(StrictModel):
    speedKnots: float = Field(ge=0)
    toDirectionDeg: float = Field(ge=0, le=360)
    toLabel: str
    seaSurfaceTempC: float


class EnvironmentalConditions(StrictModel):
    observedAt: str
    source: str
    validForHours: float = Field(ge=0)
    wind: WindConditions
    current: CurrentConditions
    waveHeightM: float = Field(ge=0)
    visibilityKm: float = Field(ge=0)
    airTempC: float
    pressureHpa: float
    cloudCoverPercent: float = Field(ge=0, le=100)


class DriftPoint(StrictModel):
    hours: float = Field(ge=0)
    eta: str
    position: GeoPoint
    uncertaintyKm: float = Field(ge=0)
    semiMajorKm: Optional[float] = None
    semiMinorKm: Optional[float] = None
    areaKm2: Optional[float] = None
    speedKnots: float
    headingDeg: float
    confidencePercent: float


class DriftInputs(StrictModel):
    currentSpeedKnots: float
    currentToDirectionDeg: float
    windSpeedKnots: float
    windToDirectionDeg: float
    leewayPercent: float


class DriftPrediction(StrictModel):
    vesselId: str
    beaconId: str
    generatedAt: str
    model: str
    modelVersion: str
    leewayPercent: float
    leewayDriftKnots: float
    totalDriftKnots: float
    driftHeadingDeg: float
    inputs: Optional[DriftInputs] = None
    observationCount: Optional[int] = None
    initialUncertaintyKm: Optional[float] = None
    points: list[DriftPoint]
    assumptions: list[str]


class PowerModeComparison(StrictModel):
    key: Literal["standard", "extended", "power-save", "continuous"]
    mode: str
    txIntervalSec: Optional[float]
    dutyCyclePercent: float
    avgCurrentMa: float
    estimatedLifeHours: Optional[float]
    note: str


class PowerHourSample(StrictModel):
    hour: float
    standardMah: float
    extendedMah: float
    powerSaveMah: float


class BatteryHourSample(StrictModel):
    hour: float
    percent: float


class PowerAnalytics(StrictModel):
    beaconId: str
    batteryPercent: float
    capacityMah: float
    nominalVoltageV: float
    chemistry: str
    estimatedRemainingHours: float
    estimatedLifeAtFullHours: float
    averageCurrentMa: float
    peakCurrentMa: float
    txPeakPowerW: float
    txIntervalSec: float
    burstDurationMs: float
    activeModeSec: float
    sleepModeSec: float
    dutyCyclePercent: float
    energyUsedMah: float
    sourceLabel: str
    measurementNotice: str
    hourlySeries: list[PowerHourSample]
    batterySeries: list[BatteryHourSample]
    modeComparison: list[PowerModeComparison]


class EnergyConfig(StrictModel):
    policyMode: Literal["fixed", "adaptive"]
    batteryCapacityMah: float
    batteryVoltageV: float
    usableCapacityPercent: float
    mcuActiveMa: float
    mcuSleepMa: float
    gnssAcquisitionMa: float
    gnssTrackingMa: float
    rfTransmitMa: float
    standbyElectronicsMa: float
    receiverCircuitMa: float
    rfBurstDurationMs: float
    gnssAcquisitionDurationSec: float
    gnssTrackingDurationSec: float
    baseTxIntervalSec: float
    baseGnssSamplingIntervalSec: float
    minTxIntervalSec: float
    maxTxIntervalSec: float
    minGnssIntervalSec: float
    maxGnssIntervalSec: float
    minPolicyDwellSec: float
    lowBatteryThresholdPercent: float
    criticalBatteryPercent: float
    emergencyOverride: bool
    feedbackChannelEnabled: bool
    feedbackWindowSec: float
    receptionProbability: float
    syntheticSeed: int
    uncertaintyGrowthKmPerHour: float
    comparisonDurationHours: float


class BatteryHistoryPoint(StrictModel):
    timestamp: str
    percent: float = Field(ge=0, le=100)
    policy: EnergyPolicyKey


class EnergyTimelineEvent(StrictModel):
    id: str
    timestamp: str
    kind: EnergyTimelineKind
    label: str
    detail: str


class BeaconEnergyState(StrictModel):
    beaconId: str
    capacityMah: float
    usableCapacityMah: float
    remainingMah: float = Field(ge=0)
    batteryPercent: float = Field(ge=0, le=100)
    policy: EnergyPolicyKey
    policyLabel: str
    policyExplanation: str
    policySince: str
    policySwitches: int = Field(ge=0)
    overrideActive: bool
    feedbackActive: bool
    transmitting: bool
    gnssEnabled: bool
    txIntervalSec: float
    gnssSamplingIntervalSec: float
    nextTransmissionSec: float = Field(ge=0)
    nextGnssSampleSec: float = Field(ge=0)
    transmissions: int = Field(ge=0)
    observationsReceived: int = Field(ge=0)
    gnssSamples: int = Field(ge=0)
    cumulativeChargeMah: float
    cumulativeEnergyWh: float
    instantaneousPowerMw: float
    averageCurrentMa: float
    averagePowerMw: float
    estimatedRemainingHours: Optional[float]
    energyPerObservationWh: Optional[float]
    depleted: bool
    lastTransmissionAt: Optional[str]
    lastObservationAt: Optional[str]
    lastGnssSampleAt: Optional[str]
    lastAckAt: Optional[str]
    incidentResolved: bool
    batteryHistory: list[BatteryHistoryPoint]
    timeline: list[EnergyTimelineEvent]


class EnergyComparisonMetrics(StrictModel):
    strategy: Literal["fixed", "adaptive"]
    cumulativeEnergyWh: float
    remainingMah: float
    remainingPercent: float
    estimatedLifetimeHours: Optional[float]
    transmissions: int = Field(ge=0)
    observations: int = Field(ge=0)
    meanObservationIntervalSec: Optional[float]
    maxObservationGapSec: Optional[float]
    detectionLatencySec: Optional[float]
    updateLatencySec: Optional[float]
    finalPositionUncertaintyKm: float
    maxPositionUncertaintyKm: float
    meanPositionUncertaintyKm: float
    finalPolicy: EnergyPolicyKey
    policyChanges: int = Field(ge=0)


class EnergyComparisonSeriesPoint(StrictModel):
    hour: float
    fixedPercent: float
    adaptivePercent: float
    fixedUncertaintyKm: float
    adaptiveUncertaintyKm: float


class EnergyComparison(StrictModel):
    baseline: EnergyComparisonMetrics
    adaptive: EnergyComparisonMetrics
    energySavingsPercent: Optional[float]
    durationHours: float
    generatedAt: str
    notice: str
    equations: list[str]
    series: list[EnergyComparisonSeriesPoint]


class EnergySnapshot(StrictModel):
    config: EnergyConfig
    states: list[BeaconEnergyState]
    comparison: EnergyComparison
    modelNotice: str
    equations: list[str]
    assumptions: list[str]


class MissionAssetBase(StrictModel):
    id: str
    name: str
    type: MissionAssetType
    operator: str
    status: RescueAssetStatus
    position: GeoPoint
    speedKnots: float = Field(ge=0)
    etaMinutes: float = Field(ge=0)
    distanceKm: float = Field(ge=0)


class RescueAsset(MissionAssetBase):
    maxRangeKm: float = Field(ge=0)
    serviceStatus: Literal["operational", "maintenance"]
    availability: Literal["available", "assigned", "unavailable"]
    assignedMissionId: Optional[str]
    destination: Optional[GeoPoint]
    assignedAt: Optional[str] = None
    dispatchedAt: Optional[str] = None
    arrivedAt: Optional[str] = None
    etaAt: Optional[str] = None
    notes: Optional[str] = None
    simulated: bool


class MissionTimelineEntry(StrictModel):
    id: str
    timestamp: str
    title: str
    detail: str
    severity: Severity


class MissionSummary(StrictModel):
    missionId: str
    missionCode: str
    vesselId: str
    vesselName: str
    beaconId: str
    signalId: str
    detectedAt: str
    confirmedAt: Optional[str]
    assignedAt: Optional[str]
    dispatchedAt: Optional[str]
    rescueConfirmedAt: Optional[str]
    resolvedAt: str
    totalDurationSeconds: float
    assignedAssetIds: list[str]
    assignedAssetNames: list[str]
    finalKnownPosition: GeoPoint
    observationCount: int = Field(ge=0)
    finalSearchAreaRadiusKm: float
    finalSearchAreaSemiMajorKm: float
    finalSearchAreaSemiMinorKm: float
    finalSearchAreaKm2: float
    finalSearchAreaAt: Optional[str]
    generatedAt: str
    notice: str


class RescueMission(StrictModel):
    id: str
    code: str
    title: str
    vesselId: str
    signalId: str
    severity: Severity
    status: MissionStatus
    openedAt: str
    confirmedAt: Optional[str] = None
    assignedAt: Optional[str] = None
    dispatchedAt: Optional[str] = None
    rescueConfirmedAt: Optional[str] = None
    resolvedAt: Optional[str] = None
    summary: Optional[MissionSummary] = None
    coordinator: str
    coordinationCentre: str
    commsChannel: str
    searchAreaRadiusKm: float = Field(ge=0)
    notes: str
    assets: list[RescueAsset]
    timeline: list[MissionTimelineEntry]


class ReceiverStatus(StrictModel):
    stationId: str
    name: str
    location: str
    mode: Literal["simulated", "live"]
    status: Literal["online", "degraded", "offline"]
    bandLabel: str
    downlinkMhz: float
    antenna: str
    antennaGainDbi: float
    lnaGainDb: float
    noiseFloorDbm: float
    uptimeSec: float = Field(ge=0)
    lastSync: str
    packetsReceived: int = Field(ge=0)
    packetsDecoded: int = Field(ge=0)
    packetsDropped: int = Field(ge=0)
    cpuLoadPercent: float = Field(ge=0, le=100)
    temperatureC: float
    firmware: str
    notice: str


class SystemEvent(StrictModel):
    id: str
    timestamp: str
    category: Literal["signal", "mission", "system", "weather", "power"]
    severity: Severity
    message: str
    source: str


class NotificationItem(StrictModel):
    id: str
    timestamp: str
    title: str
    body: str
    severity: Severity
    read: bool


class ScenarioInfo(StrictModel):
    name: str
    description: str
    region: str
    synthetic: bool


class SarSnapshot(StrictModel):
    scenario: ScenarioInfo
    generatedAt: str
    tick: int = Field(ge=0)
    vessels: list[Vessel]
    beacons: list[Beacon]
    distressSignals: list[DistressSignal]
    environment: EnvironmentalConditions
    driftPredictions: list[DriftPrediction]
    missions: list[RescueMission]
    rescueAssets: list[RescueAsset]
    rfHistory: list[RfObservation]
    rfStrengthSeries: list[SignalStrengthSample]
    rfStrengthByBeacon: Optional[dict[str, list[SignalStrengthSample]]] = None
    observations: list[PositionObservation]
    waveform: list[float]
    decodedMessages: list[DecodedMessage]
    power: PowerAnalytics
    energy: Optional[EnergySnapshot] = None
    receiver: ReceiverStatus
    events: list[SystemEvent]
    notifications: list[NotificationItem]
