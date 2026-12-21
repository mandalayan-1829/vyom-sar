import type {
  AppSettings,
  Beacon,
  BeaconEnergyState,
  DistressSignal,
  DriftInputs,
  DriftPrediction,
  EnvironmentalConditions,
  GeoPoint,
  NotificationItem,
  PositionObservation,
  RfObservation,
  RescueAsset,
  RescueMission,
  SarSnapshot,
  SignalStrengthSample,
  SystemEvent,
  Vessel,
  EnergyConfig,
} from '../types';
import { SCENARIO_DRIFT_INPUTS, STANDBY_BEACON_ID } from '../data/scenario';
import { bearingDeg, compassLabel, distanceKm, normalizeDeg, offsetPoint } from '../utils/geo';
import { buildPowerAnalytics } from '../utils/power';
import {
  buildEnergySnapshot,
  buildTickSchedule,
  createBeaconEnergyState,
  DEFAULT_ENERGY_CONFIG,
  ENERGY_POLICY_LABELS,
  energyTimelineEvent,
  estimateComponentBreakdown,
  estimatedRemainingHours,
  evaluateEnergyPolicy,
  fixedPolicyDecision,
  normalizeEnergyConfig,
  powerMw,
  stateOfChargePercent,
  syntheticReceptionOpportunity,
  syntheticReceptionSuccess,
  usableCapacityMah,
  type PolicyInputs,
} from '../utils/energy';
import { computeDriftPrediction, environmentDriftInputs, FORECAST_HOURS, normalizeDriftInputs } from '../utils/drift';
import {
  buildMissionSummary,
  estimateInterception,
  isMissionClosed,
  missionTimelineEntry,
} from '../utils/rescue';
import {
  estimateVelocityFromObservations,
  isPlausibleNextObservation,
  latestObservation,
  observationsFor,
  roundObservationPosition,
} from '../utils/estimation';

/**
 * Simulator tick and operator commands.
 * Every function is pure with respect to the previous snapshot: it returns a new snapshot.
 * All values are synthetic (ground payload replica).
 */

const RSSI_TARGET: Record<string, number> = {
  'EPIRB-IND-04172': -103.8,
  'EPIRB-IND-07733': -116.6,
  'PLB-IND-11029': -91.7,
  [STANDBY_BEACON_ID]: -101.5,
};
const SNR_TARGET: Record<string, number> = {
  'EPIRB-IND-04172': 9.8,
  'EPIRB-IND-07733': 2.6,
  'PLB-IND-11029': 14.1,
  [STANDBY_BEACON_ID]: 11.2,
};

const MAX_EVENTS = 40;
const MAX_RF_HISTORY = 16;
const MAX_SERIES = 40;
const MAX_NOTIFICATIONS = 14;
const MAX_OBSERVATIONS = 80;
/** Plausibility limit for position observations of a drifting vessel (knots). */
const MAX_OBSERVATION_SPEED_KNOTS = 15;

export interface AdvanceOptions {
  /** Extra signal jitter in dB (from settings). */
  noiseDb?: number;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const round1 = (v: number) => Math.round(v * 10) / 10;
const round4 = (v: number) => Math.round(v * 10000) / 10000;

function satellitePassId(now: Date): string {
  const hh = String(now.getUTCHours()).padStart(2, '0');
  const mm = String(now.getUTCMinutes()).padStart(2, '0');
  return `SIM-PASS-${hh}${mm}`;
}

function nextSignalId(signals: DistressSignal[]): string {
  let max = 2700;
  for (const s of signals) {
    const match = /^DS-(\d+)$/.exec(s.id);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `DS-${max + 1}`;
}

function nextMissionCode(missions: RescueMission[]): string {
  let max = 2700;
  for (const m of missions) {
    const match = /^MS-(\d+)$/.exec(m.code);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `MS-${max + 1}`;
}

function shortVesselName(name: string): string {
  return name.replace(/^(MFV|FV|MV)\s+/i, '');
}

function buildAssumptions(inputs: DriftInputs): string[] {
  return [
    `Drift = ocean current toward ${String(Math.round(inputs.currentToDirectionDeg)).padStart(3, '0')}° (${inputs.currentSpeedKnots.toFixed(1)} kn) + leeway ${inputs.leewayPercent.toFixed(1)}% of wind toward ${String(Math.round(inputs.windToDirectionDeg)).padStart(3, '0')}° (${inputs.windSpeedKnots.toFixed(0)} kn). Vectors add east/north; 1 kn = 1.852 km/h.`,
    'Origin is the latest estimated position from decoded position observations (simulated).',
    'Observed vessel velocity is not added to the environmental drift forecast, so environmental motion is not counted twice.',
    'Uncertainty combines initial fix uncertainty (accuracy ÷ √observation count) with forecast error that grows with horizon and drift distance.',
    'Synthetic model for the prototype. Not a certified SAR drift system.',
  ];
}

interface ForecastOptions {
  origin?: GeoPoint;
  inputs?: DriftInputs;
  accuracyKm?: number;
  observations?: PositionObservation[];
  model?: string;
}

/** Build a drift forecast from the latest observation (or explicit origin) for one vessel. */
function buildForecast(
  prev: SarSnapshot,
  vesselId: string,
  beaconId: string,
  now: Date,
  opts: ForecastOptions = {},
): DriftPrediction | null {
  const vessel = prev.vessels.find((v) => v.id === vesselId);
  const sourceObservations = opts.observations ?? prev.observations ?? [];
  const latest = latestObservation(sourceObservations, vesselId, beaconId);
  const origin: GeoPoint | null =
    opts.origin ??
    (latest
      ? { lat: latest.lat, lon: latest.lon }
      : vessel
        ? { lat: vessel.lastKnownPosition.lat, lon: vessel.lastKnownPosition.lon }
        : null);
  if (!origin) return null;

  const existing = prev.driftPredictions.find((p) => p.vesselId === vesselId);
  const inputs = normalizeDriftInputs(
    opts.inputs ?? existing?.inputs ?? environmentDriftInputs(prev.environment, existing?.leewayPercent ?? 3.5),
  );
  const initialUncertaintyKm =
    opts.accuracyKm ?? latest?.accuracyKm ?? vessel?.lastKnownPosition.accuracyKm ?? 0.5;
  const observationCount = Math.max(1, observationsFor(sourceObservations, vesselId, beaconId).length);

  return computeDriftPrediction(
    {
      vesselId,
      beaconId: beaconId || existing?.beaconId || '',
      generatedAt: now.toISOString(),
      model: opts.model ?? existing?.model ?? 'Leeway ensemble (synthetic, 500 members)',
      modelVersion: existing?.modelVersion ?? 'v0.4-sim',
      origin,
      hours: FORECAST_HOURS,
      initialUncertaintyKm,
      observationCount,
      assumptions: buildAssumptions(inputs),
    },
    inputs,
    now,
  );
}

function updateMissionSearchRadius(
  missions: RescueMission[],
  vesselId: string,
  prediction: DriftPrediction,
): RescueMission[] {
  const radius =
    prediction.points.find((p) => p.hours === 6)?.uncertaintyKm ??
    prediction.points[prediction.points.length - 1]?.uncertaintyKm ??
    0;
  return missions.map((m) =>
    m.vesselId === vesselId && !isMissionClosed(m.status) ? { ...m, searchAreaRadiusKm: radius } : m,
  );
}

/** True when the incident linked to this vessel has a closed (resolved) mission. */
function isVesselResolved(snapshot: SarSnapshot, vesselId: string): boolean {
  return snapshot.missions.some((m) => m.vesselId === vesselId && isMissionClosed(m.status));
}

function syncMissionAssets(missions: RescueMission[], rescueAssets: RescueAsset[]): RescueMission[] {
  return missions.map((m) => {
    const assets = rescueAssets.filter((a) => a.assignedMissionId === m.id);
    if (assets.length === m.assets.length && assets.every((a, i) => a === m.assets[i])) return m;
    return { ...m, assets };
  });
}

/** Release one asset back to the available fleet. */
function releaseAsset(asset: RescueAsset): RescueAsset {
  return {
    ...asset,
    status: 'available',
    availability: 'available',
    assignedMissionId: null,
    destination: null,
    etaMinutes: 0,
    distanceKm: 0,
    etaAt: null,
    assignedAt: undefined,
    dispatchedAt: undefined,
    arrivedAt: undefined,
  };
}

function applyEnvironmentInputs(
  base: EnvironmentalConditions,
  inputs: DriftInputs,
  source: string,
  observedAt: string,
): EnvironmentalConditions {
  const fromDeg = normalizeDeg(inputs.windToDirectionDeg + 180);
  const toDeg = normalizeDeg(inputs.currentToDirectionDeg);
  return {
    ...base,
    observedAt,
    source,
    wind: {
      ...base.wind,
      speedKnots: inputs.windSpeedKnots,
      speedKmh: round1(inputs.windSpeedKnots * 1.852),
      fromDirectionDeg: fromDeg,
      fromLabel: compassLabel(fromDeg),
    },
    current: {
      ...base.current,
      speedKnots: inputs.currentSpeedKnots,
      toDirectionDeg: toDeg,
      toLabel: compassLabel(toDeg),
    },
  };
}

function withSeriesSample(
  prev: SarSnapshot,
  beaconId: string,
  sample: SignalStrengthSample,
): Record<string, SignalStrengthSample[]> {
  const map = { ...(prev.rfStrengthByBeacon ?? {}) };
  const existing = map[beaconId] ?? (beaconId === prev.power.beaconId ? prev.rfStrengthSeries : []);
  map[beaconId] = [...existing.slice(-(MAX_SERIES - 1)), sample];
  return map;
}

function mergeEvents(prev: SarSnapshot, newEvents: SystemEvent[]): SystemEvent[] {
  return [...newEvents.slice().reverse(), ...prev.events].slice(0, MAX_EVENTS);
}

function mergeNotifications(prev: SarSnapshot, added: NotificationItem[]): NotificationItem[] {
  return [...added, ...prev.notifications].slice(0, MAX_NOTIFICATIONS);
}

/** Test frames are logged but must never create a distress signal, observation or mission. */
function isTestFrame(beacon: Beacon): boolean {
  return beacon.status === 'test' || beacon.mode === 'test';
}

/* ------------------------------------------------------------------ */
/* Phase 4 energy helpers                                              */
/* ------------------------------------------------------------------ */

const round2 = (v: number) => Math.round(v * 100) / 100;
const round4v = (v: number) => Math.round(v * 10000) / 10000;

function energyConfigOf(prev: SarSnapshot): EnergyConfig {
  return normalizeEnergyConfig(prev.energy?.config ?? DEFAULT_ENERGY_CONFIG);
}

function rescaledEnergyState(
  state: BeaconEnergyState,
  oldConfig: EnergyConfig,
  newConfig: EnergyConfig,
): BeaconEnergyState {
  const oldUsable = usableCapacityMah(oldConfig);
  const newUsable = usableCapacityMah(newConfig);
  const soc = oldUsable > 0 ? state.remainingMah / oldUsable : state.batteryPercent / 100;
  const ratio = Math.max(0, Math.min(1, Number.isFinite(soc) ? soc : 0));
  const remaining = state.depleted ? 0 : Math.max(0, newUsable * ratio);
  return {
    ...state,
    capacityMah: newConfig.batteryCapacityMah,
    usableCapacityMah: round2(newUsable),
    remainingMah: round4v(remaining),
    batteryPercent: round2(stateOfChargePercent(remaining, newUsable)),
    depleted: state.depleted || remaining <= 0,
  };
}

function refreshStatePowerEstimate(state: BeaconEnergyState, config: EnergyConfig): BeaconEnergyState {
  const rows = estimateComponentBreakdown(config, state);
  const averageCurrentMa = rows.reduce((sum, row) => sum + row.averageCurrentMa, 0);
  return {
    ...state,
    averageCurrentMa: round2(averageCurrentMa),
    averagePowerMw: round2(powerMw(config.batteryVoltageV, averageCurrentMa)),
    instantaneousPowerMw: round2(powerMw(config.batteryVoltageV, averageCurrentMa)),
    estimatedRemainingHours: estimatedRemainingHours(state.remainingMah, averageCurrentMa),
  };
}

function policyInputsForBeacon(
  snapshot: SarSnapshot,
  beacon: Beacon,
  state: BeaconEnergyState,
  config: EnergyConfig,
  nowMs: number,
): PolicyInputs {
  const mission = snapshot.missions.find((m) => m.vesselId === beacon.vesselId);
  const openMission = mission && !isMissionClosed(mission.status) ? mission : null;
  const prediction = beacon.vesselId
    ? snapshot.driftPredictions.find((p) => p.vesselId === beacon.vesselId)
    : undefined;
  const uncertaintyKm =
    openMission?.searchAreaRadiusKm ??
    prediction?.points.find((p) => p.hours === 6)?.uncertaintyKm ??
    prediction?.points[0]?.uncertaintyKm ??
    1;
  const hasFix = state.lastGnssSampleAt != null;
  const feedbackAvailable = config.feedbackChannelEnabled;
  return {
    nowMs,
    beaconStatus: beacon.status,
    beaconMode: beacon.mode,
    isTestBeacon: isTestFrame(beacon),
    incidentResolved: state.incidentResolved,
    batteryPercent: state.batteryPercent,
    depleted: state.depleted || state.remainingMah <= 0,
    missionStatus: feedbackAvailable && openMission ? openMission.status : null,
    missionSeverity: openMission?.severity ?? mission?.severity,
    positionUncertaintyKm: uncertaintyKm,
    timeSinceLastReceptionSec:
      feedbackAvailable && state.lastObservationAt
        ? Math.max(0, (nowMs - Date.parse(state.lastObservationAt)) / 1000)
        : null,
    timeSinceLastGnssFixSec:
      hasFix && state.lastGnssSampleAt ? Math.max(0, (nowMs - Date.parse(state.lastGnssSampleAt)) / 1000) : null,
    hasPositionFix: hasFix,
    receptionOpportunity: syntheticReceptionOpportunity(nowMs, config),
    previous: {
      policy: state.policy,
      policySince: state.policySince,
      txIntervalSec: state.txIntervalSec,
      gnssSamplingIntervalSec: state.gnssSamplingIntervalSec,
    },
  };
}

function beaconWithEnergy(beacon: Beacon, state: BeaconEnergyState, config: EnergyConfig): Beacon {
  const depleted = state.depleted || state.remainingMah <= 0;
  return {
    ...beacon,
    batteryPercent: round2(state.batteryPercent),
    batteryCapacityMah: state.capacityMah,
    txIntervalSec: state.txIntervalSec,
    burstDurationMs: config.rfBurstDurationMs,
    nextTransmissionSec: Math.max(0, Math.round(state.nextTransmissionSec)),
    lastTransmission: state.lastTransmissionAt ?? beacon.lastTransmission,
    ...(depleted && beacon.status === 'distress' ? { status: 'offline' as const, mode: 'sleep' as const } : {}),
  };
}

function observationNoteForBeacon(snapshot: SarSnapshot, beacon: Beacon): { count: number; txCount: number; last: string | null } {
  const stamps = (snapshot.observations ?? [])
    .filter((o) => o.beaconId === beacon.id)
    .map((o) => o.timestamp)
    .sort();
  return {
    count: stamps.length,
    txCount: (snapshot.rfHistory ?? []).filter((r) => r.beaconId === beacon.id).length,
    last: stamps.length > 0 ? stamps[stamps.length - 1] : null,
  };
}

function energyStatesForSnapshot(prev: SarSnapshot, nowMs: number): BeaconEnergyState[] {
  const config = energyConfigOf(prev);
  const existing = prev.energy?.states ?? [];
  return prev.beacons.map((beacon) => {
    const prior = existing.find((s) => s.beaconId === beacon.id);
    if (prior) return { ...prior, timeline: prior.timeline.slice(), batteryHistory: prior.batteryHistory.slice() };
    const obs = observationNoteForBeacon(prev, beacon);
    return createBeaconEnergyState(beacon, config, nowMs, {
      observationsReceived: obs.count,
      transmissions: obs.txCount,
      lastObservationAt: obs.last,
    });
  });
}

export function advanceSnapshot(prev: SarSnapshot, now: Date, dtSec = 2, options: AdvanceOptions = {}): SarSnapshot {
  const noise = options.noiseDb ?? 1;
  const jitter = (scale = 1) => (Math.random() * 2 - 1) * scale * noise;
  const iso = now.toISOString();
  const hours = dtSec / 3600;

  const newEvents: SystemEvent[] = [];
  const pushEvent = (e: Omit<SystemEvent, 'id' | 'timestamp'>) => {
    newEvents.push({ id: `ev-${now.getTime()}-${newEvents.length}`, timestamp: iso, ...e });
  };

  let rfHistory = prev.rfHistory;
  let rfStrengthSeries = prev.rfStrengthSeries;
  let rfStrengthByBeacon = prev.rfStrengthByBeacon ?? {};
  let packetsReceived = prev.receiver.packetsReceived;
  let packetsDecoded = prev.receiver.packetsDecoded;
  let packetsDropped = prev.receiver.packetsDropped;
  let observations = prev.observations ?? [];
  let driftPredictions = prev.driftPredictions;

  /* ------------------------------ Vessels ----------------------------- */
  // First advance drifting vessels along the existing forecast (simulated motion).
  const vesselsMoved: Vessel[] = prev.vessels.map((v) => {
    const prediction = prev.driftPredictions.find((p) => p.vesselId === v.id);
    let moved: GeoPoint = v.lastKnownPosition;

    if ((v.status === 'distressed' || v.status === 'adrift') && prediction) {
      const km = prediction.totalDriftKnots * 1.852 * hours;
      moved = offsetPoint(v.lastKnownPosition, prediction.driftHeadingDeg, km);
    } else if (v.status === 'rescue-en-route') {
      const km = v.speedKnots * 1.852 * hours;
      moved = offsetPoint(v.lastKnownPosition, v.headingDeg, km);
    }

    return {
      ...v,
      lastKnownPosition: {
        ...v.lastKnownPosition,
        lat: Math.round(moved.lat * 1e5) / 1e5,
        lon: Math.round(moved.lon * 1e5) / 1e5,
        timestamp: iso,
      },
    };
  });

  const pendingObservations: PositionObservation[] = [];

  /* ------------------------------ Beacons ----------------------------- */
  const energyConfig = energyConfigOf(prev);
  const nowMs = now.getTime();
  const priorEnergyStates = prev.energy?.states ?? [];
  const nextEnergyStates: BeaconEnergyState[] = [];
  const beacons: Beacon[] = [];

  for (const b of prev.beacons) {
    const priorState = priorEnergyStates.find((s) => s.beaconId === b.id);
    const obsNote = observationNoteForBeacon(prev, b);
    let state: BeaconEnergyState = priorState
      ? {
          ...priorState,
          timeline: priorState.timeline.slice(),
          batteryHistory: priorState.batteryHistory.slice(),
        }
      : createBeaconEnergyState(b, energyConfig, nowMs, {
          observationsReceived: obsNote.count,
          transmissions: obsNote.txCount,
          lastObservationAt: obsNote.last,
        });

    state = rescaledEnergyState(state, energyConfig, energyConfig);
    const policyInputs = policyInputsForBeacon(prev, b, state, energyConfig, nowMs);
    const decision =
      energyConfig.policyMode === 'fixed'
        ? fixedPolicyDecision(policyInputs, energyConfig)
        : evaluateEnergyPolicy(policyInputs, energyConfig);

    const policyChanged = decision.policy !== state.policy;
    if (policyChanged) {
      state.timeline = [
        energyTimelineEvent(
          nowMs,
          state.timeline.length,
          decision.overrideActive ? 'override' : 'policy',
          `Policy: ${decision.policyLabel}`,
          decision.explanation,
        ),
        ...state.timeline,
      ].slice(0, 80);
      state.policy = decision.policy;
      state.policySince = iso;
      state.policySwitches += 1;
      pushEvent({
        category: 'power',
        severity:
          decision.policy === 'low-battery' || decision.policy === 'emergency-acquisition' ? 'warning' : 'info',
        message: `${b.id} energy policy → ${decision.policyLabel}${decision.overrideActive ? ' (emergency override)' : ''} · TX ${
          decision.transmitting ? `${decision.txIntervalSec} s` : 'off'
        } · GNSS ${decision.gnssEnabled ? `${decision.gnssSamplingIntervalSec} s` : 'off'}`,
        source: 'ENERGY-SIM',
      });
    }
    state.policyLabel = decision.policyLabel;
    state.policyExplanation = decision.explanation;
    state.overrideActive = decision.overrideActive;
    state.feedbackActive = decision.feedbackActive;
    state.txIntervalSec = decision.txIntervalSec;
    state.gnssSamplingIntervalSec = decision.gnssSamplingIntervalSec;
    state.transmitting = decision.transmitting && !state.depleted && state.remainingMah > 0;
    state.gnssEnabled = decision.gnssEnabled && !state.depleted && state.remainingMah > 0;
    if (state.transmitting) {
      state.nextTransmissionSec = Math.min(Math.max(0, state.nextTransmissionSec), Math.ceil(decision.txIntervalSec));
    } else {
      state.nextTransmissionSec = 0;
    }
    if (state.gnssEnabled) {
      state.nextGnssSampleSec = Math.min(Math.max(0, state.nextGnssSampleSec), Math.ceil(decision.gnssSamplingIntervalSec));
    } else {
      state.nextGnssSampleSec = 0;
    }

    const schedule = buildTickSchedule({
      nextTransmissionSec: state.nextTransmissionSec,
      nextGnssSampleSec: state.nextGnssSampleSec,
      dtSec,
      txIntervalSec: state.txIntervalSec,
      gnssSamplingIntervalSec: state.gnssSamplingIntervalSec,
      transmitting: state.transmitting,
      gnssEnabled: state.gnssEnabled,
      feedbackActive: state.feedbackActive,
      hasPriorTransmission: state.transmissions > 0,
      hasPriorGnss: state.gnssSamples > 0,
      config: energyConfig,
    });

    const chargeUsed = schedule.energy.totalChargeMah;
    const previousRemaining = state.remainingMah;
    state.remainingMah = Math.max(0, state.remainingMah - chargeUsed);
    const actualChargeUsed = Math.min(chargeUsed, previousRemaining);
    state.cumulativeChargeMah += actualChargeUsed;
    state.cumulativeEnergyWh = (state.cumulativeChargeMah * energyConfig.batteryVoltageV) / 1000;
    state.batteryPercent = round2(
      state.usableCapacityMah > 0 ? stateOfChargePercent(state.remainingMah, state.usableCapacityMah) : 0,
    );
    state.averageCurrentMa = round2(schedule.energy.averageCurrentMa);
    state.averagePowerMw = round2(schedule.energy.averagePowerMw);
    state.instantaneousPowerMw = round2(schedule.energy.instantaneousPowerMw);
    state.estimatedRemainingHours = estimatedRemainingHours(state.remainingMah, state.averageCurrentMa);
    state.nextTransmissionSec = schedule.nextTransmissionSec;
    state.nextGnssSampleSec = schedule.nextGnssSampleSec;
    if (state.remainingMah <= 0 && !state.depleted) {
      state.depleted = true;
      state.transmitting = false;
      state.gnssEnabled = false;
      state.timeline = [
        energyTimelineEvent(nowMs, state.timeline.length, 'depleted', 'Battery depleted', 'Remaining usable charge reached 0 mAh. Transmissions and GNSS sampling stopped. Capacity is clamped at zero.'),
        ...state.timeline,
      ].slice(0, 80);
      pushEvent({
        category: 'power',
        severity: 'critical',
        message: `${b.id} battery depleted · transmissions and GNSS stopped · simulated model`,
        source: 'ENERGY-SIM',
      });
    }
    state.batteryHistory = [
      ...state.batteryHistory,
      { timestamp: iso, percent: state.batteryPercent, policy: state.policy },
    ].slice(-180);

    /* GNSS sampling events (local to the beacon). */
    for (const offset of schedule.gnssOffsetsSec) {
      const eventMs = Math.max(0, nowMs - (dtSec - offset) * 1000);
      state.gnssSamples += 1;
      state.lastGnssSampleAt = new Date(eventMs).toISOString();
      state.timeline = [
        energyTimelineEvent(
          eventMs,
          state.timeline.length,
          'gnss',
          `GNSS sample #${state.gnssSamples}`,
          `Acquisition ${energyConfig.gnssAcquisitionDurationSec} s + tracking ${energyConfig.gnssTrackingDurationSec} s · local fix refreshed (${state.gnssSamplingIntervalSec} s schedule)`,
        ),
        ...state.timeline,
      ].slice(0, 80);
    }

    let signalStrengthDbm = b.signalStrengthDbm;
    let snrDb = b.snrDb;

    /* RF burst events: transmitted bursts and separately received observations. */
    for (const offset of schedule.txOffsetsSec) {
      const eventMs = Math.max(0, nowMs - (dtSec - offset) * 1000);
      const eventIso = new Date(eventMs).toISOString();
      state.transmissions += 1;
      state.lastTransmissionAt = eventIso;
      const attempt = state.transmissions;
      state.timeline = [
        energyTimelineEvent(
          eventMs,
          state.timeline.length,
          'tx',
          `Transmission #${attempt} · ${state.policyLabel}`,
          `${energyConfig.rfBurstDurationMs} ms burst${state.feedbackActive ? ` + ${energyConfig.feedbackWindowSec} s hypothetical feedback listen` : ''}`,
        ),
        ...state.timeline,
      ].slice(0, 80);

      const received = syntheticReceptionSuccess(energyConfig, b.id, attempt);
      if (!received) {
        state.timeline = [
          energyTimelineEvent(
            eventMs,
            state.timeline.length,
            'tx',
            `Not received #${attempt} · synthetic reception model`,
            'The synthetic reception model did not receive this burst. No RF log entry, packet or position observation was created.',
          ),
          ...state.timeline,
        ].slice(0, 80);
        continue;
      }

      const rssiTarget = RSSI_TARGET[b.id] ?? b.signalStrengthDbm;
      const snrTarget = SNR_TARGET[b.id] ?? b.snrDb;
      signalStrengthDbm = round1(clamp(rssiTarget + jitter(1.4), rssiTarget - 3.2, rssiTarget + 3.2));
      snrDb = round1(clamp(snrTarget + jitter(0.9), snrTarget - 2.2, snrTarget + 2.2));

      const roll = Math.random();
      let status: RfObservation['status'] = 'decoded';
      if (!isTestFrame(b) && b.snrDb < 5) status = roll < 0.45 ? 'crc-error' : roll < 0.8 ? 'partial' : 'decoded';
      else if (roll < 0.08) status = 'partial';

      packetsReceived += 1;
      if (status === 'decoded') packetsDecoded += 1;
      if (status === 'crc-error') packetsDropped += 1;

      const observation: RfObservation = {
        id: `rf-${eventMs}-${b.shortId}-${attempt}`,
        timestamp: eventIso,
        beaconId: b.id,
        frequencyMhz: Math.round((b.frequencyMhz + (Math.random() - 0.5) * 0.0006) * 10000) / 10000,
        rssiDbm: signalStrengthDbm,
        snrDb,
        elevationDeg: round1(35 + Math.random() * 35),
        durationMs: b.burstDurationMs,
        frames: status === 'decoded' ? 2 : status === 'partial' ? 1 : 0,
        status,
      };
      rfHistory = [observation, ...rfHistory].slice(0, MAX_RF_HISTORY);

      const sample: SignalStrengthSample = {
        time: eventIso.slice(11, 19),
        timestamp: eventIso,
        rssiDbm: signalStrengthDbm,
        snrDb,
      };
      rfStrengthByBeacon = withSeriesSample({ ...prev, rfStrengthByBeacon }, b.id, sample);
      if (b.id === prev.power.beaconId) {
        rfStrengthSeries = [...rfStrengthSeries.slice(-(MAX_SERIES - 1)), sample];
      }

      if (isTestFrame(b)) {
        pushEvent({
          category: 'signal',
          severity: 'info',
          message: `Test burst received from ${b.id} · SNR ${snrDb.toFixed(1)} dB · no alert raised`,
          source: 'GS-REPLICA-01',
        });
      } else if (b.status === 'distress') {
        // Repeated bursts are attributed to the same active incident. They never create a new signal or mission.
        const incident = prev.distressSignals.find((s) => s.beaconId === b.id && s.status !== 'false-alarm');
        pushEvent({
          category: 'signal',
          severity: status === 'decoded' ? 'info' : 'warning',
          message:
            status === 'decoded'
              ? `Burst received from ${b.id} · RSSI ${signalStrengthDbm.toFixed(1)} dBm · SNR ${snrDb.toFixed(1)} dB · decoded${incident ? ` · incident ${incident.id}` : ''}`
              : status === 'partial'
                ? `Partial burst from ${b.id} · SNR ${snrDb.toFixed(1)} dB · position field intact`
                : `CRC error on burst from ${b.id} · SNR ${snrDb.toFixed(1)} dB · frame dropped`,
          source: 'GS-REPLICA-01',
        });

        // Valid bursts from an active distress incident create a timestamped position observation.
        if (incident && (status === 'decoded' || status === 'partial')) {
          const vesselMoved = vesselsMoved.find((v) => v.id === b.vesselId);
          if (vesselMoved) {
            const accuracyKm = status === 'decoded' ? (snrDb >= 7 ? 0.4 : 0.8) : 1.4;
            const noisy = offsetPoint(
              { lat: vesselMoved.lastKnownPosition.lat, lon: vesselMoved.lastKnownPosition.lon },
              Math.random() * 360,
              Math.random() * accuracyKm * 0.2,
            );
            const pos = roundObservationPosition(noisy);
            const lastObs = latestObservation(observations, vesselMoved.id, b.id);
            const plausible = isPlausibleNextObservation(
              lastObs,
              { lat: pos.lat, lon: pos.lon, timestamp: eventIso },
              MAX_OBSERVATION_SPEED_KNOTS,
            );
            if (plausible.ok) {
              const fix: PositionObservation = {
                id: `obs-${eventMs}-${b.shortId}-${attempt}`,
                timestamp: eventIso,
                beaconId: b.id,
                vesselId: vesselMoved.id,
                lat: pos.lat,
                lon: pos.lon,
                accuracyKm,
                source: `${b.id} · decoded GNSS burst (simulated)`,
                signalId: incident.id,
                kind: 'gnss',
              };
              observations = [fix, ...observations].slice(0, MAX_OBSERVATIONS);
              pendingObservations.push(fix);
              state.observationsReceived += 1;
              state.lastObservationAt = eventIso;
              if (state.feedbackActive) state.lastAckAt = eventIso;
              state.timeline = [
                energyTimelineEvent(
                  eventMs,
                  state.timeline.length,
                  'received',
                  `Observation #${state.observationsReceived} received`,
                  `${pos.lat.toFixed(4)}° N, ${pos.lon.toFixed(4)}° E · ±${accuracyKm.toFixed(1)} km · ${state.transmissions} transmitted burst(s) · ${
                    state.feedbackActive ? 'acknowledgement sent on hypothetical feedback channel' : 'no feedback channel: beacon does not know this burst was received'
                  }`,
                ),
                ...state.timeline,
              ].slice(0, 80);
              const fixNumber = observationsFor(observations, vesselMoved.id, b.id).length;
              pushEvent({
                category: 'signal',
                severity: 'info',
                message: `Position fix #${fixNumber} logged from ${b.id} · ${pos.lat.toFixed(4)}° N, ${pos.lon.toFixed(4)}° E · ±${accuracyKm.toFixed(1)} km · forecast refresh (simulated)`,
                source: 'DRIFT-SIM',
              });
            } else {
              pushEvent({
                category: 'signal',
                severity: 'warning',
                message: `Position fix from ${b.id} rejected (${plausible.reason === 'duplicate' ? 'duplicate timestamp' : 'implausible jump'}) · trajectory unchanged`,
                source: 'DRIFT-SIM',
              });
            }
          }
        }
      }
    }

    state.energyPerObservationWh =
      state.observationsReceived > 0 ? state.cumulativeEnergyWh / state.observationsReceived : null;
    nextEnergyStates.push(state);
    beacons.push(beaconWithEnergy(b, state, energyConfig));
  }
  /* ---------------- Observations -> vessel estimate + forecast -------- */
  let vessels: Vessel[] = vesselsMoved;
  const refreshedForecasts = new Map<string, DriftPrediction>();

  for (const fix of pendingObservations) {
    const vessel = vessels.find((v) => v.id === fix.vesselId);
    if (!vessel) continue;

    const source = `${fix.beaconId} · GNSS-encoded position (simulated)`;
    vessels = vessels.map((v) =>
      v.id === vessel.id
        ? {
            ...v,
            lastKnownPosition: {
              lat: fix.lat,
              lon: fix.lon,
              timestamp: fix.timestamp,
              accuracyKm: fix.accuracyKm,
              source,
            },
          }
        : v,
    );

    // Estimated velocity from the observation history of this vessel and beacon.
    const vesselObs = observationsFor(observations, vessel.id, fix.beaconId);
    const velocity = estimateVelocityFromObservations(vesselObs);
    if (velocity.basis === 'observations') {
      vessels = vessels.map((v) =>
        v.id === vessel.id ? { ...v, speedKnots: velocity.speedKnots, headingDeg: velocity.headingDeg } : v,
      );
    }

    const stateForForecast: SarSnapshot = { ...prev, vessels, observations, driftPredictions };
    const prediction = buildForecast(stateForForecast, vessel.id, fix.beaconId, now, {
      origin: { lat: fix.lat, lon: fix.lon },
      accuracyKm: fix.accuracyKm,
      observations,
    });
    if (prediction) {
      driftPredictions = driftPredictions.some((p) => p.vesselId === vessel.id)
        ? driftPredictions.map((p) => (p.vesselId === vessel.id ? prediction : p))
        : [...driftPredictions, prediction];
      refreshedForecasts.set(vessel.id, prediction);
    }
  }

  /* ------------------- Rescue assets + mission movement -------------- */
  let rescueAssets: RescueAsset[] = (prev.rescueAssets ?? []).map((a) => ({ ...a }));

  const missionsWithMovement: RescueMission[] = prev.missions.map((m) => {
    if (isMissionClosed(m.status) || m.status === 'rescue-confirmed') {
      return m;
    }
    const targetVessel = vessels.find((v) => v.id === m.vesselId);
    if (!targetVessel) return m;
    const prediction = driftPredictions.find((p) => p.vesselId === m.vesselId);
    const fallback: GeoPoint = {
      lat: targetVessel.lastKnownPosition.lat,
      lon: targetVessel.lastKnownPosition.lon,
    };
    const entered: { title: string; detail: string; severity: SystemEvent['severity'] }[] = [];
    let nextStatus = m.status;
    let arrivedAny = false;
    let movedAny = false;

    if (m.status === 'dispatched' && rescueAssets.some((a) => a.assignedMissionId === m.id && a.status === 'en route')) {
      nextStatus = 'en-route';
      entered.push({
        title: 'Assets en route',
        detail: `Dispatched simulated assets started transit toward the predicted search region of ${m.code}. ETA is updated each tick.`,
        severity: 'info',
      });
      pushEvent({
        category: 'mission',
        severity: 'info',
        message: `Assets en route · mission ${m.code}`,
        source: m.code,
      });
    }

    rescueAssets = rescueAssets.map((asset) => {
      if (asset.assignedMissionId !== m.id || asset.status !== 'en route') return asset;
      const estimate = estimateInterception(prediction, fallback, asset);
      if (!estimate.valid) return asset;
      const target = estimate.interceptionPoint;
      const regionRadiusKm = Math.max(1, m.searchAreaRadiusKm || estimate.searchRadiusKm);
      const remaining = distanceKm(asset.position, target);
      const stepKm = asset.speedKnots * 1.852 * hours;
      movedAny = true;
      if (remaining <= regionRadiusKm || remaining - stepKm <= regionRadiusKm) {
        // Move at most one tick step toward the region centre. No teleportation.
        const travel = Math.min(stepKm, remaining);
        const nextPos = offsetPoint(asset.position, bearingDeg(asset.position, target), travel);
        arrivedAny = true;
        entered.push({
          title: `${asset.name} on scene`,
          detail: `Simulated asset entered the search region of ${m.code} (radius ${regionRadiusKm.toFixed(1)} km). Search started. Rescue success needs operator confirmation.`,
          severity: 'success',
        });
        pushEvent({
          category: 'mission',
          severity: 'success',
          message: `${asset.name} reached the search region · mission ${m.code} · operator confirmation required`,
          source: m.code,
        });
        return {
          ...asset,
          status: 'on scene' as const,
          position: { lat: Math.round(nextPos.lat * 1e5) / 1e5, lon: Math.round(nextPos.lon * 1e5) / 1e5 },
          destination: target,
          etaMinutes: 0,
          distanceKm: 0,
          etaAt: null,
          arrivedAt: iso,
        };
      }
      const nextPos = offsetPoint(asset.position, bearingDeg(asset.position, target), stepKm);
      const newRemaining = distanceKm(nextPos, target);
      const newEtaMin = (newRemaining / (asset.speedKnots * 1.852)) * 60;
      return {
        ...asset,
        position: { lat: Math.round(nextPos.lat * 1e5) / 1e5, lon: Math.round(nextPos.lon * 1e5) / 1e5 },
        destination: target,
        distanceKm: Math.round(newRemaining * 10) / 10,
        etaMinutes: Math.round(newEtaMin * 10) / 10,
        etaAt: new Date(now.getTime() + newEtaMin * 60_000).toISOString(),
      };
    });

    if (arrivedAny) {
      nextStatus = 'searching';
    } else if (
      (nextStatus === 'dispatched' || nextStatus === 'en-route') &&
      movedAny &&
      rescueAssets.some((a) => a.assignedMissionId === m.id && a.status === 'on scene')
    ) {
      nextStatus = 'searching';
    }

    const timeline = [...m.timeline];
    for (const entry of entered) {
      timeline.unshift(missionTimelineEntry(now, timeline.length, entry.title, entry.detail, entry.severity));
    }
    return { ...m, status: nextStatus, timeline };
  });

  let missions = syncMissionAssets(missionsWithMovement, rescueAssets);

  // Keep mission search-area radius in step with the refreshed forecast (+6 h radius).
  for (const [vesselId, prediction] of refreshedForecasts) {
    missions = updateMissionSearchRadius(missions, vesselId, prediction);
  }
  missions = syncMissionAssets(missions, rescueAssets);

  /* ------------------------------ Receiver ---------------------------- */
  const receiver = {
    ...prev.receiver,
    uptimeSec: prev.receiver.uptimeSec + dtSec,
    lastSync: iso,
    packetsReceived,
    packetsDecoded,
    packetsDropped,
    cpuLoadPercent: Math.round(clamp(prev.receiver.cpuLoadPercent + (Math.random() - 0.5) * 4, 12, 48)),
  };

  /* ------------------------------- Power ------------------------------ */
  const primary = beacons.find((b) => b.id === prev.power.beaconId) ?? beacons[0];
  const power = buildPowerAnalytics(
    primary.id,
    primary.batteryPercent,
    primary.txIntervalSec,
    primary.burstDurationMs,
    primary.batteryCapacityMah,
  );

  /* ------------------------------- Energy ----------------------------- */
  const energy = buildEnergySnapshot(energyConfig, nextEnergyStates, nowMs);

  /* ------------------------------- Events ----------------------------- */
  const events = [...newEvents.reverse(), ...prev.events].slice(0, MAX_EVENTS);

  return {
    ...prev,
    generatedAt: iso,
    tick: prev.tick + 1,
    beacons,
    vessels,
    driftPredictions,
    missions,
    rescueAssets,
    rfHistory,
    rfStrengthSeries,
    rfStrengthByBeacon,
    observations,
    power,
    energy,
    receiver,
    events,
  };
}

/**
 * Applies operator settings to the current simulation snapshot:
 * active-beacon TX interval and test mode, receiver LNA / noise floor, manual environment
 * (when Source = manual) and derived forecasts and power estimates.
 * Leaving test mode restores the beacon to its real operational state.
 */
export function applySettingsToSnapshot(prev: SarSnapshot, settings: AppSettings): SarSnapshot {
  const beaconId = prev.power.beaconId;
  const hasEnergyConfig = Boolean(settings.energy);
  const oldConfig = energyConfigOf(prev);
  const newConfig = normalizeEnergyConfig(settings.energy ?? DEFAULT_ENERGY_CONFIG);
  const beaconsBase = prev.beacons.map((b) => {
    const isPrimary = b.id === beaconId;
    const isActiveDistress = b.status === 'distress';
    const base = { ...b };
    if (isPrimary || isActiveDistress) {
      base.txIntervalSec = settings.beacon.txIntervalSec;
      base.nextTransmissionSec = Math.min(b.nextTransmissionSec, settings.beacon.txIntervalSec);
    }
    if (!isPrimary) return base;
    if (settings.beacon.testMode) {
      return { ...base, status: 'test' as const, mode: 'test' as const };
    }
    if (b.status === 'test' || b.mode === 'test') {
      const activeIncident = prev.distressSignals.some(
        (s) => s.beaconId === b.id && s.status !== 'false-alarm' && !s.resolvedAt,
      );
      return activeIncident
        ? { ...base, status: 'distress' as const, mode: 'active' as const }
        : { ...base, status: 'standby' as const, mode: 'sleep' as const };
    }
    return base;
  });

  const receiver = {
    ...prev.receiver,
    stationId: settings.receiver.stationLabel || prev.receiver.stationId,
    lnaGainDb: settings.receiver.lnaGainDb,
    noiseFloorDbm: settings.receiver.noiseFloorDbm,
  };

  /* ------------- Manual / simulated environment + forecasts ----------- */
  const now = new Date();
  const nowMs = now.getTime();
  const iso = now.toISOString();
  let environment = prev.environment;
  const wasManual = prev.environment.source.startsWith('Manual');
  if (settings.environment.source === 'manual') {
    const manualInputs: DriftInputs = {
      currentSpeedKnots: settings.environment.manualCurrentKnots,
      currentToDirectionDeg: settings.environment.manualCurrentToDeg,
      windSpeedKnots: settings.environment.manualWindKnots,
      windToDirectionDeg: normalizeDeg(settings.environment.manualWindFromDeg + 180),
      leewayPercent: 3.5,
    };
    environment = applyEnvironmentInputs(
      prev.environment,
      normalizeDriftInputs(manualInputs),
      'Manual operator override (synthetic what-if)',
      now.toISOString(),
    );
  } else if (wasManual) {
    environment = applyEnvironmentInputs(
      prev.environment,
      SCENARIO_DRIFT_INPUTS,
      'Synthetic environment model · INCOIS-style climatology (simulated)',
      now.toISOString(),
    );
  }

  /* ------------------- Phase 4 energy configuration ------------------- */
  const priorStates = energyStatesForSnapshot(prev, nowMs);
  const energyStates = beaconsBase.map((b) => {
    const prior = priorStates.find((s) => s.beaconId === b.id);
    let state: BeaconEnergyState = prior
      ? {
          ...prior,
          timeline: prior.timeline.slice(),
          batteryHistory: prior.batteryHistory.slice(),
        }
      : createBeaconEnergyState(b, newConfig, nowMs);

    if (!hasEnergyConfig) {
      // Legacy settings path (no energy section): keep configured interval and battery link.
      state = {
        ...state,
        txIntervalSec: b.txIntervalSec,
        nextTransmissionSec: Math.min(state.nextTransmissionSec || b.txIntervalSec, b.txIntervalSec),
        batteryPercent: round2(b.batteryPercent),
      };
      return refreshStatePowerEstimate(state, newConfig);
    }

    state = rescaledEnergyState(state, oldConfig, newConfig);
    const inputs = policyInputsForBeacon(prev, b, state, newConfig, nowMs);
    const decision =
      newConfig.policyMode === 'fixed'
        ? fixedPolicyDecision(inputs, newConfig)
        : evaluateEnergyPolicy(inputs, newConfig);
    const policyChanged = decision.policy !== state.policy;
    if (policyChanged) {
      state.timeline = [
        energyTimelineEvent(
          nowMs,
          state.timeline.length,
          decision.overrideActive ? 'override' : 'policy',
          `Policy: ${decision.policyLabel}`,
          decision.explanation,
        ),
        ...state.timeline,
      ].slice(0, 80);
      state.policy = decision.policy;
      state.policySince = iso;
      state.policySwitches += 1;
    }
    state.policyLabel = decision.policyLabel;
    state.policyExplanation = decision.explanation;
    state.overrideActive = decision.overrideActive;
    state.feedbackActive = decision.feedbackActive;
    state.txIntervalSec = decision.txIntervalSec;
    state.gnssSamplingIntervalSec = decision.gnssSamplingIntervalSec;
    state.transmitting = decision.transmitting && !state.depleted && state.remainingMah > 0;
    state.gnssEnabled = decision.gnssEnabled && !state.depleted && state.remainingMah > 0;
    if (state.transmitting) {
      state.nextTransmissionSec = Math.min(
        state.nextTransmissionSec || Math.ceil(decision.txIntervalSec),
        Math.ceil(decision.txIntervalSec),
      );
    } else {
      state.nextTransmissionSec = 0;
    }
    if (state.gnssEnabled) {
      state.nextGnssSampleSec = Math.min(
        state.nextGnssSampleSec || Math.ceil(decision.gnssSamplingIntervalSec),
        Math.ceil(decision.gnssSamplingIntervalSec),
      );
    } else {
      state.nextGnssSampleSec = 0;
    }
    return refreshStatePowerEstimate(state, newConfig);
  });

  const beacons = hasEnergyConfig
    ? beaconsBase.map((b) => {
        const state = energyStates.find((s) => s.beaconId === b.id);
        return state ? beaconWithEnergy(b, state, newConfig) : b;
      })
    : beaconsBase;

  const primary = beacons.find((b) => b.id === beaconId) ?? beacons[0];
  const power = buildPowerAnalytics(
    primary.id,
    primary.batteryPercent,
    primary.txIntervalSec,
    primary.burstDurationMs,
    primary.batteryCapacityMah,
  );

  const baseSnapshot: SarSnapshot = { ...prev, environment, beacons, power, receiver };
  const driftPredictions = prev.driftPredictions.map((p) => {
    // Resolved incidents keep their historical forecast. Do not refresh it.
    if (isVesselResolved(baseSnapshot, p.vesselId)) return p;
    const inputs: DriftInputs = {
      ...environmentDriftInputs(environment, p.inputs?.leewayPercent ?? p.leewayPercent ?? 3.5),
    };
    return (
      buildForecast(baseSnapshot, p.vesselId, p.beaconId, now, {
        inputs,
        observations: baseSnapshot.observations,
        model: 'Leeway ensemble (synthetic, 500 members)',
      }) ?? p
    );
  });
  let missions = prev.missions;
  for (const p of driftPredictions) {
    missions = updateMissionSearchRadius(missions, p.vesselId, p);
  }
  const energy = buildEnergySnapshot(newConfig, energyStates, nowMs);

  return { ...prev, environment, beacons, power, energy, receiver, driftPredictions, missions };
}

/* ------------------------------------------------------------------ */
/* Operator commands: shared SOS lifecycle and what-if forecasts        */
/* ------------------------------------------------------------------ */

/**
 * Simulate SOS: switches the standby beacon to distress mode and starts a simulated RF transmission.
 * The receiver logs the burst and creates an UNVERIFIED distress signal with encoded fields.
 * In test mode, only a test burst is logged: no distress signal and no mission are created.
 */
export function activateStandbySos(prev: SarSnapshot, now: Date, settings: AppSettings): SarSnapshot {
  const beacon = prev.beacons.find((b) => b.id === STANDBY_BEACON_ID) ?? prev.beacons.find((b) => b.status === 'standby');
  if (!beacon || (beacon.status !== 'standby' && beacon.status !== 'test')) return prev;

  const iso = now.toISOString();
  const noise = settings.simulation.signalNoiseDb;
  const jitter = (scale = 1) => (Math.random() * 2 - 1) * scale * noise;
  const rssiTarget = RSSI_TARGET[beacon.id] ?? beacon.signalStrengthDbm;
  const snrTarget = SNR_TARGET[beacon.id] ?? beacon.snrDb;
  const signalStrengthDbm = round1(clamp(rssiTarget + jitter(1.4), rssiTarget - 3.2, rssiTarget + 3.2));
  const snrDb = round1(clamp(snrTarget + jitter(0.9), snrTarget - 2.2, snrTarget + 2.2));
  const frequencyMhz = Math.round((beacon.frequencyMhz + (Math.random() - 0.5) * 0.0006) * 10000) / 10000;
  const vessel = prev.vessels.find((v) => v.id === beacon.vesselId);
  const testOnly = settings.beacon.testMode || beacon.status === 'test';

  const observation: RfObservation = {
    id: `rf-${now.getTime()}-${beacon.shortId}`,
    timestamp: iso,
    beaconId: beacon.id,
    frequencyMhz,
    rssiDbm: signalStrengthDbm,
    snrDb,
    elevationDeg: round1(48 + Math.random() * 20),
    durationMs: beacon.burstDurationMs,
    frames: 2,
    status: 'decoded',
  };
  const rfHistory = [observation, ...prev.rfHistory].slice(0, MAX_RF_HISTORY);
  const sample: SignalStrengthSample = { time: iso.slice(11, 19), timestamp: iso, rssiDbm: signalStrengthDbm, snrDb };
  const rfStrengthByBeacon = withSeriesSample(prev, beacon.id, sample);
  const rfStrengthSeries =
    beacon.id === prev.power.beaconId
      ? [...prev.rfStrengthSeries.slice(-(MAX_SERIES - 1)), sample]
      : prev.rfStrengthSeries;

  const receiver = {
    ...prev.receiver,
    lastSync: iso,
    packetsReceived: prev.receiver.packetsReceived + 1,
    packetsDecoded: prev.receiver.packetsDecoded + 1,
  };

  const newEvents: SystemEvent[] = [];
  const addEvent = (category: SystemEvent['category'], severity: SystemEvent['severity'], message: string, source: string) => {
    newEvents.push({ id: `ev-${now.getTime()}-cmd-${newEvents.length}`, timestamp: iso, category, severity, message, source });
  };

  if (testOnly) {
    // Test transmissions never create a distress signal, observation or rescue mission.
    const beacons = prev.beacons.map((b) =>
      b.id === beacon.id ? { ...b, lastTransmission: iso, signalStrengthDbm, snrDb } : b,
    );
    addEvent(
      'signal',
      'info',
      `Test transmission logged from ${beacon.id} · test mode active · no distress alert or mission created`,
      'GS-REPLICA-01',
    );
    const notification: NotificationItem = {
      id: `nt-${now.getTime()}-sos-test`,
      timestamp: iso,
      title: 'Test SOS burst logged',
      body: `${beacon.id} · test mode is on. No distress alert or rescue mission was created.`,
      severity: 'info',
      read: false,
    };
    const testConfig = energyConfigOf(prev);
    const testStates = energyStatesForSnapshot(prev, now.getTime()).map((s) => {
      if (s.beaconId !== beacon.id) return s;
      const nextState: BeaconEnergyState = {
        ...s,
        incidentResolved: false,
        feedbackActive: false,
        transmitting: false,
        gnssEnabled: false,
        nextTransmissionSec: 0,
        nextGnssSampleSec: 0,
        policy: 'test-mode',
        policyLabel: ENERGY_POLICY_LABELS['test-mode'],
        policyExplanation:
          'Test transmission requested. Test mode never raises a distress alert or mission and ignores emergency override. GNSS sampling is off.',
        policySince: iso,
        transmissions: s.transmissions + 1,
        lastTransmissionAt: iso,
        timeline: [
          energyTimelineEvent(now.getTime(), s.timeline.length, 'tx', 'Test transmission', 'Test burst logged. No distress signal, position observation or mission created.'),
          ...s.timeline,
        ].slice(0, 80),
      };
      return refreshStatePowerEstimate(nextState, testConfig);
    });
    const testEnergy = buildEnergySnapshot(testConfig, testStates, now.getTime());
    return {
      ...prev,
      generatedAt: iso,
      beacons,
      rfHistory,
      rfStrengthSeries,
      rfStrengthByBeacon,
      receiver,
      energy: testEnergy,
      events: mergeEvents(prev, newEvents),
      notifications: mergeNotifications(prev, [notification]),
    };
  }

  const status = 'distress' as const;
  const mode = 'active' as const;
  const beacons = prev.beacons.map((b) =>
    b.id === beacon.id
      ? {
          ...b,
          status,
          mode,
          lastTransmission: iso,
          nextTransmissionSec: b.txIntervalSec,
          signalStrengthDbm,
          snrDb,
        }
      : b,
  );

  const signalId = nextSignalId(prev.distressSignals);
  const newSignal: DistressSignal = {
    id: signalId,
    beaconId: beacon.id,
    vesselId: beacon.vesselId,
    receivedAt: iso,
    severity: 'critical',
    status: 'unverified',
    category: '406 MHz distress alert · SOS activation (simulated)',
    summary: `SOS activation from ${vessel?.name ?? beacon.registeredTo}. First burst received by ${receiver.stationId}; decode and confirm to open a rescue mission.`,
    frequencyMhz,
    modulation: 'BPSK · 400 bps (simulated)',
    rssiDbm: signalStrengthDbm,
    snrDb,
    decoded: false,
    satellitePass: satellitePassId(now),
    encodedBeaconId: beacon.id,
    encodedPosition: vessel
      ? { lat: round4(vessel.lastKnownPosition.lat), lon: round4(vessel.lastKnownPosition.lon) }
      : undefined,
    testTransmission: false,
  };

  addEvent(
    'signal',
    'critical',
    `SOS activated · ${beacon.id} switched to distress mode · simulated RF transmission started`,
    'SOS-SIM',
  );
  addEvent(
    'signal',
    'info',
    `Burst received from ${beacon.id} · RSSI ${signalStrengthDbm.toFixed(1)} dBm · SNR ${snrDb.toFixed(1)} dB · alert ${signalId} unverified`,
    receiver.stationId,
  );

  const notification: NotificationItem = {
    id: `nt-${now.getTime()}-sos`,
    timestamp: iso,
    title: 'SOS distress burst received',
    body: `${beacon.id} · ${vessel?.name ?? 'standby beacon'} · ${vessel?.crewCount ?? 0} crew · alert ${signalId} is unverified. Decode and confirm.`,
    severity: 'critical',
    read: false,
  };

  const sosConfig = energyConfigOf(prev);
  const sosBeacon: Beacon = { ...beacon, status, mode, txIntervalSec: beacon.txIntervalSec };
  const sosStates = energyStatesForSnapshot(prev, now.getTime()).map((s) => {
    if (s.beaconId !== beacon.id) return s;
    let nextState: BeaconEnergyState = {
      ...s,
      incidentResolved: false,
      lastGnssSampleAt: null,
      lastObservationAt: null,
      feedbackActive: sosConfig.feedbackChannelEnabled,
      policy: 'emergency-acquisition',
      policyLabel: ENERGY_POLICY_LABELS['emergency-acquisition'],
      policyExplanation:
        'SOS activated. Emergency acquisition starts immediately: a short transmission interval and GNSS sampling to acquire a local fix. Urgent transmissions are not reduced for energy saving.',
      policySince: iso,
      transmissions: s.transmissions + 1,
      lastTransmissionAt: iso,
      timeline: [
        energyTimelineEvent(now.getTime(), s.timeline.length, 'tx', 'SOS activation burst', 'First distress burst transmitted. Ground logged it as an unverified alert.'),
        ...s.timeline,
      ].slice(0, 80),
    };
    const decision =
      sosConfig.policyMode === 'fixed'
        ? fixedPolicyDecision(policyInputsForBeacon(prev, sosBeacon, nextState, sosConfig, now.getTime()), sosConfig)
        : evaluateEnergyPolicy(policyInputsForBeacon(prev, sosBeacon, nextState, sosConfig, now.getTime()), sosConfig);
    nextState = {
      ...nextState,
      policy: decision.policy,
      policyLabel: decision.policyLabel,
      policyExplanation: decision.explanation,
      overrideActive: decision.overrideActive,
      feedbackActive: decision.feedbackActive,
      txIntervalSec: decision.txIntervalSec,
      gnssSamplingIntervalSec: decision.gnssSamplingIntervalSec,
      transmitting: decision.transmitting,
      gnssEnabled: decision.gnssEnabled,
      nextTransmissionSec: Math.ceil(decision.txIntervalSec),
      nextGnssSampleSec: decision.gnssEnabled ? Math.ceil(decision.gnssSamplingIntervalSec) : 0,
    };
    return refreshStatePowerEstimate(nextState, sosConfig);
  });
  const sosBeacons = beacons.map((b) => {
    if (b.id !== beacon.id) return b;
    const state = sosStates.find((s) => s.beaconId === b.id);
    return state ? beaconWithEnergy(b, state, sosConfig) : b;
  });
  const energy = buildEnergySnapshot(sosConfig, sosStates, now.getTime());

  return {
    ...prev,
    generatedAt: iso,
    beacons: sosBeacons,
    distressSignals: [newSignal, ...prev.distressSignals],
    rfHistory,
    rfStrengthSeries,
    rfStrengthByBeacon,
    receiver,
    energy,
    events: mergeEvents(prev, newEvents),
    notifications: mergeNotifications(prev, [notification]),
  };
}

/**
 * Decode and Confirm an unverified distress signal.
 * Extracts the simulated beacon id and GNSS position from the burst, confirms the alert,
 * updates the vessel and drift forecast, and opens a rescue mission for the correct beacon and vessel.
 * An existing non-complete mission for the same incident is reused, so repeated transmissions never create duplicates.
 */
export function decodeAndConfirmSignal(prev: SarSnapshot, signalId: string, now: Date): SarSnapshot {
  const signal = prev.distressSignals.find((s) => s.id === signalId);
  if (!signal || signal.status !== 'unverified') return prev;

  const iso = now.toISOString();
  const newEvents: SystemEvent[] = [];
  const addEvent = (category: SystemEvent['category'], severity: SystemEvent['severity'], message: string, source: string) => {
    newEvents.push({ id: `ev-${now.getTime()}-confirm-${newEvents.length}`, timestamp: iso, category, severity, message, source });
  };

  const beacon = prev.beacons.find((b) => b.id === (signal.encodedBeaconId ?? signal.beaconId));
  const vessel = prev.vessels.find((v) => v.id === (signal.vesselId ?? beacon?.vesselId));

  if (signal.testTransmission || (beacon && isTestFrame(beacon))) {
    addEvent('signal', 'warning', `Decode rejected · ${signal.beaconId} is in test mode · no distress mission created`, prev.receiver.stationId);
    return { ...prev, events: mergeEvents(prev, newEvents) };
  }

  if (!beacon || !vessel) {
    addEvent('signal', 'warning', `Decode failed for ${signal.id} · beacon or vessel record not found`, prev.receiver.stationId);
    return { ...prev, events: mergeEvents(prev, newEvents) };
  }

  /* ------------------------- Decode the payload ----------------------- */
  const encodedPosition = signal.encodedPosition ?? {
    lat: vessel.lastKnownPosition.lat,
    lon: vessel.lastKnownPosition.lon,
  };
  const position: GeoPoint = { lat: round4(encodedPosition.lat), lon: round4(encodedPosition.lon) };
  const accuracyKm = signal.snrDb >= 7 ? 0.4 : 1.2;
  const source = `${beacon.id} · GNSS-encoded position (simulated)`;
  const payload = {
    beaconId: beacon.id,
    beaconKind: beacon.kind,
    vesselId: vessel.id,
    position,
    crcValid: true,
    testFlag: false,
  };

  const distressSignals = prev.distressSignals.map((s) =>
    s.id === signal.id
      ? {
          ...s,
          vesselId: vessel.id,
          status: 'confirmed' as const,
          decoded: true,
          decodedPayload: payload,
        }
      : s,
  );

  /* --------------------------- Update beacon -------------------------- */
  const beacons = prev.beacons.map((b) =>
    b.id === beacon.id ? { ...b, status: 'distress' as const, mode: 'active' as const } : b,
  );

  /* --------------------------- Update vessel -------------------------- */
  const vessels: Vessel[] = prev.vessels.map((v) =>
    v.id === vessel.id
      ? {
          ...v,
          status: 'distressed',
          lastKnownPosition: {
            lat: position.lat,
            lon: position.lon,
            timestamp: signal.receivedAt,
            accuracyKm,
            source,
          },
        }
      : v,
  );

  /* ---------------------- Store position observation ------------------ */
  const observation: PositionObservation = {
    id: `obs-${now.getTime()}-${beacon.shortId}`,
    timestamp: signal.receivedAt,
    beaconId: beacon.id,
    vesselId: vessel.id,
    lat: position.lat,
    lon: position.lon,
    accuracyKm,
    source,
    signalId: signal.id,
    kind: 'gnss',
  };
  const observations = [observation, ...(prev.observations ?? [])].slice(0, MAX_OBSERVATIONS);

  /* ------------------------ Refresh drift forecast -------------------- */
  const stateWithFix: SarSnapshot = { ...prev, vessels, observations };
  const prediction =
    buildForecast(stateWithFix, vessel.id, beacon.id, now, {
      origin: position,
      accuracyKm,
      observations,
    }) ??
    prev.driftPredictions.find((p) => p.vesselId === vessel.id);
  let driftPredictions = prev.driftPredictions;
  if (prediction) {
    driftPredictions = prev.driftPredictions.some((p) => p.vesselId === vessel.id)
      ? prev.driftPredictions.map((p) => (p.vesselId === vessel.id ? prediction : p))
      : [...prev.driftPredictions, prediction];
  }
  const searchAreaRadiusKm =
    prediction?.points.find((p) => p.hours === 6)?.uncertaintyKm ??
    prediction?.points[prediction.points.length - 1]?.uncertaintyKm ??
    4.2;
  const coordText = `${position.lat.toFixed(4)}° N, ${position.lon.toFixed(4)}° E`;

  /* -------------------- Create or reuse the mission ------------------- */
  const existingMission =
    prev.missions.find((m) => m.signalId === signal.id) ??
    prev.missions.find((m) => m.vesselId === vessel.id && !isMissionClosed(m.status));

  const notifications: NotificationItem[] = [];
  let missions: RescueMission[];
  let missionCode: string;

  if (existingMission) {
    missionCode = existingMission.code;
    const isSameIncident = existingMission.signalId === signal.id;
    const timelineEntry = {
      id: `tl-${now.getTime()}-confirmed`,
      timestamp: iso,
      title: isSameIncident ? 'Alert confirmed' : 'Repeat distress transmission confirmed',
      detail: isSameIncident
        ? `Distress alert ${signal.id} decoded and confirmed. Beacon ${beacon.id} · GNSS position ${coordText}.`
        : `Alert ${signal.id} from ${beacon.id} confirmed and attributed to existing active mission ${existingMission.code}. No duplicate mission created.`,
      severity: isSameIncident ? ('critical' as const) : ('warning' as const),
    };
    const legacyWaiting = existingMission.status === 'coordinating' || existingMission.status === 'standby' || existingMission.status === 'active';
    const nextStatus = isSameIncident && legacyWaiting ? ('awaiting-assignment' as const) : existingMission.status;
    const updatedMission: RescueMission = {
      ...existingMission,
      status: nextStatus,
      confirmedAt: existingMission.confirmedAt ?? iso,
      timeline: [timelineEntry, ...existingMission.timeline],
    };
    missions = prev.missions.map((m) => (m.id === existingMission.id ? updatedMission : m));
    addEvent(
      'signal',
      'critical',
      `Distress alert ${signal.id} confirmed · ${beacon.id} · ${coordText} · existing mission ${existingMission.code}`,
      prev.receiver.stationId,
    );
    notifications.push({
      id: `nt-${now.getTime()}-confirmed`,
      timestamp: iso,
      title: 'Distress alert confirmed',
      body: `${beacon.id} · ${vessel.name} · ${coordText} · linked to existing mission ${existingMission.code}.`,
      severity: 'high',
      read: false,
    });
  } else {
    missionCode = nextMissionCode(prev.missions);
    const newMission: RescueMission = {
      id: missionCode,
      code: missionCode,
      title: `Operation ${shortVesselName(vessel.name)}`,
      vesselId: vessel.id,
      signalId: signal.id,
      severity: signal.severity === 'critical' ? 'critical' : 'high',
      status: 'awaiting-assignment',
      openedAt: iso,
      confirmedAt: iso,
      coordinator: 'Cmdr. A. Nair',
      coordinationCentre: 'MRCC Chennai (simulated)',
      commsChannel: 'VHF Ch 16 · SAR-TAC-03',
      searchAreaRadiusKm,
      notes: `Search datum at the decoded GNSS position (${coordText}). Search radius ± ${searchAreaRadiusKm.toFixed(1)} km from the +6 h drift forecast. Assets are not yet tasked.`,
      assets: [],
      timeline: [
        {
          id: `tl-${now.getTime()}-confirmed`,
          timestamp: iso,
          title: 'Alert confirmed',
          detail: `Distress alert ${signal.id} from ${beacon.id} decoded and confirmed. GNSS position ${coordText}.`,
          severity: 'critical',
        },
        {
          id: `tl-${now.getTime()}-opened`,
          timestamp: iso,
          title: 'Mission opened',
          detail: `MRCC opened rescue mission ${missionCode} after alert confirmation. ${vessel.name} · ${vessel.crewCount} crew.`,
          severity: 'critical',
        },
        {
          id: `tl-${now.getTime()}-received`,
          timestamp: signal.receivedAt,
          title: 'Distress burst received',
          detail: `Initial SOS burst received by ${prev.receiver.stationId} at SNR ${signal.snrDb.toFixed(1)} dB. Alert logged as unverified.`,
          severity: 'high',
        },
      ],
    };
    missions = [newMission, ...prev.missions];
    addEvent(
      'signal',
      'critical',
      `Distress alert ${signal.id} decoded and confirmed · ${beacon.id} · ${coordText}`,
      prev.receiver.stationId,
    );
    addEvent(
      'mission',
      'critical',
      `Rescue mission ${missionCode} opened · Operation ${shortVesselName(vessel.name)} · ${vessel.name}`,
      'MRCC-SIM',
    );
    notifications.push(
      {
        id: `nt-${now.getTime()}-mission`,
        timestamp: iso,
        title: 'Rescue mission opened',
        body: `${missionCode} · ${vessel.name} · ${vessel.crewCount} crew · datum ${coordText}.`,
        severity: 'critical',
        read: false,
      },
      {
        id: `nt-${now.getTime()}-confirmed`,
        timestamp: iso,
        title: 'Distress alert confirmed',
        body: `${beacon.id} · ${vessel.name} · GNSS position ${coordText}.`,
        severity: 'high',
        read: false,
      },
    );
  }

  const confirmConfig = energyConfigOf(prev);
  const activeBeacon: Beacon = { ...beacon, status: 'distress', mode: 'active' };
  const confirmStates = energyStatesForSnapshot(prev, now.getTime()).map((s) => {
    if (s.beaconId !== beacon.id) return s;
    let nextState: BeaconEnergyState = {
      ...s,
      incidentResolved: false,
      lastGnssSampleAt: signal.receivedAt,
      lastObservationAt: signal.receivedAt,
      observationsReceived: s.observationsReceived + 1,
      lastAckAt: confirmConfig.feedbackChannelEnabled ? signal.receivedAt : s.lastAckAt,
      feedbackActive: confirmConfig.feedbackChannelEnabled,
      timeline: [
        energyTimelineEvent(
          now.getTime(),
          s.timeline.length,
          'received',
          'Alert confirmed · GNSS position decoded',
          `Ground decoded the SOS position ${coordText}. ${
            confirmConfig.feedbackChannelEnabled
              ? 'The hypothetical feedback channel acknowledges the fix and mission status.'
              : 'No feedback channel: the beacon-local policy does not know the ground confirmed the alert.'
          }`,
        ),
        ...s.timeline,
      ].slice(0, 80),
    };
    const decision =
      confirmConfig.policyMode === 'fixed'
        ? fixedPolicyDecision(policyInputsForBeacon(prev, activeBeacon, nextState, confirmConfig, now.getTime()), confirmConfig)
        : evaluateEnergyPolicy(policyInputsForBeacon(prev, activeBeacon, nextState, confirmConfig, now.getTime()), confirmConfig);
    if (decision.policy !== nextState.policy) {
      nextState.timeline = [
        energyTimelineEvent(
          now.getTime(),
          nextState.timeline.length,
          decision.overrideActive ? 'override' : 'policy',
          `Policy: ${decision.policyLabel}`,
          decision.explanation,
        ),
        ...nextState.timeline,
      ].slice(0, 80);
      nextState.policy = decision.policy;
      nextState.policySince = iso;
      nextState.policySwitches += 1;
    }
    nextState = {
      ...nextState,
      policyLabel: decision.policyLabel,
      policyExplanation: decision.explanation,
      overrideActive: decision.overrideActive,
      feedbackActive: decision.feedbackActive,
      txIntervalSec: decision.txIntervalSec,
      gnssSamplingIntervalSec: decision.gnssSamplingIntervalSec,
      transmitting: decision.transmitting && !nextState.depleted,
      gnssEnabled: decision.gnssEnabled && !nextState.depleted,
    };
    if (nextState.transmitting) {
      nextState.nextTransmissionSec = Math.min(
        nextState.nextTransmissionSec || Math.ceil(decision.txIntervalSec),
        Math.ceil(decision.txIntervalSec),
      );
    } else {
      nextState.nextTransmissionSec = 0;
    }
    if (nextState.gnssEnabled) {
      nextState.nextGnssSampleSec = Math.min(
        nextState.nextGnssSampleSec || Math.ceil(decision.gnssSamplingIntervalSec),
        Math.ceil(decision.gnssSamplingIntervalSec),
      );
    } else {
      nextState.nextGnssSampleSec = 0;
    }
    return refreshStatePowerEstimate(nextState, confirmConfig);
  });
  const syncedBeacons = beacons.map((b) => {
    if (b.id !== beacon.id) return b;
    const state = confirmStates.find((s) => s.beaconId === b.id);
    return state ? beaconWithEnergy(b, state, confirmConfig) : b;
  });
  const energy = buildEnergySnapshot(confirmConfig, confirmStates, now.getTime());

  return {
    ...prev,
    generatedAt: iso,
    beacons: syncedBeacons,
    vessels,
    distressSignals,
    driftPredictions,
    observations,
    missions,
    energy,
    events: mergeEvents(prev, newEvents),
    notifications: mergeNotifications(prev, notifications),
  };
}

/**
 * Operator what-if: recalculate the drift forecast for one vessel from a set of environmental inputs.
 * The forecast is stored in the shared snapshot so every page shows the same forecast and search area.
 * The reference environment panel is unchanged; the prediction stores its own inputs.
 */
export function applyDriftInputs(prev: SarSnapshot, vesselId: string, rawInputs: DriftInputs, now: Date): SarSnapshot {
  const vessel = prev.vessels.find((v) => v.id === vesselId);
  if (!vessel) return prev;
  // Resolved incidents keep their historical forecast. Do not refresh it.
  if (isVesselResolved(prev, vesselId)) return prev;
  const inputs = normalizeDriftInputs(rawInputs);
  const existing = prev.driftPredictions.find((p) => p.vesselId === vesselId);
  const beaconId = existing?.beaconId ?? prev.beacons.find((b) => b.vesselId === vesselId)?.id ?? '';
  const latest = latestObservation(prev.observations, vesselId, beaconId);
  const origin: GeoPoint = latest
    ? { lat: latest.lat, lon: latest.lon }
    : { lat: vessel.lastKnownPosition.lat, lon: vessel.lastKnownPosition.lon };
  const prediction = buildForecast(prev, vesselId, beaconId, now, {
    origin,
    inputs,
    accuracyKm: latest?.accuracyKm ?? vessel.lastKnownPosition.accuracyKm,
    observations: prev.observations,
    model: 'Leeway ensemble · operator what-if (synthetic)',
  });
  if (!prediction) return prev;

  const driftPredictions = prev.driftPredictions.some((p) => p.vesselId === vesselId)
    ? prev.driftPredictions.map((p) => (p.vesselId === vesselId ? prediction : p))
    : [...prev.driftPredictions, prediction];
  const missions = updateMissionSearchRadius(prev.missions, vesselId, prediction);
  const iso = now.toISOString();
  const event: SystemEvent = {
    id: `ev-${now.getTime()}-whatif`,
    timestamp: iso,
    category: 'weather',
    severity: 'info',
    message: `Drift forecast recalculated for ${vessel.name} · current ${inputs.currentSpeedKnots.toFixed(1)} kn toward ${String(Math.round(inputs.currentToDirectionDeg)).padStart(3, '0')}°, wind ${inputs.windSpeedKnots.toFixed(0)} kn toward ${String(Math.round(inputs.windToDirectionDeg)).padStart(3, '0')}°, leeway ${inputs.leewayPercent.toFixed(1)}% (simulated what-if)`,
    source: 'DRIFT-SIM',
  };
  return {
    ...prev,
    generatedAt: iso,
    driftPredictions,
    missions,
    events: [event, ...prev.events].slice(0, MAX_EVENTS),
  };
}

/* ------------------------------------------------------------------ */
/* Operator commands: rescue asset tasking and mission lifecycle        */
/* ------------------------------------------------------------------ */

function missionForecast(snapshot: SarSnapshot, mission: RescueMission): DriftPrediction | undefined {
  return snapshot.driftPredictions.find((p) => p.vesselId === mission.vesselId);
}

function missionFallbackPoint(snapshot: SarSnapshot, mission: RescueMission): GeoPoint {
  const vessel = snapshot.vessels.find((v) => v.id === mission.vesselId);
  return vessel
    ? { lat: vessel.lastKnownPosition.lat, lon: vessel.lastKnownPosition.lon }
    : { lat: 0, lon: 0 };
}

function addCommandEvent(
  events: SystemEvent[],
  now: Date,
  category: SystemEvent['category'],
  severity: SystemEvent['severity'],
  message: string,
  source: string,
) {
  events.push({
    id: `ev-${now.getTime()}-cmd-${events.length}`,
    timestamp: now.toISOString(),
    category,
    severity,
    message,
    source,
  });
}

function addCommandNotification(
  notifications: NotificationItem[],
  now: Date,
  suffix: string,
  title: string,
  body: string,
  severity: SystemEvent['severity'],
) {
  notifications.push({
    id: `nt-${now.getTime()}-${suffix}`,
    timestamp: now.toISOString(),
    title,
    body,
    severity,
    read: false,
  });
}

/**
 * Assign one available simulated asset to a mission.
 * Allowed only while the mission is awaiting assignment or already has assigned assets (before dispatch).
 * Unavailable assets and assets assigned to another mission are rejected.
 */
export function assignRescueAsset(prev: SarSnapshot, missionId: string, assetId: string, now: Date): SarSnapshot {
  const mission = prev.missions.find((m) => m.id === missionId);
  const asset = (prev.rescueAssets ?? []).find((a) => a.id === assetId);
  if (!mission || !asset) return prev;
  if (isMissionClosed(mission.status) || mission.status === 'rescue-confirmed') return prev;
  if (mission.status !== 'awaiting-assignment' && mission.status !== 'asset-assigned') return prev;
  if (asset.serviceStatus !== 'operational' || asset.availability !== 'available') return prev;
  if (asset.status !== 'available' || asset.assignedMissionId) return prev;
  // Never assign an asset already held by another active mission.
  const busyElsewhere = prev.missions.some(
    (m) => m.id !== mission.id && !isMissionClosed(m.status) && m.assets.some((a) => a.id === asset.id),
  );
  if (busyElsewhere) return prev;

  const estimate = estimateInterception(missionForecast(prev, mission), missionFallbackPoint(prev, mission), asset);
  if (!estimate.valid || estimate.distanceKm > asset.maxRangeKm) return prev;

  const iso = now.toISOString();
  const etaAt = new Date(now.getTime() + estimate.etaMinutes * 60_000).toISOString();
  const assignedAsset: RescueAsset = {
    ...asset,
    status: 'assigned',
    availability: 'assigned',
    assignedMissionId: mission.id,
    destination: estimate.interceptionPoint,
    etaMinutes: round1(estimate.etaMinutes),
    distanceKm: round1(estimate.distanceKm),
    etaAt,
    assignedAt: iso,
    dispatchedAt: undefined,
    arrivedAt: undefined,
  };
  const rescueAssets = prev.rescueAssets.map((a) => (a.id === asset.id ? assignedAsset : a));
  const entry = missionTimelineEntry(
    now,
    mission.timeline.length,
    `${asset.name} assigned`,
    `Operator confirmed assignment of simulated ${asset.type.replace('-', ' ')} to ${mission.code}. Predicted interception point ${estimate.interceptionPoint.lat.toFixed(3)}° N, ${estimate.interceptionPoint.lon.toFixed(3)}° E · ${estimate.distanceKm.toFixed(1)} km · approx. ETA ${Math.round(estimate.etaMinutes)} min at ${asset.speedKnots} kn. Not dispatched yet.`,
    'info',
  );
  const missions = syncMissionAssets(
    prev.missions.map((m) =>
      m.id === mission.id
        ? {
            ...m,
            status: 'asset-assigned' as const,
            assignedAt: m.assignedAt ?? iso,
            timeline: [entry, ...m.timeline],
          }
        : m,
    ),
    rescueAssets,
  );
  const events: SystemEvent[] = [];
  addCommandEvent(
    events,
    now,
    'mission',
    'info',
    `${asset.name} assigned to ${mission.code} · simulated asset · operator confirmed · not yet dispatched`,
    mission.code,
  );
  const notifications: NotificationItem[] = [];
  addCommandNotification(
    notifications,
    now,
    `assign-${mission.code}`,
    'Asset assigned',
    `${asset.name} assigned to ${mission.code}. Dispatch is still required.`,
    'info',
  );
  return {
    ...prev,
    generatedAt: iso,
    rescueAssets,
    missions,
    events: mergeEvents(prev, events),
    notifications: mergeNotifications(prev, notifications),
  };
}

/** Release an assigned asset before mission completion. Supports reassignment and cancellation. */
export function unassignRescueAsset(prev: SarSnapshot, missionId: string, assetId: string, now: Date): SarSnapshot {
  const mission = prev.missions.find((m) => m.id === missionId);
  const asset = (prev.rescueAssets ?? []).find((a) => a.id === assetId);
  if (!mission || !asset) return prev;
  if (isMissionClosed(mission.status) || mission.status === 'rescue-confirmed') return prev;
  if (asset.assignedMissionId !== mission.id) return prev;

  const iso = now.toISOString();
  const rescueAssets = prev.rescueAssets.map((a) => (a.id === asset.id ? releaseAsset(a) : a));
  const remaining = rescueAssets.filter((a) => a.assignedMissionId === mission.id);
  let nextStatus: RescueMission['status'];
  if (remaining.length === 0) nextStatus = 'awaiting-assignment';
  else if (remaining.some((a) => a.status === 'on scene')) nextStatus = 'searching';
  else if (remaining.some((a) => a.status === 'en route')) nextStatus = 'en-route';
  else nextStatus = 'asset-assigned';
  const entry = missionTimelineEntry(
    now,
    mission.timeline.length,
    `${asset.name} released`,
    `Operator released ${asset.name} from ${mission.code}. Simulated asset returned to available status. Mission status: ${nextStatus}.`,
    'warning',
  );
  const missions = syncMissionAssets(
    prev.missions.map((m) => (m.id === mission.id ? { ...m, status: nextStatus, timeline: [entry, ...m.timeline] } : m)),
    rescueAssets,
  );
  const events: SystemEvent[] = [];
  addCommandEvent(events, now, 'mission', 'warning', `${asset.name} released from ${mission.code} · simulated asset available again`, mission.code);
  return {
    ...prev,
    generatedAt: iso,
    rescueAssets,
    missions,
    events: mergeEvents(prev, events),
  };
}

/** Dispatch a mission after operator confirmation. Assets start simulated transit on the next ticks. */
export function dispatchMission(prev: SarSnapshot, missionId: string, now: Date): SarSnapshot {
  const mission = prev.missions.find((m) => m.id === missionId);
  if (!mission) return prev;
  if (mission.status !== 'asset-assigned') return prev;
  const fleet = prev.rescueAssets ?? [];
  const assigned = fleet.filter((a) => a.assignedMissionId === mission.id);
  if (assigned.length === 0) return prev;
  const iso = now.toISOString();
  const fallback = missionFallbackPoint(prev, mission);
  const prediction = missionForecast(prev, mission);
  const updates = new Map<string, RescueAsset>();
  for (const asset of assigned) {
    const estimate = estimateInterception(prediction, fallback, asset);
    if (!estimate.valid || estimate.distanceKm > asset.maxRangeKm) return prev;
    updates.set(asset.id, {
      ...asset,
      status: 'en route',
      availability: 'assigned',
      destination: estimate.interceptionPoint,
      etaMinutes: round1(estimate.etaMinutes),
      distanceKm: round1(estimate.distanceKm),
      etaAt: new Date(now.getTime() + estimate.etaMinutes * 60_000).toISOString(),
      dispatchedAt: iso,
    });
  }
  const rescueAssets = fleet.map((a) => updates.get(a.id) ?? a);
  const entry = missionTimelineEntry(
    now,
    mission.timeline.length,
    'Mission dispatched',
    `Operator confirmed dispatch of ${assigned.map((a) => a.name).join(', ')} for ${mission.code}. Approximate ETAs (simulated, not route planning): ${assigned.map((a) => `${a.name} ${Math.round(updates.get(a.id)?.etaMinutes ?? 0)} min`).join(' · ')}.`,
    'info',
  );
  const missions = syncMissionAssets(
    prev.missions.map((m) =>
      m.id === mission.id ? { ...m, status: 'dispatched' as const, dispatchedAt: iso, timeline: [entry, ...m.timeline] } : m,
    ),
    rescueAssets,
  );
  const events: SystemEvent[] = [];
  addCommandEvent(
    events,
    now,
    'mission',
    'info',
    `Mission ${mission.code} dispatched · ${assigned.length} simulated asset(s) en route`,
    mission.code,
  );
  const notifications: NotificationItem[] = [];
  addCommandNotification(
    notifications,
    now,
    `dispatch-${mission.code}`,
    'Mission dispatched',
    `${mission.code}: ${assigned.map((a) => a.name).join(', ')} dispatched. ETAs are approximate simulation estimates.`,
    'info',
  );
  return {
    ...prev,
    generatedAt: iso,
    rescueAssets,
    missions,
    events: mergeEvents(prev, events),
    notifications: mergeNotifications(prev, notifications),
  };
}

/** Explicit operator confirmation of rescue success. Never set automatically. */
export function confirmRescue(prev: SarSnapshot, missionId: string, now: Date): SarSnapshot {
  const mission = prev.missions.find((m) => m.id === missionId);
  if (!mission || mission.status !== 'searching') return prev;
  const iso = now.toISOString();
  const entry = missionTimelineEntry(
    now,
    mission.timeline.length,
    'Rescue confirmed by operator',
    `Operator confirmed rescue success for ${mission.code}. Assets remain on scene until the mission is resolved and closed. Simulated exercise only.`,
    'success',
  );
  const missions = prev.missions.map((m) =>
    m.id === mission.id
      ? { ...m, status: 'rescue-confirmed' as const, rescueConfirmedAt: iso, timeline: [entry, ...m.timeline] }
      : m,
  );
  const events: SystemEvent[] = [];
  addCommandEvent(events, now, 'mission', 'success', `Rescue confirmed for ${mission.code} by operator · resolve mission to close it`, mission.code);
  const notifications: NotificationItem[] = [];
  addCommandNotification(notifications, now, `rescue-${mission.code}`, 'Rescue confirmed', `${mission.code}: operator confirmed rescue success. Resolve the mission to close it and release assets.`, 'success');
  return {
    ...prev,
    generatedAt: iso,
    missions,
    events: mergeEvents(prev, events),
    notifications: mergeNotifications(prev, notifications),
  };
}

/**
 * Resolve a rescue-confirmed mission. Stops observations and forecast refresh for the incident,
 * returns the beacon to standby, releases assigned assets, preserves history and stores a summary.
 */
export function resolveMission(prev: SarSnapshot, missionId: string, now: Date): SarSnapshot {
  const mission = prev.missions.find((m) => m.id === missionId);
  if (!mission || mission.status !== 'rescue-confirmed') return prev;
  const iso = now.toISOString();
  const summary = buildMissionSummary(prev, mission, iso);
  const rescueAssets = (prev.rescueAssets ?? []).map((a) => (a.assignedMissionId === mission.id ? releaseAsset(a) : a));
  const entry = missionTimelineEntry(
    now,
    mission.timeline.length,
    'Mission resolved',
    `Mission ${mission.code} closed. Beacon observation and active forecast updates stopped. Simulated assets released. Summary generated. Total simulated duration ${summary.totalDurationSeconds} s · ${summary.observationCount} position observations preserved.`,
    'success',
  );
  const missions = prev.missions.map((m) =>
    m.id === mission.id
      ? { ...m, status: 'resolved' as const, resolvedAt: iso, summary, assets: [], timeline: [entry, ...m.timeline] }
      : m,
  );
  const signal = prev.distressSignals.find((s) => s.id === mission.signalId);
  const beaconId = signal?.beaconId ?? prev.beacons.find((b) => b.vesselId === mission.vesselId)?.id;
  const beacons = prev.beacons.map((b) =>
    b.id === beaconId && b.status === 'distress' ? { ...b, status: 'standby' as const, mode: 'sleep' as const } : b,
  );
  const distressSignals = prev.distressSignals.map((s) => (s.id === mission.signalId ? { ...s, resolvedAt: iso } : s));
  const vessels = prev.vessels.map((v) => (v.id === mission.vesselId ? { ...v, status: 'underway' as const } : v));
  const resolveConfig = energyConfigOf(prev);
  const resolveStates = energyStatesForSnapshot(prev, now.getTime()).map((s) => {
    if (s.beaconId !== beaconId) return s;
    const changed = s.policy !== 'resolved';
    const resolvedState: BeaconEnergyState = {
      ...s,
      incidentResolved: true,
      policy: 'resolved',
      policyLabel: ENERGY_POLICY_LABELS.resolved,
      policyExplanation:
        'Incident resolved. The energy controller stopped transmissions and GNSS sampling and keeps only standby electronics powered. Historical battery and observation data are preserved. Emergency override is inactive for a resolved incident.',
      policySince: changed ? iso : s.policySince,
      policySwitches: changed ? s.policySwitches + 1 : s.policySwitches,
      overrideActive: false,
      feedbackActive: false,
      transmitting: false,
      gnssEnabled: false,
      nextTransmissionSec: 0,
      nextGnssSampleSec: 0,
      timeline: [
        energyTimelineEvent(
          now.getTime(),
          s.timeline.length,
          'resolved',
          'Incident resolved · controller to standby',
          'Transmissions and GNSS sampling stopped. Only standby electronics remain powered. Historical data preserved.',
        ),
        ...s.timeline,
      ].slice(0, 80),
    };
    return refreshStatePowerEstimate(resolvedState, resolveConfig);
  });
  const resolvedBeacons = beacons.map((b) => {
    if (b.id !== beaconId) return b;
    const state = resolveStates.find((s) => s.beaconId === b.id);
    return state ? beaconWithEnergy(b, state, resolveConfig) : b;
  });
  const resolvedEnergy = buildEnergySnapshot(resolveConfig, resolveStates, now.getTime());
  const events: SystemEvent[] = [];
  addCommandEvent(
    events,
    now,
    'mission',
    'success',
    `Mission ${mission.code} resolved · ${summary.vesselName} · beacon returned to standby · simulated assets released · summary ready`,
    mission.code,
  );
  const notifications: NotificationItem[] = [];
  addCommandNotification(
    notifications,
    now,
    `resolved-${mission.code}`,
    'Mission resolved',
    `${mission.code} · ${summary.vesselName} · rescue complete (simulated). Mission summary is available for download.`,
    'success',
  );
  return {
    ...prev,
    generatedAt: iso,
    rescueAssets,
    missions,
    beacons: resolvedBeacons,
    distressSignals,
    vessels,
    energy: resolvedEnergy,
    events: mergeEvents(prev, events),
    notifications: mergeNotifications(prev, notifications),
  };
}
