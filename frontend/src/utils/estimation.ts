import type { PositionObservation, VelocityEstimate } from '../types';
import { KM_PER_DEG_LAT, kmPerDegLon } from './geo';

/**
 * Position-observation helpers (simulated data).
 * A "measured" position is a GNSS fix decoded from a beacon burst.
 * An "estimated" position is derived from observations or the drift model.
 * A "predicted" position is a future forecast point.
 */

const round1 = (v: number) => Math.round(v * 10) / 10;
const round5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** Observations for one vessel and beacon, newest first. */
export function observationsFor(
  observations: PositionObservation[] | undefined,
  vesselId: string | null | undefined,
  beaconId?: string | null,
): PositionObservation[] {
  if (!observations || !vesselId) return [];
  return observations
    .filter((o) => o.vesselId === vesselId && (!beaconId || o.beaconId === beaconId))
    .slice()
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

export function latestObservation(
  observations: PositionObservation[] | undefined,
  vesselId: string | null | undefined,
  beaconId?: string | null,
): PositionObservation | null {
  return observationsFor(observations, vesselId, beaconId)[0] ?? null;
}

/**
 * Least-squares velocity estimate in a local flat projection.
 * Needs at least two distinct observations. Returns basis 'insufficient' otherwise.
 * This is an estimate from simulated fixes, not a certified navigation solution.
 */
export function estimateVelocityFromObservations(observations: PositionObservation[]): VelocityEstimate {
  const sorted = observations
    .filter((o) => Number.isFinite(o.lat) && Number.isFinite(o.lon) && Number.isFinite(new Date(o.timestamp).getTime()))
    .slice()
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  // Remove duplicate timestamps (keep the later entry) to avoid zero-time pairs.
  const unique: PositionObservation[] = [];
  for (const o of sorted) {
    const prev = unique[unique.length - 1];
    if (prev && new Date(o.timestamp).getTime() === new Date(prev.timestamp).getTime()) {
      unique[unique.length - 1] = o;
    } else {
      unique.push(o);
    }
  }

  if (unique.length < 2) {
    return {
      speedKnots: 0,
      headingDeg: 0,
      observationCount: unique.length,
      spanSeconds: 0,
      fromTimestamp: unique[0]?.timestamp ?? null,
      toTimestamp: unique[unique.length - 1]?.timestamp ?? null,
      basis: 'insufficient',
    };
  }

  // Use the most recent 6 fixes for the regression.
  const used = unique.slice(-6);
  const t0 = new Date(used[0].timestamp).getTime();
  const ts = used.map((o) => (new Date(o.timestamp).getTime() - t0) / 1000); // seconds
  const spanSeconds = ts[ts.length - 1];
  if (spanSeconds <= 0) {
    return {
      speedKnots: 0,
      headingDeg: 0,
      observationCount: used.length,
      spanSeconds: 0,
      fromTimestamp: used[0].timestamp,
      toTimestamp: used[used.length - 1].timestamp,
      basis: 'insufficient',
    };
  }

  const meanLat = used.reduce((sum, o) => sum + o.lat, 0) / used.length;
  const lonScale = kmPerDegLon(meanLat);
  // Convert lat/lon degrees to local east/north kilometres.
  const eastKm = used.map((o) => o.lon * lonScale);
  const northKm = used.map((o) => o.lat * KM_PER_DEG_LAT);

  const meanT = ts.reduce((sum, t) => sum + t, 0) / ts.length;
  const meanE = eastKm.reduce((sum, v) => sum + v, 0) / eastKm.length;
  const meanN = northKm.reduce((sum, v) => sum + v, 0) / northKm.length;

  let denom = 0;
  let numE = 0;
  let numN = 0;
  for (let i = 0; i < used.length; i += 1) {
    const dt = ts[i] - meanT;
    denom += dt * dt;
    numE += dt * (eastKm[i] - meanE);
    numN += dt * (northKm[i] - meanN);
  }
  if (denom <= 0) {
    return {
      speedKnots: 0,
      headingDeg: 0,
      observationCount: used.length,
      spanSeconds,
      fromTimestamp: used[0].timestamp,
      toTimestamp: used[used.length - 1].timestamp,
      basis: 'insufficient',
    };
  }

  const eastKmPerSec = numE / denom;
  const northKmPerSec = numN / denom;
  const kmPerHour = Math.hypot(eastKmPerSec, northKmPerSec) * 3600;
  const speedKnots = kmPerHour / 1.852;
  const heading = kmPerHour > 1e-9 ? (Math.atan2(eastKmPerSec, northKmPerSec) * 180) / Math.PI : 0;

  return {
    speedKnots: round1(speedKnots),
    headingDeg: Math.round((heading + 360) % 360),
    observationCount: used.length,
    spanSeconds: Math.round(spanSeconds),
    fromTimestamp: used[0].timestamp,
    toTimestamp: used[used.length - 1].timestamp,
    basis: 'observations',
  };
}

/**
 * Check whether a new observation is a plausible successor of the previous one.
 * Rejects duplicates by time and jumps faster than `maxSpeedKnots`.
 */
export function isPlausibleNextObservation(
  previous: PositionObservation | null | undefined,
  next: { lat: number; lon: number; timestamp: string },
  maxSpeedKnots = 15,
): { ok: boolean; reason?: 'duplicate' | 'jump' } {
  if (!Number.isFinite(next.lat) || !Number.isFinite(next.lon)) return { ok: false, reason: 'jump' };
  if (!previous) return { ok: true };
  const prevTime = new Date(previous.timestamp).getTime();
  const nextTime = new Date(next.timestamp).getTime();
  const dtHours = (nextTime - prevTime) / 3600_000;
  if (!Number.isFinite(dtHours) || dtHours <= 0.0002) return { ok: false, reason: 'duplicate' };
  const latKm = (next.lat - previous.lat) * KM_PER_DEG_LAT;
  const lonKm = (next.lon - previous.lon) * kmPerDegLon((next.lat + previous.lat) / 2);
  const distance = Math.hypot(latKm, lonKm);
  // Allow a small fixed margin (1 km) for fix noise and rounding.
  const maxKm = maxSpeedKnots * 1.852 * dtHours + 1;
  if (distance > maxKm) return { ok: false, reason: 'jump' };
  return { ok: true };
}

export function roundObservationPosition(point: { lat: number; lon: number }): { lat: number; lon: number } {
  return { lat: round5(point.lat), lon: round5(point.lon) };
}
