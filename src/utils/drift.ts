import type { DriftInputs, DriftPoint, DriftPrediction, GeoPoint } from '../types';
import { compassLabel, toRad } from './geo';
import { offsetPoint } from './geo';

/** Forecast horizons used across the app (hours from the observation time). */
export const FORECAST_HOURS = [0, 1, 3, 6, 12, 18, 24];

/** Default uncertainty radius (km) per horizon for a good-quality GNSS-encoded beacon. */
export const DEFAULT_UNCERTAINTY_KM = [0.4, 1.4, 2.6, 4.2, 7.5, 10.4, 13.8];
export const DEFAULT_CONFIDENCE = [96, 92, 86, 80, 71, 63, 55];

export interface DriftModelConfig {
  vesselId: string;
  beaconId: string;
  generatedAt: string;
  model: string;
  modelVersion: string;
  origin: GeoPoint;
  hours: number[];
  uncertaintyKm: number[];
  confidencePercent: number[];
  assumptions: string[];
}

/**
 * Simple leeway drift model (synthetic):
 *   drift vector = ocean current + leeway * wind vector
 * Leeway is a percentage of wind speed. This is an estimate for the UI demo,
 * not a certified search-and-rescue drift model.
 */
export function computeDriftPrediction(config: DriftModelConfig, inputs: DriftInputs, baseTime: Date): DriftPrediction {
  const currentRad = toRad(inputs.currentToDirectionDeg);
  const windRad = toRad(inputs.windToDirectionDeg);
  const leewayKnots = (inputs.windSpeedKnots * inputs.leewayPercent) / 100;

  const eastKnots = inputs.currentSpeedKnots * Math.sin(currentRad) + leewayKnots * Math.sin(windRad);
  const northKnots = inputs.currentSpeedKnots * Math.cos(currentRad) + leewayKnots * Math.cos(windRad);

  const totalDriftKnots = Math.hypot(eastKnots, northKnots);
  const driftHeadingDeg = (Math.atan2(eastKnots, northKnots) * 180) / Math.PI;
  const heading = (driftHeadingDeg + 360) % 360;

  const points: DriftPoint[] = config.hours.map((hours, i) => {
    const distanceKm = totalDriftKnots * 1.852 * hours;
    const position = hours === 0 ? config.origin : offsetPoint(config.origin, heading, distanceKm);
    const jitter = i === 0 ? 0 : ((i % 2 === 0 ? 1 : -1) * Math.min(2, hours * 0.08));
    return {
      hours,
      eta: new Date(baseTime.getTime() + hours * 3600_000).toISOString(),
      position: { lat: round4(position.lat), lon: round4(position.lon) },
      uncertaintyKm: config.uncertaintyKm[i] ?? Math.max(0.5, hours * 0.6),
      speedKnots: round1(totalDriftKnots),
      headingDeg: Math.round(heading + jitter),
      confidencePercent: config.confidencePercent[i] ?? 50,
    };
  });

  return {
    vesselId: config.vesselId,
    beaconId: config.beaconId,
    generatedAt: config.generatedAt,
    model: config.model,
    modelVersion: config.modelVersion,
    leewayPercent: inputs.leewayPercent,
    leewayDriftKnots: round1(leewayKnots),
    totalDriftKnots: round1(totalDriftKnots),
    driftHeadingDeg: Math.round(heading),
    points,
    assumptions: config.assumptions,
  };
}

export function driftSummary(inputs: DriftInputs, baseTime: Date): { speedKnots: number; headingDeg: number; label: string } {
  const currentRad = toRad(inputs.currentToDirectionDeg);
  const windRad = toRad(inputs.windToDirectionDeg);
  const leewayKnots = (inputs.windSpeedKnots * inputs.leewayPercent) / 100;
  const east = inputs.currentSpeedKnots * Math.sin(currentRad) + leewayKnots * Math.sin(windRad);
  const north = inputs.currentSpeedKnots * Math.cos(currentRad) + leewayKnots * Math.cos(windRad);
  const heading = (Math.atan2(east, north) * 180) / Math.PI;
  const norm = (heading + 360) % 360;
  void baseTime;
  return { speedKnots: round1(Math.hypot(east, north)), headingDeg: Math.round(norm), label: compassLabel(norm) };
}

const round4 = (v: number) => Math.round(v * 10000) / 10000;
const round1 = (v: number) => Math.round(v * 10) / 10;
