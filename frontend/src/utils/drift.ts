import type { DriftInputs, DriftPoint, DriftPrediction, EnvironmentalConditions, GeoPoint } from '../types';
import { KM_PER_DEG_LAT, compassLabel, kmPerDegLon, normalizeDeg, offsetPoint, toRad } from './geo';

/**
 * Synthetic leeway drift model and transparent uncertainty model.
 * All environmental inputs and outputs are SIMULATED. This is not a certified SAR model.
 */

/** Forecast horizons used across the app (hours from the latest observation). */
export const FORECAST_HOURS = [0, 1, 3, 6, 12, 24];

/* ------------------------------------------------------------------ */
/* Transparent synthetic uncertainty model                             */
/* ------------------------------------------------------------------ */

/** Fallback accuracy (km) when no measured fix accuracy is available. */
export const DEFAULT_INITIAL_UNCERTAINTY_KM = 0.5;
/** Forecast error as a fraction of the drift distance along the drift direction. */
export const FORECAST_ALONG_TRACK_FRACTION = 0.15;
/** Baseline forecast error growth from unknown currents and model error (km per hour). */
export const FORECAST_BASE_ERROR_KM_PER_H = 0.25;
/** Ellipse elongation factor: semi-major = r * sqrt(E), semi-minor = r / sqrt(E). */
export const ELLIPSE_ELONGATION = 1.35;

/** Legacy arrays kept for compatibility. Phase 2 calculates uncertainty per forecast. */
export const DEFAULT_UNCERTAINTY_KM = [0.5, 1.3, 2.4, 4.1, 7.8, 15.1];
export const DEFAULT_CONFIDENCE = [96, 91, 84, 75, 60, 40];

export interface DriftModelConfig {
  vesselId: string;
  beaconId: string;
  generatedAt: string;
  model: string;
  modelVersion: string;
  origin: GeoPoint;
  hours: number[];
  assumptions: string[];
  /** Accuracy (km) of the latest position fix used as the forecast origin. */
  initialUncertaintyKm?: number;
  /** Number of valid position observations used for the origin estimate. */
  observationCount?: number;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;
const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** Clamp and normalise drift inputs so vector math stays valid. */
export function normalizeDriftInputs(inputs: DriftInputs): DriftInputs {
  return {
    currentSpeedKnots: clamp(Number.isFinite(inputs.currentSpeedKnots) ? inputs.currentSpeedKnots : 0, 0, 20),
    currentToDirectionDeg: normalizeDeg(Number.isFinite(inputs.currentToDirectionDeg) ? inputs.currentToDirectionDeg : 0),
    windSpeedKnots: clamp(Number.isFinite(inputs.windSpeedKnots) ? inputs.windSpeedKnots : 0, 0, 150),
    windToDirectionDeg: normalizeDeg(Number.isFinite(inputs.windToDirectionDeg) ? inputs.windToDirectionDeg : 0),
    leewayPercent: clamp(Number.isFinite(inputs.leewayPercent) ? inputs.leewayPercent : 0, 0, 20),
  };
}

/** Build default drift inputs from the simulated environment. */
export function environmentDriftInputs(environment: EnvironmentalConditions, leewayPercent = 3.5): DriftInputs {
  return {
    currentSpeedKnots: environment.current.speedKnots,
    currentToDirectionDeg: environment.current.toDirectionDeg,
    windSpeedKnots: environment.wind.speedKnots,
    windToDirectionDeg: normalizeDeg(environment.wind.fromDirectionDeg + 180),
    leewayPercent,
  };
}

/** Ellipse dimensions for a forecast point, with fallbacks for legacy snapshot data. */
export function ellipseAxesKm(point: {
  uncertaintyKm: number;
  semiMajorKm?: number;
  semiMinorKm?: number;
  areaKm2?: number;
}): { radiusKm: number; semiMajorKm: number; semiMinorKm: number; areaKm2: number } {
  const radiusKm = Math.max(0, point.uncertaintyKm ?? 0);
  const semiMajorKm = point.semiMajorKm ?? radiusKm * Math.sqrt(ELLIPSE_ELONGATION);
  const semiMinorKm = point.semiMinorKm ?? radiusKm / Math.sqrt(ELLIPSE_ELONGATION);
  const areaKm2 = point.areaKm2 ?? Math.PI * radiusKm * radiusKm;
  return { radiusKm, semiMajorKm, semiMinorKm, areaKm2 };
}

/** Closed ring of geographic points for an uncertainty ellipse rotated along the drift heading. */
export function ellipseRingKm(
  center: GeoPoint,
  headingDeg: number,
  semiMajorKm: number,
  semiMinorKm: number,
  steps = 48,
): GeoPoint[] {
  const headingRad = toRad(headingDeg);
  const latScale = KM_PER_DEG_LAT;
  const lonScale = kmPerDegLon(center.lat);
  const ring: GeoPoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * Math.PI * 2;
    const along = semiMajorKm * Math.cos(theta);
    const cross = semiMinorKm * Math.sin(theta);
    const east = along * Math.sin(headingRad) + cross * Math.cos(headingRad);
    const north = along * Math.cos(headingRad) - cross * Math.sin(headingRad);
    ring.push({
      lat: round4(center.lat + north / latScale),
      lon: round4(center.lon + east / lonScale),
    });
  }
  return ring;
}

/**
 * Simple leeway drift model (synthetic):
 *   drift vector = ocean current vector + leeway fraction * wind vector
 * Current direction is "toward". Wind direction is "toward" (caller converts from meteorological "from").
 * Observed vessel velocity is NOT added here, so environmental drift is not counted twice.
 */
export function computeDriftPrediction(config: DriftModelConfig, rawInputs: DriftInputs, baseTime: Date): DriftPrediction {
  const inputs = normalizeDriftInputs(rawInputs);
  const currentRad = toRad(inputs.currentToDirectionDeg);
  const windRad = toRad(inputs.windToDirectionDeg);
  const leewayKnots = (inputs.windSpeedKnots * inputs.leewayPercent) / 100;

  // East / north components in knots (unit conversion: 1 kn = 1.852 km/h).
  const eastKnots = inputs.currentSpeedKnots * Math.sin(currentRad) + leewayKnots * Math.sin(windRad);
  const northKnots = inputs.currentSpeedKnots * Math.cos(currentRad) + leewayKnots * Math.cos(windRad);

  const totalDriftKnots = Math.hypot(eastKnots, northKnots);
  const heading = totalDriftKnots > 1e-9 ? (Math.atan2(eastKnots, northKnots) * 180) / Math.PI : 0;
  const normHeading = (heading + 360) % 360;

  const origin: GeoPoint = { lat: round4(config.origin.lat), lon: round4(config.origin.lon) };
  const obsCount = Math.max(1, Math.round(config.observationCount ?? 1));
  const observationFactor = clamp(1 / Math.sqrt(obsCount), 0.55, 1);
  const initialRadius = Math.max(0, config.initialUncertaintyKm ?? DEFAULT_INITIAL_UNCERTAINTY_KM) * observationFactor;

  const points: DriftPoint[] = config.hours.map((hours) => {
    const distanceKm = totalDriftKnots * 1.852 * hours;
    const position = hours === 0 ? origin : offsetPoint(origin, normHeading, distanceKm);

    // Forecast uncertainty grows with horizon and with drift distance.
    const alongTrackErrorKm = distanceKm * FORECAST_ALONG_TRACK_FRACTION;
    const timeErrorKm = FORECAST_BASE_ERROR_KM_PER_H * hours;
    const forecastErrorKm = Math.hypot(alongTrackErrorKm, timeErrorKm);
    const radiusKm = Math.hypot(initialRadius, forecastErrorKm);

    const semiMajorKm = radiusKm * Math.sqrt(ELLIPSE_ELONGATION);
    const semiMinorKm = radiusKm / Math.sqrt(ELLIPSE_ELONGATION);
    const areaKm2 = Math.PI * radiusKm * radiusKm;
    // Relative synthetic score only. This is NOT a statistical confidence level.
    const relativeScore = Math.round(clamp(100 * Math.exp(-radiusKm / 20) * (0.9 + 0.1 * observationFactor), 5, 98));

    return {
      hours,
      eta: new Date(baseTime.getTime() + hours * 3600_000).toISOString(),
      position: { lat: round4(position.lat), lon: round4(position.lon) },
      uncertaintyKm: round2(radiusKm),
      semiMajorKm: round2(semiMajorKm),
      semiMinorKm: round2(semiMinorKm),
      areaKm2: round1(areaKm2),
      speedKnots: round1(totalDriftKnots),
      headingDeg: Math.round(normHeading),
      confidencePercent: relativeScore,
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
    driftHeadingDeg: Math.round(normHeading),
    inputs,
    observationCount: obsCount,
    initialUncertaintyKm: round2(initialRadius),
    points,
    assumptions: config.assumptions,
  };
}

export function driftSummary(inputs: DriftInputs, baseTime: Date): { speedKnots: number; headingDeg: number; label: string } {
  const norm = normalizeDriftInputs(inputs);
  const currentRad = toRad(norm.currentToDirectionDeg);
  const windRad = toRad(norm.windToDirectionDeg);
  const leewayKnots = (norm.windSpeedKnots * norm.leewayPercent) / 100;
  const east = norm.currentSpeedKnots * Math.sin(currentRad) + leewayKnots * Math.sin(windRad);
  const north = norm.currentSpeedKnots * Math.cos(currentRad) + leewayKnots * Math.cos(windRad);
  const total = Math.hypot(east, north);
  const heading = total > 1e-9 ? (Math.atan2(east, north) * 180) / Math.PI : 0;
  const deg = (heading + 360) % 360;
  void baseTime;
  return { speedKnots: round1(total), headingDeg: Math.round(deg), label: compassLabel(deg) };
}
