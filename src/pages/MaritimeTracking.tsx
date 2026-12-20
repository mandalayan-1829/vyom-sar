import { Suspense, lazy, useCallback, useMemo, useState } from 'react';
import {
  Compass,
  Crosshair,
  Gauge,
  Globe2,
  Layers,
  Loader2,
  LocateFixed,
  Navigation,
  Ruler,
  Ship,
} from 'lucide-react';
import type { SarSnapshot, VesselStatus } from '../types';
import { PRIMARY_VESSEL_ID } from '../data/scenario';
import { compassLabel } from '../utils/geo';
import { cn } from '../utils/cn';
import { formatCoords, formatDuration, formatLatLon, formatNumber, utcDateTime, utcHourMinute } from '../utils/format';
import { SnapshotGate } from '../components/layout/SnapshotGate';
import { Badge } from '../components/ui/Badge';
import { DataList, KeyValue, Segmented, Switch } from '../components/ui/Controls';
import { PageHeader } from '../components/ui/PageHeader';
import { Panel } from '../components/ui/Panel';
import { StatCard } from '../components/ui/StatCard';
import { EmptyState } from '../components/ui/States';
import { GlobeErrorBoundary } from '../components/map/GlobeErrorBoundary';
import type { GlobeLayers } from '../components/map/GlobeView';

// CesiumJS is heavy: load the globe only when this page is opened.
const GlobeView = lazy(() => import('../components/map/GlobeView'));

const VESSEL_STATUS: Record<VesselStatus, { label: string; tone: 'danger' | 'warn' | 'azure' | 'accent' }> = {
  distressed: { label: 'Distressed', tone: 'danger' },
  adrift: { label: 'Adrift · unverified', tone: 'warn' },
  'rescue-en-route': { label: 'Rescue support', tone: 'azure' },
  underway: { label: 'Underway', tone: 'accent' },
};

export default function MaritimeTracking() {
  return (
    <SnapshotGate title="Maritime Tracking">
      {(snapshot) => <MaritimeTrackingContent snapshot={snapshot} />}
    </SnapshotGate>
  );
}

function MaritimeTrackingContent({ snapshot }: { snapshot: SarSnapshot }) {
  const [selectedVesselId, setSelectedVesselId] = useState<string>(PRIMARY_VESSEL_ID);
  const [selectedHour, setSelectedHour] = useState<number>(6);
  const [globeReady, setGlobeReady] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const [layers, setLayers] = useState<GlobeLayers>({
    osm: true,
    labels: true,
    driftTrack: true,
    uncertainty: true,
    assets: true,
  });

  const handleReady = useCallback(() => setGlobeReady(true), []);

  const vessel = snapshot.vessels.find((v) => v.id === selectedVesselId) ?? snapshot.vessels[0];
  const prediction = snapshot.driftPredictions.find((p) => p.vesselId === vessel.id);
  const forecast = useMemo(() => (prediction ? prediction.points.filter((p) => p.hours > 0) : []), [prediction]);
  const selectedPoint = forecast.find((p) => p.hours === selectedHour) ?? forecast[forecast.length - 1];
  const mission = snapshot.missions.find((m) => m.vesselId === vessel.id);
  const status = VESSEL_STATUS[vessel.status];

  const toggleLayer = (key: keyof GlobeLayers) => setLayers((prev) => ({ ...prev, [key]: !prev[key] }));

  const selectVessel = (id: string) => {
    setSelectedVesselId(id);
    const nextPrediction = snapshot.driftPredictions.find((p) => p.vesselId === id);
    const hours = nextPrediction?.points.filter((p) => p.hours > 0).map((p) => p.hours) ?? [];
    if (hours.length > 0) setSelectedHour(hours.includes(6) ? 6 : hours[Math.min(2, hours.length - 1)]);
  };

  return (
    <>
      <PageHeader
        title="Maritime Tracking"
        description="Interactive 3D globe with estimated vessel positions. Positions come from simulated beacon observations, not raw GPS. The globe uses a token-free grid base layer with an optional OpenStreetMap overlay."
        actions={
          <button type="button" className="btn btn-ghost" onClick={() => setFocusRequest((n) => n + 1)}>
            <LocateFixed className="h-4 w-4" aria-hidden />
            Reset globe view
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Estimated position"
          value={<span className="text-xl">{formatCoords(vessel.lastKnownPosition, 3)}</span>}
          icon={Crosshair}
          tone={status.tone === 'danger' ? 'danger' : 'accent'}
          hint={`${formatLatLon(vessel.lastKnownPosition)} · updated ${utcHourMinute(vessel.lastKnownPosition.timestamp)} UTC`}
        />
        <StatCard
          label="Velocity"
          value={formatNumber(vessel.speedKnots, 1)}
          unit="kn"
          icon={Navigation}
          tone="azure"
          hint={`Heading ${String(vessel.headingDeg).padStart(3, '0')}° ${compassLabel(vessel.headingDeg)} · course over ground (estimate)`}
        />
        <StatCard
          label="Positioning accuracy"
          value={`± ${formatNumber(vessel.lastKnownPosition.accuracyKm, 1)}`}
          unit="km"
          icon={Ruler}
          tone="success"
          hint={`Position source: ${vessel.lastKnownPosition.source}`}
        />
        <StatCard
          label={`Uncertainty radius · +${selectedPoint?.hours ?? 0} h`}
          value={selectedPoint ? `± ${formatNumber(selectedPoint.uncertaintyKm, 1)}` : '—'}
          unit="km"
          icon={Gauge}
          tone="warn"
          hint={selectedPoint ? `${selectedPoint.confidencePercent}% confidence · drift model ${prediction?.modelVersion ?? 'n/a'}` : 'No drift forecast for this vessel'}
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-12">
        <div className="min-w-0 space-y-4 xl:col-span-8">
          <Panel
            title="3D globe · Bay of Bengal"
            subtitle={`CesiumJS via Resium · focus ${vessel.name} · drag to rotate, scroll to zoom`}
            icon={Globe2}
            actions={<Badge tone={globeReady ? 'success' : 'muted'} dot pulse={!globeReady}>{globeReady ? 'Globe ready' : 'Loading globe'}</Badge>}
          >
            <div className="relative h-[400px] overflow-hidden rounded-lg border border-line bg-deep sm:h-[500px] xl:h-[600px]">
              <GlobeErrorBoundary>
                <Suspense
                  fallback={
                    <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-muted">
                      <Loader2 className="h-6 w-6 animate-spin text-accent" aria-hidden />
                      Loading 3D globe (CesiumJS)…
                    </div>
                  }
                >
                  <GlobeView
                    vessels={snapshot.vessels}
                    predictions={snapshot.driftPredictions}
                    focusVesselId={selectedVesselId}
                    assets={mission?.assets}
                    layers={layers}
                    selectedHour={selectedPoint?.hours ?? null}
                    onSelectHour={setSelectedHour}
                    focusRequest={focusRequest}
                    onReadyChange={handleReady}
                  />
                </Suspense>
              </GlobeErrorBoundary>
              <div className="pointer-events-none absolute bottom-8 left-3 hidden rounded-md border border-line bg-abyss/85 px-2.5 py-1.5 text-[11px] text-muted backdrop-blur-sm sm:block">
                Globe imagery: procedural grid + OpenStreetMap (token-free) · terrain: ellipsoid
              </div>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted/80">
              Click a <span className="font-mono text-accent">+hour</span> waypoint on the globe to move the uncertainty circle. The dashed line
              is the predicted drift track from the last known position. Markers are refreshed by the simulator every two seconds.
            </p>
          </Panel>

          <Panel
            title="Predicted trajectory"
            subtitle={prediction ? `${prediction.model} · generated ${utcHourMinute(prediction.generatedAt)} UTC` : 'No forecast for this vessel'}
            icon={Navigation}
            bodyClassName="p-0"
            actions={prediction ? <Badge tone="accent">{formatNumber(prediction.totalDriftKnots, 1)} kn toward {String(prediction.driftHeadingDeg).padStart(3, '0')}° {compassLabel(prediction.driftHeadingDeg)}</Badge> : undefined}
          >
            {!prediction ? (
              <div className="p-4 sm:p-5">
                <EmptyState
                  icon={Navigation}
                  title="No drift forecast for this vessel"
                  message="Drift predictions exist only for drifting contacts. Select MFV Sagarkanya or FV Meenakshi, or open the Drift Prediction page."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-wider text-muted">
                      <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Horizon</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">ETA (UTC)</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Latitude</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Longitude</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Uncertainty</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Drift</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Heading</th>
                      <th scope="col" className="px-4 py-2.5 text-right font-medium sm:px-5">Confidence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {prediction.points.map((point) => {
                      const isSelected = point.hours === selectedPoint?.hours && point.hours > 0;
                      return (
                        <tr
                          key={point.hours}
                          className={cn('transition-colors', isSelected ? 'bg-accent/[0.06]' : 'hover:bg-white/[0.02]')}
                        >
                          <td className="whitespace-nowrap px-4 py-2.5 sm:px-5">
                            <span className={cn('font-mono text-xs font-medium', isSelected ? 'text-accent' : 'text-ink')}>
                              {point.hours === 0 ? 'Now · last known' : `+${point.hours} h`}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-muted">
                            {point.hours === 0 ? '—' : `${utcHourMinute(point.eta)} · ${utcDateTime(point.eta).split(' · ')[0]}`}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums">{point.position.lat.toFixed(4)}° N</td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums">{point.position.lon.toFixed(4)}° E</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">± {formatNumber(point.uncertaintyKm, 1)} km</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{point.hours === 0 ? '—' : `${formatNumber(point.speedKnots, 1)} kn`}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">
                            {point.hours === 0 ? '—' : `${String(point.headingDeg).padStart(3, '0')}° ${compassLabel(point.headingDeg)}`}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right sm:px-5">
                            <span className={cn('font-mono text-xs tabular-nums', point.confidencePercent >= 70 ? 'text-success' : point.confidencePercent >= 50 ? 'text-warn' : 'text-danger')}>
                              {point.confidencePercent}%
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>

        {/* Right column */}
        <div className="min-w-0 space-y-4 xl:col-span-4">
          <Panel title="Vessel tracking" subtitle="Select a contact to focus the globe" icon={Ship} bodyClassName="p-3 sm:p-4">
            <ul className="space-y-1.5" role="list">
              {snapshot.vessels.map((v) => {
                const s = VESSEL_STATUS[v.status];
                const active = v.id === vessel.id;
                return (
                  <li key={v.id}>
                    <button
                      type="button"
                      onClick={() => selectVessel(v.id)}
                      aria-pressed={active}
                      className={cn(
                        'w-full rounded-lg border px-3 py-2.5 text-left transition-colors',
                        active ? 'border-accent/45 bg-accent/[0.07]' : 'border-line bg-deep/60 hover:border-line-2 hover:bg-white/[0.03]',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className={cn('truncate text-[13px] font-medium', active ? 'text-ink' : 'text-ink/90')}>{v.name}</p>
                          <p className="mt-0.5 truncate text-[11px] text-muted">{v.type}</p>
                        </div>
                        <Badge tone={s.tone} dot pulse={v.status === 'distressed'}>
                          {s.label}
                        </Badge>
                      </div>
                      <p className="mt-2 font-mono text-[11px] tabular-nums text-muted">
                        {formatCoords(v.lastKnownPosition, 3)} · {formatNumber(v.speedKnots, 1)} kn · {String(v.headingDeg).padStart(3, '0')}°
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>

            <div className="mt-4 rounded-lg border border-line bg-deep/60 p-3.5">
              <p className="overline text-[10px]">{vessel.name} · vessel record</p>
              <DataList className="mt-1.5">
                <KeyValue label="Registration" mono>{vessel.registration}</KeyValue>
                <KeyValue label="Call sign" mono>{vessel.callSign}</KeyValue>
                <KeyValue label="Flag / home port">{vessel.flag} · {vessel.homePort}</KeyValue>
                <KeyValue label="Crew on board" mono>{vessel.crewCount}</KeyValue>
                <KeyValue label="Length" mono>{formatNumber(vessel.lengthM, 1)} m</KeyValue>
                <KeyValue label="Mission" mono>{mission ? mission.code : 'None'}</KeyValue>
              </DataList>
              {vessel.notes && <p className="mt-2.5 border-t border-white/[0.06] pt-2.5 text-xs leading-relaxed text-muted">{vessel.notes}</p>}
            </div>
          </Panel>

          <Panel title="Map layer controls" subtitle="Applied to the 3D globe" icon={Layers}>
            <ul className="space-y-0.5">
              <LayerRow
                label="OpenStreetMap tiles"
                hint="Token-free tile overlay. Needs internet; the grid base layer always works."
                checked={layers.osm}
                onChange={() => toggleLayer('osm')}
              />
              <LayerRow label="Labels" hint="Vessel names, forecast hours and asset labels." checked={layers.labels} onChange={() => toggleLayer('labels')} />
              <LayerRow label="Predicted trajectory" hint="Dashed drift track and forecast waypoints." checked={layers.driftTrack} onChange={() => toggleLayer('driftTrack')} />
              <LayerRow label="Uncertainty area" hint="Search-area circle at the selected forecast hour." checked={layers.uncertainty} onChange={() => toggleLayer('uncertainty')} />
              <LayerRow
                label="Rescue assets"
                hint={mission ? `Assets assigned to ${mission.code}.` : 'No mission is linked to this vessel.'}
                checked={layers.assets}
                onChange={() => toggleLayer('assets')}
              />
            </ul>

            <div className="mt-4 border-t border-white/[0.06] pt-3.5">
              <p className="label flex items-center gap-1.5">
                <Compass className="h-3.5 w-3.5" aria-hidden />
                Forecast hour for the uncertainty circle
              </p>
              {forecast.length === 0 ? (
                <p className="text-xs text-muted">No forecast waypoints for this vessel.</p>
              ) : (
                <Segmented<string>
                  ariaLabel="Forecast hour"
                  className="flex flex-wrap"
                  options={forecast.map((p) => ({ value: String(p.hours), label: `+${p.hours}h` }))}
                  value={String(selectedPoint?.hours ?? forecast[0].hours)}
                  onChange={(v) => setSelectedHour(Number(v))}
                />
              )}
              {selectedPoint && (
                <p className="mt-2.5 text-[11px] leading-relaxed text-muted">
                  ETA {utcHourMinute(selectedPoint.eta)} UTC · {formatLatLon(selectedPoint.position, 3)} · radius ±{' '}
                  {formatNumber(selectedPoint.uncertaintyKm, 1)} km · est. drift window {formatDuration(selectedPoint.hours * 3600)}
                </p>
              )}
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}

function LayerRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <li className="flex items-start justify-between gap-3 rounded-md px-2 py-2 transition-colors hover:bg-white/[0.03]">
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-ink/90">{label}</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{hint}</p>
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </li>
  );
}
