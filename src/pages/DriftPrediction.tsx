import { useMemo, useState } from 'react';
import { Clock, Compass, Navigation, RotateCcw, Ruler, SlidersHorizontal, Waves, Wind } from 'lucide-react';
import type { DriftInputs, DriftPrediction as DriftPredictionModel, SarSnapshot } from '../types';
import { PRIMARY_VESSEL_ID } from '../data/scenario';
import { compassLabel, normalizeDeg } from '../utils/geo';
import { computeDriftPrediction, DEFAULT_CONFIDENCE, DEFAULT_UNCERTAINTY_KM } from '../utils/drift';
import { cn } from '../utils/cn';
import { formatDuration, formatLatLon, formatNumber, utcDateTime, utcHourMinute } from '../utils/format';
import { SnapshotGate } from '../components/layout/SnapshotGate';
import { Badge } from '../components/ui/Badge';
import { DataList, KeyValue, Notice, ProgressBar } from '../components/ui/Controls';
import { PageHeader } from '../components/ui/PageHeader';
import { Panel } from '../components/ui/Panel';
import { StatCard } from '../components/ui/StatCard';
import { EmptyState } from '../components/ui/States';
import { MissionMap } from '../components/map/MissionMap';

const HOURS = [0, 1, 3, 6, 12, 18, 24];

function initialInputs(snapshot: SarSnapshot): DriftInputs {
  const prediction = snapshot.driftPredictions.find((p) => p.vesselId === PRIMARY_VESSEL_ID);
  return {
    currentSpeedKnots: snapshot.environment.current.speedKnots,
    currentToDirectionDeg: snapshot.environment.current.toDirectionDeg,
    windSpeedKnots: snapshot.environment.wind.speedKnots,
    windToDirectionDeg: normalizeDeg(snapshot.environment.wind.fromDirectionDeg + 180),
    leewayPercent: prediction?.leewayPercent ?? 3.5,
  };
}

export default function DriftPrediction() {
  return (
    <SnapshotGate title="Drift Prediction">
      {(snapshot) => <DriftPredictionContent snapshot={snapshot} />}
    </SnapshotGate>
  );
}

function DriftPredictionContent({ snapshot }: { snapshot: SarSnapshot }) {
  const vessel = snapshot.vessels.find((v) => v.id === PRIMARY_VESSEL_ID) ?? snapshot.vessels[0];
  const basePrediction = snapshot.driftPredictions.find((p) => p.vesselId === vessel.id);
  const modelDefaults = useMemo(() => initialInputs(snapshot), [snapshot]);

  const [inputs, setInputs] = useState<DriftInputs>(() => initialInputs(snapshot));
  const [selectedHour, setSelectedHour] = useState<number>(12);
  const [generatedAt] = useState<string>(() => new Date().toISOString());

  const update = (patch: Partial<DriftInputs>) => setInputs((prev) => ({ ...prev, ...patch }));

  const prediction: DriftPredictionModel | undefined = useMemo(() => {
    if (!basePrediction) return undefined;
    return computeDriftPrediction(
      {
        vesselId: vessel.id,
        beaconId: basePrediction.beaconId,
        generatedAt,
        model: 'Leeway ensemble · what-if inputs (synthetic)',
        modelVersion: basePrediction.modelVersion,
        origin: { lat: vessel.lastKnownPosition.lat, lon: vessel.lastKnownPosition.lon },
        hours: HOURS,
        uncertaintyKm: DEFAULT_UNCERTAINTY_KM,
        confidencePercent: DEFAULT_CONFIDENCE,
        assumptions: basePrediction.assumptions,
      },
      inputs,
      new Date(),
    );
  }, [basePrediction, generatedAt, inputs, vessel.id, vessel.lastKnownPosition.lat, vessel.lastKnownPosition.lon]);

  const forecast = prediction ? prediction.points.filter((p) => p.hours > 0) : [];
  const selectedPoint = forecast.find((p) => p.hours === selectedHour) ?? forecast[forecast.length - 1];
  const horizonPoint = forecast[forecast.length - 1];
  const mapPredictions = prediction
    ? [prediction, ...snapshot.driftPredictions.filter((p) => p.vesselId !== vessel.id)]
    : snapshot.driftPredictions;
  const windFrom = normalizeDeg(inputs.windToDirectionDeg + 180);
  const isModified = JSON.stringify(inputs) !== JSON.stringify(modelDefaults);

  return (
    <>
      <PageHeader
        title="Drift Prediction"
        description="Predicted drift of the distressed vessel from ocean current and wind leeway. Change the inputs to test a what-if scenario. The model is a simplified synthetic leeway model for demonstration, not a certified SAR drift system."
        actions={
          isModified ? (
            <button type="button" className="btn btn-ghost" onClick={() => setInputs(modelDefaults)}>
              <RotateCcw className="h-4 w-4" aria-hidden />
              Reset to model values
            </button>
          ) : (
            <Badge tone="success" dot>
              Inputs match current environment model
            </Badge>
          )
        }
      />

      {!prediction || !horizonPoint ? (
        <div className="surface p-6">
          <EmptyState icon={Navigation} title="No drift prediction available" message="The selected vessel has no drift forecast in the current snapshot." />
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
              hint={`Current ${formatNumber(inputs.currentSpeedKnots, 1)} kn + leeway ${formatNumber(prediction.leewayDriftKnots, 1)} kn (${formatNumber(inputs.leewayPercent, 1)}% of wind)`}
            />
            <StatCard
              label="Drift direction"
              value={`${String(prediction.driftHeadingDeg).padStart(3, '0')}°`}
              unit={compassLabel(prediction.driftHeadingDeg)}
              icon={Compass}
              tone="azure"
              hint={`Vector sum of current toward ${String(inputs.currentToDirectionDeg).padStart(3, '0')}° and wind toward ${String(Math.round(inputs.windToDirectionDeg)).padStart(3, '0')}°`}
            />
            <StatCard
              label={`Search radius · +${horizonPoint.hours} h`}
              value={`± ${formatNumber(horizonPoint.uncertaintyKm, 1)}`}
              unit="km"
              icon={Ruler}
              tone="warn"
              hint={`Ensemble spread at ${horizonPoint.confidencePercent}% confidence · +6 h radius ± ${formatNumber(forecast.find((p) => p.hours === 6)?.uncertaintyKm ?? 0, 1)} km`}
            />
            <StatCard
              label="Forecast horizon"
              value={`${horizonPoint.hours} h`}
              icon={Clock}
              tone="success"
              hint={`${forecast.length} forecast waypoints from the last known position · ETA ${utcHourMinute(horizonPoint.eta)} UTC`}
            />
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-12">
            <div className="min-w-0 space-y-4 xl:col-span-8">
              <Panel
                title="Predicted vessel trajectory"
                subtitle={`${vessel.name} · click a waypoint on the chart or a step in the timeline`}
                icon={Navigation}
              >
                <MissionMap
                  vessels={snapshot.vessels}
                  predictions={mapPredictions}
                  environment={snapshot.environment}
                  focusVesselId={vessel.id}
                  assets={[]}
                  selectedHour={selectedPoint?.hours ?? null}
                  onSelectHour={setSelectedHour}
                  initialLayers={{ assets: false }}
                />
                {selectedPoint && (
                  <div className="mt-4 grid gap-2 sm:grid-cols-4">
                    <DriftReadout label={`Selected · +${selectedPoint.hours} h`} value={formatLatLon(selectedPoint.position, 3)} />
                    <DriftReadout label="ETA (UTC)" value={`${utcHourMinute(selectedPoint.eta)} · ${utcDateTime(selectedPoint.eta).split(' · ')[0]}`} />
                    <DriftReadout label="Uncertainty radius" value={`± ${formatNumber(selectedPoint.uncertaintyKm, 1)} km`} />
                    <DriftReadout
                      label="Velocity estimate"
                      value={`${formatNumber(selectedPoint.speedKnots, 1)} kn · ${String(selectedPoint.headingDeg).padStart(3, '0')}° ${compassLabel(selectedPoint.headingDeg)}`}
                    />
                  </div>
                )}
              </Panel>

              <Panel
                title="Prediction timeline"
                subtitle="Click a step to select the forecast datum · times in UTC"
                icon={Clock}
                bodyClassName="p-3 sm:p-4"
              >
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7" role="list">
                  {forecast.map((point) => {
                    const active = point.hours === selectedPoint?.hours;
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
                        <p className="mt-1 whitespace-nowrap text-[11px] text-muted">± {formatNumber(point.uncertaintyKm, 1)} km</p>
                        <ProgressBar value={point.confidencePercent} tone={point.confidencePercent >= 70 ? 'accent' : point.confidencePercent >= 50 ? 'warn' : 'danger'} className="mt-2 h-1" />
                        <p className="mt-1 text-[10.5px] text-muted">{point.confidencePercent}% confidence</p>
                      </button>
                    );
                  })}
                </div>
              </Panel>

              <Panel
                title="Future position estimation"
                subtitle="Waypoint table from the active what-if model"
                icon={Ruler}
                bodyClassName="p-0"
                actions={<Badge tone={isModified ? 'warn' : 'muted'}>{isModified ? 'What-if inputs' : 'Model inputs'}</Badge>}
              >
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[660px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-wider text-muted">
                        <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Horizon</th>
                        <th scope="col" className="px-3 py-2.5 font-medium">ETA (UTC)</th>
                        <th scope="col" className="px-3 py-2.5 font-medium">Latitude</th>
                        <th scope="col" className="px-3 py-2.5 font-medium">Longitude</th>
                        <th scope="col" className="px-3 py-2.5 text-right font-medium">Uncertainty radius</th>
                        <th scope="col" className="px-3 py-2.5 text-right font-medium">Speed</th>
                        <th scope="col" className="px-4 py-2.5 text-right font-medium sm:px-5">Confidence</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {prediction.points.map((point) => (
                        <tr key={point.hours} className={cn('transition-colors', point.hours === selectedPoint?.hours && point.hours > 0 ? 'bg-accent/[0.06]' : 'hover:bg-white/[0.02]')}>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs font-medium text-ink sm:px-5">{point.hours === 0 ? 'Now · last known' : `+${point.hours} h`}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-muted">{point.hours === 0 ? '—' : utcDateTime(point.eta)}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums">{point.position.lat.toFixed(4)}° N</td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs tabular-nums">{point.position.lon.toFixed(4)}° E</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">± {formatNumber(point.uncertaintyKm, 1)} km</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{point.hours === 0 ? '—' : `${formatNumber(point.speedKnots, 1)} kn`}</td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs tabular-nums sm:px-5">{point.confidencePercent}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </div>

            {/* Right column: inputs + position/velocity estimation */}
            <div className="min-w-0 space-y-4 xl:col-span-4">
              <Panel
                title="Drift model inputs"
                subtitle="Adjust to test a what-if scenario"
                icon={SlidersHorizontal}
                actions={isModified ? <Badge tone="warn">Modified</Badge> : undefined}
              >
                <fieldset className="space-y-4">
                  <legend className="overline flex items-center gap-1.5 text-[10px] text-accent">
                    <Waves className="h-3.5 w-3.5" aria-hidden />
                    Ocean current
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
                    value={inputs.currentToDirectionDeg}
                    min={0}
                    max={359}
                    step={1}
                    display={`${String(inputs.currentToDirectionDeg).padStart(3, '0')}° ${compassLabel(inputs.currentToDirectionDeg)}`}
                    onChange={(v) => update({ currentToDirectionDeg: v })}
                  />
                  <p className="text-[11px] leading-relaxed text-muted/80">
                    Sea surface temperature {formatNumber(snapshot.environment.current.seaSurfaceTempC, 1)} °C · source: {snapshot.environment.source}
                  </p>
                </fieldset>

                <fieldset className="mt-5 space-y-4 border-t border-white/[0.06] pt-4">
                  <legend className="overline flex items-center gap-1.5 text-[10px] text-azure">
                    <Wind className="h-3.5 w-3.5" aria-hidden />
                    Wind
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
                    Wind blows toward {String(Math.round(inputs.windToDirectionDeg)).padStart(3, '0')}° {compassLabel(inputs.windToDirectionDeg)} · gusts{' '}
                    {snapshot.environment.wind.gustKmh} km/h in the reference model.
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
                    Leeway drift = wind speed × leeway coefficient. A drifting fishing trawler with stowed nets uses about 3.5 % in this synthetic model.
                  </p>
                </fieldset>

                <Notice tone="warn" icon={SlidersHorizontal} className="mt-4">
                  What-if changes are local to this page. They do not change the shared mission forecast on Mission Control.
                </Notice>
              </Panel>

              <Panel title="Position & velocity estimation" subtitle={`Model ${prediction.modelVersion} · generated ${utcHourMinute(prediction.generatedAt)} UTC`} icon={Navigation}>
                <DataList>
                  <KeyValue label="Last known position" mono>{formatLatLon(vessel.lastKnownPosition, 4)}</KeyValue>
                  <KeyValue label="Position timestamp" mono>{utcDateTime(vessel.lastKnownPosition.timestamp)}</KeyValue>
                  <KeyValue label="Vessel speed (observed)" mono>{formatNumber(vessel.speedKnots, 1)} kn · heading {String(vessel.headingDeg).padStart(3, '0')}°</KeyValue>
                  <KeyValue label="Current vector" mono>{formatNumber(inputs.currentSpeedKnots, 1)} kn toward {String(inputs.currentToDirectionDeg).padStart(3, '0')}°</KeyValue>
                  <KeyValue label="Leeway drift" mono>{formatNumber(prediction.leewayDriftKnots, 1)} kn toward {String(Math.round(inputs.windToDirectionDeg)).padStart(3, '0')}°</KeyValue>
                  <KeyValue label="Total drift vector" mono>{formatNumber(prediction.totalDriftKnots, 1)} kn toward {String(prediction.driftHeadingDeg).padStart(3, '0')}° {compassLabel(prediction.driftHeadingDeg)}</KeyValue>
                  <KeyValue label={`Predicted position +${horizonPoint.hours} h`} mono>{formatLatLon(horizonPoint.position, 4)}</KeyValue>
                  <KeyValue label="Distance drifted in 24 h" mono>{formatNumber(prediction.totalDriftKnots * 1.852 * horizonPoint.hours, 1)} km</KeyValue>
                  <KeyValue label="Forecast window" mono>{formatDuration(horizonPoint.hours * 3600)}</KeyValue>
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
