import { useState } from 'react';
import {
  Activity,
  Anchor,
  Check,
  Clock,
  LifeBuoy,
  MapPin,
  Phone,
  Plane,
  Radio,
  Ship,
  Siren,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { MissionAssetType, MissionStatus, SarSnapshot } from '../types';
import { PRIMARY_MISSION_ID } from '../data/scenario';
import { cn } from '../utils/cn';
import { formatDuration, formatLatLon, formatNumber, relativeTime, severityLabel, severityTone, utcDateTime, utcTime } from '../utils/format';
import { SnapshotGate } from '../components/layout/SnapshotGate';
import { Badge, ToneDot } from '../components/ui/Badge';
import { DataList, KeyValue } from '../components/ui/Controls';
import { PageHeader } from '../components/ui/PageHeader';
import { Panel } from '../components/ui/Panel';
import { StatCard } from '../components/ui/StatCard';
import { EmptyState } from '../components/ui/States';

const MISSION_STATUS: Record<MissionStatus, { label: string; tone: 'accent' | 'warn' | 'muted' | 'success' }> = {
  active: { label: 'Active', tone: 'accent' },
  coordinating: { label: 'Coordinating', tone: 'warn' },
  standby: { label: 'Standby', tone: 'muted' },
  complete: { label: 'Complete', tone: 'success' },
};

const ASSET_TYPE: Record<MissionAssetType, { label: string; icon: LucideIcon }> = {
  ship: { label: 'Ship', icon: Ship },
  aircraft: { label: 'Aircraft', icon: Plane },
  helicopter: { label: 'Helicopter', icon: Plane },
  'fishing-vessel': { label: 'Fishing vessel', icon: Anchor },
};

const ASSET_STATUS_TONE = {
  'en route': 'azure',
  'on scene': 'success',
  standby: 'muted',
  returning: 'warn',
} as const;

export default function RescueOperations() {
  return (
    <SnapshotGate title="Rescue Operations">
      {(snapshot) => <RescueOperationsContent snapshot={snapshot} />}
    </SnapshotGate>
  );
}

function RescueOperationsContent({ snapshot }: { snapshot: SarSnapshot }) {
  const [selectedMissionId, setSelectedMissionId] = useState<string>(
    snapshot.missions.some((m) => m.id === PRIMARY_MISSION_ID) ? PRIMARY_MISSION_ID : snapshot.missions[0]?.id ?? '',
  );

  const openMissions = snapshot.missions.filter((m) => m.status !== 'complete');
  const mission = snapshot.missions.find((m) => m.id === selectedMissionId) ?? openMissions[0];
  const assetsCommitted = openMissions.reduce((sum, m) => sum + m.assets.length, 0);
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
  const beacon = signal ? snapshot.beacons.find((b) => b.id === signal.beaconId) : undefined;
  const enRoute = mission.assets.filter((a) => a.status === 'en route').sort((a, b) => a.etaMinutes - b.etaMinutes);
  const nearest = enRoute[0];
  const onScene = mission.assets.filter((a) => a.status === 'on scene');
  const status = MISSION_STATUS[mission.status];

  const steps: { label: string; state: 'done' | 'current' | 'pending' }[] = [
    { label: 'Alert detected', state: 'done' },
    { label: 'Alert verified', state: signal?.status === 'confirmed' ? 'done' : 'current' },
    { label: 'Mission opened', state: 'done' },
    { label: 'Assets tasked', state: mission.assets.length > 0 ? 'done' : 'current' },
    { label: 'Asset on scene', state: onScene.length > 0 ? 'done' : mission.assets.length > 0 ? 'current' : 'pending' },
    { label: 'Survivors located', state: 'pending' },
    { label: 'Mission complete', state: mission.status === 'complete' ? 'done' : 'pending' },
  ];

  return (
    <>
      <PageHeader
        title="Rescue Operations"
        description="Active emergency missions, vessel information, distress severity, rescue coordination and the activity timeline. Missions, assets and communications are simulated."
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Open missions"
          value={openMissions.length}
          icon={LifeBuoy}
          tone="azure"
          hint={openMissions.map((m) => `${m.code} ${m.status}`).join(' · ') || 'None'}
        />
        <StatCard
          label="Assets committed"
          value={assetsCommitted}
          icon={Ship}
          tone="accent"
          hint={`${mission.code}: ${mission.assets.length} assets · ${onScene.length} on scene`}
        />
        <StatCard
          label="Nearest asset ETA"
          value={nearest ? Math.round(nearest.etaMinutes) : 'On scene'}
          unit={nearest ? 'min' : undefined}
          icon={Clock}
          tone={nearest ? 'warn' : 'success'}
          hint={
            nearest
              ? `${nearest.name} · ${formatNumber(nearest.speedKnots, 0)} kn · ${formatNumber(nearest.distanceKm, 1)} km to datum`
              : onScene.length > 0
                ? `${onScene.map((a) => a.name).join(', ')} searching the datum`
                : 'No asset is moving to the datum'
          }
        />
        <StatCard
          label="Personnel at risk"
          value={crewAtRisk}
          unit="crew"
          icon={Users}
          tone="danger"
          hint={openMissions
            .map((m) => `${snapshot.vessels.find((v) => v.id === m.vesselId)?.name ?? m.vesselId} (${snapshot.vessels.find((v) => v.id === m.vesselId)?.crewCount ?? 0})`)
            .join(' · ')}
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-12">
        {/* Left column: mission list + coordination */}
        <div className="min-w-0 space-y-4 xl:col-span-4">
          <Panel title="Active emergency missions" subtitle="Select a mission to view its details" icon={Siren} bodyClassName="p-3 sm:p-4">
            <ul className="space-y-2">
              {snapshot.missions.map((m) => {
                const v = snapshot.vessels.find((x) => x.id === m.vesselId);
                const active = m.id === mission.id;
                const s = MISSION_STATUS[m.status];
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedMissionId(m.id)}
                      className={cn(
                        'w-full rounded-lg border px-3.5 py-3 text-left transition-colors',
                        active ? 'border-accent/45 bg-accent/[0.07]' : 'border-line bg-deep/60 hover:border-line-2 hover:bg-white/[0.03]',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-accent">{m.code}</span>
                        <Badge tone={s.tone} dot pulse={m.status === 'active'}>
                          {s.label}
                        </Badge>
                      </div>
                      <p className="mt-1.5 text-sm font-medium text-ink">{m.title}</p>
                      <p className="mt-0.5 text-xs text-muted">
                        {v?.name ?? 'Unknown vessel'} · {v?.crewCount ?? 0} crew · opened {relativeTime(m.openedAt)}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Badge tone={severityTone(m.severity)}>Severity: {severityLabel(m.severity)}</Badge>
                        {signal && <Badge tone={signal.status === 'confirmed' ? 'success' : 'warn'}>{signal.status === 'confirmed' ? 'Alert confirmed' : 'Alert unverified'}</Badge>}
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
              <KeyValue label="Search area radius" mono>± {formatNumber(mission.searchAreaRadiusKm, 1)} km</KeyValue>
              <KeyValue label="Opened at" mono>{utcDateTime(mission.openedAt)}</KeyValue>
              <KeyValue label="Mission status">
                <Badge tone={status.tone} dot pulse={mission.status === 'active'}>
                  {status.label}
                </Badge>
              </KeyValue>
            </DataList>
            <div className="mt-3 rounded-md border border-line bg-deep px-3 py-2.5">
              <p className="overline text-[10px]">Coordination notes</p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">{mission.notes}</p>
            </div>
          </Panel>
        </div>

        {/* Right column: mission detail + assets + timeline */}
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
                <Badge tone={status.tone} dot pulse={mission.status === 'active'}>
                  {status.label}
                </Badge>
              </>
            }
          >
            {/* Mission progress */}
            <ol className="flex flex-wrap gap-2" aria-label="Mission progress">
              {steps.map((step) => (
                <li
                  key={step.label}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium',
                    step.state === 'done'
                      ? 'border-success/35 bg-success/[0.08] text-success'
                      : step.state === 'current'
                        ? 'border-accent/45 bg-accent/[0.08] text-accent'
                        : 'border-line bg-deep/50 text-muted',
                  )}
                  aria-current={step.state === 'current' ? 'step' : undefined}
                >
                  {step.state === 'done' ? (
                    <Check className="h-3.5 w-3.5" aria-hidden />
                  ) : step.state === 'current' ? (
                    <ToneDot tone="accent" pulse />
                  ) : (
                    <span aria-hidden className="h-1.5 w-1.5 rounded-full border border-muted/60" />
                  )}
                  {step.label}
                </li>
              ))}
            </ol>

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
                  <KeyValue label="Last known position" mono>{vessel ? formatLatLon(vessel.lastKnownPosition) : '—'}</KeyValue>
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
                      <Badge tone={signal.status === 'confirmed' ? 'success' : signal.status === 'unverified' ? 'warn' : 'muted'}>
                        {signal.status === 'confirmed' ? 'Confirmed' : signal.status === 'unverified' ? 'Unverified' : 'False alarm'}
                      </Badge>
                    ) : (
                      '—'
                    )}
                  </KeyValue>
                  <KeyValue label="Beacon" mono>{beacon ? `${beacon.id} · ${beacon.kind}` : '—'}</KeyValue>
                  <KeyValue label="Beacon battery" mono>{beacon ? `${Math.round(beacon.batteryPercent)}% (estimated)` : '—'}</KeyValue>
                  <KeyValue label="Received" mono>{signal ? `${utcTime(signal.receivedAt)} UTC` : '—'}</KeyValue>
                  <KeyValue label="Signal quality" mono>{signal ? `${formatNumber(signal.rssiDbm, 1)} dBm · SNR ${formatNumber(signal.snrDb, 1)} dB` : '—'}</KeyValue>
                  <KeyValue label="Satellite pass" mono>{signal?.satellitePass ?? '—'}</KeyValue>
                </DataList>
                {signal && <p className="mt-2 border-t border-white/[0.06] pt-2.5 text-xs leading-relaxed text-muted">{signal.summary}</p>}
              </div>
            </div>

            {/* Assets */}
            <div className="mt-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="overline text-[10px]">Tasked rescue assets</p>
                <Badge tone="muted">{mission.assets.length} assets</Badge>
              </div>
              {mission.assets.length === 0 ? (
                <EmptyState icon={Ship} title="No assets tasked yet" message="Task a ship, aircraft or nearby vessel to start the search." />
              ) : (
                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full min-w-[680px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-white/[0.07] bg-deep/60 text-[11px] uppercase tracking-wider text-muted">
                        <th scope="col" className="px-4 py-2.5 font-medium">Asset</th>
                        <th scope="col" className="px-3 py-2.5 font-medium">Operator</th>
                        <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                        <th scope="col" className="px-3 py-2.5 text-right font-medium">Speed</th>
                        <th scope="col" className="px-3 py-2.5 text-right font-medium">Distance</th>
                        <th scope="col" className="px-4 py-2.5 text-right font-medium">ETA</th>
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
                                    {typeInfo.label} · {formatLatLon(asset.position, 2)}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-3 text-xs text-muted">{asset.operator}</td>
                            <td className="whitespace-nowrap px-3 py-3">
                              <Badge tone={ASSET_STATUS_TONE[asset.status]} dot pulse={asset.status === 'en route'}>
                                {asset.status}
                              </Badge>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-xs tabular-nums">{formatNumber(asset.speedKnots, 0)} kn</td>
                            <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-xs tabular-nums">{formatNumber(asset.distanceKm, 1)} km</td>
                            <td className="whitespace-nowrap px-4 py-3 text-right">
                              {asset.etaMinutes > 0 ? (
                                <>
                                  <p className="font-mono text-xs tabular-nums text-ink">{Math.ceil(asset.etaMinutes)} min</p>
                                  <p className="mt-0.5 text-[11px] text-muted">{formatDuration(asset.etaMinutes * 60)}</p>
                                </>
                              ) : (
                                <span className="text-xs font-medium text-success">{asset.status === 'on scene' ? 'On scene' : '—'}</span>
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
                Asset positions, ETAs and distances are simulated and count down with the simulator.
              </p>
            </div>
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
