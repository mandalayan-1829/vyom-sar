import type {
  DriftPrediction,
  GeoPoint,
  MissionSummary,
  MissionTimelineEntry,
  RescueAsset,
  RescueMission,
  SarSnapshot,
} from '../types';
import { distanceKm } from './geo';
import { ellipseAxesKm } from './drift';
import { observationsFor } from './estimation';

/**
 * Rescue asset recommendation and mission lifecycle helpers.
 * All distances use haversine. All ETAs are approximate simulation estimates,
 * not navigational route planning. All assets are simulated.
 */

export interface InterceptionEstimate {
  /** Great-circle distance from the asset to the predicted search region centre (km). */
  distanceKm: number;
  /** Approximate travel time (minutes) at the asset speed. */
  etaMinutes: number;
  /** Predicted point to aim for at the ETA. */
  interceptionPoint: GeoPoint;
  /** Search-region radius at the ETA (km). */
  searchRadiusKm: number;
  /** True when the asset has a positive speed and the forecast has points. */
  valid: boolean;
}

export interface AssetRecommendation extends InterceptionEstimate {
  asset: RescueAsset;
  /** Human-readable reason for the ranking and eligibility. */
  reason: string;
  /** Operational range check result. */
  withinRange: boolean;
  /** Approximate arrival timestamp (ISO). */
  etaAt: string;
}

/** Linear interpolation of the forecast position and uncertainty radius at a given hour. */
export function predictedRegionAt(
  prediction: DriftPrediction | undefined,
  hours: number,
  fallback: GeoPoint,
): { position: GeoPoint; radiusKm: number } {
  if (!prediction || prediction.points.length === 0) {
    return { position: fallback, radiusKm: 0 };
  }
  const points = prediction.points.slice().sort((a, b) => a.hours - b.hours);
  if (hours <= points[0].hours) {
    return { position: points[0].position, radiusKm: points[0].uncertaintyKm };
  }
  const last = points[points.length - 1];
  if (hours >= last.hours) {
    return { position: last.position, radiusKm: last.uncertaintyKm };
  }
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (hours >= a.hours && hours <= b.hours) {
      const f = (hours - a.hours) / (b.hours - a.hours);
      return {
        position: {
          lat: a.position.lat + (b.position.lat - a.position.lat) * f,
          lon: a.position.lon + (b.position.lon - a.position.lon) * f,
        },
        radiusKm: a.uncertaintyKm + (b.uncertaintyKm - a.uncertaintyKm) * f,
      };
    }
  }
  return { position: last.position, radiusKm: last.uncertaintyKm };
}

/**
 * Estimate interception: aim at the predicted search-region centre at the asset's
 * approximate arrival time instead of only the current vessel position.
 * Iterates three times because the ETA depends on the target point and vice versa.
 */
export function estimateInterception(
  prediction: DriftPrediction | undefined,
  fallback: GeoPoint,
  asset: Pick<RescueAsset, 'position' | 'speedKnots'>,
): InterceptionEstimate {
  if (!prediction || asset.speedKnots <= 0) {
    return {
      distanceKm: distanceKm(asset.position, fallback),
      etaMinutes: 0,
      interceptionPoint: fallback,
      searchRadiusKm: 0,
      valid: false,
    };
  }
  let hours = 0;
  let target = fallback;
  for (let i = 0; i < 3; i += 1) {
    const region = predictedRegionAt(prediction, hours, fallback);
    target = region.position;
    const distance = distanceKm(asset.position, target);
    hours = distance / (asset.speedKnots * 1.852);
  }
  const finalRegion = predictedRegionAt(prediction, hours, fallback);
  const finalDistance = distanceKm(asset.position, finalRegion.position);
  return {
    distanceKm: finalDistance,
    etaMinutes: (finalDistance / (asset.speedKnots * 1.852)) * 60,
    interceptionPoint: finalRegion.position,
    searchRadiusKm: finalRegion.radiusKm,
    valid: true,
  };
}

const ASSET_SUITABILITY: Record<string, string> = {
  'patrol-vessel': 'long-range surface search and command',
  helicopter: 'fast aerial search and rescue',
  'assistance-vessel': 'close-in surface assistance',
  aircraft: 'wide-area aerial search',
  ship: 'surface search and command',
  'fishing-vessel': 'local surface assistance',
};

export function assetSuitabilityLabel(asset: Pick<RescueAsset, 'type'>): string {
  return ASSET_SUITABILITY[asset.type] ?? 'general rescue support';
}

/**
 * Rank eligible rescue assets for one mission.
 * Rules: asset must be operational and available (not assigned to any mission),
 * and the distance to the predicted search region must fit within its operational range.
 * Ranking is transparent: shortest approximate ETA first, then distance.
 */
export function recommendAssets(snapshot: SarSnapshot, mission: RescueMission, now: Date = new Date()): AssetRecommendation[] {
  const vessel = snapshot.vessels.find((v) => v.id === mission.vesselId);
  if (!vessel) return [];
  const prediction = snapshot.driftPredictions.find((p) => p.vesselId === mission.vesselId);
  const fallback: GeoPoint = { lat: vessel.lastKnownPosition.lat, lon: vessel.lastKnownPosition.lon };
  const ranked: AssetRecommendation[] = [];

  for (const asset of snapshot.rescueAssets ?? []) {
    if (asset.serviceStatus !== 'operational') continue;
    if (asset.availability !== 'available' || asset.status !== 'available') continue;
    if (asset.assignedMissionId) continue;
    const estimate = estimateInterception(prediction, fallback, asset);
    if (!estimate.valid) continue;
    const withinRange = estimate.distanceKm <= asset.maxRangeKm;
    if (!withinRange) continue;
    const suitability = assetSuitabilityLabel(asset);
    const reason = `Available · ${asset.type.replace('-', ' ')} suitable for ${suitability} · ${estimate.distanceKm.toFixed(1)} km to predicted search region · approx. ETA ${Math.round(estimate.etaMinutes)} min at ${asset.speedKnots} kn · within ${asset.maxRangeKm} km range`;
    ranked.push({
      ...estimate,
      asset,
      reason,
      withinRange,
      etaAt: new Date(now.getTime() + estimate.etaMinutes * 60_000).toISOString(),
    });
  }

  ranked.sort((a, b) => {
    if (a.etaMinutes !== b.etaMinutes) return a.etaMinutes - b.etaMinutes;
    if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
    return a.asset.name.localeCompare(b.asset.name);
  });
  return ranked;
}

/** Valid lifecycle transitions. Automatic transitions are applied by the simulator tick. */
export const MISSION_TRANSITIONS: Record<string, string[]> = {
  'awaiting-assignment': ['asset-assigned'],
  'asset-assigned': ['awaiting-assignment', 'dispatched'],
  dispatched: ['awaiting-assignment', 'asset-assigned', 'en-route', 'searching', 'rescue-confirmed'],
  'en-route': ['awaiting-assignment', 'asset-assigned', 'dispatched', 'searching', 'rescue-confirmed'],
  searching: ['awaiting-assignment', 'asset-assigned', 'dispatched', 'rescue-confirmed'],
  'rescue-confirmed': ['resolved'],
  resolved: [],
};

export function canTransitionMission(from: string, to: string): boolean {
  return (MISSION_TRANSITIONS[from] ?? []).includes(to);
}

export function isMissionClosed(status: string): boolean {
  return status === 'resolved' || status === 'complete';
}

export function isMissionActive(status: string): boolean {
  return !isMissionClosed(status);
}

/** Build the final mission summary from preserved history. */
export function buildMissionSummary(
  snapshot: SarSnapshot,
  mission: RescueMission,
  resolvedAt: string,
): MissionSummary {
  const vessel = snapshot.vessels.find((v) => v.id === mission.vesselId);
  const signal = snapshot.distressSignals.find((s) => s.id === mission.signalId);
  const beaconId = signal?.beaconId ?? snapshot.beacons.find((b) => b.vesselId === mission.vesselId)?.id ?? '';
  const obs = observationsFor(snapshot.observations, mission.vesselId, beaconId);
  const latest = obs[0];
  const prediction = snapshot.driftPredictions.find((p) => p.vesselId === mission.vesselId);
  const sixHour = prediction?.points.find((p) => p.hours === 6);
  const axes = sixHour ? ellipseAxesKm(sixHour) : null;
  const finalPosition: GeoPoint = latest
    ? { lat: latest.lat, lon: latest.lon }
    : vessel
      ? { lat: vessel.lastKnownPosition.lat, lon: vessel.lastKnownPosition.lon }
      : { lat: 0, lon: 0 };
  const assigned = mission.assets;
  const started = new Date(signal?.receivedAt ?? mission.openedAt).getTime();
  const ended = new Date(resolvedAt).getTime();
  return {
    missionId: mission.id,
    missionCode: mission.code,
    vesselId: mission.vesselId,
    vesselName: vessel?.name ?? mission.vesselId,
    beaconId,
    signalId: mission.signalId,
    detectedAt: signal?.receivedAt ?? mission.openedAt,
    confirmedAt: mission.confirmedAt ?? null,
    assignedAt: mission.assignedAt ?? null,
    dispatchedAt: mission.dispatchedAt ?? null,
    rescueConfirmedAt: mission.rescueConfirmedAt ?? null,
    resolvedAt,
    totalDurationSeconds: Math.max(0, Math.round((ended - started) / 1000)),
    assignedAssetIds: assigned.map((a) => a.id),
    assignedAssetNames: assigned.map((a) => a.name),
    finalKnownPosition: finalPosition,
    observationCount: obs.length,
    finalSearchAreaRadiusKm: sixHour?.uncertaintyKm ?? mission.searchAreaRadiusKm,
    finalSearchAreaSemiMajorKm: axes?.semiMajorKm ?? mission.searchAreaRadiusKm * 1.16,
    finalSearchAreaSemiMinorKm: axes?.semiMinorKm ?? mission.searchAreaRadiusKm / 1.16,
    finalSearchAreaKm2: axes?.areaKm2 ?? Math.PI * mission.searchAreaRadiusKm ** 2,
    finalSearchAreaAt: sixHour?.eta ?? null,
    generatedAt: resolvedAt,
    notice:
      'Simulated exercise data. All assets, positions, timestamps, ETAs and search areas are synthetic model outputs, not real rescue operations.',
  };
}

/** CSV export for the mission summary. */
export function summaryToCsv(summary: MissionSummary): string {
  const escape = (value: string | number | null) => {
    const text = value === null ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows: [string, string | number | null][] = [
    ['missionId', summary.missionId],
    ['missionCode', summary.missionCode],
    ['vesselId', summary.vesselId],
    ['vesselName', summary.vesselName],
    ['beaconId', summary.beaconId],
    ['signalId', summary.signalId],
    ['detectedAt', summary.detectedAt],
    ['confirmedAt', summary.confirmedAt],
    ['assignedAt', summary.assignedAt],
    ['dispatchedAt', summary.dispatchedAt],
    ['rescueConfirmedAt', summary.rescueConfirmedAt],
    ['resolvedAt', summary.resolvedAt],
    ['totalDurationSeconds', summary.totalDurationSeconds],
    ['assignedAssetIds', summary.assignedAssetIds.join('; ')],
    ['assignedAssetNames', summary.assignedAssetNames.join('; ')],
    ['finalKnownLat', summary.finalKnownPosition.lat],
    ['finalKnownLon', summary.finalKnownPosition.lon],
    ['observationCount', summary.observationCount],
    ['finalSearchAreaRadiusKm', summary.finalSearchAreaRadiusKm],
    ['finalSearchAreaSemiMajorKm', summary.finalSearchAreaSemiMajorKm],
    ['finalSearchAreaSemiMinorKm', summary.finalSearchAreaSemiMinorKm],
    ['finalSearchAreaKm2', summary.finalSearchAreaKm2],
    ['finalSearchAreaAt', summary.finalSearchAreaAt],
    ['generatedAt', summary.generatedAt],
    ['notice', summary.notice],
  ];
  return ['field,value', ...rows.map(([field, value]) => `${escape(field)},${escape(value)}`)].join('\n');
}

export function missionTimelineEntry(
  now: Date,
  seq: number,
  title: string,
  detail: string,
  severity: MissionTimelineEntry['severity'],
): MissionTimelineEntry {
  return {
    id: `tl-${now.getTime()}-${seq}`,
    timestamp: now.toISOString(),
    title,
    detail,
    severity,
  };
}
