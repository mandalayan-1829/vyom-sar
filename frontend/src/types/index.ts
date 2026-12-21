/**
 * Shared domain types for VYOM-SAR.
 *
 * All telemetry in the default build is SIMULATED (ground payload replica).
 * The shapes below are designed so a real backend can replace the simulated
 * service without changing UI components.
 */

/** Alert severity, plus event tones used by the system event feed. */
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'warning' | 'info' | 'success';

export type Tone = 'accent' | 'azure' | 'danger' | 'success' | 'warn' | 'muted';

/* ------------------------------------------------------------------ */
/* Geography                                                           */
/* ------------------------------------------------------------------ */

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface TimedGeoPoint extends GeoPoint {
  timestamp: string;
}

/* ------------------------------------------------------------------ */
/* Vessels                                                             */
/* ------------------------------------------------------------------ */

export type VesselStatus = 'distressed' | 'adrift' | 'underway' | 'rescue-en-route';

export interface Vessel {
  id: string;
  name: string;
  type: string;
  registration: string;
  callSign: string;
  flag: string;
  crewCount: number;
  homePort: string;
  lengthM: number;
  status: VesselStatus;
  /** Estimated position derived from beacon observations (not raw GNSS). */
  lastKnownPosition: TimedGeoPoint & {
    accuracyKm: number;
    source: string;
  };
  headingDeg: number;
  speedKnots: number;
  notes?: string;
}

/* ------------------------------------------------------------------ */
/* Beacons                                                             */
/* ------------------------------------------------------------------ */

export type BeaconKind = 'EPIRB' | 'PLB' | 'AIS-SART';
export type BeaconStatus = 'distress' | 'test' | 'standby' | 'offline';
export type BeaconMode = 'active' | 'sleep' | 'test';

export interface Beacon {
  id: string;
  /** Short display id, e.g. BCN-4172 */
  shortId: string;
  kind: BeaconKind;
  vesselId: string | null;
  frequencyMhz: number;
  protocol: string;
  status: BeaconStatus;
  mode: BeaconMode;
  batteryPercent: number;
  batteryCapacityMah: number;
  /** Nominal interval between bursts while active (seconds). */
  txIntervalSec: number;
  /** Duration of a single burst (milliseconds). */
  burstDurationMs: number;
  lastTransmission: string;
  /** Seconds until the next nominal burst (driven by the simulator). */
  nextTransmissionSec: number;
  signalStrengthDbm: number;
  snrDb: number;
  registeredTo: string;
}

/* ------------------------------------------------------------------ */
/* Distress signals and RF observations                                */
/* ------------------------------------------------------------------ */

export type SignalStatus = 'confirmed' | 'unverified' | 'false-alarm';

export interface DistressSignal {
  id: string;
  beaconId: string;
  vesselId: string | null;
  receivedAt: string;
  severity: Severity;
  status: SignalStatus;
  category: string;
  summary: string;
  frequencyMhz: number;
  modulation: string;
  rssiDbm: number;
  snrDb: number;
  decoded: boolean;
  /** Identifier of the simulated satellite pass that carried the burst. */
  satellitePass: string;
  /** Encoded beacon id carried by the simulated burst (before decoding). */
  encodedBeaconId?: string;
  /** Encoded GNSS position carried by the simulated burst (before decoding). */
  encodedPosition?: GeoPoint;
  /** Fields extracted by the Decode and Confirm action. */
  decodedPayload?: DecodedSignalPayload;
  /** Test frames are logged but never open a rescue mission. */
  testTransmission?: boolean;
  /** Set when the linked mission is resolved. Historical signals are kept. */
  resolvedAt?: string;
}

export interface DecodedSignalPayload {
  beaconId: string;
  beaconKind: BeaconKind;
  vesselId: string | null;
  position: GeoPoint;
  crcValid: boolean;
  testFlag: boolean;
}

export interface RfObservation {
  id: string;
  timestamp: string;
  beaconId: string;
  frequencyMhz: number;
  rssiDbm: number;
  snrDb: number;
  elevationDeg: number;
  durationMs: number;
  frames: number;
  status: 'decoded' | 'partial' | 'crc-error';
}

/** One simulated GNSS position fix decoded from a beacon burst (measured position). */
export interface PositionObservation {
  id: string;
  timestamp: string;
  beaconId: string;
  vesselId: string | null;
  lat: number;
  lon: number;
  accuracyKm: number;
  source: string;
  /** Distress signal whose frame carried this position. */
  signalId?: string;
  /** Where the position comes from. All values are simulated. */
  kind?: 'gnss' | 'estimated';
}

/** Estimated velocity from multiple position observations. */
export interface VelocityEstimate {
  speedKnots: number;
  headingDeg: number;
  observationCount: number;
  /** Time span between the first and last observation used (seconds). */
  spanSeconds: number;
  fromTimestamp: string | null;
  toTimestamp: string | null;
  basis: 'observations' | 'insufficient';
}

export interface DecodedMessage {
  field: string;
  value: string;
}

export interface SignalStrengthSample {
  time: string;
  /** ISO timestamp, used for chart tooltips. */
  timestamp: string;
  rssiDbm: number;
  snrDb: number;
}

/* ------------------------------------------------------------------ */
/* Environment and drift prediction                                    */
/* ------------------------------------------------------------------ */

export interface WindConditions {
  speedKmh: number;
  speedKnots: number;
  /** Meteorological convention: direction the wind blows FROM. */
  fromDirectionDeg: number;
  fromLabel: string;
  gustKmh: number;
}

export interface CurrentConditions {
  speedKnots: number;
  /** Oceanographic convention: direction the current flows TOWARD. */
  toDirectionDeg: number;
  toLabel: string;
  seaSurfaceTempC: number;
}

export interface EnvironmentalConditions {
  observedAt: string;
  source: string;
  validForHours: number;
  wind: WindConditions;
  current: CurrentConditions;
  waveHeightM: number;
  visibilityKm: number;
  airTempC: number;
  pressureHpa: number;
  cloudCoverPercent: number;
}

export interface DriftPoint {
  hours: number;
  /** ISO ETA timestamp. */
  eta: string;
  position: GeoPoint;
  /** Geometric mean search radius (km) from the transparent uncertainty model. */
  uncertaintyKm: number;
  /** Semi-major axis of the uncertainty ellipse (km), along the drift direction. */
  semiMajorKm?: number;
  /** Semi-minor axis of the uncertainty ellipse (km), across the drift direction. */
  semiMinorKm?: number;
  /** Area of the uncertainty ellipse (square kilometres). */
  areaKm2?: number;
  speedKnots: number;
  headingDeg: number;
  /** Relative synthetic model score (0-100). Not a statistical confidence level. */
  confidencePercent: number;
}

export interface DriftPrediction {
  vesselId: string;
  beaconId: string;
  generatedAt: string;
  model: string;
  modelVersion: string;
  leewayPercent: number;
  leewayDriftKnots: number;
  totalDriftKnots: number;
  driftHeadingDeg: number;
  /** Inputs used for this forecast (environment or operator what-if). */
  inputs?: DriftInputs;
  /** Number of position observations used for the origin estimate. */
  observationCount?: number;
  /** Initial uncertainty radius (km) from the latest fix accuracy and observation count. */
  initialUncertaintyKm?: number;
  points: DriftPoint[];
  assumptions: string[];
}

/** Inputs used by the client-side drift model (also shown on the Drift page). */
export interface DriftInputs {
  currentSpeedKnots: number;
  currentToDirectionDeg: number;
  windSpeedKnots: number;
  /** Direction the wind blows TOWARD. */
  windToDirectionDeg: number;
  leewayPercent: number;
}

/* ------------------------------------------------------------------ */
/* Power analytics                                                     */
/* ------------------------------------------------------------------ */

export interface PowerModeComparison {
  key: 'standard' | 'extended' | 'power-save' | 'continuous';
  mode: string;
  txIntervalSec: number | null;
  dutyCyclePercent: number;
  avgCurrentMa: number;
  estimatedLifeHours: number | null;
  note: string;
}

export interface PowerHourSample {
  hour: number;
  standardMah: number;
  extendedMah: number;
  powerSaveMah: number;
}

export interface BatteryHourSample {
  hour: number;
  percent: number;
}

export interface PowerAnalytics {
  beaconId: string;
  batteryPercent: number;
  capacityMah: number;
  nominalVoltageV: number;
  chemistry: string;
  estimatedRemainingHours: number;
  estimatedLifeAtFullHours: number;
  averageCurrentMa: number;
  peakCurrentMa: number;
  txPeakPowerW: number;
  txIntervalSec: number;
  burstDurationMs: number;
  activeModeSec: number;
  sleepModeSec: number;
  dutyCyclePercent: number;
  energyUsedMah: number;
  /** Always makes clear that these numbers are model estimates, not measurements. */
  sourceLabel: string;
  measurementNotice: string;
  hourlySeries: PowerHourSample[];
  batterySeries: BatteryHourSample[];
  modeComparison: PowerModeComparison[];
}

/* ------------------------------------------------------------------ */
/* Phase 4: energy model and adaptive energy management                */
/* ------------------------------------------------------------------ */

/** All values are configurable SIMULATION ASSUMPTIONS, not measured hardware specifications. */
export interface EnergyConfig {
  policyMode: 'fixed' | 'adaptive';
  batteryCapacityMah: number;
  batteryVoltageV: number;
  /** Usable fraction of rated capacity (percent). */
  usableCapacityPercent: number;
  mcuActiveMa: number;
  mcuSleepMa: number;
  gnssAcquisitionMa: number;
  gnssTrackingMa: number;
  rfTransmitMa: number;
  standbyElectronicsMa: number;
  /** Hypothetical acknowledgement/feedback receiver circuit. */
  receiverCircuitMa: number;
  rfBurstDurationMs: number;
  gnssAcquisitionDurationSec: number;
  gnssTrackingDurationSec: number;
  baseTxIntervalSec: number;
  baseGnssSamplingIntervalSec: number;
  minTxIntervalSec: number;
  maxTxIntervalSec: number;
  minGnssIntervalSec: number;
  maxGnssIntervalSec: number;
  minPolicyDwellSec: number;
  lowBatteryThresholdPercent: number;
  criticalBatteryPercent: number;
  emergencyOverride: boolean;
  /** When true, a hypothetical short ground feedback channel is modelled with an explicit energy cost. */
  feedbackChannelEnabled: boolean;
  feedbackWindowSec: number;
  /** Synthetic reception probability (0..1). 1 = every transmitted burst is received. */
  receptionProbability: number;
  syntheticSeed: number;
  uncertaintyGrowthKmPerHour: number;
  comparisonDurationHours: number;
}

export type EnergyPolicyKey =
  | 'standby'
  | 'emergency-acquisition'
  | 'confirmed-distress'
  | 'rescue-approach'
  | 'low-battery'
  | 'test-mode'
  | 'resolved';

export type EnergyTimelineKind = 'tx' | 'received' | 'gnss' | 'policy' | 'override' | 'depleted' | 'resolved';

export interface EnergyIntervals {
  rfTx: { start: number; end: number }[];
  gnssAcq: { start: number; end: number }[];
  gnssTrack: { start: number; end: number }[];
  feedbackRx: { start: number; end: number }[];
}

export interface EnergyTimelineEvent {
  id: string;
  timestamp: string;
  kind: EnergyTimelineKind;
  label: string;
  detail: string;
}

export interface BatteryHistoryPoint {
  timestamp: string;
  percent: number;
  policy: EnergyPolicyKey;
}

export interface BeaconEnergyState {
  beaconId: string;
  capacityMah: number;
  usableCapacityMah: number;
  remainingMah: number;
  batteryPercent: number;
  policy: EnergyPolicyKey;
  policyLabel: string;
  policyExplanation: string;
  policySince: string;
  policySwitches: number;
  overrideActive: boolean;
  feedbackActive: boolean;
  transmitting: boolean;
  gnssEnabled: boolean;
  txIntervalSec: number;
  gnssSamplingIntervalSec: number;
  nextTransmissionSec: number;
  nextGnssSampleSec: number;
  transmissions: number;
  observationsReceived: number;
  gnssSamples: number;
  cumulativeChargeMah: number;
  cumulativeEnergyWh: number;
  instantaneousPowerMw: number;
  averageCurrentMa: number;
  averagePowerMw: number;
  estimatedRemainingHours: number | null;
  energyPerObservationWh: number | null;
  depleted: boolean;
  lastTransmissionAt: string | null;
  lastObservationAt: string | null;
  lastGnssSampleAt: string | null;
  lastAckAt: string | null;
  incidentResolved: boolean;
  batteryHistory: BatteryHistoryPoint[];
  timeline: EnergyTimelineEvent[];
}

export interface ComponentEnergyShare {
  key: string;
  label: string;
  currentMa: number;
  dutyPercent: number;
  averageCurrentMa: number;
  energyWhPerDay: number;
  assumption: string;
}

export interface EnergyComparisonMetrics {
  strategy: 'fixed' | 'adaptive';
  cumulativeEnergyWh: number;
  remainingMah: number;
  remainingPercent: number;
  estimatedLifetimeHours: number | null;
  transmissions: number;
  observations: number;
  meanObservationIntervalSec: number | null;
  maxObservationGapSec: number | null;
  detectionLatencySec: number | null;
  updateLatencySec: number | null;
  finalPositionUncertaintyKm: number;
  maxPositionUncertaintyKm: number;
  meanPositionUncertaintyKm: number;
  finalPolicy: EnergyPolicyKey;
  policyChanges: number;
}

export interface EnergyComparisonSeriesPoint {
  hour: number;
  fixedPercent: number;
  adaptivePercent: number;
  fixedUncertaintyKm: number;
  adaptiveUncertaintyKm: number;
}

export interface EnergyComparison {
  baseline: EnergyComparisonMetrics;
  adaptive: EnergyComparisonMetrics;
  energySavingsPercent: number | null;
  durationHours: number;
  generatedAt: string;
  notice: string;
  equations: string[];
  series: EnergyComparisonSeriesPoint[];
}

export interface EnergySnapshot {
  config: EnergyConfig;
  states: BeaconEnergyState[];
  comparison: EnergyComparison;
  modelNotice: string;
  equations: string[];
  assumptions: string[];
}

/* ------------------------------------------------------------------ */
/* Rescue missions                                                     */
/* ------------------------------------------------------------------ */

/**
 * Mission lifecycle status.
 * The first line holds legacy values kept for compatibility with Phase 1 snapshots.
 * The second line is the Phase 3 lifecycle.
 */
export type MissionStatus =
  | 'active'
  | 'coordinating'
  | 'standby'
  | 'complete'
  | 'awaiting-assignment'
  | 'asset-assigned'
  | 'dispatched'
  | 'en-route'
  | 'searching'
  | 'rescue-confirmed'
  | 'resolved';

export type MissionAssetType =
  | 'patrol-vessel'
  | 'helicopter'
  | 'assistance-vessel'
  | 'ship'
  | 'aircraft'
  | 'fishing-vessel';

export type RescueAssetStatus = 'available' | 'assigned' | 'en route' | 'on scene' | 'returning' | 'unavailable';
export type MissionAssetStatus = RescueAssetStatus;

export interface MissionAsset {
  id: string;
  name: string;
  type: MissionAssetType;
  operator: string;
  status: MissionAssetStatus;
  position: GeoPoint;
  speedKnots: number;
  etaMinutes: number;
  distanceKm: number;
}

/** Simulated rescue asset in the shared fleet registry. All values are synthetic. */
export interface RescueAsset extends MissionAsset {
  /** Maximum operational range (km) for one-way tasking. */
  maxRangeKm: number;
  /** Simulated operational state of the asset itself. */
  serviceStatus: 'operational' | 'maintenance';
  /** Availability for tasking. Derived from status and mission assignment. */
  availability: 'available' | 'assigned' | 'unavailable';
  assignedMissionId: string | null;
  /** Latest planned interception point (predicted search region centre). */
  destination: GeoPoint | null;
  assignedAt?: string;
  dispatchedAt?: string;
  arrivedAt?: string;
  /** Approximate simulated arrival time (ISO). */
  etaAt?: string | null;
  notes?: string;
  /** True for local synthetic assets. A live backend may send false for real asset records. */
  simulated: boolean;
}

export interface MissionTimelineEntry {
  id: string;
  timestamp: string;
  title: string;
  detail: string;
  severity: Severity;
}

export interface MissionSummary {
  missionId: string;
  missionCode: string;
  vesselId: string;
  vesselName: string;
  beaconId: string;
  signalId: string;
  detectedAt: string;
  confirmedAt: string | null;
  assignedAt: string | null;
  dispatchedAt: string | null;
  rescueConfirmedAt: string | null;
  resolvedAt: string;
  totalDurationSeconds: number;
  assignedAssetIds: string[];
  assignedAssetNames: string[];
  finalKnownPosition: GeoPoint;
  observationCount: number;
  finalSearchAreaRadiusKm: number;
  finalSearchAreaSemiMajorKm: number;
  finalSearchAreaSemiMinorKm: number;
  finalSearchAreaKm2: number;
  finalSearchAreaAt: string | null;
  generatedAt: string;
  notice: string;
}

export interface RescueMission {
  id: string;
  code: string;
  title: string;
  vesselId: string;
  signalId: string;
  severity: Severity;
  status: MissionStatus;
  openedAt: string;
  /** Lifecycle timestamps (UTC ISO strings). */
  confirmedAt?: string;
  assignedAt?: string;
  dispatchedAt?: string;
  rescueConfirmedAt?: string;
  resolvedAt?: string;
  summary?: MissionSummary;
  coordinator: string;
  coordinationCentre: string;
  commsChannel: string;
  searchAreaRadiusKm: number;
  notes: string;
  assets: RescueAsset[];
  timeline: MissionTimelineEntry[];
}

/* ------------------------------------------------------------------ */
/* Ground payload receiver                                             */
/* ------------------------------------------------------------------ */

export interface ReceiverStatus {
  stationId: string;
  name: string;
  location: string;
  /** The replica always runs in simulated mode. */
  /** 'simulated' for the local replica; 'live' for backend receiver data. */
  mode: 'simulated' | 'live';
  status: 'online' | 'degraded' | 'offline';
  bandLabel: string;
  downlinkMhz: number;
  antenna: string;
  antennaGainDbi: number;
  lnaGainDb: number;
  noiseFloorDbm: number;
  uptimeSec: number;
  lastSync: string;
  packetsReceived: number;
  packetsDecoded: number;
  packetsDropped: number;
  cpuLoadPercent: number;
  temperatureC: number;
  firmware: string;
  notice: string;
}

/* ------------------------------------------------------------------ */
/* Events, notifications and snapshot                                  */
/* ------------------------------------------------------------------ */

export type EventCategory = 'signal' | 'mission' | 'system' | 'weather' | 'power';

export interface SystemEvent {
  id: string;
  timestamp: string;
  category: EventCategory;
  severity: Severity;
  message: string;
  source: string;
}

export interface NotificationItem {
  id: string;
  timestamp: string;
  title: string;
  body: string;
  severity: Severity;
  read: boolean;
}

export interface SarSnapshot {
  scenario: {
    name: string;
    description: string;
    region: string;
    /** True for local synthetic scenario data; false for live backend data. */
    synthetic: boolean;
  };
  generatedAt: string;
  tick: number;
  vessels: Vessel[];
  beacons: Beacon[];
  distressSignals: DistressSignal[];
  environment: EnvironmentalConditions;
  driftPredictions: DriftPrediction[];
  missions: RescueMission[];
  /** Simulated rescue asset fleet (all assets, available and assigned). */
  rescueAssets: RescueAsset[];
  rfHistory: RfObservation[];
  rfStrengthSeries: SignalStrengthSample[];
  /** Per-beacon RSSI/SNR samples (simulated). */
  rfStrengthByBeacon?: Record<string, SignalStrengthSample[]>;
  /** Decoded GNSS position fixes (simulated). */
  observations: PositionObservation[];
  waveform: number[];
  decodedMessages: DecodedMessage[];
  power: PowerAnalytics;
  /** Phase 4 adaptive energy management state (per beacon) and fair comparison model. */
  energy?: EnergySnapshot;
  receiver: ReceiverStatus;
  events: SystemEvent[];
  notifications: NotificationItem[];
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export type SimulationSpeed = 1 | 2 | 5;
export type EnvironmentSource = 'simulated' | 'open-meteo' | 'openweather' | 'manual';

export interface AppSettings {
  beacon: {
    txIntervalSec: number;
    protocol: string;
    includePosition: boolean;
    testMode: boolean;
  };
  receiver: {
    stationLabel: string;
    downlinkMhz: number;
    lnaGainDb: number;
    noiseFloorDbm: number;
    autoGain: boolean;
  };
  environment: {
    source: EnvironmentSource;
    refreshMinutes: number;
    manualWindKnots: number;
    manualWindFromDeg: number;
    manualCurrentKnots: number;
    manualCurrentToDeg: number;
  };
  simulation: {
    speed: SimulationSpeed;
    signalNoiseDb: number;
    driftModel: 'leeway-ensemble' | 'simple-advection';
  };
  backend: {
    dataMode: 'simulated' | 'live';
    apiBaseUrl: string;
    wsUrl: string;
    /** REST request and WebSocket open timeout in milliseconds. */
    connectTimeoutMs: number;
    pollingSec: number;
  };
  /** Phase 4 configurable power model and adaptive controller assumptions. */
  energy: EnergyConfig;
  /** Secrets stay in memory for the current session only. Never persisted. */
  secrets: {
    apiKey: string;
  };
}

/** Live backend connection state. `simulated` is used only for the local replica. */
export type LiveConnectionState = 'simulated' | 'connecting' | 'connected' | 'stale' | 'error' | 'disconnected';

export interface ConnectionStatus {
  state: LiveConnectionState;
  /** Short UI label, e.g. "Live: connected". */
  label: string;
  /** Human-readable detail for banners and tooltips. */
  message: string;
  /** ISO timestamp of the last accepted backend snapshot, if any. */
  lastUpdateAt: string | null;
  /** Reconnect attempt counter. Zero when connected or simulated. */
  retryAttempt: number;
  /** Milliseconds until the next WebSocket reconnect attempt, if scheduled. */
  nextRetryMs: number | null;
}

/** Proposed realtime event names for the live WebSocket contract. */
export type RealtimeEventType =
  | 'distress.detected'
  | 'signal.confirmed'
  | 'position.observation'
  | 'vessel.tracking.updated'
  | 'drift.forecast.updated'
  | 'rescue.mission.updated'
  | 'rescue.asset.updated'
  | 'energy.battery.telemetry'
  | 'energy.policy.changed'
  | 'system.notification';

/** Proposed backend-to-frontend realtime event envelope (draft contract). */
export interface RealtimeEventEnvelope {
  eventId: string;
  type: RealtimeEventType | string;
  timestamp: string;
  sequence?: number;
  source?: string;
  payload: Record<string, unknown>;
}

export interface MapLayerVisibility {
  uncertainty: boolean;
  driftTrack: boolean;
  vectors: boolean;
  graticule: boolean;
  labels: boolean;
  assets: boolean;
  observations: boolean;
}
