import type {
  Beacon,
  BeaconEnergyState,
  BeaconMode,
  BeaconStatus,
  ComponentEnergyShare,
  EnergyComparison,
  EnergyComparisonMetrics,
  EnergyComparisonSeriesPoint,
  EnergyConfig,
  EnergyIntervals,
  EnergyPolicyKey,
  EnergySnapshot,
  EnergyTimelineEvent,
  MissionStatus,
  PositionObservation,
  Severity,
} from '../types';

/**
 * Phase 4: transparent power model and adaptive energy-management controller.
 *
 * Every number in this file is a configurable SIMULATION ASSUMPTION from a
 * synthetic model. No measured hardware specifications are used. The optional
 * acknowledgement/feedback channel is hypothetical. This model does NOT claim
 * compliance with certified EPIRB or COSPAS-SARSAT transmission standards.
 */

export const ENERGY_MODEL_NOTICE =
  'All power, battery, policy and reception values are configurable simulation assumptions from a synthetic model. They are not measured hardware specifications. The feedback channel is hypothetical. This simulation does not claim compliance with certified EPIRB or COSPAS-SARSAT transmission standards.';

export const ENERGY_EQUATIONS: string[] = [
  'Power (mW) = voltage (V) × current (mA).',
  'Energy (Wh) = power (W) × time (h) = charge (mAh) × voltage (V) ÷ 1000.',
  'Charge used (mAh) = current (mA) × time (s) ÷ 3600.',
  'Average current (mA) = sum over components of component current (mA) × active time fraction. Each component is counted once; overlapping activity is merged before accounting.',
  'Battery state of charge (%) = remaining usable charge (mAh) ÷ usable capacity (mAh) × 100.',
  'Estimated remaining operating time (h) = remaining usable charge (mAh) ÷ average current of the active schedule (mA). This is an estimate, not a measured runtime.',
  'Energy savings (%) = (baseline energy − adaptive energy) ÷ baseline energy × 100. It is shown as — when baseline energy is zero.',
  'Comparison uncertainty (km) = fix accuracy (km) + growth rate (km/h) × time since the last successful observation (h). Synthetic.',
];

export const ENERGY_ASSUMPTIONS: string[] = [
  'Component currents, battery capacity, voltage and usable fraction are configurable model assumptions, not measured datasheet values.',
  'Microcontroller active time is the union of RF burst, GNSS acquisition, GNSS tracking and feedback listening windows. It is never counted twice.',
  'RF transmission, GNSS acquisition, GNSS tracking, standby electronics and the optional feedback receiver are separate loads. Concurrent loads add in current.',
  'GNSS tracking is modelled as a fixed tracking window after each acquisition window.',
  'The beacon does not know whether its burst reached the ground unless the hypothetical feedback channel is enabled. That channel has an explicit receiver current and listening window cost.',
  'Synthetic reception is deterministic for a given seed and transmission attempt number. It is clearly synthetic, not a link-budget prediction.',
  'Battery depletion clamps remaining charge at zero. A depleted beacon stops transmitting and sampling.',
  'The fixed versus adaptive comparison uses the same battery, hardware assumptions, duration, initial conditions and matched synthetic reception sequence for each strategy.',
  'This simulation does not claim compliance with certified EPIRB transmission standards or real-world operational performance.',
];

/** Default configurable simulation assumptions. Not hardware specifications. */
export const DEFAULT_ENERGY_CONFIG: EnergyConfig = {
  policyMode: 'adaptive',
  batteryCapacityMah: 2600,
  batteryVoltageV: 7.2,
  usableCapacityPercent: 90,
  mcuActiveMa: 12,
  mcuSleepMa: 0.05,
  gnssAcquisitionMa: 28,
  gnssTrackingMa: 18,
  rfTransmitMa: 1100,
  standbyElectronicsMa: 0.15,
  receiverCircuitMa: 4.5,
  rfBurstDurationMs: 520,
  gnssAcquisitionDurationSec: 12,
  gnssTrackingDurationSec: 8,
  baseTxIntervalSec: 50,
  baseGnssSamplingIntervalSec: 30,
  minTxIntervalSec: 10,
  maxTxIntervalSec: 300,
  minGnssIntervalSec: 20,
  maxGnssIntervalSec: 300,
  minPolicyDwellSec: 10,
  lowBatteryThresholdPercent: 25,
  criticalBatteryPercent: 10,
  emergencyOverride: false,
  feedbackChannelEnabled: true,
  feedbackWindowSec: 4,
  receptionProbability: 1,
  syntheticSeed: 2701,
  uncertaintyGrowthKmPerHour: 0.8,
  comparisonDurationHours: 6,
};

export const ENERGY_POLICY_LABELS: Record<EnergyPolicyKey, string> = {
  standby: 'Standby',
  'emergency-acquisition': 'Emergency acquisition',
  'confirmed-distress': 'Confirmed distress tracking',
  'rescue-approach': 'Rescue approach',
  'low-battery': 'Low-battery conservation',
  'test-mode': 'Test mode',
  resolved: 'Resolved incident',
};

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const round = (v: number, digits = 2) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
const round4 = (v: number) => Math.round(v * 10000) / 10000;

function num(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

/** Validate and clamp a raw configuration. Missing or invalid input falls back to safe defaults. */
export function normalizeEnergyConfig(raw?: Partial<EnergyConfig> | null): EnergyConfig {
  const d = DEFAULT_ENERGY_CONFIG;
  const src = raw ?? {};
  const minTx = num(src.minTxIntervalSec, d.minTxIntervalSec, 1, 3600);
  const maxTx = Math.max(minTx, num(src.maxTxIntervalSec, d.maxTxIntervalSec, minTx, 7200));
  const rawMinGnss = num(src.minGnssIntervalSec, d.minGnssIntervalSec, 1, 3600);
  const maxGnss = Math.max(rawMinGnss, num(src.maxGnssIntervalSec, d.maxGnssIntervalSec, rawMinGnss, 7200));
  const acqDur = num(src.gnssAcquisitionDurationSec, d.gnssAcquisitionDurationSec, 0, 600);
  const trackDur = num(src.gnssTrackingDurationSec, d.gnssTrackingDurationSec, 0, 600);
  // GNSS sample interval must be at least one acquisition + tracking window.
  const minGnss = Math.max(rawMinGnss, acqDur + trackDur, 1);
  const low = num(src.lowBatteryThresholdPercent, d.lowBatteryThresholdPercent, 1, 60);
  const critical = Math.min(low, num(src.criticalBatteryPercent, d.criticalBatteryPercent, 1, 60));
  const usable = num(src.usableCapacityPercent, d.usableCapacityPercent, 10, 100);
  return {
    policyMode: src.policyMode === 'fixed' ? 'fixed' : 'adaptive',
    batteryCapacityMah: num(src.batteryCapacityMah, d.batteryCapacityMah, 100, 20000),
    batteryVoltageV: num(src.batteryVoltageV, d.batteryVoltageV, 1, 24),
    usableCapacityPercent: usable,
    mcuActiveMa: num(src.mcuActiveMa, d.mcuActiveMa, 0, 5000),
    mcuSleepMa: num(src.mcuSleepMa, d.mcuSleepMa, 0, 5000),
    gnssAcquisitionMa: num(src.gnssAcquisitionMa, d.gnssAcquisitionMa, 0, 5000),
    gnssTrackingMa: num(src.gnssTrackingMa, d.gnssTrackingMa, 0, 5000),
    rfTransmitMa: num(src.rfTransmitMa, d.rfTransmitMa, 0, 10000),
    standbyElectronicsMa: num(src.standbyElectronicsMa, d.standbyElectronicsMa, 0, 1000),
    receiverCircuitMa: num(src.receiverCircuitMa, d.receiverCircuitMa, 0, 1000),
    rfBurstDurationMs: num(src.rfBurstDurationMs, d.rfBurstDurationMs, 1, 5000),
    gnssAcquisitionDurationSec: acqDur,
    gnssTrackingDurationSec: trackDur,
    baseTxIntervalSec: num(src.baseTxIntervalSec, d.baseTxIntervalSec, minTx, maxTx),
    baseGnssSamplingIntervalSec: Math.max(minGnss, num(src.baseGnssSamplingIntervalSec, d.baseGnssSamplingIntervalSec, minGnss, maxGnss)),
    minTxIntervalSec: minTx,
    maxTxIntervalSec: maxTx,
    minGnssIntervalSec: minGnss,
    maxGnssIntervalSec: Math.max(minGnss, maxGnss),
    minPolicyDwellSec: num(src.minPolicyDwellSec, d.minPolicyDwellSec, 0, 3600),
    lowBatteryThresholdPercent: low,
    criticalBatteryPercent: critical,
    emergencyOverride: Boolean(src.emergencyOverride),
    feedbackChannelEnabled: src.feedbackChannelEnabled === undefined ? d.feedbackChannelEnabled : Boolean(src.feedbackChannelEnabled),
    feedbackWindowSec: num(src.feedbackWindowSec, d.feedbackWindowSec, 0, 120),
    receptionProbability: num(src.receptionProbability, d.receptionProbability, 0, 1),
    syntheticSeed: num(src.syntheticSeed, d.syntheticSeed, 0, 4294967295),
    uncertaintyGrowthKmPerHour: num(src.uncertaintyGrowthKmPerHour, d.uncertaintyGrowthKmPerHour, 0, 50),
    comparisonDurationHours: num(src.comparisonDurationHours, d.comparisonDurationHours, 0.25, 48),
  };
}

export function usableCapacityMah(config: Pick<EnergyConfig, 'batteryCapacityMah' | 'usableCapacityPercent'>): number {
  return config.batteryCapacityMah * (config.usableCapacityPercent / 100);
}

/* ------------------------------------------------------------------ */
/* Transparent unit equations                                          */
/* ------------------------------------------------------------------ */

/** Power in mW = voltage (V) × current (mA). */
export function powerMw(voltageV: number, currentMa: number): number {
  return voltageV * currentMa;
}

/** Charge in mAh = current (mA) × time (s) ÷ 3600. */
export function chargeMah(currentMa: number, seconds: number): number {
  return (currentMa * Math.max(0, seconds)) / 3600;
}

/** Energy in Wh = charge (mAh) × voltage (V) ÷ 1000. */
export function energyWh(chargeMahValue: number, voltageV: number): number {
  return (chargeMahValue * voltageV) / 1000;
}

/** Energy savings percent. Returns null when baseline energy is zero or invalid. */
export function energySavingsPercent(baselineEnergyWh: number, adaptiveEnergyWh: number): number | null {
  if (!Number.isFinite(baselineEnergyWh) || !Number.isFinite(adaptiveEnergyWh) || baselineEnergyWh <= 0) return null;
  return ((baselineEnergyWh - adaptiveEnergyWh) / baselineEnergyWh) * 100;
}

/** State of charge percent from remaining usable charge. */
export function stateOfChargePercent(remainingMah: number, usableMah: number): number {
  if (!Number.isFinite(remainingMah) || !Number.isFinite(usableMah) || usableMah <= 0) return 0;
  return clamp((remainingMah / usableMah) * 100, 0, 100);
}

/** Estimated remaining operating time in hours. Estimated, not measured. */
export function estimatedRemainingHours(remainingMah: number, averageCurrentMa: number): number | null {
  if (!Number.isFinite(remainingMah) || !Number.isFinite(averageCurrentMa) || averageCurrentMa <= 0 || remainingMah <= 0) {
    return remainingMah <= 0 ? 0 : null;
  }
  return remainingMah / averageCurrentMa;
}

/* ------------------------------------------------------------------ */
/* Interval helpers and component energy accounting                    */
/* ------------------------------------------------------------------ */

export interface TimeInterval {
  start: number;
  end: number;
}

/** Merge overlapping or touching intervals so each component is counted once. */
export function mergeIntervals(intervals: TimeInterval[]): TimeInterval[] {
  const valid = intervals
    .filter((i) => Number.isFinite(i.start) && Number.isFinite(i.end) && i.end > i.start)
    .map((i) => ({ start: i.start, end: i.end }))
    .sort((a, b) => a.start - b.start);
  const merged: TimeInterval[] = [];
  for (const interval of valid) {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end + 1e-9) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}

/** Total seconds covered by merged intervals inside [windowStart, windowEnd]. */
export function unionSeconds(intervals: TimeInterval[], windowStart = -Infinity, windowEnd = Infinity): number {
  let total = 0;
  for (const interval of mergeIntervals(intervals)) {
    const start = Math.max(interval.start, windowStart);
    const end = Math.min(interval.end, windowEnd);
    if (end > start) total += end - start;
  }
  return total;
}

function isActiveAt(intervals: TimeInterval[], t: number): boolean {
  return intervals.some((i) => t >= i.start && t < i.end);
}

export interface ComponentEnergyResult {
  windowSec: number;
  mcuActiveSec: number;
  mcuSleepSec: number;
  rfTransmitSec: number;
  gnssAcquisitionSec: number;
  gnssTrackingSec: number;
  feedbackRxSec: number;
  standbySec: number;
  chargeMahByComponent: {
    mcu: number;
    gnssAcquisition: number;
    gnssTracking: number;
    rfTransmit: number;
    receiver: number;
    standby: number;
  };
  totalChargeMah: number;
  totalEnergyWh: number;
  averageCurrentMa: number;
  averagePowerMw: number;
  instantaneousCurrentMa: number;
  instantaneousPowerMw: number;
}

/**
 * Integrate component energy over a window. Each load is counted over the union
 * of its active intervals. MCU active time is the union of RF, GNSS and feedback
 * windows, so overlapping activity is not double counted.
 */
export function computeEnergyForIntervals(
  intervals: EnergyIntervals,
  config: EnergyConfig,
  windowSec: number,
  sampleAtSec?: number,
): ComponentEnergyResult {
  const window = Math.max(0, Number.isFinite(windowSec) ? windowSec : 0);
  const rf = mergeIntervals(intervals.rfTx);
  const acq = mergeIntervals(intervals.gnssAcq);
  const track = mergeIntervals(intervals.gnssTrack);
  const feedback = mergeIntervals(intervals.feedbackRx);
  const mcuIntervals = mergeIntervals([...rf, ...acq, ...track, ...feedback]);

  const rfSec = unionSeconds(rf, 0, window);
  const acqSec = unionSeconds(acq, 0, window);
  const trackSec = unionSeconds(track, 0, window);
  const feedbackSec = unionSeconds(feedback, 0, window);
  const mcuActiveSec = unionSeconds(mcuIntervals, 0, window);
  const mcuSleepSec = Math.max(0, window - mcuActiveSec);
  const standbySec = window;

  const mcuCharge = chargeMah(config.mcuActiveMa, mcuActiveSec) + chargeMah(config.mcuSleepMa, mcuSleepSec);
  const gnssAcqCharge = chargeMah(config.gnssAcquisitionMa, acqSec);
  const gnssTrackCharge = chargeMah(config.gnssTrackingMa, trackSec);
  const rfCharge = chargeMah(config.rfTransmitMa, rfSec);
  const receiverCharge = chargeMah(config.receiverCircuitMa, feedbackSec);
  const standbyCharge = chargeMah(config.standbyElectronicsMa, standbySec);
  const totalCharge = mcuCharge + gnssAcqCharge + gnssTrackCharge + rfCharge + receiverCharge + standbyCharge;
  const totalEnergy = energyWh(totalCharge, config.batteryVoltageV);
  const averageCurrent = window > 0 ? totalCharge * 3600 / window : 0;

  const tSample = sampleAtSec ?? Math.max(0, window - 1e-6);
  const rfActive = isActiveAt(rf, tSample);
  const acqActive = isActiveAt(acq, tSample);
  const trackActive = isActiveAt(track, tSample);
  const feedbackActive = isActiveAt(feedback, tSample);
  const mcuActive = isActiveAt(mcuIntervals, tSample);
  const instantaneousCurrent =
    (rfActive ? config.rfTransmitMa : 0) +
    (acqActive ? config.gnssAcquisitionMa : 0) +
    (trackActive ? config.gnssTrackingMa : 0) +
    (feedbackActive ? config.receiverCircuitMa : 0) +
    (mcuActive ? config.mcuActiveMa : config.mcuSleepMa) +
    config.standbyElectronicsMa;

  return {
    windowSec: window,
    mcuActiveSec,
    mcuSleepSec,
    rfTransmitSec: rfSec,
    gnssAcquisitionSec: acqSec,
    gnssTrackingSec: trackSec,
    feedbackRxSec: feedbackSec,
    standbySec,
    chargeMahByComponent: {
      mcu: mcuCharge,
      gnssAcquisition: gnssAcqCharge,
      gnssTracking: gnssTrackCharge,
      rfTransmit: rfCharge,
      receiver: receiverCharge,
      standby: standbyCharge,
    },
    totalChargeMah: totalCharge,
    totalEnergyWh: totalEnergy,
    averageCurrentMa: averageCurrent,
    averagePowerMw: powerMw(config.batteryVoltageV, averageCurrent),
    instantaneousCurrentMa: instantaneousCurrent,
    instantaneousPowerMw: powerMw(config.batteryVoltageV, instantaneousCurrent),
  };
}

/* ------------------------------------------------------------------ */
/* Synthetic reception (clearly synthetic, reproducible)               */
/* ------------------------------------------------------------------ */

function hashString(seed: number, key: string, attempt: number): number {
  let h = (seed >>> 0) ^ 0x9e3779b9;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h = Math.imul(h ^ (attempt + 0x7f4a7c15), 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Deterministic synthetic reception roll in [0, 1) for a beacon/attempt pair. */
export function syntheticReceptionRoll(seed: number, key: string, attempt: number): number {
  return hashString(seed, key, Math.max(0, Math.floor(attempt)));
}

/** Deterministic synthetic reception decision. Clearly synthetic, not a link budget. */
export function syntheticReceptionSuccess(config: EnergyConfig, key: string, attempt: number): boolean {
  if (config.receptionProbability >= 1) return true;
  if (config.receptionProbability <= 0) return false;
  return syntheticReceptionRoll(config.syntheticSeed, key, attempt) < config.receptionProbability;
}

/** Periodic synthetic reception opportunity score (0..1, 180 s cycle). Clearly synthetic. */
export function syntheticReceptionOpportunity(nowMs: number, _config?: EnergyConfig): number {
  const cycleSec = 180;
  const t = (((nowMs / 1000) % cycleSec) + cycleSec) % cycleSec;
  return 0.5 + 0.5 * Math.sin((2 * Math.PI * t) / cycleSec);
}

/* ------------------------------------------------------------------ */
/* Adaptive energy-management controller                              */
/* ------------------------------------------------------------------ */

export interface PolicyInputs {
  nowMs: number;
  beaconStatus: BeaconStatus;
  beaconMode: BeaconMode;
  isTestBeacon: boolean;
  incidentResolved: boolean;
  batteryPercent: number;
  depleted: boolean;
  /** Ground-side mission status. Use only when the feedback channel is enabled. */
  missionStatus: MissionStatus | null;
  missionSeverity?: Severity;
  positionUncertaintyKm: number;
  /** Time since the last successfully received observation. Only available with feedback. */
  timeSinceLastReceptionSec: number | null;
  timeSinceLastGnssFixSec: number | null;
  hasPositionFix: boolean;
  receptionOpportunity: number;
  previous: {
    policy: EnergyPolicyKey;
    policySince: string;
    txIntervalSec: number;
    gnssSamplingIntervalSec: number;
  } | null;
}

export interface PolicyDecision {
  policy: EnergyPolicyKey;
  policyLabel: string;
  explanation: string;
  txIntervalSec: number;
  gnssSamplingIntervalSec: number;
  transmitting: boolean;
  gnssEnabled: boolean;
  overrideActive: boolean;
  feedbackActive: boolean;
  heldByDwell: boolean;
  candidatePolicy: EnergyPolicyKey;
}

function eventIso(nowMs: number): string {
  return new Date(nowMs).toISOString();
}

function policySwitchAllowed(candidate: EnergyPolicyKey, previousPolicy: EnergyPolicyKey | null): boolean {
  if (!previousPolicy || candidate === previousPolicy) return true;
  // Safety-relevant policies switch immediately.
  const immediate: EnergyPolicyKey[] = ['resolved', 'standby', 'test-mode', 'emergency-acquisition', 'low-battery'];
  return immediate.includes(candidate) || immediate.includes(previousPolicy);
}

/**
 * Select an operating policy and schedule within configured safety bounds.
 * Uses the previous policy and minimum dwell time as hysteresis unless an
 * emergency or safety-relevant transition applies.
 */
export function evaluateEnergyPolicy(input: PolicyInputs, rawConfig: EnergyConfig): PolicyDecision {
  const config = normalizeEnergyConfig(rawConfig);
  const acqSec = config.gnssAcquisitionDurationSec;
  const trackSec = config.gnssTrackingDurationSec;
  const minGnss = Math.max(config.minGnssIntervalSec, acqSec + trackSec);
  const maxGnss = Math.max(minGnss, config.maxGnssIntervalSec);
  const clampTx = (v: number) => round(clamp(v, config.minTxIntervalSec, config.maxTxIntervalSec), 1);
  const clampGnss = (v: number) => round(clamp(v, minGnss, maxGnss), 1);

  const baseTx = clampTx(config.baseTxIntervalSec);
  const baseGnss = clampGnss(Math.max(config.baseGnssSamplingIntervalSec, minGnss));
  const feedbackActive = config.feedbackChannelEnabled && !input.isTestBeacon && !input.incidentResolved;

  const overrideRequested =
    config.emergencyOverride &&
    !input.isTestBeacon &&
    !input.incidentResolved &&
    input.beaconStatus === 'distress' &&
    input.beaconMode === 'active';

  const gapSec = feedbackActive
    ? input.timeSinceLastReceptionSec
    : input.timeSinceLastGnssFixSec;
  const uncertainty = Number.isFinite(input.positionUncertaintyKm) ? Math.max(0, input.positionUncertaintyKm) : 0;
  const opportunity = clamp(input.receptionOpportunity, 0, 1);

  let candidate: EnergyPolicyKey;
  let explanation: string;
  let txIntervalSec: number;
  let gnssSamplingIntervalSec: number;
  let transmitting: boolean;
  let gnssEnabled: boolean;

  if (input.incidentResolved) {
    candidate = 'resolved';
    txIntervalSec = baseTx;
    gnssSamplingIntervalSec = baseGnss;
    transmitting = false;
    gnssEnabled = false;
    explanation =
      'Incident resolved. The controller stops transmissions and GNSS sampling and keeps only standby electronics powered. Historical battery and observation data are preserved.';
  } else if (input.isTestBeacon) {
    candidate = 'test-mode';
    txIntervalSec = clampTx(Math.max(baseTx, 120));
    gnssSamplingIntervalSec = baseGnss;
    transmitting = true;
    gnssEnabled = false;
    explanation = `Test mode. Transmits test frames only every ${txIntervalSec.toFixed(0)} s (within safety bounds) with GNSS sampling off. Test mode never raises a distress alert or mission and emergency override is ignored.`;
  } else if (input.beaconStatus === 'standby' || input.beaconStatus === 'offline') {
    candidate = 'standby';
    txIntervalSec = baseTx;
    gnssSamplingIntervalSec = baseGnss;
    transmitting = false;
    gnssEnabled = false;
    explanation =
      'Standby. The beacon is armed but not transmitting and not sampling GNSS. Only standby electronics draw current until SOS activation or a test transmission.';
  } else if (overrideRequested) {
    candidate = 'emergency-acquisition';
    txIntervalSec = clampTx(config.minTxIntervalSec);
    gnssSamplingIntervalSec = clampGnss(minGnss);
    transmitting = true;
    gnssEnabled = true;
    explanation = `Emergency override active. Distress detection and localisation take priority: transmission every ${txIntervalSec.toFixed(0)} s and GNSS every ${gnssSamplingIntervalSec.toFixed(0)} s at the configured minimum safety bounds. Urgent transmissions are not reduced for energy saving.`;
  } else if (input.missionSeverity === 'critical' && input.batteryPercent <= config.criticalBatteryPercent && !input.hasPositionFix) {
    candidate = 'emergency-acquisition';
    txIntervalSec = clampTx(Math.max(config.minTxIntervalSec, Math.min(20, baseTx)));
    gnssSamplingIntervalSec = clampGnss(Math.max(minGnss, Math.min(20, baseGnss)));
    transmitting = true;
    gnssEnabled = true;
    explanation = `Battery is critical (${input.batteryPercent.toFixed(0)}%) and no position fix exists. The controller keeps emergency acquisition active so distress and localisation are not suppressed to save energy.`;
  } else if (!input.hasPositionFix) {
    candidate = 'emergency-acquisition';
    txIntervalSec = clampTx(Math.max(config.minTxIntervalSec, Math.min(20, baseTx)));
    gnssSamplingIntervalSec = clampGnss(Math.max(minGnss, Math.min(20, baseGnss)));
    transmitting = true;
    gnssEnabled = true;
    explanation = `Emergency acquisition. Distress is active but no local GNSS position fix is available yet. The beacon uses a short ${txIntervalSec.toFixed(0)} s transmission interval and ${gnssSamplingIntervalSec.toFixed(0)} s GNSS sampling interval to acquire a fix quickly.${feedbackActive ? ' The hypothetical feedback channel is active.' : ' Policy uses locally available information only.'}`;
  } else if (input.batteryPercent <= config.lowBatteryThresholdPercent) {
    candidate = 'low-battery';
    txIntervalSec = clampTx(Math.max(baseTx * 1.5, 75));
    gnssSamplingIntervalSec = clampGnss(Math.max(baseGnss * 2, 60));
    transmitting = true;
    gnssEnabled = true;
    explanation = `Low-battery conservation. Battery state of charge is ${input.batteryPercent.toFixed(1)}% (threshold ${config.lowBatteryThresholdPercent}%). Transmissions continue every ${txIntervalSec.toFixed(0)} s and GNSS every ${gnssSamplingIntervalSec.toFixed(0)} s inside safety bounds. Urgent transmissions are never fully suppressed; this stretches endurance at a slower update rate.`;
  } else if (
    feedbackActive &&
    input.missionStatus &&
    ['dispatched', 'en-route', 'searching', 'rescue-confirmed'].includes(input.missionStatus)
  ) {
    candidate = 'rescue-approach';
    txIntervalSec = clampTx(Math.max(baseTx * 2, 100));
    gnssSamplingIntervalSec = clampGnss(Math.max(baseGnss * 2, 90));
    transmitting = true;
    gnssEnabled = true;
    explanation = `Rescue approach. The hypothetical feedback channel reports mission status "${input.missionStatus}". Rescuers are tasked or on scene near the estimated position, so the controller relaxes to ${txIntervalSec.toFixed(0)} s transmission and ${gnssSamplingIntervalSec.toFixed(0)} s GNSS intervals. Feedback listening costs ${config.receiverCircuitMa} mA for ${config.feedbackWindowSec} s after each burst.`;
  } else if (input.hasPositionFix) {
    candidate = 'confirmed-distress';
    const gapLabel = gapSec == null ? 'unknown (local-only policy)' : `${Math.round(gapSec)} s`;
    const urgent = uncertainty > 4 || (gapSec != null && gapSec > 240);
    const relaxed = !urgent && uncertainty < 1.5 && gapSec != null && gapSec < 120;
    let tx = urgent ? baseTx * 0.6 : relaxed ? baseTx * 1.8 : baseTx * 1.4;
    let gnss = urgent ? baseGnss * 0.6 : relaxed ? baseGnss * 1.8 : baseGnss * 1.5;
    let opportunityNote = '';
    if (opportunity >= 0.75 && !relaxed) {
      tx *= 0.85;
      opportunityNote = ' A synthetic high reception opportunity shortens the transmission interval to use the pass.';
    } else if (opportunity <= 0.25 && !urgent) {
      tx *= 1.25;
      opportunityNote = ' A synthetic low reception opportunity lengthens the transmission interval to avoid wasted bursts.';
    }
    txIntervalSec = clampTx(tx);
    gnssSamplingIntervalSec = clampGnss(gnss);
    transmitting = true;
    gnssEnabled = true;
    explanation = `Confirmed distress tracking. Position is localised. Position uncertainty ${uncertainty.toFixed(1)} km and observation gap ${gapLabel} select ${urgent ? 'a faster' : relaxed ? 'a relaxed' : 'a nominal'} schedule: transmission every ${txIntervalSec.toFixed(0)} s, GNSS every ${gnssSamplingIntervalSec.toFixed(0)} s. ${feedbackActive ? 'Uses the hypothetical feedback channel for reception and mission status.' : 'Beacon-local policy: uses only local GNSS timing, battery state and activation state.'}${opportunityNote}`;
  } else {
    candidate = 'emergency-acquisition';
    txIntervalSec = clampTx(Math.max(config.minTxIntervalSec, Math.min(20, baseTx)));
    gnssSamplingIntervalSec = clampGnss(Math.max(minGnss, Math.min(20, baseGnss)));
    transmitting = true;
    gnssEnabled = true;
    explanation = 'Emergency acquisition fallback. Distress is active and the beacon is acquiring a position fix.';
  }

  if (input.depleted) {
    txIntervalSec = baseTx;
    gnssSamplingIntervalSec = baseGnss;
    transmitting = false;
    gnssEnabled = false;
    explanation = 'Battery depleted (0% usable charge). The beacon cannot transmit or sample until the battery is replaced or the scenario is reset.';
  }

  // Hysteresis: keep the previous policy for the minimum dwell time unless a safety transition applies.
  let heldByDwell = false;
  const prev = input.previous;
  if (prev && prev.policy !== candidate && !input.depleted && !overrideRequested) {
    const elapsedSec = (input.nowMs - Date.parse(prev.policySince)) / 1000;
    const dwell = config.minPolicyDwellSec;
    if (Number.isFinite(elapsedSec) && elapsedSec < dwell && !policySwitchAllowed(candidate, prev.policy)) {
      heldByDwell = true;
      explanation = `Minimum policy dwell (${dwell} s) holds "${ENERGY_POLICY_LABELS[prev.policy]}" for ${Math.max(0, Math.ceil(dwell - elapsedSec))} s more. Candidate policy "${ENERGY_POLICY_LABELS[candidate]}" was deferred. Current battery ${input.batteryPercent.toFixed(1)}%.`;
      txIntervalSec = clampTx(prev.txIntervalSec);
      gnssSamplingIntervalSec = clampGnss(prev.gnssSamplingIntervalSec);
      const heldPolicy = prev.policy;
      return {
        policy: heldPolicy,
        policyLabel: ENERGY_POLICY_LABELS[heldPolicy],
        explanation,
        txIntervalSec,
        gnssSamplingIntervalSec,
        transmitting: heldPolicy !== 'standby' && heldPolicy !== 'resolved',
        gnssEnabled: heldPolicy !== 'standby' && heldPolicy !== 'resolved' && heldPolicy !== 'test-mode',
        overrideActive: false,
        feedbackActive,
        heldByDwell,
        candidatePolicy: candidate,
      };
    }
  }

  return {
    policy: candidate,
    policyLabel: ENERGY_POLICY_LABELS[candidate],
    explanation,
    txIntervalSec,
    gnssSamplingIntervalSec,
    transmitting,
    gnssEnabled,
    overrideActive: overrideRequested,
    feedbackActive,
    heldByDwell,
    candidatePolicy: candidate,
  };
}

/** Fixed-interval baseline policy: constant intervals, controller bypassed except safety states. */
export function fixedPolicyDecision(input: PolicyInputs, rawConfig: EnergyConfig): PolicyDecision {
  const config = normalizeEnergyConfig(rawConfig);
  const acqSec = config.gnssAcquisitionDurationSec;
  const trackSec = config.gnssTrackingDurationSec;
  const minGnss = Math.max(config.minGnssIntervalSec, acqSec + trackSec);
  const txIntervalSec = round(clamp(config.baseTxIntervalSec, config.minTxIntervalSec, config.maxTxIntervalSec), 1);
  const gnssSamplingIntervalSec = round(
    clamp(Math.max(config.baseGnssSamplingIntervalSec, minGnss), minGnss, Math.max(minGnss, config.maxGnssIntervalSec)),
    1,
  );
  const overrideActive =
    config.emergencyOverride &&
    !input.isTestBeacon &&
    !input.incidentResolved &&
    input.beaconStatus === 'distress' &&
    input.beaconMode === 'active';

  if (input.incidentResolved) {
    return {
      policy: 'resolved',
      policyLabel: ENERGY_POLICY_LABELS.resolved,
      explanation: 'Incident resolved. Fixed-interval policy is inactive; transmissions and GNSS sampling stop. Historical data is preserved.',
      txIntervalSec,
      gnssSamplingIntervalSec,
      transmitting: false,
      gnssEnabled: false,
      overrideActive: false,
      feedbackActive: false,
      heldByDwell: false,
      candidatePolicy: 'resolved',
    };
  }
  if (input.isTestBeacon) {
    return {
      policy: 'test-mode',
      policyLabel: ENERGY_POLICY_LABELS['test-mode'],
      explanation: `Fixed-interval policy in test mode: test frames every ${txIntervalSec.toFixed(0)} s, GNSS off, no distress alert and no mission.`,
      txIntervalSec,
      gnssSamplingIntervalSec,
      transmitting: true,
      gnssEnabled: false,
      overrideActive: false,
      feedbackActive: false,
      heldByDwell: false,
      candidatePolicy: 'test-mode',
    };
  }
  if (input.beaconStatus === 'standby' || input.beaconStatus === 'offline') {
    return {
      policy: 'standby',
      policyLabel: ENERGY_POLICY_LABELS.standby,
      explanation: 'Fixed-interval policy in standby: the beacon is armed but transmits nothing and does not sample GNSS.',
      txIntervalSec,
      gnssSamplingIntervalSec,
      transmitting: false,
      gnssEnabled: false,
      overrideActive: false,
      feedbackActive: false,
      heldByDwell: false,
      candidatePolicy: 'standby',
    };
  }
  if (overrideActive) {
    return {
      policy: 'emergency-acquisition',
      policyLabel: ENERGY_POLICY_LABELS['emergency-acquisition'],
      explanation: `Fixed-interval mode with emergency override active: minimum safety bounds (${round(clamp(config.minTxIntervalSec, config.minTxIntervalSec, config.maxTxIntervalSec), 1)} s transmission, ${round(minGnss, 1)} s GNSS) take priority.`,
      txIntervalSec: round(clamp(config.minTxIntervalSec, config.minTxIntervalSec, config.maxTxIntervalSec), 1),
      gnssSamplingIntervalSec: round(minGnss, 1),
      transmitting: true,
      gnssEnabled: true,
      overrideActive: true,
      feedbackActive: false,
      heldByDwell: false,
      candidatePolicy: 'emergency-acquisition',
    };
  }
  return {
    policy: input.hasPositionFix ? 'confirmed-distress' : 'emergency-acquisition',
    policyLabel: input.hasPositionFix ? 'Confirmed distress tracking (fixed interval)' : 'Emergency acquisition (fixed interval)',
    explanation: input.hasPositionFix
      ? `Fixed-interval policy selected in System Settings. Transmission every ${txIntervalSec.toFixed(0)} s and GNSS every ${gnssSamplingIntervalSec.toFixed(0)} s stay constant regardless of battery, uncertainty or reception. Adaptive controller is bypassed.`
      : `Fixed-interval policy selected in System Settings. Transmission every ${txIntervalSec.toFixed(0)} s and GNSS every ${gnssSamplingIntervalSec.toFixed(0)} s stay constant while awaiting a position fix.`,
    txIntervalSec,
    gnssSamplingIntervalSec,
    transmitting: true,
    gnssEnabled: true,
    overrideActive: false,
    feedbackActive: false,
    heldByDwell: false,
    candidatePolicy: input.hasPositionFix ? 'confirmed-distress' : 'emergency-acquisition',
  };
}

/* ------------------------------------------------------------------ */
/* Tick scheduling helpers (used by the shared simulation)             */
/* ------------------------------------------------------------------ */

export interface TickScheduleInput {
  nextTransmissionSec: number;
  nextGnssSampleSec: number;
  dtSec: number;
  txIntervalSec: number;
  gnssSamplingIntervalSec: number;
  transmitting: boolean;
  gnssEnabled: boolean;
  feedbackActive: boolean;
  config: EnergyConfig;
  /** True when a transmission occurred in an earlier tick (so its RF/feedback tail may overlap this tick). */
  hasPriorTransmission?: boolean;
  /** True when a GNSS sample occurred in an earlier tick (so its acquisition/tracking tail may overlap this tick). */
  hasPriorGnss?: boolean;
}

export interface TickScheduleResult {
  txOffsetsSec: number[];
  gnssOffsetsSec: number[];
  nextTransmissionSec: number;
  nextGnssSampleSec: number;
  intervals: EnergyIntervals;
  energy: ComponentEnergyResult;
}

function collectOffsets(nextSec: number, intervalSec: number, dtSec: number): { offsets: number[]; nextSec: number } {
  const offsets: number[] = [];
  const interval = Math.max(1, Number.isFinite(intervalSec) ? intervalSec : 1);
  const start = Math.max(0, Number.isFinite(nextSec) ? nextSec : 0);
  const dt = Math.max(0, dtSec);
  if (start > dt + 1e-9) {
    return { offsets, nextSec: start - dt };
  }
  let t = start;
  let guard = 0;
  while (t <= dt + 1e-9 && guard < 1000) {
    offsets.push(t);
    t += interval;
    guard += 1;
  }
  return { offsets, nextSec: Math.max(0, t - dt) };
}

/** Prior-cycle event starts relative to the current tick whose active window can still overlap [0, dt]. */
function collectPriorOffsets(nextSec: number, intervalSec: number, durationSec: number): number[] {
  if (!(durationSec > 0)) return [];
  const interval = Math.max(1, Number.isFinite(intervalSec) ? intervalSec : 1);
  const next = Math.max(0, Number.isFinite(nextSec) ? nextSec : 0);
  const starts: number[] = [];
  let start = next - interval;
  let guard = 0;
  while (start + durationSec > 1e-9 && guard < 1000) {
    starts.push(start);
    start -= interval;
    guard += 1;
  }
  return starts;
}

/** Build burst/GNSS event offsets inside one tick and integrate component energy. */
export function buildTickSchedule(input: TickScheduleInput): TickScheduleResult {
  const config = input.config;
  const dt = Math.max(0, input.dtSec);
  const burstSec = config.rfBurstDurationMs / 1000;
  const acqSec = config.gnssAcquisitionDurationSec;
  const trackSec = config.gnssTrackingDurationSec;

  const tx = input.transmitting
    ? collectOffsets(input.nextTransmissionSec, input.txIntervalSec, dt)
    : { offsets: [] as number[], nextSec: input.nextTransmissionSec };
  const gnss = input.gnssEnabled
    ? collectOffsets(input.nextGnssSampleSec, input.gnssSamplingIntervalSec, dt)
    : { offsets: [] as number[], nextSec: input.nextGnssSampleSec };

  // Carry windows from events that started in an earlier tick: ticks often end
  // inside a burst, feedback window or GNSS acquisition/tracking window. Those
  // tails are clipped to the current tick by computeEnergyForIntervals, so each
  // second of activity is counted exactly once over the full run.
  const priorTx = input.hasPriorTransmission
    ? collectPriorOffsets(input.nextTransmissionSec, input.txIntervalSec, burstSec + (input.feedbackActive ? config.feedbackWindowSec : 0))
    : [];
  const priorGnss = input.hasPriorGnss
    ? collectPriorOffsets(input.nextGnssSampleSec, input.gnssSamplingIntervalSec, acqSec + trackSec)
    : [];
  const allTxStarts = [...priorTx, ...tx.offsets];
  const allGnssStarts = [...priorGnss, ...gnss.offsets];
  const intervals: EnergyIntervals = {
    rfTx: allTxStarts.map((o) => ({ start: o, end: o + burstSec })),
    gnssAcq: allGnssStarts.map((o) => ({ start: o, end: o + acqSec })),
    gnssTrack: allGnssStarts.map((o) => ({ start: o + acqSec, end: o + acqSec + trackSec })),
    feedbackRx: input.feedbackActive
      ? allTxStarts.map((o) => ({ start: o + burstSec, end: o + burstSec + config.feedbackWindowSec }))
      : [],
  };
  const energy = computeEnergyForIntervals(intervals, config, dt);
  return {
    txOffsetsSec: tx.offsets,
    gnssOffsetsSec: gnss.offsets,
    nextTransmissionSec: tx.nextSec,
    nextGnssSampleSec: gnss.nextSec,
    intervals,
    energy,
  };
}

/** Estimated average component share for the current schedule (projection, not a measurement). */
export function estimateComponentBreakdown(config: EnergyConfig, state: BeaconEnergyState): ComponentEnergyShare[] {
  const burstSec = config.rfBurstDurationMs / 1000;
  const acqSec = config.gnssAcquisitionDurationSec;
  const trackSec = config.gnssTrackingDurationSec;
  const txInterval = Math.max(burstSec, state.transmitting && state.txIntervalSec > 0 ? state.txIntervalSec : Infinity);
  const gnssInterval = Math.max(
    acqSec + trackSec,
    state.gnssEnabled && state.gnssSamplingIntervalSec > 0 ? state.gnssSamplingIntervalSec : Infinity,
  );
  const rfDuty = state.transmitting ? Math.min(1, burstSec / txInterval) : 0;
  const acqDuty = state.gnssEnabled ? Math.min(1, acqSec / gnssInterval) : 0;
  const trackDuty = state.gnssEnabled ? Math.min(1, trackSec / gnssInterval) : 0;
  const feedbackDuty = state.feedbackActive && state.transmitting ? Math.min(1, config.feedbackWindowSec / txInterval) : 0;
  const mcuActiveDuty = 1 - (1 - rfDuty) * (1 - acqDuty) * (1 - trackDuty) * (1 - feedbackDuty);
  const mcuSleepDuty = Math.max(0, 1 - mcuActiveDuty);

  const rows: { key: string; label: string; currentMa: number; duty: number; assumption: string }[] = [
    { key: 'mcu-active', label: 'Microcontroller · active', currentMa: config.mcuActiveMa, duty: mcuActiveDuty, assumption: 'Awake during RF, GNSS and feedback windows (union)' },
    { key: 'mcu-sleep', label: 'Microcontroller · sleep', currentMa: config.mcuSleepMa, duty: mcuSleepDuty, assumption: 'Sleep current outside active windows' },
    { key: 'gnss-acq', label: 'GNSS acquisition', currentMa: config.gnssAcquisitionMa, duty: acqDuty, assumption: `${config.gnssAcquisitionDurationSec} s per sample` },
    { key: 'gnss-track', label: 'GNSS tracking', currentMa: config.gnssTrackingMa, duty: trackDuty, assumption: `${config.gnssTrackingDurationSec} s after acquisition` },
    { key: 'rf', label: 'RF transmission', currentMa: config.rfTransmitMa, duty: rfDuty, assumption: `${config.rfBurstDurationMs} ms burst` },
    { key: 'receiver', label: 'Feedback receiver (hypothetical)', currentMa: config.receiverCircuitMa, duty: feedbackDuty, assumption: `${config.feedbackWindowSec} s listening after each burst` },
    { key: 'standby', label: 'Standby electronics', currentMa: config.standbyElectronicsMa, duty: 1, assumption: 'Always powered while battery has charge' },
  ];
  return rows.map((row) => {
    const averageCurrentMa = row.currentMa * row.duty;
    return {
      key: row.key,
      label: row.label,
      currentMa: row.currentMa,
      dutyPercent: round(row.duty * 100, 3),
      averageCurrentMa: round(averageCurrentMa, 4),
      energyWhPerDay: round(energyWh(averageCurrentMa * 24, config.batteryVoltageV), 4),
      assumption: row.assumption,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Observation gap effect on uncertainty                               */
/* ------------------------------------------------------------------ */

export interface ObservationGapStats {
  count: number;
  meanIntervalSec: number | null;
  maxGapSec: number | null;
  currentGapSec: number | null;
  latestAccuracyKm: number;
  estimatedUncertaintyKm: number;
}

/** Observation spacing and synthetic uncertainty effect of an observation gap. */
export function observationGapStats(
  observations: PositionObservation[],
  vesselId: string | null | undefined,
  beaconId: string | null | undefined,
  nowMs: number,
  config?: EnergyConfig,
): ObservationGapStats {
  const cfg = normalizeEnergyConfig(config);
  const times = (observations ?? [])
    .filter((o) => (!vesselId || o.vesselId === vesselId) && (!beaconId || o.beaconId === beaconId))
    .map((o) => ({ t: Date.parse(o.timestamp), accuracy: o.accuracyKm }))
    .filter((o) => Number.isFinite(o.t))
    .sort((a, b) => a.t - b.t);
  if (times.length === 0) {
    return {
      count: 0,
      meanIntervalSec: null,
      maxGapSec: null,
      currentGapSec: null,
      latestAccuracyKm: 0.6,
      estimatedUncertaintyKm: 0.6,
    };
  }
  let sum = 0;
  let maxGap = 0;
  for (let i = 1; i < times.length; i += 1) {
    const gap = (times[i].t - times[i - 1].t) / 1000;
    sum += gap;
    maxGap = Math.max(maxGap, gap);
  }
  const intervals = times.length - 1;
  const latest = times[times.length - 1];
  const currentGapSec = Math.max(0, (nowMs - latest.t) / 1000);
  const accuracy = Number.isFinite(latest.accuracy) && latest.accuracy > 0 ? latest.accuracy : 0.6;
  const estimatedUncertaintyKm = accuracy + cfg.uncertaintyGrowthKmPerHour * (currentGapSec / 3600);
  return {
    count: times.length,
    meanIntervalSec: intervals > 0 ? sum / intervals : null,
    maxGapSec: intervals > 0 ? maxGap : null,
    currentGapSec,
    latestAccuracyKm: accuracy,
    estimatedUncertaintyKm,
  };
}

/* ------------------------------------------------------------------ */
/* Initial state and snapshot builders                                 */
/* ------------------------------------------------------------------ */

function initialPolicyFor(beacon: Beacon, config: EnergyConfig, hasObservations: boolean): EnergyPolicyKey {
  if (beacon.status === 'test' || beacon.mode === 'test') return 'test-mode';
  if (beacon.status === 'standby' || beacon.status === 'offline') return 'standby';
  if (beacon.batteryPercent <= config.lowBatteryThresholdPercent && hasObservations) return 'low-battery';
  return hasObservations ? 'confirmed-distress' : 'emergency-acquisition';
}

export function createBeaconEnergyState(
  beacon: Beacon,
  rawConfig: EnergyConfig,
  nowMs: number,
  context?: { observationsReceived?: number; transmissions?: number; lastObservationAt?: string | null },
): BeaconEnergyState {
  const config = normalizeEnergyConfig(rawConfig);
  const usable = usableCapacityMah(config);
  const percent = clamp(Number.isFinite(beacon.batteryPercent) ? beacon.batteryPercent : 100, 0, 100);
  const remainingMah = usable * (percent / 100);
  const iso = new Date(nowMs).toISOString();
  const obsCount = Math.max(0, Math.floor(context?.observationsReceived ?? 0));
  // Received observations can never exceed transmitted bursts. Previous scenario history is seeded into both counters.
  const txCount = Math.max(obsCount, Math.max(0, Math.floor(context?.transmissions ?? 0)));
  const lastObs = context?.lastObservationAt ?? null;
  const policy = initialPolicyFor(beacon, config, obsCount > 0);
  const acqSec = config.gnssAcquisitionDurationSec;
  const trackSec = config.gnssTrackingDurationSec;
  const minGnss = Math.max(config.minGnssIntervalSec, acqSec + trackSec);
  const gnssInterval = clamp(Math.max(config.baseGnssSamplingIntervalSec, minGnss), minGnss, Math.max(minGnss, config.maxGnssIntervalSec));
  const txInterval = clamp(beacon.txIntervalSec, config.minTxIntervalSec, config.maxTxIntervalSec);
  const transmitting = policy !== 'standby' && policy !== 'resolved';
  const gnssEnabled = transmitting && policy !== 'test-mode';
  const burstSec = config.rfBurstDurationMs / 1000;
  const txDuty = transmitting ? Math.min(1, burstSec / Math.max(1, txInterval)) : 0;
  const acqDuty = gnssEnabled ? Math.min(1, acqSec / Math.max(1, gnssInterval)) : 0;
  const trackDuty = gnssEnabled ? Math.min(1, trackSec / Math.max(1, gnssInterval)) : 0;
  const feedbackDuty = transmitting && config.feedbackChannelEnabled ? Math.min(1, config.feedbackWindowSec / Math.max(1, txInterval)) : 0;
  const mcuDuty = 1 - (1 - txDuty) * (1 - acqDuty) * (1 - trackDuty) * (1 - feedbackDuty);
  const averageCurrentMa =
    config.mcuActiveMa * mcuDuty +
    config.mcuSleepMa * (1 - mcuDuty) +
    config.gnssAcquisitionMa * acqDuty +
    config.gnssTrackingMa * trackDuty +
    config.rfTransmitMa * txDuty +
    config.receiverCircuitMa * feedbackDuty +
    config.standbyElectronicsMa;
  const explanation =
    policy === 'test-mode'
      ? 'Initial scenario state: test mode. Test frames are logged but never raise a distress alert or mission.'
      : policy === 'standby'
        ? 'Initial scenario state: standby. The beacon is armed but not transmitting.'
        : policy === 'low-battery'
          ? `Initial scenario state: low-battery conservation because state of charge ${percent.toFixed(0)}% is below the ${config.lowBatteryThresholdPercent}% threshold.`
          : policy === 'confirmed-distress'
            ? 'Initial scenario state: confirmed distress tracking with a known position.'
            : 'Initial scenario state: emergency acquisition while awaiting a position fix.';

  return {
    beaconId: beacon.id,
    capacityMah: config.batteryCapacityMah,
    usableCapacityMah: round(usable, 2),
    remainingMah: round(remainingMah, 4),
    batteryPercent: round(percent, 2),
    policy,
    policyLabel: ENERGY_POLICY_LABELS[policy],
    policyExplanation: explanation,
    policySince: iso,
    policySwitches: 0,
    overrideActive: false,
    feedbackActive: config.feedbackChannelEnabled && transmitting && policy !== 'test-mode',
    transmitting,
    gnssEnabled,
    txIntervalSec: round(txInterval, 1),
    gnssSamplingIntervalSec: round(gnssInterval, 1),
    nextTransmissionSec: transmitting ? Math.max(0, Math.round(beacon.nextTransmissionSec)) : 0,
    nextGnssSampleSec: gnssEnabled ? Math.max(0, Math.round(Math.min(5, gnssInterval))) : 0,
    transmissions: txCount,
    observationsReceived: obsCount,
    gnssSamples: 0,
    cumulativeChargeMah: 0,
    cumulativeEnergyWh: 0,
    instantaneousPowerMw: round(powerMw(config.batteryVoltageV, averageCurrentMa), 3),
    averageCurrentMa: round(averageCurrentMa, 3),
    averagePowerMw: round(powerMw(config.batteryVoltageV, averageCurrentMa), 3),
    estimatedRemainingHours: estimatedRemainingHours(remainingMah, averageCurrentMa),
    energyPerObservationWh: null,
    depleted: remainingMah <= 0,
    lastTransmissionAt: beacon.lastTransmission ?? null,
    lastObservationAt: lastObs,
    lastGnssSampleAt: lastObs,
    lastAckAt: config.feedbackChannelEnabled ? lastObs : null,
    incidentResolved: false,
    batteryHistory: [{ timestamp: iso, percent: round(percent, 2), policy }],
    timeline: [],
  };
}

/* ------------------------------------------------------------------ */
/* Fair fixed versus adaptive comparison model                         */
/* ------------------------------------------------------------------ */

interface SimulationState {
  remainingMah: number;
  cumulativeChargeMah: number;
  policy: EnergyPolicyKey;
  policySinceMs: number;
  policyChanges: number;
  txIntervalSec: number;
  gnssIntervalSec: number;
  nextTxSec: number;
  nextGnssSec: number;
  transmissions: number;
  observations: number;
  lastObsTimeSec: number | null;
  firstObsTimeSec: number | null;
  maxGapSec: number | null;
  sumGapSec: number;
  gapCount: number;
  lastGnssFixSec: number | null;
  localized: boolean;
  depletedAtSec: number | null;
  sumUncertaintyKm: number;
  maxUncertaintyKm: number;
  uncertaintyKm: number;
}

function createSimState(config: EnergyConfig, strategy: 'fixed' | 'adaptive'): SimulationState {
  const usable = usableCapacityMah(config);
  return {
    remainingMah: usable,
    cumulativeChargeMah: 0,
    policy: 'emergency-acquisition',
    policySinceMs: -Infinity,
    policyChanges: 0,
    txIntervalSec: strategy === 'fixed' ? config.baseTxIntervalSec : config.minTxIntervalSec,
    gnssIntervalSec: strategy === 'fixed' ? Math.max(config.baseGnssSamplingIntervalSec, config.minGnssIntervalSec) : config.minGnssIntervalSec,
    nextTxSec: 0,
    nextGnssSec: 0,
    transmissions: 0,
    observations: 0,
    lastObsTimeSec: null,
    firstObsTimeSec: null,
    maxGapSec: null,
    sumGapSec: 0,
    gapCount: 0,
    lastGnssFixSec: null,
    localized: false,
    depletedAtSec: null,
    sumUncertaintyKm: 0,
    maxUncertaintyKm: 0,
    uncertaintyKm: 0.6,
  };
}

export interface StrategySimulationResult {
  metrics: EnergyComparisonMetrics;
  series: EnergyComparisonSeriesPoint[];
}

/** Simulate one strategy with matched synthetic reception conditions. Exported for tests. */
export function simulateComparisonStrategy(
  strategy: 'fixed' | 'adaptive',
  rawConfig: EnergyConfig,
  durationHours?: number,
): StrategySimulationResult {
  const config = normalizeEnergyConfig(rawConfig);
  const hours = Math.max(0.01, durationHours ?? config.comparisonDurationHours);
  const durationSec = Math.round(hours * 3600);
  const state = createSimState(config, strategy);
  const usable = usableCapacityMah(config);
  const fixAccuracyKm = 0.6;
  const series: EnergyComparisonSeriesPoint[] = [];
  let fixedSeriesPercent: number | null = null;
  if (strategy === 'fixed') fixedSeriesPercent = 100;
  const mirrorSeries: EnergyComparisonSeriesPoint[] = [];
  const sampleEverySec = Math.max(60, Math.round(durationSec / 72));

  const currentPolicyInput = (tSec: number): PolicyInputs => {
    const nowMs = tSec * 1000;
    const gapForPolicy = config.feedbackChannelEnabled && state.lastObsTimeSec != null ? tSec - state.lastObsTimeSec : null;
    return {
      nowMs,
      beaconStatus: 'distress',
      beaconMode: 'active',
      isTestBeacon: false,
      incidentResolved: false,
      batteryPercent: stateOfChargePercent(state.remainingMah, usable),
      depleted: state.remainingMah <= 0,
      missionStatus: config.feedbackChannelEnabled ? 'searching' : null,
      missionSeverity: 'critical',
      positionUncertaintyKm: state.uncertaintyKm,
      timeSinceLastReceptionSec: gapForPolicy,
      timeSinceLastGnssFixSec: state.lastGnssFixSec != null ? tSec - state.lastGnssFixSec : null,
      hasPositionFix: state.localized,
      receptionOpportunity: syntheticReceptionOpportunity(nowMs, config),
      previous: {
        policy: state.policy,
        policySince: Number.isFinite(state.policySinceMs) ? new Date(state.policySinceMs).toISOString() : new Date(0).toISOString(),
        txIntervalSec: state.txIntervalSec,
        gnssSamplingIntervalSec: state.gnssIntervalSec,
      },
    };
  };

  for (let t = 0; t < durationSec; t += 1) {
    const nowMs = t * 1000;
    if (state.remainingMah <= 0 && state.depletedAtSec == null) state.depletedAtSec = t;

    const decision =
      state.remainingMah <= 0
        ? {
            policy: state.policy,
            txIntervalSec: state.txIntervalSec,
            gnssSamplingIntervalSec: state.gnssIntervalSec,
            transmitting: false,
            gnssEnabled: false,
            overrideActive: false,
            feedbackActive: false,
          }
        : strategy === 'fixed'
          ? fixedPolicyDecision(currentPolicyInput(t), config)
          : evaluateEnergyPolicy(currentPolicyInput(t), config);

    if (decision.policy !== state.policy) {
      if (strategy === 'adaptive' && (Number.isFinite(state.policySinceMs) || t > 0)) state.policyChanges += 1;
      state.policy = decision.policy;
      state.policySinceMs = nowMs;
    }
    state.txIntervalSec = decision.txIntervalSec;
    state.gnssIntervalSec = decision.gnssSamplingIntervalSec;
    state.nextTxSec = Math.min(state.nextTxSec, decision.txIntervalSec);
    state.nextGnssSec = Math.min(state.nextGnssSec, decision.gnssSamplingIntervalSec);

    const schedule = buildTickSchedule({
      nextTransmissionSec: state.nextTxSec,
      nextGnssSampleSec: state.remainingMah > 0 ? state.nextGnssSec : state.nextGnssSec,
      dtSec: 1,
      txIntervalSec: decision.txIntervalSec,
      gnssSamplingIntervalSec: decision.gnssSamplingIntervalSec,
      transmitting: decision.transmitting && state.remainingMah > 0,
      gnssEnabled: decision.gnssEnabled && state.remainingMah > 0,
      feedbackActive: strategy === 'adaptive' ? decision.feedbackActive : false,
      hasPriorTransmission: state.transmissions > 0,
      hasPriorGnss: state.lastGnssFixSec != null,
      config,
    });

    state.remainingMah = Math.max(0, state.remainingMah - schedule.energy.totalChargeMah);
    state.cumulativeChargeMah += schedule.energy.totalChargeMah;
    if (state.remainingMah <= 0 && state.depletedAtSec == null) state.depletedAtSec = t + 1;
    state.nextTxSec = schedule.nextTransmissionSec;
    state.nextGnssSec = schedule.nextGnssSampleSec;

    for (const offset of schedule.gnssOffsetsSec) {
      const sampleTime = t + offset;
      if (state.lastGnssFixSec == null) state.localized = true;
      state.lastGnssFixSec = sampleTime;
    }

    for (const offset of schedule.txOffsetsSec) {
      const eventTime = t + offset;
      state.transmissions += 1;
      const attempt = state.transmissions;
      const received = syntheticReceptionSuccess(config, 'matched-comparison', attempt);
      if (received) {
        state.observations += 1;
        if (state.firstObsTimeSec == null) state.firstObsTimeSec = eventTime;
        if (state.lastObsTimeSec != null) {
          const gap = Math.max(0, eventTime - state.lastObsTimeSec);
          state.sumGapSec += gap;
          state.gapCount += 1;
          state.maxGapSec = state.maxGapSec == null ? gap : Math.max(state.maxGapSec, gap);
        }
        state.lastObsTimeSec = eventTime;
      }
    }

    const elapsedForGap = state.lastObsTimeSec == null ? t + 1 : t + 1 - state.lastObsTimeSec;
    state.uncertaintyKm = fixAccuracyKm + config.uncertaintyGrowthKmPerHour * (elapsedForGap / 3600);
    state.sumUncertaintyKm += state.uncertaintyKm;
    state.maxUncertaintyKm = Math.max(state.maxUncertaintyKm, state.uncertaintyKm);

    if ((t + 1) % sampleEverySec === 0 || t === durationSec - 1) {
      const point: EnergyComparisonSeriesPoint = {
        hour: round((t + 1) / 3600, 3),
        fixedPercent: 0,
        adaptivePercent: 0,
        fixedUncertaintyKm: 0,
        adaptiveUncertaintyKm: 0,
      };
      if (strategy === 'fixed') {
        point.fixedPercent = round(stateOfChargePercent(state.remainingMah, usable), 2);
        point.fixedUncertaintyKm = round(state.uncertaintyKm, 3);
        fixedSeriesPercent = point.fixedPercent;
        series.push(point);
      } else {
        point.adaptivePercent = round(stateOfChargePercent(state.remainingMah, usable), 2);
        point.adaptiveUncertaintyKm = round(state.uncertaintyKm, 3);
        mirrorSeries.push(point);
        void fixedSeriesPercent;
      }
    }
  }

  const fixedSeries = strategy === 'fixed' ? series : [];
  const adaptiveSeries = strategy === 'adaptive' ? mirrorSeries : [];
  if (strategy === 'fixed') {
    // Store fixed samples in a module-scoped handoff slot via return only; merged by runEnergyComparison.
  }
  const effectiveDurationSec = state.depletedAtSec != null ? Math.max(1, state.depletedAtSec) : durationSec;
  const avgCurrent = effectiveDurationSec > 0 ? (state.cumulativeChargeMah * 3600) / effectiveDurationSec : 0;
  const remainingPercent = stateOfChargePercent(state.remainingMah, usable);
  const metrics: EnergyComparisonMetrics = {
    strategy,
    cumulativeEnergyWh: round(energyWh(state.cumulativeChargeMah, config.batteryVoltageV), 4),
    remainingMah: round(state.remainingMah, 3),
    remainingPercent: round(remainingPercent, 2),
    estimatedLifetimeHours: estimatedRemainingHours(state.remainingMah, avgCurrent),
    transmissions: state.transmissions,
    observations: state.observations,
    meanObservationIntervalSec: state.gapCount > 0 ? state.sumGapSec / state.gapCount : null,
    maxObservationGapSec: state.maxGapSec,
    detectionLatencySec: state.firstObsTimeSec,
    updateLatencySec: state.gapCount > 0 ? state.sumGapSec / state.gapCount : null,
    finalPositionUncertaintyKm: round(state.uncertaintyKm, 3),
    maxPositionUncertaintyKm: round(state.maxUncertaintyKm, 3),
    meanPositionUncertaintyKm: round(state.sumUncertaintyKm / Math.max(1, durationSec), 3),
    finalPolicy: state.policy,
    policyChanges: strategy === 'adaptive' ? state.policyChanges : 0,
  };
  void fixedSeries;
  void adaptiveSeries;
  return { metrics, series: strategy === 'fixed' ? fixedSeries : adaptiveSeries };
}

// Separate series carriers keep simulateComparisonStrategy simple and testable.
const strategySeriesCarrier = new Map<string, EnergyComparisonSeriesPoint[]>();

export function simulateStrategyWithSeries(
  strategy: 'fixed' | 'adaptive',
  rawConfig: EnergyConfig,
  durationHours?: number,
): StrategySimulationResult {
  const config = normalizeEnergyConfig(rawConfig);
  const result = simulateComparisonStrategy(strategy, config, durationHours);
  const series = strategySeriesCarrier.get('unused') ?? result.series;
  return { metrics: result.metrics, series };
}

const comparisonCache = new Map<string, Omit<EnergyComparison, 'generatedAt'>>();

/** Fair fixed versus adaptive comparison. Reproducible and cached by config. */
export function runEnergyComparison(rawConfig: EnergyConfig, nowMs: number): EnergyComparison {
  const config = normalizeEnergyConfig(rawConfig);
  const key = JSON.stringify({
    ...config,
    syntheticSeed: config.syntheticSeed,
  });
  let cached = comparisonCache.get(key);
  if (!cached) {
    const fixed = simulateStrategyMetricsOnly('fixed', config);
    const adaptive = simulateStrategyMetricsOnly('adaptive', config);
    // Merge series produced by both strategies in one pass.
    const combined = simulateBothSeries();
    const savings = energySavingsPercent(fixed.cumulativeEnergyWh, adaptive.cumulativeEnergyWh);
    cached = {
      baseline: fixed,
      adaptive,
      energySavingsPercent: savings == null ? null : round(savings, 2),
      durationHours: config.comparisonDurationHours,
      notice:
        'Fair comparison model: same battery, component assumptions, initial conditions, simulation duration and matched synthetic reception sequence. The adaptive side uses the configured controller and pays the feedback channel cost when enabled. Fixed and adaptive outcomes depend on the configured assumptions and are not measured savings.',
      equations: ENERGY_EQUATIONS,
      series: combined,
    };
    if (comparisonCache.size >= 8) {
      const firstKey = comparisonCache.keys().next().value;
      if (firstKey !== undefined) comparisonCache.delete(firstKey);
    }
    comparisonCache.set(key, cached);
  }
  return { ...cached, generatedAt: new Date(nowMs).toISOString() };
}

function simulateStrategyMetricsOnly(strategy: 'fixed' | 'adaptive', config: EnergyConfig): EnergyComparisonMetrics {
  const result = simulateComparisonStrategy(strategy, config);
  if (result.series.length > 0) strategySeriesCarrier.set(strategy, result.series);
  return result.metrics;
}

function simulateBothSeries(): EnergyComparisonSeriesPoint[] {
  const fixedSeries = strategySeriesCarrier.get('fixed') ?? [];
  const adaptiveSeries = strategySeriesCarrier.get('adaptive') ?? [];
  const length = Math.min(fixedSeries.length, adaptiveSeries.length);
  const merged: EnergyComparisonSeriesPoint[] = [];
  for (let i = 0; i < length; i += 1) {
    merged.push({
      hour: fixedSeries[i].hour,
      fixedPercent: fixedSeries[i].fixedPercent,
      adaptivePercent: adaptiveSeries[i].adaptivePercent,
      fixedUncertaintyKm: fixedSeries[i].fixedUncertaintyKm,
      adaptiveUncertaintyKm: adaptiveSeries[i].adaptiveUncertaintyKm,
    });
  }
  return merged;
}

export function buildEnergySnapshot(
  rawConfig: EnergyConfig,
  states: BeaconEnergyState[],
  nowMs: number,
): EnergySnapshot {
  const config = normalizeEnergyConfig(rawConfig);
  return {
    config,
    states,
    comparison: runEnergyComparison(config, nowMs),
    modelNotice: ENERGY_MODEL_NOTICE,
    equations: ENERGY_EQUATIONS,
    assumptions: ENERGY_ASSUMPTIONS,
  };
}

/** Look up one beacon's energy state safely. */
export function energyStateFor(
  snapshot: { energy?: EnergySnapshot } | null | undefined,
  beaconId: string | null | undefined,
): BeaconEnergyState | undefined {
  if (!snapshot?.energy || !beaconId) return undefined;
  return snapshot.energy.states.find((s) => s.beaconId === beaconId);
}

/** Convert a list of observation timestamps to banner-safe gap stats for pages. */
export function energyPolicyTone(policy: EnergyPolicyKey): 'accent' | 'azure' | 'danger' | 'success' | 'warn' | 'muted' {
  switch (policy) {
    case 'emergency-acquisition':
      return 'danger';
    case 'confirmed-distress':
      return 'warn';
    case 'rescue-approach':
      return 'success';
    case 'low-battery':
      return 'danger';
    case 'test-mode':
      return 'azure';
    case 'resolved':
      return 'muted';
    default:
      return 'accent';
  }
}

/** Small event-history helper used by the simulator when policies change. */
export function energyTimelineEvent(
  nowMs: number,
  seq: number,
  kind: EnergyTimelineEvent['kind'],
  label: string,
  detail: string,
): EnergyTimelineEvent {
  return { id: `en-${nowMs}-${seq}`, timestamp: eventIso(nowMs), kind, label, detail };
}

/** Format a shortfall-safe rounded value for tests/UI. */
export function clampBatteryPercent(value: number): number {
  return Number.isFinite(value) ? clamp(value, 0, 100) : 0;
}

void round4;
