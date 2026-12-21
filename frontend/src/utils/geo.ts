import type { GeoPoint } from '../types';

export const KM_PER_DEG_LAT = 110.574;
export const NM_PER_KM = 0.539957;
export const KM_PER_NM = 1.852;

export const toRad = (deg: number) => (deg * Math.PI) / 180;
export const toDeg = (rad: number) => (rad * 180) / Math.PI;

export function kmPerDegLon(lat: number): number {
  return 111.32 * Math.cos(toRad(lat));
}

/** Great-circle distance in kilometres (haversine). */
export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing from a to b, degrees clockwise from true north. */
export function bearingDeg(a: GeoPoint, b: GeoPoint): number {
  const y = Math.sin(toRad(b.lon - a.lon)) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lon - a.lon));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Move a point by a distance along a bearing. Flat-earth approximation, fine at this scale. */
export function offsetPoint(origin: GeoPoint, bearing: number, distanceKm: number): GeoPoint {
  const dLat = (distanceKm * Math.cos(toRad(bearing))) / KM_PER_DEG_LAT;
  const dLon = (distanceKm * Math.sin(toRad(bearing))) / kmPerDegLon(origin.lat);
  return { lat: origin.lat + dLat, lon: origin.lon + dLon };
}

const COMPASS_16 = [
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW',
];

export function compassLabel(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  return COMPASS_16[Math.round(norm / 22.5) % 16];
}

export function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}
