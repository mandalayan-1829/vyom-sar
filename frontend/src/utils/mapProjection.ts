import type { GeoPoint } from '../types';
import { KM_PER_DEG_LAT, kmPerDegLon } from './geo';

/** Geographic window used by the 2D tactical map (Bay of Bengal, off Odisha). */
export const REGION = {
  lonMin: 85.4,
  lonMax: 89.8,
  latMin: 18.9,
  latMax: 22.3,
} as const;

export const MAP_WIDTH = 880;
export const MAP_HEIGHT = 616;

export function project(lon: number, lat: number): { x: number; y: number } {
  const x = ((lon - REGION.lonMin) / (REGION.lonMax - REGION.lonMin)) * MAP_WIDTH;
  const y = ((REGION.latMax - lat) / (REGION.latMax - REGION.latMin)) * MAP_HEIGHT;
  return { x, y };
}

export function unproject(x: number, y: number): GeoPoint {
  const lon = REGION.lonMin + (x / MAP_WIDTH) * (REGION.lonMax - REGION.lonMin);
  const lat = REGION.latMax - (y / MAP_HEIGHT) * (REGION.latMax - REGION.latMin);
  return { lat, lon };
}

/** Pixels per kilometre at a given latitude for the projected map. */
export function pxPerKm(lat: number): { x: number; y: number } {
  const pxPerDegX = MAP_WIDTH / (REGION.lonMax - REGION.lonMin);
  const pxPerDegY = MAP_HEIGHT / (REGION.latMax - REGION.latMin);
  return { x: pxPerDegX / kmPerDegLon(lat), y: pxPerDegY / KM_PER_DEG_LAT };
}

/** Simplified reference coastline (lon, lat), south → north. Not for navigation. */
export const COASTLINE: [number, number][] = [
  [85.4, 19.28],
  [85.62, 19.52],
  [85.86, 19.76],
  [86.08, 19.95],
  [86.3, 20.12],
  [86.61, 20.3],
  [86.74, 20.55],
  [86.84, 20.78],
  [86.93, 21.05],
  [87.02, 21.3],
  [87.06, 21.46],
  [87.28, 21.55],
  [87.5, 21.62],
  [87.78, 21.6],
  [88.08, 21.66],
  [88.32, 21.62],
  [88.55, 21.7],
  [88.78, 21.78],
  [89.02, 21.9],
  [89.3, 21.98],
  [89.55, 22.12],
  [89.8, 22.25],
];

/** Land polygon: top edge → down the coast → back up the left edge. */
export const LAND_POLYGON: [number, number][] = [
  [REGION.lonMin, REGION.latMax],
  [REGION.lonMax, REGION.latMax],
  ...[...COASTLINE].reverse(),
];

export interface PlaceLabel {
  name: string;
  kind: 'port' | 'town' | 'island' | 'country' | 'sea';
  lon: number;
  lat: number;
}

export const PLACE_LABELS: PlaceLabel[] = [
  { name: 'INDIA', kind: 'country', lon: 86.3, lat: 21.12 },
  { name: 'BANGLADESH', kind: 'country', lon: 89.28, lat: 22.16 },
  { name: 'BAY OF BENGAL', kind: 'sea', lon: 88.35, lat: 20.05 },
  { name: 'Paradip', kind: 'port', lon: 86.62, lat: 20.31 },
  { name: 'Digha', kind: 'town', lon: 87.5, lat: 21.62 },
  { name: 'Sagar Island', kind: 'island', lon: 88.08, lat: 21.66 },
  { name: 'Balasore', kind: 'town', lon: 86.93, lat: 21.5 },
];

/** Graticule values every 0.5° inside the region. */
export function graticuleLines(): { lons: number[]; lats: number[] } {
  const lons: number[] = [];
  const lats: number[] = [];
  for (let lon = Math.ceil(REGION.lonMin * 2) / 2; lon <= REGION.lonMax; lon += 0.5) lons.push(lon);
  for (let lat = Math.ceil(REGION.latMin * 2) / 2; lat <= REGION.latMax; lat += 0.5) lats.push(lat);
  return { lons, lats };
}
