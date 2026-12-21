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
import { useApp } from '../context/AppContext';
import { ellipseAxesKm } from '../utils/drift';
import { estimateVelocityFromObservations, observationsFor } from '../utils/estimation';
import { energyStateFor, observationGapStats } from '../utils/energy';
import { compassLabel } from '../utils/geo';
import { cn } from '../utils/cn';
import {
  formatCoords,
  formatDuration,
  formatLatLon,
  formatNumber,
  relativeTime,
  utcDateTime,
  utcHourMinute,
  utcTime,
} from '../utils/format';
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
  const { selectedVesselId, setSelectedVesselId } = useApp();
  const [selectedHour, setSelectedHour] = useState<number>(6);
  const [globeReady, setGlobeReady] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const [layers, setLayers] = useState<GlobeLayers>({
    osm: true,
    labels: true,
    driftTrack: true,
    uncertainty: true,
    assets: true,
    observations: true,
    vectors: true,
  });

  const handleReady = useCallback(() => setGlobeReady(true), []);

  const vessel = snapshot.vessels.find((v) => v.id === selectedVesselId) ?? snapshot.vessels[0];
  const beacon = snapshot.beacons.find((b) => b.vesselId === vessel.id);
  const prediction = snapshot.driftPredictions.find((p) => p.vesselId === vessel.id);
  const forecast = useMemo(() => (prediction ? prediction.points.filter((p) => p.hours > 0) : []), [prediction]);
  const selectedPoint = forecast.find((p) => p.hours === selectedHour) ?? forecast[forecast.length - 1];
  const mission = snapshot.missions.find((m) => m.vesselId === vessel.id);
  const status = VESSEL_STATUS[vessel.status];

  const vesselObservations = useMemo(
    () => observationsFor(snapshot.observations, vessel.id, beacon?.id),
    [snapshot.observations, vessel.id, beacon?.id],
  );
  const latestFix = vesselObservations[0] ?? null;
  const velocity = useMemo(() => estimateVelocityFromObservations(vesselObservations), [vesselObservations]);
  const selectedAxes = selectedPoint ? ellipseAxesKm(selectedPoint) : null;
  const beaconEnergy = energyStateFor(snapshot, beacon?.id);
  const gapStats = useMemo(
    () =>
      observationGapStats(
        snapshot.observations,
        vessel.id,
        beacon?.id,
        Date.parse(snapshot.generatedAt) || Date.now(),
        snapshot.energy?.config,
      ),
    [snapshot.observations, snapshot.generatedAt, vessel.id, beacon?.id, snapshot.energy?.config],
  );

  const toggleLayer = (key: keyof GlobeLayers) => setLayers((prev) => ({ ...prev, [key]: !prev[key] }));

  const selectVessel = (id: string) => {
    setSelectedVesselId(id);
    const nextPrediction = snapshot.driftPredictions.find((p) => p.vesselId === id);
    const hours = nextPrediction?.points.filter((p) => p.hours > 0).map((p) => p.hours) ?? [];
    if (hours.length > 0) setSelectedHour(hours.includes(6) ? 6 : hours[Math.min(2, hours.length - 1)]);
    // Request automatic camera focus on the newly selected vessel.
    setFocusRequest((n) => n + 1);
  };

  return (
    <>
      <PageHeader
        title="Maritime Tracking"
        description="Interactive 3D globe with measured, estimated and predicted vessel positions. Measured fixes come from simulated decoded beacon bursts, not raw GPS. The globe uses a token-free grid base layer with an optional OpenStreetMap overlay."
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
          hint={`${formatLatLon(vessel.lastKnownPosition)} · estimated ${utcHourMinute(vessel.lastKnownPosition.timestamp)} UTC · ${vesselObservations.length} measured fixes`}
        />
        <StatCard
          label="Estimated velocity"
          value={formatNumber(velocity.basis === 'observations' ? velocity.speedKnots : vessel.speedKnots, 1)}
          unit="kn"
          icon={Navigation}
          tone="azure"
          hint={
            velocity.basis === 'observations'
              ? `Heading ${String(velocity.headingDeg).padStart(3, '0')}° ${compassLabel(velocity.headingDeg)} · from ${velocity.observationCount} fixes over ${formatDuration(velocity.spanSeconds)}`
              : `Insufficient observations (${velocity.observationCount} of 2 needed) · model speed ${formatNumber(vessel.speedKnots, 1)} kn shown`
          }
        />
        <StatCard
          label="Latest measured fix"
          value={latestFix ? formatCoords(latestFix, 3) : '—'}
          icon={Ruler}
          tone="success"
          hint={
            latestFix
              ? `± ${formatNumber(latestFix.accuracyKm, 1)} km · measured ${relativeTime(latestFix.timestamp)} · simulated GNSS burst`
              : 'No decoded position observation yet for this vessel'
          }
        />
        <StatCard
          label={`Search area · +${selectedPoint?.hours ?? 0} h`}
          value={selectedAxes ? `± ${formatNumber(selectedAxes.radiusKm, 1)}` : '—'}
          unit="km radius"
          icon={Gauge}
          tone="warn"
          hint={
            selectedAxes
              ? `Ellipse ${formatNumber(selectedAxes.semiMajorKm, 1)} × ${formatNumber(selectedAxes.semiMinorKm, 1)} km · ${formatNumber(selectedAxes.areaKm2, 0)} km² · model score ${selectedPoint?.confidencePercent ?? 0}% (synthetic, not statistical)`
              : 'No drift forecast for this vessel'
          }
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
                    focusVesselId={vessel.id}
                    assets={mission?.assets}
                    rescueAssets={snapshot.rescueAssets}
                    observations={snapshot.observations}
                    environment={snapshot.environment}
                    layers={layers}
                    selectedHour={selectedPoint?.hours ?? null}
                    onSelectHour={setSelectedHour}
                    focusRequest={focusRequest}
                    onReadyChange={handleReady}
                  />
                </Suspense>
              </GlobeErrorBoundary>
              <div className="pointer-events-none absolute bottom-8 left-3 hidden rounded-md border border-line bg-abyss/85 px-2.5 py-1.5 text-[11px] text-muted backdrop-blur-sm sm:block">
                Globe imagery: procedural grid + OpenStreetMap (token-free) · terrain: ellipsoid · all overlays simulated
              </div>
            </div>
            <div className="mt-3 rounded-lg border border-line bg-deep/60 px-3 py-2.5">
              <p className="overline text-[10px]">Map legend</p>
              <ul className="mt-2 grid gap-x-4 gap-y-1.5 text-[11px] leading-snug text-muted sm:grid-cols-2 xl:grid-cols-4">
                <GlobeLegendItem shape="dot" color="#EF4444" label="Distressed vessel · estimated position" />
                <GlobeLegendItem shape="line" color="#22C55E" label="Measured fixes & observed track" />
                <GlobeLegendItem shape="dot" color="#F59E0B" label="Unverified contact" />
                <GlobeLegendItem shape="ring" color="#00D4FF" label="Predicted waypoint (click to select)" />
                <GlobeLegendItem shape="dashed" color="#00D4FF" label="Predicted drift track" />
                <GlobeLegendItem shape="dashed" color="#00D4FF" label="Search-area ellipse at selected hour" />
                <GlobeLegendItem shape="dot" color="#3B82F6" label="Rescue asset & approach path" />
                <GlobeLegendItem shape="arrow" color="#3B82F6" label="Wind / current vector" />
              </ul>
              <p className="mt-2 border-t border-white/[0.06] pt-2 text-[11px] leading-relaxed text-muted/80">
                Click a <span className="font-mono text-accent">+hour</span> waypoint on the globe to move the search ellipse. Markers refresh
                with each simulator tick. All overlays are simulated.
              </p>
            </div>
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
                  message="Drift predictions exist only for drifting contacts. Select MFV Sagarkanya, FV Meenakshi or a vessel confirmed after SOS, or open the Drift Prediction page."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-wider text-muted">
                      <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Horizon</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">ETA (UTC)</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Latitude</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Longitude</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Ellipse (km)</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Area (km²)</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Drift</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Heading</th>
                      <th scope="col" className="px-4 py-2.5 text-right font-medium sm:px-5">Model score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {prediction.points.map((point) => {
                      const isSelected = point.hours === selectedPoint?.hours && point.hours > 0;
                      const axes = ellipseAxesKm(point);
                      return (
                        <tr
                          key={point.hours}
                          className={cn('transition-colors', isSelected ? 'bg-accent/[0.06]' : 'hover:bg-white/[0.02]')}
                        >
                          <td className="whitespace-nowrap px-4 py-2.5 sm:px-5">
                            <span className={cn('font-mono text-xs font-medium', isSelected ? 'text-accent' : 'text-ink')}>
                              {point.hours === 0 ? 'Now · estimated origin' : `+${point.hours} h`}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-muted">
                            {point.hours === 0 ? '—' : `${utcHourMinute(point.eta)} · ${utcDateTime(point.eta).split(' · ')[0]}`}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums">{point.position.lat.toFixed(4)}° N</td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums">{point.position.lon.toFixed(4)}° E</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">
                            {point.hours === 0 ? '—' : `${formatNumber(axes.semiMajorKm, 1)} × ${formatNumber(axes.semiMinorKm, 1)}`}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">± {formatNumber(axes.areaKm2, 0)}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{point.hours === 0 ? '—' : `${formatNumber(point.speedKnots, 1)} kn`}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">
                            {point.hours === 0 ? '—' : `${String(point.headingDeg).padStart(3, '0')}° ${compassLabel(point.headingDeg)}`}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right sm:px-5">
                            <span
                              className={cn('font-mono text-xs tabular-nums', point.confidencePercent >= 70 ? 'text-success' : point.confidencePercent >= 50 ? 'text-warn' : 'text-danger')}
                              title="Relative synthetic model score, not a statistical confidence level"
                            >
                              {point.confidencePercent}%
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="border-t border-white/[0.06] px-4 py-2.5 text-[11px] leading-relaxed text-muted/80 sm:px-5">
                  Search area = uncertainty ellipse (semi-major × semi-minor). Model score is a synthetic relative indicator, not a validated
                  statistical confidence level. {prediction.observationCount ?? 0} observation(s) used · initial uncertainty ±{' '}
                  {formatNumber(prediction.initialUncertaintyKm ?? 0.5, 2)} km.
                </p>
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
                <KeyValue label="Position observations" mono>{vesselObservations.length}</KeyValue>
                <KeyValue label="Latest measured fix" mono>{latestFix ? `${utcHourMinute(latestFix.timestamp)} UTC` : '—'}</KeyValue>
              </DataList>
              {vessel.notes && <p className="mt-2.5 border-t border-white/[0.06] pt-2.5 text-xs leading-relaxed text-muted">{vessel.notes}</p>}
            </div>
          </Panel>

          <Panel
            title="Measured position fixes"
            subtitle="Decoded GNSS observations (simulated) · newest first"
            icon={Crosshair}
            actions={<Badge tone="muted">{vesselObservations.length} fixes</Badge>}
          >
            {vesselObservations.length === 0 ? (
              <EmptyState
                icon={Crosshair}
                title="No position observations yet"
                message="A fix is added when a decoded burst arrives from the vessel beacon. Velocity needs at least two fixes."
              />
            ) : (
              <ul className="space-y-2">
                {vesselObservations.slice(0, 5).map((o, index) => (
                  <li key={o.id} className="rounded-md border border-line bg-deep/60 px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs tabular-nums text-ink">{utcTime(o.timestamp)} UTC</span>
                      <Badge tone={index === 0 ? 'success' : 'muted'}>{index === 0 ? 'Latest · measured' : 'Measured'}</Badge>
                    </div>
                    <p className="mt-1 font-mono text-xs tabular-nums text-ink/90">{formatLatLon(o, 4)}</p>
                    <p className="mt-0.5 text-[11px] leading-snug text-muted">
                      ± {formatNumber(o.accuracyKm, 1)} km · {relativeTime(o.timestamp)} · {o.source}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 rounded-md border border-line bg-deep px-3 py-2.5 text-[11px] leading-relaxed text-muted">
              <span className="font-medium text-ink/90">Estimated velocity (from observations):</span>{' '}
              {velocity.basis === 'observations'
                ? `${formatNumber(velocity.speedKnots, 1)} kn toward ${String(velocity.headingDeg).padStart(3, '0')}° ${compassLabel(velocity.headingDeg)} · ${velocity.observationCount} fixes over ${formatDuration(velocity.spanSeconds)}.`
                : 'insufficient observations (at least 2 fixes are needed). Vessel speed falls back to the synthetic model.'}
            </div>
            <div className="mt-2 rounded-md border border-line bg-deep px-3 py-2.5 text-[11px] leading-relaxed text-muted">
              <span className="font-medium text-ink/90">Adaptive observation frequency &amp; uncertainty:</span>{' '}
              fixes arrive every {beaconEnergy?.transmitting ? `${beaconEnergy.txIntervalSec} s` : 'paused'} under policy{' '}
              {beaconEnergy?.policyLabel ?? '—'} ({formatNumber(gapStats.count, 0)} observations, mean interval{' '}
              {gapStats.meanIntervalSec == null ? '—' : formatDuration(gapStats.meanIntervalSec)}, max gap{' '}
              {gapStats.maxGapSec == null ? '—' : formatDuration(gapStats.maxGapSec)}, time since last fix{' '}
              {gapStats.currentGapSec == null ? '—' : formatDuration(gapStats.currentGapSec)}). Longer adaptive gaps increase the synthetic
              uncertainty estimate (± {formatNumber(gapStats.estimatedUncertaintyKm, 2)} km now).
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted/70">
              Measured = decoded fix. Estimated = vessel point derived from fixes and the drift model. Predicted = forecast track. All data is
              simulated.
            </p>
          </Panel>

          <Panel title="Map layer controls" subtitle="Applied to the 3D globe" icon={Layers}>
            <ul className="space-y-0.5">
              <LayerRow
                label="OpenStreetMap tiles"
                hint="Token-free tile overlay. Needs internet; the grid base layer always works."
                checked={layers.osm}
                onChange={() => toggleLayer('osm')}
              />
              <LayerRow label="Labels" hint="Vessel names, forecast hours, fix and vector labels." checked={layers.labels} onChange={() => toggleLayer('labels')} />
              <LayerRow
                label="Measured fixes & observed track"
                hint="Green dots are historical fixes; the solid green line is the observed trajectory."
                checked={layers.observations}
                onChange={() => toggleLayer('observations')}
              />
              <LayerRow label="Predicted trajectory" hint="Dashed drift track and future forecast waypoints." checked={layers.driftTrack} onChange={() => toggleLayer('driftTrack')} />
              <LayerRow label="Search-area ellipse" hint="Uncertainty ellipse at the selected forecast hour." checked={layers.uncertainty} onChange={() => toggleLayer('uncertainty')} />
              <LayerRow label="Wind / current vectors" hint="Simulated environmental vectors near the focused vessel." checked={layers.vectors} onChange={() => toggleLayer('vectors')} />
              <LayerRow
                label="Rescue assets"
                hint="Simulated fleet, assigned mission, planned interception points and approach paths. Distinct symbols for rescue vessels, helicopters and distressed vessels."
                checked={layers.assets}
                onChange={() => toggleLayer('assets')}
              />
            </ul>

            <div className="mt-4 border-t border-white/[0.06] pt-3.5">
              <p className="label flex items-center gap-1.5">
                <Compass className="h-3.5 w-3.5" aria-hidden />
                Prediction horizon for the search ellipse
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
              {selectedPoint && selectedAxes && (
                <p className="mt-2.5 text-[11px] leading-relaxed text-muted">
                  ETA {utcHourMinute(selectedPoint.eta)} UTC · {formatLatLon(selectedPoint.position, 3)} · ellipse{' '}
                  {formatNumber(selectedAxes.semiMajorKm, 1)} × {formatNumber(selectedAxes.semiMinorKm, 1)} km · area {formatNumber(selectedAxes.areaKm2, 0)} km² ·
                  forecast updated {utcHourMinute(prediction?.generatedAt ?? selectedPoint.eta)} UTC
                </p>
              )}
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}

function GlobeLegendItem({
  shape,
  color,
  label,
}: {
  shape: 'dot' | 'line' | 'dashed' | 'ring' | 'arrow';
  color: string;
  label: string;
}) {
  return (
    <li className="flex items-start gap-2">
      <span aria-hidden className="mt-1 flex h-3 w-5 shrink-0 items-center justify-center">
        {shape === 'dot' && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />}
        {shape === 'ring' && <span className="h-2.5 w-2.5 rounded-full border-2 bg-transparent" style={{ borderColor: color }} />}
        {shape === 'line' && <span className="h-0.5 w-5 rounded" style={{ backgroundColor: color }} />}
        {shape === 'dashed' && <span className="w-5 border-t-2 border-dashed" style={{ borderColor: color }} />}
        {shape === 'arrow' && (
          <svg viewBox="0 0 20 10" className="h-2.5 w-5" fill="none">
            <path d="M1 5h14M11 1.5 15 5l-4 3.5" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </span>
      <span>{label}</span>
    </li>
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
