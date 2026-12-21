import { useState } from 'react';
import {
  Activity,
  Binary,
  Clock,
  FileText,
  RadioTower,
  SatelliteDish,
  Signal,
  Waves as WavesIcon,
} from 'lucide-react';
import type { Beacon, DecodedMessage, DistressSignal, SarSnapshot, Tone, Vessel } from '../types';
import { PRIMARY_BEACON_ID, PRIMARY_FRAME_HEX } from '../data/scenario';
import { energyPolicyTone, energyStateFor } from '../utils/energy';
import { useApp } from '../context/AppContext';
import { cn } from '../utils/cn';
import {
  formatDuration,
  formatLat,
  formatLon,
  formatNumber,
  relativeTime,
  severityTone,
  utcDateTime,
  utcTime,
} from '../utils/format';
import { SnapshotGate } from '../components/layout/SnapshotGate';
import { Badge } from '../components/ui/Badge';
import { DataList, KeyValue, Notice, Segmented } from '../components/ui/Controls';
import { PageHeader } from '../components/ui/PageHeader';
import { Panel } from '../components/ui/Panel';
import { StatCard } from '../components/ui/StatCard';
import { EmptyState } from '../components/ui/States';
import { SignalStrengthChart } from '../components/charts/SignalStrengthChart';
import { Waveform } from '../components/charts/Waveform';

export default function SignalMonitor() {
  return (
    <SnapshotGate title="Satellite Signal Monitor">
      {(snapshot) => <SignalMonitorContent snapshot={snapshot} />}
    </SnapshotGate>
  );
}

function receptionInfo(beacon: Beacon): { label: string; short: string; tone: Tone } {
  if (beacon.status === 'test') return { label: 'Test frame decoded', short: 'Test frame', tone: 'accent' };
  if (beacon.status === 'offline') return { label: 'No reception', short: 'No signal', tone: 'danger' };
  if (beacon.snrDb >= 7) return { label: 'Strong · decoded', short: 'Decoded', tone: 'success' };
  if (beacon.snrDb >= 4) return { label: 'Marginal · partial decode', short: 'Marginal', tone: 'warn' };
  return { label: 'Weak · single burst only', short: 'Weak', tone: 'danger' };
}

function decodedFieldsFor(
  beacon: Beacon,
  vessel: Vessel | undefined,
  snapshot: SarSnapshot,
  signal: DistressSignal | undefined,
): DecodedMessage[] | null {
  if (beacon.id === PRIMARY_BEACON_ID && !signal?.decodedPayload) return snapshot.decodedMessages;
  if (!signal || !signal.decoded) return null;
  const payload = signal.decodedPayload;
  const position = payload?.position ?? (vessel ? { lat: vessel.lastKnownPosition.lat, lon: vessel.lastKnownPosition.lon } : null);
  const beaconLabel = payload?.beaconId ?? signal.beaconId;
  return [
    { field: 'Message type', value: 'Distress alert · short message (simulated)' },
    { field: 'Beacon ID', value: `${beaconLabel} · ${beacon.kind}` },
    { field: 'Vessel', value: vessel?.name ?? '—' },
    { field: 'Activation', value: signal.category.includes('SOS') ? 'Manual SOS activation (simulated)' : 'Manual' },
    { field: 'Position source', value: 'Internal GNSS (simulated)' },
    { field: 'Latitude', value: position ? formatLat(position.lat) : '—' },
    { field: 'Longitude', value: position ? formatLon(position.lon) : '—' },
    { field: 'Course over ground', value: `${String(vessel?.headingDeg ?? 0).padStart(3, '0')}°` },
    { field: 'Speed over ground', value: `${formatNumber(vessel?.speedKnots ?? 0, 1)} kn` },
    { field: 'Battery', value: `${Math.round(beacon.batteryPercent)} %` },
    { field: 'Test flag', value: payload?.testFlag ? 'Yes · test frame' : 'No · live distress' },
    { field: 'CRC', value: signal.status === 'unverified' ? 'Valid (24-bit, simulated) · single burst' : 'Valid (24-bit, simulated)' },
  ];
}

/** Synthetic raw frame hex for the decoded message panel. */
function frameHexFor(beacon: Beacon, signal: DistressSignal | undefined): string {
  if (beacon.id === PRIMARY_BEACON_ID) return PRIMARY_FRAME_HEX;
  let h = 0x811c9dc5;
  for (const ch of `${beacon.id}|${signal?.id ?? 'none'}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const bytes: string[] = [];
  for (let i = 0; i < 14; i += 1) {
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
    bytes.push(((h >>> 24) & 0xff).toString(16).padStart(2, '0').toUpperCase());
  }
  return bytes.join(' ');
}

function SignalMonitorContent({ snapshot }: { snapshot: SarSnapshot }) {
  const { decodeAndConfirm, serviceMode } = useApp();
  const [selectedBeaconId, setSelectedBeaconId] = useState<string>(PRIMARY_BEACON_ID);
  const beacon = snapshot.beacons.find((b) => b.id === selectedBeaconId) ?? snapshot.beacons[0];
  const vessel = snapshot.vessels.find((v) => v.id === beacon.vesselId);
  const signal = snapshot.distressSignals.find((s) => s.beaconId === beacon.id);
  const reception = receptionInfo(beacon);
  const receiver = snapshot.receiver;
  const beaconRfHistory = snapshot.rfHistory.filter((r) => r.beaconId === beacon.id).slice(0, 8);
  const lastObservation = beaconRfHistory[0];
  const decoded = decodedFieldsFor(beacon, vessel, snapshot, signal);
  const beaconSeries =
    snapshot.rfStrengthByBeacon?.[beacon.id] ?? (beacon.id === PRIMARY_BEACON_ID ? snapshot.rfStrengthSeries : []);
  const energyState = energyStateFor(snapshot, beacon.id);
  const receivedBursts = beaconRfHistory.length;
  const rxProb = snapshot.energy?.config.receptionProbability ?? 1;

  const rssiTone = beacon.signalStrengthDbm > -108 ? 'success' : beacon.signalStrengthDbm > -115 ? 'warn' : 'danger';

  return (
    <>
      <PageHeader
        title="Satellite Signal Monitor"
        description="406 MHz distress beacon reception, signal quality and decoded messages. The receiver is a simulated ground payload replica: no live satellite pass or real RF capture is involved."
        actions={
          <div className="flex flex-col items-start gap-1.5 sm:items-end">
            <span className="overline text-[10px]">Monitored beacon</span>
            <Segmented<string>
              ariaLabel="Select beacon"
              options={snapshot.beacons.map((b) => ({ value: b.id, label: `${b.shortId} · ${b.kind}` }))}
              value={beacon.id}
              onChange={setSelectedBeaconId}
            />
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Beacon ID"
          value={<span className="font-mono text-lg">{beacon.id}</span>}
          icon={RadioTower}
          tone="accent"
          hint={`${beacon.kind} · ${beacon.frequencyMhz.toFixed(4)} MHz · ${beacon.status === 'distress' ? 'distress alert' : beacon.status === 'test' ? 'test transmission' : beacon.status}`}
        />
        <StatCard
          label="Signal strength"
          value={formatNumber(beacon.signalStrengthDbm, 1)}
          unit="dBm RSSI"
          icon={Signal}
          tone={rssiTone}
          hint={`SNR ${formatNumber(beacon.snrDb, 1)} dB · received at ${receiver.stationId}`}
        />
        <StatCard
          label="Signal reception status"
          value={reception.short}
          icon={Activity}
          tone={reception.tone}
          status={{ label: reception.label, tone: reception.tone }}
          hint={`Last TX ${relativeTime(beacon.lastTransmission)} · ${energyState?.transmitting ? `next scheduled TX in ${beacon.nextTransmissionSec} s` : 'no scheduled TX (paused)'} · actual interval ${energyState?.txIntervalSec ?? beacon.txIntervalSec} s`}
        />
        <StatCard
          label="Ground payload status"
          value={receiver.status === 'online' ? 'Online' : receiver.status === 'degraded' ? 'Degraded' : 'Offline'}
          icon={SatelliteDish}
          tone={receiver.status === 'online' ? 'success' : 'warn'}
          status={{ label: `${receiver.stationId} · simulated replica`, tone: 'success', pulse: receiver.status === 'online' }}
          hint={`Uptime ${formatDuration(receiver.uptimeSec)} · ${receiver.packetsDecoded} of ${receiver.packetsReceived} packets decoded`}
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-12">
        {/* Waveform */}
        <div className="min-w-0 xl:col-span-8">
          <Panel
            title="Signal waveform"
            subtitle={`Baseband envelope · ${beacon.id} · synthetic capture window`}
            icon={WavesIcon}
            actions={<Badge tone="warn">Synthetic</Badge>}
          >
            <Waveform samples={snapshot.waveform} windowSec={0.72} burstStartSec={0.1} burstEndSec={0.62} />
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
              <WaveStat label="Carrier" value={`${beacon.frequencyMhz.toFixed(4)} MHz`} />
              <WaveStat label="Burst length" value={`${beacon.burstDurationMs} ms`} />
              <WaveStat label="Interval" value={`${beacon.txIntervalSec} s`} />
              <WaveStat label="Modulation" value="BPSK · 400 bps" />
              <WaveStat label="Last burst" value={lastObservation ? `${utcTime(lastObservation.timestamp)} UTC` : '—'} />
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted/80">
              The waveform is generated by the simulator to show the shape of a 406 MHz burst (520 ms transmission inside a 720 ms window).
              It is not a recorded RF signal.
            </p>
          </Panel>
        </div>

        {/* Ground payload status */}
        <div className="min-w-0 xl:col-span-4">
          <Panel title="Ground payload replica" subtitle={receiver.name} icon={SatelliteDish} actions={<Badge tone="warn" dot>Simulated</Badge>}>
            <DataList>
              <KeyValue label="Station ID" mono>{receiver.stationId}</KeyValue>
              <KeyValue label="Mode"><Badge tone="warn">Ground replica · no live link</Badge></KeyValue>
              <KeyValue label="Location">{receiver.location}</KeyValue>
              <KeyValue label="Downlink (sim)" mono>{receiver.downlinkMhz} MHz</KeyValue>
              <KeyValue label="Antenna">{receiver.antenna}</KeyValue>
              <KeyValue label="Antenna gain" mono>{receiver.antennaGainDbi} dBi</KeyValue>
              <KeyValue label="LNA gain" mono>{receiver.lnaGainDb} dB</KeyValue>
              <KeyValue label="Noise floor" mono>{receiver.noiseFloorDbm} dBm</KeyValue>
              <KeyValue label="Packets received" mono>{receiver.packetsReceived}</KeyValue>
              <KeyValue label="Packets decoded" mono>{receiver.packetsDecoded}</KeyValue>
              <KeyValue label="Packets dropped" mono>{receiver.packetsDropped}</KeyValue>
              <KeyValue label="CPU load (sim)" mono>{receiver.cpuLoadPercent}%</KeyValue>
              <KeyValue label="Enclosure temp (sim)" mono>{formatNumber(receiver.temperatureC, 1)} °C</KeyValue>
              <KeyValue label="Firmware" mono>{receiver.firmware}</KeyValue>
              <KeyValue label="Uptime" mono>{formatDuration(receiver.uptimeSec)}</KeyValue>
              <KeyValue label="Last sync" mono>{utcTime(receiver.lastSync)} UTC</KeyValue>
            </DataList>
            <Notice tone="warn" icon={SatelliteDish} className="mt-3">
              {receiver.notice}
            </Notice>
          </Panel>
        </div>

        {/* Decoded message */}
        <div className="min-w-0 xl:col-span-5">
          <Panel
            title="Decoded distress message"
            subtitle={signal ? `${signal.id} · ${signal.category}` : 'No decoded distress message'}
            icon={FileText}
            actions={
              signal && signal.status === 'unverified' ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => decodeAndConfirm(signal.id)}
                  disabled={serviceMode === 'live'}
                  title="Extract the beacon ID and GNSS position from the burst and open a rescue mission"
                >
                  Decode and Confirm
                </button>
              ) : signal ? (
                <Badge tone={severityTone(signal.severity)}>{signal.status}</Badge>
              ) : undefined
            }
          >
            {decoded ? (
              <>
                <DataList>
                  {decoded.map((row) => (
                    <KeyValue key={row.field} label={row.field} mono={row.field !== 'Message type' && row.field !== 'Activation' && row.field !== 'Position source'}>
                      {row.value}
                    </KeyValue>
                  ))}
                </DataList>
                {decoded && (signal || decoded === snapshot.decodedMessages) && (
                  <div className="mt-3 rounded-md border border-line bg-deep px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="overline flex items-center gap-1.5 text-[10px]">
                        <Binary className="h-3 w-3" aria-hidden />
                        Raw frame · synthetic hex
                      </p>
                      <Badge tone="muted">{signal?.modulation ?? 'BPSK'}</Badge>
                    </div>
                    <p className="mt-1.5 break-all font-mono text-xs leading-relaxed text-accent">{frameHexFor(beacon, signal)}</p>
                  </div>
                )}
                {signal && (
                  <p className="mt-3 text-[11px] leading-relaxed text-muted/80">
                    Received {utcDateTime(signal.receivedAt)} · pass {signal.satellitePass} · RSSI {formatNumber(signal.rssiDbm, 1)} dBm · SNR{' '}
                    {formatNumber(signal.snrDb, 1)} dB · {signal.summary}
                  </p>
                )}
              </>
            ) : (
              <>
                <EmptyState
                  icon={FileText}
                  title={signal ? 'Burst received · decode pending' : 'No decoded distress message for this beacon'}
                  message={
                    signal
                      ? `${signal.id} was logged by ${receiver.stationId} as an unverified distress signal. Decode and confirm the burst to extract the beacon ID and GNSS position.`
                      : `${beacon.id} is registered as "${beacon.registeredTo}". Its last transmission was a test frame, so no distress fields are decoded.`
                  }
                />
                {signal && signal.status === 'unverified' && (
                  <div className="mt-3 flex justify-center">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => decodeAndConfirm(signal.id)}
                      disabled={serviceMode === 'live'}
                    >
                      Decode and Confirm
                    </button>
                  </div>
                )}
              </>
            )}
          </Panel>
        </div>

        {/* Signal strength history */}
        <div className="min-w-0 xl:col-span-7">
          <Panel
            title="RF reception history · last simulated pass"
            subtitle={`${beacon.id} · 30 s sample cadence · simulated receiver`}
            icon={Activity}
            actions={<Badge tone="warn">Synthetic pass</Badge>}
          >
            <SignalStrengthChart data={beaconSeries} heightClass="h-60" />
          </Panel>
        </div>

        {/* Phase 4 beacon transmission schedule */}
        <div className="min-w-0 xl:col-span-12">
          <Panel
            title="Transmission schedule and energy policy"
            subtitle={`${beacon.id} · actual simulated RF bursts and adaptive schedule`}
            icon={RadioTower}
            actions={
              energyState ? (
                <Badge tone={energyPolicyTone(energyState.policy)} dot pulse={energyState.transmitting && !energyState.depleted}>
                  {energyState.policyLabel}
                </Badge>
              ) : undefined
            }
          >
            {energyState ? (
              <>
                <div className="grid gap-3 lg:grid-cols-3">
                  <DataList>
                    <KeyValue label="Transmission interval" mono>{energyState.transmitting ? `${energyState.txIntervalSec} s` : 'Off'}</KeyValue>
                    <KeyValue label="GNSS sampling interval" mono>{energyState.gnssEnabled ? `${energyState.gnssSamplingIntervalSec} s` : 'Off'}</KeyValue>
                    <KeyValue label="Last transmission" mono>{energyState.lastTransmissionAt ? `${utcTime(energyState.lastTransmissionAt)} UTC` : '—'}</KeyValue>
                    <KeyValue label="Next scheduled transmission" mono>{energyState.transmitting ? `in ${Math.round(energyState.nextTransmissionSec)} s` : '—'}</KeyValue>
                  </DataList>
                  <DataList>
                    <KeyValue label="Transmitted bursts" mono>{energyState.transmissions}</KeyValue>
                    <KeyValue label="Successfully received observations" mono>{energyState.observationsReceived}</KeyValue>
                    <KeyValue label="RF bursts in log" mono>{receivedBursts} (newest 8)</KeyValue>
                    <KeyValue label="Battery state of charge" mono>{formatNumber(energyState.batteryPercent, 1)}% (model)</KeyValue>
                  </DataList>
                  <div className="rounded-md border border-line bg-deep px-3 py-2.5 text-[11px] leading-relaxed text-muted">
                    <span className="font-medium text-ink/90">Policy explanation:</span> {energyState.policyExplanation}
                    <p className="mt-2 text-muted/80">
                      RF bursts are simulated. Reception probability is synthetic ({rxProb === 1 ? 'every transmitted burst is received' : `p = ${rxProb}`}). A
                      transmitted burst is not always a received observation.
                    </p>
                  </div>
                </div>
                {energyState.timeline.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {energyState.timeline.slice(0, 8).map((event) => (
                      <Badge
                        key={event.id}
                        tone={event.kind === 'received' ? 'success' : event.kind === 'tx' ? 'accent' : event.kind === 'depleted' ? 'danger' : 'muted'}
                        title={`${utcTime(event.timestamp)} UTC · ${event.detail}`}
                      >
                        {utcTime(event.timestamp)} · {event.label}
                      </Badge>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="text-xs text-muted">Energy state is not available in this snapshot.</p>
            )}
          </Panel>
        </div>

        {/* RF history table */}
        <div className="min-w-0 xl:col-span-12">
          <Panel
            title="RF burst log"
            subtitle={`Bursts attributed to ${beacon.id} · newest first`}
            icon={Clock}
            bodyClassName="p-0"
            actions={<Badge tone="muted">{beaconRfHistory.length} logged</Badge>}
          >
            {beaconRfHistory.length === 0 ? (
              <div className="p-4 sm:p-5">
                <EmptyState icon={Clock} title="No bursts logged yet" message="Wait for the next transmission, or choose another beacon." />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-wider text-muted">
                      <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Time (UTC)</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Beacon</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Frequency</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">RSSI</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">SNR</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Elevation</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Duration</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Frames</th>
                      <th scope="col" className="px-4 py-2.5 text-right font-medium sm:px-5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {beaconRfHistory.map((row) => (
                      <tr key={row.id} className="transition-colors hover:bg-white/[0.02]">
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-muted sm:px-5">{utcTime(row.timestamp)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-ink/90">{row.beaconId}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{row.frequencyMhz.toFixed(4)} MHz</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{formatNumber(row.rssiDbm, 1)} dBm</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{formatNumber(row.snrDb, 1)} dB</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{formatNumber(row.elevationDeg, 1)}°</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{row.durationMs} ms</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums">{row.frames}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right sm:px-5">
                          <Badge tone={row.status === 'decoded' ? 'success' : row.status === 'partial' ? 'warn' : 'danger'}>
                            {row.status === 'decoded' ? 'Decoded' : row.status === 'partial' ? 'Partial' : 'CRC error'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

function WaveStat({ label, value }: { label: string; value: string }) {
  return (
    <div className={cn('rounded-md border border-line bg-deep px-2.5 py-2')}>
      <p className="overline text-[10px]">{label}</p>
      <p className="mt-1 truncate font-mono text-xs font-medium tabular-nums text-ink">{value}</p>
    </div>
  );
}
