import type { BatteryHourSample, PowerAnalytics, PowerHourSample, PowerModeComparison } from '../types';
import { DEFAULT_ENERGY_CONFIG } from './energy';

/**
 * Legacy summary power model for a simulated 406 MHz emergency beacon.
 * Phase 4 uses the configurable component power model in `utils/energy.ts`.
 * Every number here is an ESTIMATE from configurable simulation assumptions.
 * No real battery or transmitter measurements are used.
 */
const P = DEFAULT_ENERGY_CONFIG;
export const POWER_MODEL = {
  capacityMah: P.batteryCapacityMah,
  nominalVoltageV: P.batteryVoltageV,
  chemistry: 'Configurable battery assumption (synthetic model)',
  peakCurrentMa: P.rfTransmitMa,
  txPeakPowerW: (P.batteryVoltageV * P.rfTransmitMa) / 1000,
  sleepCurrentMa: P.standbyElectronicsMa,
  burstDurationMs: P.rfBurstDurationMs,
};

export const MEASUREMENT_NOTICE =
  'All power values are estimates from a configurable synthetic power model using simulation assumptions. No actual hardware measurements are available: the payload is a ground-based simulation replica. See Power Analytics for the component-level Phase 4 model.';

/** Average current draw for a given burst interval while the beacon is in active mode. */
export function averageCurrentMa(txIntervalSec: number, burstDurationMs = POWER_MODEL.burstDurationMs): number {
  const duty = Math.min(1, burstDurationMs / 1000 / txIntervalSec);
  return POWER_MODEL.peakCurrentMa * duty + POWER_MODEL.sleepCurrentMa * (1 - duty);
}

export function buildPowerAnalytics(
  beaconId: string,
  batteryPercent: number,
  txIntervalSec: number,
  burstDurationMs: number = POWER_MODEL.burstDurationMs,
  capacityMah: number = POWER_MODEL.capacityMah,
): PowerAnalytics {
  const peak = POWER_MODEL.peakCurrentMa;
  const sleep = POWER_MODEL.sleepCurrentMa;
  const battery = Math.max(0, Math.min(100, batteryPercent));

  const activeSec = burstDurationMs / 1000;
  const interval = Math.max(5, txIntervalSec);
  const dutyCyclePercent = (activeSec / interval) * 100;
  const avgCurrentMa = peak * (activeSec / interval) + sleep * (1 - activeSec / interval);

  const lifeAtFull = capacityMah / avgCurrentMa;
  const remainingHours = lifeAtFull * (battery / 100);

  const modes: { key: PowerModeComparison['key']; mode: string; intervalSec: number | null; note: string }[] = [
    { key: 'standard', mode: 'Standard distress', intervalSec: 50, note: 'COSPAS-SARSAT-style nominal rate' },
    { key: 'extended', mode: 'Extended interval', intervalSec: 120, note: 'Lower duty cycle, slower alert refresh' },
    { key: 'power-save', mode: 'Power-save', intervalSec: 300, note: 'Maximum endurance, 5-minute refresh' },
    { key: 'continuous', mode: 'Continuous TX (no sleep)', intervalSec: null, note: 'Not recommended: rapid battery drain' },
  ];

  const modeComparison: PowerModeComparison[] = modes.map((m) => {
    const avg = m.intervalSec === null ? peak : averageCurrentMa(m.intervalSec, burstDurationMs);
    const duty = m.intervalSec === null ? 100 : (activeSec / m.intervalSec) * 100;
    return {
      key: m.key,
      mode: m.mode,
      txIntervalSec: m.intervalSec,
      dutyCyclePercent: round2(duty),
      avgCurrentMa: round2(avg),
      estimatedLifeHours: Math.round(capacityMah / avg),
      note: m.note,
    };
  });

  const avgOf = (key: PowerModeComparison['key']) => modeComparison.find((m) => m.key === key)?.avgCurrentMa ?? avgCurrentMa;

  const hourlySeries: PowerHourSample[] = [];
  for (let h = 0; h <= 24; h += 2) {
    hourlySeries.push({
      hour: h,
      standardMah: round1(avgOf('standard') * h),
      extendedMah: round1(avgOf('extended') * h),
      powerSaveMah: round1(avgOf('power-save') * h),
    });
  }

  const batterySeries: BatteryHourSample[] = [];
  const drainPerHour = (avgCurrentMa / capacityMah) * 100;
  for (let h = 0; h <= 168; h += 6) {
    batterySeries.push({ hour: h, percent: Math.max(0, round1(battery - drainPerHour * h)) });
  }

  return {
    beaconId,
    batteryPercent: round1(battery),
    capacityMah,
    nominalVoltageV: POWER_MODEL.nominalVoltageV,
    chemistry: POWER_MODEL.chemistry,
    estimatedRemainingHours: Math.round(remainingHours),
    estimatedLifeAtFullHours: Math.round(lifeAtFull),
    averageCurrentMa: round2(avgCurrentMa),
    peakCurrentMa: peak,
    txPeakPowerW: POWER_MODEL.txPeakPowerW,
    txIntervalSec: interval,
    burstDurationMs,
    activeModeSec: round2(activeSec),
    sleepModeSec: round2(Math.max(0, interval - activeSec)),
    dutyCyclePercent: round2(dutyCyclePercent),
    energyUsedMah: Math.round(capacityMah * (1 - battery / 100)),
    sourceLabel: 'Estimated · synthetic power model (not a hardware measurement)',
    measurementNotice: MEASUREMENT_NOTICE,
    hourlySeries,
    batterySeries,
    modeComparison,
  };
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;
