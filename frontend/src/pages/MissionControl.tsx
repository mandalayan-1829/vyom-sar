import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  Eye,
  Gauge,
  Globe2,
  LifeBuoy,
  Map as MapIcon,
  Pause,
  Play,
  RadioTower,
  RotateCcw,
  SatelliteDish,
  Siren,
  Thermometer,
  Waves,
  Wind,
} from 'lucide-react';
import type { SarSnapshot, SimulationSpeed } from '../types';
import { PRIMARY_BEACON_ID, PRIMARY_MISSION_ID, PRIMARY_VESSEL_ID, STANDBY_BEACON_ID } from '../data/scenario';
import { useApp } from '../context/AppContext';
import { ellipseAxesKm } from '../utils/drift';
import { isMissionClosed } from '../utils/rescue';
import { observationsFor } from '../utils/estimation';
import { averageCurrentMa } from '../utils/power';
import { energyPolicyTone, energyStateFor } from '../utils/energy';
import { compassLabel } from '../utils/geo';
import { formatDuration, formatLatLon, formatNumber, relativeTime, severityLabel, severityTone, utcTime } from '../utils/format';
import { cn } from '../utils/cn';
import { SnapshotGate } from '../components/layout/SnapshotGate';
import { Badge, ToneDot } from '../components/ui/Badge';
import { DataList, KeyValue, ProgressBar, Segmented } from '../components/ui/Controls';
import { PageHeader } from '../components/ui/PageHeader';
import { Panel } from '../components/ui/Panel';
import { StatCard } from '../components/ui/StatCard';
import { MissionMap } from '../components/map/MissionMap';
import { CompassDial } from '../components/charts/CompassDial';

export default function MissionControl() {
  const { snapshot, running, setRunning, resetScenario, speed, setSpeed, simulateSos, serviceMode, connection } = useApp();
  const live = serviceMode === 'live';
  const [selectedHour, setSelectedHour] = useState<number>(6);
  const standbyBeacon = snapshot?.beacons.find((b) => b.id === STANDBY_BEACON_ID);

  return (
    <SnapshotGate title="Mission Control">
      {(snapshot) => (
        <>
          <PageHeader
            title="Mission Control"
            description={
              live
                ? 'Operational overview of distress data supplied by the configured backend. No direct satellite link is shown and simulation controls are disabled.'
                : 'Operational overview of the simulated distress case: MFV Sagarkanya, adrift in the Bay of Bengal with 7 crew and an active 406 MHz EPIRB alert.'
            }
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Segmented<SimulationSpeed>
                  ariaLabel="Simulation speed"
                  options={[
                    { value: 1, label: '1×' },
                    { value: 2, label: '2×' },
                    { value: 5, label: '5×' },
                  ]}
                  value={speed}
                  onChange={setSpeed}
                  disabled={live}
                />
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setRunning(!running)}
                  disabled={live}
                  title={live ? 'Simulation controls are disabled in live mode. The backend drives the data feed.' : undefined}
                >
                  {running ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
                  {running ? 'Pause' : 'Resume'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={simulateSos}
                  disabled={serviceMode === 'live' || !standbyBeacon || standbyBeacon.status !== 'standby'}
                  title={
                    live
                      ? 'Live mode: this command needs a backend endpoint (see docs/API_CONTRACT.md).'
                      : 'Activate the standby beacon and start a simulated SOS transmission'
                  }
                >
                  <Siren className="h-4 w-4" aria-hidden />
                  {standbyBeacon && standbyBeacon.status !== 'standby' ? 'SOS active' : 'Simulate SOS'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={resetScenario}
                  title={live ? 'Reload live data from the configured backend' : 'Restart the demonstration scenario'}
                >
                  <RotateCcw className="h-4 w-4" aria-hidden />
                  {live ? `Reload (${connection.state})` : 'Reset'}
                </button>
                <Link to="/tracking" className="btn btn-primary">
                  <Globe2 className="h-4 w-4" aria-hidden />
                  3D Globe
                </Link>
              </div>
            }
          />

          <MissionControlContent snapshot={snapshot} selectedHour={selectedHour} onSelectHour={setSelectedHour} />
        </>
      )}
    </SnapshotGate>
  );
}

function MissionControlContent({
  snapshot,
  selectedHour,
  onSelectHour,
}: {
  snapshot: SarSnapshot;
  selectedHour: number;
  onSelectHour: (hours: number) => void;
}) {
  const { decodeAndConfirm, serviceMode, selectedVesselId, setSelectedVesselId } = useApp();
  const live = serviceMode === 'live';
  const activeSignals = snapshot.distressSignals.filter((s) => s.status !== 'false-alarm' && !s.resolvedAt);
  const confirmed = activeSignals.filter((s) => s.status === 'confirmed').length;
  const unverified = activeSignals.length - confirmed;
  const distressBeacons = snapshot.beacons.filter((b) => b.status === 'distress').length;
  const testBeacons = snapshot.beacons.filter((b) => b.status === 'test').length;
  const activeMissions = snapshot.missions.filter((m) => !isMissionClosed(m.status));
  const primaryMission = snapshot.missions.find((m) => m.id === PRIMARY_MISSION_ID) ?? activeMissions[0];
  const primaryVessel = snapshot.vessels.find((v) => v.id === PRIMARY_VESSEL_ID) ?? snapshot.vessels[0];
  const primaryBeacon = snapshot.beacons.find((b) => b.id === PRIMARY_BEACON_ID) ?? snapshot.beacons[0];
  const focusVessel = snapshot.vessels.find((v) => v.id === selectedVesselId) ?? primaryVessel;
  const focusBeacon = snapshot.beacons.find((b) => b.vesselId === focusVessel.id) ?? primaryBeacon;
  const focusMission = snapshot.missions.find((m) => m.vesselId === focusVessel.id);
  const focusPrediction = snapshot.driftPredictions.find((p) => p.vesselId === focusVessel.id);
  const focusObservations = observationsFor(snapshot.observations, focusVessel.id, focusBeacon?.id);
  const latestFix = focusObservations[0] ?? null;
  const forecast = focusPrediction ? focusPrediction.points.filter((p) => p.hours > 0) : [];
  const selectedPoint = forecast.find((p) => p.hours === selectedHour) ?? forecast[forecast.length - 1];
  const selectedAxes = selectedPoint ? ellipseAxesKm(selectedPoint) : null;
  const nextAsset = primaryMission?.assets.filter((a) => a.status === 'en route').sort((a, b) => a.etaMinutes - b.etaMinutes)[0];
  const env = snapshot.environment;
  const windToward = (env.wind.fromDirectionDeg + 180) % 360;

  return (
    <div className="space-y-4">
      {/* KPI row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Active distress signals"
          value={activeSignals.length}
          icon={AlertTriangle}
          tone="danger"
          status={{ label: 'Response required', tone: 'danger', pulse: true }}
          hint={`${confirmed} confirmed · ${unverified} unverified weak burst`}
        />
        <StatCard
          label="Detected emergency beacons"
          value={snapshot.beacons.length}
          icon={RadioTower}
          tone="accent"
          hint={`${distressBeacons} in distress · ${testBeacons} test transmission`}
        />
        <StatCard
          label="Active rescue missions"
          value={activeMissions.length}
          icon={LifeBuoy}
          tone="azure"
          hint={
            primaryMission
              ? `${primaryMission.code} · ${primaryMission.title}${nextAsset ? ` · ${nextAsset.name} ETA ${Math.round(nextAsset.etaMinutes)} min` : ''}`
              : 'No mission open'
          }
        />
        <StatCard
          label="Payload receiver status"
          value={snapshot.receiver.status === 'online' ? 'Online' : snapshot.receiver.status === 'degraded' ? 'Degraded' : 'Offline'}
          icon={SatelliteDish}
          tone={snapshot.receiver.status === 'online' ? 'success' : 'warn'}
          status={{ label: snapshot.receiver.stationId, tone: 'success', pulse: snapshot.receiver.status === 'online' }}
          hint={live ? 'Configured live backend feed · no direct satellite link shown' : 'Ground payload replica · simulated feed · no live satellite'}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-12">
        {/* Left column: map + alerts */}
        <div className="min-w-0 space-y-4 xl:col-span-8">
          <Panel
            title="Tactical map · Bay of Bengal"
            subtitle={`Focus: ${focusVessel.name} · observed fixes, estimated position and predicted drift`}
            icon={MapIcon}
            actions={
              <div className="flex items-center gap-2">
                <label htmlFor="mc-focus-vessel" className="overline text-[10px] text-muted">
                  Focus incident
                </label>
                <select
                  id="mc-focus-vessel"
                  className="field max-w-[210px]"
                  value={focusVessel.id}
                  onChange={(e) => setSelectedVesselId(e.target.value)}
                >
                  {snapshot.vessels.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
            }
          >
            <MissionMap
              vessels={snapshot.vessels}
              observations={snapshot.observations}
              predictions={snapshot.driftPredictions}
              environment={env}
              focusVesselId={focusVessel.id}
              assets={focusMission?.assets}
              rescueAssets={snapshot.rescueAssets}
              selectedHour={selectedHour}
              onSelectHour={onSelectHour}
            />

            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              <MapReadout
                label="Estimated position"
                value={formatLatLon(focusVessel.lastKnownPosition)}
                meta={
                  latestFix
                    ? `±${formatNumber(latestFix.accuracyKm, 1)} km · measured fix ${relativeTime(latestFix.timestamp)} · ${focusObservations.length} fixes`
                    : `±${formatNumber(focusVessel.lastKnownPosition.accuracyKm, 1)} km · ${relativeTime(focusVessel.lastKnownPosition.timestamp)} · no fix yet`
                }
                tone="danger"
              />
              <MapReadout
                label={`Predicted position · +${selectedPoint?.hours ?? 0} h`}
                value={selectedPoint ? formatLatLon(selectedPoint.position) : '—'}
                meta={
                  selectedPoint && focusPrediction
                    ? `ETA ${utcTime(selectedPoint.eta)} UTC · ${formatNumber(selectedPoint.speedKnots, 1)} kn toward ${String(selectedPoint.headingDeg).padStart(3, '0')}° ${compassLabel(selectedPoint.headingDeg)} · forecast ${relativeTime(focusPrediction.generatedAt)}`
                    : 'No forecast available'
                }
                tone="accent"
              />
              <MapReadout
                label="Search area ellipse"
                value={selectedPoint ? `± ${formatNumber(selectedPoint.uncertaintyKm, 1)} km` : '—'}
                meta={
                  selectedPoint && selectedAxes
                    ? `${formatNumber(selectedAxes.semiMajorKm, 1)} × ${formatNumber(selectedAxes.semiMinorKm, 1)} km · ${formatNumber(selectedAxes.areaKm2, 0)} km² · model score ${selectedPoint.confidencePercent}% (synthetic, not statistical)`
                    : 'No forecast available'
                }
                tone="azure"
              />
            </div>
          </Panel>

          <Panel
            title="Recent distress alerts"
            subtitle={live ? 'Decoded 406 MHz alerts · supplied by the configured backend' : 'Decoded 406 MHz alerts · simulated payload replica'}
            icon={AlertTriangle}
            bodyClassName="p-0"
            actions={<Badge tone="muted">{snapshot.distressSignals.length} alerts</Badge>}
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead>
                  <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-wider text-muted">
                    <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Alert</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Beacon</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Severity</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Received (UTC)</th>
                    <th scope="col" className="px-4 py-2.5 text-right font-medium sm:px-5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {snapshot.distressSignals.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-sm text-muted">
                        No distress alerts received.
                      </td>
                    </tr>
                  )}
                  {snapshot.distressSignals.map((signal) => {
                    const vessel = snapshot.vessels.find((v) => v.id === signal.vesselId);
                    return (
                      <tr key={signal.id} className="align-top transition-colors hover:bg-white/[0.02]">
                        <td className="px-4 py-3 sm:px-5">
                          <div className="flex items-start gap-2.5">
                            <ToneDot tone={severityTone(signal.severity)} pulse={signal.status === 'confirmed'} className="mt-1.5" />
                            <div className="min-w-0">
                              <p className="font-medium leading-tight text-ink">
                                {signal.category}
                                <span className="ml-2 font-mono text-[11px] font-normal text-muted">{signal.id}</span>
                              </p>
                              <p className="mt-1 max-w-[340px] text-xs leading-relaxed text-muted">
                                {vessel ? `${vessel.name} · ${vessel.crewCount} crew · ` : ''}
                                {signal.summary}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-ink/90">{signal.beaconId}</td>
                        <td className="px-3 py-3">
                          <Badge tone={severityTone(signal.severity)}>{severityLabel(signal.severity)}</Badge>
                        </td>
                        <td className="px-3 py-3">
                          <Badge tone={signal.resolvedAt ? 'muted' : signal.status === 'confirmed' ? 'success' : signal.status === 'unverified' ? 'warn' : 'muted'}>
                            {signal.resolvedAt ? 'Resolved' : signal.status === 'confirmed' ? 'Confirmed' : signal.status === 'unverified' ? 'Unverified' : 'False alarm'}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right">
                          <p className="font-mono text-xs tabular-nums text-ink">{utcTime(signal.receivedAt)}</p>
                          <p className="mt-0.5 text-[11px] text-muted">{relativeTime(signal.receivedAt)}</p>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right sm:px-5">
                          {signal.status === 'unverified' ? (
                            <button
                              type="button"
                              className="btn btn-primary"
                              onClick={() => {
                                if (signal.vesselId) setSelectedVesselId(signal.vesselId);
                                decodeAndConfirm(signal.id);
                              }}
                              disabled={serviceMode === 'live'}
                              title="Decode the received frame and confirm this alert"
                            >
                              Decode and Confirm
                            </button>
                          ) : (
                            <span className="text-[11px] text-muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>

        {/* Right column: environment, beacons, events */}
        <div className="min-w-0 space-y-4 xl:col-span-4">
          <Panel title="Environmental conditions" subtitle="Wind and ocean current at the search datum" icon={Wind}>
            <div className="flex items-center gap-4">
              <CompassDial
                size={116}
                markers={[
                  { towardDeg: windToward, color: '#3B82F6', label: 'Wind' },
                  { towardDeg: env.current.toDirectionDeg, color: '#00D4FF', label: 'Current' },
                ]}
              />
              <DataList className="min-w-0 flex-1">
                <KeyValue label="Wind">
                  <span className="inline-flex items-center gap-1.5">
                    <ToneDot tone="azure" />
                    {formatNumber(env.wind.speedKnots, 0)} kn
                  </span>
                </KeyValue>
                <KeyValue label="Wind from / toward" mono>
                  {String(env.wind.fromDirectionDeg).padStart(3, '0')}° {env.wind.fromLabel} → {String(windToward).padStart(3, '0')}° {compassLabel(windToward)}
                </KeyValue>
                <KeyValue label="Ocean current">
                  <span className="inline-flex items-center gap-1.5">
                    <ToneDot tone="accent" />
                    {formatNumber(env.current.speedKnots, 1)} kn
                  </span>
                </KeyValue>
                <KeyValue label="Current toward" mono>
                  {String(env.current.toDirectionDeg).padStart(3, '0')}° {env.current.toLabel}
                </KeyValue>
              </DataList>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2">
              <EnvTile icon={Waves} label="Wave height" value={`${formatNumber(env.waveHeightM, 1)} m`} />
              <EnvTile icon={Eye} label="Visibility" value={`${formatNumber(env.visibilityKm, 0)} km`} />
              <EnvTile icon={Thermometer} label="Sea surface" value={`${formatNumber(env.current.seaSurfaceTempC, 1)} °C`} />
              <EnvTile icon={Gauge} label="Pressure" value={`${env.pressureHpa} hPa`} />
              <EnvTile icon={Wind} label="Gusts" value={`${env.wind.gustKmh} km/h`} />
              <EnvTile icon={Thermometer} label="Air temp" value={`${formatNumber(env.airTempC, 1)} °C`} />
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted/80">
              {env.source} · observed {relativeTime(env.observedAt)} · valid {env.validForHours} h
            </p>
          </Panel>

          <Panel
            title="Beacon battery status"
            subtitle="Estimated from the synthetic power model"
            icon={BatteryCharging}
            actions={<Badge tone="warn">Estimates</Badge>}
          >
            <ul className="divide-y divide-white/[0.05]">
              {snapshot.beacons.map((beacon) => {
                const vessel = snapshot.vessels.find((v) => v.id === beacon.vesselId);
                const energyState = energyStateFor(snapshot, beacon.id);
                const soc = energyState?.batteryPercent ?? beacon.batteryPercent;
                const threshold = snapshot.energy?.config.lowBatteryThresholdPercent ?? 25;
                const avgMa = averageCurrentMa(beacon.txIntervalSec, beacon.burstDurationMs);
                const remainingHours = energyState?.estimatedRemainingHours ?? (beacon.batteryCapacityMah / avgMa) * (beacon.batteryPercent / 100);
                const tone = soc >= 50 ? 'accent' : soc >= threshold ? 'warn' : 'danger';
                const lowBattery = soc <= threshold;
                return (
                  <li key={beacon.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="truncate text-[13px] font-medium text-ink">
                        {vessel?.name ?? 'Test beacon'} <span className="font-mono text-[11px] font-normal text-muted">· {beacon.shortId} {beacon.kind}</span>
                      </p>
                      <span className={cn('tnum shrink-0 font-mono text-sm font-semibold', tone === 'danger' ? 'text-danger' : tone === 'warn' ? 'text-warn' : 'text-accent')}>
                        {Math.round(soc)}%
                      </span>
                    </div>
                    <ProgressBar value={soc} tone={tone} className="mt-2" label={`${beacon.id} battery`} />
                    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                      <Badge tone={beacon.status === 'distress' ? 'danger' : beacon.status === 'test' ? 'warn' : 'muted'} dot pulse={beacon.status === 'distress'}>
                        {beacon.status === 'distress' ? 'Distress · active' : beacon.status === 'test' ? 'Test mode' : beacon.status}
                      </Badge>
                      {energyState && (
                        <Badge tone={energyPolicyTone(energyState.policy)} dot pulse={energyState.transmitting && !energyState.depleted}>
                          {energyState.policyLabel}
                        </Badge>
                      )}
                      {lowBattery && (
                        <Badge tone="danger" title={`Low-battery threshold is ${threshold}%`}>
                          Low battery
                        </Badge>
                      )}
                      <span>est. {formatDuration(remainingHours * 3600)} left</span>
                      <span aria-hidden>·</span>
                      <span>next burst {energyState?.transmitting ? `${beacon.nextTransmissionSec} s` : '—'}</span>
                    </p>
                    {energyState && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-muted/80">
                        {energyState.policyExplanation}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-[11px] leading-relaxed text-muted/80">
              {live
                ? 'Battery level, policy and estimated life are supplied by the backend snapshot. This frontend does not verify them as hardware measurements.'
                : 'Battery level, policy and estimated life come from the configurable synthetic energy model. Not a hardware measurement.'}
            </p>
          </Panel>

          <Panel
            title="System event feed"
            subtitle={live ? 'Newest first · backend-supplied events' : 'Newest first · simulated sources'}
            icon={Activity}
            actions={<Badge tone="muted">{snapshot.events.length} events</Badge>}
          >
            <ol className="max-h-[420px] space-y-0 overflow-y-auto pr-1" aria-live="polite">
              {snapshot.events.length === 0 && <li className="py-6 text-center text-xs text-muted">No events recorded.</li>}
              {snapshot.events.map((event) => (
                <li key={event.id} className="flex gap-3 border-b border-white/[0.05] py-2.5 last:border-0">
                  <div className="flex w-14 shrink-0 flex-col items-start gap-1.5">
                    <span className="font-mono text-[11px] tabular-nums text-muted">{utcTime(event.timestamp)}</span>
                    <Badge tone={severityTone(event.severity)} className="px-1.5 py-0 text-[10px] leading-4">
                      {event.category}
                    </Badge>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] leading-snug text-ink/90">{event.message}</p>
                    <p className="mt-0.5 text-[11px] text-muted/80">{event.source}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
      </div>

      <p className="text-[11px] leading-relaxed text-muted/70">
        {live
          ? `Primary beacon ${primaryBeacon.id} · ${primaryBeacon.protocol}. Positions, beacons and assets come from the configured backend snapshot. This frontend does not verify them as measured satellite data.`
          : `Primary beacon ${primaryBeacon.id} · ${primaryBeacon.protocol}. Positions, beacons and assets are synthetic values produced by the ground payload replica for demonstration.`}
      </p>
    </div>
  );
}

function MapReadout({ label, value, meta, tone }: { label: string; value: string; meta: string; tone: 'danger' | 'accent' | 'azure' }) {
  const border: Record<typeof tone, string> = {
    danger: 'border-l-danger',
    accent: 'border-l-accent',
    azure: 'border-l-azure',
  };
  return (
    <div className={cn('rounded-md border border-line border-l-2 bg-deep px-3 py-2.5', border[tone])}>
      <p className="overline text-[10px]">{label}</p>
      <p className="mt-1 font-mono text-[13px] font-medium tabular-nums text-ink">{value}</p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted">{meta}</p>
    </div>
  );
}

function EnvTile({ icon: Icon, label, value }: { icon: typeof Wind; label: string; value: string }) {
  return (
    <div className="rounded-md border border-line bg-deep px-2.5 py-2">
      <p className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-wider text-muted">
        <Icon className="h-3 w-3 shrink-0" aria-hidden />
        <span className="truncate">{label}</span>
      </p>
      <p className="mt-1 font-mono text-[13px] font-medium tabular-nums text-ink">{value}</p>
    </div>
  );
}
