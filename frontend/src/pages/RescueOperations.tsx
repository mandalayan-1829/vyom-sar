import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Anchor,
  Check,
  ClipboardList,
  Download,
  LifeBuoy,
  MapPin,
  Navigation,
  Phone,
  Plane,
  Radio,
  Send,
  Ship,
  ShieldCheck,
  Siren,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { MissionAssetType, MissionStatus, SarSnapshot } from '../types';
import { PRIMARY_MISSION_ID } from '../data/scenario';
import { useApp } from '../context/AppContext';
import { ellipseAxesKm } from '../utils/drift';
import { observationsFor } from '../utils/estimation';
import { energyPolicyTone, energyStateFor } from '../utils/energy';
import { cn } from '../utils/cn';
import {
  assetSuitabilityLabel,
  buildMissionSummary,
  isMissionClosed,
  recommendAssets,
  summaryToCsv,
} from '../utils/rescue';
import {
  formatDuration,
  formatLatLon,
  formatNumber,
  relativeTime,
  severityLabel,
  severityTone,
  utcDateTime,
  utcHourMinute,
  utcTime,
} from '../utils/format';
import { SnapshotGate } from '../components/layout/SnapshotGate';
import { Badge } from '../components/ui/Badge';
import { DataList, KeyValue } from '../components/ui/Controls';
import { PageHeader } from '../components/ui/PageHeader';
import { Panel } from '../components/ui/Panel';
import { StatCard } from '../components/ui/StatCard';
import { EmptyState } from '../components/ui/States';

const MISSION_STATUS: Record<MissionStatus, { label: string; tone: 'accent' | 'azure' | 'warn' | 'muted' | 'success' }> = {
  'awaiting-assignment': { label: 'Awaiting assignment', tone: 'warn' },
  'asset-assigned': { label: 'Asset assigned', tone: 'azure' },
  dispatched: { label: 'Dispatched', tone: 'accent' },
  'en-route': { label: 'En route', tone: 'accent' },
  searching: { label: 'Searching', tone: 'azure' },
  'rescue-confirmed': { label: 'Rescue confirmed', tone: 'success' },
  resolved: { label: 'Resolved', tone: 'success' },
  // Legacy Phase 1 statuses kept for compatibility.
  active: { label: 'Active', tone: 'accent' },
  coordinating: { label: 'Coordinating', tone: 'warn' },
  standby: { label: 'Standby', tone: 'muted' },
  complete: { label: 'Complete', tone: 'success' },
};

const LIFECYCLE_STEPS: { status: MissionStatus; label: string }[] = [
  { status: 'awaiting-assignment', label: 'Awaiting assignment' },
  { status: 'asset-assigned', label: 'Asset assigned' },
  { status: 'dispatched', label: 'Dispatched' },
  { status: 'en-route', label: 'En route' },
  { status: 'searching', label: 'Searching' },
  { status: 'rescue-confirmed', label: 'Rescue confirmed' },
  { status: 'resolved', label: 'Resolved' },
];

const STAGE_INDEX: Record<string, number> = {
  'awaiting-assignment': 0,
  active: 0,
  coordinating: 0,
  standby: 0,
  'asset-assigned': 1,
  dispatched: 2,
  'en-route': 3,
  searching: 4,
  'rescue-confirmed': 5,
  resolved: 6,
  complete: 6,
};

const ASSET_TYPE: Record<MissionAssetType, { label: string; icon: LucideIcon }> = {
  'patrol-vessel': { label: 'Patrol vessel', icon: ShieldCheck },
  helicopter: { label: 'Rescue helicopter', icon: Plane },
  'assistance-vessel': { label: 'Assistance vessel', icon: Anchor },
  ship: { label: 'Ship', icon: Ship },
  aircraft: { label: 'Aircraft', icon: Plane },
  'fishing-vessel': { label: 'Fishing vessel', icon: Anchor },
};

const ASSET_STATUS_TONE = {
  available: 'success',
  assigned: 'warn',
  'en route': 'azure',
  'on scene': 'success',
  returning: 'warn',
  unavailable: 'muted',
} as const;

type PendingAction = {
  kind: 'assign' | 'unassign' | 'dispatch' | 'confirm' | 'resolve';
  assetId?: string;
  title: string;
  detail: string;
  confirmLabel: string;
  tone: 'accent' | 'warn' | 'success' | 'danger';
};

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export default function RescueOperations() {
  return (
    <SnapshotGate title="Rescue Operations">
      {(snapshot) => <RescueOperationsContent snapshot={snapshot} />}
    </SnapshotGate>
  );
}

function RescueOperationsContent({ snapshot }: { snapshot: SarSnapshot }) {
  const {
    selectedVesselId,
    setSelectedVesselId,
    serviceMode,
    assignAsset,
    unassignAsset,
    dispatchMission,
    confirmRescue,
    resolveMission,
  } = useApp();
  const [selectedMissionId, setSelectedMissionId] = useState<string>(
    snapshot.missions.some((m) => m.id === PRIMARY_MISSION_ID) ? PRIMARY_MISSION_ID : snapshot.missions[0]?.id ?? '',
  );
  const [pending, setPending] = useState<PendingAction | null>(null);

  const openMissions = snapshot.missions.filter((m) => !isMissionClosed(m.status));
  // Shared incident selection drives the mission when the selected vessel has one.
  const mission =
    snapshot.missions.find((m) => m.vesselId === selectedVesselId) ??
    snapshot.missions.find((m) => m.id === selectedMissionId) ??
    openMissions[0] ??
    snapshot.missions[0];
  const fleet = snapshot.rescueAssets ?? [];
  const assetsCommitted = fleet.filter((a) => a.assignedMissionId && openMissions.some((m) => m.id === a.assignedMissionId)).length;
  const crewAtRisk = openMissions.reduce((sum, m) => sum + (snapshot.vessels.find((v) => v.id === m.vesselId)?.crewCount ?? 0), 0);

  if (!mission) {
    return (
      <>
        <PageHeader title="Rescue Operations" description="Active emergency missions, tasked assets and coordination status." />
        <div className="surface p-6">
          <EmptyState icon={LifeBuoy} title="No rescue missions" message="No mission is open in the current snapshot. A new mission is created when a distress alert is confirmed." />
        </div>
      </>
    );
  }

  const vessel = snapshot.vessels.find((v) => v.id === mission.vesselId);
  const signal = snapshot.distressSignals.find((s) => s.id === mission.signalId);
  const beacon = signal ? snapshot.beacons.find((b) => b.id === signal.beaconId) : snapshot.beacons.find((b) => b.vesselId === mission.vesselId);
  const beaconEnergy = energyStateFor(snapshot, beacon?.id);
  const lowBatteryThreshold = snapshot.energy?.config.lowBatteryThresholdPercent ?? 25;
  const vesselObservations = observationsFor(snapshot.observations, vessel?.id);
  const latestFix = vesselObservations[0] ?? null;
  const forecast = snapshot.driftPredictions.find((p) => p.vesselId === mission.vesselId);
  const searchPoint = forecast?.points.find((p) => p.hours === 6) ?? forecast?.points[forecast.points.length - 1];
  const searchAxes = searchPoint ? ellipseAxesKm(searchPoint) : null;
  const status = MISSION_STATUS[mission.status];
  const stageIndex = STAGE_INDEX[mission.status] ?? 0;
  const canAssign = mission.status === 'awaiting-assignment' || mission.status === 'asset-assigned';
  const canRelease = !isMissionClosed(mission.status) && mission.status !== 'rescue-confirmed';
  const live = serviceMode === 'live';

  const recommendations = useMemo(
    () => (canAssign ? recommendAssets(snapshot, mission) : []),
    [snapshot, mission, canAssign],
  );
  const notEligible = fleet.filter((a) => {
    if (a.serviceStatus !== 'operational') return true;
    if (a.availability !== 'available' || a.assignedMissionId) return true;
    return false;
  });
  const summary = mission.summary ?? (mission.status === 'resolved' && mission.resolvedAt ? buildMissionSummary(snapshot, mission, mission.resolvedAt) : null);

  const executePending = () => {
    if (!pending || live) return;
    if (pending.kind === 'assign' && pending.assetId) assignAsset(mission.id, pending.assetId);
    else if (pending.kind === 'unassign' && pending.assetId) unassignAsset(mission.id, pending.assetId);
    else if (pending.kind === 'dispatch') dispatchMission(mission.id);
    else if (pending.kind === 'confirm') confirmRescue(mission.id);
    else if (pending.kind === 'resolve') resolveMission(mission.id);
    setPending(null);
  };

  const pendingTone =
    pending?.tone === 'danger'
      ? 'border-danger/50 bg-danger/[0.08]'
      : pending?.tone === 'success'
        ? 'border-success/50 bg-success/[0.08]'
        : pending?.tone === 'warn'
          ? 'border-warn/50 bg-warn/[0.08]'
          : 'border-accent/50 bg-accent/[0.08]';

  return (
    <>
      <PageHeader
        title="Rescue Operations"
        description="Mission lifecycle, simulated rescue asset recommendations, tasking, search region and mission summary. Every asset, ETA and position is simulated. ETAs are approximate estimates, not navigational route planning."
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Open missions"
          value={openMissions.length}
          icon={LifeBuoy}
          tone="azure"
          hint={openMissions.map((m) => `${m.code} ${MISSION_STATUS[m.status].label}`).join(' · ') || 'None'}
        />
        <StatCard
          label="Simulated assets assigned"
          value={assetsCommitted}
          icon={Ship}
          tone="accent"
          hint={`${mission.code}: ${mission.assets.length} assigned · fleet ${fleet.length} units`}
        />
        <StatCard
          label="Mission status"
          value={<span className="text-lg">{status.label}</span>}
          icon={ClipboardList}
          tone={mission.status === 'resolved' ? 'success' : 'warn'}
          hint={`${mission.code} · ${mission.timeline.length} timeline entries`}
        />
        <StatCard
          label="Personnel at risk"
          value={crewAtRisk}
          unit="crew"
          icon={Users}
          tone="danger"
          hint={openMissions
            .map((m) => `${snapshot.vessels.find((v) => v.id === m.vesselId)?.name ?? m.vesselId} (${snapshot.vessels.find((v) => v.id === m.vesselId)?.crewCount ?? 0})`)
            .join(' · ') || 'No open missions'}
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-12">
        {/* Left column: mission list + coordination */}
        <div className="min-w-0 space-y-4 xl:col-span-4">
          <Panel title="Missions" subtitle="Select a mission to view its details and controls" icon={Siren} bodyClassName="p-3 sm:p-4">
            <ul className="space-y-2">
              {snapshot.missions.map((m) => {
                const v = snapshot.vessels.find((x) => x.id === m.vesselId);
                const active = m.id === mission.id;
                const s = MISSION_STATUS[m.status];
                const mSignal = snapshot.distressSignals.find((x) => x.id === m.signalId);
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setSelectedMissionId(m.id);
                        setSelectedVesselId(m.vesselId);
                        setPending(null);
                      }}
                      className={cn(
                        'w-full rounded-lg border px-3.5 py-3 text-left transition-colors',
                        active ? 'border-accent/45 bg-accent/[0.07]' : 'border-line bg-deep/60 hover:border-line-2 hover:bg-white/[0.03]',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-accent">{m.code}</span>
                        <Badge tone={s.tone} dot pulse={!isMissionClosed(m.status) && m.status === 'searching'}>
                          {s.label}
                        </Badge>
                      </div>
                      <p className="mt-1.5 text-sm font-medium text-ink">{m.title}</p>
                      <p className="mt-0.5 text-xs text-muted">
                        {v?.name ?? 'Unknown vessel'} · {v?.crewCount ?? 0} crew · opened {relativeTime(m.openedAt)}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Badge tone={severityTone(m.severity)}>Severity: {severityLabel(m.severity)}</Badge>
                        {mSignal && (
                          <Badge tone={mSignal.resolvedAt ? 'muted' : mSignal.status === 'confirmed' ? 'success' : 'warn'}>
                            {mSignal.resolvedAt ? 'Resolved alert' : mSignal.status === 'confirmed' ? 'Alert confirmed' : 'Alert unverified'}
                          </Badge>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Panel>

          <Panel title="Rescue coordination" subtitle={`${mission.code} · command and communications`} icon={Phone}>
            <DataList>
              <KeyValue label="Mission coordinator">{mission.coordinator}</KeyValue>
              <KeyValue label="Coordination centre">{mission.coordinationCentre}</KeyValue>
              <KeyValue label="Comms channel" mono>{mission.commsChannel}</KeyValue>
              <KeyValue label="Forecast updated" mono>{forecast ? `${utcTime(forecast.generatedAt)} UTC` : '—'}</KeyValue>
              <KeyValue label="Position observations" mono>{vesselObservations.length}</KeyValue>
              <KeyValue label="Opened at" mono>{utcDateTime(mission.openedAt)}</KeyValue>
              <KeyValue label="Mission status">
                <Badge tone={status.tone} dot pulse={!isMissionClosed(mission.status) && mission.status === 'searching'}>
                  {status.label}
                </Badge>
              </KeyValue>
            </DataList>
            <div className="mt-3 rounded-md border border-line bg-deep px-3 py-2.5">
              <p className="overline text-[10px]">Coordination notes</p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">{mission.notes}</p>
            </div>
            <div className="mt-3 rounded-md border border-line bg-deep px-3 py-2.5">
              <p className="overline text-[10px]">Search region</p>
              {searchPoint && searchAxes ? (
                <DataList className="mt-1.5">
                  <KeyValue label="Centre (+6 h predicted)" mono>{formatLatLon(searchPoint.position, 3)}</KeyValue>
                  <KeyValue label="Ellipse major × minor" mono>{formatNumber(searchAxes.semiMajorKm, 1)} × {formatNumber(searchAxes.semiMinorKm, 1)} km</KeyValue>
                  <KeyValue label="Radius / area" mono>± {formatNumber(searchAxes.radiusKm, 1)} km · {formatNumber(searchAxes.areaKm2, 0)} km²</KeyValue>
                  <KeyValue label="Valid at" mono>{utcHourMinute(searchPoint.eta)} UTC</KeyValue>
                </DataList>
              ) : (
                <p className="mt-1.5 text-xs text-muted">No drift forecast for this vessel.</p>
              )}
            </div>
          </Panel>
        </div>

        {/* Right column: mission detail + lifecycle + assets + timeline */}
        <div className="min-w-0 space-y-4 xl:col-span-8">
          <Panel
            title={`${mission.code} · ${mission.title}`}
            subtitle={`Distress severity ${severityLabel(mission.severity)} · ${vessel?.name ?? 'vessel'}`}
            icon={LifeBuoy}
            actions={
              <>
                <Badge tone={severityTone(mission.severity)} dot pulse={mission.severity === 'critical'}>
                  {severityLabel(mission.severity)} severity
                </Badge>
                <Badge tone={status.tone} dot pulse={!isMissionClosed(mission.status) && mission.status === 'searching'}>
                  {status.label}
                </Badge>
              </>
            }
          >
            {/* Lifecycle progress */}
            <ol className="flex flex-wrap gap-2" aria-label="Mission lifecycle">
              {LIFECYCLE_STEPS.map((step, index) => {
                const state = stageIndex > index ? 'done' : stageIndex === index ? 'current' : 'pending';
                return (
                  <li
                    key={step.status}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium',
                      state === 'done'
                        ? 'border-success/35 bg-success/[0.08] text-success'
                        : state === 'current'
                          ? 'border-accent/45 bg-accent/[0.08] text-accent'
                          : 'border-line bg-deep/50 text-muted',
                    )}
                    aria-current={state === 'current' ? 'step' : undefined}
                  >
                    {state === 'done' ? (
                      <Check className="h-3.5 w-3.5" aria-hidden />
                    ) : state === 'current' ? (
                      <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                    ) : (
                      <span aria-hidden className="h-1.5 w-1.5 rounded-full border border-muted/60" />
                    )}
                    {step.label}
                  </li>
                );
              })}
            </ol>

            {/* Operator lifecycle controls */}
            <div className="mt-4 rounded-lg border border-line bg-deep/60 p-4">
              <p className="overline text-[10px]">Operator controls · simulated assets</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {mission.status === 'asset-assigned' && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={live}
                    title={live ? 'Live mode: mission dispatch endpoint is not defined.' : 'Confirm dispatch of assigned assets'}
                    onClick={() =>
                      setPending({
                        kind: 'dispatch',
                        title: `Dispatch ${mission.code}?`,
                        detail: `Confirm dispatch of ${mission.assets.map((a) => a.name).join(', ')}. Assets start simulated transit toward the latest predicted search region. ETAs are approximate simulation estimates.`,
                        confirmLabel: 'Confirm dispatch',
                        tone: 'accent',
                      })
                    }
                  >
                    <Send className="h-4 w-4" aria-hidden />
                    Dispatch mission…
                  </button>
                )}
                {(mission.status === 'dispatched' || mission.status === 'en-route') && (
                  <p className="text-xs leading-relaxed text-muted">
                    Assets are moving in the simulation. Resume the simulation to advance them. Status changes to searching when an asset enters the search region.
                  </p>
                )}
                {mission.status === 'searching' && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={live}
                    title={live ? 'Live mode: mission endpoint is not defined.' : 'Confirm rescue success (operator confirmation)'}
                    onClick={() =>
                      setPending({
                        kind: 'confirm',
                        title: `Confirm rescue success for ${mission.code}?`,
                        detail: `Operator confirmation is required. This marks the rescue as confirmed; the mission is still open until you resolve it. Reaching the search area alone never declares success.`,
                        confirmLabel: 'Confirm rescue',
                        tone: 'success',
                      })
                    }
                  >
                    <ShieldCheck className="h-4 w-4" aria-hidden />
                    Confirm rescue success…
                  </button>
                )}
                {mission.status === 'rescue-confirmed' && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={live}
                    title={live ? 'Live mode: mission endpoint is not defined.' : 'Resolve mission and release assets'}
                    onClick={() =>
                      setPending({
                        kind: 'resolve',
                        title: `Resolve ${mission.code}?`,
                        detail:
                          'Resolving stops new observations and active forecast updates for this incident, returns the beacon to standby, releases assigned simulated assets, preserves history and creates the mission summary.',
                        confirmLabel: 'Resolve mission',
                        tone: 'success',
                      })
                    }
                  >
                    <Check className="h-4 w-4" aria-hidden />
                    Resolve mission…
                  </button>
                )}
                {mission.status === 'awaiting-assignment' && (
                  <p className="text-xs leading-relaxed text-muted">
                    No asset is assigned. Choose a recommended asset below and confirm the assignment. Dispatch needs a second confirmation.
                  </p>
                )}
                {mission.status === 'resolved' && (
                  <p className="flex items-start gap-1.5 text-xs font-medium text-success">
                    <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    <span>
                      Mission resolved. Beacon returned to standby (energy controller in resolved policy) and simulated assets released. The
                      mission summary is ready below. Use Download JSON or Download CSV in the Mission summary panel.
                    </span>
                  </p>
                )}
                {live && (
                  <Badge tone="warn">Live mode: asset tasking and mission commands are not available. Backend endpoints are not defined.</Badge>
                )}
              </div>

              {pending && (
                <div className={cn('mt-3 rounded-md border px-3 py-3', pendingTone)} role="alertdialog" aria-label={pending.title}>
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                    {pending.title}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">{pending.detail}</p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button type="button" className="btn btn-primary" onClick={executePending} disabled={live}>
                      {pending.confirmLabel}
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => setPending(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Vessel + distress information */}
            <div className="mt-4 grid gap-3 lg:grid-cols-2">
              <div className="rounded-lg border border-line bg-deep/60 p-4">
                <p className="overline flex items-center gap-1.5 text-[10px]">
                  <Ship className="h-3.5 w-3.5" aria-hidden />
                  Vessel information
                </p>
                <DataList className="mt-2">
                  <KeyValue label="Vessel">{vessel?.name ?? '—'}</KeyValue>
                  <KeyValue label="Type">{vessel?.type ?? '—'}</KeyValue>
                  <KeyValue label="Registration" mono>{vessel?.registration ?? '—'}</KeyValue>
                  <KeyValue label="Call sign" mono>{vessel?.callSign ?? '—'}</KeyValue>
                  <KeyValue label="Flag / home port">{vessel ? `${vessel.flag} · ${vessel.homePort}` : '—'}</KeyValue>
                  <KeyValue label="Crew on board" mono>{vessel?.crewCount ?? '—'}</KeyValue>
                  <KeyValue label="Length" mono>{vessel ? `${formatNumber(vessel.lengthM, 1)} m` : '—'}</KeyValue>
                  <KeyValue label="Estimated position" mono>{vessel ? formatLatLon(vessel.lastKnownPosition) : '—'}</KeyValue>
                  <KeyValue label="Latest measured fix" mono>{latestFix ? `${formatLatLon(latestFix, 3)} · ${utcTime(latestFix.timestamp)} UTC` : '—'}</KeyValue>
                  <KeyValue label="Estimated drift speed" mono>{vessel ? `${formatNumber(vessel.speedKnots, 1)} kn · ${String(vessel.headingDeg).padStart(3, '0')}°` : '—'}</KeyValue>
                </DataList>
                {vessel?.notes && <p className="mt-2 border-t border-white/[0.06] pt-2.5 text-xs leading-relaxed text-muted">{vessel.notes}</p>}
              </div>

              <div className="rounded-lg border border-line bg-deep/60 p-4">
                <p className="overline flex items-center gap-1.5 text-[10px]">
                  <Radio className="h-3.5 w-3.5" aria-hidden />
                  Distress alert
                </p>
                <DataList className="mt-2">
                  <KeyValue label="Alert ID" mono>{signal?.id ?? '—'}</KeyValue>
                  <KeyValue label="Category">{signal?.category ?? '—'}</KeyValue>
                  <KeyValue label="Severity">
                    {signal ? <Badge tone={severityTone(signal.severity)}>{severityLabel(signal.severity)}</Badge> : '—'}
                  </KeyValue>
                  <KeyValue label="Status">
                    {signal ? (
                      <Badge tone={signal.resolvedAt ? 'muted' : signal.status === 'confirmed' ? 'success' : signal.status === 'unverified' ? 'warn' : 'muted'}>
                        {signal.resolvedAt ? 'Resolved' : signal.status === 'confirmed' ? 'Confirmed' : signal.status === 'unverified' ? 'Unverified' : 'False alarm'}
                      </Badge>
                    ) : (
                      '—'
                    )}
                  </KeyValue>
                  <KeyValue label="Beacon" mono>{beacon ? `${beacon.id} · ${beacon.kind}` : '—'}</KeyValue>
                  <KeyValue label="Beacon status">
                    {beacon ? (
                      <Badge tone={beacon.status === 'distress' ? 'danger' : 'muted'}>{beacon.status === 'distress' ? 'Distress · active' : beacon.status === 'standby' ? 'Standby · sleep' : beacon.status}</Badge>
                    ) : (
                      '—'
                    )}
                  </KeyValue>
                  <KeyValue label="Beacon battery" mono>
                    {beaconEnergy
                      ? `${formatNumber(beaconEnergy.batteryPercent, 1)}% · ${formatNumber(beaconEnergy.remainingMah, 0)} mAh remaining (model)`
                      : beacon
                        ? `${Math.round(beacon.batteryPercent)}% (estimated)`
                        : '—'}
                  </KeyValue>
                  <KeyValue label="Beacon energy policy">
                    {beaconEnergy ? (
                      <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <Badge tone={energyPolicyTone(beaconEnergy.policy)} dot pulse={beaconEnergy.transmitting && !beaconEnergy.depleted}>
                          {beaconEnergy.policyLabel}
                        </Badge>
                        {beaconEnergy.batteryPercent <= lowBatteryThreshold && <Badge tone="danger">Low battery</Badge>}
                      </span>
                    ) : (
                      '—'
                    )}
                  </KeyValue>
                  <KeyValue label="Estimated operating time" mono>
                    {beaconEnergy?.estimatedRemainingHours == null
                      ? '—'
                      : `${formatNumber(beaconEnergy.estimatedRemainingHours, 1)} h (estimate)`}
                  </KeyValue>
                  <KeyValue label="Received" mono>{signal ? `${utcTime(signal.receivedAt)} UTC` : '—'}</KeyValue>
                  <KeyValue label="Signal quality" mono>{signal ? `${formatNumber(signal.rssiDbm, 1)} dBm · SNR ${formatNumber(signal.snrDb, 1)} dB` : '—'}</KeyValue>
                  <KeyValue label="Satellite pass" mono>{signal?.satellitePass ?? '—'}</KeyValue>
                </DataList>
                {beaconEnergy && (
                  <p className="mt-2 rounded-md border border-line bg-abyss/50 px-2.5 py-2 text-[11px] leading-relaxed text-muted">
                    <span className="font-medium text-ink/80">Energy controller:</span> {beaconEnergy.policyExplanation}
                  </p>
                )}
                {signal && <p className="mt-2 border-t border-white/[0.06] pt-2.5 text-xs leading-relaxed text-muted">{signal.summary}</p>}
              </div>
            </div>
          </Panel>

          {/* Mission summary (available after resolution) */}
          {summary && (
            <Panel
              title="Mission summary"
              subtitle={`${summary.missionCode} · generated ${utcDateTime(summary.generatedAt)} · simulated exercise`}
              icon={ClipboardList}
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => downloadTextFile(`${summary.missionCode}-summary.json`, JSON.stringify(summary, null, 2), 'application/json')}
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden />
                    Download JSON
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => downloadTextFile(`${summary.missionCode}-summary.csv`, summaryToCsv(summary), 'text/csv')}
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden />
                    Download CSV
                  </button>
                </div>
              }
            >
              <div className="grid gap-3 lg:grid-cols-2">
                <DataList>
                  <KeyValue label="Mission ID" mono>{summary.missionId}</KeyValue>
                  <KeyValue label="Vessel / beacon" mono>{summary.vesselId} · {summary.beaconId}</KeyValue>
                  <KeyValue label="Detected" mono>{utcDateTime(summary.detectedAt)}</KeyValue>
                  <KeyValue label="Confirmed" mono>{summary.confirmedAt ? utcDateTime(summary.confirmedAt) : '—'}</KeyValue>
                  <KeyValue label="Asset assigned" mono>{summary.assignedAt ? utcDateTime(summary.assignedAt) : '—'}</KeyValue>
                  <KeyValue label="Dispatched" mono>{summary.dispatchedAt ? utcDateTime(summary.dispatchedAt) : '—'}</KeyValue>
                  <KeyValue label="Rescue confirmed" mono>{summary.rescueConfirmedAt ? utcDateTime(summary.rescueConfirmedAt) : '—'}</KeyValue>
                  <KeyValue label="Resolved" mono>{utcDateTime(summary.resolvedAt)}</KeyValue>
                </DataList>
                <DataList>
                  <KeyValue label="Total simulated duration" mono>{formatDuration(summary.totalDurationSeconds)}</KeyValue>
                  <KeyValue label="Assigned assets">{summary.assignedAssetNames.join(', ') || 'None'}</KeyValue>
                  <KeyValue label="Final known position" mono>{formatLatLon(summary.finalKnownPosition)}</KeyValue>
                  <KeyValue label="Observation count" mono>{summary.observationCount}</KeyValue>
                  <KeyValue label="Final search area" mono>± {formatNumber(summary.finalSearchAreaRadiusKm, 1)} km · {formatNumber(summary.finalSearchAreaSemiMajorKm, 1)} × {formatNumber(summary.finalSearchAreaSemiMinorKm, 1)} km</KeyValue>
                  <KeyValue label="Final search area size" mono>{formatNumber(summary.finalSearchAreaKm2, 0)} km²</KeyValue>
                  <KeyValue label="Search area valid at" mono>{summary.finalSearchAreaAt ? utcDateTime(summary.finalSearchAreaAt) : '—'}</KeyValue>
                </DataList>
              </div>
              <p className="mt-3 rounded-md border border-line bg-deep px-3 py-2 text-[11px] leading-relaxed text-muted">{summary.notice}</p>
            </Panel>
          )}

          {/* Recommended rescue assets */}
          <Panel
            title="Recommended rescue assets"
            subtitle="Simulated fleet · ranked eligible assets · approximate ETAs, not route planning"
            icon={Navigation}
            actions={<Badge tone="muted">{recommendations.length} eligible</Badge>}
          >
            {!canAssign ? (
              <p className="rounded-md border border-line bg-deep px-3 py-2.5 text-xs leading-relaxed text-muted">
                Assignment is closed for this mission status ({status.label}). Release an assigned asset before rescue confirmation to reassign or cancel it.
              </p>
            ) : recommendations.length === 0 ? (
              <EmptyState icon={Ship} title="No eligible simulated assets" message="No available asset is in range. Release an asset from another mission or wait for one to become available." />
            ) : (
              <ul className="space-y-2.5">
                {recommendations.map((rec, index) => {
                  const Icon = ASSET_TYPE[rec.asset.type].icon;
                  return (
                    <li key={rec.asset.id} className="rounded-lg border border-line bg-deep/60 p-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-azure/30 bg-azure/10 text-azure">
                            <Icon className="h-3.5 w-3.5" aria-hidden />
                          </span>
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium text-ink">
                              <span className="mr-2 font-mono text-xs text-accent">#{index + 1}</span>
                              {rec.asset.name}
                              <Badge tone="muted" className="ml-2">
                                {rec.asset.simulated ? 'SIMULATED' : 'BACKEND'}
                              </Badge>
                            </p>
                            <p className="mt-0.5 text-[11px] text-muted">
                              {ASSET_TYPE[rec.asset.type].label} · {rec.asset.operator} · suitable for {assetSuitabilityLabel(rec.asset)}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={live}
                          title={live ? 'Live mode: asset tasking endpoint is not defined.' : `Assign ${rec.asset.name} (operator confirmation required)`}
                          onClick={() =>
                            setPending({
                              kind: 'assign',
                              assetId: rec.asset.id,
                              title: `Assign ${rec.asset.name} to ${mission.code}?`,
                              detail: `Availability: available · service status: operational. Distance ${formatNumber(rec.distanceKm, 1)} km to the predicted search region · approx. ETA ${Math.round(rec.etaMinutes)} min at ${rec.asset.speedKnots} kn · range ${rec.asset.maxRangeKm} km. Interception point ${formatLatLon(rec.interceptionPoint, 3)}. This only assigns the asset; dispatch needs a separate confirmation.`,
                              confirmLabel: 'Confirm assignment',
                              tone: 'accent',
                            })
                          }
                        >
                          Assign asset…
                        </button>
                      </div>
                      <div className="mt-2.5 grid gap-2 sm:grid-cols-4">
                        <div className="rounded-md border border-line bg-abyss/50 px-2.5 py-2">
                          <p className="overline text-[9.5px]">Distance (haversine)</p>
                          <p className="mt-0.5 font-mono text-xs tabular-nums text-ink">{formatNumber(rec.distanceKm, 1)} km</p>
                        </div>
                        <div className="rounded-md border border-line bg-abyss/50 px-2.5 py-2">
                          <p className="overline text-[9.5px]">Approx. ETA</p>
                          <p className="mt-0.5 font-mono text-xs tabular-nums text-ink">{Math.round(rec.etaMinutes)} min · {utcHourMinute(rec.etaAt)} UTC</p>
                        </div>
                        <div className="rounded-md border border-line bg-abyss/50 px-2.5 py-2">
                          <p className="overline text-[9.5px]">Planned interception</p>
                          <p className="mt-0.5 font-mono text-[11px] tabular-nums text-ink">{formatLatLon(rec.interceptionPoint, 3)}</p>
                        </div>
                        <div className="rounded-md border border-line bg-abyss/50 px-2.5 py-2">
                          <p className="overline text-[9.5px]">Speed / range</p>
                          <p className="mt-0.5 font-mono text-xs tabular-nums text-ink">{formatNumber(rec.asset.speedKnots, 0)} kn · {rec.asset.maxRangeKm} km</p>
                        </div>
                      </div>
                      <p className="mt-2 text-[11px] leading-relaxed text-muted">
                        <span className="font-medium text-ink/80">Why recommended:</span> {rec.reason}. ETA aims at the predicted vessel position at arrival (search region at +{Math.round(rec.etaMinutes)} min), not only the current position.
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
            {notEligible.length > 0 && (
              <p className="mt-3 text-[11px] leading-relaxed text-muted/80">
                Not eligible: {notEligible.map((a) => `${a.name} (${a.serviceStatus !== 'operational' ? a.serviceStatus : a.assignedMissionId ? `assigned to ${a.assignedMissionId}` : 'unavailable'})`).join(' · ')}.
              </p>
            )}
            <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted/80">
              <MapPin className="h-3 w-3 shrink-0" aria-hidden />
              All rescue assets are simulated. Distances use haversine; ETAs are approximate simulation estimates and do not represent real navigational route planning.
            </p>
          </Panel>

          {/* Assigned assets */}
          <Panel
            title="Assigned simulated rescue assets"
            subtitle={`${mission.code} · positions, status and approximate ETA`}
            icon={Ship}
            bodyClassName="p-3 sm:p-4"
            actions={<Badge tone="muted">{mission.assets.length} assigned</Badge>}
          >
            {mission.assets.length === 0 ? (
              <EmptyState icon={Ship} title="No assets assigned yet" message="Assign a recommended asset above. Unavailable assets and assets assigned to another mission are blocked." />
            ) : (
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="w-full min-w-[820px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-white/[0.07] bg-deep/60 text-[11px] uppercase tracking-wider text-muted">
                      <th scope="col" className="px-4 py-2.5 font-medium">Asset (simulated)</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Mission</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Speed</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Distance</th>
                      <th scope="col" className="px-4 py-2.5 text-right font-medium">Approx. ETA</th>
                      <th scope="col" className="px-4 py-2.5 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {mission.assets.map((asset) => {
                      const typeInfo = ASSET_TYPE[asset.type];
                      const Icon = typeInfo.icon;
                      return (
                        <tr key={asset.id} className="align-top transition-colors hover:bg-white/[0.02]">
                          <td className="px-4 py-3">
                            <div className="flex items-start gap-2.5">
                              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-azure/30 bg-azure/10 text-azure">
                                <Icon className="h-3.5 w-3.5" aria-hidden />
                              </span>
                              <div className="min-w-0">
                                <p className="font-medium leading-tight text-ink">{asset.name}</p>
                                <p className="mt-0.5 text-[11px] text-muted">
                                  {asset.simulated ? 'SIMULATED' : 'BACKEND'} · {typeInfo.label} · {formatLatLon(asset.position, 2)}
                                </p>
                                {asset.destination && (
                                  <p className="mt-0.5 text-[11px] text-muted">Interception: {formatLatLon(asset.destination, 2)}</p>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            <Badge tone={ASSET_STATUS_TONE[asset.status]} dot pulse={asset.status === 'en route'}>
                              {asset.status}
                            </Badge>
                            <p className="mt-1 text-[10.5px] text-muted">Range {asset.maxRangeKm} km</p>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-ink/90">{asset.assignedMissionId ?? '—'}</td>
                          <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-xs tabular-nums">{formatNumber(asset.speedKnots, 0)} kn</td>
                          <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-xs tabular-nums">{formatNumber(asset.distanceKm, 1)} km</td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            {asset.etaMinutes > 0 ? (
                              <>
                                <p className="font-mono text-xs tabular-nums text-ink">{Math.ceil(asset.etaMinutes)} min</p>
                                <p className="mt-0.5 text-[11px] text-muted">~{asset.etaAt ? `${utcHourMinute(asset.etaAt)} UTC` : formatDuration(asset.etaMinutes * 60)}</p>
                              </>
                            ) : (
                              <span className="text-xs font-medium text-success">{asset.status === 'on scene' ? 'On scene' : '—'}</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            {canRelease ? (
                              <button
                                type="button"
                                className="btn btn-ghost px-2.5 py-1 text-xs"
                                disabled={live}
                                title={live ? 'Live mode: asset release endpoint is not defined.' : 'Release or reassign this asset (operator confirmation required)'}
                                onClick={() =>
                                  setPending({
                                    kind: 'unassign',
                                    assetId: asset.id,
                                    title: `Release ${asset.name} from ${mission.code}?`,
                                    detail:
                                      'The simulated asset returns to available status so it can be reassigned or cancelled. If it is the last asset, the mission returns to awaiting assignment.',
                                    confirmLabel: 'Release asset',
                                    tone: 'warn',
                                  })
                                }
                              >
                                Release…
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
            )}
            <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted/80">
              <MapPin className="h-3 w-3 shrink-0" aria-hidden />
              Asset positions, statuses, distances and ETAs are simulated and update with the simulator. Arrival in the search region never declares rescue success automatically.
            </p>
          </Panel>

          <Panel
            title="Mission activity timeline"
            subtitle={`${mission.code} · newest first · UTC`}
            icon={Activity}
            actions={<Badge tone="muted">{mission.timeline.length} entries</Badge>}
          >
            {mission.timeline.length === 0 ? (
              <EmptyState icon={Activity} title="No activity recorded" message="Timeline entries appear as the mission develops." />
            ) : (
              <ol className="relative ml-1.5 space-y-0 border-l border-line pl-5" aria-live="polite">
                {mission.timeline.map((entry, index) => {
                  const tone = severityTone(entry.severity);
                  const dotColor =
                    tone === 'danger' ? 'bg-danger' : tone === 'warn' ? 'bg-warn' : tone === 'success' ? 'bg-success' : tone === 'accent' ? 'bg-accent' : 'bg-azure';
                  return (
                    <li key={entry.id} className={cn('relative pb-4 last:pb-0', index === 0 && 'animate-fade-up')}>
                      <span aria-hidden className={cn('absolute -left-[25.5px] top-1 h-2.5 w-2.5 rounded-full ring-4 ring-panel', dotColor)} />
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <p className="text-[13px] font-medium text-ink">{entry.title}</p>
                        <span className="font-mono text-[11px] tabular-nums text-muted">{utcTime(entry.timestamp)} UTC</span>
                        <span className="text-[11px] text-muted/80">· {relativeTime(entry.timestamp)}</span>
                      </div>
                      <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">{entry.detail}</p>
                    </li>
                  );
                })}
              </ol>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
