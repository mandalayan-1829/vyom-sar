/**
 * Shared domain types for MARITIME SAR.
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
  uncertaintyKm: number;
  speedKnots: number;
  headingDeg: number;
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
/* Rescue missions                                                     */
/* ------------------------------------------------------------------ */

export type MissionStatus = 'active' | 'coordinating' | 'standby' | 'complete';
export type MissionAssetType = 'ship' | 'aircraft' | 'helicopter' | 'fishing-vessel';
export type MissionAssetStatus = 'en route' | 'on scene' | 'standby' | 'returning';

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

export interface MissionTimelineEntry {
  id: string;
  timestamp: string;
  title: string;
  detail: string;
  severity: Severity;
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
  coordinator: string;
  coordinationCentre: string;
  commsChannel: string;
  searchAreaRadiusKm: number;
  notes: string;
  assets: MissionAsset[];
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
  mode: 'simulated';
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
    synthetic: true;
  };
  generatedAt: string;
  tick: number;
  vessels: Vessel[];
  beacons: Beacon[];
  distressSignals: DistressSignal[];
  environment: EnvironmentalConditions;
  driftPredictions: DriftPrediction[];
  missions: RescueMission[];
  rfHistory: RfObservation[];
  rfStrengthSeries: SignalStrengthSample[];
  waveform: number[];
  decodedMessages: DecodedMessage[];
  power: PowerAnalytics;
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
    pollingSec: number;
  };
  /** Secrets stay in memory for the current session only. Never persisted. */
  secrets: {
    apiKey: string;
  };
}

export interface MapLayerVisibility {
  uncertainty: boolean;
  driftTrack: boolean;
  vectors: boolean;
  graticule: boolean;
  labels: boolean;
  assets: boolean;
}
