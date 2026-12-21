import { useMemo, useState, type MouseEvent } from 'react';
import type {
  DriftPoint,
  DriftPrediction,
  EnvironmentalConditions,
  GeoPoint,
  MapLayerVisibility,
  MissionAsset,
  PositionObservation,
  RescueAsset,
  Vessel,
} from '../../types';
import { cn } from '../../utils/cn';
import { ellipseAxesKm } from '../../utils/drift';
import { compassLabel, normalizeDeg } from '../../utils/geo';
import { formatLatLon, formatNumber, utcHourMinute } from '../../utils/format';
import {
  COASTLINE,
  graticuleLines,
  LAND_POLYGON,
  MAP_HEIGHT,
  MAP_WIDTH,
  PLACE_LABELS,
  project,
  pxPerKm,
  REGION,
  unproject,
} from '../../utils/mapProjection';
import { ToggleChip } from '../ui/Controls';

interface MissionMapProps {
  vessels: Vessel[];
  predictions: DriftPrediction[];
  environment: EnvironmentalConditions;
  /** Vessel shown with the full drift forecast, uncertainty circles and readout. */
  focusVesselId?: string;
  assets?: MissionAsset[];
  /** Full simulated rescue asset fleet. When given, replaces `assets` on the map. */
  rescueAssets?: RescueAsset[];
  /** Decoded position observations (measured fixes), newest first or unsorted. */
  observations?: PositionObservation[];
  selectedHour: number | null;
  onSelectHour?: (hours: number) => void;
  initialLayers?: Partial<MapLayerVisibility>;
  showLayerControls?: boolean;
  className?: string;
}

const DEFAULT_LAYERS: MapLayerVisibility = {
  uncertainty: true,
  driftTrack: true,
  vectors: true,
  graticule: true,
  labels: true,
  assets: true,
  observations: true,
};

const LAYER_OPTIONS: { key: keyof MapLayerVisibility; label: string }[] = [
  { key: 'observations', label: 'Observations' },
  { key: 'driftTrack', label: 'Forecast track' },
  { key: 'uncertainty', label: 'Search area' },
  { key: 'vectors', label: 'Wind / current' },
  { key: 'assets', label: 'Rescue assets' },
  { key: 'graticule', label: 'Graticule' },
  { key: 'labels', label: 'Place labels' },
];

const landPath = `M ${LAND_POLYGON.map(([lon, lat]) => {
  const p = project(lon, lat);
  return `${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
}).join(' L ')} Z`;

const coastPath = `M ${COASTLINE.map(([lon, lat]) => {
  const p = project(lon, lat);
  return `${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
}).join(' L ')}`;

const GRATICULE = graticuleLines();

const LABEL_HALO = {
  paintOrder: 'stroke' as const,
  stroke: '#081120',
  strokeWidth: 3.2,
  strokeLinejoin: 'round' as const,
};

/** Label placement for clustered mission assets so text does not overlap. */
const ASSET_LABEL_POS: Record<string, { dx: number; dy: number; subDy: number; anchor: 'start' | 'middle' | 'end' }> = {
  'asset-samudra-prahari': { dx: -11, dy: -2, subDy: 11, anchor: 'end' },
  'asset-dornier-228': { dx: 0, dy: -24, subDy: 12, anchor: 'middle' },
  'asset-jaladhi': { dx: 0, dy: 30, subDy: 12, anchor: 'middle' },
};

function assetLabelPos(asset: MissionAsset): { dx: number; dy: number; subDy: number; anchor: 'start' | 'middle' | 'end' } {
  const custom = ASSET_LABEL_POS[asset.id];
  if (custom) return custom;
  if (asset.type === 'aircraft' || asset.type === 'helicopter') return { dx: 0, dy: -24, subDy: 12, anchor: 'middle' };
  if (asset.type === 'ship') return { dx: -11, dy: -2, subDy: 11, anchor: 'end' };
  return { dx: 0, dy: 30, subDy: 12, anchor: 'middle' };
}

/** Interactive 2D tactical map of the Bay of Bengal scenario (synthetic reference chart). */
export function MissionMap({
  vessels,
  predictions,
  environment,
  focusVesselId,
  assets = [],
  rescueAssets = [],
  observations = [],
  selectedHour,
  onSelectHour,
  initialLayers,
  showLayerControls = true,
  className,
}: MissionMapProps) {
  const [layers, setLayers] = useState<MapLayerVisibility>({ ...DEFAULT_LAYERS, ...initialLayers });
  const [cursor, setCursor] = useState<GeoPoint | null>(null);

  const toggleLayer = (key: keyof MapLayerVisibility) => setLayers((prev) => ({ ...prev, [key]: !prev[key] }));

  const primaryVessel = vessels.find((v) => v.id === 'vessel-sagarkanya') ?? vessels[0];
  const focusVessel = vessels.find((v) => v.id === focusVesselId) ?? primaryVessel;
  const focusPrediction = predictions.find((p) => p.vesselId === focusVessel?.id) ?? predictions[0];
  const otherPredictions = predictions.filter((p) => p.vesselId !== focusPrediction?.vesselId && p.vesselId !== focusVessel?.id);

  const forecast = useMemo(() => (focusPrediction ? focusPrediction.points.filter((p) => p.hours > 0) : []), [focusPrediction]);
  const selectedPoint: DriftPoint | undefined =
    forecast.find((p) => p.hours === selectedHour) ?? forecast[forecast.length - 1];

  const vesselPos: GeoPoint | null = focusVessel
    ? { lat: focusVessel.lastKnownPosition.lat, lon: focusVessel.lastKnownPosition.lon }
    : null;
  const vesselPx = vesselPos ? project(vesselPos.lon, vesselPos.lat) : null;

  const focusObservations = useMemo(
    () =>
      observations
        .filter((o) => o.vesselId === focusVessel?.id)
        .slice()
        .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()),
    [observations, focusVessel?.id],
  );
  const latestFix = focusObservations[focusObservations.length - 1];

  const kmScale = pxPerKm(20.2);
  const scaleBarKm = 50;
  const scaleBarPx = Math.round(kmScale.x * scaleBarKm);

  const handleMove = (event: MouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = ((event.clientX - rect.left) / rect.width) * MAP_WIDTH;
    const y = ((event.clientY - rect.top) / rect.height) * MAP_HEIGHT;
    setCursor(unproject(x, y));
  };

  const vectorOriginWind = project(87.2, 19.28);
  const vectorOriginCurrent = project(88.6, 19.28);

  return (
    <div className={cn('min-w-0', className)}>
      {showLayerControls && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Map layers">
          <span className="overline mr-1 hidden text-[10px] sm:inline">Layers</span>
          {LAYER_OPTIONS.map((opt) => (
            <ToggleChip key={opt.key} active={layers[opt.key]} onClick={() => toggleLayer(opt.key)}>
              {opt.label}
            </ToggleChip>
          ))}
        </div>
      )}

      <div className="relative overflow-hidden rounded-lg border border-line bg-[#071120]">
        <svg
          viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
          className="block h-auto w-full select-none"
          role="img"
          aria-label={`Tactical map of the Bay of Bengal showing ${focusVessel?.name ?? 'the vessel'}, its drift forecast and rescue assets. All data is simulated.`}
          onMouseMove={handleMove}
          onMouseLeave={() => setCursor(null)}
        >
          <defs>
            <pattern id="sar-sea-dots" width="16" height="16" patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r="0.9" fill="#3B82F6" fillOpacity="0.22" />
            </pattern>
            <linearGradient id="sar-land" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#12233B" />
              <stop offset="100%" stopColor="#0C1A2E" />
            </linearGradient>
            <marker id="sar-arrow-accent" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#00D4FF" />
            </marker>
            <marker id="sar-arrow-azure" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#3B82F6" />
            </marker>
            <marker id="sar-arrow-warn" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#F59E0B" />
            </marker>
            <radialGradient id="sar-vignette" cx="50%" cy="50%" r="75%">
              <stop offset="55%" stopColor="#060B14" stopOpacity="0" />
              <stop offset="100%" stopColor="#060B14" stopOpacity="0.55" />
            </radialGradient>
            <clipPath id="sar-clip">
              <rect x="0" y="0" width={MAP_WIDTH} height={MAP_HEIGHT} />
            </clipPath>
          </defs>

          <g clipPath="url(#sar-clip)">
            {/* Sea */}
            <rect x="0" y="0" width={MAP_WIDTH} height={MAP_HEIGHT} fill="#071120" />
            <rect x="0" y="0" width={MAP_WIDTH} height={MAP_HEIGHT} fill="url(#sar-sea-dots)" />

            {/* Graticule */}
            {layers.graticule && (
              <g aria-hidden>
                {GRATICULE.lons.map((lon) => {
                  const top = project(lon, REGION.latMax);
                  const bottom = project(lon, REGION.latMin);
                  return (
                    <g key={`lon-${lon}`}>
                      <line x1={top.x} y1={top.y} x2={bottom.x} y2={bottom.y} stroke="#94A3B8" strokeOpacity="0.1" strokeWidth="1" />
                      <text x={bottom.x} y={MAP_HEIGHT - 7} textAnchor="middle" className="fill-muted/80 font-mono" fontSize="10">
                        {lon.toFixed(1)}°E
                      </text>
                    </g>
                  );
                })}
                {GRATICULE.lats.map((lat) => {
                  const left = project(REGION.lonMin, lat);
                  const right = project(REGION.lonMax, lat);
                  return (
                    <g key={`lat-${lat}`}>
                      <line x1={left.x} y1={left.y} x2={right.x} y2={right.y} stroke="#94A3B8" strokeOpacity="0.1" strokeWidth="1" />
                      <text x={8} y={left.y - 5} textAnchor="start" className="fill-muted/80 font-mono" fontSize="10" {...LABEL_HALO}>
                        {lat.toFixed(1)}°N
                      </text>
                    </g>
                  );
                })}
              </g>
            )}

            {/* Land + coastline */}
            <path d={landPath} fill="url(#sar-land)" stroke="none" />
            <path d={coastPath} fill="none" stroke="#3B82F6" strokeOpacity="0.18" strokeWidth="7" strokeLinejoin="round" strokeLinecap="round" />
            <path d={coastPath} fill="none" stroke="#3B82F6" strokeOpacity="0.75" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />

            {/* Place labels */}
            {layers.labels && (
              <g aria-hidden>
                {PLACE_LABELS.map((place) => {
                  const p = project(place.lon, place.lat);
                  if (place.kind === 'sea') {
                    return (
                      <text
                        key={place.name}
                        x={p.x}
                        y={p.y}
                        textAnchor="middle"
                        fontSize="30"
                        fontWeight="600"
                        letterSpacing="8"
                        fill="#3B82F6"
                        fillOpacity="0.26"
                      >
                        {place.name}
                      </text>
                    );
                  }
                  if (place.kind === 'country') {
                    return (
                      <text
                        key={place.name}
                        x={p.x}
                        y={p.y}
                        textAnchor="middle"
                        fontSize="12"
                        fontWeight="600"
                        letterSpacing="3.5"
                        fill="#94A3B8"
                        fillOpacity="0.55"
                      >
                        {place.name}
                      </text>
                    );
                  }
                  return (
                    <g key={place.name}>
                      {place.kind === 'port' ? (
                        <rect x={p.x - 3} y={p.y - 3} width="6" height="6" fill="#00D4FF" stroke="#071120" strokeWidth="1" />
                      ) : (
                        <circle cx={p.x} cy={p.y} r="2.4" fill="#94A3B8" stroke="#071120" strokeWidth="1" />
                      )}
                      <text x={p.x + 7} y={p.y + 3.5} fontSize="11" fontWeight="500" fill="#CBD5E1" {...LABEL_HALO}>
                        {place.name}
                      </text>
                    </g>
                  );
                })}
              </g>
            )}

            {/* Secondary (unverified) contact forecasts */}
            {otherPredictions.map((prediction) => {
              const vessel = vessels.find((v) => v.id === prediction.vesselId);
              const points = prediction.points.filter((p) => p.hours > 0);
              if (!vessel || points.length === 0) return null;
              const origin = project(vessel.lastKnownPosition.lon, vessel.lastKnownPosition.lat);
              const line = [origin, ...points.map((p) => project(p.position.lon, p.position.lat))];
              return (
                <g key={prediction.vesselId} aria-hidden>
                  {layers.driftTrack && (
                    <polyline
                      points={line.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                      fill="none"
                      stroke="#F59E0B"
                      strokeOpacity="0.75"
                      strokeWidth="1.4"
                      strokeDasharray="2 6"
                      strokeLinecap="round"
                    />
                  )}
                  {layers.driftTrack &&
                    points.map((p) => {
                      const px = project(p.position.lon, p.position.lat);
                      return (
                        <g key={p.hours}>
                          <circle cx={px.x} cy={px.y} r="3.4" fill="#071120" stroke="#F59E0B" strokeWidth="1.5" />
                          <text x={px.x} y={px.y - 8} textAnchor="middle" fontSize="9.5" className="fill-warn/90 font-mono" {...LABEL_HALO}>
                            +{p.hours}h
                          </text>
                        </g>
                      );
                    })}
                </g>
              );
            })}

            {/* Measured position fixes and observed trajectory (distinct from forecast) */}
            {layers.observations && focusObservations.length > 0 && (
              <g aria-label="Observed trajectory">
                {focusObservations.length > 1 && (
                  <polyline
                    points={focusObservations
                      .map((o) => project(o.lon, o.lat))
                      .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                      .join(' ')}
                    fill="none"
                    stroke="#22C55E"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeOpacity="0.9"
                  />
                )}
                {focusObservations.map((o) => {
                  const p = project(o.lon, o.lat);
                  const isLatest = latestFix?.id === o.id;
                  return (
                    <g key={o.id} aria-hidden>
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={isLatest ? 4.4 : 3}
                        fill={isLatest ? '#22C55E' : '#071120'}
                        stroke="#22C55E"
                        strokeWidth="1.6"
                      />
                      {isLatest && (
                        <>
                          <circle cx={p.x} cy={p.y} r="9" fill="none" stroke="#22C55E" strokeOpacity="0.55" strokeWidth="1.1" />
                          <text x={p.x + 12} y={p.y + 12} fontSize="9.5" className="fill-success font-mono" {...LABEL_HALO}>
                            MEASURED FIX
                          </text>
                        </>
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {/* Focus forecast: search-area ellipses */}
            {layers.uncertainty &&
              forecast.map((p) => {
                const px = project(p.position.lon, p.position.lat);
                const k = pxPerKm(p.position.lat);
                const axes = ellipseAxesKm(p);
                const rx = axes.semiMajorKm * k.x;
                const ry = axes.semiMinorKm * k.y;
                const isSelected = selectedPoint?.hours === p.hours;
                return (
                  <g key={`unc-${p.hours}`} aria-hidden>
                    <ellipse
                      cx={px.x}
                      cy={px.y}
                      rx={rx}
                      ry={ry}
                      transform={`rotate(${p.headingDeg} ${px.x} ${px.y})`}
                      fill="#00D4FF"
                      fillOpacity={isSelected ? 0.11 : 0.04}
                      stroke="#00D4FF"
                      strokeOpacity={isSelected ? 0.85 : 0.3}
                      strokeWidth={isSelected ? 1.4 : 1}
                      strokeDasharray={isSelected ? undefined : p.hours > 6 ? '2 5' : '5 5'}
                    />
                    {isSelected && (
                      <text x={px.x + rx + 6} y={px.y - ry + 10} fontSize="10" className="fill-accent font-mono" {...LABEL_HALO}>
                        R {formatNumber(axes.radiusKm, 1)} km · A {formatNumber(axes.areaKm2, 0)} km²
                      </text>
                    )}
                  </g>
                );
              })}

            {/* Focus forecast: drift track and waypoints */}
            {focusPrediction && vesselPx && layers.driftTrack && forecast.length > 0 && (
              <g aria-hidden>
                <polyline
                  points={[vesselPx, ...forecast.map((p) => project(p.position.lon, p.position.lat))]
                    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                    .join(' ')}
                  fill="none"
                  stroke="#00D4FF"
                  strokeWidth="1.8"
                  strokeDasharray="7 5"
                  strokeLinecap="round"
                  strokeOpacity="0.9"
                />
              </g>
            )}

            {/* Wind and current vectors */}
            {layers.vectors && (
              <g aria-hidden>
                <VectorArrow
                  origin={vectorOriginWind}
                  towardDeg={normalizeDeg(environment.wind.fromDirectionDeg + 180)}
                  lengthPx={44 + environment.wind.speedKnots * 2.4}
                  color="#3B82F6"
                  marker="sar-arrow-azure"
                  label={`WIND ${formatNumber(environment.wind.speedKnots, 0)} kn`}
                  sublabel={`toward ${String(normalizeDeg(environment.wind.fromDirectionDeg + 180)).padStart(3, '0')}° ${compassLabel(normalizeDeg(environment.wind.fromDirectionDeg + 180))}`}
                />
                <VectorArrow
                  origin={vectorOriginCurrent}
                  towardDeg={environment.current.toDirectionDeg}
                  lengthPx={36 + environment.current.speedKnots * 22}
                  color="#00D4FF"
                  marker="sar-arrow-accent"
                  label={`CURRENT ${formatNumber(environment.current.speedKnots, 1)} kn`}
                  sublabel={`toward ${String(environment.current.toDirectionDeg).padStart(3, '0')}° ${compassLabel(environment.current.toDirectionDeg)}`}
                />
              </g>
            )}

            {/* Rescue assets: simulated fleet, approach paths and planned interception points */}
            {layers.assets &&
              (rescueAssets.length > 0 ? rescueAssets : assets).map((asset) => {
                const p = project(asset.position.lon, asset.position.lat);
                const pos = assetLabelPos(asset);
                const dest = (asset as RescueAsset).destination ?? null;
                const assetColor =
                  asset.status === 'available'
                    ? '#38BDF8'
                    : asset.status === 'assigned'
                      ? '#F59E0B'
                      : asset.status === 'en route'
                        ? '#3B82F6'
                        : asset.status === 'on scene'
                          ? '#22C55E'
                          : '#64748B';
                const destPx = dest ? project(dest.lon, dest.lat) : null;
                const showApproach = Boolean(destPx) && (asset.status === 'assigned' || asset.status === 'en route');
                return (
                  <g key={asset.id} aria-hidden>
                    {showApproach && destPx && (
                      <>
                        <line
                          x1={p.x}
                          y1={p.y}
                          x2={destPx.x}
                          y2={destPx.y}
                          stroke="#38BDF8"
                          strokeWidth="1.4"
                          strokeDasharray="4 4"
                          strokeOpacity="0.8"
                        />
                        <g transform={`translate(${destPx.x} ${destPx.y})`}>
                          <circle r="6" fill="none" stroke="#38BDF8" strokeWidth="1.5" />
                          <path d="M -10 0 L 10 0 M 0 -10 L 0 10" stroke="#38BDF8" strokeWidth="1.2" />
                          <text x="10" y="-8" fontSize="9" className="fill-[#38BDF8] font-mono" {...LABEL_HALO}>
                            INTERCEPT · SIM
                          </text>
                        </g>
                      </>
                    )}
                    {asset.type === 'helicopter' || asset.type === 'aircraft' ? (
                      <g>
                        <path
                          d={`M ${p.x} ${p.y - 7.5} L ${p.x + 7} ${p.y + 5.5} L ${p.x} ${p.y + 2.6} L ${p.x - 7} ${p.y + 5.5} Z`}
                          fill={assetColor}
                          stroke="#F1F5F9"
                          strokeWidth="1"
                        />
                        <line x1={p.x - 9} y1={p.y + 6} x2={p.x + 9} y2={p.y + 6} stroke="#F1F5F9" strokeWidth="1.1" />
                      </g>
                    ) : asset.type === 'patrol-vessel' || asset.type === 'ship' ? (
                      <rect
                        x={p.x - 5.5}
                        y={p.y - 5.5}
                        width="11"
                        height="11"
                        transform={`rotate(45 ${p.x} ${p.y})`}
                        fill={assetColor}
                        stroke="#F1F5F9"
                        strokeWidth="1.2"
                      />
                    ) : (
                      <circle cx={p.x} cy={p.y} r="5.5" fill={assetColor} stroke="#F1F5F9" strokeWidth="1.2" />
                    )}
                    <text x={p.x + pos.dx} y={p.y + pos.dy} textAnchor={pos.anchor} fontSize="11" fontWeight="600" fill="#F1F5F9" {...LABEL_HALO}>
                      {asset.name}
                    </text>
                    <text x={p.x + pos.dx} y={p.y + pos.dy + pos.subDy} textAnchor={pos.anchor} fontSize="9.5" fill="#93C5FD" {...LABEL_HALO}>
                      SIM · {asset.status.toUpperCase()}
                      {asset.etaMinutes > 0 ? ` · ETA ${Math.round(asset.etaMinutes)} min` : ''}
                    </text>
                  </g>
                );
              })}

            {/* Vessel markers */}
            {vessels.map((v) => {
              const p = project(v.lastKnownPosition.lon, v.lastKnownPosition.lat);
              const isFocus = v.id === focusVessel?.id;
              const color =
                v.status === 'distressed' ? '#EF4444' : v.status === 'adrift' ? '#F59E0B' : v.status === 'underway' ? '#00D4FF' : '#3B82F6';
              // The diverted merchant ship sits in the same cluster as the assets: put its label on its left.
              const labelLeft = p.x > MAP_WIDTH - 190 || v.status === 'rescue-en-route';
              const labelX = labelLeft ? p.x - 14 : p.x + 15;
              const anchor = labelLeft ? 'end' : 'start';
              const nameY = v.status === 'rescue-en-route' ? p.y + 2 : p.y - 10;
              const subY = v.status === 'rescue-en-route' ? p.y + 16 : p.y + 4;
              return (
                <g key={v.id}>
                  {isFocus && v.status !== 'rescue-en-route' && (
                    <>
                      <circle className="animate-sonar" cx={p.x} cy={p.y} r="13" fill="none" stroke={color} strokeWidth="1.6" />
                      <circle className="animate-sonar-delay" cx={p.x} cy={p.y} r="13" fill="none" stroke={color} strokeWidth="1.4" />
                    </>
                  )}
                  {v.status === 'rescue-en-route' ? (
                    <rect x={p.x - 5} y={p.y - 5} width="10" height="10" transform={`rotate(45 ${p.x} ${p.y})`} fill={color} stroke="#F1F5F9" strokeWidth="1.2" />
                  ) : (
                    <>
                      <circle cx={p.x} cy={p.y} r="10.5" fill="none" stroke={color} strokeOpacity="0.55" strokeWidth="1.2" />
                      <g transform={`translate(${p.x} ${p.y}) rotate(${v.headingDeg})`}>
                        <path d="M 0 -11 L 6.5 8 L 0 4 L -6.5 8 Z" fill={color} stroke="#FFFFFF" strokeWidth="1.2" strokeLinejoin="round" />
                      </g>
                    </>
                  )}
                  <text x={labelX} y={nameY} textAnchor={anchor} fontSize="12.5" fontWeight="600" fill="#F1F5F9" {...LABEL_HALO}>
                    {v.name}
                  </text>
                  <text x={labelX} y={subY} textAnchor={anchor} fontSize="10" fill={color} fontWeight="600" {...LABEL_HALO}>
                    {v.status === 'distressed'
                      ? `DISTRESS · ${v.crewCount} CREW · ${formatNumber(v.speedKnots, 1)} kn`
                      : v.status === 'adrift'
                        ? `UNVERIFIED CONTACT · ${formatNumber(v.speedKnots, 1)} kn`
                        : v.status === 'underway'
                          ? `UNDERWAY · ${v.crewCount} CREW · ${formatNumber(v.speedKnots, 1)} kn`
                          : 'DIVERTED TO ASSIST'}
                  </text>
                </g>
              );
            })}

            {/* Focus forecast waypoints (interactive) */}
            {forecast.map((p) => {
              const px = project(p.position.lon, p.position.lat);
              const isSelected = selectedPoint?.hours === p.hours;
              const interactive = Boolean(onSelectHour);
              return (
                <g
                  key={`wp-${p.hours}`}
                  role={interactive ? 'button' : undefined}
                  tabIndex={interactive ? 0 : undefined}
                  aria-label={interactive ? `Select forecast at plus ${p.hours} hours` : undefined}
                  className={interactive ? 'cursor-pointer outline-none' : undefined}
                  onClick={interactive ? () => onSelectHour?.(p.hours) : undefined}
                  onKeyDown={
                    interactive
                      ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            onSelectHour?.(p.hours);
                          }
                        }
                      : undefined
                  }
                >
                  <circle cx={px.x} cy={px.y} r="14" fill="transparent" />
                  {isSelected && <circle cx={px.x} cy={px.y} r="10" fill="none" stroke="#00D4FF" strokeOpacity="0.5" strokeWidth="1.2" />}
                  <circle
                    cx={px.x}
                    cy={px.y}
                    r={isSelected ? 6 : 4.5}
                    fill={isSelected ? '#00D4FF' : '#071120'}
                    stroke="#00D4FF"
                    strokeWidth="2"
                  />
                  <text
                    x={px.x}
                    y={px.y - (isSelected ? 14 : 10)}
                    textAnchor="middle"
                    fontSize="10.5"
                    fontWeight={isSelected ? 600 : 500}
                    className={isSelected ? 'fill-accent font-mono' : 'fill-ink/85 font-mono'}
                    {...LABEL_HALO}
                  >
                    +{p.hours}h
                  </text>
                </g>
              );
            })}

            {/* Scale bar */}
            <g transform={`translate(22 ${MAP_HEIGHT - 34})`} aria-hidden>
              <rect x="-8" y="-22" width={scaleBarPx + 60} height="46" rx="6" fill="#060B14" fillOpacity="0.7" />
              <line x1="0" y1="0" x2={scaleBarPx} y2="0" stroke="#F1F5F9" strokeWidth="1.6" />
              <line x1="0" y1="-5" x2="0" y2="5" stroke="#F1F5F9" strokeWidth="1.6" />
              <line x1={scaleBarPx / 2} y1="-3" x2={scaleBarPx / 2} y2="3" stroke="#F1F5F9" strokeWidth="1.2" />
              <line x1={scaleBarPx} y1="-5" x2={scaleBarPx} y2="5" stroke="#F1F5F9" strokeWidth="1.6" />
              <text x="0" y="-9" fontSize="10" className="fill-ink font-mono">
                0
              </text>
              <text x={scaleBarPx} y="-9" textAnchor="end" fontSize="10" className="fill-ink font-mono">
                {scaleBarKm} km
              </text>
            </g>

            {/* Compass rose */}
            <g transform={`translate(${MAP_WIDTH - 42} 40)`} aria-hidden>
              <circle r="21" fill="#060B14" fillOpacity="0.7" stroke="#2A3D5A" strokeWidth="1" />
              <path d="M 0 11 L 0 -11 M 0 -11 L -4.5 -3.5 M 0 -11 L 4.5 -3.5" fill="none" stroke="#00D4FF" strokeWidth="1.6" strokeLinecap="round" />
              <text x="0" y="-13.5" textAnchor="middle" fontSize="9.5" fontWeight="700" className="fill-accent">
                N
              </text>
            </g>

            {/* Vignette */}
            <rect x="0" y="0" width={MAP_WIDTH} height={MAP_HEIGHT} fill="url(#sar-vignette)" pointerEvents="none" />
          </g>
        </svg>

        {/* Selected forecast readout */}
        {selectedPoint && (
          <div className="pointer-events-none absolute left-3 top-3 hidden max-w-[270px] rounded-lg border border-line-2 bg-abyss/85 px-3 py-2 backdrop-blur-sm sm:block">
            <p className="overline text-[10px] text-accent">Predicted datum · +{selectedPoint.hours} h</p>
            <p className="mt-1 font-mono text-[13px] font-medium tabular-nums text-ink">{formatLatLon(selectedPoint.position, 4)}</p>
            <p className="mt-0.5 text-[11px] text-muted">
              ETA {utcHourMinute(selectedPoint.eta)} UTC · ellipse{' '}
              {formatNumber(ellipseAxesKm(selectedPoint).semiMajorKm, 1)} × {formatNumber(ellipseAxesKm(selectedPoint).semiMinorKm, 1)} km ·{' '}
              {formatNumber(ellipseAxesKm(selectedPoint).areaKm2, 0)} km² · model score {selectedPoint.confidencePercent}% (synthetic)
            </p>
            <p className="mt-1 text-[11px] text-muted">
              Drift {formatNumber(selectedPoint.speedKnots, 1)} kn toward {String(selectedPoint.headingDeg).padStart(3, '0')}° (
              {compassLabel(selectedPoint.headingDeg)})
            </p>
          </div>
        )}

        {/* Cursor coordinate readout */}
        <div className="pointer-events-none absolute bottom-3 right-3 hidden rounded-md border border-line bg-abyss/80 px-2 py-1 font-mono text-[10.5px] tabular-nums text-muted sm:block">
          {cursor ? formatLatLon(cursor, 3) : 'Move cursor for coordinates'}
        </div>
      </div>

      {/* Legend */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted">
        <LegendItem color="#EF4444" label="Distressed vessel · estimated position" />
        <LegendItem color="#F59E0B" label="Unverified contact" />
        <LegendItem color="#22C55E" label="Measured fix / observed track" />
        <LegendItem color="#3B82F6" label="Rescue asset / diverted ship" />
        <LegendItem color="#00D4FF" label="Vessel underway" />
        <LegendItem color="#00D4FF" ring label="Predicted position" />
        <LegendItem color="#00D4FF" dashed label="Search area ellipse (predicted)" />
        <span className="ml-auto hidden text-[11px] text-muted/70 lg:inline">Coastline: simplified reference · synthetic chart</span>
      </div>
    </div>
  );
}

function LegendItem({ color, label, dashed = false, ring = false }: { color: string; label: string; dashed?: boolean; ring?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {dashed ? (
        <span aria-hidden className="inline-block h-0 w-4 border-t-2 border-dashed" style={{ borderColor: color }} />
      ) : ring ? (
        <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full border-2 bg-abyss" style={{ borderColor: color }} />
      ) : (
        <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />
      )}
      {label}
    </span>
  );
}

function VectorArrow({
  origin,
  towardDeg,
  lengthPx,
  color,
  marker,
  label,
  sublabel,
}: {
  origin: { x: number; y: number };
  towardDeg: number;
  lengthPx: number;
  color: string;
  marker: string;
  label: string;
  sublabel: string;
}) {
  const rad = (towardDeg * Math.PI) / 180;
  const endX = origin.x + Math.sin(rad) * lengthPx;
  const endY = origin.y - Math.cos(rad) * lengthPx;
  // Keep labels clear of the arrow tip and inside the map.
  const labelY = Math.min(origin.y + 22, MAP_HEIGHT - 26);
  const labelX = Math.max(96, Math.min(MAP_WIDTH - 96, origin.x));
  return (
    <g>
      <circle cx={origin.x} cy={origin.y} r="3" fill={color} stroke="#071120" strokeWidth="1" />
      <line x1={origin.x} y1={origin.y} x2={endX} y2={endY} stroke={color} strokeWidth="2.4" strokeLinecap="round" markerEnd={`url(#${marker})`} />
      <text x={labelX} y={labelY} textAnchor="middle" fontSize="10.5" fontWeight="600" fill={color} {...LABEL_HALO}>
        {label}
      </text>
      <text x={labelX} y={labelY + 13} textAnchor="middle" fontSize="9.5" fill="#94A3B8" {...LABEL_HALO}>
        {sublabel}
      </text>
    </g>
  );
}
