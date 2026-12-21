import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Clock, Compass, Navigation, RotateCcw, Ruler, SlidersHorizontal, Waves, Wind } from 'lucide-react';
import type { DriftInputs, DriftPrediction as DriftPredictionModel, SarSnapshot } from '../types';
import { useApp } from '../context/AppContext';
import { compassLabel, normalizeDeg } from '../utils/geo';
import { computeDriftPrediction, ellipseAxesKm, environmentDriftInputs, FORECAST_HOURS, normalizeDriftInputs } from '../utils/drift';
import { estimateVelocityFromObservations, observationsFor } from '../utils/estimation';
import { energyStateFor, observationGapStats } from '../utils/energy';
import { cn } from '../utils/cn';
import { formatDuration, formatLatLon, formatNumber, relativeTime, utcDateTime, utcHourMinute, utcTime } from '../utils/format';
import { SnapshotGate } from '../components/layout/SnapshotGate';
import { Badge } from '../components/ui/Badge';
import { DataList, KeyValue, Notice, ProgressBar } from '../components/ui/Controls';
import { PageHeader } from '../components/ui/PageHeader';
import { Panel } from '../components/ui/Panel';
import { StatCard } from '../components/ui/StatCard';
import { EmptyState } from '../components/ui/States';
import { MissionMap } from '../components/map/MissionMap';

const HOURS = FORECAST_HOURS;

export default function DriftPrediction() {
  return (
    <SnapshotGate title="Drift Prediction">
      {(snapshot) => <DriftPredictionContent snapshot={snapshot} />}
    </SnapshotGate>
  );
}

function DriftPredictionContent({ snapshot }: { snapshot: SarSnapshot }) {
  const { selectedVesselId, setSelectedVesselId, applyDriftInputs, serviceMode } = useApp();
  const vessel = snapshot.vessels.find((v) => v.id === selectedVesselId) ?? snapshot.vessels[0];
  const beacon = snapshot.beacons.find((b) => b.vesselId === vessel.id);
  const basePrediction = snapshot.driftPredictions.find((p) => p.vesselId === vessel.id);

  const vesselObservations = useMemo(
    () => observationsFor(snapshot.observations, vessel.id, beacon?.id),
    [snapshot.observations, vessel.id, beacon?.id],
  );
  const latestFix = vesselObservations[0] ?? null;
  const velocity = useMemo(() => estimateVelocityFromObservations(vesselObservations), [vesselObservations]);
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

  const modelDefaults = useMemo(() => environmentDriftInputs(snapshot.environment, 3.5), [snapshot.environment]);
  const sharedInputs = useMemo(
    () => (basePrediction?.inputs ? normalizeDriftInputs(basePrediction.inputs) : modelDefaults),
    [basePrediction?.inputs, modelDefaults],
  );

  const [inputs, setInputs] = useState<DriftInputs>(() => sharedInputs);
  const [selectedHour, setSelectedHour] = useState<number>(12);
  const loadedVesselRef = useRef(vessel.id);
  const appliedKeyRef = useRef(JSON.stringify(sharedInputs));
  const pending = JSON.stringify(inputs) !== JSON.stringify(sharedInputs);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  // Sync sliders when the selected incident changes, or when shared inputs change externally and no local edit is pending.
  useEffect(() => {
    const key = JSON.stringify(sharedInputs);
    const vesselChanged = loadedVesselRef.current !== vessel.id;
    const appliedChanged = appliedKeyRef.current !== key;
    if (vesselChanged || (appliedChanged && !pendingRef.current)) {
      loadedVesselRef.current = vessel.id;
      appliedKeyRef.current = key;
      setInputs(sharedInputs);
    } else if (appliedChanged) {
      appliedKeyRef.current = key;
    }
  }, [vessel.id, sharedInputs]);

  const update = (patch: Partial<DriftInputs>) => setInputs((prev) => ({ ...prev, ...patch }));

  const previewPrediction: DriftPredictionModel | undefined = useMemo(() => {
    if (!basePrediction) return undefined;
    const origin = latestFix
      ? { lat: latestFix.lat, lon: latestFix.lon }
      : { lat: vessel.lastKnownPosition.lat, lon: vessel.lastKnownPosition.lon };
    const initialUncertaintyKm = latestFix?.accuracyKm ?? vessel.lastKnownPosition.accuracyKm;
    return computeDriftPrediction(
      {
        vesselId: vessel.id,
        beaconId: basePrediction.beaconId,
        generatedAt: pending ? new Date().toISOString() : basePrediction.generatedAt,
        model: pending ? 'Leeway ensemble · what-if preview (synthetic)' : basePrediction.model,
        modelVersion: basePrediction.modelVersion,
        origin,
        hours: HOURS,
        initialUncertaintyKm,
        observationCount: Math.max(1, vesselObservations.length),
        assumptions: basePrediction.assumptions,
      },
      inputs,
      new Date(),
    );
  }, [basePrediction, inputs, latestFix, pending, vessel.id, vessel.lastKnownPosition.accuracyKm, vessel.lastKnownPosition.lat, vessel.lastKnownPosition.lon, vesselObservations.length]);

  const prediction = previewPrediction ?? basePrediction;
  const forecast = prediction ? prediction.points.filter((p) => p.hours > 0) : [];
  const selectedPoint = forecast.find((p) => p.hours === selectedHour) ?? forecast[forecast.length - 1];
  const horizonPoint = forecast[forecast.length - 1];
  const selectedAxes = selectedPoint ? ellipseAxesKm(selectedPoint) : null;
  const mapPredictions = previewPrediction
    ? [previewPrediction, ...snapshot.driftPredictions.filter((p) => p.vesselId !== vessel.id)]
    : snapshot.driftPredictions;
  const windFrom = normalizeDeg(inputs.windToDirectionDeg + 180);
  const matchesEnv = JSON.stringify(sharedInputs) === JSON.stringify(modelDefaults);
  const inputsModifiedFromEnv = JSON.stringify(inputs) !== JSON.stringify(modelDefaults);

  const handleApply = () => applyDriftInputs(vessel.id, normalizeDriftInputs(inputs));

  return (
    <>
      <PageHeader
        title="Drift Prediction"
        description="Predicted drift of the selected incident from ocean current and wind leeway (simulated). Change the inputs to test a what-if scenario, then apply it to the shared forecast. Measured fixes, estimated velocity and predicted drift are shown separately. This is a synthetic model, not a certified SAR drift system."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="drift-vessel" className="overline text-[10px] text-muted">
              Incident
            </label>
            <select
              id="drift-vessel"
              className="field max-w-[220px]"
              value={vessel.id}
              onChange={(e) => setSelectedVesselId(e.target.value)}
            >
              {snapshot.vessels.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
            {pending && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleApply}
                disabled={serviceMode === 'live' || !basePrediction}
                title="Recalculate the shared forecast for this incident"
              >
                <Check className="h-4 w-4" aria-hidden />
                Apply to shared forecast
              </button>
            )}
            {inputsModifiedFromEnv ? (
              <button type="button" className="btn btn-ghost" onClick={() => setInputs(modelDefaults)}>
                <RotateCcw className="h-4 w-4" aria-hidden />
                Reset to model values
              </button>
            ) : (
              <Badge tone={pending ? 'warn' : matchesEnv ? 'success' : 'accent'} dot>
                {pending ? 'Unapplied preview' : matchesEnv ? 'Inputs match simulated environment' : 'What-if applied to shared forecast'}
              </Badge>
            )}
          </div>
        }
      />

      {!prediction || !horizonPoint ? (
        <div className="surface p-6">
          <EmptyState
            icon={Navigation}
            title="No drift prediction available"
            message={`${vessel.name} has no drift forecast in the current snapshot. A forecast is created after a distress alert is confirmed, or select another incident.`}
          />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Total drift speed"
              value={formatNumber(prediction.totalDriftKnots, 1)}
              unit="kn"
              icon={Waves}
              tone="accent"
              hint={`Current ${formatNumber(inputs.currentSpeedKnots, 1)} kn + leeway ${formatNumber(prediction.leewayDriftKnots, 1)} kn (${formatNumber(inputs.leewayPercent, 1)}% of wind) · predicted`}
            />
            <StatCard
              label="Drift direction"
              value={`${String(prediction.driftHeadingDeg).padStart(3, '0')}°`}
              unit={compassLabel(prediction.driftHeadingDeg)}
              icon={Compass}
              tone="azure"
              hint={`Vector sum of current toward ${String(Math.round(inputs.currentToDirectionDeg)).padStart(3, '0')}° and wind toward ${String(Math.round(inputs.windToDirectionDeg)).padStart(3, '0')}°`}
            />
            <StatCard
              label={`Search area · +${horizonPoint.hours} h`}
              value={selectedAxes ? `± ${formatNumber(selectedAxes.radiusKm, 1)}` : '—'}
              unit="km radius"
              icon={Ruler}
              tone="warn"
              hint={
                selectedAxes
                  ? `Ellipse ${formatNumber(selectedAxes.semiMajorKm, 1)} × ${formatNumber(selectedAxes.semiMinorKm, 1)} km · area ${formatNumber(selectedAxes.areaKm2, 0)} km² · model score ${horizonPoint.confidencePercent}% (synthetic, not statistical)`
                  : ''
              }
            />
            <StatCard
              label="Forecast horizon"
              value={`${horizonPoint.hours} h`}
              icon={Clock}
              tone="success"
              hint={`${forecast.length} horizons from the latest fix · ${vesselObservations.length} observation(s) · shared forecast updated ${utcHourMinute(basePrediction?.generatedAt ?? prediction.generatedAt)} UTC`}
            />
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-12">
            <div className="min-w-0 space-y-4 xl:col-span-8">
              <Panel
                title="Predicted vessel trajectory"
                subtitle={`${vessel.name} · click a predicted waypoint or a step in the timeline`}
                icon={Navigation}
                actions={pending ? <Badge tone="warn">Preview · not applied</Badge> : undefined}
              >
                <MissionMap
                  vessels={snapshot.vessels}
                  observations={snapshot.observations}
                  predictions={mapPredictions}
                  environment={snapshot.environment}
                  focusVesselId={vessel.id}
                  assets={[]}
                  selectedHour={selectedPoint?.hours ?? null}
                  onSelectHour={setSelectedHour}
                  initialLayers={{ assets: false }}
                />
                {selectedPoint && selectedAxes && (
                  <div className="mt-4 grid gap-2 sm:grid-cols-4">
                    <DriftReadout label={`Predicted · +${selectedPoint.hours} h`} value={formatLatLon(selectedPoint.position, 3)} />
                    <DriftReadout label="ETA (UTC)" value={`${utcHourMinute(selectedPoint.eta)} · ${utcDateTime(selectedPoint.eta).split(' · ')[0]}`} />
                    <DriftReadout
                      label="Search ellipse (predicted)"
                      value={`${formatNumber(selectedAxes.semiMajorKm, 1)} × ${formatNumber(selectedAxes.semiMinorKm, 1)} km`}
                    />
                    <DriftReadout
                      label="Search area & drift"
                      value={`${formatNumber(selectedAxes.areaKm2, 0)} km² · ${formatNumber(selectedPoint.speedKnots, 1)} kn ${String(selectedPoint.headingDeg).padStart(3, '0')}°`}
                    />
                  </div>
                )}
              </Panel>

              <Panel
                title="Prediction timeline"
                subtitle="Click a step to select the forecast horizon · times in UTC"
                icon={Clock}
                bodyClassName="p-3 sm:p-4"
              >
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5" role="list">
                  {forecast.map((point) => {
                    const active = point.hours === selectedPoint?.hours;
                    const axes = ellipseAxesKm(point);
                    return (
                      <button
                        key={point.hours}
                        type="button"
                        role="listitem"
                        aria-pressed={active}
                        onClick={() => setSelectedHour(point.hours)}
                        className={cn(
                          'rounded-lg border px-3 py-2.5 text-left transition-colors',
                          active ? 'border-accent/50 bg-accent/[0.08]' : 'border-line bg-deep/60 hover:border-line-2 hover:bg-white/[0.03]',
                        )}
                      >
                        <div className="flex items-baseline justify-between gap-1.5">
                          <span className={cn('whitespace-nowrap font-mono text-[13px] font-semibold', active ? 'text-accent' : 'text-ink')}>+{point.hours}h</span>
                          <span className="whitespace-nowrap font-mono text-[10.5px] tabular-nums text-muted">{utcHourMinute(point.eta)}</span>
                        </div>
                        <p className="mt-1.5 whitespace-nowrap font-mono text-[11px] tabular-nums text-ink/85">{point.position.lat.toFixed(2)}° N</p>
                        <p className="whitespace-nowrap font-mono text-[11px] tabular-nums text-ink/85">{point.position.lon.toFixed(2)}° E</p>
                        <p className="mt-1 whitespace-nowrap text-[11px] text-muted">
                          ± {formatNumber(axes.radiusKm, 1)} km · {formatNumber(axes.areaKm2, 0)} km²
                        </p>
                        <ProgressBar
                          value={point.confidencePercent}
                          tone={point.confidencePercent >= 70 ? 'accent' : point.confidencePercent >= 50 ? 'warn' : 'danger'}
                          className="mt-2 h-1"
                        />
                        <p className="mt-1 text-[10.5px] text-muted">Model score {point.confidencePercent}% (synthetic)</p>
                      </button>
                    );
                  })}
                </div>
              </Panel>

              <Panel
                title="Future position estimation"
                subtitle="Predicted waypoints from the active model inputs"
                icon={Ruler}
                bodyClassName="p-0"
                actions={<Badge tone={pending ? 'warn' : 'muted'}>{pending ? 'What-if preview' : matchesEnv ? 'Simulated environment' : 'What-if applied'}</Badge>}
              >
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[880px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-wider text-muted">
                        <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Horizon</th>
                        <th scope="col" className="px-3 py-2.5 font-medium">ETA (UTC)</th>
                        <th scope="col" className="px-3 py-2.5 font-medium">Latitude</th>
                        <th scope="col" className="px-3 py-2.5 font-medium">Longitude</th>
                        <th scope="col" className="px-3 py-2.5 text-right font-medium">Radius</th>
                        <th scope="col" className="px-3 py-2.5 text-right font-medium">Ellipse (km)</th>
                        <th scope="col" className="px-3 py-2.5 text-right font-medium">Area (km²)</th>
                        <th scope="col" className="px-3 py-2.5 text-right font-medium">Speed</th>
                        <th scope="col" className="px-4 py-2.5 text-right font-medium sm:px-5">Model score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {prediction.points.map((point) => {
                        const axes = ellipseAxesKm(point);
                        return (
                          <tr key={point.hours} className={cn('transition-colors', point.hours === selectedPoint?.hours && point.hours > 0 ? 'bg-accent/[0.06]' : 'hover:bg-white/[0.02]')}>
                            <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs font-medium text-ink sm:px-5">{point.hours === 0 ? 'Now · estimated origin' : `+${point.hours} h`}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-muted">{point.hours === 0 ? '—' : utcDateTime(point.eta)}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums">{point.position.lat.toFixed(4)}° N</td>
                            <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums">{point.position.lon.toFixed(4)}° E</td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">± {formatNumber(axes.radiusKm, 1)} km</td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{point.hours === 0 ? '—' : `${formatNumber(axes.semiMajorKm, 1)} × ${formatNumber(axes.semiMinorKm, 1)}`}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{formatNumber(axes.areaKm2, 0)}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{point.hours === 0 ? '—' : `${formatNumber(point.speedKnots, 1)} kn`}</td>
                            <td
                              className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs tabular-nums sm:px-5"
                              title="Relative synthetic model score, not a statistical confidence level"
                            >
                              {point.confidencePercent}%
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="border-t border-white/[0.06] px-4 py-2.5 text-[11px] leading-relaxed text-muted/80 sm:px-5">
                  Search area is the uncertainty ellipse (semi-major × semi-minor). Model score is a relative synthetic indicator, not a validated
                  statistical confidence level. Initial uncertainty uses the latest fix accuracy (÷ √observation count); forecast error grows with
                  horizon and drift distance.
                </p>
              </Panel>
            </div>

            {/* Right column: inputs + position/velocity estimation */}
            <div className="min-w-0 space-y-4 xl:col-span-4">
              <Panel
                title="Drift model inputs"
                subtitle="Simulated environmental inputs for what-if analysis"
                icon={SlidersHorizontal}
                actions={inputsModifiedFromEnv ? <Badge tone="warn">Modified</Badge> : undefined}
              >
                <fieldset className="space-y-4">
                  <legend className="overline flex items-center gap-1.5 text-[10px] text-accent">
                    <Waves className="h-3.5 w-3.5" aria-hidden />
                    Ocean current (simulated)
                  </legend>
                  <SliderField
                    id="drift-current-speed"
                    label="Current speed"
                    value={inputs.currentSpeedKnots}
                    min={0}
                    max={3}
                    step={0.1}
                    display={`${formatNumber(inputs.currentSpeedKnots, 1)} kn`}
                    onChange={(v) => update({ currentSpeedKnots: v })}
                  />
                  <SliderField
                    id="drift-current-dir"
                    label="Current set (toward)"
                    value={Math.round(inputs.currentToDirectionDeg)}
                    min={0}
                    max={359}
                    step={1}
                    display={`${String(Math.round(inputs.currentToDirectionDeg)).padStart(3, '0')}° ${compassLabel(inputs.currentToDirectionDeg)}`}
                    onChange={(v) => update({ currentToDirectionDeg: v })}
                  />
                  <p className="text-[11px] leading-relaxed text-muted/80">
                    Sea surface temperature {formatNumber(snapshot.environment.current.seaSurfaceTempC, 1)} °C · source:{' '}
                    {snapshot.environment.source}
                  </p>
                </fieldset>

                <fieldset className="mt-5 space-y-4 border-t border-white/[0.06] pt-4">
                  <legend className="overline flex items-center gap-1.5 text-[10px] text-azure">
                    <Wind className="h-3.5 w-3.5" aria-hidden />
                    Wind (simulated)
                  </legend>
                  <SliderField
                    id="drift-wind-speed"
                    label="Wind speed"
                    value={inputs.windSpeedKnots}
                    min={0}
                    max={40}
                    step={1}
                    display={`${formatNumber(inputs.windSpeedKnots, 0)} kn`}
                    onChange={(v) => update({ windSpeedKnots: v })}
                  />
                  <SliderField
                    id="drift-wind-dir"
                    label="Wind from (meteorological)"
                    value={Math.round(windFrom)}
                    min={0}
                    max={359}
                    step={1}
                    display={`${String(Math.round(windFrom)).padStart(3, '0')}° ${compassLabel(windFrom)}`}
                    onChange={(v) => update({ windToDirectionDeg: normalizeDeg(v + 180) })}
                  />
                  <p className="text-[11px] leading-relaxed text-muted/80">
                    Wind blows toward {String(Math.round(inputs.windToDirectionDeg)).padStart(3, '0')}°{' '}
                    {compassLabel(inputs.windToDirectionDeg)} · gusts {snapshot.environment.wind.gustKmh} km/h in the reference environment.
                  </p>
                </fieldset>

                <fieldset className="mt-5 space-y-4 border-t border-white/[0.06] pt-4">
                  <legend className="overline flex items-center gap-1.5 text-[10px] text-success">
                    <Compass className="h-3.5 w-3.5" aria-hidden />
                    Vessel leeway
                  </legend>
                  <SliderField
                    id="drift-leeway"
                    label="Leeway coefficient"
                    value={inputs.leewayPercent}
                    min={1}
                    max={6}
                    step={0.5}
                    display={`${formatNumber(inputs.leewayPercent, 1)} % of wind`}
                    onChange={(v) => update({ leewayPercent: v })}
                  />
                  <p className="text-[11px] leading-relaxed text-muted/80">
                    Leeway drift = wind speed × leeway coefficient. A drifting fishing trawler with stowed nets uses about 3.5 % in this synthetic
                    model.
                  </p>
                </fieldset>

                <button
                  type="button"
                  className="btn btn-primary mt-4 w-full justify-center"
                  onClick={handleApply}
                  disabled={serviceMode === 'live' || !basePrediction || !pending}
                  title="Recalculate the shared forecast for this incident and update all pages"
                >
                  <Check className="h-4 w-4" aria-hidden />
                  {pending ? 'Apply to shared forecast' : 'Shared forecast is up to date'}
                </button>

                <Notice tone={pending ? 'warn' : 'accent'} icon={SlidersHorizontal} className="mt-3">
                  {pending
                    ? 'Preview only. Apply the inputs to update the shared forecast used by Mission Control, Maritime Tracking and Rescue Operations for this incident.'
                    : matchesEnv
                      ? 'The forecast uses the simulated environment inputs. Move a slider to test a what-if.'
                      : 'What-if inputs are applied to this incident’s shared forecast. Other incidents keep their own inputs and origin.'}
                </Notice>
              </Panel>

              <Panel
                title="Position & velocity"
                subtitle={`Measured · estimated · predicted (all simulated) · ${vessel.name}`}
                icon={Navigation}
              >
                <DataList>
                  <KeyValue label="Latest measured fix" mono>
                    {latestFix ? formatLatLon(latestFix, 4) : '—'}
                  </KeyValue>
                  <KeyValue label="Fix timestamp" mono>
                    {latestFix ? `${utcDateTime(latestFix.timestamp)} · ± ${formatNumber(latestFix.accuracyKm, 1)} km` : '—'}
                  </KeyValue>
                  <KeyValue label="Observation count" mono>
                    {vesselObservations.length}
                  </KeyValue>
                  <KeyValue label="Adaptive observation schedule" mono>
                    {beaconEnergy?.transmitting ? `${beaconEnergy.txIntervalSec} s TX · ${beaconEnergy.policyLabel}` : beaconEnergy?.policyLabel ?? '—'}
                  </KeyValue>
                  <KeyValue label="Mean / max observation gap" mono>
                    {gapStats.meanIntervalSec == null ? '—' : formatDuration(gapStats.meanIntervalSec)} /{' '}
                    {gapStats.maxGapSec == null ? '—' : formatDuration(gapStats.maxGapSec)}
                  </KeyValue>
                  <KeyValue label="Time since last observation" mono>
                    {gapStats.currentGapSec == null ? '—' : formatDuration(gapStats.currentGapSec)}
                  </KeyValue>
                  <KeyValue label="Uncertainty from observation gap" mono>
                    ± {formatNumber(gapStats.estimatedUncertaintyKm, 2)} km (synthetic)
                  </KeyValue>
                  <KeyValue label="Estimated velocity (measured fixes)" mono>
                    {velocity.basis === 'observations'
                      ? `${formatNumber(velocity.speedKnots, 1)} kn · ${String(velocity.headingDeg).padStart(3, '0')}° ${compassLabel(velocity.headingDeg)} (${velocity.observationCount} fixes)`
                      : 'Insufficient observations (need ≥ 2)'}
                  </KeyValue>
                  <KeyValue label="Estimated position (shared)" mono>
                    {formatLatLon(vessel.lastKnownPosition, 4)}
                  </KeyValue>
                  <KeyValue label="Position timestamp" mono>
                    {utcDateTime(vessel.lastKnownPosition.timestamp)}
                  </KeyValue>
                </DataList>

                <div className="mt-3 border-t border-white/[0.06] pt-3">
                  <p className="overline text-[10px]">Measured position fixes · simulated GNSS</p>
                  {vesselObservations.length === 0 ? (
                    <p className="mt-2 text-xs text-muted">No position observations yet.</p>
                  ) : (
                    <ul className="mt-2 space-y-1.5">
                      {vesselObservations.slice(0, 4).map((o, index) => (
                        <li key={o.id} className="flex items-baseline justify-between gap-2 text-xs">
                          <span className="font-mono tabular-nums text-ink/90">{formatLatLon(o, 3)}</span>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted">
                            {utcTime(o.timestamp)} UTC {index === 0 ? '· latest' : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="mt-3 border-t border-white/[0.06] pt-3">
                  <p className="overline text-[10px]">Predicted drift · inputs & search area</p>
                  <DataList className="mt-1">
                    <KeyValue label="Current vector (input)" mono>
                      {formatNumber(inputs.currentSpeedKnots, 1)} kn toward {String(Math.round(inputs.currentToDirectionDeg)).padStart(3, '0')}°
                    </KeyValue>
                    <KeyValue label="Wind vector (input)" mono>
                      {formatNumber(inputs.windSpeedKnots, 0)} kn toward {String(Math.round(inputs.windToDirectionDeg)).padStart(3, '0')}°
                    </KeyValue>
                    <KeyValue label="Leeway drift" mono>
                      {formatNumber(prediction.leewayDriftKnots, 1)} kn ({formatNumber(inputs.leewayPercent, 1)}% of wind)
                    </KeyValue>
                    <KeyValue label="Total drift vector" mono>
                      {formatNumber(prediction.totalDriftKnots, 1)} kn toward {String(prediction.driftHeadingDeg).padStart(3, '0')}°{' '}
                      {compassLabel(prediction.driftHeadingDeg)}
                    </KeyValue>
                    <KeyValue label={`Predicted position +${horizonPoint.hours} h`} mono>
                      {formatLatLon(horizonPoint.position, 4)}
                    </KeyValue>
                    <KeyValue label={`Search ellipse +${horizonPoint.hours} h`} mono>
                      {formatNumber(ellipseAxesKm(horizonPoint).semiMajorKm, 1)} × {formatNumber(ellipseAxesKm(horizonPoint).semiMinorKm, 1)} km
                    </KeyValue>
                    <KeyValue label={`Search area +${horizonPoint.hours} h`} mono>
                      {formatNumber(ellipseAxesKm(horizonPoint).areaKm2, 0)} km²
                    </KeyValue>
                    <KeyValue label="Initial uncertainty (fix)" mono>
                      ± {formatNumber(prediction.initialUncertaintyKm ?? 0.5, 2)} km
                    </KeyValue>
                    <KeyValue label="Forecast window" mono>
                      {formatDuration(horizonPoint.hours * 3600)} · generated {utcHourMinute(prediction.generatedAt)} UTC
                    </KeyValue>
                    <KeyValue label="Shared forecast updated" mono>
                      {basePrediction ? `${relativeTime(basePrediction.generatedAt)} (${utcHourMinute(basePrediction.generatedAt)} UTC)` : '—'}
                    </KeyValue>
                  </DataList>
                  <div className="mt-3 border-t border-white/[0.06] pt-3">
                    <p className="overline text-[10px]">Model assumptions</p>
                    <ul className="mt-2 space-y-1.5">
                      {prediction.assumptions.map((a) => (
                        <li key={a} className="flex gap-2 text-xs leading-relaxed text-muted">
                          <span aria-hidden className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-accent/70" />
                          {a}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </Panel>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function DriftReadout({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-line bg-deep px-3 py-2.5">
      <p className="overline text-[10px]">{label}</p>
      <p className="mt-1 font-mono text-[13px] font-medium tabular-nums text-ink">{value}</p>
    </div>
  );
}

function SliderField({
  id,
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-muted">
          {label}
        </label>
        <span className="font-mono text-xs font-medium tabular-nums text-accent">{display}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1.5 w-full cursor-pointer accent-accent"
      />
    </div>
  );
}
